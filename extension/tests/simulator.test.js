import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { simulate } from '../simulator.js';
import { advise } from '../advice.js';
import { Blackjack, BlackjackStrategy } from '../engine/index.js';
import { rulesFromSettings } from '../advice.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scenarios');
const scenarios = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()
  .map((f) => [f, JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))]);
const BASIC = { strategy: 'basic', bet: 25, startingBankroll: 1000, minBet: 10, maxBet: 500 };

test('same seed, same result', () => {
  const a = simulate(BASIC, { seed: 42, hands: 200 });
  const b = simulate(BASIC, { seed: 42, hands: 200 });
  assert.deepEqual(a, b);
  assert.equal(a.seed, '42');
  assert.equal(a.handsPlayed, 200);
});

test('different seed, different result', () => {
  const a = simulate(BASIC, { seed: 42, hands: 200 });
  const b = simulate(BASIC, { seed: 43, hands: 200 });
  assert.notDeepEqual(a.hands.map((h) => h.outcomes), b.hands.map((h) => h.outcomes));
});

test('no Math.random', () => {
  const real = Math.random;
  Math.random = () => { throw new Error('Math.random called'); };
  try {
    const r = simulate(BASIC, { seed: 7, hands: 200 }); // crosses a reshuffle at 75% of 6 decks
    assert.equal(r.handsPlayed, 200);
  } finally {
    Math.random = real;
  }
});

test('every scenario runs', () => {
  assert.ok(scenarios.length >= 3);
  for (const [name, sc] of scenarios) {
    const r = simulate(sc, { seed: 42 });
    assert.equal(r.handsPlayed, sc.maxHands, name);
    assert.equal(r.endingBankroll, sc.startingBankroll + r.hands.reduce((s, h) => s + h.net, 0), name);
    assert.equal(r.endingBankroll, r.hands.at(-1).bankroll, name);
  }
});

test('scenario advice matches recommend', () => {
  let n = 0;
  for (const [name, sc] of scenarios) {
    simulate(sc, {
      seed: 42,
      onDecision: ({ cards, upcard, allowed, settings }) => {
        assert.deepEqual(advise(cards, upcard, allowed, settings),
          BlackjackStrategy.recommend(cards, upcard, allowed, rulesFromSettings(settings)), name);
        n++;
      },
    });
  }
  assert.ok(n > 100);
});

test('settlement comes from the engine', () => {
  const r = simulate({ strategy: 'always-stand', bet: 25, startingBankroll: 1000 }, { seed: 42, hands: 1 });
  // Replay the same seeded round with the engine's Game and settle its hands.
  const g = new Blackjack.Game({ bankroll: 1000, seed: '42', rng: Blackjack.seededRng(Blackjack.hashSeed('42')) });
  g.deal(25);
  if (g.phase === 'insurance') g.declineInsurance();
  while (g.phase === 'player') g.stand();
  const expected = g.hands.reduce((s, h) => s + Blackjack.settle(h.cards, g.dealer, 25, h).net, 0);
  assert.equal(r.hands[0].net, expected);
  assert.equal(r.endingBankroll, 1000 + expected);
});
