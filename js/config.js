/**
 * Okoshko TMA - Frontend Configuration (v1.2.3)
 */
window.APP_CONFIG = Object.freeze({
  API_URL: 'https://script.google.com/macros/s/AKfycbyjy5sr5NvOnkw9cfLmynmu82LUBnvX0L9BBLPs53x2EV1zIoeL0ODJKw90HaVfyko/exec',
  BOT_USERNAME: 'beautyokno_ru_bot',
  SUPPORT_USERNAME: 'ckuznecov',
  BRAND_NAME: 'Окошко',
  APP_VERSION: '1.2.3',
  TIMEZONE: 'Europe/Moscow',
  TIMEZONE_OPTIONS: Object.freeze([
    { value: 'Europe/Kaliningrad', label: 'Калининград (МСК−1, UTC+2)', shortLabel: 'Калининград', utc: 'UTC+2' },
    { value: 'Europe/Moscow', label: 'Москва (МСК, UTC+3)', shortLabel: 'Москва', utc: 'UTC+3' },
    { value: 'Europe/Samara', label: 'Самара (МСК+1, UTC+4)', shortLabel: 'Самара', utc: 'UTC+4' },
    { value: 'Asia/Yekaterinburg', label: 'Екатеринбург (МСК+2, UTC+5)', shortLabel: 'Екатеринбург', utc: 'UTC+5' },
    { value: 'Asia/Omsk', label: 'Омск (МСК+3, UTC+6)', shortLabel: 'Омск', utc: 'UTC+6' },
    { value: 'Asia/Krasnoyarsk', label: 'Красноярск (МСК+4, UTC+7)', shortLabel: 'Красноярск', utc: 'UTC+7' },
    { value: 'Asia/Irkutsk', label: 'Иркутск (МСК+5, UTC+8)', shortLabel: 'Иркутск', utc: 'UTC+8' },
    { value: 'Asia/Yakutsk', label: 'Якутск (МСК+6, UTC+9)', shortLabel: 'Якутск', utc: 'UTC+9' },
    { value: 'Asia/Vladivostok', label: 'Владивосток (МСК+7, UTC+10)', shortLabel: 'Владивосток', utc: 'UTC+10' },
    { value: 'Asia/Magadan', label: 'Магадан (МСК+8, UTC+11)', shortLabel: 'Магадан', utc: 'UTC+11' },
    { value: 'Asia/Kamchatka', label: 'Камчатка (МСК+9, UTC+12)', shortLabel: 'Камчатка', utc: 'UTC+12' }
  ]),
  REQUEST_TIMEOUT_MS: 20000,
  DEBUG_MODE: false,
  DEBUG_USERNAMES: ['ckuznecov'],
  DEBUG_TG_IDS: [1898038424],
  ERUDA_URL: 'https://cdn.jsdelivr.net/npm/eruda@3.4.1/eruda.js',
  // Paste exact sha384-... SRI hash from jsDelivr for eruda@3.4.1/eruda.js when verified
  ERUDA_INTEGRITY: ''
});

window.getTimezoneMeta = function (tz) {
  var target = String(tz || (window.APP_CONFIG && window.APP_CONFIG.TIMEZONE) || 'Europe/Moscow').trim();
  var list = (window.APP_CONFIG && window.APP_CONFIG.TIMEZONE_OPTIONS) || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].value === target) {
      return list[i];
    }
  }
  return { value: 'Europe/Moscow', label: 'Москва (МСК, UTC+3)', shortLabel: 'Москва', utc: 'UTC+3' };
};

window.buildMasterBookingLink = function (masterTgId) {
  return 'https://t.me/' + window.APP_CONFIG.BOT_USERNAME + '?start=m_' + encodeURIComponent(String(masterTgId));
};

window.buildViralMasterLink = function () {
  return 'https://t.me/' + window.APP_CONFIG.BOT_USERNAME + '?start=viral_master';
};

window.buildSupportLink = function () {
  var username = String((window.APP_CONFIG && window.APP_CONFIG.SUPPORT_USERNAME) || '').replace(/^@/, '').trim();
  return 'https://t.me/' + encodeURIComponent(username);
};
