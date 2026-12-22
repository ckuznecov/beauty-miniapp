/**
 * BeautyBooking TMA - Frontend Configuration
 */
window.APP_CONFIG = Object.freeze({
  API_URL: 'https://script.google.com/macros/s/AKfycbyjy5sr5NvOnkw9cfLmynmu82LUBnvX0L9BBLPs53x2EV1zIoeL0ODJKw90HaVfyko/exec',
  BOT_USERNAME: 'beautyokno_ru_bot',
  APP_VERSION: '4.0.0',
  TIMEZONE: 'Europe/Moscow',
  REQUEST_TIMEOUT_MS: 20000,
  DEBUG_MODE: true
});

window.buildMasterBookingLink = function (masterTgId) {
  return 'https://t.me/' + window.APP_CONFIG.BOT_USERNAME + '?start=m_' + encodeURIComponent(String(masterTgId));
};
