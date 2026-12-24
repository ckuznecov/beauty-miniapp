/**
 * Okoshko TMA - Application Bootstrap, Native Telegram Stack, Theme Sync, Haptics, Modal & Router (v1.2.4)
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
  var modalClearTimer = null;
  var erudaBootstrapped = false;
  var isBootstrapping = false;
  var isSubmitting = false;
  var backHandler = null;
  var backButtonBound = false;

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
    }
  };

  /**
   * Checks developer allowlist (DEBUG_USERNAMES / DEBUG_TG_IDS) or explicit DEBUG_MODE.
   * Public ?debug=1 trigger is intentionally disabled.
   */
  function shouldEnableDebugConsole(userObj) {
    var cfg = window.APP_CONFIG || {};
    if (cfg.DEBUG_MODE === true) {
      return true;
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
   * Dynamically loads pinned Eruda console with crossorigin="anonymous" and optional SRI integrity.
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

    var cfg = window.APP_CONFIG || {};
    var script = document.createElement('script');
    script.src = cfg.ERUDA_URL || 'https://cdn.jsdelivr.net/npm/eruda@3.4.1/eruda.js';
    script.crossOrigin = 'anonymous';
    if (cfg.ERUDA_INTEGRITY) {
      script.integrity = cfg.ERUDA_INTEGRITY;
    }
    script.async = true;
    script.onload = function () {
      if (window.eruda) {
        window.eruda.init();
        console.log('[Okoshko] Eruda active, v' + cfg.APP_VERSION);
      }
    };
    document.head.appendChild(script);
  }

  function isModalOpen() {
    var backdrop = document.getElementById('modal-backdrop');
    return Boolean(backdrop && backdrop.classList.contains('modal-backdrop--open'));
  }

  function handleNativeBackClick() {
    if (isSubmitting) {
      return;
    }
    if (isModalOpen()) {
      haptic.impact('light');
      closeModal(false);
      return;
    }
    if (typeof backHandler === 'function') {
      backHandler();
    }
  }

  /**
   * Synchronizes Telegram.WebApp.BackButton visibility with current modal / wizard state.
   */
  function syncBackButton() {
    var tg = state.tg;
    if (!tg || !tg.BackButton) {
      return;
    }
    try {
      var shouldShow = isModalOpen() || typeof backHandler === 'function';
      if (shouldShow) {
        tg.BackButton.show();
      } else {
        tg.BackButton.hide();
      }
    } catch (err) {
      console.warn('[BackButton] Sync warning:', err.message);
    }
  }

  function setBackHandler(fn) {
    backHandler = typeof fn === 'function' ? fn : null;
    syncBackButton();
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
    if (typeof tg.disableVerticalSwipes === 'function') {
      try {
        tg.disableVerticalSwipes();
      } catch (err) {
        console.warn('[Telegram] disableVerticalSwipes warning:', err.message);
      }
    }
    syncTelegramTheme(tg);

    if (tg.BackButton && typeof tg.BackButton.onClick === 'function' && !backButtonBound) {
      backButtonBound = true;
      tg.BackButton.onClick(handleNativeBackClick);
      syncBackButton();
    }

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
      var headerHex = scheme === 'dark' ? '#14121D' : '#FFFFFF';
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

  function resolveStartParam() {
    var urlParams = new URLSearchParams(window.location.search);
    var fromQuery = urlParams.get('start_param') || urlParams.get('tgWebAppStartParam') || '';
    var fromTg = state.tg && state.tg.initDataUnsafe ? (state.tg.initDataUnsafe.start_param || '') : '';
    return String(fromQuery || fromTg || '').trim();
  }

  function showScreen(screenId) {
    var screens = document.querySelectorAll('.screen');
    for (var i = 0; i < screens.length; i++) {
      screens[i].classList.toggle('screen--active', screens[i].id === screenId);
    }
    document.body.classList.toggle('role-client', screenId === 'screen-client');
    document.body.classList.toggle('role-master', screenId === 'screen-master');
    if (screenId !== 'screen-client') {
      backHandler = null;
    }
    syncBackButton();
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
    }, 2800);
  }

  /**
   * Global busy lock during in-flight mutations: blocks nav switching and modal dismissal.
   */
  function setBusy(busy) {
    isSubmitting = Boolean(busy);
    var nav = document.getElementById('master-nav');
    if (nav) {
      nav.classList.toggle('bottom-nav--busy', isSubmitting);
    }
    var closeBtn = document.getElementById('modal-close');
    if (closeBtn) {
      closeBtn.disabled = isSubmitting;
    }
    syncBackButton();
  }

  function isBusy() {
    return isSubmitting;
  }

  function openModal(title, bodyHtml) {
    clearTimeout(modalClearTimer);
    modalClearTimer = null;

    var backdrop = document.getElementById('modal-backdrop');
    var sheet = backdrop ? backdrop.querySelector('.modal-sheet') : null;
    if (sheet) {
      sheet.classList.remove('modal-sheet--dragging');
      sheet.style.transform = '';
      sheet.scrollTop = 0;
    }

    document.getElementById('modal-title').textContent = title || '';
    document.getElementById('modal-body').innerHTML = bodyHtml || '';
    backdrop.classList.add('modal-backdrop--open');
    backdrop.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    haptic.impact('light');
    syncBackButton();
  }

  function closeModal(force) {
    if (isSubmitting && !force) {
      return;
    }
    var backdrop = document.getElementById('modal-backdrop');
    var sheet = backdrop ? backdrop.querySelector('.modal-sheet') : null;
    if (sheet) {
      sheet.classList.remove('modal-sheet--dragging');
      sheet.style.transform = '';
    }
    backdrop.classList.remove('modal-backdrop--open');
    backdrop.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('modal-open');
    syncBackButton();

    clearTimeout(modalClearTimer);
    modalClearTimer = setTimeout(function () {
      modalClearTimer = null;
      if (!backdrop.classList.contains('modal-backdrop--open')) {
        document.getElementById('modal-body').innerHTML = '';
      }
    }, 240);
  }

  /**
   * Enables native swipe-down gesture on modal handle/header without interfering with body scroll.
   */
  function bindModalSwipe() {
    var backdrop = document.getElementById('modal-backdrop');
    var sheet = backdrop ? backdrop.querySelector('.modal-sheet') : null;
    if (!sheet) {
      return;
    }

    var dragging = false;
    var startY = 0;
    var currentDeltaY = 0;

    sheet.addEventListener('touchstart', function (e) {
      if (isSubmitting || !isModalOpen() || !e.touches || e.touches.length !== 1) {
        return;
      }
      var target = e.target;
      var inHeaderOrHandle = Boolean(target.closest('.modal-sheet__handle') || target.closest('.modal-sheet__header'));
      if (!inHeaderOrHandle || target.closest('#modal-close')) {
        return;
      }
      dragging = true;
      startY = e.touches[0].clientY;
      currentDeltaY = 0;
      sheet.classList.add('modal-sheet--dragging');
    }, { passive: true });

    sheet.addEventListener('touchmove', function (e) {
      if (!dragging || !e.touches || e.touches.length !== 1) {
        return;
      }
      var deltaY = e.touches[0].clientY - startY;
      if (deltaY > 0) {
        currentDeltaY = deltaY;
        sheet.style.transform = 'translateY(' + Math.round(deltaY) + 'px)';
        if (e.cancelable) {
          e.preventDefault();
        }
      } else {
        currentDeltaY = 0;
        sheet.style.transform = 'translateY(0px)';
      }
    }, { passive: false });

    function finishDrag() {
      if (!dragging) {
        return;
      }
      dragging = false;
      sheet.classList.remove('modal-sheet--dragging');
      if (currentDeltaY > 80 && !isSubmitting) {
        sheet.style.transform = '';
        haptic.impact('light');
        closeModal(false);
      } else {
        sheet.style.transform = '';
      }
      currentDeltaY = 0;
    }

    sheet.addEventListener('touchend', finishDrag, { passive: true });
    sheet.addEventListener('touchcancel', finishDrag, { passive: true });
  }

  /**
   * Hides bottom-nav on Android/iOS when virtual keyboard is open.
   */
  function bindKeyboardDetection() {
    var baselineHeight = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    var inputFocused = false;
    var focusOutTimer = null;

    function isEditableTarget(el) {
      if (!el || !el.tagName) {
        return false;
      }
      var tag = el.tagName.toUpperCase();
      if (tag === 'TEXTAREA' || tag === 'SELECT') {
        return true;
      }
      if (tag === 'INPUT') {
        var type = String(el.type || 'text').toLowerCase();
        return type !== 'checkbox' && type !== 'radio' && type !== 'button' && type !== 'submit';
      }
      return false;
    }

    function updateKeyboardClass() {
      var vpHeight = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      if (!inputFocused && vpHeight > baselineHeight) {
        baselineHeight = vpHeight;
      }
      var shrunk = (baselineHeight - vpHeight) > 120;
      document.body.classList.toggle('keyboard-open', inputFocused || shrunk);
    }

    document.addEventListener('focusin', function (e) {
      if (isEditableTarget(e.target)) {
        clearTimeout(focusOutTimer);
        inputFocused = true;
        updateKeyboardClass();
      }
    });

    document.addEventListener('focusout', function (e) {
      if (isEditableTarget(e.target)) {
        clearTimeout(focusOutTimer);
        focusOutTimer = setTimeout(function () {
          inputFocused = isEditableTarget(document.activeElement);
          updateKeyboardClass();
        }, 120);
      }
    });

    if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
      window.visualViewport.addEventListener('resize', updateKeyboardClass);
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function openTelegramUrl(url) {
    var tg = state.tg || (window.Telegram && window.Telegram.WebApp);
    if (tg && typeof tg.openTelegramLink === 'function') {
      tg.openTelegramLink(url);
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  /**
   * Opens external web URLs (Yandex Maps, Google Calendar, etc.) via Telegram WebApp openLink.
   */
  function openExternalUrl(url) {
    var tg = state.tg || (window.Telegram && window.Telegram.WebApp);
    if (tg && typeof tg.openLink === 'function') {
      tg.openLink(url);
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
        if (isSubmitting) {
          return;
        }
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
        if (isBootstrapping) {
          return;
        }
        haptic.impact('light');
        bootstrap();
      });
    }

    var closeBtn = document.getElementById('modal-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        closeModal(false);
      });
    }

    var backdrop = document.getElementById('modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', function (e) {
        if (e.target === backdrop) {
          closeModal(false);
        }
      });
    }

    bindModalSwipe();
    bindKeyboardDetection();
  }

  /**
   * Fast single-request bootstrap: resolves role locally from start_param and goes
   * straight to clientBootstrap or masterBootstrap (which both validate initData & return user).
   */
  async function bootstrap() {
    if (isBootstrapping) {
      return;
    }
    isBootstrapping = true;
    var retryBtn = document.getElementById('btn-retry');
    if (retryBtn) {
      retryBtn.disabled = true;
    }

    showScreen('screen-loading');
    document.getElementById('loading-text').textContent = 'Загружаем данные…';

    var hasInitData = Boolean(state.tg && state.tg.initData);
    if (!hasInitData) {
      isBootstrapping = false;
      if (retryBtn) {
        retryBtn.disabled = false;
      }
      showError(
        'Откройте внутри Telegram',
        'Это приложение работает только внутри Telegram. Перейдите в @' + window.APP_CONFIG.BOT_USERNAME + ' и нажмите /start.'
      );
      return;
    }

    try {
      state.startParam = resolveStartParam();
      var clientMatch = /^m_(\d+)$/.exec(state.startParam);

      if (clientMatch) {
        state.role = 'client';
        state.targetMasterId = clientMatch[1];
        var clientRes = await window.ClientModule.init(state.targetMasterId);
        state.user = (clientRes && clientRes.user) || (state.tg.initDataUnsafe && state.tg.initDataUnsafe.user) || null;
        loadDebugConsoleIfNeeded(state.user);
        showScreen('screen-client');
      } else {
        state.role = 'master';
        state.targetMasterId = '';
        var masterRes = await window.MasterModule.init();
        state.user = (masterRes && masterRes.user) || (state.tg.initDataUnsafe && state.tg.initDataUnsafe.user) || null;
        loadDebugConsoleIfNeeded(state.user);
        showScreen('screen-master');
      }
    } catch (err) {
      console.error('[Bootstrap] Failed:', err);
      showError('Ошибка загрузки', err.message || 'Не удалось связаться с сервером.');
    } finally {
      isBootstrapping = false;
      if (retryBtn) {
        retryBtn.disabled = false;
      }
    }
  }


  /**
   * Opens master's own client storefront inside Mini App with native BackButton return.
   */
  async function enterClientPreview(masterId) {
    if (isSubmitting || !window.ClientModule) {
      return;
    }
    var prevRole = state.role;
    setBusy(true);
    try {
      state.role = 'client';
      state.targetMasterId = String(masterId);
      await window.ClientModule.init(state.targetMasterId, {
        previewMode: true,
        onExitPreview: exitClientPreview
      });
      setBusy(false);
      showScreen('screen-client');
      if (typeof window.ClientModule.syncBackButton === 'function') {
        window.ClientModule.syncBackButton();
      }
      window.scrollTo(0, 0);
    } catch (err) {
      state.role = prevRole;
      setBusy(false);
      showToast('Не удалось открыть витрину: ' + (err && err.message ? err.message : 'ошибка'));
    }
  }

  function exitClientPreview() {
    if (isSubmitting) {
      return;
    }
    state.role = 'master';
    state.targetMasterId = '';
    setBackHandler(null);
    showScreen('screen-master');
    haptic.impact('light');
    window.scrollTo(0, 0);
  }

  /**
   * Native Telegram showConfirm wrapper with fallback to in-app confirm modal.
   */
  function showConfirm(message, title, confirmLabel) {
    return new Promise(function (resolve) {
      var tg = state.tg;
      if (tg && typeof tg.showConfirm === 'function') {
        try {
          tg.showConfirm(String(message || 'Вы уверены?'), function (ok) {
            resolve(Boolean(ok));
          });
          return;
        } catch (err) {
          // Fallback to custom modal
        }
      }

      var bodyHtml =
        '<p class="card__text" style="margin-bottom:14px;">' + escapeHtml(message || 'Вы уверены?') + '</p>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--secondary" id="btn-app-confirm-no">Отмена</button>' +
          '<button type="button" class="btn btn--danger" id="btn-app-confirm-yes">' + escapeHtml(confirmLabel || 'Удалить') + '</button>' +
        '</div>';

      openModal(title || 'Подтверждение', bodyHtml);
      var settled = false;
      function done(val) {
        if (settled) {
          return;
        }
        settled = true;
        closeModal(true);
        resolve(val);
      }
      var noBtn = document.getElementById('btn-app-confirm-no');
      var yesBtn = document.getElementById('btn-app-confirm-yes');
      if (noBtn) {
        noBtn.addEventListener('click', function () { done(false); });
      }
      if (yesBtn) {
        yesBtn.addEventListener('click', function () { done(true); });
      }
    });
  }

  window.AppUI = {
    showToast: showToast,
    copyText: copyText,
    openTelegramUrl: openTelegramUrl,
    openExternalUrl: openExternalUrl,
    escapeHtml: escapeHtml,
    openModal: openModal,
    closeModal: closeModal,
    setBusy: setBusy,
    isBusy: isBusy,
    syncBackButton: syncBackButton,
    setBackHandler: setBackHandler,
    enterClientPreview: enterClientPreview,
    exitClientPreview: exitClientPreview,
    showConfirm: showConfirm,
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
