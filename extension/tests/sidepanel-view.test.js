import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlackjackCounting } from '../engine/index.js';
import { phaseView, countView, betView, cardText, handView, seatsView } from '../src/sidepanel/view.js';

const VIEW = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'sidepanel', 'view.js');

test('phase classes', () => {
  for (const p of ['idle', 'betting', 'dealing', 'resolved']) {
    const v = phaseView(p);
    assert.equal(v.className, `phase-${p}`);
    assert.equal(typeof v.text, 'string');
    assert.ok(v.text.length > 0);
  }
  assert.equal(phaseView('weird').className, 'phase-idle');
  assert.equal(phaseView('weird').text, phaseView('idle').text);
  assert.equal(phaseView(undefined).className, 'phase-idle');
});

test('count formatting', () => {
  const v = countView({ running: 3, trueCount: 1.5, decksLeft: 5.48, penetration: 0.31 });
  assert.equal(v.running, '+3');
  assert.equal(v.trueCount, BlackjackCounting.formatTrue(1.5));
  assert.equal(v.decksLeft, '5.5');
  assert.equal(v.penetration, '31%');
  assert.equal(v.tone, 'positive');

  const neg = countView({ running: -4, trueCount: -2, decksLeft: 3, penetration: 0.5 });
  assert.equal(neg.tone, 'negative');
  assert.equal(neg.running, '-4');
  assert.equal(countView({ running: 0, trueCount: 0, decksLeft: 6, penetration: 0 }).tone, 'neutral');

  const none = countView(null);
  for (const k of ['running', 'trueCount', 'decksLeft', 'penetration']) assert.equal(none[k], '—');
  assert.equal(none.tone, 'neutral');
});

test('bet text comes from the message and adds no labels', () => {
  assert.equal(betView({ units: 3, trueCount: 2 }).text, 'Bet 3 units (true count +2)');
  assert.equal(betView({ units: 12, trueCount: 7 }).text, 'Bet 12 units (true count +7)');
  assert.equal(betView(null).text, 'No bet advice');
});

test('cards read rank then suit', () => {
  assert.equal(cardText({ rank: '10', suit: '♥' }), '10♥');
  assert.equal(cardText({ rank: 'A', suit: '♠' }), 'A♠');
});

test('every engine action has a class', () => {
  for (const action of ['hit', 'stand', 'double', 'split', 'surrender']) {
    const v = handView({ cards: [], total: 12, soft: false, advice: { action, label: 'L', reason: 'R' } });
    assert.equal(v.actionClass, `action-${action}`);
    assert.equal(v.actionText, 'L');
  }
  assert.equal(handView({ cards: [], total: 12, soft: false, advice: { action: 'fold', label: 'x', reason: '' } }).actionClass, 'action-none');
  const none = handView({ cards: [], total: 12, soft: false, advice: null });
  assert.equal(none.actionClass, 'action-none');
  assert.equal(none.actionText, '');
});

test('soft totals read Soft', () => {
  assert.equal(handView({ cards: [], total: 17, soft: true, advice: null }).total, 'Soft 17');
  assert.equal(handView({ cards: [], total: 17, soft: false, advice: null }).total, '17');
});

test('hand cards are shown as card text', () => {
  const v = handView({ cards: [{ rank: '10', suit: '♥' }, { rank: '7', suit: '♣' }], total: 17, soft: false, advice: null });
  assert.deepEqual(v.cards, ['10♥', '7♣']);
});

test('seats keep their order', () => {
  const hand = (total, action) => ({
    cards: [{ rank: '9', suit: '♠' }], total, soft: false,
    advice: action ? { action, label: action.toUpperCase(), reason: 'r' } : null,
  });
  const rows = seatsView([
    { seat: 'A', hands: [hand(12, 'hit')] },
    { seat: 'B', hands: [hand(8, 'split'), hand(18, 'stand')] },
  ]);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.seat), ['A', 'B', 'B']);
  assert.deepEqual(rows.map((r) => r.total), ['12', '8', '18']);
  assert.deepEqual(rows.map((r) => r.actionClass), ['action-hit', 'action-split', 'action-stand']);
  assert.deepEqual(seatsView([]), []);
  assert.deepEqual(seatsView(null), []);
});

test('the view has no DOM or chrome calls', () => {
  const text = fs.readFileSync(VIEW, 'utf8');
  assert.doesNotMatch(text, /\bdocument\b|\bwindow\b|\bchrome\./);
});
