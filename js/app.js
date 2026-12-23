/**
 * Okoshko TMA - Application Bootstrap, Theme Sync, Haptics, Modal & Router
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
   * Safe wrapper for Telegram WebApp HapticFeedback.
   */
  var haptic = {
    impact: function (style) {
      try {
        var hf = state.tg && state.tg.HapticFeedback;
        if (hf && typeof hf.impactOccurred === 'function') {
          hf.impactOccurred(style || 'light');
        }
      } catch (err) {
        // Ignore unsupported clients
      }
    },
    notification: function (type) {
      try {
        var hf = state.tg && state.tg.HapticFeedback;
        if (hf && typeof hf.notificationOccurred === 'function') {
          hf.notificationOccurred(type || 'success');
        }
      } catch (err) {
        // Ignore unsupported clients
      }
    },
    selection: function () {
      try {
        var hf = state.tg && state.tg.HapticFeedback;
        if (hf && typeof hf.selectionChanged === 'function') {
          hf.selectionChanged();
        }
      } catch (err) {
        // Ignore unsupported clients
      }
    }
  };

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
        console.log('[Okoshko] Eruda active, v' + (window.APP_CONFIG && window.APP_CONFIG.APP_VERSION));
      }
    };
    document.head.appendChild(script);
  }

  function initTelegramWebApp() {
    var tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
    state.tg = tg;

    if (!tg) {
      var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.setAttribute('data-theme', prefersDark ? 'dark' : 'light');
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
    var scheme = tg.colorScheme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', scheme);
    try {
      var bgHex = scheme === 'dark' ? '#14121D' : '#F4F2F7';
      var headerHex = scheme === 'dark' ? '#181622' : '#FFFFFF';
      if (typeof tg.setBackgroundColor === 'function') {
        tg.setBackgroundColor(bgHex);
      }
      if (typeof tg.setHeaderColor === 'function') {
        tg.setHeaderColor(headerHex);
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
    haptic.impact('light');
  }

  function closeModal() {
    var backdrop = document.getElementById('modal-backdrop');
    backdrop.classList.remove('modal-backdrop--open');
    backdrop.setAttribute('aria-hidden', 'true');
    setTimeout(function () {
      if (!backdrop.classList.contains('modal-backdrop--open')) {
        document.getElementById('modal-body').innerHTML = '';
      }
    }, 240);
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

  async function copyText(text, customToast) {
    var okMsg = customToast || 'Скопировано в буфер обмена';
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        haptic.notification('success');
        showToast(okMsg);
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
      haptic.notification('success');
      showToast(okMsg);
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
        haptic.impact('light');
        var tab = btn.getAttribute('data-tab') || 'profile';
        if (window.MasterModule) {
          window.MasterModule.setTab(tab);
        }
      });
    }

    var retryBtn = document.getElementById('btn-retry');
    if (retryBtn) {
      retryBtn.addEventListener('click', function () {
        haptic.impact('light');
        bootstrap();
      });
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
    haptic: haptic,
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
