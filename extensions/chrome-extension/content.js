/* Isolated-world bridge: loads settings, forwards them to the main-world guard, reports events. */
(function () {
  'use strict';

  var g = globalThis;
  var TAG = g.SAFER_EVENT_TAG || '__safer_guard__';
  var STORAGE_KEY = g.SAFER_STORAGE_KEY || 'saferSettings';
  var normalize = g.saferNormalizeSettings || function (value) { return value || {}; };
  var settings = normalize(g.SAFER_DEFAULTS || {});

  function publish() {
    g.postMessage({ __safer: TAG, type: 'config', policy: settings }, '*');
  }

  function loadSettings() {
    chrome.storage.local.get(STORAGE_KEY, function (result) {
      settings = normalize(result[STORAGE_KEY]);
      publish();
    });
  }

  chrome.storage.onChanged.addListener(function (changes, areaName) {
    if (areaName === 'local' && changes[STORAGE_KEY]) {
      settings = normalize(changes[STORAGE_KEY].newValue);
      publish();
    }
  });

  g.addEventListener('message', function (event) {
    if (event.source !== g) return;
    var data = event.data;
    if (!data || data.__safer !== TAG || data.type !== 'event') return;
    try {
      chrome.runtime.sendMessage({ type: 'log', detail: data.detail });
    } catch (error) {
      /* Ignore messaging failures. */
    }
  });

  loadSettings();
})();
