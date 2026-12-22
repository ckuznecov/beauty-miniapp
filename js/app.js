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
  var erudaBootstrapped = false;

  /**
   * Checks whether Eruda debug console should be enabled for the current session/user.
   */
  function shouldEnableDebugConsole(userObj) {
    var cfg = window.APP_CONFIG || {};
    if (cfg.DEBUG_MODE === true) {
      return true;
    }

    try {
      var params = new URLSearchParams(window.location.search);
      if (params.get('debug') === '1') {
        return true;
      }
    } catch (err) {
      // Ignore URLSearchParams errors
    }

    var tgUser = userObj || (state.tg && state.tg.initDataUnsafe ? state.tg.initDataUnsafe.user : null);
    if (!tgUser) {
      return false;
    }

    var rawUsername = String(tgUser.username || '').replace(/^@/, '').trim().toLowerCase();
    var allowedUsernames = Array.isArray(cfg.DEBUG_USERNAMES) ? cfg.DEBUG_USERNAMES : [];
    if (rawUsername) {
      for (var i = 0; i < allowedUsernames.length; i++) {
        var allowedName = String(allowedUsernames[i] || '').replace(/^@/, '').trim().toLowerCase();
        if (allowedName && allowedName === rawUsername) {
          return true;
        }
      }
    }

    var rawId = String(tgUser.id || tgUser.tg_id || '').trim();
    var allowedIds = Array.isArray(cfg.DEBUG_TG_IDS) ? cfg.DEBUG_TG_IDS : [];
    if (rawId) {
      for (var j = 0; j < allowedIds.length; j++) {
        if (String(allowedIds[j]).trim() === rawId) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Dynamically loads and initializes Eruda console for allowed developer accounts only.
   */
  function loadDebugConsoleIfNeeded(userObj) {
    if (erudaBootstrapped || !shouldEnableDebugConsole(userObj)) {
      return;
    }
    erudaBootstrapped = true;

    if (window.eruda) {
      window.eruda.init();
      return;
    }

    var script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/eruda';
    script.async = true;
    script.onload = function () {
      if (window.eruda) {
        window.eruda.init();
        console.log('[BeautyOkno] Eruda active, v' + (window.APP_CONFIG && window.APP_CONFIG.APP_VERSION));
      }
    };
    document.head.appendChild(script);
  }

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
    }, 2600);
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
   * Opens a Telegram link reliably on iOS, Android and Desktop WebApps.
   */
  function openTelegramUrl(url) {
    var tg = state.tg || (window.Telegram && window.Telegram.WebApp);
    if (tg && typeof tg.openTelegramLink === 'function') {
      tg.openTelegramLink(url);
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }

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
      loadDebugConsoleIfNeeded(state.user);
      state.startParam = resolveStartParam(authRes.start_param);

      var clientMatch = /^m_(\d+)$/.exec(state.startParam);
      if (clientMatch) {
        state.role = 'client';
        state.targetMasterId = clientMatch[1];
        await window.ClientModule.init(state.targetMasterId);
        showScreen('screen-client');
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
    openTelegramUrl: openTelegramUrl,
    escapeHtml: escapeHtml,
    openModal: openModal,
    closeModal: closeModal,
    getState: function () {
      return state;
    }
  };

  document.addEventListener('DOMContentLoaded', function () {
    initTelegramWebApp();
    loadDebugConsoleIfNeeded();
    bindGlobalEvents();
    bootstrap();
  });
})();
