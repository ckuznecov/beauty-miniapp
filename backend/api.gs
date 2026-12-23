/**
 * BeautyBooking TMA (Окошко) - HTTP Entrypoints, Security & API Router
 * Release v1.2.2:
 *  - Russian user-friendly error messages in verifyTelegramInitData()
 *  - Public master.tg_username exposed in handleClientBootstrap() when available
 *  - SemVer 1.2.2
 * Previous v1.2.0:
 *  - Master timezone propagated to all bootstrap/mutation responses & date/time helpers
 *  - SemVer 1.2.0
 * Previous v1.1.3:
 *  - Single bookings sheet read per request + 30-day master history window
 *  - Machine-readable error_code contract & safe INTERNAL_ERROR masking
 *  - Minimized client response (no plan_usage leak), added user / server_now_ms / min_lead_min
 *  - Schedule conflict warnings on weekly & exception updates
 *  - Removed unused ping action; SemVer 1.1.3
 */

function doGet(e) {
  return jsonResponse({
    ok: true,
    service: 'BeautyBooking TMA API',
    version: '1.2.2',
    timezone: APP_CONFIG.TIMEZONE,
    timestamp: nowIso()
  });
}

function doPost(e) {
  try {
    var rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '';
    if (!rawBody) {
      return jsonResponse({ ok: false, error_code: 'VALIDATION_ERROR', error: 'Пустое тело запроса' });
    }

    var payload;
    try {
      payload = JSON.parse(rawBody);
    } catch (parseErr) {
      return jsonResponse({ ok: false, error_code: 'VALIDATION_ERROR', error: 'Некорректный формат запроса' });
    }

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
        return jsonResponse({ ok: false, error_code: 'AUTH_ERROR', error: 'Unauthorized webhook' });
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
    if (err && err.isAppError) {
      return jsonResponse({
        ok: false,
        error_code: err.error_code || 'VALIDATION_ERROR',
        error: err.message
      });
    }
    logEvent('ERROR', 'api.doPost', err && err.message ? err.message : String(err), {
      stack: err && err.stack ? err.stack : ''
    });
    return jsonResponse({
      ok: false,
      error_code: 'INTERNAL_ERROR',
      error: 'Внутренняя ошибка сервера. Попробуйте позже.'
    });
  }
}

/**
 * Deduplicates Telegram webhook deliveries using ScriptCache (600s TTL).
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
  var auth = verifyTelegramInitData(initData);
  if (!auth.valid) {
    return { ok: false, error_code: 'AUTH_ERROR', error: auth.error };
  }

  // Preserved for backward compatibility with frontend < v1.1.4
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

  return { ok: false, error_code: 'UNKNOWN_ACTION', error: 'Неизвестное действие' };
}

/* ========================= MASTER HANDLERS ========================= */

function handleMasterBootstrap(tgUser) {
  var ensured = getOrCreateMaster(tgUser);
  var masterTz = normalizeTimezone(ensured.master.timezone);
  var todayStr = todayDateStr(masterTz);
  var historyFrom = addDaysToDateStr(todayStr, -APP_CONFIG.MASTER_HISTORY_DAYS);
  var allBookings = readSheetObjects('bookings');

  return {
    ok: true,
    user: serializeTgUser(tgUser),
    master: ensured.master,
    is_new_master: ensured.created,
    plan_usage: getMasterPlanUsage(ensured.master, allBookings),
    services: getServicesByMasterId(tgUser.id, false),
    schedules: getSchedulesByMasterId(tgUser.id),
    bookings: getBookingsByMasterId(tgUser.id, allBookings, historyFrom),
    booked_slots: getActiveBookingSlots(tgUser.id, todayStr, allBookings),
    client_notes: getClientNotesMap(tgUser.id),
    server_today: todayStr,
    server_time: nowTimeStr(masterTz),
    server_now_ms: Date.now(),
    free_plan_limit: APP_CONFIG.FREE_PLAN_MONTHLY_LIMIT
  };
}

function handleMasterGetBookings(tgUser) {
  var ensured = getOrCreateMaster(tgUser);
  var masterTz = normalizeTimezone(ensured.master.timezone);
  var todayStr = todayDateStr(masterTz);
  var historyFrom = addDaysToDateStr(todayStr, -APP_CONFIG.MASTER_HISTORY_DAYS);
  var allBookings = readSheetObjects('bookings');

  return {
    ok: true,
    plan_usage: getMasterPlanUsage(ensured.master, allBookings),
    bookings: getBookingsByMasterId(tgUser.id, allBookings, historyFrom),
    booked_slots: getActiveBookingSlots(tgUser.id, todayStr, allBookings),
    client_notes: getClientNotesMap(tgUser.id),
    server_today: todayStr,
    server_time: nowTimeStr(masterTz),
    server_now_ms: Date.now()
  };
}

function handleMasterUpdateBookingStatus(tgUser, data) {
  var bookingId = String((data && data.booking_id) || '').trim();
  var nextStatus = String((data && data.status) || '').trim();
  var res = updateMasterBookingStatus(tgUser.id, bookingId, nextStatus);

  if (res.prev_status !== res.booking.status) {
    notifyBookingStatusByMaster(res.master, res.booking, res.prev_status);
  }

  var masterObj = res.master || getOrCreateMaster(tgUser).master;
  var masterTz = normalizeTimezone(masterObj.timezone);
  var todayStr = todayDateStr(masterTz);
  var historyFrom = addDaysToDateStr(todayStr, -APP_CONFIG.MASTER_HISTORY_DAYS);
  var allBookings = res.all_bookings;

  return {
    ok: true,
    booking: res.booking,
    plan_usage: getMasterPlanUsage(masterObj, allBookings),
    bookings: getBookingsByMasterId(tgUser.id, allBookings, historyFrom),
    booked_slots: getActiveBookingSlots(tgUser.id, todayStr, allBookings)
  };
}

function handleMasterCreateManualBooking(tgUser, data) {
  var created = createManualMasterBooking(tgUser.id, data || {});
  var masterObj = getOrCreateMaster(tgUser).master;
  var masterTz = normalizeTimezone(masterObj.timezone);
  var todayStr = todayDateStr(masterTz);
  var historyFrom = addDaysToDateStr(todayStr, -APP_CONFIG.MASTER_HISTORY_DAYS);
  var allBookings = created.all_bookings;

  return {
    ok: true,
    booking: created.booking,
    plan_usage: getMasterPlanUsage(masterObj, allBookings),
    bookings: getBookingsByMasterId(tgUser.id, allBookings, historyFrom),
    booked_slots: getActiveBookingSlots(tgUser.id, todayStr, allBookings),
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
    return { ok: false, error_code: 'VALIDATION_ERROR', error: 'Укажите ваше имя или название студии' };
  }
  var savedMaster = upsertMasterProfile(tgUser, data || {});
  var masterTz = normalizeTimezone(savedMaster.timezone);
  return {
    ok: true,
    master: savedMaster,
    server_today: todayDateStr(masterTz),
    server_time: nowTimeStr(masterTz),
    server_now_ms: Date.now()
  };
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
    return { ok: false, error_code: 'VALIDATION_ERROR', error: 'Не указан ID услуги' };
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
  var res = saveMasterWeeklySchedule(tgUser.id, days);
  return {
    ok: true,
    schedules: res.schedules,
    conflicts: res.conflicts
  };
}

function handleMasterSaveDateException(tgUser, data) {
  var res = saveMasterDateException(tgUser.id, data || {});
  return {
    ok: true,
    schedules: res.schedules,
    conflicts: res.conflicts
  };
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
    return { ok: false, error_code: 'VALIDATION_ERROR', error: 'Не указан ID мастера' };
  }

  var masterRow = findMasterByTgId(masterId);
  if (!masterRow) {
    return { ok: false, error_code: 'NOT_FOUND', error: 'Мастер не найден. Проверьте ссылку для записи.' };
  }

  var master = serializeMaster(masterRow);
  var masterTz = normalizeTimezone(master.timezone);
  var todayStr = todayDateStr(masterTz);
  var allBookings = readSheetObjects('bookings');
  var planUsage = getMasterPlanUsage(master, allBookings);

  return {
    ok: true,
    user: serializeTgUser(tgUser),
    master: {
      tg_id: master.tg_id,
      tg_username: sanitizePublicUsername(masterRow.tg_username || master.tg_username || ''),
      name: master.name,
      specialty: master.specialty,
      address: master.address,
      note_for_clients: master.note_for_clients,
      buffer_min: master.buffer_min,
      plan: planUsage.plan,
      timezone: masterTz
    },
    show_viral_badge: !planUsage.is_pro,
    booking_limit_reached: planUsage.limit_reached,
    min_lead_min: APP_CONFIG.MIN_LEAD_MIN,
    max_booking_days_ahead: APP_CONFIG.MAX_BOOKING_DAYS_AHEAD,
    services: getServicesByMasterId(masterId, true),
    schedules: getSchedulesByMasterId(masterId),
    booked_slots: getActiveBookingSlots(masterId, todayStr, allBookings),
    my_bookings: getClientBookingsForMaster(masterId, tgUser.id, allBookings),
    server_today: todayStr,
    server_time: nowTimeStr(masterTz),
    server_now_ms: Date.now()
  };
}

function handleClientCreateBooking(tgUser, data) {
  var created = createClientBooking(tgUser, data || {});

  if (!created.idempotent_replay) {
    notifyNewBooking(created.master, created.booking);
    if (created.just_hit_limit) {
      notifyMasterLimitReached(created.master, created.monthly_used, created.monthly_limit);
    }
  }

  var masterTz = normalizeTimezone(created.master && created.master.timezone);
  var todayStr = todayDateStr(masterTz);
  var allBookings = created.all_bookings;
  var planUsage = getMasterPlanUsage(created.master, allBookings);

  return {
    ok: true,
    booking: created.booking,
    show_viral_badge: !planUsage.is_pro,
    booking_limit_reached: planUsage.limit_reached,
    booked_slots: getActiveBookingSlots(created.master.tg_id, todayStr, allBookings),
    my_bookings: getClientBookingsForMaster(created.master.tg_id, tgUser.id, allBookings),
    server_today: todayStr,
    server_time: nowTimeStr(masterTz),
    server_now_ms: Date.now()
  };
}

function handleClientCancelBooking(tgUser, data) {
  var bookingId = String((data && data.booking_id) || '').trim();
  var cancelled = cancelClientBooking(tgUser, bookingId);
  notifyClientCancelledBooking(cancelled.master, cancelled.booking);

  var masterTz = normalizeTimezone(cancelled.master && cancelled.master.timezone);
  var todayStr = todayDateStr(masterTz);
  var masterId = cancelled.booking.master_id;
  var allBookings = cancelled.all_bookings;
  var planUsage = cancelled.master
    ? getMasterPlanUsage(cancelled.master, allBookings)
    : { is_pro: false, limit_reached: false };

  return {
    ok: true,
    booking: cancelled.booking,
    show_viral_badge: !planUsage.is_pro,
    booking_limit_reached: planUsage.limit_reached,
    booked_slots: getActiveBookingSlots(masterId, todayStr, allBookings),
    my_bookings: getClientBookingsForMaster(masterId, tgUser.id, allBookings),
    server_today: todayStr,
    server_time: nowTimeStr(masterTz),
    server_now_ms: Date.now()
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

function sanitizePublicUsername(raw) {
  var clean = String(raw || '').replace(/^@/, '').trim();
  return /^[A-Za-z0-9_]{3,32}$/.test(clean) ? clean : '';
}

function verifyTelegramInitData(initDataStr) {
  try {
    if (!initDataStr || typeof initDataStr !== 'string') {
      return { valid: false, error: 'Не удалось проверить сессию Telegram — откройте приложение через бота' };
    }

    var params = parseQueryString(initDataStr);
    var receivedHash = params.hash || '';
    if (!receivedHash) {
      return { valid: false, error: 'Не удалось проверить сессию Telegram — откройте приложение через бота' };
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
      return { valid: false, error: 'Не удалось проверить сессию Telegram — откройте приложение через бота' };
    }

    var authDate = Number(params.auth_date || 0);
    var nowSec = Math.floor(Date.now() / 1000);
    if (!authDate || Math.abs(nowSec - authDate) > APP_CONFIG.INIT_DATA_MAX_AGE_SEC) {
      return { valid: false, error: 'Сессия устарела — закройте и откройте приложение заново' };
    }

    var user = params.user ? JSON.parse(params.user) : null;
    if (!user || !user.id) {
      return { valid: false, error: 'Не удалось определить профиль Telegram — откройте приложение через бота' };
    }

    return {
      valid: true,
      user: user,
      start_param: params.start_param || '',
      auth_date: authDate
    };
  } catch (err) {
    logEvent('ERROR', 'api.verifyTelegramInitData', err.message, {});
    return { valid: false, error: 'Не удалось проверить сессию Telegram — откройте приложение через бота' };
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
