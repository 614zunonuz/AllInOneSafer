/* Service worker: initializes settings and keeps the all-in-one CDP host tab alive. */
importScripts('shared.js');

(function () {
  'use strict';

  var STORAGE_KEY = SAFER_STORAGE_KEY;
  var HOST_PAGE = 'jsonp-host.html';
  var hostTabId = null;
  var ensuring = null;

  function hostUrl() {
    return chrome.runtime.getURL(HOST_PAGE);
  }

  async function ensureJsonpHost() {
    if (ensuring) return ensuring;

    ensuring = (async function () {
      try {
        var url = hostUrl();
        var tabs = await chrome.tabs.query({ url: url });
        if (tabs.length) {
          hostTabId = tabs[0].id;
          return hostTabId;
        }

        var tab = await chrome.tabs.create({
          url: url,
          active: false,
          pinned: true
        });
        hostTabId = tab && tab.id;
        return hostTabId;
      } catch (error) {
        console.warn('Safer: could not create JSONP host tab', error);
        return null;
      } finally {
        ensuring = null;
      }
    })();

    return ensuring;
  }

  chrome.runtime.onInstalled.addListener(async function () {
    var data = await chrome.storage.local.get(STORAGE_KEY);
    var normalized = normalizeSettings(data[STORAGE_KEY]);
    if (!data[STORAGE_KEY] || JSON.stringify(data[STORAGE_KEY]) !== JSON.stringify(normalized)) {
      await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
    }
    await ensureJsonpHost();
  });

  chrome.runtime.onStartup.addListener(function () {
    ensureJsonpHost().catch(function () { /* noop */ });
  });

  chrome.tabs.onRemoved.addListener(function (tabId) {
    if (tabId === hostTabId) {
      hostTabId = null;
      ensureJsonpHost().catch(function () { /* noop */ });
    }
  });

  chrome.action.onClicked.addListener(function () {
    chrome.runtime.openOptionsPage();
  });

  ensureJsonpHost().catch(function () { /* noop */ });
})();
