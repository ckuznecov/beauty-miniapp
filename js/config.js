/**
 * BeautyBooking TMA - Frontend Configuration
 */
window.APP_CONFIG = Object.freeze({
  API_URL: 'https://script.google.com/macros/s/AKfycbyjy5sr5NvOnkw9cfLmynmu82LUBnvX0L9BBLPs53x2EV1zIoeL0ODJKw90HaVfyko/exec',
  BOT_USERNAME: 'beautyokno_ru_bot',
  SUPPORT_USERNAME: 'ckuznecov',
  BRAND_NAME: 'BeautyOkno',
  APP_VERSION: '7.1.0-mvp',
  TIMEZONE: 'Europe/Moscow',
  REQUEST_TIMEOUT_MS: 20000,
  DEBUG_MODE: false,
  DEBUG_USERNAMES: ['ckuznecov'],
  DEBUG_TG_IDS: [1898038424]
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
