import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (name) => fs.readFileSync(new URL(`../src/content/${name}`, import.meta.url), 'utf8');
const INJECT = read('inject.js');
const BRIDGE = read('bridge.js');

const ORIGIN = 'https://client.example.org';

/** A stand-in for the page's own WebSocket class. */
class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  constructor(...args) {
    this.args = args;
    this.sent = [];
    this.listeners = [];
  }
  addEventListener(type, fn) {
    if (type === 'message') this.listeners.push(fn);
  }
  send(data) {
    this.sent.push(data);
  }
  emit(data) {
    for (const fn of this.listeners) fn({ data });
  }
}

/** A page window (the vm global) with stubbed location, postMessage and chrome. */
function page(href = `${ORIGIN}/game`) {
  const posted = [];
  const sent = [];
  const listeners = [];
  const win = {
    URL,
    WebSocket: FakeSocket,
    location: { href, origin: new URL(href).origin },
    postMessage: (data, target) => posted.push({ data, target }),
    addEventListener: (type, fn) => listeners.push({ type, fn }),
    chrome: { runtime: { sendMessage: (m) => { sent.push(m); return Promise.resolve(); } } },
  };
  win.window = win;
  vm.createContext(win);
  return { win, posted, sent, listeners };
}

const frame = (type, extra = {}) => JSON.stringify({ id: '1', type, args: { a: 1 }, time: 5, ...extra });

test('inject posts dotted JSON frames', () => {
  const { win, posted } = page();
  vm.runInContext(INJECT, win);
  const ws = new win.WebSocket('wss://live.evo-games.com/socket');
  ws.emit(frame('blackjack.v3.game'));
  assert.equal(posted.length, 1);
  assert.equal(posted[0].target, ORIGIN);
  assert.equal(posted[0].data.__casinoAdvisor, true);
  assert.equal(posted[0].data.platform, 'evolution');
  assert.equal(posted[0].data.msg.type, 'blackjack.v3.game');
  assert.equal(JSON.stringify(posted[0].data.msg), '{"id":"1","type":"blackjack.v3.game","args":{"a":1},"time":5}');

  ws.emit('not json {');
  ws.emit(frame('ping'));
  ws.emit('null');
  ws.emit('[1,2]');
  ws.emit(JSON.stringify({ type: 5 }));
  ws.emit(new Uint8Array([1, 2, 3]));
  assert.equal(posted.length, 1);
});

test('inject keeps WebSocket working', () => {
  const { win } = page();
  vm.runInContext(INJECT, win);
  assert.notEqual(win.WebSocket, FakeSocket);
  const ws = new win.WebSocket('wss://live.evo-games.com/socket', ['proto']);
  assert.ok(ws instanceof FakeSocket);
  assert.ok(ws instanceof win.WebSocket);
  assert.deepEqual(ws.args, ['wss://live.evo-games.com/socket', ['proto']]);
  for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) assert.equal(win.WebSocket[k], FakeSocket[k]);
  ws.send('hello');
  assert.deepEqual(ws.sent, ['hello']);
  assert.throws(() => win.WebSocket('wss://live.evo-games.com/socket'), TypeError);
  win.postMessage = () => { throw new Error('page is closing'); };
  assert.doesNotThrow(() => ws.emit(frame('a.b')));
});

test('inject finds the platform', () => {
  const via = (url, href) => {
    const { win, posted } = page(href);
    vm.runInContext(INJECT, win);
    new win.WebSocket(url).emit(frame('a.b'));
    return posted.map((p) => p.data.platform);
  };
  assert.deepEqual(via('wss://live.evo-games.com/x'), ['evolution']);
  assert.deepEqual(via('wss://x.egcvi.com/x'), ['evolution']);
  assert.deepEqual(via('wss://game.pragmaticplaylive.net/x'), ['pragmatic']);
  assert.deepEqual(via('wss://pragmatic-play.com/x'), ['pragmatic']);
  // The page's own URL counts when the socket's does not say.
  assert.deepEqual(via('wss://cdn.example.net/x', 'https://client.evo-games.com/t'), ['evolution']);
  assert.deepEqual(via('wss://cdn.example.net/x', 'https://x.pragmaticplaylive.net/t'), ['pragmatic']);
  // Other sites and look-alike hosts are not listened to.
  assert.deepEqual(via('wss://example.com/x'), []);
  assert.deepEqual(via('wss://evo-games.com.evil.example/x'), []);
  assert.deepEqual(via('wss://notegcvi.com/x?next=evo-games.com'), []);
});

test('bridge relays only its own messages', () => {
  const { win, sent, listeners } = page();
  vm.runInContext(BRIDGE, win);
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].type, 'message');
  const self = vm.runInContext('window', win); // the script's own global, not the sandbox object
  const deliver = (over) => listeners[0].fn({
    source: self,
    origin: ORIGIN,
    data: { __casinoAdvisor: true, platform: 'evolution', msg: { type: 'a.b' } },
    ...over,
  });

  deliver({});
  assert.equal(JSON.stringify(sent), '[{"type":"CASINO_FRAME","platform":"evolution","msg":{"type":"a.b"}}]');
  deliver({ data: { __casinoAdvisor: true, platform: 'pragmatic', msg: { type: 'c.d' } } });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].platform, 'pragmatic');

  const before = sent.length;
  deliver({ source: {} });
  deliver({ source: null });
  deliver({ origin: 'https://evil.example' });
  deliver({ data: { platform: 'evolution', msg: { type: 'a.b' } } });
  deliver({ data: { __casinoAdvisor: 'yes', platform: 'evolution', msg: { type: 'a.b' } } });
  deliver({ data: { __casinoAdvisor: true, platform: 'other', msg: { type: 'a.b' } } });
  deliver({ data: { __casinoAdvisor: true, msg: { type: 'a.b' } } });
  deliver({ data: { __casinoAdvisor: true, platform: 'evolution', msg: 'text' } });
  deliver({ data: { __casinoAdvisor: true, platform: 'evolution', msg: [1] } });
  deliver({ data: { __casinoAdvisor: true, platform: 'evolution', msg: null } });
  deliver({ data: null });
  deliver({ data: 'text' });
  assert.equal(sent.length, before);
});
