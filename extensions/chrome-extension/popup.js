/* Toolbar popup: quick toggle, reconnect, log viewer, and options shortcut. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var toggle = $('enabled');
  var statusEl = $('status');
  var logsEl = $('logs');
  var settings = normalizeSettings();

  function store() {
    return chrome.storage.session || chrome.storage.local;
  }

  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[character];
    });
  }

  function renderLogs(logs) {
    if (!Array.isArray(logs) || logs.length === 0) {
      logsEl.innerHTML = '<div class="empty">아직 없습니다.</div>';
      return;
    }

    logsEl.innerHTML = logs.map(function (entry) {
      var when = entry.t ? new Date(entry.t).toLocaleTimeString() : '';
      var ok = entry.status === 200;
      return '<div class="log">' +
        '<div class="top">' +
          '<span class="rule">' + esc(entry.rule || '') + '</span>' +
          '<span class="' + (ok ? 'ok' : 'err') + '">' +
            esc(entry.status == null ? '' : entry.status) + (when ? ' · ' + esc(when) : '') +
          '</span>' +
        '</div>' +
        '<div class="url">' + esc(entry.url || '') + '</div>' +
        (entry.error ? '<div class="url err">' + esc(entry.error) + '</div>' : '') +
      '</div>';
    }).join('');
  }

  async function sendControl(type, value) {
    var message = { type: type };
    if (type === 'setEnabled') message.value = !!value;

    try {
      await chrome.runtime.sendMessage(message);
      return;
    } catch (error) {
      /* Fall back to storage when the host page is not ready yet. */
    }

    if (type === 'setEnabled') {
      var next = normalizeSettings(Object.assign({}, settings, { enabled: !!value }));
      settings = next;
      await chrome.storage.local.set({ [SAFER_STORAGE_KEY]: next });
    } else if (type === 'reattach') {
      await store().set({ [SAFER_REATTACH_KEY]: Date.now() });
    } else if (type === 'clearLog') {
      await store().remove(SAFER_INTERCEPT_LOG_KEY);
    }
  }

  async function refresh() {
    try {
      var data = await chrome.storage.local.get(SAFER_STORAGE_KEY);
      settings = normalizeSettings(data[SAFER_STORAGE_KEY]);
      toggle.checked = settings.enabled;

      var state = null;
      try {
        state = await chrome.runtime.sendMessage({ type: 'status' });
      } catch (error) {
        /* Fall back to the cached status below. */
      }
      if (!state) {
        var session = await store().get({ [SAFER_BRIDGE_STATUS_KEY]: null });
        state = session[SAFER_BRIDGE_STATUS_KEY];
      }

      statusEl.textContent = state && state.enabled
        ? '연결된 탭 ' + state.attached + '개'
        : '꺼짐';

      var logData = await store().get({ [SAFER_INTERCEPT_LOG_KEY]: [] });
      renderLogs(logData[SAFER_INTERCEPT_LOG_KEY]);
    } catch (error) {
      statusEl.textContent = '오류';
    }
  }

  toggle.addEventListener('change', async function () {
    await sendControl('setEnabled', toggle.checked);
    await refresh();
  });

  $('reattach').addEventListener('click', async function () {
    await sendControl('reattach');
    await refresh();
  });

  $('clear').addEventListener('click', async function () {
    await sendControl('clearLog');
    await refresh();
  });

  $('options').addEventListener('click', function () {
    chrome.runtime.openOptionsPage();
  });

  chrome.storage.onChanged.addListener(refresh);
  refresh();
})();
