// Casino Advisor side panel: DOM only. view.js (#278) turns the messages into text and class names; this file
// puts them on the page. Text goes in with textContent, never as HTML.
import { phaseView, countView, betView, cardText, seatsView } from './view.js';

const phaseBadge = document.getElementById('phase-badge');
const runningEl = document.getElementById('running-count');
const trueCountEl = document.getElementById('true-count');
const decksLeftEl = document.getElementById('decks-remaining');
const penetrationEl = document.getElementById('penetration');
const betSection = document.getElementById('bet-advice-section');
const betEl = document.getElementById('bet-advice');
const handSection = document.getElementById('hand-advice-section');
const upcardEl = document.getElementById('dealer-upcard');
const seatsEl = document.getElementById('seats-container');
const noTableEl = document.getElementById('no-table');

function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

/** STATE_UPDATE: phase badge, count grid and the "no table" notice. */
function renderState(msg) {
  if (!msg) return;
  const phase = phaseView(msg.phase);
  phaseBadge.textContent = phase.text;
  phaseBadge.className = `phase-badge ${phase.className}`;

  const count = countView(msg.count);
  runningEl.textContent = count.running;
  trueCountEl.textContent = count.trueCount;
  runningEl.className = `count-value ${count.tone}`;
  trueCountEl.className = `count-value ${count.tone}`;
  decksLeftEl.textContent = count.decksLeft;
  penetrationEl.textContent = count.penetration;

  const noTable = msg.platform == null;
  noTableEl.classList.toggle('hidden', !noTable);
  if (noTable) {
    betSection.classList.add('hidden');
    handSection.classList.add('hidden');
  }
}

/** ADVICE_UPDATE: the bet line, the dealer upcard and one row per hand. */
function renderAdvice(msg) {
  if (!msg) return;
  if (msg.bet) {
    betEl.textContent = betView(msg.bet).text;
    betSection.classList.remove('hidden');
  } else {
    betSection.classList.add('hidden');
  }

  const rows = seatsView(msg.seats);
  upcardEl.textContent = msg.upcard ? cardText(msg.upcard) : '—';
  seatsEl.replaceChildren(...rows.map((r) => {
    const info = el('div', 'seat-info');
    info.append(el('span', 'seat-label', `Seat ${r.seat}`), el('span', 'seat-cards', r.cards.join(' ')), el('span', 'seat-total', r.total));
    const row = el('div', 'seat-row');
    row.append(info);
    if (r.actionText) {
      const advice = el('div', 'seat-advice');
      advice.append(el('span', `action-badge ${r.actionClass}`, r.actionText));
      row.append(advice);
    }
    return row;
  }));
  handSection.classList.toggle('hidden', !msg.upcard && rows.length === 0);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'STATE_UPDATE') renderState(msg);
  else if (msg?.type === 'ADVICE_UPDATE') renderAdvice(msg);
});

// A panel opened mid-shoe asks the service worker for the latest two messages: { state, advice }.
chrome.runtime.sendMessage({ type: 'GET_STATE' }).then((reply) => {
  renderState(reply?.state);
  renderAdvice(reply?.advice);
}).catch(() => {});
