/* Options page logic. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var fields = Array.prototype.slice.call(document.querySelectorAll('[data-setting]'));
  var settings = normalizeSettings();
  var statusTimer = null;

  function sessionStore() {
    return chrome.storage.session || chrome.storage.local;
  }

  function render() {
    fields.forEach(function (element) {
      var key = element.dataset.setting;
      if (element.type === 'checkbox') {
        element.checked = !!settings[key];
      } else {
        element.value = settings[key];
      }
    });
  }

  function collect() {
    var next = Object.assign({}, settings);
    fields.forEach(function (element) {
      var key = element.dataset.setting;
      if (element.type === 'checkbox') {
        next[key] = element.checked;
      } else {
        next[key] = element.value;
      }
    });
    return normalizeSettings(next);
  }

  function setStatus(text) {
    $('status').textContent = text;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(function () { $('status').textContent = ''; }, 2500);
  }

  function renderLogs(logs) {
    var list = $('logList');
    list.textContent = '';
    if (!Array.isArray(logs) || logs.length === 0) {
      var empty = document.createElement('li');
      empty.textContent = '아직 없습니다.';
      list.appendChild(empty);
      return;
    }

    logs.forEach(function (entry) {
      var item = document.createElement('li');
      var when = entry.t ? new Date(entry.t).toLocaleTimeString() : '';
      item.textContent = [when, entry.rule, entry.status, entry.url]
        .filter(Boolean)
        .join(' · ');
      if (entry.error) item.textContent += ' · ' + entry.error;
      list.appendChild(item);
    });
  }

  async function refreshRuntime() {
    try {
      var data = await sessionStore().get({
        [SAFER_BRIDGE_STATUS_KEY]: null,
        [SAFER_INTERCEPT_LOG_KEY]: []
      });
      var state = data[SAFER_BRIDGE_STATUS_KEY];
      if (!state) {
        $('bridgeStatus').textContent = '호스트 탭 준비 중…';
      } else if (state.enabled) {
        $('bridgeStatus').textContent = '연결된 탭 ' + state.attached + '개';
      } else {
        $('bridgeStatus').textContent = '꺼짐';
      }
      renderLogs(data[SAFER_INTERCEPT_LOG_KEY]);
    } catch (error) {
      $('bridgeStatus').textContent = '상태 확인 실패: ' + error.message;
    }
  }

  async function load() {
    var data = await chrome.storage.local.get(SAFER_STORAGE_KEY);
    settings = normalizeSettings(data[SAFER_STORAGE_KEY]);
    render();
    await refreshRuntime();
  }

  async function save() {
    settings = collect();
    await chrome.storage.local.set({ [SAFER_STORAGE_KEY]: settings });
    setStatus('저장되었습니다.');
  }

  async function reset() {
    settings = normalizeSettings();
    await chrome.storage.local.set({ [SAFER_STORAGE_KEY]: settings });
    render();
    setStatus('기본값으로 초기화되었습니다.');
  }

  async function sendControl(type) {
    try {
      await chrome.runtime.sendMessage({ type: type });
    } catch (error) {
      if (type === 'reattach') {
        await sessionStore().set({ [SAFER_REATTACH_KEY]: Date.now() });
      } else if (type === 'clearLog') {
        await sessionStore().remove(SAFER_INTERCEPT_LOG_KEY);
      }
    }
    await refreshRuntime();
  }

  $('save').addEventListener('click', function () {
    save().catch(function (error) { setStatus('저장 실패: ' + error.message); });
  });

  $('reset').addEventListener('click', function () {
    reset().catch(function (error) { setStatus('초기화 실패: ' + error.message); });
  });

  $('reattach').addEventListener('click', function () {
    sendControl('reattach').catch(function (error) { setStatus('재연결 실패: ' + error.message); });
  });

  $('clearLog').addEventListener('click', function () {
    sendControl('clearLog').catch(function (error) { setStatus('로그 비우기 실패: ' + error.message); });
  });

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area === 'local' && changes[SAFER_STORAGE_KEY]) {
      settings = normalizeSettings(changes[SAFER_STORAGE_KEY].newValue);
      render();
    }
    refreshRuntime();
  });

  load().catch(function (error) { setStatus('불러오기 실패: ' + error.message); });
})();
