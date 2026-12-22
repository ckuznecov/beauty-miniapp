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

/**
 * Reads a script property with optional fallback.
 */
function getConfigProp(key, fallback) {
  var value = PropertiesService.getScriptProperties().getProperty(key);
  if (value !== null && value !== '') {
    return value;
  }
  return typeof fallback !== 'undefined' ? fallback : '';
}

/**
 * Returns active spreadsheet or opens by SPREADSHEET_ID script property.
 */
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

/**
 * Returns current formatted timestamp in project timezone.
 */
function nowIso() {
  return Utilities.formatDate(new Date(), APP_CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
}

/**
 * Generates short prefixed unique ID.
 */
function generateId(prefix) {
  return prefix + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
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

/**
 * Sets header row, styling, frozen row and plain-text column formatting.
 */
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

/**
 * Removes default empty Sheet1 / Лист1 if unused.
 */
function removeEmptyDefaultSheet(ss) {
  var candidates = ['Sheet1', 'Лист1'];
  for (var i = 0; i < candidates.length; i++) {
    var sheet = ss.getSheetByName(candidates[i]);
    if (sheet && sheet.getLastRow() === 0 && ss.getSheets().length > 1) {
      ss.deleteSheet(sheet);
    }
  }
}

/**
 * Returns sheet by schema name, creating it if missing.
 */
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

/**
 * Reads all rows from a sheet as an array of objects.
 */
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

/**
 * Appends a single object to a sheet following DB_SCHEMA column order.
 */
function appendRowObject(sheetName, dataObj) {
  var sheet = getSheet(sheetName);
  var headers = DB_SCHEMA[sheetName];
  var row = [];

  for (var i = 0; i < headers.length; i++) {
    var key = headers[i];
    var val = typeof dataObj[key] !== 'undefined' && dataObj[key] !== null ? dataObj[key] : '';
    row.push(val);
  }

  sheet.appendRow(row);
  return row;
}

/**
 * Finds master record by Telegram ID.
 */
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

/**
 * Executes callback inside ScriptLock to prevent race conditions and double bookings.
 */
function withScriptLock(callback, timeoutMs) {
  var lock = LockService.getScriptLock();
  var waitMs = timeoutMs || 15000;
  var acquired = lock.tryLock(waitMs);
  if (!acquired) {
    throw new Error('Server is busy, please try again in a few seconds.');
  }
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}

/**
 * Writes structured log entry to the logs sheet without throwing.
 */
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
