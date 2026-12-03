// The extension's only source of advice: the engine's basic strategy (#202).
import { Blackjack, BlackjackStrategy, BlackjackRules } from './engine/index.js';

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
