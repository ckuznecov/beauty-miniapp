/**
 * BeautyBooking TMA - Application Bootstrap, Theme Sync, Modal & Router
 */
(function () {
  var state = {
    tg: null,
    user: null,
    role: 'master',
    startParam: '',
    targetMasterId: ''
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
        console.log('[BeautyBooking] Eruda active, v' + window.APP_CONFIG.APP_VERSION);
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

  function openModal(title, bodyHtml) {
    var backdrop = document.getElementById('modal-backdrop');
    document.getElementById('modal-title').textContent = title || '';
    document.getElementById('modal-body').innerHTML = bodyHtml || '';
    backdrop.classList.add('modal-backdrop--open');
    backdrop.setAttribute('aria-hidden', 'false');
  }

  function closeModal() {
    var backdrop = document.getElementById('modal-backdrop');
    backdrop.classList.remove('modal-backdrop--open');
    backdrop.setAttribute('aria-hidden', 'true');
    document.getElementById('modal-body').innerHTML = '';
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
   * Placeholder Client shell until Update 5.
   */
  function renderClientShell() {
    var user = state.user;
    document.getElementById('client-header-title').textContent = 'Запись к мастеру';
    document.getElementById('client-header-sub').textContent = 'ID мастера: ' + state.targetMasterId;

    var container = document.getElementById('client-content');
    container.innerHTML =
      '<div class="card">' +
        '<h2 class="card__title">Витрина клиента</h2>' +
        '<p class="card__text">Выбор услуги, свободного времени и подтверждение записи появятся в Обновлении 5.</p>' +
        '<div class="info-list">' +
          '<div class="info-row"><span class="info-row__label">Ваш Telegram ID</span><span class="info-row__value">' + escapeHtml(user.tg_id) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Мастер ID</span><span class="info-row__value">' + escapeHtml(state.targetMasterId) + '</span></div>' +
        '</div>' +
      '</div>';

    showScreen('screen-client');
  }

  function bindGlobalEvents() {
    var nav = document.getElementById('master-nav');
    if (nav) {
      nav.addEventListener('click', function (e) {
        var btn = e.target.closest('.bottom-nav__item');
        if (!btn) {
          return;
        }
        var tab = btn.getAttribute('data-tab') || 'profile';
        if (window.MasterModule) {
          window.MasterModule.setTab(tab);
        }
      });
    }

    var retryBtn = document.getElementById('btn-retry');
    if (retryBtn) {
      retryBtn.addEventListener('click', bootstrap);
    }

    var closeBtn = document.getElementById('modal-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', closeModal);
    }

    var backdrop = document.getElementById('modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', function (e) {
        if (e.target === backdrop) {
          closeModal();
        }
      });
    }
  }

  /**
   * Main bootstrap routine: validates Telegram auth, routes to Master or Client.
   */
  async function bootstrap() {
    showScreen('screen-loading');
    document.getElementById('loading-text').textContent = 'Загружаем данные…';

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
      state.startParam = resolveStartParam(authRes.start_param);

      var clientMatch = /^m_(\d+)$/.exec(state.startParam);
      if (clientMatch) {
        state.role = 'client';
        state.targetMasterId = clientMatch[1];
        renderClientShell();
      } else {
        state.role = 'master';
        state.targetMasterId = '';
        await window.MasterModule.init();
        showScreen('screen-master');
      }
    } catch (err) {
      console.error('[Bootstrap] Failed:', err);
      showError('Ошибка загрузки', err.message || 'Не удалось связаться с сервером.');
    }
  }

  window.AppUI = {
    showToast: showToast,
    copyText: copyText,
    escapeHtml: escapeHtml,
    openModal: openModal,
    closeModal: closeModal,
    getState: function () {
      return state;
    }
  };

  document.addEventListener('DOMContentLoaded', function () {
    loadDebugConsoleIfNeeded();
    initTelegramWebApp();
    bindGlobalEvents();
    bootstrap();
  });
})();
