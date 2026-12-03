/**
 * Casino Advisor: frame relay (isolated world, classic script).
 *
 * Takes the frames inject.js posts to the page's window and sends them to the
 * extension. Only a message from this window, from this origin, in the agreed
 * shape, for a known platform, is relayed; everything else is dropped.
 */
(function () {
  'use strict';

  var PLATFORMS = ['evolution', 'pragmatic'];

  window.addEventListener('message', function (event) {
    try {
      if (event.source !== window) return;
      if (event.origin !== window.location.origin) return;
      var data = event.data;
      if (!data || data.__casinoAdvisor !== true) return;
      if (PLATFORMS.indexOf(data.platform) === -1) return;
      if (Object.prototype.toString.call(data.msg) !== '[object Object]') return;

      var sent = chrome.runtime.sendMessage({
        type: 'CASINO_FRAME',
        platform: data.platform,
        msg: data.msg,
      });
      if (sent && typeof sent.catch === 'function') sent.catch(function () {});
    } catch (_) {
      // The service worker may be asleep or gone; never throw into the page.
    }
  });
})();
