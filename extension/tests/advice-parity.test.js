import test from 'node:test';
import assert from 'node:assert/strict';
import { advise, insurance, rulesFromSettings, handValue, cardValue, isBlackjack } from '../advice.js';
import { BlackjackStrategy, BlackjackRules } from '../engine/index.js';

const card = (rank) => ({ rank, suit: 'S' });
const hand = (...ranks) => ranks.map(card);
const UPS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'A'].map(card);
const ALL = { canDouble: true, canSplit: true, canSurrender: true };

/** One two-or-more-card hand per hard total 5-21, soft total 13-21 and pair. */
function hands() {
  const out = [];
  for (let t = 5; t <= 21; t++) {
    if (t === 21) out.push(hand('10', '5', '6'));
    else if (t === 11) out.push(hand('2', '9'));
    else if (t <= 10) out.push(hand('2', String(t - 2)));
    else out.push(hand('10', String(t - 10)));
  }
  for (let t = 13; t <= 21; t++) out.push(hand('A', String(t - 11)));
  for (const r of ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'K']) out.push(hand(r, r));
  return out;
}

function parity(settings) {
  const rules = rulesFromSettings(settings);
  let n = 0;
  for (const h of hands()) {
    for (const up of UPS) {
      assert.deepEqual(advise(h, up, ALL, settings), BlackjackStrategy.recommend(h, up, ALL, rules),
        `${h.map((c) => c.rank)} vs ${up.rank}`);
      n++;
    }
  }
  assert.equal(n, 37 * UPS.length); // 17 hard, 9 soft, 11 pairs
}

test('advice matches recommend under the default rules', () => parity({}));

test('advice matches recommend under H17, no DAS, 1 deck', () => parity({ h17: true, das: false, decks: 1 }));

test('a 3-card hand never gets double', () => {
  const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10'];
  let n = 0;
  for (const a of ranks) for (const b of ranks) for (const c of ranks) {
    const h = hand(a, b, c);
    const { total, soft } = handValue(h);
    const hard911 = !soft && total >= 9 && total <= 11;
    const soft1318 = soft && total >= 13 && total <= 18;
    if (!hard911 && !soft1318) continue;
    for (const up of UPS) {
      for (const settings of [{}, { h17: true, decks: 1 }]) {
        const r = advise(h, up, { canDouble: false, canSplit: false, canSurrender: false }, settings);
        assert.notEqual(r.action, 'double', `${a},${b},${c} vs ${up.rank}`);
        n++;
      }
    }
  }
  assert.ok(n > 100);
});

test('rule settings map onto normalizeRules', () => {
  const D = BlackjackRules.DEFAULT_RULES;
  assert.deepEqual(rulesFromSettings(), D);
  assert.deepEqual(rulesFromSettings({}), D);
  for (const decks of [1, 2, 6, 8]) assert.equal(rulesFromSettings({ decks }).decks, decks);
  for (const h17 of [true, false]) assert.equal(rulesFromSettings({ h17 }).h17, h17);
  for (const das of [true, false]) assert.equal(rulesFromSettings({ das }).das, das);
  for (const surrender of [true, false]) assert.equal(rulesFromSettings({ surrender }).lateSurrender, surrender);
  assert.equal(rulesFromSettings({ enhc: true }).enhc, true);
  assert.equal(rulesFromSettings({ enhc: true, obo: true }).obo, true);
  assert.equal(rulesFromSettings({ obo: true }).obo, false); // OBO needs ENHC
  for (const doubleOn of ['any', '9-11', '10-11']) assert.equal(rulesFromSettings({ doubleOn }).doubleOn, doubleOn);
  for (const payout of [1.5, 1.2]) assert.equal(rulesFromSettings({ payout }).payout, payout);
  assert.equal(rulesFromSettings({ rsa: true }).rsa, true);
  // Unknown values fall back to the engine default.
  const bad = { decks: 4, h17: 'yes', das: 1, surrender: 'late', enhc: null, doubleOn: '8-11', payout: 2, rsa: 'x' };
  assert.deepEqual(rulesFromSettings(bad), D);
  assert.deepEqual(rulesFromSettings('nope'), D);
});

test('insurance and hand values come from the engine', () => {
  assert.deepEqual(insurance(), BlackjackStrategy.insuranceAdvice());
  assert.deepEqual(insurance(true), BlackjackStrategy.insuranceAdvice(true));
  assert.equal(insurance(true).action, 'no-insurance');
  assert.deepEqual(handValue(hand('A', '6')), { total: 17, soft: true });
  assert.equal(cardValue(card('K')), 10);
  assert.equal(isBlackjack(hand('A', 'K')), true);
});
