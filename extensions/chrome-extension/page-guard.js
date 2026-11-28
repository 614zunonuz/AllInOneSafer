/* Main-world page guard. Mirrors the browser-facing restrictions of Html_Safe. */
(function () {
  'use strict';

  var g = globalThis;
  var TAG = g.SAFER_EVENT_TAG || '__safer_guard__';
  var normalize = g.saferNormalizeSettings || function (value) { return value || {}; };
  var matchesPattern = g.saferMatchesAnyPattern || function () { return false; };
  var policy = normalize(g.SAFER_DEFAULTS || {});

  var toastHost = null;
  var toastTimer = null;

  var GUARD_CSS = [
    'html.safer-guard-active, html.safer-guard-active * {',
    '  user-select: none !important;',
    '  -webkit-user-select: none !important;',
    '  -webkit-user-drag: none !important;',
    '  -webkit-touch-callout: none !important;',
    '}',
    'html.safer-guard-active input,',
    'html.safer-guard-active textarea,',
    'html.safer-guard-active select,',
    'html.safer-guard-active [contenteditable="true"] {',
    '  user-select: auto !important;',
    '  -webkit-user-select: auto !important;',
    '}'
  ].join('\n');

  var TOAST_CSS = [
    ':host { position: fixed; top: 16px; right: 16px; z-index: 2147483647; pointer-events: none;',
    '  font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }',
    '.toast { background: #111827; color: #fff; padding: 10px 14px; border-radius: 6px;',
    '  box-shadow: 0 6px 24px rgba(0,0,0,.35); opacity: .96; transform: translateY(-8px);',
    '  transition: transform .15s ease; max-width: 360px; }',
    '.toast.show { transform: translateY(0); }'
  ].join('\n');

  function isProtected() {
    return !!policy.enabled && matchesPattern(location.href, policy.hosts);
  }

  function isEditable(node) {
    if (!node) return false;
    if (node.nodeType !== 1) node = node.parentElement;
    if (!node || node.nodeType !== 1) return false;
    var tag = (node.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    return !!node.isContentEditable ||
      (typeof node.getAttribute === 'function' && node.getAttribute('contenteditable') === 'true');
  }

  function report(reason) {
    if (!policy.logEvents) return;
    try {
      g.postMessage({
        __safer: TAG,
        type: 'event',
        detail: { reason: reason, url: location.href, ts: Date.now() }
      }, '*');
    } catch (error) {
      /* Ignore messaging failures. */
    }
  }

  function ensureToastHost() {
    if (toastHost && toastHost.isConnected) return toastHost;
    if (!document.documentElement) return null;

    toastHost = document.createElement('div');
    toastHost.setAttribute('data-safer-toast', '');
    var shadow = toastHost.attachShadow({ mode: 'open' });
    var style = document.createElement('style');
    style.textContent = TOAST_CSS;
    var box = document.createElement('div');
    box.className = 'toast';
    shadow.appendChild(style);
    shadow.appendChild(box);
    document.documentElement.appendChild(toastHost);
    toastHost.__saferBox = box;
    return toastHost;
  }

  function showToast(reason) {
    if (!policy.showToast) return;
    var host = ensureToastHost();
    if (!host) return;
    var box = host.__saferBox;
    box.textContent = policy.message + ' (' + reason + ')';
    box.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { box.classList.remove('show'); }, 1800);
  }

  function blockEvent(event, reason) {
    if (!isProtected()) return false;
    try { event.preventDefault(); } catch (error) { /* noop */ }
    try { event.stopImmediatePropagation(); } catch (error) { /* noop */ }
    report(reason);
    showToast(reason);
    return true;
  }

  function settingForReason(reason) {
    switch (reason) {
      case 'copy': return 'blockCopy';
      case 'cut': return 'blockCut';
      case 'paste': return 'blockPaste';
      case 'select': return 'blockSelect';
      case 'drag': return 'blockDrag';
      case 'context-menu': return 'blockContextMenu';
      case 'print': return 'blockPrint';
      case 'save':
      case 'open': return 'blockSave';
      case 'devtools':
      case 'view-source': return 'blockDevTools';
      case 'screenshot': return 'blockKeys';
      default: return null;
    }
  }

  function isReasonEnabled(reason) {
    var key = settingForReason(reason);
    return !key || policy[key] !== false;
  }

  function shouldSkipEditable(event, reason) {
    return policy.allowFormFields &&
      ['copy', 'cut', 'paste', 'select'].indexOf(reason) >= 0 &&
      isEditable(event.target);
  }

  function onDomReady(callback) {
    if (document.documentElement) {
      callback();
      return;
    }
    document.addEventListener('readystatechange', function handler() {
      if (document.documentElement) {
        document.removeEventListener('readystatechange', handler, true);
        callback();
      }
    }, true);
  }

  function applyPolicy() {
    if (!document.documentElement) return;
    var active = isProtected();
    document.documentElement.classList.toggle('safer-guard-active', active);

    var oldStyle = document.getElementById('__safer_guard_style__');
    if (oldStyle && oldStyle.parentNode) oldStyle.parentNode.removeChild(oldStyle);

    if (active) {
      var style = document.createElement('style');
      style.id = '__safer_guard_style__';
      style.textContent = GUARD_CSS;
      document.documentElement.appendChild(style);
    }
    ensureToastHost();
  }

  /* Keyboard shortcuts. PrintScreen/F12 are mirrored from the native hook list. */
  function keyReason(event) {
    if (!policy.blockKeys && !policy.blockDevTools) return null;

    var key = event.key || '';
    var code = event.code || '';
    var ctrl = !!(event.ctrlKey || event.metaKey);
    var shift = !!event.shiftKey;

    if (policy.blockDevTools) {
      if (key === 'F12' || code === 'F12') return 'devtools';
      if (ctrl && shift && (code === 'KeyI' || code === 'KeyJ' || code === 'KeyC')) return 'devtools';
    }

    if (!policy.blockKeys) return null;

    if (key === 'PrintScreen' || code === 'PrintScreen' || event.keyCode === 44) {
      return 'screenshot';
    }

    if (!ctrl || shift) return null;

    switch (code) {
      case 'KeyC': return policy.blockCopy ? 'copy' : null;
      case 'KeyX': return policy.blockCut ? 'cut' : null;
      case 'KeyV': return policy.blockPaste ? 'paste' : null;
      case 'KeyA': return policy.blockSelect ? 'select' : null;
      case 'KeyS': return policy.blockSave ? 'save' : null;
      case 'KeyP': return policy.blockPrint ? 'print' : null;
      case 'KeyO': return policy.blockSave ? 'open' : null;
      case 'KeyU': return policy.blockDevTools ? 'view-source' : null;
      default: return null;
    }
  }

  document.addEventListener('keydown', function (event) {
    if (!isProtected()) return;
    var reason = keyReason(event);
    if (!reason) return;
    if (shouldSkipEditable(event, reason)) return;
    blockEvent(event, reason);
  }, true);

  var domEvents = [
    ['copy', 'copy'],
    ['cut', 'cut'],
    ['paste', 'paste'],
    ['beforecopy', 'copy'],
    ['beforecut', 'cut'],
    ['beforepaste', 'paste'],
    ['selectstart', 'select'],
    ['dragstart', 'drag'],
    ['drop', 'drag'],
    ['contextmenu', 'context-menu'],
    ['beforeprint', 'print']
  ];

  domEvents.forEach(function (pair) {
    document.addEventListener(pair[0], function (event) {
      if (!isProtected()) return;
      if (!isReasonEnabled(pair[1])) return;
      if (shouldSkipEditable(event, pair[1])) return;
      blockEvent(event, pair[1]);
    }, true);
  });

  function commandReason(command) {
    var value = String(command || '').toLowerCase();
    if (value === 'copy') return 'copy';
    if (value === 'cut') return 'cut';
    if (value === 'paste') return 'paste';
    if (value === 'selectall') return 'select';
    if (value === 'print') return 'print';
    if (value === 'saveas') return 'save';
    return null;
  }

  function hardOverride(target, name, shouldBlock, reason, blockedValue) {
    if (!target || typeof target[name] !== 'function') return;
    var original = target[name];

    var replacement = function () {
      var args = Array.prototype.slice.call(arguments);
      if (isProtected() && shouldBlock(args)) {
        var blockReason = typeof reason === 'function' ? reason(args) : reason;
        report(blockReason);
        showToast(blockReason);
        return blockedValue;
      }
      return original.apply(this, args);
    };

    try {
      Object.defineProperty(target, name, {
        configurable: false,
        enumerable: true,
        writable: false,
        value: replacement
      });
    } catch (error) {
      try { target[name] = replacement; } catch (ignored) { /* noop */ }
    }
  }

  hardOverride(document, 'execCommand', function (args) {
    return !!commandReason(args[0]) && isReasonEnabled(commandReason(args[0]));
  }, function (args) { return commandReason(args[0]); }, false);

  hardOverride(g, 'print', function () { return policy.blockPrint; }, 'print', undefined);

  function patchClipboardObject(clipboard) {
    if (!clipboard || clipboard.__saferGuardPatched) return;
    var names = ['writeText', 'readText', 'write', 'read'];

    names.forEach(function (name) {
      if (typeof clipboard[name] !== 'function') return;
      var original = clipboard[name];
      var replacement = function () {
        if (!isProtected() || !policy.blockClipboardApi) return original.apply(this, arguments);
        var reason = name.indexOf('read') === 0 ? 'paste' : 'copy';
        report(reason);
        showToast(reason);
        var error = (typeof DOMException === 'function')
          ? new DOMException('Blocked by Safer Html5 Guard', 'NotAllowedError')
          : new Error('Blocked by Safer Html5 Guard');
        return Promise.reject(error);
      };
      try {
        Object.defineProperty(clipboard, name, {
          configurable: false,
          enumerable: true,
          writable: false,
          value: replacement
        });
      } catch (error) {
        try { clipboard[name] = replacement; } catch (ignored) { /* noop */ }
      }
    });

    try { clipboard.__saferGuardPatched = true; } catch (error) { /* noop */ }
  }

  function patchClipboard() {
    if (g.navigator && g.navigator.clipboard) patchClipboardObject(g.navigator.clipboard);
  }

  g.addEventListener('message', function (event) {
    if (event.source !== g) return;
    var data = event.data;
    if (!data || data.__safer !== TAG || data.type !== 'config') return;
    policy = normalize(data.policy);
    applyPolicy();
    patchClipboard();
  });

  onDomReady(function () {
    applyPolicy();
    patchClipboard();
  });

  applyPolicy();
  patchClipboard();
})();
