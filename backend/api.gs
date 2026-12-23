/**
 * BeautyBooking TMA (Окошко) - HTTP Entrypoints, Security & API Router
 * Release v1.1.2:
 *  - Webhook update_id deduplication via CacheService (600s TTL)
 *  - Constant-time WEBHOOK_SECRET verification on incoming Telegram webhooks
 *  - SemVer 1.1.2
 */

function doGet(e) {
  return jsonResponse({
    ok: true,
    service: 'BeautyBooking TMA API',
    version: '1.1.2',
    timezone: APP_CONFIG.TIMEZONE,
    timestamp: nowIso()
  });
}

function doPost(e) {
  try {
    var rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '';
    if (!rawBody) {
      return jsonResponse({ ok: false, error: 'Empty request body' });
    }

    var payload = JSON.parse(rawBody);

    // Telegram Webhook detection (verifies WEBHOOK_SECRET & returns HtmlService to avoid 302 retries)
    if (typeof payload.update_id !== 'undefined') {
      var expectedSecret = String(getConfigProp('WEBHOOK_SECRET', '') || '').trim();
      var providedSecret = e && e.parameter && e.parameter.secret ? String(e.parameter.secret).trim() : '';

      if (!expectedSecret || !providedSecret || !constantTimeEquals(providedSecret, expectedSecret)) {
        logEvent('WARN', 'api.doPost', 'Rejected unauthorized Telegram webhook request', {
          update_id: payload.update_id,
          has_expected_secret: Boolean(expectedSecret),
          has_provided_secret: Boolean(providedSecret)
        });
        return jsonResponse({ ok: false, error: 'Unauthorized webhook' });
      }

      if (isDuplicateTelegramUpdate(payload.update_id)) {
        return HtmlService.createHtmlOutput('OK');
      }

      handleTelegramUpdate(payload);
      return HtmlService.createHtmlOutput('OK');
    }

    var action = payload.action || '';
    var initData = payload.initData || '';
    var data = payload.data || {};
    var result = routeApiAction(action, initData, data);
    return jsonResponse(result);
  } catch (err) {
    logEvent('ERROR', 'api.doPost', err.message, { stack: err.stack });
    return jsonResponse({ ok: false, error: err.message || 'Internal server error' });
  }
}


/**
 * Deduplicates Telegram webhook deliveries using ScriptCache (600s TTL).
 * Returns true if this update_id was already accepted recently.
 */
function isDuplicateTelegramUpdate(updateId) {
  try {
    var key = 'tg_upd_' + String(updateId);
    var cache = CacheService.getScriptCache();
    if (cache.get(key)) {
      return true;
    }
    cache.put(key, '1', 600);
    return false;
  } catch (err) {
    Logger.log('isDuplicateTelegramUpdate cache error: ' + err.message);
    return false;
  }
}

function routeApiAction(action, initData, data) {
  if (action === 'ping') {
    return { ok: true, pong: true, version: '1.1.2', timestamp: nowIso() };
  }

  var auth = verifyTelegramInitData(initData);
  if (!auth.valid) {
    return { ok: false, error: auth.error };
  }

  if (action === 'auth_check') {
    var masterRecord = findMasterByTgId(auth.user.id);
    return {
      ok: true,
      user: serializeTgUser(auth.user),
      start_param: auth.start_param,
      is_registered_master: Boolean(masterRecord)
    };
  }

  // Master Cabinet actions
  if (action === 'master_bootstrap') {
    return handleMasterBootstrap(auth.user);
  }
  if (action === 'master_get_bookings') {
    return handleMasterGetBookings(auth.user);
  }
  if (action === 'master_update_booking_status') {
    return handleMasterUpdateBookingStatus(auth.user, data);
  }
  if (action === 'master_create_manual_booking') {
    return handleMasterCreateManualBooking(auth.user, data);
  }
  if (action === 'master_save_client_note') {
    return handleMasterSaveClientNote(auth.user, data);
  }
  if (action === 'master_save_profile') {
    return handleMasterSaveProfile(auth.user, data);
  }
  if (action === 'master_save_service') {
    return handleMasterSaveService(auth.user, data);
  }
  if (action === 'master_toggle_service') {
    return handleMasterToggleService(auth.user, data);
  }
  if (action === 'master_save_weekly_schedule') {
    return handleMasterSaveWeeklySchedule(auth.user, data);
  }
  if (action === 'master_save_date_exception') {
    return handleMasterSaveDateException(auth.user, data);
  }
  if (action === 'master_delete_date_exception') {
    return handleMasterDeleteDateException(auth.user, data);
  }

  // Client Booking actions
  if (action === 'client_bootstrap') {
    return handleClientBootstrap(auth.user, data);
  }
  if (action === 'client_create_booking') {
    return handleClientCreateBooking(auth.user, data);
  }
  if (action === 'client_cancel_booking') {
    return handleClientCancelBooking(auth.user, data);
  }

  return { ok: false, error: 'Unknown action: ' + action };
}

/* ========================= MASTER HANDLERS ========================= */

function handleMasterBootstrap(tgUser) {
  var ensured = getOrCreateMaster(tgUser);
  var todayStr = todayDateStr();
  var bookings = getBookingsByMasterId(tgUser.id);
  var planUsage = getMasterPlanUsage(ensured.master);

  return {
    ok: true,
    master: ensured.master,
    is_new_master: ensured.created,
    plan_usage: planUsage,
    services: getServicesByMasterId(tgUser.id, false),
    schedules: getSchedulesByMasterId(tgUser.id),
    bookings: bookings,
    booked_slots: getActiveBookingSlots(tgUser.id, todayStr),
    client_notes: getClientNotesMap(tgUser.id),
    server_today: todayStr,
    server_time: nowTimeStr(),
    free_plan_limit: APP_CONFIG.FREE_PLAN_MONTHLY_LIMIT
  };
}

function handleMasterGetBookings(tgUser) {
  var ensured = getOrCreateMaster(tgUser);
  var todayStr = todayDateStr();
  var bookings = getBookingsByMasterId(tgUser.id);
  return {
    ok: true,
    plan_usage: getMasterPlanUsage(ensured.master),
    bookings: bookings,
    booked_slots: getActiveBookingSlots(tgUser.id, todayStr),
    client_notes: getClientNotesMap(tgUser.id),
    server_today: todayStr,
    server_time: nowTimeStr()
  };
}

function handleMasterUpdateBookingStatus(tgUser, data) {
  var bookingId = String((data && data.booking_id) || '').trim();
  var nextStatus = String((data && data.status) || '').trim();
  var res = updateMasterBookingStatus(tgUser.id, bookingId, nextStatus);

  if (res.prev_status !== res.booking.status) {
    notifyBookingStatusByMaster(res.master, res.booking, res.prev_status);
  }

  var todayStr = todayDateStr();
  var bookings = getBookingsByMasterId(tgUser.id);
  var masterObj = res.master || getOrCreateMaster(tgUser).master;
  return {
    ok: true,
    booking: res.booking,
    plan_usage: getMasterPlanUsage(masterObj),
    bookings: bookings,
    booked_slots: getActiveBookingSlots(tgUser.id, todayStr)
  };
}

function handleMasterCreateManualBooking(tgUser, data) {
  var created = createManualMasterBooking(tgUser.id, data || {});
  var todayStr = todayDateStr();
  var bookings = getBookingsByMasterId(tgUser.id);
  var masterObj = getOrCreateMaster(tgUser).master;
  return {
    ok: true,
    booking: created,
    plan_usage: getMasterPlanUsage(masterObj),
    bookings: bookings,
    booked_slots: getActiveBookingSlots(tgUser.id, todayStr),
    client_notes: getClientNotesMap(tgUser.id)
  };
}

function handleMasterSaveClientNote(tgUser, data) {
  var clientKey = String((data && data.client_key) || '').trim();
  var noteText = String((data && data.note) || '');
  var notesMap = saveMasterClientNote(tgUser.id, clientKey, noteText);
  return {
    ok: true,
    client_notes: notesMap
  };
}

function handleMasterSaveProfile(tgUser, data) {
  var name = String((data && data.name) || '').trim();
  if (!name) {
    return { ok: false, error: 'Укажите ваше имя или название студии' };
  }
  var savedMaster = upsertMasterProfile(tgUser, data || {});
  return { ok: true, master: savedMaster };
}

function handleMasterSaveService(tgUser, data) {
  var saved = saveMasterService(tgUser.id, data || {});
  return {
    ok: true,
    service: saved,
    services: getServicesByMasterId(tgUser.id, false)
  };
}

function handleMasterToggleService(tgUser, data) {
  var serviceId = data && data.id ? String(data.id) : '';
  if (!serviceId) {
    return { ok: false, error: 'Не указан ID услуги' };
  }
  var updated = toggleMasterService(tgUser.id, serviceId, data.is_active);
  return {
    ok: true,
    service: updated,
    services: getServicesByMasterId(tgUser.id, false)
  };
}

function handleMasterSaveWeeklySchedule(tgUser, data) {
  var days = data && Array.isArray(data.days) ? data.days : [];
  var schedules = saveMasterWeeklySchedule(tgUser.id, days);
  return { ok: true, schedules: schedules };
}

function handleMasterSaveDateException(tgUser, data) {
  var schedules = saveMasterDateException(tgUser.id, data || {});
  return { ok: true, schedules: schedules };
}

function handleMasterDeleteDateException(tgUser, data) {
  var excId = data && data.id ? String(data.id) : '';
  var schedules = deleteMasterDateException(tgUser.id, excId);
  return { ok: true, schedules: schedules };
}

/* ========================= CLIENT HANDLERS ========================= */

function handleClientBootstrap(tgUser, data) {
  var masterId = String((data && data.master_id) || '').trim();
  if (!masterId) {
    return { ok: false, error: 'Не указан ID мастера' };
  }

  var masterRow = findMasterByTgId(masterId);
  if (!masterRow) {
    return { ok: false, error: 'Мастер не найден. Проверьте ссылку для записи.' };
  }

  var master = serializeMaster(masterRow);
  var planUsage = getMasterPlanUsage(master);
  var todayStr = todayDateStr();

  return {
    ok: true,
    master: {
      tg_id: master.tg_id,
      name: master.name,
      specialty: master.specialty,
      address: master.address,
      note_for_clients: master.note_for_clients,
      buffer_min: master.buffer_min,
      plan: planUsage.plan
    },
    show_viral_badge: !planUsage.is_pro,
    booking_limit_reached: planUsage.limit_reached,
    plan_usage: planUsage,
    services: getServicesByMasterId(masterId, true),
    schedules: getSchedulesByMasterId(masterId),
    booked_slots: getActiveBookingSlots(masterId, todayStr),
    my_bookings: getClientBookingsForMaster(masterId, tgUser.id),
    server_today: todayStr,
    server_time: nowTimeStr()
  };
}

function handleClientCreateBooking(tgUser, data) {
  var created = createClientBooking(tgUser, data || {});
  notifyNewBooking(created.master, created.booking);

  if (created.just_hit_limit) {
    notifyMasterLimitReached(created.master, created.monthly_used, created.monthly_limit);
  }

  var todayStr = todayDateStr();
  var planUsage = getMasterPlanUsage(created.master);
  return {
    ok: true,
    booking: created.booking,
    show_viral_badge: !planUsage.is_pro,
    booking_limit_reached: planUsage.limit_reached,
    plan_usage: planUsage,
    booked_slots: getActiveBookingSlots(created.master.tg_id, todayStr),
    my_bookings: getClientBookingsForMaster(created.master.tg_id, tgUser.id),
    server_today: todayStr,
    server_time: nowTimeStr()
  };
}

function handleClientCancelBooking(tgUser, data) {
  var bookingId = String((data && data.booking_id) || '').trim();
  var cancelled = cancelClientBooking(tgUser, bookingId);
  notifyClientCancelledBooking(cancelled.master, cancelled.booking);

  var todayStr = todayDateStr();
  var masterId = cancelled.booking.master_id;
  var planUsage = cancelled.master ? getMasterPlanUsage(cancelled.master) : { is_pro: false, limit_reached: false };
  return {
    ok: true,
    booking: cancelled.booking,
    show_viral_badge: !planUsage.is_pro,
    booking_limit_reached: planUsage.limit_reached,
    plan_usage: planUsage,
    booked_slots: getActiveBookingSlots(masterId, todayStr),
    my_bookings: getClientBookingsForMaster(masterId, tgUser.id),
    server_today: todayStr,
    server_time: nowTimeStr()
  };
}

/* ========================= AUTH & HELPERS ========================= */

function serializeTgUser(user) {
  return {
    tg_id: String(user.id),
    username: user.username || '',
    first_name: user.first_name || '',
    last_name: user.last_name || ''
  };
}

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

function bytesToHex(bytes) {
  var hex = [];
  for (var i = 0; i < bytes.length; i++) {
    var v = (bytes[i] < 0 ? bytes[i] + 256 : bytes[i]).toString(16);
    hex.push(v.length === 1 ? '0' + v : v);
  }
  return hex.join('');
}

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

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
