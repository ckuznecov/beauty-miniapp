/**
 * BeautyBooking TMA (Окошко) - Database & Core Utilities (Google Sheets)
 * Release v1.2.0:
 *  - Multi-timezone support across all 11 Russian IANA timezones (masters.timezone)
 *  - Safe schema migration in initDatabase()/setupSheetHeaders() without data loss
 *  - Master timezone propagated into slots, Free limit month, conflicts & 24h/2h reminders
 * Previous v1.1.3:
 *  - Single bookings sheet read per request via preloadedRows + 30-day master history window
 *  - Batch matrix updates in saveMasterWeeklySchedule() + schedule conflict warnings
 *  - Anti-spam & strict booking validation: 30-day horizon, max 3 active client bookings,
 *    CacheService rate-limit (1/5s & 5/min), idempotency_key (10m), 30-min slot grid,
 *    expected_price/expected_duration_min checks, 60-min client cancel cutoff,
 *    strict calendar isValidDateStr(), buffer_min on restore
 *  - Machine-readable error_code via createAppError()
 */

var APP_CONFIG = {
  WEBAPP_URL: 'https://ckuznecov.github.io/beauty-miniapp/',
  TIMEZONE: 'Europe/Moscow',
  FREE_PLAN_MONTHLY_LIMIT: 15,
  INIT_DATA_MAX_AGE_SEC: 86400,
  MIN_LEAD_MIN: 30,
  MIN_CANCEL_LEAD_MIN: 60,
  MAX_BOOKING_DAYS_AHEAD: 30,
  MAX_ACTIVE_CLIENT_BOOKINGS: 3,
  MASTER_HISTORY_DAYS: 30,
  SLOT_STEP_MIN: 30,
  RATE_LIMIT_SHORT_SEC: 5,
  RATE_LIMIT_WINDOW_SEC: 60,
  RATE_LIMIT_MAX_PER_MIN: 5,
  IDEMPOTENCY_TTL_SEC: 600
};

var ALLOWED_TIMEZONES = [
  'Europe/Kaliningrad',
  'Europe/Moscow',
  'Europe/Samara',
  'Asia/Yekaterinburg',
  'Asia/Omsk',
  'Asia/Krasnoyarsk',
  'Asia/Irkutsk',
  'Asia/Yakutsk',
  'Asia/Vladivostok',
  'Asia/Magadan',
  'Asia/Kamchatka'
];

var TIMEZONE_UTC_LABELS = {
  'Europe/Kaliningrad': 'UTC+2',
  'Europe/Moscow': 'UTC+3',
  'Europe/Samara': 'UTC+4',
  'Asia/Yekaterinburg': 'UTC+5',
  'Asia/Omsk': 'UTC+6',
  'Asia/Krasnoyarsk': 'UTC+7',
  'Asia/Irkutsk': 'UTC+8',
  'Asia/Yakutsk': 'UTC+9',
  'Asia/Vladivostok': 'UTC+10',
  'Asia/Magadan': 'UTC+11',
  'Asia/Kamchatka': 'UTC+12'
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
    'created_at',
    'timezone'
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
  'timestamp',
  'timezone'
];

var _HEADER_MAP_CACHE = {};
var _SPREADSHEET_TZ_CACHE = '';

/**
 * Creates a typed business error safe to expose to the Mini App client.
 */
function createAppError(code, message) {
  var err = new Error(String(message || 'Ошибка выполнения запроса'));
  err.isAppError = true;
  err.error_code = String(code || 'VALIDATION_ERROR');
  return err;
}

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

function getSpreadsheetTimeZone() {
  if (_SPREADSHEET_TZ_CACHE) {
    return _SPREADSHEET_TZ_CACHE;
  }
  try {
    var tz = getSpreadsheet().getSpreadsheetTimeZone();
    _SPREADSHEET_TZ_CACHE = tz || APP_CONFIG.TIMEZONE;
  } catch (err) {
    _SPREADSHEET_TZ_CACHE = APP_CONFIG.TIMEZONE;
  }
  return _SPREADSHEET_TZ_CACHE;
}

function clearHeaderMapCache(sheetName) {
  if (sheetName) {
    delete _HEADER_MAP_CACHE[sheetName];
  } else {
    _HEADER_MAP_CACHE = {};
  }
}

function isAllowedTimezone(tz) {
  return ALLOWED_TIMEZONES.indexOf(String(tz || '').trim()) !== -1;
}

function normalizeTimezone(tz) {
  var clean = String(tz || '').trim();
  return isAllowedTimezone(clean) ? clean : APP_CONFIG.TIMEZONE;
}

function getTimezoneUtcLabel(tz) {
  return TIMEZONE_UTC_LABELS[normalizeTimezone(tz)] || 'UTC+3';
}

function nowIso(tz) {
  return Utilities.formatDate(new Date(), normalizeTimezone(tz), 'yyyy-MM-dd HH:mm:ss');
}

function todayDateStr(tz) {
  return Utilities.formatDate(new Date(), normalizeTimezone(tz), 'yyyy-MM-dd');
}

function currentMonthStr(tz) {
  return Utilities.formatDate(new Date(), normalizeTimezone(tz), 'yyyy-MM');
}

function nowTimeStr(tz) {
  return Utilities.formatDate(new Date(), normalizeTimezone(tz), 'HH:mm');
}

function addDaysToDateStr(dateStr, daysOffset) {
  var parts = String(dateStr).split('-');
  var dt = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]) + daysOffset, 12, 0, 0));
  var y = dt.getUTCFullYear();
  var m = ('0' + (dt.getUTCMonth() + 1)).slice(-2);
  var d = ('0' + dt.getUTCDate()).slice(-2);
  return y + '-' + m + '-' + d;
}

function generateId(prefix) {
  return prefix + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
}

function isNumericIdStr(val) {
  return /^\d+$/.test(String(val || '').trim());
}

/**
 * Prevents Google Sheets & CSV formula injection by prefixing strings starting
 * with =, +, -, @, \t or \r with a leading single quote.
 */
function sanitizeForSheet(val) {
  if (typeof val !== 'string' || val === '') {
    return val;
  }
  if (/^[=+\-@\t\r]/.test(val)) {
    return "'" + val;
  }
  return val;
}

/**
 * Removes a single safety apostrophe if Google Sheets stored it literally in a plain-text cell.
 */
function unsanitizeFromSheet(val) {
  if (val === null || typeof val === 'undefined') {
    return '';
  }
  var str = String(val);
  if (/^'[=+\-@\t\r]/.test(str)) {
    return str.slice(1);
  }
  return str;
}

/**
 * Normalizes client phone into a clean single-token string without spaces or brackets,
 * e.g. "+79991234567".
 */
function normalizePhoneForStorage(raw) {
  var str = unsanitizeFromSheet(raw).trim();
  if (!str) {
    return '';
  }
  var digits = str.replace(/\D/g, '');
  if (!digits) {
    return '';
  }
  if (digits.length === 11 && (digits.charAt(0) === '7' || digits.charAt(0) === '8')) {
    return '+7' + digits.slice(1);
  }
  if (digits.length === 10) {
    return '+7' + digits;
  }
  if (str.charAt(0) === '+' || digits.length >= 11) {
    return '+' + digits;
  }
  return digits;
}

function toBool(val, defaultVal) {
  if (val === true || val === 1) {
    return true;
  }
  if (val === false || val === 0) {
    return false;
  }
  if (typeof val === 'string') {
    var lower = unsanitizeFromSheet(val).trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') {
      return true;
    }
    if (lower === 'false' || lower === '0' || lower === 'no') {
      return false;
    }
  }
  return typeof defaultVal === 'boolean' ? defaultVal : false;
}

/**
 * Returns true for any handled reminder cell value (true, 'TRUE', 'failed_403', 'failed_400', etc.).
 * Only empty cells and explicit false/0 are considered unhandled.
 */
function isReminderHandled(rawVal) {
  if (rawVal === null || typeof rawVal === 'undefined' || rawVal === '') {
    return false;
  }
  if (rawVal === true || rawVal === 1) {
    return true;
  }
  if (rawVal === false || rawVal === 0) {
    return false;
  }
  var str = unsanitizeFromSheet(rawVal).trim().toLowerCase();
  if (!str || str === 'false' || str === '0' || str === 'no') {
    return false;
  }
  return true;
}

/**
 * Preserves raw failed_* markers on status updates while normalizing standard booleans.
 */
function preserveReminderCell(rawVal) {
  if (rawVal === true || rawVal === false) {
    return rawVal;
  }
  var str = unsanitizeFromSheet(rawVal).trim();
  if (!str) {
    return false;
  }
  var lower = str.toLowerCase();
  if (lower === 'true' || lower === '1') {
    return true;
  }
  if (lower === 'false' || lower === '0') {
    return false;
  }
  return str;
}

function normalizeDateCell(val) {
  if (val === null || typeof val === 'undefined' || val === '') {
    return '';
  }
  if (val instanceof Date) {
    return Utilities.formatDate(val, getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  }
  var str = unsanitizeFromSheet(val).trim();
  if (!str) {
    return '';
  }
  var isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
  if (isoMatch) {
    return isoMatch[1] + '-' + isoMatch[2] + '-' + isoMatch[3];
  }
  var ruMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(str);
  if (ruMatch) {
    return ruMatch[3] + '-' + ('0' + ruMatch[2]).slice(-2) + '-' + ('0' + ruMatch[1]).slice(-2);
  }
  var parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  }
  return str;
}

function normalizeTimestampCell(val) {
  if (val === null || typeof val === 'undefined' || val === '') {
    return '';
  }
  if (val instanceof Date) {
    return Utilities.formatDate(val, getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm:ss');
  }
  var str = unsanitizeFromSheet(val).trim();
  if (!str) {
    return '';
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str;
  }
  var ruMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(str);
  if (ruMatch) {
    var datePart = ruMatch[3] + '-' + ('0' + ruMatch[2]).slice(-2) + '-' + ('0' + ruMatch[1]).slice(-2);
    if (ruMatch[4] && ruMatch[5]) {
      return datePart + ' ' + ('0' + ruMatch[4]).slice(-2) + ':' + ruMatch[5] + ':' + (ruMatch[6] || '00');
    }
    return datePart;
  }
  var parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm:ss');
  }
  return str;
}

/**
 * Extracts YYYY-MM from Date object, ISO/RU display string, or JS Date.toString().
 */
function extractYearMonth(val) {
  if (val === null || typeof val === 'undefined' || val === '') {
    return '';
  }
  if (val instanceof Date) {
    return Utilities.formatDate(val, getSpreadsheetTimeZone(), 'yyyy-MM');
  }
  var str = unsanitizeFromSheet(val).trim();
  if (!str) {
    return '';
  }
  var isoMatch = /^(\d{4})-(\d{2})/.exec(str);
  if (isoMatch) {
    return isoMatch[1] + '-' + isoMatch[2];
  }
  var ruMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(str);
  if (ruMatch) {
    return ruMatch[3] + '-' + ('0' + ruMatch[2]).slice(-2);
  }
  var parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, getSpreadsheetTimeZone(), 'yyyy-MM');
  }
  return '';
}

function normalizeTimeCell(val) {
  if (val === null || typeof val === 'undefined' || val === '') {
    return '';
  }
  if (val instanceof Date) {
    return Utilities.formatDate(val, getSpreadsheetTimeZone(), 'HH:mm');
  }
  var str = unsanitizeFromSheet(val).trim();
  if (!str) {
    return '';
  }
  var m = /(\d{1,2}):(\d{2})/.exec(str);
  if (m) {
    return ('0' + m[1]).slice(-2) + ':' + m[2];
  }
  return str;
}

function isValidTimeStr(str) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(str);
}

/**
 * Strict calendar validation via Date.UTC round-trip (rejects 2026-02-29, 2026-02-30, etc.).
 */
function isValidDateStr(str) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || ''));
  if (!m) {
    return false;
  }
  var year = parseInt(m[1], 10);
  var month = parseInt(m[2], 10);
  var day = parseInt(m[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  var dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function timeStrToMinutes(str) {
  var parts = String(str || '').split(':');
  return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
}

function minutesToTimeStr(totalMin) {
  var h = Math.floor(totalMin / 60);
  var m = totalMin % 60;
  return ('0' + h).slice(-2) + ':' + ('0' + m).slice(-2);
}

function parseProjectDateTimeMs(dateStr, timeStr, tz) {
  if (!isValidDateStr(dateStr) || !isValidTimeStr(timeStr)) {
    return NaN;
  }
  try {
    var dt = Utilities.parseDate(dateStr + ' ' + timeStr, normalizeTimezone(tz), 'yyyy-MM-dd HH:mm');
    return dt.getTime();
  } catch (err) {
    return NaN;
  }
}

function getIsoDayOfWeekServer(dateStr) {
  var parts = String(dateStr).split('-');
  var dt = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0));
  var day = dt.getUTCDay();
  return day === 0 ? 7 : day;
}

/* ============================ SHEET ENGINE ============================ */

function initDatabase() {
  var ss = getSpreadsheet();
  ss.setSpreadsheetTimeZone(APP_CONFIG.TIMEZONE);
  _SPREADSHEET_TZ_CACHE = APP_CONFIG.TIMEZONE;
  clearHeaderMapCache();

  var sheetNames = Object.keys(DB_SCHEMA);
  var created = [];
  var verified = [];
  var migratedColumns = {};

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
    var added = setupSheetHeaders(sheet, headers);
    if (added.length > 0) {
      migratedColumns[name] = added;
    }
  }

  removeEmptyDefaultSheet(ss);
  clearHeaderMapCache();
  SpreadsheetApp.flush();

  var summary = {
    created: created,
    verified: verified,
    migratedColumns: migratedColumns,
    timezone: ss.getSpreadsheetTimeZone()
  };
  logEvent('INFO', 'db.initDatabase', 'Database initialized successfully', summary);
  Logger.log('initDatabase result: ' + JSON.stringify(summary));
  return summary;
}

/**
 * Ensures header row exists and safely appends any missing schema columns to the right
 * without shifting or overwriting existing data. Returns array of newly added column names.
 */
function setupSheetHeaders(sheet, headers) {
  var addedColumns = [];
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else {
    var curLastCol = Math.max(sheet.getLastColumn(), 1);
    var curHeaders = sheet.getRange(1, 1, 1, curLastCol).getDisplayValues()[0];
    var existingSet = {};
    for (var c = 0; c < curHeaders.length; c++) {
      var trimmed = String(curHeaders[c] || '').trim();
      if (trimmed) {
        existingSet[trimmed] = true;
      }
    }
    for (var h = 0; h < headers.length; h++) {
      if (!existingSet[headers[h]]) {
        addedColumns.push(headers[h]);
      }
    }
    if (addedColumns.length > 0) {
      var nextCol = curLastCol + 1;
      var maxCols = sheet.getMaxColumns();
      if (nextCol + addedColumns.length - 1 > maxCols) {
        sheet.insertColumnsAfter(maxCols, (nextCol + addedColumns.length - 1) - maxCols);
      }
      sheet.getRange(1, nextCol, 1, addedColumns.length).setValues([addedColumns]);
    }
  }

  var lastCol = Math.max(sheet.getLastColumn(), headers.length);
  var headerRow = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  var headerRange = sheet.getRange(1, 1, 1, lastCol);
  headerRange.setFontWeight('bold');
  headerRange.setBackground('#e8eef5');
  sheet.setFrozenRows(1);

  for (var col = 0; col < headerRow.length; col++) {
    var colName = String(headerRow[col] || '').trim();
    if (TEXT_FORMAT_COLUMNS.indexOf(colName) !== -1) {
      sheet.getRange(2, col + 1, Math.max(sheet.getMaxRows() - 1, 1), 1).setNumberFormat('@');
    }
  }
  return addedColumns;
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
    clearHeaderMapCache(sheetName);
  }
  return sheet;
}

/**
 * Builds and caches header -> 0-based colIndex map from row 1 of a sheet.
 * Throws an explicit error if any required DB_SCHEMA column is missing.
 */
function getSheetHeaderMap(sheetName, sheetObj) {
  if (_HEADER_MAP_CACHE[sheetName]) {
    return _HEADER_MAP_CACHE[sheetName];
  }
  var requiredHeaders = DB_SCHEMA[sheetName];
  if (!requiredHeaders) {
    throw new Error('Unknown schema for sheet: ' + sheetName);
  }

  var sheet = sheetObj || getSheet(sheetName);
  if (sheet.getLastRow() === 0) {
    setupSheetHeaders(sheet, requiredHeaders);
  }

  var lastCol = sheet.getLastColumn();
  if (lastCol < 1) {
    throw new Error('Sheet "' + sheetName + '" has no header row.');
  }

  var rawHeaders = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  var headers = [];
  var map = {};

  for (var c = 0; c < rawHeaders.length; c++) {
    var name = String(rawHeaders[c] || '').trim();
    headers.push(name);
    if (name && typeof map[name] === 'undefined') {
      map[name] = c;
    }
  }

  var missing = [];
  for (var i = 0; i < requiredHeaders.length; i++) {
    if (typeof map[requiredHeaders[i]] === 'undefined') {
      missing.push(requiredHeaders[i]);
    }
  }
  if (missing.length > 0) {
    throw new Error('Sheet "' + sheetName + '" is missing required column(s): ' + missing.join(', '));
  }

  var textColIndices = [];
  for (var colIdx = 0; colIdx < headers.length; colIdx++) {
    if (TEXT_FORMAT_COLUMNS.indexOf(headers[colIdx]) !== -1) {
      textColIndices.push(colIdx);
    }
  }

  var textColSpans = [];
  for (var k = 0; k < textColIndices.length; k++) {
    var idx = textColIndices[k];
    if (textColSpans.length > 0) {
      var prev = textColSpans[textColSpans.length - 1];
      if (prev.startCol + prev.count === idx + 1) {
        prev.count++;
        continue;
      }
    }
    textColSpans.push({ startCol: idx + 1, count: 1 });
  }

  var meta = {
    headers: headers,
    map: map,
    colCount: headers.length,
    textColSpans: textColSpans
  };
  _HEADER_MAP_CACHE[sheetName] = meta;
  return meta;
}

function ensureRowCapacity(sheet, targetRow) {
  var maxRows = sheet.getMaxRows();
  if (targetRow > maxRows) {
    sheet.insertRowsAfter(maxRows, Math.max(targetRow - maxRows, 100));
  }
}

function applyRowTextFormats(sheet, rowIndex, meta) {
  applyRowTextFormatsBatch(sheet, rowIndex, 1, meta);
}

function applyRowTextFormatsBatch(sheet, startRow, numRows, meta) {
  if (numRows < 1) {
    return;
  }
  var spans = meta.textColSpans || [];
  for (var i = 0; i < spans.length; i++) {
    sheet.getRange(startRow, spans[i].startCol, numRows, spans[i].count).setNumberFormat('@');
  }
}

/**
 * Reads all rows from a sheet mapped dynamically by header name.
 * Uses getDisplayValues() for TEXT_FORMAT_COLUMNS to avoid 1899 LMT & date shift bugs.
 */
function readSheetObjects(sheetName) {
  var sheet = getSheet(sheetName);
  var meta = getSheetHeaderMap(sheetName, sheet);
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }

  var range = sheet.getRange(2, 1, lastRow - 1, meta.colCount);
  var values = range.getValues();
  var displayValues = range.getDisplayValues();
  var headers = meta.headers;
  var rows = [];

  for (var r = 0; r < values.length; r++) {
    var obj = { _row: r + 2 };
    for (var c = 0; c < headers.length; c++) {
      var colName = headers[c];
      if (!colName) {
        continue;
      }
      if (TEXT_FORMAT_COLUMNS.indexOf(colName) !== -1) {
        obj[colName] = unsanitizeFromSheet(displayValues[r][c]);
      } else {
        var cellVal = values[r][c];
        obj[colName] = typeof cellVal === 'string' ? unsanitizeFromSheet(cellVal) : cellVal;
      }
    }
    rows.push(obj);
  }
  return rows;
}

/**
 * Builds a row array aligned with the actual sheet header positions and sanitized
 * against formula injection. Preserves extra non-schema columns on update.
 */
function objectToRow(sheetName, dataObj, existingRowValues, headerMeta) {
  var meta = headerMeta || getSheetHeaderMap(sheetName);
  var schemaHeaders = DB_SCHEMA[sheetName];
  var row = [];

  for (var c = 0; c < meta.colCount; c++) {
    if (existingRowValues && typeof existingRowValues[c] !== 'undefined') {
      row.push(existingRowValues[c]);
    } else {
      row.push('');
    }
  }

  for (var i = 0; i < schemaHeaders.length; i++) {
    var key = schemaHeaders[i];
    var colIdx = meta.map[key];
    var val = typeof dataObj[key] !== 'undefined' && dataObj[key] !== null ? dataObj[key] : '';
    if (typeof val === 'string') {
      val = sanitizeForSheet(val);
    }
    row[colIdx] = val;
  }

  return row;
}

/**
 * Appends a single row via getRange() + setNumberFormat('@') + setValues()
 * instead of appendRow(), preventing formatting loss past row 1000.
 */
function appendRowObject(sheetName, dataObj) {
  var sheet = getSheet(sheetName);
  var meta = getSheetHeaderMap(sheetName, sheet);
  var nextRow = Math.max(sheet.getLastRow() + 1, 2);
  ensureRowCapacity(sheet, nextRow);

  var row = objectToRow(sheetName, dataObj, null, meta);
  applyRowTextFormats(sheet, nextRow, meta);
  sheet.getRange(nextRow, 1, 1, row.length).setValues([row]);
  return { row: row, rowIndex: nextRow };
}

/**
 * Updates an existing row (1-based index >= 2) using dynamic header positions
 * with explicit '@' formatting on text columns.
 */
function updateRowObject(sheetName, rowIndex, dataObj) {
  var sheet = getSheet(sheetName);
  var meta = getSheetHeaderMap(sheetName, sheet);
  var existingRow = null;

  if (meta.colCount > DB_SCHEMA[sheetName].length) {
    existingRow = sheet.getRange(rowIndex, 1, 1, meta.colCount).getValues()[0];
  }

  var row = objectToRow(sheetName, dataObj, existingRow, meta);
  applyRowTextFormats(sheet, rowIndex, meta);
  sheet.getRange(rowIndex, 1, 1, row.length).setValues([row]);
  return row;
}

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

/* ============================ SCHEDULES ============================ */

function serializeSchedule(row) {
  var dayVal = row.day_of_week !== '' && row.day_of_week !== null ? Number(row.day_of_week) : '';
  return {
    id: String(row.id || ''),
    master_id: String(row.master_id || '').trim(),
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

function resolveDayScheduleServer(dateStr, schedules) {
  var i;
  for (i = 0; i < schedules.length; i++) {
    if (schedules[i].specific_date === dateStr) {
      if (schedules[i].is_day_off || !schedules[i].start_time || !schedules[i].end_time) {
        return { isDayOff: true };
      }
      return {
        isDayOff: false,
        startMin: timeStrToMinutes(schedules[i].start_time),
        endMin: timeStrToMinutes(schedules[i].end_time)
      };
    }
  }

  var dow = getIsoDayOfWeekServer(dateStr);
  for (i = 0; i < schedules.length; i++) {
    if (!schedules[i].specific_date && Number(schedules[i].day_of_week) === dow) {
      if (schedules[i].is_day_off || !schedules[i].start_time || !schedules[i].end_time) {
        return { isDayOff: true };
      }
      return {
        isDayOff: false,
        startMin: timeStrToMinutes(schedules[i].start_time),
        endMin: timeStrToMinutes(schedules[i].end_time)
      };
    }
  }

  return { isDayOff: true };
}

/**
 * Finds confirmed future bookings that conflict with the updated schedule.
 */
function findScheduleConflicts(masterId, schedules, specificDateOnly, preloadedBookings, masterTimezone) {
  var targetMaster = String(masterId);
  var tz = masterTimezone ? normalizeTimezone(masterTimezone) : null;
  if (!tz) {
    var masterRow = findMasterByTgId(targetMaster);
    tz = normalizeTimezone(masterRow && masterRow.timezone);
  }
  var todayStr = todayDateStr(tz);
  var nowMin = timeStrToMinutes(nowTimeStr(tz));
  var rows = Array.isArray(preloadedBookings) ? preloadedBookings : readSheetObjects('bookings');
  var conflicts = [];

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r.master_id) !== targetMaster) {
      continue;
    }
    if (String(r.status || '').toLowerCase() !== 'confirmed') {
      continue;
    }
    var bDate = normalizeDateCell(r.date);
    if (!bDate || bDate < todayStr) {
      continue;
    }
    if (specificDateOnly && bDate !== specificDateOnly) {
      continue;
    }

    var bStartStr = normalizeTimeCell(r.start_time);
    var bEndStr = normalizeTimeCell(r.end_time);
    var bStart = timeStrToMinutes(bStartStr);
    var bEnd = timeStrToMinutes(bEndStr);
    if (bDate === todayStr && bEnd <= nowMin) {
      continue;
    }

    var daySched = resolveDayScheduleServer(bDate, schedules);
    if (daySched.isDayOff || bStart < daySched.startMin || bEnd > daySched.endMin) {
      conflicts.push({
        booking_id: String(r.id || ''),
        date: bDate,
        start_time: bStartStr,
        end_time: bEndStr,
        client_name: String(r.client_name || ''),
        service_title: String(r.service_title || ''),
        reason: daySched.isDayOff ? 'day_off' : 'outside_hours'
      });
    }
  }

  conflicts.sort(function (a, b) {
    return (a.date + ' ' + a.start_time).localeCompare(b.date + ' ' + b.start_time);
  });
  return conflicts;
}

/**
 * Batch-updates all 7 weekly schedule days in a single matrix pass inside ScriptLock
 * and returns { schedules, conflicts }.
 */
function saveMasterWeeklySchedule(masterId, daysList) {
  var targetMaster = String(masterId);
  if (!Array.isArray(daysList) || daysList.length === 0) {
    throw createAppError('VALIDATION_ERROR', 'Не переданы данные недельного графика');
  }

  var normalizedDays = [];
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
        throw createAppError('VALIDATION_ERROR', 'Некорректный формат времени (ЧЧ:ММ)');
      }
      if (timeStrToMinutes(startTime) >= timeStrToMinutes(endTime)) {
        throw createAppError('VALIDATION_ERROR', 'Время окончания должно быть позже времени начала');
      }
    }

    normalizedDays.push({
      day_of_week: dayNum,
      is_day_off: isDayOff,
      start_time: isDayOff ? '' : startTime,
      end_time: isDayOff ? '' : endTime
    });
  }

  if (normalizedDays.length === 0) {
    throw createAppError('VALIDATION_ERROR', 'Не переданы корректные дни недели');
  }

  return withScriptLock(function () {
    var sheet = getSheet('schedules');
    var meta = getSheetHeaderMap('schedules', sheet);
    var lastRow = sheet.getLastRow();
    var values = [];
    var displayValues = [];

    if (lastRow >= 2) {
      var range = sheet.getRange(2, 1, lastRow - 1, meta.colCount);
      values = range.getValues();
      displayValues = range.getDisplayValues();
    }

    var colId = meta.map.id;
    var colMaster = meta.map.master_id;
    var colDow = meta.map.day_of_week;
    var colSpecDate = meta.map.specific_date;

    var weeklyIdxByDay = {};
    for (var r = 0; r < values.length; r++) {
      var rowMaster = unsanitizeFromSheet(displayValues[r][colMaster]).trim();
      var rowSpecDate = unsanitizeFromSheet(displayValues[r][colSpecDate]).trim();
      if (rowMaster === targetMaster && !rowSpecDate) {
        var dow = Number(values[r][colDow]);
        if (dow >= 1 && dow <= 7) {
          weeklyIdxByDay[dow] = r;
        }
      }
    }

    var modifiedFlags = {};
    var minModIdx = -1;
    var maxModIdx = -1;
    var newRows = [];

    for (var i = 0; i < normalizedDays.length; i++) {
      var daySpec = normalizedDays[i];
      var existingIdx = typeof weeklyIdxByDay[daySpec.day_of_week] !== 'undefined'
        ? weeklyIdxByDay[daySpec.day_of_week]
        : -1;

      var record = {
        id: existingIdx !== -1 ? unsanitizeFromSheet(values[existingIdx][colId]) : generateId('sch'),
        master_id: targetMaster,
        day_of_week: daySpec.day_of_week,
        specific_date: '',
        start_time: daySpec.start_time,
        end_time: daySpec.end_time,
        is_day_off: daySpec.is_day_off
      };

      if (existingIdx !== -1) {
        values[existingIdx] = objectToRow('schedules', record, values[existingIdx], meta);
        modifiedFlags[existingIdx] = true;
        if (minModIdx === -1 || existingIdx < minModIdx) {
          minModIdx = existingIdx;
        }
        if (maxModIdx === -1 || existingIdx > maxModIdx) {
          maxModIdx = existingIdx;
        }
      } else {
        newRows.push(objectToRow('schedules', record, null, meta));
      }
    }

    // Batch-write modified existing rows in one contiguous matrix write
    if (minModIdx !== -1) {
      var batchSlice = [];
      for (var rowIdx = minModIdx; rowIdx <= maxModIdx; rowIdx++) {
        if (modifiedFlags[rowIdx]) {
          batchSlice.push(values[rowIdx]);
        } else {
          // Preserve untouched rows safely, ensuring TEXT_FORMAT_COLUMNS stay sanitized strings
          var preservedRow = values[rowIdx].slice();
          for (var col = 0; col < meta.headers.length; col++) {
            if (TEXT_FORMAT_COLUMNS.indexOf(meta.headers[col]) !== -1) {
              preservedRow[col] = sanitizeForSheet(unsanitizeFromSheet(displayValues[rowIdx][col]));
            }
          }
          batchSlice.push(preservedRow);
        }
      }
      var startUpdateRow = minModIdx + 2;
      applyRowTextFormatsBatch(sheet, startUpdateRow, batchSlice.length, meta);
      sheet.getRange(startUpdateRow, 1, batchSlice.length, meta.colCount).setValues(batchSlice);
    }

    // Batch-append all new weekly rows in a single matrix write
    if (newRows.length > 0) {
      var startNewRow = Math.max(lastRow + 1, 2);
      ensureRowCapacity(sheet, startNewRow + newRows.length - 1);
      applyRowTextFormatsBatch(sheet, startNewRow, newRows.length, meta);
      sheet.getRange(startNewRow, 1, newRows.length, meta.colCount).setValues(newRows);
    }

    var schedules = getSchedulesByMasterId(targetMaster);
    var conflicts = findScheduleConflicts(targetMaster, schedules, '');
    return { schedules: schedules, conflicts: conflicts };
  });
}

function saveMasterDateException(masterId, excData) {
  var targetMaster = String(masterId);
  var specificDate = normalizeDateCell(excData && excData.specific_date);
  if (!isValidDateStr(specificDate)) {
    throw createAppError('VALIDATION_ERROR', 'Укажите корректную дату (ГГГГ-ММ-ДД)');
  }

  var isDayOff = toBool(excData.is_day_off, true);
  var startTime = normalizeTimeCell(excData.start_time || '10:00');
  var endTime = normalizeTimeCell(excData.end_time || '19:00');

  if (!isDayOff) {
    if (!isValidTimeStr(startTime) || !isValidTimeStr(endTime)) {
      throw createAppError('VALIDATION_ERROR', 'Некорректный формат времени');
    }
    if (timeStrToMinutes(startTime) >= timeStrToMinutes(endTime)) {
      throw createAppError('VALIDATION_ERROR', 'Время окончания должно быть позже времени начала');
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

    var schedules = getSchedulesByMasterId(targetMaster);
    var conflicts = findScheduleConflicts(targetMaster, schedules, specificDate);
    return { schedules: schedules, conflicts: conflicts };
  });
}

function deleteMasterDateException(masterId, excId) {
  var targetMaster = String(masterId);
  var targetId = String(excId || '').trim();
  if (!targetId) {
    throw createAppError('VALIDATION_ERROR', 'Не указан ID исключения');
  }

  return withScriptLock(function () {
    var rows = readSheetObjects('schedules');
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].id) === targetId) {
        if (String(rows[i].master_id) !== targetMaster) {
          throw createAppError('FORBIDDEN', 'Нет доступа к этой записи графика');
        }
        getSheet('schedules').deleteRow(rows[i]._row);
        return getSchedulesByMasterId(targetMaster);
      }
    }
    throw createAppError('NOT_FOUND', 'Исключение не найдено');
  });
}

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

/* ============================ LOCK & LOGS ============================ */

/**
 * Executes callback under ScriptLock and guarantees SpreadsheetApp.flush()
 * strictly before releasing the lock to prevent double-booking race conditions.
 */
function withScriptLock(callback, timeoutMs) {
  var lock = LockService.getScriptLock();
  var waitMs = timeoutMs || 15000;
  var acquired = lock.tryLock(waitMs);
  if (!acquired) {
    throw createAppError('SERVER_BUSY', 'Сервер занят, повторите попытку через пару секунд.');
  }
  try {
    var result = callback();
    SpreadsheetApp.flush();
    return result;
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
    appendRowObject('logs', {
      timestamp: nowIso(),
      level: sanitizeForSheet(String(level || 'INFO')),
      source: sanitizeForSheet(String(source || 'app')),
      message: sanitizeForSheet(String(message || '')),
      payload: sanitizeForSheet(serialized)
    });
  } catch (err) {
    Logger.log('logEvent failed: ' + err.message);
  }
}

/**
 * Rotates logs sheet when data rows exceed thresholdRows (default 2500),
 * deleting oldest top rows and keeping the newest maxKeepRows (default 2000).
 */
function rotateLogsSheet(maxKeepRows, thresholdRows) {
  var keep = maxKeepRows || 2000;
  var threshold = thresholdRows || 2500;
  var sheet = getSheet('logs');
  var dataRows = sheet.getLastRow() - 1;
  if (dataRows <= threshold) {
    return { rotated: false, remaining: Math.max(0, dataRows) };
  }

  return withScriptLock(function () {
    var freshSheet = getSheet('logs');
    var currentDataRows = freshSheet.getLastRow() - 1;
    if (currentDataRows <= threshold) {
      return { rotated: false, remaining: Math.max(0, currentDataRows) };
    }
    var deleteCount = currentDataRows - keep;
    if (deleteCount > 0) {
      freshSheet.deleteRows(2, deleteCount);
    }
    return { rotated: true, deleted: deleteCount, remaining: keep };
  });
}
