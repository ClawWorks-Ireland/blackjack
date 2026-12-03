import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyTable, applyFrame } from '../src/background/table-state.js';
import { Blackjack } from '../engine/index.js';
import * as F from './fixtures/frames.js';

const run = (...frames) => frames.reduce((t, f) => applyFrame(t, f), emptyTable());
const n = (...frames) => run(...frames).seen.length;

test('repeated frames count each card once', () => {
  assert.equal(n(F.dealHard11v6), 3);
  assert.equal(n(F.dealHard11v6, F.dealHard11v6, F.dealHard11v6), 3);
  assert.equal(n(F.dealHard5v6, F.hitHard10), 4);
});

test('a repeat of a resolved round adds nothing', () => {
  const t = run(F.newGameA, F.dealerReveals, F.resolved, F.tableStateOfDealerReveals);
  assert.equal(t.seen.length, 5);
  assert.equal(t.gameId, 'g1');
});

test('a repeated newGame adds nothing', () => {
  assert.equal(n(F.newGameA, F.dealHard11v6, F.newGameA, F.dealHard11v6), 3);
});

test('an emptied table counts the next deal in full', () => {
  assert.equal(n(F.dealHard11v6, F.tableStateNewRound, F.dealHard11v6), 6);
  assert.equal(n(F.newGameA, F.dealHard11v6, F.newGameB, F.dealHard11v6), 6);
  assert.equal(n(F.newGameNoId, F.dealHard11v6, F.newGameNoId, F.dealSoftA24v6), 7);
});

test('a split adds only the new cards', () => {
  assert.equal(n(F.dealEights), 3);
  const t = run(F.dealEights, F.splitEights);
  assert.equal(t.seen.length, 5);
  const last = t.seen.slice(-2).map((c) => c.rank + c.suit).sort();
  assert.deepEqual(last, ['2♣', '5♥']);
});

test('two seats with the same cards both count', () => {
  assert.equal(n(F.dealTwoSeatsNoIds), 5);
});

test('a card dropped mid-round counts once more', () => {
  const dropped = { platform: 'evolution', msg: { type: 'bj.gameState', args: { gameData: { seats: [{ id: 1, cards: ['8S'] }], dealerHand: { cards: ['6C', null] } } } } };
  assert.equal(n(F.dealEights, dropped, F.splitEights), 6);
});

test('a shuffle empties seen, a new game keeps it', () => {
  assert.equal(n(F.dealHard11v6, F.shoe40, F.shoe52), 3);
  assert.equal(n(F.dealHard11v6, F.shoe40, F.shoe52, F.shoe4), 0);
  assert.equal(n(F.newGameA, F.dealHard11v6, F.shoe40, F.newGameB), 3);
});

test('seen holds engine cards', () => {
  let t = emptyTable();
  let some = false;
  for (const f of Object.values(F)) {
    t = applyFrame(t, f);
    for (const c of t.seen) {
      assert.ok(Blackjack.RANKS.includes(c.rank), c.rank);
      assert.ok(Blackjack.SUITS.includes(c.suit), c.suit);
    }
    if (t.seen.length > 0) some = true;
  }
  assert.ok(some);
});
