`packages/casino-advisor/` at ClawWorks-Ireland/botversusbot.com@984883c, moved by #198.

This file is a map of the **source package**, not of this directory. No file listed here has been copied into `extension/` (slice #270 copies nothing). Every path, line count and `file:line` below refers to the source package at that commit, and every "package" below means that source package. `extension/` itself holds only `engine/`, `package.json`, `scripts/embed-engine.js`, `tests/` and this file. In particular, `extension/package.json` here is a different, minimal file from the source `package.json` described in the first table.

## Files

| Path (relative to the source package) | Lines | Kind | What it does; imports |
| --- | --- | --- | --- |
| `manifest.json` | 67 | browser | MV3 manifest "Casino Advisor" 0.1.0: permissions, host permissions, service worker (module), two content scripts, side panel, action and icons. Imports none. |
| `package.json` | 15 | doc | npm metadata: `"type": "module"`, scripts `test` (node --test on both test files), `test:engine`, `test:sim`, `sim` (`node simulator.js`); no dependencies. Imports none. |
| `README.md` | 200 | doc | Describes the extension (WebSocket interception, Hi-Lo count, basic strategy 8-deck S17, bet sizing 1-5x unit, side panel), architecture, install, usage, tests, headless simulator, scenario schema, CLI flags and known limitations. Imports none. |
| `src/shared/card-engine.js` | 348 | rules (all, lines 1-348) | ES module: `parseCard` (:35), `handTotal` (:56), `HiLoCounter` class (:92-176), hard/soft/pair strategy tables (:202-248), `basicStrategy` (:256), `betSizing` (:337). Imports none. |
| `src/background/service-worker.js` | 282 | browser (lines 1-282; the strategy and advice calls are at :182-212) | MV3 service worker: keeps game state, handles `tableState`, `newGame`, `gameState`, `resolved`, `encodedShoeState` events (:48-124, :251-256), parses `seats`/`dealerHand` (and Baccarat `playerHand`/`bankerHand`) (:135-176), computes advice (:182-212), sends `STATE_UPDATE`/`ADVICE_UPDATE` (:218-236), opens the side panel on action click (:269-271). Imports `../shared/card-engine.js` (`parseCard`, `handTotal`, `HiLoCounter`, `basicStrategy`, `betSizing`) (:9). |
| `src/content/inject.js` | 105 | browser | MAIN-world script: replaces `window.WebSocket` (:87-103), tells Evolution (`egcvi.com`, `evo-games.com`, `evolution.com`, :19) from Pragmatic (`pragmaticplaylive.net`, `pragmatic-play.com`, :20) by URL, and `window.postMessage`s each string JSON frame whose `type` contains a `.` as `{__casinoAdvisor: true, source, platform, msg}` (:46-51, :59-83). Imports none. |
| `src/content/bridge.js` | 24 | browser | Isolated-world content script: listens for `window` `message` events from the same frame carrying `__casinoAdvisor` and relays them with `chrome.runtime.sendMessage` (:13-23). Imports none. |
| `src/sidepanel/sidepanel.html` | 69 | browser | Side panel markup: header with phase badge, count grid (running count, true count, decks left, penetration), bet sizing section, play advice section (dealer upcard, per-seat container), "no table detected" notice. Links `sidepanel.css` (:7) and loads `sidepanel.js` as a module (:66). |
| `src/sidepanel/sidepanel.css` | 182 | browser | Dark-theme styles for the side panel: colour variables (:3-14), phase badge classes `phase-idle/betting/dealing/resolved` (:48-51), count grid, advice sections, seat rows, action badges `action-H/S/D/SP` (:167-170; no `action-SU`), no-table notice. Imports none. |
| `src/sidepanel/sidepanel.js` | 186 | browser | Side panel controller (loaded as a module, no `import`): listens for `STATE_UPDATE` and `ADVICE_UPDATE` messages (:30-41), updates phase badge, count display and colours (:47-66, :159-185), bet advice and per-seat advice rows (:72-153). Imports none. |
| `src/sim/shoe.js` | 130 | rules (all, lines 1-130) | Simulator `Shoe` class: builds a multi-deck shoe, Fisher-Yates shuffle with injectable `rng` (:33-38), `deal`/`dealN`, `cardsOut`, `cardsRemaining`, `shouldReshuffle`, `penetrationReached`, `reshuffle` (:84-128). Imports none. |
| `src/sim/game.js` | 550 | rules (all, lines 1-550) | Headless game: `computeAvailableActions` (:48-70), `runDealer` stands on all 17s (:78-87), `resolveHand` settlement and payouts (:97-120), `BlackjackGame` with `startHand`, `step` (hit, stand, double, split, surrender), `_runDealerAndSettle`, `_settle` (:125-451), `SessionTracker` bankroll and stats (:457-549). Imports `parseCard`, `handTotal`, `HiLoCounter` from `../shared/card-engine.js` (:36). |
| `simulator.js` | 263 | rules (lines 73-125 `pickAction`/`pickBet`, 130-250 session loop using the game and shoe); the rest is CLI (arg parsing :51-67, usage text :1-39, entry point :255-262) | Node CLI: loads a scenario JSON, merges CLI overrides (:141-150), builds `Shoe`, `BlackjackGame`, `SessionTracker` (:160-162), plays hands with the chosen strategy and prints a summary (:229-247). Imports `fs` `readFileSync` (:43), `./src/sim/shoe.js` (:44), `./src/sim/game.js` (:45), `./src/shared/card-engine.js` `basicStrategy`, `betSizing`, `handTotal` (:46). |
| `scenarios/sample.json` | 12 | data | Scenario: `basic` strategy, 6 decks, 0.75 penetration, bankroll 1000, bet 25, 100 hands, minBet 10, maxBet 500. Read by `simulator.js` via `--scenario`; imports none. |
| `scenarios/basic-strategy.json` | 12 | data | Scenario: `basic` strategy, 6 decks, 0.75 penetration, bankroll 1000, bet 25, 200 hands, minBet 10, maxBet 500; description says "H17 S17" (:2). Imports none. |
| `scenarios/basic-stand.json` | 12 | data | Scenario: `always-stand` strategy, 6 decks, 0.75 penetration, bankroll 1000, bet 25, 100 hands, minBet 10, maxBet 500. Imports none. |
| `tests/card-engine.test.js` | 307 | test | `node:test` tests for `parseCard` (:22), `handTotal` (:65), `HiLoCounter` (:122), `basicStrategy` (:199), `betSizing` (:278). Imports `node:test`, `node:assert/strict`, `../src/shared/card-engine.js` (:7-16). |
| `tests/simulator.test.js` | 556 | test | `node:test` tests for `Shoe` (:60), game mechanics (:131), blackjack payout 1.5x (:230), double (:270), split (:321), dealer bust (:364), surrender (:391), `SessionTracker` (:409), full shoe run (:477), reshuffle (:527). Imports `node:test`, `node:assert/strict`, `../src/sim/shoe.js`, `../src/sim/game.js`, `../src/shared/card-engine.js` (:9-14). |

Line counts are the last line number the Read tool shows, which is one more than `wc -l` for each file (18 files: 3320 by this count, 3302 by `wc -l`).

## Settings

| Key | Allowed values | Default | Where |
| --- | --- | --- | --- |
| `HiLoCounter.decksTotal` (hard-coded, not read from storage) | number of decks | 8 | `src/shared/card-engine.js:96` |
| `Shoe` option `decks` | integer-like number 1 to 8 (throws `RangeError` otherwise) | 6 | `src/sim/shoe.js:52-53` |
| `Shoe` option `penetration` | number in (0, 1] (throws `RangeError` otherwise) | 0.75 | `src/sim/shoe.js:52`, `:54` |
| `Shoe` option `rng` | function returning a number in [0, 1) | `Math.random` | `src/sim/shoe.js:52` |
| `BLACKJACK_PAYOUT` (constant, not an option) | 1.5 (3:2), payout is `Math.floor(bet * 1.5)` | 1.5 | `src/sim/game.js:38`, `:105` |
| `BlackjackGame` option `minBet` | number | 1 | `src/sim/game.js:130` |
| `BlackjackGame` option `maxBet` | number | `Infinity` | `src/sim/game.js:130` |
| `SessionTracker` option `startingBankroll` | number | 1000 | `src/sim/game.js:461` |
| `SessionTracker` option `minBet` | number | 25 | `src/sim/game.js:461` |
| `SessionTracker` option `maxBet` | number | 500 | `src/sim/game.js:461` |
| Dealer stands on all 17s (S17), hard-coded | none | S17 | `src/sim/game.js:73-86` |
| Surrender always offered on a hand's first action, pays `-Math.ceil(bet / 2)`, hard-coded | none | on | `src/sim/game.js:65-66`, `:441` |
| Simulator `--scenario` (CLI) | path to scenario JSON, required (exits 1 without it) | none | `simulator.js:257-260` |
| Simulator `decks` (`--decks` or scenario `decks`) | integer, then `Shoe` accepts 1 to 8 | 6 | `simulator.js:141` |
| Simulator `penetration` (`--penetration` or scenario `penetration`) | float, then `Shoe` accepts (0, 1] | 0.75 | `simulator.js:142` |
| Simulator `startingBankroll` (`--bankroll` or scenario `startingBankroll`) | integer | 1000 | `simulator.js:143` |
| Simulator `bet` (`--bet` or scenario `bet`) | integer flat bet | 25 | `simulator.js:144` |
| Simulator `maxHands` (`--hands` or scenario `maxHands`) | integer | 999999 | `simulator.js:145` |
| Simulator `minBet` (`--minBet` or scenario `minBet`) | integer | `Math.min(flatBet, 10)` | `simulator.js:146` |
| Simulator `maxBet` (`--maxBet` or scenario `maxBet`) | integer | starting bankroll | `simulator.js:147` |
| Simulator `strategy` (`--strategy` or scenario `strategy`) | `always-stand`, `always-hit`, `basic`, `custom` (header lists these four, :23), and `count-aware` (read only in `pickBet`, :120) | `always-stand` | `simulator.js:148`, `:83`, `:87`, `:93`, `:195`, `:120` |
| Simulator `decisions` (scenario only, for `custom`) | array of `{ hand, actions[] }` | `[]` | `simulator.js:153-157` |
| Simulator `--verbose`, `--json` (CLI flags) | present or absent | off | `simulator.js:149-150` |

The extension itself reads no setting: no file in the package calls `chrome.storage`, although `manifest.json:9` requests the `storage` permission. The settings above belong to the code under `src/shared/`, `src/sim/` and `simulator.js`.

## Counting

- Hi-Lo count values: 2-6 = +1, 7-9 = 0, T/J/Q/K/A = -1 at `src/shared/card-engine.js:19-23`.
- `HiLoCounter` (`src/shared/card-engine.js:92-176`): `addCard` :103, `addCards` :114, `trueCount` = running count / decks remaining, rounded to 1 decimal :122-126, `decksRemaining` floored at 0.5 :132-135, `penetration` :141, `syncShoeCardsOut` resets the count when `shoeCardsOut` drops below `cardsOut` :150-157, `reset` :162.
- Bet sizing by true count (`betSizing`, `src/shared/card-engine.js:337-343`): TC <= 1 gives 1x, <= 2 gives 2x, <= 3 gives 3x, <= 4 gives 4x, above 4 gives 5x. Labels give "max bet" at TC >= 5 (:342).
- `basicStrategy` (`src/shared/card-engine.js:256-329`) takes only `playerCards` and `dealerUpcard`; it does not read the count. The strategy comment says "Infinite Blackjack, 8 decks, S17, no surrender" (:179). `README.md:188` lists "Index updates (deviations from basic strategy at high TC)" as Phase 2 work.
- Count-aware bet rule: when `strategy === 'count-aware'`, `pickBet` multiplies the flat bet by `betSizing(trueCount).multiplier` and clamps it between `minBet` and `maxBet` (`simulator.js:119-125`). The bet is capped at the bankroll at `simulator.js:182`. `pickAction` has no `count-aware` branch, so the play falls to `stand` (`simulator.js:106-107`).
- The simulator reads the true count from `game.counter.trueCount` (`simulator.js:181`); `BlackjackGame` feeds its `HiLoCounter` with `addCards`/`addCard` (`src/sim/game.js:165`, `:269`, `:317`, `:353`, `:398`).
- Hi-Lo is the only counting system in the package. In the extension, the count shown in the side panel comes only from `syncShoeCardsOut` (`src/background/service-worker.js:54`, `:81`, `:121`), because the service worker never adds cards (see Findings, item 2).

## Sites

`manifest.json` `host_permissions` (lines 12-18):

- `*://*.egcvi.com/*`
- `*://*.evo-games.com/*`
- `*://*.evolution.com/*`
- `*://*.pragmaticplaylive.net/*`
- `*://*.pragmatic-play.com/*`

`manifest.json` `content_scripts[0].matches` (lines 25-31, runs `src/content/inject.js`) and `content_scripts[1].matches` (lines 38-44, runs `src/content/bridge.js`), both the same five entries:

- `*://*.egcvi.com/*`
- `*://*.evo-games.com/*`
- `*://*.evolution.com/*`
- `*://*.pragmaticplaylive.net/*`
- `*://*.pragmatic-play.com/*`

## Manifest references

| Path named in the source `manifest.json` | Line | Exists in the source package (not in `extension/`) |
| --- | --- | --- |
| `src/background/service-worker.js` | 20 | yes |
| `src/content/inject.js` | 32 | yes |
| `src/content/bridge.js` | 45 | yes |
| `src/sidepanel/sidepanel.html` | 51 | yes |
| `icons/icon16.png` | 56, 62 | no (no `icons/` directory) |
| `icons/icon48.png` | 57, 63 | no (no `icons/` directory) |
| `icons/icon128.png` | 58, 64 | no (no `icons/` directory) |

## Findings from PR 269

All `file:line` references in this section point into the source package at 984883c, not into `extension/`.

1. `manifest.json` references `icons/icon*.png`, and the package has no `icons/` directory: at `manifest.json:56-58` and `manifest.json:62-64`; the package has no `icons/` directory.
2. The Hi-Lo counter is never fed any cards: at `src/background/service-worker.js:40` (the counter is created) and `:54`, `:81`, `:121` (the only calls on it are `syncShoeCardsOut`); `service-worker.js` never calls `addCard` or `addCards`. Only the simulator feeds the counter, at `src/sim/game.js:165`, `:269`, `:317`, `:353`, `:398`.
3. `allCards` in `service-worker.js` is never used: at `src/background/service-worker.js:168-171` (declared, no later reference; the comment at `:173-175` says the count is resynced from game state, and no code does it).
4. The double and split checks use `bankroll >= bet`: at `src/sim/game.js:53` (double) and `src/sim/game.js:62` (split).
5. A split hand can be doubled after it busts: at `src/sim/game.js:334`. That line is `if (!result.bust && nextIndex < s.playerHands.length)` in the `double` branch: a doubled hand that busts goes to `_runDealerAndSettle` (`:342`) and skips any later split hands. `step` checks only `availableActions` before a double (`:239`), and `computeAvailableActions` has no bust check (`:48-70`).
6. Surrender is allowed after a split: at `src/sim/game.js:65-66` (offered when `isFirstAction` and the hand has 2 cards), called with `isFirstAction = true` for the split hands at `:259`, `:289`, `:303`, `:339`, `:378`. `_settle` pays `-Math.ceil(s.bet / 2)` for one outcome only (`:441-442`).
7. The advice is wrong for soft hands and for doubling with 3 cards: at `src/shared/card-engine.js:293` (the soft table is used only when the hand has 2 cards; a soft hand of 3 or more cards falls to the hard table by its soft total, `:310-326`) and `:318-320` (the hard table returns `D` with no card-count check; `D` is also in the soft table at `:222-227`). `service-worker.js:189` passes every hand to `basicStrategy`; `game.js:51` offers a double only on 2 cards, and `simulator.js:100` turns an unavailable `D` into `hit`.
8. The dealer never peeks for blackjack: at `src/sim/game.js:205-226` (the normal-play return does not look at the hole card `d2`). `isDealerBlackjack` is computed at `:175` and used only in the player-blackjack path (`:181`); otherwise the dealer's blackjack is found at `:403` after the dealer has played.
9. The README still gives the `packages/casino-advisor` path: at `README.md:42` ("Select the `packages/casino-advisor` directory").
10. The "count-aware" strategy isn't documented: found in code at `simulator.js:120`; it is absent from the strategy list at `README.md:104` and from the usage header at `simulator.js:23`. Searched for it in the package: it appears only at `simulator.js:120`.
