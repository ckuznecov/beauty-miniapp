/**
 * Окошко TMA — Masters, Plans, Services & Client Notes DB Layer (v1.2.1)
 * Split from monolithic db.gs for fast GAS editor loading.
 */

/* ============================ MASTERS & PLANS ============================ */

function serializeMaster(row) {
  return {
    tg_id: String(row.tg_id || '').trim(),
    name: String(row.name || ''),
    specialty: String(row.specialty || ''),
    address: String(row.address || ''),
    note_for_clients: String(row.note_for_clients || ''),
    buffer_min: Number(row.buffer_min) || 0,
    plan: String(row.plan || 'free'),
    plan_until: normalizeDateCell(row.plan_until),
    created_at: normalizeTimestampCell(row.created_at),
    timezone: normalizeTimezone(row.timezone)
  };
}

function isMasterProActive(master) {
  if (!master) {
    return false;
  }
  var plan = String(master.plan || 'free').trim().toLowerCase();
  if (plan !== 'pro') {
    return false;
  }
  var until = normalizeDateCell(master.plan_until);
  if (until && isValidDateStr(until)) {
    return until >= todayDateStr(master.timezone);
  }
  return true;
}

function countMonthlyOnlineBookings(masterId, monthStr, preloadedRows) {
  var targetMaster = String(masterId);
  var targetMonth = monthStr || currentMonthStr();
  var rows = Array.isArray(preloadedRows) ? preloadedRows : readSheetObjects('bookings');
  var count = 0;

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r.master_id) !== targetMaster) {
      continue;
    }
    if (String(r.status || '').toLowerCase() === 'cancelled') {
      continue;
    }
    if (!isNumericIdStr(r.client_tg_id)) {
      continue;
    }
    var recMonth = extractYearMonth(r.created_at) || extractYearMonth(r.date);
    if (recMonth === targetMonth) {
      count++;
    }
  }
  return count;
}

function getMasterPlanUsage(master, preloadedRows) {
  var masterTz = normalizeTimezone(master && master.timezone);
  var isPro = isMasterProActive(master);
  var monthStr = currentMonthStr(masterTz);
  var limit = APP_CONFIG.FREE_PLAN_MONTHLY_LIMIT;
  var used = countMonthlyOnlineBookings(master.tg_id, monthStr, preloadedRows);

  return {
    plan: isPro ? 'pro' : 'free',
    is_pro: isPro,
    plan_until: normalizeDateCell(master.plan_until),
    month: monthStr,
    used_this_month: used,
    monthly_limit: limit,
    remaining: isPro ? null : Math.max(0, limit - used),
    limit_reached: !isPro && used >= limit
  };
}

function findMasterByTgId(tgId) {
  var target = String(tgId);
  var masters = readSheetObjects('masters');
  for (var i = 0; i < masters.length; i++) {
    if (String(masters[i].tg_id) === target) {
      return masters[i];
    }
  }
  return null;
}

function getOrCreateMaster(tgUser) {
  var tgId = String(tgUser.id);
  var existing = findMasterByTgId(tgId);
  if (existing) {
    return { master: serializeMaster(existing), created: false };
  }

  return withScriptLock(function () {
    var recheck = findMasterByTgId(tgId);
    if (recheck) {
      return { master: serializeMaster(recheck), created: false };
    }

    var defaultName = [tgUser.first_name || '', tgUser.last_name || ''].join(' ').trim() || 'Мастер';
    var record = {
      tg_id: tgId,
      name: defaultName,
      specialty: '',
      address: '',
      note_for_clients: '',
      buffer_min: 15,
      plan: 'free',
      plan_until: '',
      created_at: nowIso(APP_CONFIG.TIMEZONE),
      timezone: APP_CONFIG.TIMEZONE
    };

    appendRowObject('masters', record);
    logEvent('INFO', 'db.getOrCreateMaster', 'Auto-registered new master', { tg_id: tgId });
    return { master: serializeMaster(record), created: true };
  });
}

function upsertMasterProfile(tgUser, profileData) {
  var tgId = String(tgUser.id);
  var requestedTz = profileData && typeof profileData.timezone !== 'undefined'
    ? String(profileData.timezone || '').trim()
    : '';
  if (requestedTz && !isAllowedTimezone(requestedTz)) {
    throw createAppError('VALIDATION_ERROR', 'Выбран неподдерживаемый часовой пояс');
  }

  return withScriptLock(function () {
    var existing = findMasterByTgId(tgId);
    var bufferMin = parseInt(profileData.buffer_min, 10);
    if (isNaN(bufferMin) || bufferMin < 0 || bufferMin > 180) {
      bufferMin = 15;
    }
    var resolvedTz = requestedTz
      ? requestedTz
      : normalizeTimezone(existing && existing.timezone);

    var record = {
      tg_id: tgId,
      name: String(profileData.name || '').trim().slice(0, 80),
      specialty: String(profileData.specialty || '').trim().slice(0, 80),
      address: String(profileData.address || '').trim().slice(0, 160),
      note_for_clients: String(profileData.note_for_clients || '').trim().slice(0, 500),
      buffer_min: bufferMin,
      plan: existing ? String(existing.plan || 'free') : 'free',
      plan_until: existing ? normalizeDateCell(existing.plan_until) : '',
      created_at: existing && existing.created_at ? normalizeTimestampCell(existing.created_at) : nowIso(resolvedTz),
      timezone: resolvedTz
    };

    if (existing) {
      updateRowObject('masters', existing._row, record);
    } else {
      appendRowObject('masters', record);
    }
    return serializeMaster(record);
  });
}

/* ============================ SERVICES ============================ */

function serializeService(row) {
  return {
    id: String(row.id || ''),
    master_id: String(row.master_id || '').trim(),
    title: String(row.title || ''),
    price: Number(row.price) || 0,
    duration_min: Number(row.duration_min) || 60,
    is_active: toBool(row.is_active, true)
  };
}

function getServicesByMasterId(masterId, onlyActive) {
  var target = String(masterId);
  var rows = readSheetObjects('services');
  var result = [];

  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].master_id) === target) {
      var item = serializeService(rows[i]);
      if (!onlyActive || item.is_active) {
        result.push(item);
      }
    }
  }
  return result;
}

function saveMasterService(masterId, serviceData) {
  var targetMaster = String(masterId);
  return withScriptLock(function () {
    var title = String(serviceData.title || '').trim().slice(0, 100);
    if (!title) {
      throw createAppError('VALIDATION_ERROR', 'Укажите название услуги');
    }
    var price = Number(serviceData.price);
    if (isNaN(price) || price < 0 || price > 1000000) {
      throw createAppError('VALIDATION_ERROR', 'Укажите корректную цену');
    }
    var durationMin = parseInt(serviceData.duration_min, 10);
    if (isNaN(durationMin) || durationMin < 10 || durationMin > 600) {
      throw createAppError('VALIDATION_ERROR', 'Длительность должна быть от 10 до 600 минут');
    }

    var isActive = toBool(serviceData.is_active, true);
    var serviceId = String(serviceData.id || '').trim();

    if (serviceId) {
      var rows = readSheetObjects('services');
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i].id) === serviceId) {
          if (String(rows[i].master_id) !== targetMaster) {
            throw createAppError('FORBIDDEN', 'Нет доступа к этой услуге');
          }
          var updated = {
            id: serviceId,
            master_id: targetMaster,
            title: title,
            price: Math.round(price),
            duration_min: durationMin,
            is_active: isActive
          };
          updateRowObject('services', rows[i]._row, updated);
          return serializeService(updated);
        }
      }
      throw createAppError('NOT_FOUND', 'Услуга не найдена');
    }

    var created = {
      id: generateId('srv'),
      master_id: targetMaster,
      title: title,
      price: Math.round(price),
      duration_min: durationMin,
      is_active: isActive
    };
    appendRowObject('services', created);
    return serializeService(created);
  });
}

function toggleMasterService(masterId, serviceId, isActive) {
  var targetMaster = String(masterId);
  var targetId = String(serviceId || '').trim();

  return withScriptLock(function () {
    var rows = readSheetObjects('services');
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].id) === targetId) {
        if (String(rows[i].master_id) !== targetMaster) {
          throw createAppError('FORBIDDEN', 'Нет доступа к этой услуге');
        }
        var updated = {
          id: targetId,
          master_id: targetMaster,
          title: String(rows[i].title || ''),
          price: Number(rows[i].price) || 0,
          duration_min: Number(rows[i].duration_min) || 60,
          is_active: toBool(isActive, true)
        };
        updateRowObject('services', rows[i]._row, updated);
        return serializeService(updated);
      }
    }
    throw createAppError('NOT_FOUND', 'Услуга не найдена');
  });
}

/* ============================ CLIENT NOTES ============================ */

function getClientNotesMap(masterId) {
  var targetMaster = String(masterId);
  var rows = readSheetObjects('client_notes');
  var map = {};

  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].master_id) === targetMaster) {
      var key = String(rows[i].client_tg_id || '').trim();
      var text = String(rows[i].note || '').trim();
      if (key && text) {
        map[key] = {
          note: text,
          updated_at: normalizeTimestampCell(rows[i].updated_at)
        };
      }
    }
  }
  return map;
}

function upsertClientNoteUnlocked(masterId, clientKey, noteText) {
  var targetMaster = String(masterId);
  var key = String(clientKey || '').trim().slice(0, 64);
  var cleanNote = String(noteText || '').trim().slice(0, 500);
  if (!key) {
    throw createAppError('VALIDATION_ERROR', 'Не указан идентификатор клиента');
  }

  var rows = readSheetObjects('client_notes');
  var existing = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].master_id) === targetMaster && String(rows[i].client_tg_id) === key) {
      existing = rows[i];
      break;
    }
  }

  if (!cleanNote) {
    if (existing) {
      getSheet('client_notes').deleteRow(existing._row);
    }
    return;
  }

  var record = {
    master_id: targetMaster,
    client_tg_id: key,
    note: cleanNote,
    updated_at: nowIso()
  };

  if (existing) {
    updateRowObject('client_notes', existing._row, record);
  } else {
    appendRowObject('client_notes', record);
  }
}

function saveMasterClientNote(masterId, clientKey, noteText) {
  return withScriptLock(function () {
    upsertClientNoteUnlocked(masterId, clientKey, noteText);
    return getClientNotesMap(masterId);
  });
}
