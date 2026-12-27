/* All-in-one CDP bridge host page.
 * Runs in a normal extension tab because chrome.debugger is unavailable in
 * some Manifest V3 service workers. Handles the 7901 JSONP bridge, the
 * 14315/10039 local API rules, and the fixed html_safe.js replacement. */
(function () {
  'use strict';

  if (!chrome || !chrome.debugger) {
    console.warn('Safer: chrome.debugger is unavailable in this context.');
    return;
  }

  var STORAGE_KEY = SAFER_STORAGE_KEY;
  var STATUS_KEY = SAFER_BRIDGE_STATUS_KEY;
  var LOG_KEY = SAFER_INTERCEPT_LOG_KEY;
  var REATTACH_KEY = SAFER_REATTACH_KEY;

  var HTML_SAFE_URL = 'https://www.baeron.com/eduN/exam/js/html_safe.js';
  var HTML_SAFE_DEFAULT_RULE = {
    assetPath: 'replacements/html_safe.js',
    logRule: 'html_safe.js 교체'
  };
  var REPLACEMENT_RULES = [
    {
      filename: 'html_safe.js',
      search: '?v=20210407',
      assetPath: 'replacements/html_safe_20210407.js',
      logRule: 'html_safe.js?v=20210407 교체'
    },
    {
      filename: 'html_safe_html5.js',
      search: '?v=20210409',
      assetPath: 'replacements/html_safe_html5_20210409.js',
      logRule: 'html_safe_html5.js?v=20210409 교체'
    }
  ];
  var attachedTabs = new Set();
  var cachedSettings = normalizeSettings();
  var replacementAssets = Object.create(null);
  var lastReattachToken = null;

  var FETCH_PATTERNS = [
    { urlPattern: '*://127.0.0.1:7901/*', requestStage: 'Request' },
    { urlPattern: '*://localhost:7901/*', requestStage: 'Request' },
    { urlPattern: '*://127.0.0.1:14315/*', requestStage: 'Request' },
    { urlPattern: '*://localhost:14315/*', requestStage: 'Request' },
    { urlPattern: '*://127.0.0.1:10039/*', requestStage: 'Request' },
    { urlPattern: '*://localhost:10039/*', requestStage: 'Request' },
    { urlPattern: HTML_SAFE_URL + '*', requestStage: 'Request' },
    { urlPattern: '*html_safe.js*', requestStage: 'Request' },
    { urlPattern: '*html_safe_html5.js*', requestStage: 'Request' }
  ];

  /* -------------------------------------------------------------- */
  /* Local API rules (merged from local-api-interceptor)              */
  /* -------------------------------------------------------------- */

  function isLocal(u) {
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  }

  function json(data) {
    return {
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(data, null, 3)
    };
  }

  function jsonp(callbackName, data) {
    var raw = String(callbackName || '').trim();
    var cb = /^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(raw) ? raw : 'jsonp_callback';
    return {
      contentType: 'application/javascript; charset=utf-8',
      body: cb + '(' + JSON.stringify(data) + ')'
    };
  }

  function parseRequestBody(postData) {
    if (!postData) return null;

    var raw = String(postData);
    var candidates = [raw];

    try {
      var params = new URLSearchParams(raw);
      params.forEach(function (value) { candidates.push(value); });
    } catch (error) {
      /* Keep the raw body only. */
    }

    for (var i = 0; i < candidates.length; i += 1) {
      if (!candidates[i]) continue;
      try {
        var parsed = JSON.parse(candidates[i]);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch (error) {
        /* Try the next candidate. */
      }
    }

    var match = raw.match(/"fname"\s*:\s*"([^"]+)"/);
    return match ? { exfunc: { fname: match[1] } } : null;
  }

  var RULES = [
    {
      id: 'GetVersion (14315)',
      test: function (ctx) {
        var u = ctx.u;
        return isLocal(u) && u.port === '14315' &&
          (ctx.fname.toLowerCase() === 'getversion' ||
            (!ctx.fname && String(u.searchParams.get('TOKEN') || '').toLowerCase() === 'getversion'));
      },
      response: function () {
        return json({
          reply: {
            result: {
              kpmcnt: '1.1.5.12',
              kpmsvc: '1.1.5.2',
              secukitNX: '1.0.9.6'
            }
          },
          status: '0'
        });
      }
    },
    {
      id: 'checkLicense (14315)',
      test: function (ctx) {
        return isLocal(ctx.u) && ctx.u.port === '14315' && ctx.fname.toLowerCase() === 'checklicense';
      },
      response: function () {
        return json({ reply: { checkLicense: 'Y' }, status: '0' });
      }
    },
    {
      id: 'setEnvironment (14315)',
      test: function (ctx) {
        return isLocal(ctx.u) && ctx.u.port === '14315' && ctx.fname.toLowerCase() === 'setenvironment';
      },
      response: function () {
        return json({ reply: { setEnvironment: 'true' }, status: '0' });
      }
    },
    {
      id: 'JSONP 환경정보 (10039)',
      test: function (ctx) {
        return ctx.method === 'GET' && isLocal(ctx.u) && ctx.u.port === '10039' &&
          ctx.u.searchParams.has('callback');
      },
      response: function (ctx) {
        return jsonp(ctx.u.searchParams.get('callback'), {
          val: 'ER:0',
          ret: '04-D9-F5-AD-87-EE',
          ip: '172.29.95.12',
          netname: 'Intel(R) Ethernet Connection (7) I219-LM',
          pcname: 'W22363',
          hddid: '2327187543',
          ver: '3022'
        });
      }
    }
  ];

  function findResponse(url, method, postData) {
    var u;
    try {
      u = new URL(url);
    } catch (error) {
      return null;
    }

    if (!cachedSettings.localApiEnabled) return null;
    if (u.port === '14315' && !cachedSettings.api14315Enabled) return null;
    if (u.port === '10039' && !cachedSettings.api10039Enabled) return null;

    var body = parseRequestBody(postData);
    var fname = String((body && body.exfunc && body.exfunc.fname) || (body && body.fname) || '');
    var ctx = { u: u, method: String(method || 'GET').toUpperCase(), body: body, fname: fname };

    for (var i = 0; i < RULES.length; i += 1) {
      if (RULES[i].test(ctx)) {
        var result = RULES[i].response(ctx);
        result.id = RULES[i].id;
        return result;
      }
    }
    return null;
  }

  /* -------------------------------------------------------------- */
  /* Helpers                                                         */
  /* -------------------------------------------------------------- */

  function utf8ToBase64(text) {
    var bytes = new TextEncoder().encode(text);
    var binary = '';
    for (var i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  function getHeader(headers, name) {
    if (!Array.isArray(headers)) return null;
    var wanted = name.toLowerCase();
    for (var i = 0; i < headers.length; i += 1) {
      if (String(headers[i].name || '').toLowerCase() === wanted) return headers[i].value;
    }
    return null;
  }

  function responseHeaders(requestHeaders) {
    var origin = getHeader(requestHeaders, 'Origin');
    var requestedHeaders = getHeader(requestHeaders, 'Access-Control-Request-Headers');
    var headers = [
      { name: 'Cache-Control', value: 'no-store' },
      { name: 'Access-Control-Allow-Origin', value: origin || '*' },
      { name: 'Access-Control-Allow-Methods', value: 'GET, POST, OPTIONS' },
      { name: 'Access-Control-Allow-Headers', value: requestedHeaders || '*' },
      { name: 'Access-Control-Allow-Private-Network', value: 'true' }
    ];
    if (origin) headers.push({ name: 'Access-Control-Allow-Credentials', value: 'true' });
    return headers;
  }

  async function loadSettings() {
    var data = await chrome.storage.local.get(STORAGE_KEY);
    cachedSettings = normalizeSettings(data[STORAGE_KEY]);
    return cachedSettings;
  }

  async function loadAsset(assetPath) {
    try {
      var response = await fetch(chrome.runtime.getURL(assetPath));
      if (response.ok) {
        replacementAssets[assetPath] = await response.text();
        return replacementAssets[assetPath];
      }
    } catch (error) {
      /* Leave asset unset so request can continue on failure. */
    }
    return null;
  }

  async function loadReplacementAsset() {
    var paths = [HTML_SAFE_DEFAULT_RULE.assetPath];
    for (var i = 0; i < REPLACEMENT_RULES.length; i += 1) {
      paths.push(REPLACEMENT_RULES[i].assetPath);
    }
    await Promise.all(paths.map(loadAsset));
  }

  function findReplacementRule(url) {
    var u;
    try {
      u = new URL(url);
    } catch (error) {
      return url.indexOf(HTML_SAFE_URL) === 0 ? HTML_SAFE_DEFAULT_RULE : null;
    }
    var pathname = u.pathname || '';
    var filename = pathname.slice(pathname.lastIndexOf('/') + 1);
    for (var i = 0; i < REPLACEMENT_RULES.length; i += 1) {
      var rule = REPLACEMENT_RULES[i];
      if (filename === rule.filename && u.search === rule.search) return rule;
    }
    if (url.indexOf(HTML_SAFE_URL) === 0) return HTML_SAFE_DEFAULT_RULE;
    return null;
  }

  async function setStatus() {
    try {
      await chrome.storage.session.set({
        [STATUS_KEY]: {
          enabled: !!cachedSettings.enabled,
          attached: attachedTabs.size,
          t: Date.now()
        }
      });
    } catch (error) {
      /* Status is informational only. */
    }
  }

  async function writeLog(entry) {
    try {
      var data = await chrome.storage.session.get(LOG_KEY);
      var existing = Array.isArray(data[LOG_KEY]) ? data[LOG_KEY] : [];
      var entryWithTime = Object.assign({ t: Date.now() }, entry);
      await chrome.storage.session.set({
        [LOG_KEY]: [entryWithTime].concat(existing).slice(0, 60)
      });
    } catch (error) {
      /* Logging must never break interception. */
    }
  }

  /* -------------------------------------------------------------- */
  /* Debugger lifecycle                                               */
  /* -------------------------------------------------------------- */

  async function setLoopbackPermission(tabId, setting) {
    if (!tabId) return;
    var names = ['loopback-network', 'local-network-access'];
    for (var i = 0; i < names.length; i += 1) {
      try {
        /* Omitting origin applies to every site, like the original client. */
        await chrome.debugger.sendCommand({ tabId: tabId }, 'Browser.setPermission', {
          permission: { name: names[i] },
          setting: setting
        });
        return;
      } catch (error) {
        /* Try the older permission name. */
      }
    }
  }

  async function tryCommand(source, method, params) {
    try {
      await chrome.debugger.sendCommand(source, method, params || {});
    } catch (error) {
      /* Optional/deprecated CDP command — do not block Fetch.enable. */
    }
  }

  async function attachTab(tabId) {
    if (!tabId || attachedTabs.has(tabId) || !cachedSettings.enabled) return;

    var source = { tabId: tabId };

    try {
      await chrome.debugger.attach(source, '1.3');
    } catch (error) {
      /* Another client may already be attached. */
    }

    if (attachedTabs.has(tabId)) return;

    await tryCommand(source, 'Network.setCacheDisabled', { cacheDisabled: true });
    await tryCommand(source, 'Security.setIgnoreCertificateErrors', { ignore: true });

    try {
      await chrome.debugger.sendCommand(source, 'Fetch.enable', { patterns: FETCH_PATTERNS });
    } catch (error) {
      console.warn('Safer: Fetch.enable failed for tab ' + tabId + ': ' +
        (error && error.message ? error.message : String(error)));
      chrome.debugger.detach(source).catch(function () { /* noop */ });
      return;
    }

    attachedTabs.add(tabId);
    await setLoopbackPermission(tabId, 'granted');
    await setStatus();
  }

  async function detachTab(tabId) {
    if (!attachedTabs.has(tabId)) return;
    try {
      await chrome.debugger.detach({ tabId: tabId });
    } catch (error) {
      /* Ignore detach failures. */
    }
    attachedTabs.delete(tabId);
    await setStatus();
  }

  async function detachAll(revokePermission) {
    if (revokePermission && attachedTabs.size) {
      var first = attachedTabs.values().next().value;
      await setLoopbackPermission(first, 'default');
    }
    var ids = Array.from(attachedTabs);
    for (var i = 0; i < ids.length; i += 1) {
      try {
        await chrome.debugger.detach({ tabId: ids[i] });
      } catch (error) {
        /* Ignore. */
      }
    }
    attachedTabs.clear();
    await setStatus();
  }

  async function attachAll() {
    if (!cachedSettings.enabled) return;
    try {
      var tabs = await chrome.tabs.query({});
      for (var i = 0; i < tabs.length; i += 1) {
        await attachTab(tabs[i].id);
      }
    } catch (error) {
      /* Ignore query failures. */
    }
    await setStatus();
  }

  async function prepareTab(tabId) {
    if (!tabId) return;
    await attachTab(tabId);
  }

  /* -------------------------------------------------------------- */
  /* Request fulfillment                                              */
  /* -------------------------------------------------------------- */

  function continueRequest(source, params) {
    return chrome.debugger.sendCommand(source, 'Fetch.continueRequest', {
      requestId: params.requestId
    });
  }

  async function fulfill(source, params, result, headers) {
    var finalHeaders = headers || responseHeaders(params.request && params.request.headers);
    if (!headers && result.contentType && !getHeader(finalHeaders, 'Content-Type')) {
      finalHeaders = finalHeaders.concat([
        { name: 'Content-Type', value: result.contentType }
      ]);
    }

    await chrome.debugger.sendCommand(source, 'Fetch.fulfillRequest', {
      requestId: params.requestId,
      responseCode: result.responseCode || 200,
      responseHeaders: finalHeaders,
      body: result.body === undefined ? undefined : utf8ToBase64(result.body)
    });
  }

  async function fulfillJsonp(source, params) {
    if (!cachedSettings.jsonpEnabled) {
      await continueRequest(source, params);
      return;
    }

    var request = params.request || {};
    var url = new URL(request.url);
    if (String(request.method || 'GET').toUpperCase() === 'OPTIONS') {
      await fulfill(source, params, { responseCode: 204, body: '' });
      return;
    }

    var callback = url.searchParams.get('callback') || url.searchParams.get('cb');
    var val = cachedSettings.jsonpVal;
    var ver = cachedSettings.jsonpVer;
    if (cachedSettings.jsonpCompat) {
      val = 'ER:0';
      ver = '3000, 0, 5, 3040';
    }

    var result = jsonp(callback, { val: val, ver: ver });
    result.id = cachedSettings.jsonpCompat ? 'JSONP 호환 응답 (7901)' : 'JSONP 상태 (7901)';
    await fulfill(source, params, result);
    await writeLog({ rule: result.id, url: request.url, status: 200 });
  }

  async function fulfillReplacement(source, params, rule) {
    var body = replacementAssets[rule.assetPath];
    if (body === undefined) body = await loadAsset(rule.assetPath);
    if (body === null || body === undefined) {
      await continueRequest(source, params);
      return;
    }

    await fulfill(source, params, {
      contentType: 'application/javascript; charset=utf-8',
      body: body
    });
    await writeLog({ rule: rule.logRule, url: params.request.url, status: 200 });
  }

  async function handleRequest(source, params) {
    if (!cachedSettings.enabled) {
      await continueRequest(source, params);
      return;
    }

    var request = params.request || {};
    var url = request.url || '';

    if (url.indexOf('127.0.0.1:7901') !== -1 || url.indexOf('localhost:7901') !== -1) {
      await fulfillJsonp(source, params);
      return;
    }

    var replacementRule = findReplacementRule(url);
    if (replacementRule) {
      if (cachedSettings.htmlSafeEnabled) await fulfillReplacement(source, params, replacementRule);
      else await continueRequest(source, params);
      return;
    }

    if (String(request.method || 'GET').toUpperCase() === 'OPTIONS') {
      await fulfill(source, params, { responseCode: 204, body: '' });
      return;
    }

    var result = findResponse(url, request.method, request.postData);
    if (!result) {
      await continueRequest(source, params);
      return;
    }

    await fulfill(source, params, result);
    await writeLog({ rule: result.id, url: url, status: 200 });
  }

  chrome.debugger.onEvent.addListener(function (source, method, params) {
    if (method !== 'Fetch.requestPaused') return;
    if (!params || !params.requestId) return;

    handleRequest(source, params).catch(function (error) {
      writeLog({ rule: '오류', url: (params.request && params.request.url) || '', status: 'error', error: String(error) });
      continueRequest(source, params).catch(function () { /* noop */ });
    });
  });

  chrome.debugger.onDetach.addListener(function (source) {
    if (source && source.tabId != null) attachedTabs.delete(source.tabId);
    setStatus();
  });

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (changes[STORAGE_KEY]) {
      var previous = cachedSettings.enabled;
      cachedSettings = normalizeSettings(changes[STORAGE_KEY].newValue);
      if (previous !== cachedSettings.enabled) {
        if (cachedSettings.enabled) attachAll();
        else detachAll(true);
      }
    }
    if (changes[REATTACH_KEY]) {
      var token = changes[REATTACH_KEY].newValue;
      if (token && token !== lastReattachToken) {
        lastReattachToken = token;
        detachAll(false).then(attachAll);
      }
    }
    if (area === 'session' && changes[LOG_KEY]) {
      /* Popup/options pages read the log directly from storage. */
    }
  });

  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (!message || typeof message !== 'object') return;

    switch (message.type) {
      case 'status':
        sendResponse({
          enabled: !!cachedSettings.enabled,
          attached: attachedTabs.size,
          settings: cachedSettings
        });
        return true;

      case 'setEnabled': {
        var next = normalizeSettings(Object.assign({}, cachedSettings, {
          enabled: !!message.value
        }));
        cachedSettings = next;
        chrome.storage.local.set({ [STORAGE_KEY]: next });
        if (next.enabled) attachAll();
        else detachAll(true);
        sendResponse({ ok: true });
        return true;
      }

      case 'reattach':
        detachAll(false).then(attachAll).then(function () {
          sendResponse({ ok: true });
        });
        return true;

      case 'clearLog':
        chrome.storage.session.remove(LOG_KEY).then(function () {
          sendResponse({ ok: true });
        });
        return true;
    }
  });

  chrome.webNavigation.onBeforeNavigate.addListener(function (details) {
    if (details.frameId === 0) prepareTab(details.tabId);
  });

  chrome.tabs.onCreated.addListener(function (tab) {
    if (tab.id) prepareTab(tab.id);
  });

  chrome.tabs.onUpdated.addListener(function (tabId, changeInfo) {
    if (changeInfo.url || changeInfo.status === 'loading') prepareTab(tabId);
  });

  chrome.tabs.onRemoved.addListener(function (tabId) {
    attachedTabs.delete(tabId);
    setStatus();
  });

  async function initialize() {
    await loadSettings();
    await loadReplacementAsset();
    await attachAll();
    await setStatus();
  }

  initialize();
  setInterval(setStatus, 3000);
})();
