/**
 * BeautyBooking TMA - HTTP Entrypoints, Security & API Router
 */

/**
 * Health-check GET endpoint for quick browser diagnostics.
 */
function doGet(e) {
  return jsonResponse({
    ok: true,
    service: 'BeautyBooking TMA API',
    version: '1.0.0',
    timezone: APP_CONFIG.TIMEZONE,
    timestamp: nowIso()
  });
}

/**
 * Unified POST endpoint for both Telegram Webhook (302 fix) and Mini App API.
 */
function doPost(e) {
  try {
    var rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '';
    if (!rawBody) {
      return jsonResponse({ ok: false, error: 'Empty request body' });
    }

    var payload = JSON.parse(rawBody);

    // Telegram Webhook detection (returns HtmlService to avoid 302 redirect retries)
    if (typeof payload.update_id !== 'undefined') {
      handleTelegramUpdate(payload);
      return HtmlService.createHtmlOutput('OK');
    }

    // Mini App API request
    var action = payload.action || '';
    var initData = payload.initData || '';
    var data = payload.data || {};
    var result = routeApiAction(action, initData, data);
    return jsonResponse(result);
  } catch (err) {
    logEvent('ERROR', 'api.doPost', err.message, {
      stack: err.stack
    });
    return jsonResponse({ ok: false, error: 'Internal server error' });
  }
}

/**
 * Routes Mini App API actions.
 */
function routeApiAction(action, initData, data) {
  if (action === 'ping') {
    return {
      ok: true,
      pong: true,
      timestamp: nowIso()
    };
  }

  if (action === 'auth_check') {
    var auth = verifyTelegramInitData(initData);
    if (!auth.valid) {
      return { ok: false, error: auth.error };
    }
    var masterRecord = findMasterByTgId(auth.user.id);
    return {
      ok: true,
      user: {
        tg_id: String(auth.user.id),
        username: auth.user.username || '',
        first_name: auth.user.first_name || '',
        last_name: auth.user.last_name || ''
      },
      start_param: auth.start_param,
      is_registered_master: Boolean(masterRecord)
    };
  }

  return { ok: false, error: 'Unknown action: ' + action };
}

/**
 * Validates Telegram WebApp initData using HMAC-SHA256.
 * Spec: secret_key = HMAC_SHA256("WebAppData", bot_token)
 *       hash = hex(HMAC_SHA256(secret_key, data_check_string))
 */
function verifyTelegramInitData(initDataStr) {
  try {
    if (!initDataStr || typeof initDataStr !== 'string') {
      return { valid: false, error: 'Missing Telegram initData' };
    }

    var params = parseQueryString(initDataStr);
    var receivedHash = params.hash || '';
    if (!receivedHash) {
      return { valid: false, error: 'Missing hash in initData' };
    }

    var keys = Object.keys(params).filter(function (k) {
      return k !== 'hash';
    }).sort();

    var checkLines = [];
    for (var i = 0; i < keys.length; i++) {
      checkLines.push(keys[i] + '=' + params[keys[i]]);
    }
    var dataCheckString = checkLines.join('\n');

    var botToken = getBotToken();
    var secretKeyBytes = Utilities.computeHmacSha256Signature(botToken, 'WebAppData');
    var dataBytes = Utilities.newBlob(dataCheckString).getBytes();
    var calculatedBytes = Utilities.computeHmacSha256Signature(dataBytes, secretKeyBytes);
    var calculatedHash = bytesToHex(calculatedBytes);

    if (!constantTimeEquals(calculatedHash, receivedHash.toLowerCase())) {
      logEvent('WARN', 'api.verifyTelegramInitData', 'Invalid initData signature', {});
      return { valid: false, error: 'Invalid Telegram signature' };
    }

    var authDate = Number(params.auth_date || 0);
    var nowSec = Math.floor(Date.now() / 1000);
    if (!authDate || Math.abs(nowSec - authDate) > APP_CONFIG.INIT_DATA_MAX_AGE_SEC) {
      return { valid: false, error: 'Telegram session expired, please reopen app' };
    }

    var user = params.user ? JSON.parse(params.user) : null;
    if (!user || !user.id) {
      return { valid: false, error: 'User object missing in initData' };
    }

    return {
      valid: true,
      user: user,
      start_param: params.start_param || '',
      auth_date: authDate
    };
  } catch (err) {
    logEvent('ERROR', 'api.verifyTelegramInitData', err.message, {});
    return { valid: false, error: 'Failed to validate Telegram auth' };
  }
}

/**
 * Parses URL-encoded query string into key-value object.
 */
function parseQueryString(qs) {
  var result = {};
  var pairs = qs.split('&');
  for (var i = 0; i < pairs.length; i++) {
    var part = pairs[i];
    if (!part) {
      continue;
    }
    var eqIdx = part.indexOf('=');
    var rawKey = eqIdx === -1 ? part : part.slice(0, eqIdx);
    var rawVal = eqIdx === -1 ? '' : part.slice(eqIdx + 1);
    var key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
    var val = decodeURIComponent(rawVal.replace(/\+/g, ' '));
    result[key] = val;
  }
  return result;
}

/**
 * Converts GAS signed byte array to lowercase hex string.
 */
function bytesToHex(bytes) {
  var hex = [];
  for (var i = 0; i < bytes.length; i++) {
    var v = (bytes[i] < 0 ? bytes[i] + 256 : bytes[i]).toString(16);
    hex.push(v.length === 1 ? '0' + v : v);
  }
  return hex.join('');
}

/**
 * Constant-time string comparison to mitigate timing attacks.
 */
function constantTimeEquals(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Returns standard JSON HTTP response for Mini App requests.
 */
function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
