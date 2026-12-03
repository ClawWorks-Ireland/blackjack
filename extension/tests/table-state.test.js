import test from 'node:test';
import assert from 'node:assert/strict';
import { toCard, emptyTable, applyFrame } from '../src/background/table-state.js';
import { Blackjack } from '../engine/index.js';
import * as F from './fixtures/frames.js';

const run = (...frames) => frames.reduce((t, f) => applyFrame(t, f), emptyTable());
const c = (rank, suit) => ({ rank, suit });
const hand = (table, i = 0) => table.seats[i].hands[0].cards;

test('toCard reads each platform\'s card format', () => {
  const letters = { H: '♥', D: '♦', C: '♣', S: '♠' };
  for (const platform of ['evolution', 'pragmatic']) {
    for (const r of ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K']) {
      for (const [s, suit] of Object.entries(letters)) {
        const rank = r === 'T' ? '10' : r;
        assert.deepEqual(toCard(`${r}${s}`), { rank, suit }, `${platform} ${r}${s}`);
        assert.ok(Blackjack.RANKS.includes(rank) && Blackjack.SUITS.includes(suit));
      }
    }
  }
  assert.deepEqual(toCard('td'), c('10', '♦'));
  for (const bad of [null, undefined, '', 'X', '??', '1H', '10H', 'AX', 7]) assert.equal(toCard(bad), null, String(bad));
});

test('a deal frame fills seats and dealer', () => {
  const t = run(F.dealHard11v6);
  assert.equal(t.phase, 'dealing');
  assert.equal(t.platform, 'evolution');
  assert.deepEqual(t.dealer, [c('6', '♦')]);
  assert.deepEqual(t.seats, [{ seat: '1', hands: [{ cards: [c('5', '♥'), c('6', '♣')], fromSplit: false, splitAces: false }] }]);
  assert.deepEqual(run(F.dealerReveals).dealer, [c('6', '♦'), c('10', '♣')]);
  assert.deepEqual(hand(run(F.dealSoftA24v6)), [c('A', '♠'), c('2', '♦'), c('4', '♣')]);
  assert.deepEqual(hand(run(F.dealHard5v6, F.hitHard10)), [c('2', '♠'), c('3', '♦'), c('5', '♥')]);
});

test('a table state frame fills the table and the phase', () => {
  const t = run(F.tableStateOfDealerReveals);
  assert.equal(t.phase, 'dealing');
  assert.equal(t.platform, 'pragmatic');
  assert.deepEqual(t.seats, run(F.dealerReveals).seats);
  assert.deepEqual(t.dealer, run(F.dealerReveals).dealer);
  const next = applyFrame(t, F.tableStateNewRound);
  assert.equal(next.phase, 'betting');
  assert.deepEqual(next.dealer, []);
  assert.deepEqual(hand(next), []);
});

test('a split marks fromSplit', () => {
  const eights = run(F.dealEights, F.splitEights).seats[0].hands;
  assert.equal(eights.length, 2);
  assert.deepEqual(eights.map((h) => h.fromSplit), [true, true]);
  assert.deepEqual(eights.map((h) => h.splitAces), [false, false]);
  assert.deepEqual(eights[0].cards, [c('8', '♠'), c('5', '♥')]);
  const aces = run(F.splitAces).seats[0].hands;
  assert.deepEqual(aces.map((h) => [h.fromSplit, h.splitAces]), [[true, true], [true, true]]);
});

test('id-less seats get their index', () => {
  assert.deepEqual(run(F.dealTwoSeatsNoIds).seats.map((s) => s.seat), ['#0', '#1']);
});

test('the game id follows the frames', () => {
  const a = run(F.newGameA);
  assert.equal(a.gameId, 'g1');
  assert.equal(a.phase, 'betting');
  assert.equal(applyFrame(a, F.dealHard11v6).gameId, 'g1');
  assert.equal(applyFrame(a, F.tableStateNewRound).gameId, 'g1');
  assert.equal(applyFrame(a, F.newGameB).gameId, 'g2');
  assert.equal(applyFrame(a, F.newGameNoId).gameId, 'g1');
});

test('newGame clears the table only for another game', () => {
  const dealt = run(F.newGameA, F.dealHard11v6);
  const again = applyFrame(dealt, F.newGameA);
  assert.deepEqual(again.dealer, dealt.dealer);
  assert.deepEqual(again.seats, dealt.seats);
  assert.equal(again.phase, 'dealing');
  const other = applyFrame(again, F.newGameB);
  assert.deepEqual([other.dealer, other.seats], [[], []]);
  assert.equal(other.phase, 'betting');
  const noId = applyFrame(dealt, F.newGameNoId);
  assert.deepEqual([noId.dealer, noId.seats], [[], []]);
  const bare = applyFrame(run(F.dealHard11v6), F.newGameNoId);
  assert.deepEqual([bare.dealer, bare.seats, bare.gameId], [[], [], null]);
});

test('resolved keeps the cards', () => {
  const before = run(F.newGameA, F.dealerReveals);
  const after = applyFrame(before, F.resolved);
  assert.equal(after.phase, 'resolved');
  assert.deepEqual(after.dealer, before.dealer);
  assert.deepEqual(after.seats, before.seats);
});

test('cardsOut follows the shoe state', () => {
  assert.equal(emptyTable().cardsOut, null);
  let t = emptyTable();
  const seen = [];
  for (const f of [F.shoe40, F.shoe52, F.shoe4]) {
    t = applyFrame(t, f);
    seen.push(t.cardsOut);
  }
  assert.deepEqual(seen, [40, 52, 4]);
  assert.equal(applyFrame(t, { platform: 'evolution', msg: { type: 'bj.newGame', args: { gameId: 'g1', shoeCardsOut: 7 } } }).cardsOut, 7);
});

test('unknown frames change nothing', () => {
  const t = run(F.newGameA, F.dealerReveals, F.shoe40);
  assert.deepEqual(applyFrame(t, F.unknownFrame), t);
  for (const bad of [null, {}, { msg: {} }, { msg: { type: 'bj.newGame' } }, { msg: { type: 'nodot', args: {} } }]) {
    assert.deepEqual(applyFrame(t, bad), t);
  }
});

const deepFreeze = (o) => {
  if (o && typeof o === 'object') Object.values(o).forEach(deepFreeze);
  return Object.freeze(o);
};

test('applyFrame does not mutate its input', () => {
  const frames = Object.values(F);
  let t = emptyTable();
  for (const f of frames) {
    const table = deepFreeze(structuredClone(t));
    const frozen = deepFreeze(structuredClone(f));
    t = applyFrame(table, frozen);
    assert.deepEqual(table, deepFreeze(structuredClone(table)));
  }
  const snapshot = structuredClone(F.dealerReveals);
  applyFrame(emptyTable(), F.dealerReveals);
  assert.deepEqual(F.dealerReveals, snapshot);
});

test('seen stays empty', () => {
  let t = emptyTable();
  for (const f of Object.values(F)) {
    t = applyFrame(t, f);
    assert.deepEqual(t.seen, []);
  }
});
