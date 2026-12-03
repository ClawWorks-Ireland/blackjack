// Frame fixtures for extension/src/background/table-state.js, written from the old package's handling
// (botversusbot.com@984883c, packages/casino-advisor/src/background/service-worker.js), not from captured data.
// The event is the part of msg.type after the dot (service-worker.js:248); the prefix `bj` is arbitrary.
//
// FRAME TABLE (source lines are in service-worker.js)
// frame type        source    carries a game id?                  can remove cards mid-round?
// tableState        :48-68    no (reads tableId, :50; not a game   yes: seats and dealer are replaced as a whole
//                             id). Reads shoeCardsOut (:53),       when the frame has gameData.seats /
//                             currentGame.gameData, .betting       dealerHand (:138, :151)
// newGame           :70-86    yes, args.gameId (:72). Also reads   yes: it empties dealer and seats (:75-76)
//                             shoeCardsOut (:80)
// gameState         :88-108   no. Reads betting, dealing,          yes: same whole replacement of seats and
//                             gameData                             dealer, so a split frame may drop a card
//                                                                  before it adds the new hands
// resolved          :110-114  no; sets the phase only, no cards    no
// encodedShoeState  :116-124  no; shoeCardsOut or                  no
//                             stats.shoeCardsOut (:119)
// Dropped: baccarat playerHand/bankerHand (:156-165); the extension advises on blackjack only.
// Departures from the source, per #277: newGame with no gameId keeps the table's gameId (the source sets
// null, :72); a repeat newGame with the same id leaves dealer, seats and phase alone (the source clears them).
// UNVERIFIED, fixtures only: the source has no split shape (seat.cards is flat). splitEights, splitAces use
// `seat.hands: [{ cards }]`, an assumption of this file; check it against a real frame before relying on it.
// Cards are rank then suit, `T` is a ten. A hole card that is face down is null.

const frame = (platform, event, args) => ({ platform, msg: { type: `bj.${event}`, args } });
const game = (seats, dealer, extra = {}) => ({ betting: 'BetsClosed', dealing: 'Dealing', gameData: { seats, dealerHand: { cards: dealer } }, ...extra });

export const newGameA = frame('evolution', 'newGame', { gameId: 'g1' });
export const newGameB = frame('evolution', 'newGame', { gameId: 'g2' });
export const newGameNoId = frame('evolution', 'newGame', {});

export const dealHard11v6 = frame('evolution', 'gameState', game([{ id: 1, cards: ['5H', '6C'] }], ['6D', null]));
export const dealerReveals = frame('evolution', 'gameState', game([{ id: 1, cards: ['5H', '6C', '9S'] }], ['6D', 'TC']));
export const resolved = frame('evolution', 'resolved', { result: 'dealerBust' });

export const tableStateOfDealerReveals = frame('pragmatic', 'tableState', {
  tableId: 't1',
  currentGame: { betting: 'BetsClosed', gameData: { seats: [{ id: 1, cards: ['5H', '6C', '9S'] }], dealerHand: { cards: ['6D', 'TC'] } } },
});
export const tableStateNewRound = frame('pragmatic', 'tableState', {
  tableId: 't1',
  currentGame: { betting: 'BetsOpen', gameData: { seats: [{ id: 1, cards: [] }], dealerHand: { cards: [] } } },
});

export const dealSoftA24v6 = frame('evolution', 'gameState', game([{ id: 1, cards: ['AS', '2D', '4C'] }], ['6H', null]));
export const dealHard5v6 = frame('evolution', 'gameState', game([{ id: 1, cards: ['2S', '3D'] }], ['6C', null]));
export const hitHard10 = frame('evolution', 'gameState', game([{ id: 1, cards: ['2S', '3D', '5H'] }], ['6C', null]));

export const dealEights = frame('evolution', 'gameState', game([{ id: 1, cards: ['8S', '8D'] }], ['6C', null]));
export const splitEights = frame('evolution', 'gameState', game([{ id: 1, hands: [{ cards: ['8S', '5H'] }, { cards: ['8D', '2C'] }] }], ['6C', null]));
export const splitAces = frame('evolution', 'gameState', game([{ id: 1, hands: [{ cards: ['AS', '5H'] }, { cards: ['AD', 'KC'] }] }], ['6C', null]));

export const dealTwoSeatsNoIds = frame('evolution', 'gameState', game([{ cards: ['9H', '7C'] }, { cards: ['9H', '7C'] }], ['TS', null]));

export const shoe40 = frame('evolution', 'encodedShoeState', { shoeCardsOut: 40 });
export const shoe52 = frame('evolution', 'encodedShoeState', { stats: { shoeCardsOut: 52 } });
export const shoe4 = frame('pragmatic', 'encodedShoeState', { shoeCardsOut: 4 });

export const unknownFrame = frame('evolution', 'chat', { text: 'hello' });
