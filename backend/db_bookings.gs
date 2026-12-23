/**
 * Окошко TMA — Bookings, Rate Limit, Idempotency & Reminders DB Layer (v1.2.1)
 * Split from monolithic db.gs for fast GAS editor loading.
 */

/* ============================ RATE LIMIT & IDEMPOTENCY ============================ */

function getIdempotencyCacheKey(clientTgId, idempotencyKey) {
  return 'bb_idemp_' + String(clientTgId) + '_' + String(idempotencyKey).slice(0, 64);
}

function getIdempotentBookingId(clientTgId, idempotencyKey) {
  if (!idempotencyKey) {
    return '';
  }
  try {
    return String(CacheService.getScriptCache().get(getIdempotencyCacheKey(clientTgId, idempotencyKey)) || '');
  } catch (err) {
    return '';
  }
}

function storeIdempotentBookingId(clientTgId, idempotencyKey, bookingId) {
  if (!idempotencyKey || !bookingId) {
    return;
  }
  try {
    CacheService.getScriptCache().put(
      getIdempotencyCacheKey(clientTgId, idempotencyKey),
      String(bookingId),
      APP_CONFIG.IDEMPOTENCY_TTL_SEC
    );
  } catch (err) {
    Logger.log('storeIdempotentBookingId failed: ' + err.message);
  }
}

/**
 * Enforces per-client booking rate limits:
 *  - max 5 booking attempts per 60 seconds
 *  - max 1 successful creation per 5 seconds (enforced via short cooldown key)
 */
function checkClientBookingRateLimit(clientTgId) {
  try {
    var cache = CacheService.getScriptCache();
    var shortKey = 'bb_rl_5s_' + String(clientTgId);
    if (cache.get(shortKey)) {
      throw createAppError('RATE_LIMITED', 'Слишком частые попытки записи. Подождите несколько секунд.');
    }

    var minKey = 'bb_rl_1m_' + String(clientTgId);
    var nowMs = Date.now();
    var cutoffMs = nowMs - APP_CONFIG.RATE_LIMIT_WINDOW_SEC * 1000;
    var timestamps = [];
    var raw = cache.get(minKey);
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (var i = 0; i < parsed.length; i++) {
            if (Number(parsed[i]) >= cutoffMs) {
              timestamps.push(Number(parsed[i]));
            }
          }
        }
      } catch (parseErr) {
        timestamps = [];
      }
    }

    if (timestamps.length >= APP_CONFIG.RATE_LIMIT_MAX_PER_MIN) {
      throw createAppError('RATE_LIMITED', 'Слишком много попыток записи. Попробуйте через минуту.');
    }

    timestamps.push(nowMs);
    cache.put(minKey, JSON.stringify(timestamps), APP_CONFIG.RATE_LIMIT_WINDOW_SEC + 5);
  } catch (err) {
    if (err && err.isAppError) {
      throw err;
    }
    Logger.log('checkClientBookingRateLimit cache error: ' + err.message);
  }
}

function markClientBookingShortCooldown(clientTgId) {
  try {
    CacheService.getScriptCache().put(
      'bb_rl_5s_' + String(clientTgId),
      '1',
      APP_CONFIG.RATE_LIMIT_SHORT_SEC
    );
  } catch (err) {
    Logger.log('markClientBookingShortCooldown failed: ' + err.message);
  }
}

/* ============================ BOOKINGS ============================ */

function serializeBookingSlot(row) {
  return {
    id: String(row.id || ''),
    date: normalizeDateCell(row.date),
    start_time: normalizeTimeCell(row.start_time),
    end_time: normalizeTimeCell(row.end_time),
    status: String(row.status || 'confirmed')
  };
}

function serializeBooking(row) {
  return {
    id: String(row.id || ''),
    master_id: String(row.master_id || '').trim(),
    service_id: String(row.service_id || ''),
    service_title: String(row.service_title || ''),
    price: Number(row.price) || 0,
    client_tg_id: String(row.client_tg_id || '').trim(),
    client_username: String(row.client_username || ''),
    client_name: String(row.client_name || ''),
    client_phone: normalizePhoneForStorage(row.client_phone),
    date: normalizeDateCell(row.date),
    start_time: normalizeTimeCell(row.start_time),
    end_time: normalizeTimeCell(row.end_time),
    status: String(row.status || 'confirmed'),
    reminded_24h: toBool(row.reminded_24h, false),
    reminded_2h: toBool(row.reminded_2h, false),
    created_at: normalizeTimestampCell(row.created_at)
  };
}

function getActiveBookingSlots(masterId, fromDateStr, preloadedRows) {
  var target = String(masterId);
  var minDate = fromDateStr || todayDateStr();
  var rows = Array.isArray(preloadedRows) ? preloadedRows : readSheetObjects('bookings');
  var result = [];

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r.master_id) !== target) {
      continue;
    }
    if (String(r.status || '').toLowerCase() === 'cancelled') {
      continue;
    }
    var dateVal = normalizeDateCell(r.date);
    if (dateVal && dateVal >= minDate) {
      result.push(serializeBookingSlot(r));
    }
  }
  return result;
}

function getBookingsByMasterId(masterId, preloadedRows, fromDateStr) {
  var target = String(masterId);
  var rows = Array.isArray(preloadedRows) ? preloadedRows : readSheetObjects('bookings');
  var result = [];

  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].master_id) !== target) {
      continue;
    }
    var b = serializeBooking(rows[i]);
    if (fromDateStr && b.date && b.date < fromDateStr) {
      continue;
    }
    result.push(b);
  }

  result.sort(function (a, b) {
    return (a.date + ' ' + a.start_time).localeCompare(b.date + ' ' + b.start_time);
  });
  return result;
}

function getClientBookingsForMaster(masterId, clientTgId, preloadedRows) {
  var targetMaster = String(masterId);
  var targetClient = String(clientTgId);
  var rows = Array.isArray(preloadedRows) ? preloadedRows : readSheetObjects('bookings');
  var result = [];

  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].master_id) === targetMaster && String(rows[i].client_tg_id) === targetClient) {
      result.push(serializeBooking(rows[i]));
    }
  }

  result.sort(function (a, b) {
    return (b.date + ' ' + b.start_time).localeCompare(a.date + ' ' + a.start_time);
  });
  return result;
}

function hasBookingConflict(rows, masterId, dateStr, startMin, endMin, bufferMin, excludeBookingId) {
  var buf = Math.max(0, Number(bufferMin) || 0);
  for (var i = 0; i < rows.length; i++) {
    var b = rows[i];
    if (excludeBookingId && String(b.id) === excludeBookingId) {
      continue;
    }
    if (String(b.master_id) !== masterId) {
      continue;
    }
    if (String(b.status || '').toLowerCase() === 'cancelled') {
      continue;
    }
    if (normalizeDateCell(b.date) !== dateStr) {
      continue;
    }
    var bStart = timeStrToMinutes(normalizeTimeCell(b.start_time));
    var bEnd = timeStrToMinutes(normalizeTimeCell(b.end_time));
    if (startMin < (bEnd + buf) && (endMin + buf) > bStart) {
      return true;
    }
  }
  return false;
}

function createClientBooking(tgUser, payload) {
  var clientTgId = String(tgUser.id);
  var masterId = String((payload && payload.master_id) || '').trim();
  var serviceId = String((payload && payload.service_id) || '').trim();
  var dateStr = normalizeDateCell(payload && payload.date);
  var startTime = normalizeTimeCell(payload && payload.start_time);
  var clientName = String((payload && payload.client_name) || '').trim().slice(0, 80);
  var rawPhone = String((payload && payload.client_phone) || '').trim().slice(0, 32);
  var idempotencyKey = String((payload && payload.idempotency_key) || '').trim().slice(0, 64);

  // 1. Idempotency replay check BEFORE rate-limit so retries after timeout succeed cleanly
  if (idempotencyKey) {
    var existingBookingId = getIdempotentBookingId(clientTgId, idempotencyKey);
    if (existingBookingId) {
      var replayBookings = readSheetObjects('bookings');
      for (var r = 0; r < replayBookings.length; r++) {
        if (String(replayBookings[r].id) === existingBookingId && String(replayBookings[r].client_tg_id) === clientTgId) {
          var replayBooking = serializeBooking(replayBookings[r]);
          var replayMasterRow = findMasterByTgId(replayBooking.master_id);
          return {
            booking: replayBooking,
            master: replayMasterRow ? serializeMaster(replayMasterRow) : { tg_id: replayBooking.master_id, plan: 'free' },
            all_bookings: replayBookings,
            just_hit_limit: false,
            idempotent_replay: true
          };
        }
      }
    }
  }

  // 2. Per-client server rate-limit
  checkClientBookingRateLimit(clientTgId);

  // 3. Input validation
  if (!masterId || !serviceId) {
    throw createAppError('VALIDATION_ERROR', 'Не выбраны мастер или услуга');
  }
  if (!isValidDateStr(dateStr) || !isValidTimeStr(startTime)) {
    throw createAppError('VALIDATION_ERROR', 'Некорректная дата или время записи');
  }
  if (!clientName) {
    throw createAppError('VALIDATION_ERROR', 'Укажите ваше имя');
  }
  if (rawPhone.replace(/\D/g, '').length < 10) {
    throw createAppError('VALIDATION_ERROR', 'Укажите корректный номер телефона');
  }

  var clientPhone = normalizePhoneForStorage(rawPhone);

  return withScriptLock(function () {
    var masterRow = findMasterByTgId(masterId);
    if (!masterRow) {
      throw createAppError('NOT_FOUND', 'Мастер не найден');
    }
    var master = serializeMaster(masterRow);
    var allBookings = readSheetObjects('bookings');

    // Re-check idempotency inside lock in case two identical requests raced concurrently
    if (idempotencyKey) {
      var lockedExistingId = getIdempotentBookingId(clientTgId, idempotencyKey);
      if (lockedExistingId) {
        for (var k = 0; k < allBookings.length; k++) {
          if (String(allBookings[k].id) === lockedExistingId && String(allBookings[k].client_tg_id) === clientTgId) {
            return {
              booking: serializeBooking(allBookings[k]),
              master: master,
              all_bookings: allBookings,
              just_hit_limit: false,
              idempotent_replay: true
            };
          }
        }
      }
    }

    // Enforce Free plan monthly limit (15 online bookings / month)
    var planUsage = getMasterPlanUsage(master, allBookings);
    if (planUsage.limit_reached) {
      logEvent('WARN', 'db.createClientBooking', 'Free plan monthly limit reached', {
        master_id: masterId,
        used: planUsage.used_this_month,
        limit: planUsage.monthly_limit
      });
      throw createAppError('LIMIT_REACHED', 'Лимит онлайн-записей мастера на этот месяц исчерпан. Свяжитесь с мастером напрямую.');
    }

    var services = getServicesByMasterId(masterId, true);
    var service = null;
    for (var s = 0; s < services.length; s++) {
      if (services[s].id === serviceId) {
        service = services[s];
        break;
      }
    }
    if (!service) {
      throw createAppError('NOT_FOUND', 'Выбранная услуга недоступна');
    }

    // Check expected_price and expected_duration_min when provided by client
    var hasExpectedPrice = payload && payload.expected_price !== undefined && payload.expected_price !== null && payload.expected_price !== '';
    var hasExpectedDuration = payload && payload.expected_duration_min !== undefined && payload.expected_duration_min !== null && payload.expected_duration_min !== '';
    if (hasExpectedPrice && Number(payload.expected_price) !== Number(service.price)) {
      throw createAppError('PRICE_CHANGED', 'Цена услуги изменилась. Обновите страницу и проверьте детали.');
    }
    if (hasExpectedDuration && parseInt(payload.expected_duration_min, 10) !== Number(service.duration_min)) {
      throw createAppError('PRICE_CHANGED', 'Длительность услуги изменилась. Обновите страницу и выберите время заново.');
    }

    var masterTz = normalizeTimezone(master.timezone);
    var todayStr = todayDateStr(masterTz);
    var maxDateStr = addDaysToDateStr(todayStr, APP_CONFIG.MAX_BOOKING_DAYS_AHEAD);
    if (dateStr > maxDateStr) {
      throw createAppError('DATE_OUT_OF_RANGE', 'Запись доступна не более чем на ' + APP_CONFIG.MAX_BOOKING_DAYS_AHEAD + ' дней вперёд.');
    }

    var nowMin = timeStrToMinutes(nowTimeStr(masterTz));
    var startMin = timeStrToMinutes(startTime);
    var endMin = startMin + service.duration_min;

    if (dateStr < todayStr || (dateStr === todayStr && startMin < nowMin + APP_CONFIG.MIN_LEAD_MIN)) {
      throw createAppError('SLOT_PASSED', 'Это время уже прошло. Выберите другой слот.');
    }

    // Anti-spam: limit active future bookings per client per master (max 3)
    var activeClientBookings = 0;
    for (var bIdx = 0; bIdx < allBookings.length; bIdx++) {
      var ab = allBookings[bIdx];
      if (String(ab.master_id) !== masterId || String(ab.client_tg_id) !== clientTgId) {
        continue;
      }
      if (String(ab.status || '').toLowerCase() !== 'confirmed') {
        continue;
      }
      var abDate = normalizeDateCell(ab.date);
      var abEndMin = timeStrToMinutes(normalizeTimeCell(ab.end_time));
      if (abDate > todayStr || (abDate === todayStr && abEndMin > nowMin)) {
        activeClientBookings++;
      }
    }
    if (activeClientBookings >= APP_CONFIG.MAX_ACTIVE_CLIENT_BOOKINGS) {
      throw createAppError('TOO_MANY_BOOKINGS', 'У вас уже есть ' + APP_CONFIG.MAX_ACTIVE_CLIENT_BOOKINGS + ' активные записи к этому мастеру.');
    }

    var schedules = getSchedulesByMasterId(masterId);
    var daySched = resolveDayScheduleServer(dateStr, schedules);
    if (daySched.isDayOff || startMin < daySched.startMin || endMin > daySched.endMin) {
      throw createAppError('INVALID_SLOT', 'Мастер не работает в выбранное время. Обновите слоты.');
    }

    if ((startMin - daySched.startMin) % APP_CONFIG.SLOT_STEP_MIN !== 0) {
      throw createAppError('INVALID_SLOT', 'Выбранное время не соответствует сетке записи.');
    }

    if (hasBookingConflict(allBookings, masterId, dateStr, startMin, endMin, master.buffer_min, '')) {
      throw createAppError('SLOT_TAKEN', 'Это время только что заняли. Выберите другой слот.');
    }

    var record = {
      id: generateId('bkg'),
      master_id: masterId,
      service_id: service.id,
      service_title: service.title,
      price: service.price,
      client_tg_id: clientTgId,
      client_username: String(tgUser.username || ''),
      client_name: clientName,
      client_phone: clientPhone,
      date: dateStr,
      start_time: startTime,
      end_time: minutesToTimeStr(endMin),
      status: 'confirmed',
      reminded_24h: false,
      reminded_2h: false,
      created_at: nowIso(masterTz)
    };

    var appended = appendRowObject('bookings', record);
    var memRow = serializeBooking(record);
    memRow._row = appended.rowIndex;
    allBookings.push(memRow);

    markClientBookingShortCooldown(clientTgId);
    if (idempotencyKey) {
      storeIdempotentBookingId(clientTgId, idempotencyKey, record.id);
    }

    var nextUsed = planUsage.used_this_month + 1;
    var justHitLimit = !planUsage.is_pro && nextUsed >= planUsage.monthly_limit;

    return {
      booking: serializeBooking(record),
      master: master,
      all_bookings: allBookings,
      just_hit_limit: justHitLimit,
      monthly_used: nextUsed,
      monthly_limit: planUsage.monthly_limit,
      idempotent_replay: false
    };
  });
}

function cancelClientBooking(tgUser, bookingId) {
  var targetId = String(bookingId || '').trim();
  var clientTgId = String(tgUser.id);
  if (!targetId) {
    throw createAppError('VALIDATION_ERROR', 'Не указан ID записи');
  }

  return withScriptLock(function () {
    var rows = readSheetObjects('bookings');
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (String(r.id) !== targetId) {
        continue;
      }
      if (String(r.client_tg_id) !== clientTgId) {
        throw createAppError('FORBIDDEN', 'Вы можете отменить только свою запись');
      }
      var curStatus = String(r.status || '').toLowerCase();
      if (curStatus === 'cancelled') {
        throw createAppError('VALIDATION_ERROR', 'Запись уже отменена');
      }
      if (curStatus === 'completed') {
        throw createAppError('VALIDATION_ERROR', 'Нельзя отменить завершённую запись');
      }

      var updated = serializeBooking(r);
      var masterRow = findMasterByTgId(updated.master_id);
      var masterObj = masterRow ? serializeMaster(masterRow) : null;
      var masterTz = normalizeTimezone(masterObj && masterObj.timezone);

      var visitMs = parseProjectDateTimeMs(updated.date, updated.start_time, masterTz);
      if (!isNaN(visitMs)) {
        var diffMin = (visitMs - Date.now()) / 60000;
        if (diffMin < APP_CONFIG.MIN_CANCEL_LEAD_MIN) {
          throw createAppError(
            'CANCEL_TOO_LATE',
            'Отменить запись онлайн можно не позднее чем за ' + APP_CONFIG.MIN_CANCEL_LEAD_MIN + ' минут до визита. Свяжитесь с мастером напрямую.'
          );
        }
      }

      updated.status = 'cancelled';
      updated.reminded_24h = preserveReminderCell(r.reminded_24h);
      updated.reminded_2h = preserveReminderCell(r.reminded_2h);
      updateRowObject('bookings', r._row, updated);

      // Update preloaded row in memory so caller avoids a second sheet read
      rows[i].status = 'cancelled';

      return {
        booking: updated,
        master: masterObj,
        all_bookings: rows
      };
    }
    throw createAppError('NOT_FOUND', 'Запись не найдена');
  });
}

function updateMasterBookingStatus(masterId, bookingId, nextStatus) {
  var targetMaster = String(masterId);
  var targetId = String(bookingId || '').trim();
  var allowed = ['confirmed', 'completed', 'cancelled'];
  var status = String(nextStatus || '').trim().toLowerCase();

  if (!targetId || allowed.indexOf(status) === -1) {
    throw createAppError('VALIDATION_ERROR', 'Некорректные параметры статуса записи');
  }

  return withScriptLock(function () {
    var rows = readSheetObjects('bookings');
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (String(r.id) !== targetId) {
        continue;
      }
      if (String(r.master_id) !== targetMaster) {
        throw createAppError('FORBIDDEN', 'Нет доступа к этой записи');
      }

      var masterRow = findMasterByTgId(targetMaster);
      var masterObj = masterRow ? serializeMaster(masterRow) : null;
      var updated = serializeBooking(r);
      var prevStatus = String(updated.status || '').toLowerCase();

      if (prevStatus === status) {
        return {
          booking: updated,
          prev_status: prevStatus,
          master: masterObj,
          all_bookings: rows
        };
      }

      if (prevStatus === 'cancelled' && status === 'confirmed') {
        var sMin = timeStrToMinutes(updated.start_time);
        var eMin = timeStrToMinutes(updated.end_time);
        var bufferMin = masterObj ? (Number(masterObj.buffer_min) || 0) : 0;
        if (hasBookingConflict(rows, targetMaster, updated.date, sMin, eMin, bufferMin, targetId)) {
          throw createAppError('SLOT_TAKEN', 'Это время уже занято другой записью (с учётом перерыва)');
        }
      }

      updated.status = status;
      updated.reminded_24h = preserveReminderCell(r.reminded_24h);
      updated.reminded_2h = preserveReminderCell(r.reminded_2h);
      updateRowObject('bookings', r._row, updated);

      rows[i].status = status;

      return {
        booking: updated,
        prev_status: prevStatus,
        master: masterObj,
        all_bookings: rows
      };
    }
    throw createAppError('NOT_FOUND', 'Запись не найдена');
  });
}

function createManualMasterBooking(masterId, payload) {
  var targetMaster = String(masterId);
  var dateStr = normalizeDateCell(payload && payload.date);
  var startTime = normalizeTimeCell(payload && payload.start_time);
  var clientName = String((payload && payload.client_name) || '').trim().slice(0, 80);
  var rawPhone = String((payload && payload.client_phone) || '').trim().slice(0, 32);
  var clientPhone = normalizePhoneForStorage(rawPhone);
  var serviceId = String((payload && payload.service_id) || '').trim();
  var customTitle = String((payload && payload.service_title) || '').trim().slice(0, 100);
  var price = Number(payload && payload.price);
  var durationMin = parseInt(payload && payload.duration_min, 10);
  var noteText = String((payload && payload.note) || '').trim().slice(0, 500);

  if (!isValidDateStr(dateStr) || !isValidTimeStr(startTime)) {
    throw createAppError('VALIDATION_ERROR', 'Укажите корректную дату и время');
  }
  if (!clientName) {
    throw createAppError('VALIDATION_ERROR', 'Укажите имя клиента');
  }
  if (isNaN(durationMin) || durationMin < 10 || durationMin > 600) {
    throw createAppError('VALIDATION_ERROR', 'Длительность должна быть от 10 до 600 минут');
  }
  if (isNaN(price) || price < 0 || price > 1000000) {
    price = 0;
  }

  return withScriptLock(function () {
    var serviceTitle = customTitle;
    if (serviceId && !serviceTitle) {
      var services = getServicesByMasterId(targetMaster, false);
      for (var s = 0; s < services.length; s++) {
        if (services[s].id === serviceId) {
          serviceTitle = services[s].title;
          break;
        }
      }
    }
    if (!serviceTitle) {
      throw createAppError('VALIDATION_ERROR', 'Укажите название услуги');
    }

    var startMin = timeStrToMinutes(startTime);
    var endMin = startMin + durationMin;
    if (endMin > 23 * 60 + 59) {
      throw createAppError('VALIDATION_ERROR', 'Запись не может заканчиваться позже 23:59');
    }

    var masterRow = findMasterByTgId(targetMaster);
    var masterTz = normalizeTimezone(masterRow && masterRow.timezone);
    var allBookings = readSheetObjects('bookings');
    if (hasBookingConflict(allBookings, targetMaster, dateStr, startMin, endMin, 0, '')) {
      throw createAppError('SLOT_TAKEN', 'На это время уже есть другая активная запись');
    }

    var record = {
      id: generateId('bkg'),
      master_id: targetMaster,
      service_id: serviceId || 'manual',
      service_title: serviceTitle,
      price: Math.round(price),
      client_tg_id: '',
      client_username: '',
      client_name: clientName,
      client_phone: clientPhone,
      date: dateStr,
      start_time: startTime,
      end_time: minutesToTimeStr(endMin),
      status: 'confirmed',
      reminded_24h: true,
      reminded_2h: true,
      created_at: nowIso(masterTz)
    };

    var appended = appendRowObject('bookings', record);
    var memRow = serializeBooking(record);
    memRow._row = appended.rowIndex;
    allBookings.push(memRow);

    if (noteText) {
      var phoneDigits = clientPhone.replace(/\D/g, '');
      var noteKey = phoneDigits.length >= 6 ? ('phone_' + phoneDigits) : ('bkg_' + record.id);
      upsertClientNoteUnlocked(targetMaster, noteKey, noteText);
    }

    return {
      booking: serializeBooking(record),
      all_bookings: allBookings
    };
  });
}

/* ============================ REMINDERS DB ============================ */

/**
 * Finds confirmed Telegram bookings due for 24h or 2h reminder.
 * Skips any non-empty handled value in reminded_24h / reminded_2h (including failed_403 / failed_400).
 */
function findDueBookingReminders() {
  var nowMs = Date.now();
  var rawBookings = readSheetObjects('bookings');
  var mastersRows = readSheetObjects('masters');
  var mastersById = {};
  var todayByTz = {};

  for (var m = 0; m < mastersRows.length; m++) {
    var sm = serializeMaster(mastersRows[m]);
    mastersById[sm.tg_id] = sm;
  }

  var due = [];
  for (var i = 0; i < rawBookings.length; i++) {
    var raw = rawBookings[i];
    var b = serializeBooking(raw);
    if (String(b.status).toLowerCase() !== 'confirmed') {
      continue;
    }
    if (!isNumericIdStr(b.client_tg_id)) {
      continue;
    }

    var master = mastersById[b.master_id] || {
      tg_id: b.master_id,
      name: 'Мастер',
      address: '',
      note_for_clients: '',
      timezone: APP_CONFIG.TIMEZONE
    };
    var masterTz = normalizeTimezone(master.timezone);
    if (!todayByTz[masterTz]) {
      todayByTz[masterTz] = todayDateStr(masterTz);
    }
    if (!b.date || b.date < todayByTz[masterTz]) {
      continue;
    }

    var visitMs = parseProjectDateTimeMs(b.date, b.start_time, masterTz);
    if (isNaN(visitMs)) {
      continue;
    }
    var diffMin = Math.round((visitMs - nowMs) / 60000);
    if (diffMin <= 10) {
      continue;
    }

    var handled2h = isReminderHandled(raw.reminded_2h);
    var handled24h = isReminderHandled(raw.reminded_24h);

    // 2h reminder window: 15 min .. 150 min (2.5 hours) before visit
    if (!handled2h && diffMin >= 15 && diffMin <= 150) {
      due.push({ type: '2h', diff_min: diffMin, booking: b, master: master });
      continue;
    }

    // 24h reminder window: 20 hours .. 25 hours before visit
    if (!handled24h && diffMin >= 1200 && diffMin <= 1500) {
      due.push({ type: '24h', diff_min: diffMin, booking: b, master: master });
    }
  }

  return due;
}

/**
 * Batch-updates reminded_24h / reminded_2h cells in a single ScriptLock & single sheet read.
 * updates: [{ booking_id: string, type: '24h'|'2h', value: true|'failed_403'|'failed_400' }]
 */
function markBookingRemindersSentBatch(updates) {
  if (!Array.isArray(updates) || updates.length === 0) {
    return 0;
  }

  return withScriptLock(function () {
    var sheet = getSheet('bookings');
    var meta = getSheetHeaderMap('bookings', sheet);
    var rows = readSheetObjects('bookings');
    var rowById = {};

    for (var i = 0; i < rows.length; i++) {
      var bid = String(rows[i].id || '').trim();
      if (bid) {
        rowById[bid] = rows[i];
      }
    }

    var col24 = meta.map.reminded_24h + 1;
    var col2 = meta.map.reminded_2h + 1;
    var updatedCount = 0;

    for (var u = 0; u < updates.length; u++) {
      var item = updates[u];
      if (!item || !item.booking_id) {
        continue;
      }
      var rowObj = rowById[String(item.booking_id).trim()];
      if (!rowObj) {
        continue;
      }

      var valToWrite = typeof item.value === 'string'
        ? sanitizeForSheet(item.value)
        : (typeof item.value !== 'undefined' ? item.value : true);
      var isStringVal = typeof valToWrite === 'string';

      if (item.type === '2h') {
        var cell2 = sheet.getRange(rowObj._row, col2);
        if (isStringVal) {
          cell2.setNumberFormat('@');
        }
        cell2.setValue(valToWrite);

        if (!isReminderHandled(rowObj.reminded_24h)) {
          var cell24 = sheet.getRange(rowObj._row, col24);
          if (isStringVal) {
            cell24.setNumberFormat('@');
          }
          cell24.setValue(valToWrite);
          rowObj.reminded_24h = valToWrite;
        }
        rowObj.reminded_2h = valToWrite;
        updatedCount++;
      } else if (item.type === '24h') {
        var c24 = sheet.getRange(rowObj._row, col24);
        if (isStringVal) {
          c24.setNumberFormat('@');
        }
        c24.setValue(valToWrite);
        rowObj.reminded_24h = valToWrite;
        updatedCount++;
      }
    }

    return updatedCount;
  });
}
