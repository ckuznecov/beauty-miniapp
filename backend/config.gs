/**
 * Окошко TMA — Backend Configuration, Schema & Spreadsheet Access (v1.2.1)
 * Split from monolithic db.gs for fast GAS editor loading.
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
