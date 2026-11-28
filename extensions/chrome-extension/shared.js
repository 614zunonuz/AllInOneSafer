/* Shared constants and helpers. Loaded into every extension context. */
(function (global) {
  'use strict';

  var DEFAULTS = {
    enabled: true,

    /* 127.0.0.1 / localhost:7901 JSONP bridge. */
    jsonpEnabled: true,
    jsonpVal: 'safe1',
    jsonpVer: '5.0.0.100',
    jsonpCompat: false,

    /* Rules merged from local-api-interceptor. */
    localApiEnabled: true,
    api14315Enabled: true,
    api10039Enabled: true,

    /* Fixed html_safe.js replacement. */
    htmlSafeEnabled: true
  };

  var STORAGE_KEY = 'saferSettings';
  var BRIDGE_STATUS_KEY = 'saferBridgeStatus';
  var INTERCEPT_LOG_KEY = 'saferInterceptLog';
  var REATTACH_KEY = 'saferReattach';

  function normalizeSettings(raw) {
    var source = Object.assign({}, DEFAULTS, raw || {});
    var result = {};

    Object.keys(DEFAULTS).forEach(function (key) {
      if (typeof DEFAULTS[key] === 'boolean') {
        result[key] = source[key] !== false && source[key] !== 0 && source[key] !== 'false';
      } else {
        result[key] = source[key];
      }
    });

    result.jsonpVal = String(result.jsonpVal || DEFAULTS.jsonpVal);
    result.jsonpVer = String(result.jsonpVer || DEFAULTS.jsonpVer);

    return result;
  }

  global.SAFER_DEFAULTS = DEFAULTS;
  global.SAFER_STORAGE_KEY = STORAGE_KEY;
  global.SAFER_BRIDGE_STATUS_KEY = BRIDGE_STATUS_KEY;
  global.SAFER_INTERCEPT_LOG_KEY = INTERCEPT_LOG_KEY;
  global.SAFER_REATTACH_KEY = REATTACH_KEY;
  global.SAFER_LOG_KEY = INTERCEPT_LOG_KEY;
  global.normalizeSettings = normalizeSettings;
  global.saferNormalizeSettings = normalizeSettings;
})(globalThis);
