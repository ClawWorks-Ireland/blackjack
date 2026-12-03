// Side-panel display text (#278): pure, no DOM, no chrome calls. It maps the STATE_UPDATE and ADVICE_UPDATE
// messages onto strings and class names. Ported from the old panel's display functions (sidepanel.js:47-185).
// Totals, counts and advice all arrive in the messages; nothing here works one out.
import { BlackjackCounting } from '../../engine/index.js';

const DASH = '—';
const PHASES = {
  idle: 'Idle',
  betting: 'Betting Open',
  dealing: 'Dealing',
  resolved: 'Resolved',
};
const ACTIONS = ['hit', 'stand', 'double', 'split', 'surrender'];

/** `{ text, className }` for the phase badge; an unknown phase shows as idle. */
export function phaseView(phase) {
  const known = Object.hasOwn(PHASES, phase) ? phase : 'idle';
  return { text: PHASES[known], className: `phase-${known}` };
}

/** The count grid's strings, and a tone by the sign of the true count. `null` gives dashes. */
export function countView(count) {
  if (!count) return { running: DASH, trueCount: DASH, decksLeft: DASH, penetration: DASH, tone: 'neutral' };
  const tc = count.trueCount;
  return {
    running: BlackjackCounting.signed(count.running),
    trueCount: BlackjackCounting.formatTrue(tc),
    decksLeft: Number(count.decksLeft).toFixed(1),
    penetration: `${Math.round(count.penetration * 100)}%`,
    tone: tc > 0 ? 'positive' : tc < 0 ? 'negative' : 'neutral',
  };
}

/** `{ text }` for the bet line, straight from the message's units and true count. */
export function betView(bet) {
  if (!bet) return { text: 'No bet advice' };
  const unit = bet.units === 1 ? 'unit' : 'units';
  return { text: `Bet ${bet.units} ${unit} (true count ${BlackjackCounting.signed(bet.trueCount)})` };
}

/** An engine card `{ rank, suit }` as text, e.g. `10♥` (the suit is already its symbol). */
export function cardText(card) {
  return `${card.rank}${card.suit}`;
}

/** One hand's row: card texts, the total as given (Soft when soft) and the engine's advice label. */
export function handView(hand) {
  const advice = hand.advice ?? null;
  return {
    cards: (hand.cards ?? []).map(cardText),
    total: hand.soft ? `Soft ${hand.total}` : String(hand.total),
    actionText: advice?.label ?? '',
    actionClass: advice && ACTIONS.includes(advice.action) ? `action-${advice.action}` : 'action-none',
  };
}

/** One row per hand, in seat order; a split seat gives one row per hand. */
export function seatsView(seats) {
  return (Array.isArray(seats) ? seats : []).flatMap((s) => (s.hands ?? []).map((h) => ({ seat: s.seat, ...handView(h) })));
}
