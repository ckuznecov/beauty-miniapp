/**
 * BeautyBooking TMA - Application Bootstrap, Theme Sync & Router
 */
(function () {
  var state = {
    tg: null,
    user: null,
    role: 'master',
    startParam: '',
    targetMasterId: '',
    isRegisteredMaster: false,
    activeTab: 'bookings'
  };

  var toastTimer = null;

  /**
   * Optionally loads Eruda mobile debug console when DEBUG_MODE is enabled.
   */
  function loadDebugConsoleIfNeeded() {
    if (!window.APP_CONFIG || !window.APP_CONFIG.DEBUG_MODE) {
      return;
    }
    var script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/eruda';
    script.async = true;
    script.onload = function () {
      if (window.eruda) {
        window.eruda.init();
        console.log('[BeautyBooking] Eruda debug console active, v' + window.APP_CONFIG.APP_VERSION);
      }
    };
    document.head.appendChild(script);
  }

  /**
   * Initializes Telegram WebApp SDK and synchronizes theme colors.
   */
  function initTelegramWebApp() {
    var tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
    state.tg = tg;

    if (!tg) {
      return;
    }

    tg.ready();
    tg.expand();
    syncTelegramTheme(tg);

    if (typeof tg.onEvent === 'function') {
      tg.onEvent('themeChanged', function () {
        syncTelegramTheme(tg);
      });
    }
  }

  function syncTelegramTheme(tg) {
    var scheme = tg.colorScheme || 'light';
    document.documentElement.setAttribute('data-theme', scheme);
    try {
      if (tg.themeParams && tg.themeParams.secondary_bg_color && typeof tg.setBackgroundColor === 'function') {
        tg.setBackgroundColor(tg.themeParams.secondary_bg_color);
      }
      if (tg.themeParams && tg.themeParams.bg_color && typeof tg.setHeaderColor === 'function') {
        tg.setHeaderColor(tg.themeParams.bg_color);
      }
    } catch (err) {
      console.warn('[Theme] Sync warning:', err.message);
    }
  }

  /**
   * Resolves start_param from URL query (?start_param=...) or Telegram initData.
   */
  function resolveStartParam(serverStartParam) {
    var urlParams = new URLSearchParams(window.location.search);
    var fromQuery = urlParams.get('start_param') || urlParams.get('tgWebAppStartParam') || '';
    var fromTg = state.tg && state.tg.initDataUnsafe ? (state.tg.initDataUnsafe.start_param || '') : '';
    return String(fromQuery || fromTg || serverStartParam || '').trim();
  }

  /**
   * Switches visible screen by ID.
   */
  function showScreen(screenId) {
    var screens = document.querySelectorAll('.screen');
    for (var i = 0; i < screens.length; i++) {
      screens[i].classList.toggle('screen--active', screens[i].id === screenId);
    }
  }

  function showError(title, message) {
    document.getElementById('error-title').textContent = title || 'Ошибка';
    document.getElementById('error-message').textContent = message || 'Попробуйте открыть приложение заново.';
    showScreen('screen-error');
  }

  function showToast(message) {
    var toastEl = document.getElementById('toast');
    if (!toastEl) {
      return;
    }
    toastEl.textContent = message;
    toastEl.classList.add('toast--visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('toast--visible');
    }, 2400);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * Copies text to clipboard with fallback for mobile WebViews.
   */
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast('Скопировано в буфер обмена');
        return;
      }
    } catch (err) {
      console.warn('[Copy] Clipboard API fallback:', err.message);
    }

    var textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
      showToast('Скопировано в буфер обмена');
    } catch (err) {
      showToast('Не удалось скопировать');
    }
    document.body.removeChild(textarea);
  }

  /**
   * Renders diagnostic Master shell (replaced by master.js tabs in Update 3+).
   */
  function renderMasterShell() {
    var user = state.user;
    var displayName = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Мастер';
    var personalLink = window.buildMasterBookingLink(user.tg_id);

    document.getElementById('master-header-sub').textContent =
      displayName + (user.username ? ' (@' + user.username + ')' : '');

    var tabLabels = {
      bookings: 'Записи клиентов (будет подключено в Обновлении 6)',
      schedule: 'График и «Свободные окна» (будет подключено в Обновлении 4)',
      services: 'Услуги и цены (будет подключено в Обновлении 3)',
      profile: 'Профиль мастера (будет подключено в Обновлении 3)'
    };

    var container = document.getElementById('master-content');
    container.innerHTML =
      '<div class="card">' +
        '<h2 class="card__title">Авторизация Telegram пройдена</h2>' +
        '<p class="card__text">Сервер проверил криптографическую подпись initData и определил вашу роль.</p>' +
        '<div class="info-list">' +
          '<div class="info-row"><span class="info-row__label">Telegram ID</span><span class="info-row__value">' + escapeHtml(user.tg_id) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Режим</span><span class="info-row__value">Кабинет мастера</span></div>' +
          '<div class="info-row"><span class="info-row__label">Профиль в БД</span><span class="info-row__value">' + (state.isRegisteredMaster ? 'Зарегистрирован' : 'Ещё не заполнен') + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Тема Telegram</span><span class="info-row__value">' + escapeHtml((state.tg && state.tg.colorScheme) || 'light') + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Активная вкладка</span><span class="info-row__value">' + escapeHtml(state.activeTab) + '</span></div>' +
        '</div>' +
        '<div class="btn-stack">' +
          '<button type="button" class="btn btn--primary" id="btn-copy-link">Скопировать ссылку для клиентов</button>' +
          '<button type="button" class="btn btn--secondary" id="btn-test-ping">Проверить связь с сервером (Ping)</button>' +
        '</div>' +
      '</div>' +
      '<div class="card">' +
        '<h3 class="card__title">Текущий раздел</h3>' +
        '<p class="card__text">' + escapeHtml(tabLabels[state.activeTab] || '') + '</p>' +
      '</div>';

    document.getElementById('btn-copy-link').addEventListener('click', function () {
      copyText(personalLink);
    });

    document.getElementById('btn-test-ping').addEventListener('click', handlePingTest);
    showScreen('screen-master');
  }

  /**
   * Renders diagnostic Client shell (replaced by client.js booking flow in Update 5).
   */
  function renderClientShell() {
    var user = state.user;
    document.getElementById('client-header-title').textContent = 'Запись к мастеру';
    document.getElementById('client-header-sub').textContent = 'ID мастера: ' + state.targetMasterId;

    var container = document.getElementById('client-content');
    container.innerHTML =
      '<div class="card">' +
        '<h2 class="card__title">Клиентский режим активен</h2>' +
        '<p class="card__text">Приложение открыто по персональной ссылке мастера. Подпись Telegram подтверждена сервером.</p>' +
        '<div class="info-list">' +
          '<div class="info-row"><span class="info-row__label">Ваш Telegram ID</span><span class="info-row__value">' + escapeHtml(user.tg_id) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Режим</span><span class="info-row__value">Витрина клиента</span></div>' +
          '<div class="info-row"><span class="info-row__label">start_param</span><span class="info-row__value">' + escapeHtml(state.startParam) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Мастер ID</span><span class="info-row__value">' + escapeHtml(state.targetMasterId) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Тема Telegram</span><span class="info-row__value">' + escapeHtml((state.tg && state.tg.colorScheme) || 'light') + '</span></div>' +
        '</div>' +
        '<div class="btn-stack">' +
          '<button type="button" class="btn btn--secondary" id="btn-test-ping">Проверить связь с сервером (Ping)</button>' +
        '</div>' +
      '</div>' +
      '<div class="card">' +
        '<h3 class="card__title">Следующий шаг</h3>' +
        '<p class="card__text">Выбор услуги, свободных слотов и подтверждение записи появятся в Обновлении 5.</p>' +
      '</div>';

    document.getElementById('btn-test-ping').addEventListener('click', handlePingTest);
    showScreen('screen-client');
  }

  async function handlePingTest(event) {
    var btn = event.currentTarget;
    btn.disabled = true;
    try {
      var res = await window.API.ping();
      showToast('Сервер на связи: ' + res.timestamp);
    } catch (err) {
      showToast('Ошибка: ' + err.message);
    } finally {
      btn.disabled = false;
    }
  }

  function bindNavigation() {
    var nav = document.getElementById('master-nav');
    if (nav) {
      nav.addEventListener('click', function (e) {
        var btn = e.target.closest('.bottom-nav__item');
        if (!btn) {
          return;
        }
        state.activeTab = btn.getAttribute('data-tab') || 'bookings';
        var items = nav.querySelectorAll('.bottom-nav__item');
        for (var i = 0; i < items.length; i++) {
          items[i].classList.toggle('bottom-nav__item--active', items[i] === btn);
        }
        renderMasterShell();
      });
    }

    var retryBtn = document.getElementById('btn-retry');
    if (retryBtn) {
      retryBtn.addEventListener('click', bootstrap);
    }
  }

  /**
   * Main bootstrap routine: checks Telegram context, validates auth on backend, routes user.
   */
  async function bootstrap() {
    showScreen('screen-loading');
    document.getElementById('loading-text').textContent = 'Проверяем авторизацию Telegram…';

    var hasInitData = Boolean(state.tg && state.tg.initData);
    if (!hasInitData) {
      showError(
        'Откройте внутри Telegram',
        'Это приложение работает только внутри Telegram. Перейдите в @' + window.APP_CONFIG.BOT_USERNAME + ' и нажмите /start.'
      );
      return;
    }

    try {
      var authRes = await window.API.authCheck();
      state.user = authRes.user;
      state.isRegisteredMaster = Boolean(authRes.is_registered_master);
      state.startParam = resolveStartParam(authRes.start_param);

      var clientMatch = /^m_(\d+)$/.exec(state.startParam);
      if (clientMatch) {
        state.role = 'client';
        state.targetMasterId = clientMatch[1];
        renderClientShell();
      } else {
        state.role = 'master';
        state.targetMasterId = '';
        renderMasterShell();
      }
    } catch (err) {
      console.error('[Bootstrap] Auth failed:', err);
      showError('Ошибка авторизации', err.message || 'Не удалось связаться с сервером.');
    }
  }

  window.AppUI = {
    showToast: showToast,
    copyText: copyText,
    escapeHtml: escapeHtml,
    getState: function () {
      return state;
    }
  };

  document.addEventListener('DOMContentLoaded', function () {
    loadDebugConsoleIfNeeded();
    initTelegramWebApp();
    bindNavigation();
    bootstrap();
  });
})();
