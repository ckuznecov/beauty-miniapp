/**
 * BeautyBooking TMA - Database & Core Utilities (Google Sheets)
 * Sheet schema strictly follows GEMINI.md specification.
 */

var APP_CONFIG = {
  WEBAPP_URL: 'https://ckuznecov.github.io/beauty-miniapp/',
  TIMEZONE: 'Europe/Moscow',
  FREE_PLAN_MONTHLY_LIMIT: 15,
  INIT_DATA_MAX_AGE_SEC: 86400
};

var DB_SCHEMA = {
  masters: [
    'tg_id',
    'name',
    'specialty',
    'address',
    'note_for_clients',
    'buffer_min',
    'plan',
    'plan_until',
    'created_at'
  ],
  services: [
    'id',
    'master_id',
    'title',
    'price',
    'duration_min',
    'is_active'
  ],
  schedules: [
    'id',
    'master_id',
    'day_of_week',
    'specific_date',
    'start_time',
    'end_time',
    'is_day_off'
  ],
  bookings: [
    'id',
    'master_id',
    'service_id',
    'service_title',
    'price',
    'client_tg_id',
    'client_username',
    'client_name',
    'client_phone',
    'date',
    'start_time',
    'end_time',
    'status',
    'reminded_24h',
    'reminded_2h',
    'created_at'
  ],
  client_notes: [
    'master_id',
    'client_tg_id',
    'note',
    'updated_at'
  ],
  logs: [
    'timestamp',
    'level',
    'source',
    'message',
    'payload'
  ]
};

var TEXT_FORMAT_COLUMNS = [
  'tg_id',
  'master_id',
  'client_tg_id',
  'client_phone',
  'date',
  'specific_date',
  'start_time',
  'end_time',
  'plan_until',
  'created_at',
  'updated_at',
  'timestamp'
];

function getConfigProp(key, fallback) {
  var value = PropertiesService.getScriptProperties().getProperty(key);
  if (value !== null && value !== '') {
    return value;
  }
  return typeof fallback !== 'undefined' ? fallback : '';
}

function getSpreadsheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) {
    return ss;
  }
  var ssId = getConfigProp('SPREADSHEET_ID', '');
  if (ssId) {
    return SpreadsheetApp.openById(ssId);
  }
  throw new Error('Spreadsheet not found. Bind script to Google Sheet or set SPREADSHEET_ID.');
}

function nowIso() {
  return Utilities.formatDate(new Date(), APP_CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
}

function todayDateStr() {
  return Utilities.formatDate(new Date(), APP_CONFIG.TIMEZONE, 'yyyy-MM-dd');
}

function nowTimeStr() {
  return Utilities.formatDate(new Date(), APP_CONFIG.TIMEZONE, 'HH:mm');
}

function generateId(prefix) {
  return prefix + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
}

function toBool(val, defaultVal) {
  if (val === true || val === 1) {
    return true;
  }
  if (val === false || val === 0) {
    return false;
  }
  if (typeof val === 'string') {
    var lower = val.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') {
      return true;
    }
    if (lower === 'false' || lower === '0' || lower === 'no') {
      return false;
    }
  }
  return typeof defaultVal === 'boolean' ? defaultVal : false;
}

function normalizeDateCell(val) {
  if (!val) {
    return '';
  }
  if (val instanceof Date) {
    return Utilities.formatDate(val, APP_CONFIG.TIMEZONE, 'yyyy-MM-dd');
  }
  return String(val).trim();
}

function normalizeTimeCell(val) {
  if (!val) {
    return '';
  }
  if (val instanceof Date) {
    return Utilities.formatDate(val, APP_CONFIG.TIMEZONE, 'HH:mm');
  }
  var str = String(val).trim();
  var m = /^(\d{1,2}):(\d{2})/.exec(str);
  if (m) {
    return ('0' + m[1]).slice(-2) + ':' + m[2];
  }
  return str;
}

function isValidTimeStr(str) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(str);
}

function isValidDateStr(str) {
  return /^\d{4}-\d{2}-\d{2}$/.test(str);
}

function timeStrToMinutes(str) {
  var parts = String(str || '').split(':');
  return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
}

/**
 * One-click database initializer. Creates all 6 sheets with headers and formatting.
 */
function initDatabase() {
  var ss = getSpreadsheet();
  var sheetNames = Object.keys(DB_SCHEMA);
  var created = [];
  var verified = [];

  for (var i = 0; i < sheetNames.length; i++) {
    var name = sheetNames[i];
    var headers = DB_SCHEMA[name];
    var sheet = ss.getSheetByName(name);

    if (!sheet) {
      sheet = ss.insertSheet(name);
      created.push(name);
    } else {
      verified.push(name);
    }
    setupSheetHeaders(sheet, headers);
  }

  removeEmptyDefaultSheet(ss);

  var summary = { created: created, verified: verified, timezone: APP_CONFIG.TIMEZONE };
  logEvent('INFO', 'db.initDatabase', 'Database initialized successfully', summary);
  Logger.log('initDatabase result: ' + JSON.stringify(summary));
  return summary;
}

function setupSheetHeaders(sheet, headers) {
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  var headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setFontWeight('bold');
  headerRange.setBackground('#e8eef5');
  sheet.setFrozenRows(1);

  for (var col = 0; col < headers.length; col++) {
    if (TEXT_FORMAT_COLUMNS.indexOf(headers[col]) !== -1) {
      sheet.getRange(2, col + 1, Math.max(sheet.getMaxRows() - 1, 1), 1).setNumberFormat('@');
    }
  }
}

function removeEmptyDefaultSheet(ss) {
  var candidates = ['Sheet1', 'Лист1'];
  for (var i = 0; i < candidates.length; i++) {
    var sheet = ss.getSheetByName(candidates[i]);
    if (sheet && sheet.getLastRow() === 0 && ss.getSheets().length > 1) {
      ss.deleteSheet(sheet);
    }
  }
}

function getSheet(sheetName) {
  var ss = getSpreadsheet();
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    if (!DB_SCHEMA[sheetName]) {
      throw new Error('Unknown sheet name: ' + sheetName);
    }
    sheet = ss.insertSheet(sheetName);
    setupSheetHeaders(sheet, DB_SCHEMA[sheetName]);
  }
  return sheet;
}

function readSheetObjects(sheetName) {
  var sheet = getSheet(sheetName);
  var lastRow = sheet.getLastRow();
  var headers = DB_SCHEMA[sheetName];
  if (lastRow < 2) {
    return [];
  }
  var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  var rows = [];

  for (var r = 0; r < values.length; r++) {
    var obj = { _row: r + 2 };
    for (var c = 0; c < headers.length; c++) {
      obj[headers[c]] = values[r][c];
    }
    rows.push(obj);
  }
  return rows;
}

function objectToRow(sheetName, dataObj) {
  var headers = DB_SCHEMA[sheetName];
  var row = [];
  for (var i = 0; i < headers.length; i++) {
    var key = headers[i];
    var val = typeof dataObj[key] !== 'undefined' && dataObj[key] !== null ? dataObj[key] : '';
    row.push(val);
  }
  return row;
}

function appendRowObject(sheetName, dataObj) {
  var sheet = getSheet(sheetName);
  var row = objectToRow(sheetName, dataObj);
  sheet.appendRow(row);
  return row;
}

function updateRowObject(sheetName, rowIndex, dataObj) {
  var sheet = getSheet(sheetName);
  var headers = DB_SCHEMA[sheetName];
  var row = objectToRow(sheetName, dataObj);
  sheet.getRange(rowIndex, 1, 1, headers.length).setValues([row]);
  return row;
}

/* ============================ MASTERS ============================ */

function serializeMaster(row) {
  return {
    tg_id: String(row.tg_id || ''),
    name: String(row.name || ''),
    specialty: String(row.specialty || ''),
    address: String(row.address || ''),
    note_for_clients: String(row.note_for_clients || ''),
    buffer_min: Number(row.buffer_min) || 0,
    plan: String(row.plan || 'free'),
    plan_until: String(row.plan_until || ''),
    created_at: String(row.created_at || '')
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

    var defaultName = [tgUser.first_name || '', tgUser.last_name || '']
      .join(' ')
      .trim() || 'Мастер';

    var record = {
      tg_id: tgId,
      name: defaultName,
      specialty: '',
      address: '',
      note_for_clients: '',
      buffer_min: 15,
      plan: 'free',
      plan_until: '',
      created_at: nowIso()
    };

    appendRowObject('masters', record);
    logEvent('INFO', 'db.getOrCreateMaster', 'Auto-registered new master', { tg_id: tgId });
    return { master: serializeMaster(record), created: true };
  });
}

function upsertMasterProfile(tgUser, profileData) {
  var tgId = String(tgUser.id);
  return withScriptLock(function () {
    var existing = findMasterByTgId(tgId);
    var bufferMin = parseInt(profileData.buffer_min, 10);
    if (isNaN(bufferMin) || bufferMin < 0 || bufferMin > 180) {
      bufferMin = 15;
    }

    var record = {
      tg_id: tgId,
      name: String(profileData.name || '').trim().slice(0, 80),
      specialty: String(profileData.specialty || '').trim().slice(0, 80),
      address: String(profileData.address || '').trim().slice(0, 160),
      note_for_clients: String(profileData.note_for_clients || '').trim().slice(0, 500),
      buffer_min: bufferMin,
      plan: existing ? String(existing.plan || 'free') : 'free',
      plan_until: existing ? String(existing.plan_until || '') : '',
      created_at: existing && existing.created_at ? String(existing.created_at) : nowIso()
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
    master_id: String(row.master_id || ''),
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
      throw new Error('Укажите название услуги');
    }
    var price = Number(serviceData.price);
    if (isNaN(price) || price < 0 || price > 1000000) {
      throw new Error('Укажите корректную цену');
    }
    var durationMin = parseInt(serviceData.duration_min, 10);
    if (isNaN(durationMin) || durationMin < 10 || durationMin > 600) {
      throw new Error('Длительность должна быть от 10 до 600 минут');
    }

    var isActive = toBool(serviceData.is_active, true);
    var serviceId = String(serviceData.id || '').trim();

    if (serviceId) {
      var rows = readSheetObjects('services');
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i].id) === serviceId) {
          if (String(rows[i].master_id) !== targetMaster) {
            throw new Error('Нет доступа к этой услуге');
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
      throw new Error('Услуга не найдена');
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
          throw new Error('Нет доступа к этой услуге');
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
    throw new Error('Услуга не найдена');
  });
}

/* ============================ SCHEDULES ============================ */

function serializeSchedule(row) {
  var dayVal = row.day_of_week !== '' && row.day_of_week !== null ? Number(row.day_of_week) : '';
  return {
    id: String(row.id || ''),
    master_id: String(row.master_id || ''),
    day_of_week: isNaN(dayVal) ? '' : dayVal,
    specific_date: normalizeDateCell(row.specific_date),
    start_time: normalizeTimeCell(row.start_time),
    end_time: normalizeTimeCell(row.end_time),
    is_day_off: toBool(row.is_day_off, false)
  };
}

function getSchedulesByMasterId(masterId) {
  var target = String(masterId);
  var rows = readSheetObjects('schedules');
  var result = [];

  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].master_id) === target) {
      result.push(serializeSchedule(rows[i]));
    }
  }
  return result;
}

/**
 * Atomically upserts all 7 weekly schedule days (day_of_week: 1..7) for a master.
 */
function saveMasterWeeklySchedule(masterId, daysList) {
  var targetMaster = String(masterId);
  if (!Array.isArray(daysList) || daysList.length === 0) {
    throw new Error('Не переданы данные недельного графика');
  }

  return withScriptLock(function () {
    var existingRows = readSheetObjects('schedules');
    var weeklyByDay = {};

    for (var i = 0; i < existingRows.length; i++) {
      var r = existingRows[i];
      if (String(r.master_id) === targetMaster && !normalizeDateCell(r.specific_date)) {
        var dow = Number(r.day_of_week);
        if (dow >= 1 && dow <= 7) {
          weeklyByDay[dow] = r;
        }
      }
    }

    for (var d = 0; d < daysList.length; d++) {
      var item = daysList[d];
      var dayNum = parseInt(item.day_of_week, 10);
      if (isNaN(dayNum) || dayNum < 1 || dayNum > 7) {
        continue;
      }

      var isDayOff = toBool(item.is_day_off, false);
      var startTime = normalizeTimeCell(item.start_time || '10:00');
      var endTime = normalizeTimeCell(item.end_time || '19:00');

      if (!isDayOff) {
        if (!isValidTimeStr(startTime) || !isValidTimeStr(endTime)) {
          throw new Error('Некорректный формат времени (ЧЧ:ММ)');
        }
        if (timeStrToMinutes(startTime) >= timeStrToMinutes(endTime)) {
          throw new Error('Время окончания должно быть позже времени начала');
        }
      }

      var existing = weeklyByDay[dayNum];
      var record = {
        id: existing ? String(existing.id) : generateId('sch'),
        master_id: targetMaster,
        day_of_week: dayNum,
        specific_date: '',
        start_time: isDayOff ? '' : startTime,
        end_time: isDayOff ? '' : endTime,
        is_day_off: isDayOff
      };

      if (existing) {
        updateRowObject('schedules', existing._row, record);
      } else {
        appendRowObject('schedules', record);
      }
    }

    return getSchedulesByMasterId(targetMaster);
  });
}

/**
 * Upserts a specific-date schedule override (day off or custom hours).
 */
function saveMasterDateException(masterId, excData) {
  var targetMaster = String(masterId);
  var specificDate = normalizeDateCell(excData && excData.specific_date);
  if (!isValidDateStr(specificDate)) {
    throw new Error('Укажите корректную дату (ГГГГ-ММ-ДД)');
  }

  var isDayOff = toBool(excData.is_day_off, true);
  var startTime = normalizeTimeCell(excData.start_time || '10:00');
  var endTime = normalizeTimeCell(excData.end_time || '19:00');

  if (!isDayOff) {
    if (!isValidTimeStr(startTime) || !isValidTimeStr(endTime)) {
      throw new Error('Некорректный формат времени');
    }
    if (timeStrToMinutes(startTime) >= timeStrToMinutes(endTime)) {
      throw new Error('Время окончания должно быть позже времени начала');
    }
  }

  return withScriptLock(function () {
    var rows = readSheetObjects('schedules');
    var existing = null;
    for (var i = 0; i < rows.length; i++) {
      if (
        String(rows[i].master_id) === targetMaster &&
        normalizeDateCell(rows[i].specific_date) === specificDate
      ) {
        existing = rows[i];
        break;
      }
    }

    var record = {
      id: existing ? String(existing.id) : generateId('exc'),
      master_id: targetMaster,
      day_of_week: '',
      specific_date: specificDate,
      start_time: isDayOff ? '' : startTime,
      end_time: isDayOff ? '' : endTime,
      is_day_off: isDayOff
    };

    if (existing) {
      updateRowObject('schedules', existing._row, record);
    } else {
      appendRowObject('schedules', record);
    }

    return getSchedulesByMasterId(targetMaster);
  });
}

/**
 * Deletes a specific-date exception belonging to a master.
 */
function deleteMasterDateException(masterId, excId) {
  var targetMaster = String(masterId);
  var targetId = String(excId || '').trim();
  if (!targetId) {
    throw new Error('Не указан ID исключения');
  }

  return withScriptLock(function () {
    var rows = readSheetObjects('schedules');
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].id) === targetId) {
        if (String(rows[i].master_id) !== targetMaster) {
          throw new Error('Нет доступа к этой записи графика');
        }
        getSheet('schedules').deleteRow(rows[i]._row);
        return getSchedulesByMasterId(targetMaster);
      }
    }
    throw new Error('Исключение не найдено');
  });
}

/* ============================ BOOKINGS (READ) ============================ */

function serializeBookingSlot(row) {
  return {
    id: String(row.id || ''),
    date: normalizeDateCell(row.date),
    start_time: normalizeTimeCell(row.start_time),
    end_time: normalizeTimeCell(row.end_time),
    status: String(row.status || 'confirmed')
  };
}

/**
 * Returns active bookings from a given date onward for slot availability calculations.
 */
function getActiveBookingSlots(masterId, fromDateStr) {
  var target = String(masterId);
  var minDate = fromDateStr || todayDateStr();
  var rows = readSheetObjects('bookings');
  var result = [];

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r.master_id) !== target) {
      continue;
    }
    var status = String(r.status || '').toLowerCase();
    if (status === 'cancelled') {
      continue;
    }
    var dateVal = normalizeDateCell(r.date);
    if (dateVal && dateVal >= minDate) {
      result.push(serializeBookingSlot(r));
    }
  }
  return result;
}

/* ============================ LOCK & LOGS ============================ */

function withScriptLock(callback, timeoutMs) {
  var lock = LockService.getScriptLock();
  var waitMs = timeoutMs || 15000;
  var acquired = lock.tryLock(waitMs);
  if (!acquired) {
    throw new Error('Сервер занят, повторите попытку через пару секунд.');
  }
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}

function logEvent(level, source, message, payload) {
  try {
    var serialized = '';
    if (typeof payload !== 'undefined' && payload !== null) {
      serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
      if (serialized.length > 2000) {
        serialized = serialized.slice(0, 2000) + '...(truncated)';
      }
    }
    var sheet = getSheet('logs');
    sheet.appendRow([nowIso(), level || 'INFO', source || 'app', String(message || ''), serialized]);
  } catch (err) {
    Logger.log('logEvent failed: ' + err.message);
  }
}
