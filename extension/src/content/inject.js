/**
 * Casino Advisor: WebSocket frame reader (page MAIN world, classic script).
 *
 * Wraps window.WebSocket so that every string frame that parses as JSON and has a
 * `type` containing a "." is posted to the page's own window, where bridge.js
 * (isolated world) picks it up. It only listens: the page's sockets, their
 * arguments, constants and send() are the original's. No network calls, no storage.
 * No game rules live here (they are in ./engine, see tests/no-rules.test.js).
 */
(function () {
  'use strict';

  if (window.__casinoAdvisorInjected) return;
  window.__casinoAdvisorInjected = true;

  var OriginalWebSocket = window.WebSocket;
  if (typeof OriginalWebSocket !== 'function') return;

  // The same sites as the old package (spec Q6).
  var EVOLUTION_HOSTS = ['egcvi.com', 'evo-games.com', 'evolution.com'];
  var PRAGMATIC_HOSTS = ['pragmaticplaylive.net', 'pragmatic-play.com'];

  function hostIn(host, list) {
    for (var i = 0; i < list.length; i++) {
      if (host === list[i] || host.slice(-(list[i].length + 1)) === '.' + list[i]) return true;
    }
    return false;
  }

  /** 'evolution', 'pragmatic' or null for a URL (a relative one resolves against the page). */
  function detectPlatform(url) {
    var host;
    try {
      host = new URL(String(url), window.location.href).hostname.toLowerCase();
    } catch (_) {
      return null;
    }
    if (hostIn(host, EVOLUTION_HOSTS)) return 'evolution';
    if (hostIn(host, PRAGMATIC_HOSTS)) return 'pragmatic';
    return null;
  }

  function post(platform, msg) {
    try {
      window.postMessage(
        { __casinoAdvisor: true, platform: platform, msg: msg },
        window.location.origin
      );
    } catch (_) {
      // An opaque origin cannot be a target; drop the frame.
    }
  }

  function listen(ws, platform) {
    ws.addEventListener('message', function (evt) {
      try {
        if (typeof evt.data !== 'string') return;
        var msg;
        try {
          msg = JSON.parse(evt.data);
        } catch (_) {
          return;
        }
        if (!msg || typeof msg.type !== 'string' || msg.type.indexOf('.') === -1) return;
        post(platform, { id: msg.id, type: msg.type, args: msg.args, time: msg.time });
      } catch (_) {
        // Never throw into the page.
      }
    });
  }

  function CasinoWebSocket() {
    var args = Array.prototype.slice.call(arguments);
    // Called without `new`: let the original refuse it as it would.
    if (!new.target) return OriginalWebSocket.apply(this, args);
    var ws = Reflect.construct(OriginalWebSocket, args, new.target);
    try {
      var platform = detectPlatform(args[0]) || detectPlatform(window.location.href);
      if (platform) listen(ws, platform);
    } catch (_) {
      // Never throw into the page.
    }
    return ws;
  }

  CasinoWebSocket.prototype = OriginalWebSocket.prototype;
  Object.setPrototypeOf(CasinoWebSocket, OriginalWebSocket);
  ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (k) {
    if (k in OriginalWebSocket) {
      Object.defineProperty(CasinoWebSocket, k, { value: OriginalWebSocket[k], enumerable: true });
    }
  });

  window.WebSocket = CasinoWebSocket;
})();
