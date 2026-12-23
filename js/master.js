/**
 * Okoshko TMA - Master Cabinet Module
 * Tabs: Bookings (+ Manual add & Client Notes), Schedule (+ Free Windows), Services, Profile.
 */
(function () {
  var SPECIALTY_PRESETS = ['Маникюр', 'Брови', 'Ресницы', 'Шугаринг', 'Барбер'];
  var BUFFER_OPTIONS = [0, 5, 10, 15, 20, 30, 45, 60];
  var DURATION_PRESETS = [30, 45, 60, 90, 120, 150];

  var masterState = {
    master: null,
    services: [],
    schedules: [],
    bookings: [],
    bookedSlots: [],
    clientNotes: {},
    serverToday: '',
    serverTime: '',
    serverClockOffsetMs: 0,
    isSubmitting: false,
    planUsage: null,
    freePlanLimit: 15,
    activeTab: 'bookings',
    bookingFilter: 'upcoming', // 'today' | 'upcoming' | 'history'
    weeklyDraft: [],
    freeWinServiceId: '',
    freeWinStepMin: 60,
    freeWinExpanded: false
  };

  function esc(val) {
    return window.AppUI.escapeHtml(val);
  }

  function ico(name, size) {
    return window.Icons ? window.Icons.get(name, size || 16) : '';
  }

  function getMasterTimezone() {
    return (masterState.master && masterState.master.timezone) ||
      (window.APP_CONFIG && window.APP_CONFIG.TIMEZONE) ||
      'Europe/Moscow';
  }

  function getLiveNow() {
    return window.BookingUtils.getSyncedMoscowNow(
      masterState.serverClockOffsetMs,
      masterState.serverToday,
      masterState.serverTime,
      getMasterTimezone()
    );
  }

  function syncMasterClock(res) {
    if (res && typeof res.server_now_ms === 'number' && !isNaN(res.server_now_ms)) {
      masterState.serverClockOffsetMs = res.server_now_ms - Date.now();
    }
    if (res && res.server_today) {
      masterState.serverToday = res.server_today;
    }
    if (res && res.server_time) {
      masterState.serverTime = res.server_time;
    }
  }

  function isMasterScreenActive() {
    var appState = window.AppUI.getState();
    return appState && appState.role === 'master';
  }

  function beginMasterAction() {
    if (masterState.isSubmitting || window.AppUI.isBusy()) {
      return false;
    }
    masterState.isSubmitting = true;
    window.AppUI.setBusy(true);
    return true;
  }

  function endMasterAction() {
    masterState.isSubmitting = false;
    window.AppUI.setBusy(false);
  }

  function formatPrice(price) {
    return Number(price || 0).toLocaleString('ru-RU') + ' ₽';
  }

  function hasSavedWeeklySchedule() {
    return masterState.schedules.some(function (s) {
      return !s.specific_date && s.day_of_week;
    });
  }

  function getClientNoteKey(booking) {
    if (booking.client_tg_id) {
      return String(booking.client_tg_id);
    }
    var digits = String(booking.client_phone || '').replace(/\D/g, '');
    if (digits.length >= 6) {
      return 'phone_' + digits;
    }
    return 'bkg_' + booking.id;
  }

  async function init() {
    var data = await window.API.masterBootstrap();
    masterState.master = data.master;
    masterState.services = data.services || [];
    masterState.schedules = data.schedules || [];
    masterState.bookings = data.bookings || [];
    masterState.bookedSlots = data.booked_slots || [];
    masterState.clientNotes = data.client_notes || {};
    var masterTz = getMasterTimezone();
    masterState.serverToday = data.server_today || window.BookingUtils.getMoscowNow('', '', masterTz).date;
    masterState.serverTime = data.server_time || window.BookingUtils.getMoscowNow('', '', masterTz).time;
    syncMasterClock(data);
    masterState.isSubmitting = false;
    masterState.planUsage = data.plan_usage || null;
    masterState.freePlanLimit = data.free_plan_limit || 15;
    masterState.weeklyDraft = window.BookingUtils.buildWeeklyScheduleDraft(masterState.schedules);

    var activeServices = masterState.services.filter(function (s) { return s.is_active; });
    masterState.freeWinServiceId = activeServices.length > 0 ? activeServices[0].id : '';

    var profileIncomplete = !masterState.master.specialty || !masterState.master.address;
    if (profileIncomplete) {
      masterState.activeTab = 'profile';
    } else if (masterState.services.length === 0) {
      masterState.activeTab = 'services';
    } else if (!hasSavedWeeklySchedule()) {
      masterState.activeTab = 'schedule';
    } else {
      masterState.activeTab = 'bookings';
    }

    updateHeader();
    syncNavHighlight();
    renderActiveTab();
    return data;
  }

  function updateHeader() {
    var m = masterState.master || {};
    document.getElementById('master-header-title').textContent = m.name || 'Кабинет мастера';
    document.getElementById('master-header-sub').textContent = m.specialty || 'Заполните специализацию в профиле';

    var pu = masterState.planUsage;
    var badgeEl = document.getElementById('master-plan-badge');
    if (pu && pu.is_pro) {
      badgeEl.textContent = 'PRO';
    } else if (pu) {
      badgeEl.textContent = 'Free ' + pu.used_this_month + '/' + pu.monthly_limit;
    } else {
      badgeEl.textContent = m.plan === 'pro' ? 'PRO' : 'Free';
    }
  }

  function syncNavHighlight() {
    var items = document.querySelectorAll('#master-nav .bottom-nav__item');
    for (var i = 0; i < items.length; i++) {
      var tab = items[i].getAttribute('data-tab');
      items[i].classList.toggle('bottom-nav__item--active', tab === masterState.activeTab);
    }
  }

  function setTab(tabName) {
    if (masterState.isSubmitting || window.AppUI.isBusy()) {
      return;
    }
    masterState.activeTab = tabName;
    syncNavHighlight();
    renderActiveTab();
  }

  function renderActiveTab() {
    if (window.AppUI && typeof window.AppUI.setBackHandler === 'function') {
      window.AppUI.setBackHandler(null);
    }
    if (masterState.activeTab === 'bookings') {
      renderBookingsTab();
      return;
    }
    if (masterState.activeTab === 'schedule') {
      renderScheduleTab();
      return;
    }
    if (masterState.activeTab === 'services') {
      renderServicesTab();
      return;
    }
    renderProfileTab();
  }

  /* ========================== BOOKINGS TAB ========================== */

  function splitBookingsByFilter() {
    var today = getLiveNow().date;
    var all = masterState.bookings || [];

    var todayList = all.filter(function (b) {
      return b.date === today && b.status !== 'cancelled';
    }).sort(function (a, b) {
      return a.start_time.localeCompare(b.start_time);
    });

    var upcomingList = all.filter(function (b) {
      return b.date >= today && b.status === 'confirmed';
    }).sort(function (a, b) {
      return (a.date + ' ' + a.start_time).localeCompare(b.date + ' ' + b.start_time);
    });

    var historyList = all.filter(function (b) {
      return b.date < today || b.status === 'cancelled' || b.status === 'completed';
    }).sort(function (a, b) {
      return (b.date + ' ' + b.start_time).localeCompare(a.date + ' ' + a.start_time);
    });

    return { today: todayList, upcoming: upcomingList, history: historyList };
  }

  function renderBookingsTab() {
    var buckets = splitBookingsByFilter();
    var currentList = buckets[masterState.bookingFilter] || [];

    var filterHtml =
      '<div class="segmented segmented--3" id="booking-filters">' +
        '<button type="button" class="segmented__btn' + (masterState.bookingFilter === 'today' ? ' segmented__btn--active' : '') + '" data-bfilter="today">Сегодня (' + buckets.today.length + ')</button>' +
        '<button type="button" class="segmented__btn' + (masterState.bookingFilter === 'upcoming' ? ' segmented__btn--active' : '') + '" data-bfilter="upcoming">Скоро (' + buckets.upcoming.length + ')</button>' +
        '<button type="button" class="segmented__btn' + (masterState.bookingFilter === 'history' ? ' segmented__btn--active' : '') + '" data-bfilter="history">История (' + buckets.history.length + ')</button>' +
      '</div>';

    var listHtml = '';
    if (currentList.length === 0) {
      var emptyMsg = masterState.bookingFilter === 'today'
        ? 'На сегодня активных записей нет.'
        : (masterState.bookingFilter === 'upcoming'
          ? 'Предстоящих записей пока нет. Поделитесь свободными окнами или добавьте запись вручную.'
          : 'История записей пока пуста.');

      listHtml =
        '<div class="card empty-state">' +
          '<div class="empty-medallion">' + ico('calendar-check', 26) + '</div>' +
          '<h3 class="card__title">Пока нет записей</h3>' +
          '<p class="card__text">' + esc(emptyMsg) + '</p>' +
          '<div class="btn-row">' +
            '<button type="button" class="btn btn--primary" id="btn-empty-manual">' + ico('plus', 16) + '<span>Новая запись</span></button>' +
            '<button type="button" class="btn btn--secondary" id="btn-empty-windows">Свободные окна</button>' +
          '</div>' +
        '</div>';
    } else {
      listHtml = '<div class="service-list">' + currentList.map(renderMasterBookingCard).join('') + '</div>';
    }

    var limitBannerHtml = '';
    var pu = masterState.planUsage;
    if (pu && !pu.is_pro && pu.limit_reached) {
      limitBannerHtml =
        '<div class="alert-banner alert-banner--danger">' +
          '<b>Лимит бесплатного тарифа исчерпан (' + esc(pu.used_this_month) + '/' + esc(pu.monthly_limit) + ').</b> ' +
          'Новые онлайн-записи приостановлены до нового месяца. Ручное добавление записей продолжает работать.' +
        '</div>';
    } else if (pu && !pu.is_pro && pu.used_this_month >= Math.max(1, pu.monthly_limit - 3)) {
      limitBannerHtml =
        '<div class="alert-banner alert-banner--warn">' +
          'На бесплатном тарифе использовано <b>' + esc(pu.used_this_month) + ' из ' + esc(pu.monthly_limit) + '</b> онлайн-записей в этом месяце (осталось ' + esc(pu.remaining) + ').' +
        '</div>';
    }

    var container = document.getElementById('master-content');
    container.innerHTML =
      limitBannerHtml +
      '<div class="card">' +
        '<div class="card__header card__header--tight">' +
          '<h2 class="card__title">Записи клиентов</h2>' +
          '<div class="header-actions">' +
            '<button type="button" class="icon-btn" id="btn-refresh-bookings" title="Обновить" aria-label="Обновить">' + ico('refresh', 17) + '</button>' +
            '<button type="button" class="btn btn--primary btn--sm" id="btn-add-manual">' + ico('plus', 15) + '<span>Запись</span></button>' +
          '</div>' +
        '</div>' +
        '<div class="stat-pills stat-pills--row">' +
          '<span class="stat-pill">Сегодня <b>' + buckets.today.length + '</b></span>' +
          '<span class="stat-pill">Предстоящих <b>' + buckets.upcoming.length + '</b></span>' +
        '</div>' +
      '</div>' +
      filterHtml +
      listHtml;

    bindBookingsEvents();
  }

  function renderMasterBookingCard(b) {
    var utils = window.BookingUtils;
    var liveToday = getLiveNow().date;
    var isToday = b.date === liveToday;
    var dateLabel = isToday ? 'Сегодня' : utils.formatShortDate(b.date);
    var status = String(b.status || 'confirmed').toLowerCase();

    var badgeHtml = '<span class="badge badge--compact badge--accent">Подтверждена</span>';
    if (status === 'cancelled') {
      badgeHtml = '<span class="badge badge--compact badge--danger">Отменена</span>';
    } else if (status === 'completed') {
      badgeHtml = '<span class="badge badge--compact badge--muted">Завершена</span>';
    }

    var noteKey = getClientNoteKey(b);
    var noteObj = masterState.clientNotes[noteKey];
    var noteHtml = noteObj && noteObj.note
      ? '<div class="client-note-box client-note-box--compact">' + ico('file-text', 14) + '<span>' + esc(noteObj.note) + '</span></div>'
      : '';

    var contactParts = [
      '<span class="client-chip">' + ico('user', 14) + '<b>' + esc(b.client_name || 'Клиент') + '</b></span>'
    ];
    var safeUsername = utils.sanitizeTgUsername(b.client_username);
    if (safeUsername) {
      contactParts.push(
        '<a href="https://t.me/' + encodeURIComponent(safeUsername) + '" class="inline-link" data-tg-user="' + esc(safeUsername) + '">@' + esc(safeUsername) + '</a>'
      );
    }
    if (b.client_phone) {
      var telHref = utils.formatTelHref(b.client_phone);
      var displayPhone = utils.formatPhone(b.client_phone);
      contactParts.push(
        '<a href="' + esc(telHref) + '" class="inline-link" data-stop-card="1">' + ico('phone', 13) + '<span>' + esc(displayPhone) + '</span></a>'
      );
    }
    if (!b.client_tg_id) {
      contactParts.push('<span class="badge badge--muted">Вручную</span>');
    }

    var reminderTagsHtml = b.client_tg_id && status === 'confirmed' && b.date >= liveToday
      ? '<span class="reminder-tag' + (b.reminded_24h ? ' reminder-tag--sent' : '') + '">' + ico(b.reminded_24h ? 'check' : 'clock', 12) + '<span>24ч</span></span>' +
        '<span class="reminder-tag' + (b.reminded_2h ? ' reminder-tag--sent' : '') + '">' + ico(b.reminded_2h ? 'check' : 'clock', 12) + '<span>2ч</span></span>'
      : '';

    var footerMetaHtml =
      '<div class="booking-card__footer-meta">' +
        badgeHtml +
        reminderTagsHtml +
      '</div>';

    return (
      '<article class="booking-card booking-card--compact' + (status === 'cancelled' ? ' booking-card--muted' : '') + '" data-open-booking="' + esc(b.id) + '">' +
        '<div class="booking-card__head">' +
          '<div class="booking-card__time">' + esc(dateLabel) + ' · ' + esc(b.start_time + '–' + b.end_time) + '</div>' +
          '<button type="button" class="booking-card__more-btn" data-open-booking-btn="' + esc(b.id) + '" aria-label="Действия">' + ico('more-horizontal', 16) + '</button>' +
        '</div>' +
        '<h3 class="booking-card__title">' + esc(b.service_title) + ' · ' + esc(formatPrice(b.price)) + '</h3>' +
        '<div class="booking-card__client">' + contactParts.join('') + '</div>' +
        footerMetaHtml +
        noteHtml +
      '</article>'
    );
  }

  function bindBookingsEvents() {
    document.getElementById('booking-filters').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-bfilter]');
      if (!btn) {
        return;
      }
      window.AppUI.haptic.impact('light');
      masterState.bookingFilter = btn.getAttribute('data-bfilter');
      renderBookingsTab();
    });

    document.getElementById('btn-add-manual').addEventListener('click', openManualBookingModal);

    var emptyManual = document.getElementById('btn-empty-manual');
    if (emptyManual) {
      emptyManual.addEventListener('click', openManualBookingModal);
    }
    var emptyWindows = document.getElementById('btn-empty-windows');
    if (emptyWindows) {
      emptyWindows.addEventListener('click', function () {
        window.AppUI.haptic.impact('light');
        setTab('schedule');
      });
    }

    document.getElementById('btn-refresh-bookings').addEventListener('click', async function (e) {
      if (!beginMasterAction()) {
        return;
      }
      var btn = e.currentTarget;
      window.AppUI.haptic.impact('light');
      btn.disabled = true;
      btn.classList.add('is-spinning');
      try {
        var res = await window.API.masterGetBookings();
        masterState.planUsage = res.plan_usage || masterState.planUsage;
        masterState.bookings = res.bookings || [];
        masterState.bookedSlots = res.booked_slots || [];
        masterState.clientNotes = res.client_notes || {};
        syncMasterClock(res);
        updateHeader();
        endMasterAction();
        if (isMasterScreenActive() && masterState.activeTab === 'bookings') {
          renderBookingsTab();
        }
        window.AppUI.showToast('Список записей обновлён');
      } catch (err) {
        endMasterAction();
        if (btn && btn.isConnected) {
          btn.disabled = false;
          btn.classList.remove('is-spinning');
        }
        window.AppUI.showToast('Ошибка: ' + err.message);
      }
    });

    var container = document.getElementById('master-content');

    var tgLinks = container.querySelectorAll('[data-tg-user]');
    for (var t = 0; t < tgLinks.length; t++) {
      tgLinks[t].addEventListener('click', function (e) {
        var username = e.currentTarget.getAttribute('data-tg-user');
        e.preventDefault();
        e.stopPropagation();
        window.AppUI.haptic.impact('light');
        var cleanU = window.BookingUtils.sanitizeTgUsername(username);
        if (cleanU) { window.AppUI.openTelegramUrl('https://t.me/' + encodeURIComponent(cleanU)); }
      });
    }

    var telLinks = container.querySelectorAll('[data-stop-card]');
    for (var p = 0; p < telLinks.length; p++) {
      telLinks[p].addEventListener('click', function (e) {
        e.stopPropagation();
      });
    }

    var moreBtns = container.querySelectorAll('[data-open-booking-btn]');
    for (var m = 0; m < moreBtns.length; m++) {
      moreBtns[m].addEventListener('click', function (e) {
        e.stopPropagation();
        var id = e.currentTarget.getAttribute('data-open-booking-btn');
        var b = masterState.bookings.find(function (item) { return item.id === id; });
        if (b) {
          openBookingActionsModal(b);
        }
      });
    }

    var cards = container.querySelectorAll('[data-open-booking]');
    for (var c = 0; c < cards.length; c++) {
      cards[c].addEventListener('click', function (e) {
        if (e.target.closest('a')) {
          return;
        }
        var id = e.currentTarget.getAttribute('data-open-booking');
        var b = masterState.bookings.find(function (item) { return item.id === id; });
        if (b) {
          openBookingActionsModal(b);
        }
      });
    }
  }

  function openBookingActionsModal(booking) {
    var utils = window.BookingUtils;
    var status = String(booking.status || 'confirmed').toLowerCase();
    var liveToday = getLiveNow().date;
    var isToday = booking.date === liveToday;
    var safeUsername = utils.sanitizeTgUsername(booking.client_username);
    var dateLabel = isToday ? 'Сегодня' : utils.formatShortDate(booking.date);
    var noteKey = getClientNoteKey(booking);
    var noteObj = masterState.clientNotes[noteKey];
    var displayPhone = booking.client_phone ? utils.formatPhone(booking.client_phone) : '';
    var telHref = booking.client_phone ? utils.formatTelHref(booking.client_phone) : '';

    var summaryClient = [esc(booking.client_name || 'Клиент')];
    if (safeUsername) {
      summaryClient.push('@' + esc(safeUsername));
    }
    if (displayPhone) {
      summaryClient.push(esc(displayPhone));
    }

    var notePreviewHtml = noteObj && noteObj.note
      ? '<div class="client-note-box client-note-box--compact" style="margin-top:4px;">' + ico('file-text', 14) + '<span>' + esc(noteObj.note) + '</span></div>'
      : '';

    var actionsHtml = [];

    actionsHtml.push(
      '<button type="button" class="action-item" id="act-note">' +
        '<span class="action-item__icon">' + ico('file-text', 18) + '</span>' +
        '<span>' + (noteObj ? 'Изменить заметку' : 'Заметка о клиенте') + '</span>' +
      '</button>'
    );

    if (status === 'confirmed') {
      actionsHtml.push(
        '<button type="button" class="action-item action-item--accent" id="act-complete">' +
          '<span class="action-item__icon">' + ico('check', 18) + '</span>' +
          '<span>Завершить визит</span>' +
        '</button>'
      );
    } else if (status === 'cancelled' && booking.date >= liveToday) {
      actionsHtml.push(
        '<button type="button" class="action-item action-item--accent" id="act-restore">' +
          '<span class="action-item__icon">' + ico('rotate-ccw', 18) + '</span>' +
          '<span>Восстановить запись</span>' +
        '</button>'
      );
    }

    if (safeUsername) {
      actionsHtml.push(
        '<button type="button" class="action-item" id="act-tg-msg">' +
          '<span class="action-item__icon">' + ico('message-circle', 18) + '</span>' +
          '<span>Написать клиенту</span>' +
          '<span class="action-item__sub">@' + esc(safeUsername) + '</span>' +
        '</button>'
      );
    }

    if (telHref) {
      actionsHtml.push(
        '<a href="' + esc(telHref) + '" class="action-item">' +
          '<span class="action-item__icon">' + ico('phone', 18) + '</span>' +
          '<span>Позвонить</span>' +
          '<span class="action-item__sub">' + esc(displayPhone) + '</span>' +
        '</a>'
      );
    }

    if (status === 'confirmed') {
      actionsHtml.push('<div class="action-divider"></div>');
      actionsHtml.push(
        '<button type="button" class="action-item action-item--danger" id="act-cancel">' +
          '<span class="action-item__icon">' + ico('x', 18) + '</span>' +
          '<span>Отменить запись</span>' +
        '</button>'
      );
    }

    var bodyHtml =
      '<div class="action-sheet-summary">' +
        '<div class="action-sheet-summary__time">' + esc(dateLabel) + ' · ' + esc(booking.start_time + '–' + booking.end_time) + '</div>' +
        '<div class="action-sheet-summary__title">' + esc(booking.service_title) + ' · ' + esc(formatPrice(booking.price)) + '</div>' +
        '<div class="action-sheet-summary__client">' + summaryClient.map(function (s) { return '<span>' + s + '</span>'; }).join('') + '</div>' +
        notePreviewHtml +
      '</div>' +
      '<div class="action-list">' + actionsHtml.join('') + '</div>';

    window.AppUI.openModal('Управление записью', bodyHtml);

    var noteBtn = document.getElementById('act-note');
    if (noteBtn) {
      noteBtn.addEventListener('click', function () {
        openClientNoteModal(booking);
      });
    }

    var completeBtn = document.getElementById('act-complete');
    if (completeBtn) {
      completeBtn.addEventListener('click', function (e) {
        applyMasterBookingStatus(booking.id, 'completed', e.currentTarget);
      });
    }

    var restoreBtn = document.getElementById('act-restore');
    if (restoreBtn) {
      restoreBtn.addEventListener('click', function (e) {
        applyMasterBookingStatus(booking.id, 'confirmed', e.currentTarget);
      });
    }

    var tgBtn = document.getElementById('act-tg-msg');
    if (tgBtn) {
      tgBtn.addEventListener('click', function () {
        window.AppUI.haptic.impact('light');
        if (safeUsername) { window.AppUI.openTelegramUrl('https://t.me/' + encodeURIComponent(safeUsername)); }
      });
    }

    var cancelBtn = document.getElementById('act-cancel');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', function () {
        openMasterCancelModal(booking);
      });
    }
  }

  async function applyMasterBookingStatus(bookingId, nextStatus, btnEl) {
    if (!beginMasterAction()) {
      return;
    }
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.classList.add('is-loading');
    }
    try {
      var res = await window.API.masterUpdateBookingStatus(bookingId, nextStatus);
      masterState.planUsage = res.plan_usage || masterState.planUsage;
      masterState.bookings = res.bookings || masterState.bookings;
      masterState.bookedSlots = res.booked_slots || masterState.bookedSlots;
      updateHeader();
      endMasterAction();
      window.AppUI.closeModal(true);
      if (isMasterScreenActive() && masterState.activeTab === 'bookings') {
        renderBookingsTab();
      }
      window.AppUI.haptic.notification('success');
      var labels = { completed: 'Запись завершена', cancelled: 'Запись отменена', confirmed: 'Запись восстановлена' };
      window.AppUI.showToast(labels[nextStatus] || 'Статус обновлён');
    } catch (err) {
      endMasterAction();
      if (btnEl && btnEl.isConnected) {
        btnEl.disabled = false;
        btnEl.classList.remove('is-loading');
      }
      window.AppUI.showToast('Ошибка: ' + err.message);
    }
  }

  function openMasterCancelModal(booking) {
    var utils = window.BookingUtils;
    var notifyNote = booking.client_tg_id
      ? 'Клиент получит уведомление об отмене в Telegram, а слот снова станет свободным.'
      : 'Слот снова станет свободным для онлайн-записи.';

    var bodyHtml =
      '<p class="card__text" style="margin-bottom:8px;">Отменить запись клиента <b>' + esc(booking.client_name) + '</b> на <b>' + esc(booking.service_title) + '</b> (' + esc(utils.formatShortDate(booking.date)) + ' в ' + esc(booking.start_time) + ')?</p>' +
      '<p class="form-hint" style="margin-bottom:14px;">' + esc(notifyNote) + '</p>' +
      '<div class="btn-row">' +
        '<button type="button" class="btn btn--secondary" id="btn-keep-m-bkg">Назад</button>' +
        '<button type="button" class="btn btn--danger" id="btn-confirm-m-cancel">Отменить</button>' +
      '</div>';

    window.AppUI.openModal('Отмена записи', bodyHtml);
    document.getElementById('btn-keep-m-bkg').addEventListener('click', window.AppUI.closeModal);
    document.getElementById('btn-confirm-m-cancel').addEventListener('click', function (e) {
      e.currentTarget.textContent = 'Отмена…';
      applyMasterBookingStatus(booking.id, 'cancelled', e.currentTarget);
    });
  }

  function openClientNoteModal(booking) {
    var noteKey = getClientNoteKey(booking);
    var curNote = (masterState.clientNotes[noteKey] && masterState.clientNotes[noteKey].note) || '';

    var bodyHtml =
      '<form id="client-note-form">' +
        '<p class="card__text" style="margin-bottom:12px;">Приватная заметка о клиенте <b>' + esc(booking.client_name) + '</b>. Клиент её не видит.</p>' +
        '<div class="form-group">' +
          '<label class="form-label" for="cn-text">Заметка (предпочтения, формула, аллергия…)</label>' +
          '<textarea class="textarea" id="cn-text" maxlength="500" placeholder="Например: база жёсткая, любит кофе без сахара, форма мягкий квадрат">' + esc(curNote) + '</textarea>' +
          '<span class="form-hint">Оставьте поле пустым и сохраните, чтобы удалить заметку.</span>' +
        '</div>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--secondary" id="btn-cancel-note">Отмена</button>' +
          '<button type="submit" class="btn btn--primary" id="btn-save-note">Сохранить</button>' +
        '</div>' +
      '</form>';

    window.AppUI.openModal('Заметка о клиенте', bodyHtml);
    document.getElementById('btn-cancel-note').addEventListener('click', window.AppUI.closeModal);

    document.getElementById('client-note-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!beginMasterAction()) {
        return;
      }
      var saveBtn = document.getElementById('btn-save-note');
      var cancelBtn = document.getElementById('btn-cancel-note');
      var text = document.getElementById('cn-text').value.trim();

      saveBtn.disabled = true;
      saveBtn.classList.add('is-loading');
      if (cancelBtn) { cancelBtn.disabled = true; }
      saveBtn.textContent = 'Сохранение…';
      try {
        var res = await window.API.masterSaveClientNote(noteKey, text);
        masterState.clientNotes = res.client_notes || {};
        endMasterAction();
        window.AppUI.closeModal(true);
        if (isMasterScreenActive() && masterState.activeTab === 'bookings') {
          renderBookingsTab();
        }
        window.AppUI.haptic.notification('success');
        window.AppUI.showToast(text ? 'Заметка сохранена' : 'Заметка удалена');
      } catch (err) {
        endMasterAction();
        window.AppUI.showToast('Ошибка: ' + err.message);
        if (cancelBtn && cancelBtn.isConnected) { cancelBtn.disabled = false; }
        if (saveBtn && saveBtn.isConnected) {
          saveBtn.disabled = false;
          saveBtn.classList.remove('is-loading');
          saveBtn.textContent = 'Сохранить';
        }
      }
    });
  }

  function openManualBookingModal() {
    var services = masterState.services || [];
    var firstSrv = services.length > 0 ? services[0] : null;
    var defaultTitle = firstSrv ? firstSrv.title : '';
    var defaultPrice = firstSrv ? firstSrv.price : 1500;
    var defaultDur = firstSrv ? firstSrv.duration_min : 60;

    var srvOptions = services.map(function (s) {
      return '<option value="' + esc(s.id) + '">' + esc(s.title) + ' (' + esc(s.duration_min) + ' мин · ' + esc(s.price) + ' ₽)</option>';
    }).join('');
    srvOptions += '<option value="custom">Своя услуга…</option>';

    var formHtml =
      '<form id="manual-booking-form">' +
        '<div class="form-group">' +
          '<label class="form-label" for="mb-service">Услуга</label>' +
          '<select class="select" id="mb-service">' + srvOptions + '</select>' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label" for="mb-title">Название услуги *</label>' +
          '<input class="input" id="mb-title" type="text" maxlength="100" required value="' + esc(defaultTitle) + '" placeholder="Например: Коррекция бровей">' +
        '</div>' +
        '<div class="form-row-2">' +
          '<div class="form-group">' +
            '<label class="form-label" for="mb-price">Цена (₽)</label>' +
            '<input class="input" id="mb-price" type="number" min="0" max="1000000" step="50" value="' + esc(defaultPrice) + '">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="mb-duration">Длительность (мин) *</label>' +
            '<input class="input" id="mb-duration" type="number" min="10" max="600" step="5" required value="' + esc(defaultDur) + '">' +
          '</div>' +
        '</div>' +
        '<div class="form-row-2">' +
          '<div class="form-group">' +
            '<label class="form-label" for="mb-date">Дата *</label>' +
            '<input class="input" id="mb-date" type="date" required value="' + esc(getLiveNow().date) + '">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="mb-time">Время *</label>' +
            '<input class="input" id="mb-time" type="time" required value="12:00">' +
          '</div>' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label" for="mb-name">Имя клиента *</label>' +
          '<input class="input" id="mb-name" type="text" maxlength="80" required placeholder="Например: Марина">' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label" for="mb-phone">Телефон (необязательно)</label>' +
          '<input class="input" id="mb-phone" type="tel" maxlength="32" placeholder="+7 (999) 000-00-00">' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label" for="mb-note">Заметка о клиенте (необязательно)</label>' +
          '<input class="input" id="mb-note" type="text" maxlength="300" placeholder="Пожелания, цвет, особенности…">' +
        '</div>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--secondary" id="btn-cancel-mb">Отмена</button>' +
          '<button type="submit" class="btn btn--primary" id="btn-save-mb">Добавить</button>' +
        '</div>' +
      '</form>';

    window.AppUI.openModal('Новая запись вручную', formHtml);

    document.getElementById('btn-cancel-mb').addEventListener('click', window.AppUI.closeModal);

    document.getElementById('mb-service').addEventListener('change', function (e) {
      var val = e.currentTarget.value;
      var found = services.find(function (s) { return s.id === val; });
      if (found) {
        document.getElementById('mb-title').value = found.title;
        document.getElementById('mb-price').value = found.price;
        document.getElementById('mb-duration').value = found.duration_min;
      } else {
        document.getElementById('mb-title').value = '';
      }
    });

    document.getElementById('manual-booking-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!beginMasterAction()) {
        return;
      }
      var saveBtn = document.getElementById('btn-save-mb');
      var cancelBtn = document.getElementById('btn-cancel-mb');
      var selId = document.getElementById('mb-service').value;
      var payload = {
        service_id: selId === 'custom' ? '' : selId,
        service_title: document.getElementById('mb-title').value.trim(),
        price: Number(document.getElementById('mb-price').value) || 0,
        duration_min: parseInt(document.getElementById('mb-duration').value, 10),
        date: document.getElementById('mb-date').value,
        start_time: document.getElementById('mb-time').value,
        client_name: document.getElementById('mb-name').value.trim(),
        client_phone: document.getElementById('mb-phone').value.trim(),
        note: document.getElementById('mb-note').value.trim()
      };

      saveBtn.disabled = true;
      saveBtn.classList.add('is-loading');
      if (cancelBtn) { cancelBtn.disabled = true; }
      saveBtn.textContent = 'Сохранение…';
      try {
        var res = await window.API.masterCreateManualBooking(payload);
        masterState.planUsage = res.plan_usage || masterState.planUsage;
        masterState.bookings = res.bookings || masterState.bookings;
        masterState.bookedSlots = res.booked_slots || masterState.bookedSlots;
        masterState.clientNotes = res.client_notes || masterState.clientNotes;
        updateHeader();
        masterState.bookingFilter = payload.date === getLiveNow().date ? 'today' : 'upcoming';
        endMasterAction();
        window.AppUI.closeModal(true);
        if (isMasterScreenActive() && masterState.activeTab === 'bookings') {
          renderBookingsTab();
        }
        window.AppUI.haptic.notification('success');
        window.AppUI.showToast('Запись добавлена');
      } catch (err) {
        endMasterAction();
        window.AppUI.showToast('Ошибка: ' + err.message);
        if (cancelBtn && cancelBtn.isConnected) { cancelBtn.disabled = false; }
        if (saveBtn && saveBtn.isConnected) {
          saveBtn.disabled = false;
          saveBtn.classList.remove('is-loading');
          saveBtn.textContent = 'Добавить';
        }
      }
    });
  }

  /* ========================== SCHEDULE TAB ========================== */

  function getSelectedFreeWinService() {
    var active = masterState.services.filter(function (s) { return s.is_active; });
    if (active.length === 0) {
      return null;
    }
    var found = active.find(function (s) { return s.id === masterState.freeWinServiceId; });
    if (found) {
      return found;
    }
    masterState.freeWinServiceId = active[0].id;
    return active[0];
  }

  function renderScheduleTab() {
    var utils = window.BookingUtils;
    var activeServices = masterState.services.filter(function (s) { return s.is_active; });
    var selectedService = getSelectedFreeWinService();
    var scheduleSaved = hasSavedWeeklySchedule();

    var effectiveSchedules = scheduleSaved
      ? masterState.schedules
      : masterState.weeklyDraft.concat(
          masterState.schedules.filter(function (s) { return Boolean(s.specific_date); })
        );

    var freeWin = utils.buildFreeWindowsText({
      master: masterState.master,
      service: selectedService,
      schedules: effectiveSchedules,
      bookings: masterState.bookedSlots,
      daysCount: 7,
      stepMin: masterState.freeWinStepMin,
      serverToday: getLiveNow().date,
      serverTime: getLiveNow().time
    });

    var lineCount = freeWin.text.split('\n').length;
    var isLongPreview = lineCount > 7;
    var previewClass = isLongPreview
      ? (masterState.freeWinExpanded ? 'preview-wrap preview-wrap--expanded' : 'preview-wrap preview-wrap--collapsed')
      : 'preview-wrap';

    var togglePreviewHtml = isLongPreview
      ? '<button type="button" class="preview-toggle' + (masterState.freeWinExpanded ? ' preview-toggle--open' : '') + '" id="btn-toggle-preview">' +
          '<span>' + (masterState.freeWinExpanded ? 'Свернуть текст' : 'Развернуть полностью') + '</span>' +
          ico('chevron-down', 15) +
        '</button>'
      : '';

    var serviceSelectHtml = activeServices.length > 0
      ? '<div class="form-group">' +
          '<label class="form-label" for="fw-service">Расчёт под услугу</label>' +
          '<select class="select" id="fw-service">' +
            activeServices.map(function (s) {
              var sel = selectedService && s.id === selectedService.id ? ' selected' : '';
              return '<option value="' + esc(s.id) + '"' + sel + '>' + esc(s.title) + ' (' + esc(s.duration_min) + ' мин)</option>';
            }).join('') +
          '</select>' +
        '</div>'
      : '<p class="form-hint" style="margin-bottom:8px;">Добавьте услуги во вкладке «Услуги» — пока расчёт идёт по 60 мин.</p>';

    var stepChipsHtml = [60, 30].map(function (step) {
      var active = masterState.freeWinStepMin === step ? ' chip--active' : '';
      var label = step === 60 ? 'Шаг 1 час' : 'Шаг 30 мин';
      return '<button type="button" class="chip' + active + '" data-fw-step="' + step + '">' + label + '</button>';
    }).join('');

    var weekRowsHtml = masterState.weeklyDraft.map(function (d) {
      var dayName = utils.WEEKDAYS_SHORT[d.day_of_week];
      var isWorking = !d.is_day_off;
      var rowClass = isWorking ? '' : ' week-row--off';
      var rightPart = isWorking
        ? '<input type="time" class="input input--time" data-day-start="' + d.day_of_week + '" value="' + esc(d.start_time) + '">' +
          '<span>–</span>' +
          '<input type="time" class="input input--time" data-day-end="' + d.day_of_week + '" value="' + esc(d.end_time) + '">'
        : '<span class="week-row__off-label">Выходной</span>';

      return (
        '<div class="week-row' + rowClass + '" data-day-row="' + d.day_of_week + '">' +
          '<div class="week-row__day">' +
            '<label class="switch">' +
              '<input type="checkbox" data-day-work="' + d.day_of_week + '"' + (isWorking ? ' checked' : '') + '>' +
              '<span class="switch__track"></span>' +
            '</label>' +
            '<span class="week-row__label">' + esc(dayName) + '</span>' +
          '</div>' +
          '<div class="week-row__times">' + rightPart + '</div>' +
        '</div>'
      );
    }).join('');

    var exceptions = masterState.schedules
      .filter(function (s) { return Boolean(s.specific_date) && s.specific_date >= getLiveNow().date; })
      .sort(function (a, b) { return a.specific_date.localeCompare(b.specific_date); });

    var excListHtml = exceptions.length === 0
      ? '<p class="card__text" style="margin-top:8px;">Нет исключений. Здесь можно закрыть отпуск, больничный или задать особые часы на конкретный день.</p>'
      : '<div class="exc-list">' + exceptions.map(function (ex) {
          var detail = ex.is_day_off
            ? 'Выходной день'
            : ('Особые часы: ' + ex.start_time + ' – ' + ex.end_time);
          var badge = ex.is_day_off
            ? '<span class="badge badge--danger">Выходной</span>'
            : '<span class="badge badge--accent">' + esc(ex.start_time + '–' + ex.end_time) + '</span>';
          return (
            '<div class="exc-item">' +
              '<div>' +
                '<div class="exc-item__date">' + esc(utils.formatShortDate(ex.specific_date)) + ' · ' + esc(ex.specific_date) + '</div>' +
                '<div class="exc-item__detail">' + esc(detail) + '</div>' +
              '</div>' +
              '<div style="display:flex;align-items:center;gap:6px;">' +
                badge +
                '<button type="button" class="icon-btn" data-del-exc="' + esc(ex.id) + '" aria-label="Удалить">' + ico('x', 15) + '</button>' +
              '</div>' +
            '</div>'
          );
        }).join('') + '</div>';

    var unsavedHint = scheduleSaved
      ? ''
      : '<p class="form-hint" style="margin-bottom:8px;">Нажмите «Сохранить график», чтобы активировать рабочие дни для клиентов.</p>';

    var container = document.getElementById('master-content');
    container.innerHTML =
      '<div class="card">' +
        '<div class="card__header">' +
          '<h2 class="card__title">Свободные окна (7 дней)</h2>' +
          '<span class="badge badge--accent">Дней: ' + freeWin.daysWithSlots + '</span>' +
        '</div>' +
        serviceSelectHtml +
        '<div class="chip-row" id="fw-step-chips">' + stepChipsHtml + '</div>' +
        '<div class="' + previewClass + '">' +
          '<div class="preview-box" id="fw-preview">' + esc(freeWin.text) + '</div>' +
          togglePreviewHtml +
        '</div>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--primary" id="btn-copy-windows">' + ico('copy', 16) + '<span>Скопировать</span></button>' +
          '<button type="button" class="btn btn--secondary" id="btn-share-windows">' + ico('share', 16) + '<span>Поделиться</span></button>' +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="card__header">' +
          '<h2 class="card__title">Недельный график</h2>' +
          '<button type="button" class="btn btn--secondary btn--sm" id="btn-preset-week">Пн–Пт 10–19</button>' +
        '</div>' +
        unsavedHint +
        '<div class="week-list" id="weekly-list">' + weekRowsHtml + '</div>' +
        '<button type="button" class="btn btn--primary" id="btn-save-weekly">Сохранить график</button>' +
      '</div>' +

      '<div class="card">' +
        '<div class="card__header">' +
          '<h2 class="card__title">Исключения по датам</h2>' +
          '<button type="button" class="btn btn--primary btn--sm" id="btn-add-exc">' + ico('plus', 15) + '<span>Добавить</span></button>' +
        '</div>' +
        excListHtml +
      '</div>';

    bindScheduleEvents(freeWin);
  }

  function bindScheduleEvents(freeWin) {
    var freeWindowsText = freeWin.text;
    var fwSelect = document.getElementById('fw-service');
    if (fwSelect) {
      fwSelect.addEventListener('change', function (e) {
        masterState.freeWinServiceId = e.currentTarget.value;
        renderScheduleTab();
      });
    }

    var togglePreview = document.getElementById('btn-toggle-preview');
    if (togglePreview) {
      togglePreview.addEventListener('click', function () {
        window.AppUI.haptic.impact('light');
        masterState.freeWinExpanded = !masterState.freeWinExpanded;
        renderScheduleTab();
      });
    }

    document.getElementById('fw-step-chips').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-fw-step]');
      if (!chip) {
        return;
      }
      window.AppUI.haptic.impact('light');
      masterState.freeWinStepMin = parseInt(chip.getAttribute('data-fw-step'), 10);
      renderScheduleTab();
    });

    document.getElementById('btn-copy-windows').addEventListener('click', function () {
      window.AppUI.copyText(freeWindowsText);
    });

    document.getElementById('btn-share-windows').addEventListener('click', function () {
      window.AppUI.haptic.impact('light');
      var shareUrl = 'https://t.me/share/url?url=' +
        encodeURIComponent(window.buildMasterBookingLink(masterState.master.tg_id)) +
        '&text=' + encodeURIComponent('\n' + freeWin.bodyWithoutLink);
      window.AppUI.openTelegramUrl(shareUrl);
    });

    var weekList = document.getElementById('weekly-list');
    weekList.addEventListener('change', function (e) {
      var target = e.target;
      var workDay = target.getAttribute('data-day-work');
      if (workDay) {
        window.AppUI.haptic.impact('light');
        var dObj = masterState.weeklyDraft.find(function (d) { return d.day_of_week === Number(workDay); });
        if (dObj) {
          dObj.is_day_off = !target.checked;
          if (!dObj.is_day_off && (!dObj.start_time || !dObj.end_time)) {
            dObj.start_time = '10:00';
            dObj.end_time = '19:00';
          }
          renderScheduleTab();
        }
        return;
      }

      var startDay = target.getAttribute('data-day-start');
      if (startDay) {
        var sObj = masterState.weeklyDraft.find(function (d) { return d.day_of_week === Number(startDay); });
        if (sObj) {
          sObj.start_time = target.value;
        }
        return;
      }

      var endDay = target.getAttribute('data-day-end');
      if (endDay) {
        var eObj = masterState.weeklyDraft.find(function (d) { return d.day_of_week === Number(endDay); });
        if (eObj) {
          eObj.end_time = target.value;
        }
      }
    });

    document.getElementById('btn-preset-week').addEventListener('click', function () {
      window.AppUI.haptic.impact('light');
      masterState.weeklyDraft = [1, 2, 3, 4, 5, 6, 7].map(function (day) {
        return {
          day_of_week: day,
          is_day_off: day >= 6,
          start_time: '10:00',
          end_time: '19:00'
        };
      });
      renderScheduleTab();
      window.AppUI.showToast('Применён шаблон Пн–Пт 10:00–19:00. Нажмите «Сохранить»');
    });

    document.getElementById('btn-save-weekly').addEventListener('click', async function (e) {
      if (!beginMasterAction()) {
        return;
      }
      var btn = e.currentTarget;
      for (var i = 0; i < masterState.weeklyDraft.length; i++) {
        var d = masterState.weeklyDraft[i];
        if (!d.is_day_off && window.BookingUtils.timeToMinutes(d.start_time) >= window.BookingUtils.timeToMinutes(d.end_time)) {
          endMasterAction();
          window.AppUI.showToast('Проверьте время в ' + window.BookingUtils.WEEKDAYS_SHORT[d.day_of_week]);
          return;
        }
      }

      btn.disabled = true;
      btn.classList.add('is-loading');
      btn.textContent = 'Сохранение…';
      try {
        var res = await window.API.masterSaveWeeklySchedule(masterState.weeklyDraft);
        masterState.schedules = res.schedules || [];
        masterState.weeklyDraft = window.BookingUtils.buildWeeklyScheduleDraft(masterState.schedules);
        endMasterAction();
        if (isMasterScreenActive() && masterState.activeTab === 'schedule') {
          renderScheduleTab();
        }
        window.AppUI.haptic.notification('success');
        if (res.conflicts && res.conflicts.length > 0) {
          openScheduleConflictsModal(res.conflicts);
        } else {
          window.AppUI.showToast('Недельный график сохранён');
        }
      } catch (err) {
        endMasterAction();
        window.AppUI.showToast('Ошибка: ' + err.message);
        if (btn && btn.isConnected) {
          btn.disabled = false;
          btn.classList.remove('is-loading');
          btn.textContent = 'Сохранить график';
        }
      }
    });

    document.getElementById('btn-add-exc').addEventListener('click', openExceptionModal);

    var delBtns = document.querySelectorAll('[data-del-exc]');
    for (var k = 0; k < delBtns.length; k++) {
      delBtns[k].addEventListener('click', async function (e) {
        if (!beginMasterAction()) {
          return;
        }
        var btn = e.currentTarget;
        var excId = btn.getAttribute('data-del-exc');
        btn.disabled = true;
        try {
          var res = await window.API.masterDeleteDateException(excId);
          masterState.schedules = res.schedules || [];
          endMasterAction();
          if (isMasterScreenActive() && masterState.activeTab === 'schedule') {
            renderScheduleTab();
          }
          window.AppUI.haptic.notification('success');
          window.AppUI.showToast('Исключение удалено');
        } catch (err) {
          endMasterAction();
          if (btn && btn.isConnected) {
            btn.disabled = false;
          }
          window.AppUI.showToast('Ошибка: ' + err.message);
        }
      });
    }
  }


  function openScheduleConflictsModal(conflicts) {
    if (!Array.isArray(conflicts) || conflicts.length === 0) {
      return;
    }
    var utils = window.BookingUtils;
    var itemsHtml = conflicts.map(function (c) {
      var reasonText = c.reason === 'day_off' ? 'Попадает на выходной' : 'Вне новых часов работы';
      return (
        '<div class="conflict-item">' +
          '<div class="conflict-item__top">' +
            '<span class="conflict-item__time">' + esc(utils.formatShortDate(c.date)) + ' · ' + esc(c.start_time + '–' + c.end_time) + '</span>' +
            '<span class="badge badge--compact badge--danger">' + esc(reasonText) + '</span>' +
          '</div>' +
          '<div class="conflict-item__title">' + esc(c.service_title || 'Запись') + '</div>' +
          '<div class="conflict-item__client">' + esc(c.client_name || 'Клиент') + '</div>' +
        '</div>'
      );
    }).join('');

    var bodyHtml =
      '<p class="card__text" style="margin-bottom:12px;">График сохранён, но у вас уже есть подтверждённые записи, которые попадают на закрытое время (' + esc(conflicts.length) + ' шт.). Свяжитесь с клиентами или перенесите визиты:</p>' +
      '<div class="conflict-list">' + itemsHtml + '</div>' +
      '<div class="btn-row">' +
        '<button type="button" class="btn btn--secondary" id="btn-close-conflicts">Понятно</button>' +
        '<button type="button" class="btn btn--primary" id="btn-conflicts-to-bookings">К записям</button>' +
      '</div>';

    window.AppUI.openModal('Внимание: есть записи', bodyHtml);
    document.getElementById('btn-close-conflicts').addEventListener('click', function () {
      window.AppUI.closeModal(false);
    });
    document.getElementById('btn-conflicts-to-bookings').addEventListener('click', function () {
      window.AppUI.closeModal(true);
      setTab('bookings');
    });
  }

  function openExceptionModal() {
    var liveToday = getLiveNow().date;
    var defaultDate = window.BookingUtils.addDays(liveToday, 1);
    var formHtml =
      '<form id="exc-form">' +
        '<div class="form-group">' +
          '<label class="form-label" for="exc-date">Дата *</label>' +
          '<input class="input" id="exc-date" type="date" required min="' + esc(liveToday) + '" value="' + esc(defaultDate) + '">' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label" for="exc-mode">Тип изменения</label>' +
          '<select class="select" id="exc-mode">' +
            '<option value="off" selected>Выходной день (закрыть запись)</option>' +
            '<option value="custom">Особые часы работы</option>' +
          '</select>' +
        '</div>' +
        '<div class="form-row-2" id="exc-hours-box" style="display:none;margin-bottom:14px;">' +
          '<div class="form-group">' +
            '<label class="form-label" for="exc-start">Начало</label>' +
            '<input class="input" id="exc-start" type="time" value="10:00">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="exc-end">Окончание</label>' +
            '<input class="input" id="exc-end" type="time" value="16:00">' +
          '</div>' +
        '</div>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--secondary" id="btn-cancel-exc">Отмена</button>' +
          '<button type="submit" class="btn btn--primary" id="btn-save-exc">Сохранить</button>' +
        '</div>' +
      '</form>';

    window.AppUI.openModal('Исключение на дату', formHtml);

    document.getElementById('btn-cancel-exc').addEventListener('click', window.AppUI.closeModal);

    document.getElementById('exc-mode').addEventListener('change', function (e) {
      var box = document.getElementById('exc-hours-box');
      box.style.display = e.currentTarget.value === 'custom' ? 'grid' : 'none';
    });

    document.getElementById('exc-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!beginMasterAction()) {
        return;
      }
      var saveBtn = document.getElementById('btn-save-exc');
      var cancelBtn = document.getElementById('btn-cancel-exc');
      var isOff = document.getElementById('exc-mode').value === 'off';
      var payload = {
        specific_date: document.getElementById('exc-date').value,
        is_day_off: isOff,
        start_time: document.getElementById('exc-start').value,
        end_time: document.getElementById('exc-end').value
      };

      saveBtn.disabled = true;
      saveBtn.classList.add('is-loading');
      if (cancelBtn) { cancelBtn.disabled = true; }
      saveBtn.textContent = 'Сохранение…';
      try {
        var res = await window.API.masterSaveDateException(payload);
        masterState.schedules = res.schedules || [];
        endMasterAction();
        window.AppUI.closeModal(true);
        if (isMasterScreenActive() && masterState.activeTab === 'schedule') {
          renderScheduleTab();
        }
        window.AppUI.haptic.notification('success');
        if (res.conflicts && res.conflicts.length > 0) {
          openScheduleConflictsModal(res.conflicts);
        } else {
          window.AppUI.showToast('Исключение сохранено');
        }
      } catch (err) {
        endMasterAction();
        window.AppUI.showToast('Ошибка: ' + err.message);
        if (cancelBtn && cancelBtn.isConnected) { cancelBtn.disabled = false; }
        if (saveBtn && saveBtn.isConnected) {
          saveBtn.disabled = false;
          saveBtn.classList.remove('is-loading');
          saveBtn.textContent = 'Сохранить';
        }
      }
    });
  }

  /* ========================== PROFILE TAB ========================== */

  function renderProfileTab() {
    var m = masterState.master;
    var personalLink = window.buildMasterBookingLink(m.tg_id);

    var chipsHtml = SPECIALTY_PRESETS.map(function (item) {
      var active = m.specialty === item ? ' chip--active' : '';
      return '<button type="button" class="chip' + active + '" data-specialty="' + esc(item) + '">' + esc(item) + '</button>';
    }).join('');

    var bufferOptionsHtml = BUFFER_OPTIONS.map(function (min) {
      var selected = Number(m.buffer_min) === min ? ' selected' : '';
      var label = min === 0 ? 'Без перерыва (0 мин)' : (min + ' мин');
      return '<option value="' + min + '"' + selected + '>' + label + '</option>';
    }).join('');

    var curTz = getMasterTimezone();
    var tzList = (window.APP_CONFIG && window.APP_CONFIG.TIMEZONE_OPTIONS) || [];
    var timezoneOptionsHtml = tzList.map(function (item) {
      var selected = item.value === curTz ? ' selected' : '';
      return '<option value="' + esc(item.value) + '"' + selected + '>' + esc(item.label) + '</option>';
    }).join('');

    var container = document.getElementById('master-content');
    container.innerHTML =
      '<div class="card">' +
        '<div class="card__header">' +
          '<h2 class="card__title">Ссылка для клиентов</h2>' +
          '<span class="badge badge--success">Активна</span>' +
        '</div>' +
        '<p class="card__text">Разместите эту ссылку в шапке профиля, сторис или отправляйте клиентам в мессенджерах.</p>' +
        '<button type="button" class="link-row" id="btn-link-row-copy" title="Скопировать ссылку">' +
          '<span class="link-row__url">' + esc(personalLink) + '</span>' +
          '<span class="link-row__icon">' + ico('copy', 16) + '</span>' +
        '</button>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--primary" id="btn-copy-master-link">' + ico('copy', 16) + '<span>Скопировать</span></button>' +
          '<button type="button" class="btn btn--secondary" id="btn-share-master-link">' + ico('share', 16) + '<span>Поделиться</span></button>' +
        '</div>' +
      '</div>' +

      '<form class="card" id="profile-form">' +
        '<h2 class="card__title">Данные профиля</h2>' +
        '<div class="form-group">' +
          '<label class="form-label" for="prof-name">Имя или название студии *</label>' +
          '<input class="input" id="prof-name" type="text" maxlength="80" required placeholder="Например: Анна · Ногтевая студия" value="' + esc(m.name) + '">' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label" for="prof-specialty">Специализация</label>' +
          '<input class="input" id="prof-specialty" type="text" maxlength="80" placeholder="Маникюр, брови, ресницы…" value="' + esc(m.specialty) + '">' +
          '<div class="chip-row" id="specialty-chips">' + chipsHtml + '</div>' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label" for="prof-address">Адрес приёма</label>' +
          '<input class="input" id="prof-address" type="text" maxlength="160" placeholder="ул. Пушкина, д. 10, каб. 5" value="' + esc(m.address) + '">' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label" for="prof-note">Памятка для клиента</label>' +
          '<textarea class="textarea" id="prof-note" maxlength="500" placeholder="Код домофона, как найти вход, условия переноса записи…">' + esc(m.note_for_clients) + '</textarea>' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label" for="prof-buffer">Перерыв между клиентами</label>' +
          '<select class="select" id="prof-buffer">' + bufferOptionsHtml + '</select>' +
          '<span class="form-hint">Автоматически добавляется к длительности услуги при расчёте свободных окон.</span>' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label" for="prof-timezone">Часовой пояс</label>' +
          '<select class="select" id="prof-timezone">' + timezoneOptionsHtml + '</select>' +
          '<span class="form-hint">В этом времени показываются слоты клиентам и приходят автонапоминания за 24ч и 2ч.</span>' +
        '</div>' +
        '<button type="submit" class="btn btn--primary" id="btn-save-profile">Сохранить профиль</button>' +
      '</form>' +
      renderPlanUsageCard(m);

    bindProfileEvents(personalLink);
  }

  function renderPlanUsageCard(m) {
    var pu = masterState.planUsage || {
      is_pro: m.plan === 'pro',
      used_this_month: 0,
      monthly_limit: masterState.freePlanLimit,
      remaining: masterState.freePlanLimit,
      limit_reached: false,
      plan_until: m.plan_until || ''
    };

    var proBtnHtml =
      '<div class="btn-stack">' +
        '<button type="button" class="btn btn--primary" id="btn-connect-pro">' + ico('sparkles', 16) + '<span>Подключить Pro</span></button>' +
      '</div>';

    if (pu.is_pro) {
      var untilLine = pu.plan_until ? ('Действует до ' + esc(pu.plan_until) + '.') : 'Активен без ограничений по сроку.';
      return (
        '<div class="card">' +
          '<div class="card__header">' +
            '<h2 class="card__title">Тариф и лимит</h2>' +
            '<span class="badge badge--accent">PRO</span>' +
          '</div>' +
          '<p class="card__text">Безлимитные онлайн-записи, автонапоминания за 24ч и 2ч, подпись сервиса скрыта. ' + untilLine + '</p>' +
          '<div class="info-list">' +
            '<div class="info-row"><span class="info-row__label">Онлайн-записей в этом месяце</span><span class="info-row__value">' + esc(pu.used_this_month) + ' (безлимит)</span></div>' +
          '</div>' +
          proBtnHtml +
        '</div>'
      );
    }

    var pct = Math.min(100, Math.round((pu.used_this_month / Math.max(1, pu.monthly_limit)) * 100));
    var fillClass = 'progress-bar__fill';
    if (pu.limit_reached) {
      fillClass += ' progress-bar__fill--full';
    } else if (pu.used_this_month >= Math.max(1, pu.monthly_limit - 3)) {
      fillClass += ' progress-bar__fill--warn';
    }

    return (
      '<div class="card">' +
        '<div class="card__header">' +
          '<h2 class="card__title">Тариф и лимит</h2>' +
          '<span class="badge ' + (pu.limit_reached ? 'badge--danger' : 'badge--accent') + '">Бесплатный</span>' +
        '</div>' +
        '<div class="info-row" style="border-bottom:none;padding-bottom:0;">' +
          '<span class="info-row__label">Онлайн-записи за месяц</span>' +
          '<span class="info-row__value">' + esc(pu.used_this_month) + ' / ' + esc(pu.monthly_limit) + '</span>' +
        '</div>' +
        '<div class="progress-bar"><div class="' + fillClass + '" style="width:' + pct + '%;"></div></div>' +
        '<p class="form-hint">' +
          (pu.limit_reached
            ? 'Лимит на этот месяц исчерпан. Отменённые и ручные записи не расходуют лимит.'
            : ('Осталось ' + esc(pu.remaining) + ' онлайн-записей в этом месяце. Отменённые и ручные записи не расходуют лимит. На экране подтверждения клиента показывается подпись сервиса.')) +
        '</p>' +
        proBtnHtml +
      '</div>'
    );
  }

  function bindProfileEvents(personalLink) {
    var proBtn = document.getElementById('btn-connect-pro');
    if (proBtn) {
      proBtn.addEventListener('click', function () {
        window.AppUI.haptic.impact('light');
        window.AppUI.openTelegramUrl(window.buildSupportLink());
      });
    }

    var linkRowBtn = document.getElementById('btn-link-row-copy');
    if (linkRowBtn) {
      linkRowBtn.addEventListener('click', function () {
        window.AppUI.copyText(personalLink);
      });
    }

    document.getElementById('btn-copy-master-link').addEventListener('click', function () {
      window.AppUI.copyText(personalLink);
    });

    document.getElementById('btn-share-master-link').addEventListener('click', function () {
      window.AppUI.haptic.impact('light');
      var shareText = 'Записаться ко мне онлайн можно по ссылке:';
      var shareUrl = 'https://t.me/share/url?url=' + encodeURIComponent(personalLink) + '&text=' + encodeURIComponent(shareText);
      window.AppUI.openTelegramUrl(shareUrl);
    });

    document.getElementById('specialty-chips').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-specialty]');
      if (!chip) {
        return;
      }
      window.AppUI.haptic.impact('light');
      document.getElementById('prof-specialty').value = chip.getAttribute('data-specialty');
      var all = document.querySelectorAll('#specialty-chips .chip');
      for (var i = 0; i < all.length; i++) {
        all[i].classList.toggle('chip--active', all[i] === chip);
      }
    });

    document.getElementById('profile-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!beginMasterAction()) {
        return;
      }
      var saveBtn = document.getElementById('btn-save-profile');
      var payload = {
        name: document.getElementById('prof-name').value.trim(),
        specialty: document.getElementById('prof-specialty').value.trim(),
        address: document.getElementById('prof-address').value.trim(),
        note_for_clients: document.getElementById('prof-note').value.trim(),
        buffer_min: parseInt(document.getElementById('prof-buffer').value, 10),
        timezone: document.getElementById('prof-timezone').value
      };

      if (!payload.name) {
        endMasterAction();
        window.AppUI.showToast('Укажите имя или название студии');
        return;
      }

      saveBtn.disabled = true;
      saveBtn.classList.add('is-loading');
      saveBtn.textContent = 'Сохранение…';
      try {
        var res = await window.API.masterSaveProfile(payload);
        masterState.master = res.master;
        syncMasterClock(res);
        updateHeader();
        window.AppUI.haptic.notification('success');
        window.AppUI.showToast('Профиль сохранён');
      } catch (err) {
        window.AppUI.showToast('Ошибка: ' + err.message);
      } finally {
        endMasterAction();
        if (saveBtn && saveBtn.isConnected) {
          saveBtn.disabled = false;
          saveBtn.classList.remove('is-loading');
          saveBtn.textContent = 'Сохранить профиль';
        }
      }
    });
  }

  /* ========================== SERVICES TAB ========================== */

  function renderServicesTab() {
    var list = masterState.services;
    var activeCount = list.filter(function (s) { return s.is_active; }).length;
    var hasServices = list.length > 0;

    var headerBtnHtml = hasServices
      ? '<button type="button" class="btn btn--primary btn--sm" id="btn-add-service">' + ico('plus', 15) + '<span>Добавить</span></button>'
      : '';

    var listHtml = !hasServices
      ? '<div class="card empty-state">' +
          '<div class="empty-medallion">' + ico('sparkles', 26) + '</div>' +
          '<h2 class="card__title">Пока нет услуг</h2>' +
          '<p class="card__text">Добавьте услуги с ценой и длительностью, чтобы клиенты могли записываться онлайн.</p>' +
          '<div class="btn-stack">' +
            '<button type="button" class="btn btn--primary" id="btn-empty-add-service">' + ico('plus', 16) + '<span>Добавить услугу</span></button>' +
          '</div>' +
        '</div>'
      : '<div class="service-list">' + list.map(renderServiceCard).join('') + '</div>';

    var container = document.getElementById('master-content');
    container.innerHTML =
      '<div class="card">' +
        '<div class="card__header card__header--tight">' +
          '<div>' +
            '<h2 class="card__title">Мои услуги</h2>' +
            '<p class="card__text tabular">Активных: ' + activeCount + ' из ' + list.length + '</p>' +
          '</div>' +
          headerBtnHtml +
        '</div>' +
      '</div>' +
      listHtml;

    bindServicesEvents();
  }

  function renderServiceCard(srv) {
    var inactiveClass = srv.is_active ? '' : ' service-card--inactive';
    var statusLabel = srv.is_active ? 'Видна клиентам' : 'Скрыта';
    var checkedAttr = srv.is_active ? ' checked' : '';

    return (
      '<article class="service-card' + inactiveClass + '" data-service-id="' + esc(srv.id) + '">' +
        '<div class="service-card__top">' +
          '<div>' +
            '<h3 class="service-card__title">' + esc(srv.title) + '</h3>' +
            '<div class="service-card__meta">' + ico('clock', 14) + '<span>' + esc(srv.duration_min) + ' мин</span></div>' +
          '</div>' +
          '<div class="service-card__price">' + esc(formatPrice(srv.price)) + '</div>' +
        '</div>' +
        '<div class="service-card__actions">' +
          '<label class="switch">' +
            '<input type="checkbox" data-toggle-id="' + esc(srv.id) + '"' + checkedAttr + '>' +
            '<span class="switch__track"></span>' +
            '<span>' + statusLabel + '</span>' +
          '</label>' +
          '<button type="button" class="btn btn--secondary btn--sm" data-edit-id="' + esc(srv.id) + '">Изменить</button>' +
        '</div>' +
      '</article>'
    );
  }

  function bindServicesEvents() {
    var addBtn = document.getElementById('btn-add-service');
    if (addBtn) {
      addBtn.addEventListener('click', function () { openServiceModal(null); });
    }
    var emptyAddBtn = document.getElementById('btn-empty-add-service');
    if (emptyAddBtn) {
      emptyAddBtn.addEventListener('click', function () { openServiceModal(null); });
    }

    var container = document.getElementById('master-content');
    var editBtns = container.querySelectorAll('[data-edit-id]');
    for (var i = 0; i < editBtns.length; i++) {
      editBtns[i].addEventListener('click', function (e) {
        var id = e.currentTarget.getAttribute('data-edit-id');
        var found = masterState.services.find(function (s) { return s.id === id; });
        if (found) {
          openServiceModal(found);
        }
      });
    }

    var toggles = container.querySelectorAll('[data-toggle-id]');
    for (var j = 0; j < toggles.length; j++) {
      toggles[j].addEventListener('change', handleServiceToggle);
    }
  }

  async function handleServiceToggle(e) {
    var checkbox = e.currentTarget;
    var nextActive = checkbox.checked;
    if (!beginMasterAction()) {
      checkbox.checked = !nextActive;
      return;
    }
    var serviceId = checkbox.getAttribute('data-toggle-id');
    window.AppUI.haptic.impact('light');
    checkbox.disabled = true;

    try {
      var res = await window.API.masterToggleService(serviceId, nextActive);
      masterState.services = res.services || masterState.services;
      endMasterAction();
      if (isMasterScreenActive() && masterState.activeTab === 'services') {
        renderServicesTab();
      }
      window.AppUI.showToast(nextActive ? 'Услуга включена' : 'Услуга скрыта');
    } catch (err) {
      endMasterAction();
      if (checkbox && checkbox.isConnected) {
        checkbox.checked = !nextActive;
        checkbox.disabled = false;
      }
      window.AppUI.showToast('Ошибка: ' + err.message);
    }
  }

  function openServiceModal(service) {
    var isEdit = Boolean(service);
    var curTitle = isEdit ? service.title : '';
    var curPrice = isEdit ? service.price : '';
    var curDuration = isEdit ? service.duration_min : 60;
    var curActive = isEdit ? service.is_active : true;

    var durationChipsHtml = DURATION_PRESETS.map(function (min) {
      var active = Number(curDuration) === min ? ' chip--active' : '';
      return '<button type="button" class="chip' + active + '" data-dur="' + min + '">' + min + ' мин</button>';
    }).join('');

    var formHtml =
      '<form id="service-form">' +
        '<div class="form-group">' +
          '<label class="form-label" for="srv-title">Название услуги *</label>' +
          '<input class="input" id="srv-title" type="text" maxlength="100" required placeholder="Например: Маникюр с покрытием" value="' + esc(curTitle) + '">' +
        '</div>' +
        '<div class="form-row-2">' +
          '<div class="form-group">' +
            '<label class="form-label" for="srv-price">Цена (₽) *</label>' +
            '<input class="input" id="srv-price" type="number" min="0" max="1000000" step="50" required placeholder="1500" value="' + esc(curPrice) + '">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="srv-duration">Длительность (мин) *</label>' +
            '<input class="input" id="srv-duration" type="number" min="10" max="600" step="5" required value="' + esc(curDuration) + '">' +
          '</div>' +
        '</div>' +
        '<div class="form-group">' +
          '<div class="chip-row" id="duration-chips">' + durationChipsHtml + '</div>' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="switch">' +
            '<input type="checkbox" id="srv-active"' + (curActive ? ' checked' : '') + '>' +
            '<span class="switch__track"></span>' +
            '<span>Показывать услугу клиентам</span>' +
          '</label>' +
        '</div>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--secondary" id="btn-cancel-service">Отмена</button>' +
          '<button type="submit" class="btn btn--primary" id="btn-save-service">Сохранить</button>' +
        '</div>' +
      '</form>';

    window.AppUI.openModal(isEdit ? 'Редактировать услугу' : 'Новая услуга', formHtml);

    document.getElementById('btn-cancel-service').addEventListener('click', window.AppUI.closeModal);

    document.getElementById('duration-chips').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-dur]');
      if (!chip) {
        return;
      }
      window.AppUI.haptic.impact('light');
      document.getElementById('srv-duration').value = chip.getAttribute('data-dur');
      var all = document.querySelectorAll('#duration-chips .chip');
      for (var i = 0; i < all.length; i++) {
        all[i].classList.toggle('chip--active', all[i] === chip);
      }
    });

    document.getElementById('service-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!beginMasterAction()) {
        return;
      }
      var saveBtn = document.getElementById('btn-save-service');
      var cancelBtn = document.getElementById('btn-cancel-service');
      var payload = {
        id: isEdit ? service.id : '',
        title: document.getElementById('srv-title').value.trim(),
        price: Number(document.getElementById('srv-price').value),
        duration_min: parseInt(document.getElementById('srv-duration').value, 10),
        is_active: document.getElementById('srv-active').checked
      };

      saveBtn.disabled = true;
      saveBtn.classList.add('is-loading');
      if (cancelBtn) { cancelBtn.disabled = true; }
      saveBtn.textContent = 'Сохранение…';
      try {
        var res = await window.API.masterSaveService(payload);
        masterState.services = res.services || [];
        endMasterAction();
        window.AppUI.closeModal(true);
        if (isMasterScreenActive() && masterState.activeTab === 'services') {
          renderServicesTab();
        }
        window.AppUI.haptic.notification('success');
        window.AppUI.showToast(isEdit ? 'Услуга обновлена' : 'Услуга добавлена');
      } catch (err) {
        endMasterAction();
        window.AppUI.showToast('Ошибка: ' + err.message);
        if (cancelBtn && cancelBtn.isConnected) { cancelBtn.disabled = false; }
        if (saveBtn && saveBtn.isConnected) {
          saveBtn.disabled = false;
          saveBtn.classList.remove('is-loading');
          saveBtn.textContent = 'Сохранить';
        }
      }
    });
  }

  window.MasterModule = {
    init: init,
    setTab: setTab
  };
})();
