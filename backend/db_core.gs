/**
 * Окошко TMA — Core Utilities, Sheet Engine, ScriptLock & Logs Rotation (v1.2.1)
 * Split from monolithic db.gs for fast GAS editor loading.
 */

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
