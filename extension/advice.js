// The extension's only source of advice: the engine's basic strategy (#202).
import { Blackjack, BlackjackStrategy, BlackjackRules, BlackjackCounting } from './engine/index.js';

export const { cardValue, handValue, isBlackjack } = Blackjack;

const SAME_KEYS = ['decks', 'h17', 'das', 'enhc', 'obo', 'doubleOn', 'payout', 'rsa'];

/** The extension's rule settings as engine rules; unknown or missing values fall back to the engine default. */
export function rulesFromSettings(settings) {
  const s = settings && typeof settings === 'object' ? settings : {};
  const mapped = {};
  for (const k of SAME_KEYS) if (s[k] !== undefined) mapped[k] = s[k];
  if (s.surrender !== undefined) mapped.lateSurrender = s.surrender;
  return BlackjackRules.normalizeRules(mapped);
}

export const advise = (cards, upcard, allowed, settings) =>
  BlackjackStrategy.recommend(cards, upcard, allowed, rulesFromSettings(settings));

export const insurance = (evenMoney) => BlackjackStrategy.insuranceAdvice(evenMoney);

// Counting and bets (#203): thin wrappers over the engine's BlackjackCounting.

/** The counting systems the extension offers: Hi-Lo, the only one in the old package (extension/IMPORT.md "Counting"). */
export const COUNTING_SYSTEMS = ['hilo'];

/** The old package's count-aware bet settings (scenarios/sample.json: min 10, unit 25, max 500; bankroll 1000). */
export const BET_DEFAULTS = Object.freeze({ min: 10, unit: 25, max: 500, bankroll: 1000 });

export const tagOf = (card, system = 'hilo') => BlackjackCounting.tagOf(card, system);

/** Sum of the engine's tags over the cards seen so far; KO starts from koStart(decks), the balanced systems from 0. */
export function runningCount(seenCards, system = 'hilo', decks = 6) {
  const start = system === 'ko' ? BlackjackCounting.koStart(decks) : 0;
  return seenCards.reduce((n, c) => n + tagOf(c, system), start);
}

export const trueCount = (running, decksLeft) => BlackjackCounting.trueCount(running, decksLeft);

/** Basic strategy's advice, adjusted by the engine's index plays for the true count `tc`. */
export const countPlay = (cards, upcard, allowed, tc, settings) =>
  BlackjackCounting.countPlay(cards, upcard, allowed, advise(cards, upcard, allowed, settings), tc, rulesFromSettings(settings));

export const suggestedBet = (tc, opts) => BlackjackCounting.suggestedBet(tc, opts);
