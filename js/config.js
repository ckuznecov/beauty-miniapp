/**
 * Okoshko TMA - Frontend Configuration
 */
window.APP_CONFIG = Object.freeze({
  API_URL: 'https://script.google.com/macros/s/AKfycbyjy5sr5NvOnkw9cfLmynmu82LUBnvX0L9BBLPs53x2EV1zIoeL0ODJKw90HaVfyko/exec',
  BOT_USERNAME: 'beautyokno_ru_bot',
  SUPPORT_USERNAME: 'ckuznecov',
  BRAND_NAME: 'Окошко',
  APP_VERSION: '1.1.4',
  TIMEZONE: 'Europe/Moscow',
  REQUEST_TIMEOUT_MS: 20000,
  DEBUG_MODE: false,
  DEBUG_USERNAMES: ['ckuznecov'],
  DEBUG_TG_IDS: [1898038424],
  ERUDA_URL: 'https://cdn.jsdelivr.net/npm/eruda@3.4.1/eruda.js',
  // Paste exact sha384-... SRI hash from jsDelivr for eruda@3.4.1/eruda.js when verified
  ERUDA_INTEGRITY: ''
});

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
