// Headless simulator for the extension (#204). Every round is dealt, played and paid by the
// engine's Game; decisions come from advise (#202). Every random choice comes from a seed.
import { Blackjack } from './engine/index.js';
import { advise, rulesFromSettings } from './advice.js';

const STRATEGIES = ['always-stand', 'always-hit', 'basic', 'custom'];
const DEFAULT_SEED = 1;

/** What the table lets the player do now, in the shape `advise` takes. */
const allowedNow = (g) => ({
  canHit: g.canHit(), canDouble: g.canDouble(), canSplit: g.canSplit(), canSurrender: g.canSurrender(),
});

function pickAction(g, strategy, settings, custom, onDecision) {
  const hand = g.currentHand;
  const allowed = allowedNow(g);
  if (strategy === 'always-hit') return allowed.canHit ? 'hit' : 'stand';
  if (strategy === 'custom') return custom.shift() ?? 'stand';
  if (strategy !== 'basic') return 'stand';
  const cards = hand.cards.map(({ rank, suit }) => ({ rank, suit }));
  if (onDecision) onDecision({ cards, upcard: g.dealer[0], allowed, settings });
  const { action } = advise(cards, g.dealer[0], allowed, settings);
  const ok = { hit: allowed.canHit, double: allowed.canDouble, split: allowed.canSplit, surrender: allowed.canSurrender, stand: true };
  return ok[action] ? action : 'stand';
}

/**
 * Play a scenario on the engine. `opts.seed` (default 1) fixes every shoe; the seed used is
 * reported. `opts.hands` caps the hands; `opts.onDecision` sees each basic-strategy decision.
 */
export function simulate(scenario, opts = {}) {
  const sc = scenario || {};
  const seed = String(opts.seed ?? sc.seed ?? DEFAULT_SEED);
  const strategy = sc.strategy ?? 'always-stand';
  if (!STRATEGIES.includes(strategy)) throw new Error(`Unknown strategy ${strategy}`);
  const startingBankroll = sc.startingBankroll ?? 1000;
  const bet = sc.bet ?? 25;
  const minBet = sc.minBet ?? Math.min(bet, 10);
  const maxHands = opts.hands ?? sc.maxHands ?? 1000;
  const rules = rulesFromSettings(sc);
  const settings = { ...rules, surrender: rules.lateSurrender };
  const g = new Blackjack.Game({
    ...rules, bankroll: startingBankroll, minBet, maxBet: sc.maxBet ?? startingBankroll,
    penetration: sc.penetration ?? 0.75, seed, rng: Blackjack.seededRng(Blackjack.hashSeed(seed)),
  });
  const decisions = new Map((sc.decisions ?? []).map((d) => [d.hand, [...d.actions]]));

  const hands = [];
  for (let n = 1; n <= maxHands && g.bankroll >= minBet; n++) {
    const stake = Math.min(bet, g.bankroll);
    g.deal(stake);
    if (g.phase === 'insurance') g.declineInsurance();
    const custom = decisions.get(n) ?? [];
    while (g.phase === 'player') {
      const action = pickAction(g, strategy, settings, custom, opts.onDecision);
      if (action === 'hit') g.hit();
      else if (action === 'double') g.double();
      else if (action === 'split') g.split();
      else if (action === 'surrender') g.surrender();
      else g.stand();
    }
    hands.push({ hand: n, bet: stake, outcomes: g.results.map((r) => r.outcome), net: g.net, bankroll: g.bankroll });
  }
  const count = (o) => hands.reduce((sum, h) => sum + h.outcomes.filter((x) => x === o).length, 0);
  return {
    seed, strategy, startingBankroll, endingBankroll: g.bankroll, pnl: g.bankroll - startingBankroll,
    handsPlayed: hands.length, wins: count('win'), blackjacks: count('blackjack'), losses: count('lose'),
    busts: count('bust'), pushes: count('push'), surrenders: count('surrender'), shuffles: g.shuffles, hands,
  };
}
