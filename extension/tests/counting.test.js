import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNTING_SYSTEMS, BET_DEFAULTS, tagOf, runningCount, trueCount, countPlay, suggestedBet, advise } from '../advice.js';
import { BlackjackCounting, BlackjackRules } from '../engine/index.js';

const card = (rank) => ({ rank, suit: 'S' });
const hand = (...ranks) => ranks.map(card);
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

test('the extension offers Hi-Lo, which the engine has', () => {
  assert.deepEqual(COUNTING_SYSTEMS, ['hilo']);
  for (const s of COUNTING_SYSTEMS) assert.ok(BlackjackCounting.SYSTEMS[s], s);
});

test('tags match the engine', () => {
  let n = 0;
  // Every engine system, which includes the ones the extension offers.
  for (const system of Object.keys(BlackjackCounting.SYSTEMS)) {
    for (const rank of RANKS) {
      assert.equal(tagOf(card(rank), system), BlackjackCounting.tagOf(card(rank), system), `${system} ${rank}`);
      n++;
    }
  }
  for (const rank of RANKS) assert.equal(tagOf(card(rank)), BlackjackCounting.tagOf(card(rank), 'hilo'));
  assert.equal(n, 4 * RANKS.length);
});

test('running count sums the seen cards', () => {
  // Hi-Lo tags: +1 +1 0 -1 -1 +1 0 -1 +1 -1 0 +1 = +1.
  const seen = hand('2', '5', '8', 'K', 'A', '6', '9', '10', '3', 'Q', '7', '4');
  assert.equal(seen.length, 12);
  assert.equal(runningCount(seen, 'hilo', 6), 1);
  assert.equal(runningCount(seen, 'hilo', 1), 1); // balanced systems ignore the decks
  assert.equal(runningCount([], 'hilo', 6), 0);
  // KO starts from koStart(decks).
  assert.equal(runningCount([], 'ko', 6), BlackjackCounting.koStart(6));
  assert.equal(BlackjackCounting.koStart(6), -20);
  const koTags = seen.reduce((n, c) => n + BlackjackCounting.tagOf(c, 'ko'), 0);
  assert.equal(runningCount(seen, 'ko', 6), BlackjackCounting.koStart(6) + koTags);
  assert.equal(runningCount(seen, 'ko', 6), -20 + 2); // the 7 counts +1 under KO
});

test('true count matches the engine', () => {
  let n = 0;
  for (let running = -10; running <= 10; running++) {
    for (const left of [0.5, 1, 3, 6]) {
      assert.equal(trueCount(running, left), BlackjackCounting.trueCount(running, left), `${running} / ${left}`);
      n++;
    }
  }
  assert.equal(n, 21 * 4);
});

test('bet suggestion matches the engine', () => {
  let n = 0;
  for (let tc = -2; tc <= 6; tc++) {
    for (const tcx of [tc, tc + 0.9]) {
      assert.equal(suggestedBet(tcx, BET_DEFAULTS), BlackjackCounting.suggestedBet(tcx, BET_DEFAULTS), `tc ${tcx}`);
      n++;
    }
  }
  assert.equal(n, 18);
  // The old package's defaults: min 10, unit 25, max 500 (scenarios/sample.json), bankroll 1000.
  assert.deepEqual(BET_DEFAULTS, { min: 10, unit: 25, max: 500, bankroll: 1000 });
  assert.equal(suggestedBet(0, BET_DEFAULTS), 25);
  assert.equal(suggestedBet(2, BET_DEFAULTS), 50);
  assert.equal(suggestedBet(5, BET_DEFAULTS), 300);
  assert.equal(suggestedBet(5, { ...BET_DEFAULTS, bankroll: 100 }), 100);
});

test('count play applies the engine index plays to the extension advice', () => {
  const allowed = { canDouble: true, canSplit: true, canSurrender: true };
  const settings = { h17: true, decks: 6 };
  const rules = BlackjackRules.normalizeRules({ h17: true, decks: 6 });
  let deviations = 0;
  for (const h of [hand('10', '6'), hand('10', '5'), hand('5', '6'), hand('10', '2'), hand('10', '10')]) {
    for (const up of ['2', '3', '4', '5', '6', '9', '10', 'A'].map(card)) {
      for (const tc of [-3, -1, 0, 1, 2, 3, 4, 5]) {
        const got = countPlay(h, up, allowed, tc, settings);
        const want = BlackjackCounting.countPlay(h, up, allowed, advise(h, up, allowed, settings), tc, rules);
        assert.deepEqual(got, want);
        if (got.deviation) deviations++;
      }
    }
  }
  assert.ok(deviations > 0);
  // 16 vs 10 stands at true count 0, hits below it (basic hits).
  assert.equal(countPlay(hand('10', '6'), card('10'), { canDouble: false, canSplit: false, canSurrender: false }, 1, {}).action, 'stand');
});
