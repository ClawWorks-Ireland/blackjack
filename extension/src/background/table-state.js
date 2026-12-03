// Table state from the platform's frames (#277): pure, no chrome calls, no timers, inputs never changed.
// Ported from the old package's service-worker.js:48-134 and parseCard (card-engine.js:35), page adapter only:
// it reads cards, seats, the phase, the game id and the shoe position, and works out no values or totals.
import { Blackjack } from '../../engine/index.js';

// The platform sends 2-character cards, rank then suit, `T` for a ten (the same on both platforms).
const SUIT_OF = { H: '♥', D: '♦', C: '♣', S: '♠' };

/** A platform card as an engine card `{ rank, suit }`; a face-down or unreadable card gives null. */
export function toCard(raw) {
  if (typeof raw !== 'string' || raw.length !== 2) return null;
  const r = raw[0].toUpperCase();
  const rank = r === 'T' ? '10' : r;
  const suit = SUIT_OF[raw[1].toUpperCase()];
  return Blackjack.RANKS.includes(rank) && Blackjack.SUITS.includes(suit) ? { rank, suit } : null;
}

export function emptyTable() {
  return { platform: null, gameId: null, phase: 'idle', dealer: [], seats: [], seen: [], cardsOut: null };
}

const cardsOf = (list) => (Array.isArray(list) ? list : []).map(toCard).filter((c) => c !== null);

// The old package had no split shape (seat.cards is flat). A seat with `hands: [{ cards }]` is an
// unverified, fixture-only assumption; more than one hand means the seat split.
function seatsOf(list) {
  return list.map((s, i) => {
    const id = s?.id ?? s?.seatId;
    const raw = Array.isArray(s?.hands) && s.hands.length > 0 ? s.hands : [{ cards: s?.cards }];
    const split = raw.length > 1;
    const hands = raw.map((h) => {
      const cards = cardsOf(h?.cards);
      return { cards, fromSplit: split, splitAces: split && cards[0]?.rank === 'A' };
    });
    return { seat: id == null ? `#${i}` : String(id), hands };
  });
}

// service-worker.js:276-281
const phaseOf = (betting) => (betting === 'BetsOpen' ? 'betting' : betting === 'BetsClosed' ? 'dealing' : 'idle');

// parseGameData (:135-154): seats and dealer are replaced only when the frame carries them.
function withGameData(t, gameData) {
  if (!gameData) return t;
  const next = { ...t };
  if (Array.isArray(gameData.seats)) next.seats = seatsOf(gameData.seats);
  if (gameData.dealerHand) next.dealer = cardsOf(gameData.dealerHand.cards);
  return next;
}

const withCardsOut = (t, n) => (typeof n === 'number' ? { ...t, cardsOut: n } : t);

// The cards of each owner of a table, in table order: the dealer, then each seat (all its hands together).
// Dealer and seats are kept apart by the key prefix, so a seat never shares an owner with the dealer.
function ownersOf(t) {
  const owners = new Map([['d', t.dealer]]);
  for (const s of t.seats) {
    const key = `s${s.seat}`;
    owners.set(key, [...(owners.get(key) ?? []), ...s.hands.flatMap((h) => h.cards)]);
  }
  return owners;
}

const keyOf = (c) => c.rank + c.suit;

// The cards of `next` that `prev` did not already show, per owner (a multiset diff on rank + suit).
function newCards(prev, next) {
  const before = ownersOf(prev);
  const added = [];
  for (const [owner, cards] of ownersOf(next)) {
    const held = new Map();
    for (const c of before.get(owner) ?? []) held.set(keyOf(c), (held.get(keyOf(c)) ?? 0) + 1);
    for (const c of cards) {
      const n = held.get(keyOf(c)) ?? 0;
      if (n > 0) held.set(keyOf(c), n - 1);
      else added.push(c);
    }
  }
  return added;
}

/** The table after one frame `{ platform, msg }`. Frames of unknown type, or without args, change nothing. */
export function applyFrame(table, frame) {
  const next = nextTable(table, frame);
  if (next === table) return table;
  const reshuffled = typeof table.cardsOut === 'number' && typeof next.cardsOut === 'number' && next.cardsOut < table.cardsOut;
  return { ...next, seen: [...(reshuffled ? [] : table.seen), ...newCards(table, next)] };
}

function nextTable(table, frame) {
  const msg = frame?.msg;
  const args = msg?.args;
  if (typeof msg?.type !== 'string' || !args) return table;
  const t = { ...table, platform: frame.platform ?? table.platform };
  switch (msg.type.split('.')[1]) {
    case 'tableState': {
      const game = args.currentGame;
      const next = withGameData(withCardsOut(t, args.shoeCardsOut), game?.gameData);
      return game?.betting ? { ...next, phase: phaseOf(game.betting) } : next;
    }
    case 'newGame': {
      const id = args.gameId ?? null;
      const next = withCardsOut(t, args.shoeCardsOut);
      if (id !== null && id === table.gameId) return next; // a repeat: the round stays as it is
      return { ...next, gameId: id ?? table.gameId, phase: 'betting', dealer: [], seats: [] };
    }
    case 'gameState': {
      let next = t;
      if (args.betting) next = { ...next, phase: phaseOf(args.betting) };
      if (args.dealing === 'Dealing') next = { ...next, phase: 'dealing' };
      return withGameData(next, args.gameData);
    }
    case 'resolved':
      return { ...t, phase: 'resolved' };
    case 'encodedShoeState':
      return withCardsOut(t, args.shoeCardsOut ?? args.stats?.shoeCardsOut);
    default:
      return table;
  }
}
