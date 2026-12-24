/**
 * Okoshko TMA - Client Booking Storefront Module (v1.2.4)
 * Flow: Service -> Date & Slot (+ Confirm bar) -> Contact Info -> Confirmation (+ Map/Calendar) + My Bookings.
 */
(function () {
  var DEFAULT_DAYS_AHEAD = 30;
  var DEFAULT_MIN_LEAD_MIN = 30;
  var DEFAULT_CANCEL_LEAD_MIN = 60;
  var SERVICE_SEARCH_THRESHOLD = 6;
  var NOTE_COLLAPSE_CHARS = 110;
  var STORAGE_CONTACT_KEY = 'bb_client_contact_v1';

  var clientState = {
    masterId: '',
    user: null,
    master: null,
    services: [],
    schedules: [],
    bookedSlots: [],
    myBookings: [],
    showViralBadge: true,
    bookingLimitReached: false,
    minLeadMin: DEFAULT_MIN_LEAD_MIN,
    minCancelLeadMin: DEFAULT_CANCEL_LEAD_MIN,
    daysAhead: DEFAULT_DAYS_AHEAD,
    serverToday: '',
    serverTime: '',
    serverClockOffsetMs: 0,
    activeTab: 'book', // 'book' | 'my'
    step: 1,           // 1: service, 2: date/slot, 3: contacts, 4: confirmed
    selectedService: null,
    selectedDate: '',
    selectedTime: '',
    pendingIdempotencyKey: '',
    lastBooking: null,
    serviceSearchQuery: '',
    noteExpanded: false,
    previewMode: false,
    onExitPreview: null,
    isSubmitting: false
  };

  function esc(val) {
    return window.AppUI.escapeHtml(val);
  }

  function ico(name, size) {
    return window.Icons ? window.Icons.get(name, size || 16) : '';
  }

  function getMasterTimezone() {
    return (clientState.master && clientState.master.timezone) ||
      (window.APP_CONFIG && window.APP_CONFIG.TIMEZONE) ||
      'Europe/Moscow';
  }

  function getMasterUsername() {
    var raw = clientState.master && clientState.master.tg_username ? clientState.master.tg_username : '';
    return window.BookingUtils.sanitizeTgUsername(raw);
  }

  function getDeviceTimezone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch (err) {
      return '';
    }
  }

  function getLiveNow() {
    return window.BookingUtils.getSyncedMoscowNow(
      clientState.serverClockOffsetMs,
      clientState.serverToday,
      clientState.serverTime,
      getMasterTimezone()
    );
  }

  function isClientScreenActive() {
    var appState = window.AppUI.getState();
    return appState && appState.role === 'client';
  }

  function loadSavedContact() {
    try {
      var raw = localStorage.getItem(STORAGE_CONTACT_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (err) {
      return {};
    }
  }

  function saveContact(name, phone) {
    try {
      localStorage.setItem(STORAGE_CONTACT_KEY, JSON.stringify({ name: name, phone: phone }));
    } catch (err) {
      // Ignore storage quota errors
    }
  }

  function getActiveMyBookingsCount() {
    var now = getLiveNow();
    return clientState.myBookings.filter(function (b) {
      if (b.status !== 'confirmed') {
        return false;
      }
      return window.BookingUtils.getMinutesUntilVisit(b.date, b.start_time, now) > 0;
    }).length;
  }

  function syncClockFromResponse(res) {
    if (res && typeof res.server_now_ms === 'number' && !isNaN(res.server_now_ms)) {
      clientState.serverClockOffsetMs = res.server_now_ms - Date.now();
    }
    if (res && res.server_today) {
      clientState.serverToday = res.server_today;
    }
    if (res && res.server_time) {
      clientState.serverTime = res.server_time;
    }
  }

  function buildYandexMapsUrl(address) {
    return 'https://yandex.ru/maps/?text=' + encodeURIComponent(String(address || '').trim());
  }

  function buildGoogleCalendarUrl(booking, master) {
    var dateCompact = String(booking.date || '').replace(/-/g, '');
    var startCompact = String(booking.start_time || '09:00').replace(':', '') + '00';
    var endCompact = String(booking.end_time || '10:00').replace(':', '') + '00';
    var title = (booking.service_title || 'Запись') + (master && master.name ? (' — ' + master.name) : '');
    var detailsParts = [];
    if (master && master.name) {
      detailsParts.push('Мастер: ' + master.name);
    }
    if (booking.price) {
      detailsParts.push('Стоимость: ' + window.BookingUtils.formatPrice(booking.price));
    }
    if (master && master.note_for_clients) {
      detailsParts.push('Памятка: ' + master.note_for_clients);
    }

    var params = [
      'action=TEMPLATE',
      'text=' + encodeURIComponent(title),
      'dates=' + encodeURIComponent(dateCompact + 'T' + startCompact + '/' + dateCompact + 'T' + endCompact),
      'ctz=' + encodeURIComponent(getMasterTimezone())
    ];
    if (master && master.address) {
      params.push('location=' + encodeURIComponent(master.address));
    }
    if (detailsParts.length > 0) {
      params.push('details=' + encodeURIComponent(detailsParts.join('\n')));
    }
    return 'https://calendar.google.com/calendar/render?' + params.join('&');
  }

  /**
   * Soft live Russian phone mask: formats typed digits into "+7 (999) 123-45-67"
   * while allowing smooth backspace and pasting 8.../7.../9... numbers.
   */
  function applySoftPhoneMask(rawValue) {
    var digits = String(rawValue || '').replace(/\D/g, '');
    if (!digits) {
      return '';
    }
    if (digits.charAt(0) === '8' || digits.charAt(0) === '7') {
      digits = digits.slice(1);
    }
    digits = digits.slice(0, 10);
    if (digits.length === 0) {
      return '+7';
    }
    var out = '+7 (' + digits.slice(0, 3);
    if (digits.length >= 3) {
      out += ')';
    }
    if (digits.length > 3) {
      out += ' ' + digits.slice(3, 6);
    }
    if (digits.length > 6) {
      out += '-' + digits.slice(6, 8);
    }
    if (digits.length > 8) {
      out += '-' + digits.slice(8, 10);
    }
    return out;
  }

  async function init(masterId, options) {
    var opts = options || {};
    clientState.masterId = String(masterId);
    clientState.previewMode = Boolean(opts.previewMode);
    clientState.onExitPreview = typeof opts.onExitPreview === 'function' ? opts.onExitPreview : null;

    var res = await window.API.clientBootstrap(clientState.masterId);
    applyBootstrapData(res);
    clientState.activeTab = 'book';
    clientState.step = 1;
    clientState.selectedService = null;
    clientState.selectedDate = '';
    clientState.selectedTime = '';
    clientState.pendingIdempotencyKey = '';
    clientState.lastBooking = null;
    clientState.serviceSearchQuery = '';
    clientState.noteExpanded = false;
    clientState.isSubmitting = false;

    updateHeader();
    render();
    return res;
  }

  function applyBootstrapData(res) {
    if (res.user) {
      clientState.user = res.user;
    }
    clientState.master = res.master;
    clientState.services = res.services || [];
    clientState.schedules = res.schedules || [];
    clientState.bookedSlots = res.booked_slots || [];
    clientState.myBookings = res.my_bookings || [];
    clientState.showViralBadge = typeof res.show_viral_badge === 'boolean' ? res.show_viral_badge : true;
    clientState.bookingLimitReached = Boolean(res.booking_limit_reached);
    clientState.minLeadMin = typeof res.min_lead_min === 'number' ? res.min_lead_min : DEFAULT_MIN_LEAD_MIN;
    var maxDays = Number(res.max_booking_days_ahead) || DEFAULT_DAYS_AHEAD;
    clientState.daysAhead = Math.max(1, Math.min(30, maxDays));
    syncClockFromResponse(res);
  }

  function updateHeader() {
    var m = clientState.master || {};
    var displayName = String(m.name || 'Онлайн-запись').trim();
    document.getElementById('client-header-title').textContent = displayName;
    document.getElementById('client-header-sub').textContent = m.specialty ? m.specialty : 'Онлайн-запись';

    var avatarEl = document.getElementById('client-header-avatar');
    if (avatarEl) {
      var initial = displayName ? displayName.charAt(0).toUpperCase() : 'О';
      avatarEl.textContent = initial;
    }

    // No noisy green "Онлайн" badge: show only neutral "Пауза" when booking limit is reached
    var badgeEl = document.getElementById('client-header-badge');
    if (badgeEl) {
      if (clientState.bookingLimitReached) {
        badgeEl.textContent = 'Пауза';
        badgeEl.className = 'badge badge--muted';
        badgeEl.hidden = false;
      } else {
        badgeEl.hidden = true;
      }
    }
  }

  function syncClientBackButton() {
    if (!window.AppUI || typeof window.AppUI.setBackHandler !== 'function') {
      return;
    }
    if (clientState.activeTab === 'book' && (clientState.step === 2 || clientState.step === 3)) {
      window.AppUI.setBackHandler(function () {
        if (clientState.isSubmitting || window.AppUI.isBusy()) {
          return;
        }
        window.AppUI.haptic.impact('light');
        clientState.pendingIdempotencyKey = '';
        if (clientState.step === 3) {
          clientState.step = 2;
        } else {
          clientState.step = 1;
          clientState.selectedTime = '';
        }
        render();
      });
      return;
    }
    if (clientState.previewMode && typeof clientState.onExitPreview === 'function') {
      window.AppUI.setBackHandler(function () {
        if (clientState.isSubmitting || window.AppUI.isBusy()) {
          return;
        }
        clientState.onExitPreview();
      });
      return;
    }
    window.AppUI.setBackHandler(null);
  }

  function render() {
    if (!isClientScreenActive()) {
      return;
    }
    if (clientState.myBookings.length === 0 && clientState.activeTab === 'my') {
      clientState.activeTab = 'book';
    }

    updateHeader();
    syncClientBackButton();

    var container = document.getElementById('client-content');
    var hasAnyBookings = clientState.myBookings.length > 0;
    var activeCount = getActiveMyBookingsCount();
    var myLabel = activeCount > 0 ? ('Мои записи (' + activeCount + ')') : 'Мои записи';

    var navHtml = hasAnyBookings
      ? '<div class="segmented" id="client-tabs">' +
          '<button type="button" class="segmented__btn' + (clientState.activeTab === 'book' ? ' segmented__btn--active' : '') + '" data-ctab="book">Записаться</button>' +
          '<button type="button" class="segmented__btn' + (clientState.activeTab === 'my' ? ' segmented__btn--active' : '') + '" data-ctab="my">' + esc(myLabel) + '</button>' +
        '</div>'
      : '';

    var previewBannerHtml = clientState.previewMode
      ? '<div class="preview-mode-bar">' +
          '<span class="preview-mode-bar__label">' + ico('eye', 14) + '<span>Предпросмотр витрины</span></span>' +
          '<button type="button" class="btn btn--secondary btn--sm" id="btn-exit-client-preview">' + ico('arrow-left', 14) + '<span>Вернуться в кабинет</span></button>' +
        '</div>'
      : '';

    var bodyHtml = clientState.activeTab === 'my' ? renderMyBookingsHtml() : renderBookingWizardHtml();
    container.innerHTML = previewBannerHtml + navHtml + bodyHtml;

    var exitPreviewBtn = document.getElementById('btn-exit-client-preview');
    if (exitPreviewBtn && typeof clientState.onExitPreview === 'function') {
      exitPreviewBtn.addEventListener('click', function () {
        if (clientState.isSubmitting || window.AppUI.isBusy()) {
          return;
        }
        clientState.onExitPreview();
      });
    }

    if (hasAnyBookings) {
      bindTabEvents();
    }
    if (clientState.activeTab === 'my') {
      bindMyBookingsEvents();
    } else {
      bindWizardEvents();
    }
  }

  function bindTabEvents() {
    var tabsEl = document.getElementById('client-tabs');
    if (!tabsEl) {
      return;
    }
    tabsEl.addEventListener('click', function (e) {
      if (clientState.isSubmitting || window.AppUI.isBusy()) {
        return;
      }
      var btn = e.target.closest('[data-ctab]');
      if (!btn) {
        return;
      }
      window.AppUI.haptic.impact('light');
      clientState.activeTab = btn.getAttribute('data-ctab');
      render();
    });
  }

  /* ========================= WIZARD HTML ========================= */

  function renderMasterNoteCard() {
    var m = clientState.master || {};
    var masterUsername = getMasterUsername();
    var hasAddress = Boolean(m.address);
    var hasNote = Boolean(m.note_for_clients);

    if (!hasAddress && !hasNote && !masterUsername) {
      return '';
    }

    var addressHtml = '';
    if (hasAddress) {
      addressHtml =
        '<div class="address-block">' +
          '<div class="meta-line">' +
            '<span class="meta-line__icon">' + ico('map-pin', 15) + '</span>' +
            '<span class="meta-line__text">' + esc(m.address) + '</span>' +
          '</div>' +
          '<div class="mini-actions">' +
            '<button type="button" class="mini-action-btn" data-copy-address="1">' + ico('copy', 13) + '<span>Скопировать</span></button>' +
            '<button type="button" class="mini-action-btn" data-open-map="1">' + ico('external-link', 13) + '<span>На карте</span></button>' +
            (masterUsername
              ? '<button type="button" class="mini-action-btn mini-action-btn--accent" data-contact-master="1">' + ico('message-circle', 13) + '<span>Написать мастеру</span></button>'
              : '') +
          '</div>' +
        '</div>';
    } else if (masterUsername) {
      addressHtml =
        '<div class="mini-actions">' +
          '<button type="button" class="mini-action-btn mini-action-btn--accent" data-contact-master="1">' + ico('message-circle', 13) + '<span>Написать мастеру</span></button>' +
        '</div>';
    }

    var noteHtml = '';
    if (hasNote) {
      var noteText = String(m.note_for_clients || '');
      var lineBreaks = (noteText.match(/\n/g) || []).length;
      var isLongNote = noteText.length > NOTE_COLLAPSE_CHARS || lineBreaks >= 2;
      var clampClass = isLongNote && !clientState.noteExpanded ? ' note-collapsible__text--clamped' : '';
      noteHtml =
        '<div class="meta-line">' +
          '<span class="meta-line__icon">' + ico('file-text', 15) + '</span>' +
          '<div style="min-width:0;flex:1;">' +
            '<div class="note-collapsible__text' + clampClass + '">' + esc(noteText) + '</div>' +
            (isLongNote
              ? '<button type="button" class="note-toggle-btn" id="btn-toggle-master-note">' +
                  (clientState.noteExpanded ? 'Свернуть' : 'Развернуть') +
                '</button>'
              : '') +
          '</div>' +
        '</div>';
    }

    return '<div class="card master-info-card">' + addressHtml + noteHtml + '</div>';
  }

  function renderStepperHtml() {
    // Show compact progress only on Steps 2 and 3 (keep Step 1 first screen uncluttered)
    if (clientState.step !== 2 && clientState.step !== 3) {
      return '';
    }
    var steps = [
      { n: 1, title: 'Услуга' },
      { n: 2, title: 'Время' },
      { n: 3, title: 'Контакты' }
    ];
    return (
      '<div class="stepper" id="client-stepper">' +
        steps.map(function (s) {
          if (clientState.step > s.n) {
            return (
              '<button type="button" class="stepper__item stepper__item--done" data-goto-step="' + s.n + '">' +
                ico('check', 13) +
                '<span>' + s.title + '</span>' +
              '</button>'
            );
          }
          if (clientState.step === s.n) {
            return '<div class="stepper__item stepper__item--active">' + s.n + '. ' + s.title + '</div>';
          }
          return '<div class="stepper__item stepper__item--future">' + s.n + '. ' + s.title + '</div>';
        }).join('') +
      '</div>'
    );
  }

  function renderViralSignatureHtml() {
    if (!clientState.showViralBadge) {
      return '';
    }
    var viralUrl = window.buildViralMasterLink();
    var brand = (window.APP_CONFIG && window.APP_CONFIG.BRAND_NAME) || 'Окошко';
    return (
      '<a href="' + esc(viralUrl) + '" class="viral-signature" id="viral-master-link">' +
        ico('sparkles', 13) +
        '<span>Онлайн-запись на ' + esc(brand) + ' · <span class="viral-signature__cta">Подключить себе</span></span>' +
      '</a>'
    );
  }

  function renderBookingWizardHtml() {
    if (clientState.step === 4) {
      return renderStep4ConfirmedHtml();
    }
    if (clientState.bookingLimitReached) {
      var masterUsername = getMasterUsername();
      return (
        renderMasterNoteCard() +
        '<div class="card empty-state">' +
          '<div class="empty-medallion empty-medallion--muted">' + ico('pause', 26) + '</div>' +
          '<h2 class="card__title">Онлайн-запись временно на паузе</h2>' +
          '<p class="card__text">Мастер достиг лимита онлайн-записей на этот месяц. Напишите мастеру напрямую, чтобы подобрать свободное окошко.</p>' +
          (masterUsername
            ? '<div class="btn-stack">' +
                '<button type="button" class="btn btn--primary" data-contact-master="1">' + ico('message-circle', 16) + '<span>Написать мастеру</span></button>' +
              '</div>'
            : '') +
        '</div>' +
        renderViralSignatureHtml()
      );
    }
    if (clientState.step === 1) {
      return renderStep1ServicesHtml();
    }
    if (clientState.step === 2) {
      return renderStep2DateSlotHtml();
    }
    return renderStep3ContactsHtml();
  }

  function renderServiceItemsHtml(services, queryStr) {
    var q = String(queryStr || '').trim().toLowerCase();
    var filtered = q
      ? services.filter(function (srv) {
          return String(srv.title || '').toLowerCase().indexOf(q) !== -1;
        })
      : services;

    if (filtered.length === 0) {
      return (
        '<div class="card empty-state">' +
          '<div class="empty-medallion empty-medallion--muted">' + ico('search', 24) + '</div>' +
          '<h3 class="card__title">Ничего не найдено</h3>' +
          '<p class="card__text">Попробуйте другое слово или очистите поиск.</p>' +
        '</div>'
      );
    }

    return filtered.map(function (srv) {
      return (
        '<button type="button" class="pick-card" data-pick-service="' + esc(srv.id) + '">' +
          '<div>' +
            '<div class="pick-card__title">' + esc(srv.title) + '</div>' +
            '<div class="pick-card__meta">' + ico('clock', 14) + '<span>' + esc(srv.duration_min) + ' мин</span></div>' +
          '</div>' +
          '<div class="pick-card__right">' +
            '<div class="pick-card__price">' + esc(window.BookingUtils.formatPrice(srv.price)) + '</div>' +
            '<div class="pick-card__arrow"><span>Выбрать</span>' + ico('chevron-right', 14) + '</div>' +
          '</div>' +
        '</button>'
      );
    }).join('');
  }

  function renderStep1ServicesHtml() {
    var services = clientState.services;
    if (services.length === 0) {
      return (
        renderMasterNoteCard() +
        '<div class="card empty-state">' +
          '<div class="empty-medallion">' + ico('sparkles', 26) + '</div>' +
          '<h2 class="card__title">Услуги ещё не добавлены</h2>' +
          '<p class="card__text">Мастер пока настраивает свой прайс-лист. Загляните чуть позже.</p>' +
        '</div>'
      );
    }

    var searchHtml = services.length > SERVICE_SEARCH_THRESHOLD
      ? '<div class="search-box">' +
          '<span class="search-box__icon">' + ico('search', 16) + '</span>' +
          '<input class="input search-box__input" id="client-service-search" type="search" placeholder="Поиск услуги…" value="' + esc(clientState.serviceSearchQuery) + '" autocomplete="off">' +
          '<button type="button" class="search-box__clear" id="client-service-search-clear" aria-label="Очистить"' + (clientState.serviceSearchQuery ? '' : ' hidden') + '>' + ico('x', 14) + '</button>' +
        '</div>'
      : '';

    return (
      renderMasterNoteCard() +
      searchHtml +
      '<div class="service-list" id="client-services-list">' +
        renderServiceItemsHtml(services, clientState.serviceSearchQuery) +
      '</div>'
    );
  }

  function computeAvailableDates() {
    var utils = window.BookingUtils;
    var srv = clientState.selectedService;
    var bufferMin = Number(clientState.master.buffer_min) || 0;
    var liveNow = getLiveNow();
    var dates = [];

    for (var i = 0; i < clientState.daysAhead; i++) {
      var dateStr = utils.addDays(liveNow.date, i);
      var slots = utils.generateFreeSlots({
        dateStr: dateStr,
        durationMin: srv.duration_min,
        bufferMin: bufferMin,
        stepMin: 30,
        minLeadMin: clientState.minLeadMin,
        timeZone: getMasterTimezone(),
        schedules: clientState.schedules,
        bookings: clientState.bookedSlots,
        nowDateStr: liveNow.date,
        nowTimeStr: liveNow.time
      });
      dates.push({
        dateStr: dateStr,
        parts: utils.getDateParts(dateStr),
        slots: slots
      });
    }
    return dates;
  }

  function renderStep2DateSlotHtml() {
    var srv = clientState.selectedService;
    var utils = window.BookingUtils;
    var dateEntries = computeAvailableDates();

    var curEntry = dateEntries.find(function (d) {
      return d.dateStr === clientState.selectedDate && d.slots.length > 0;
    });
    if (!curEntry) {
      curEntry = dateEntries.find(function (d) { return d.slots.length > 0; }) || null;
      clientState.selectedDate = curEntry ? curEntry.dateStr : '';
      clientState.selectedTime = '';
    } else if (clientState.selectedTime && curEntry.slots.indexOf(clientState.selectedTime) === -1) {
      clientState.selectedTime = '';
    }

    var pillsHtml = dateEntries.map(function (entry) {
      var hasSlots = entry.slots.length > 0;
      var cls = 'date-pill';
      if (!hasSlots) {
        cls += ' date-pill--disabled';
      } else if (entry.dateStr === clientState.selectedDate) {
        cls += ' date-pill--selected';
      }
      return (
        '<button type="button" class="' + cls + '" data-pick-date="' + esc(entry.dateStr) + '"' + (hasSlots ? '' : ' disabled') + '>' +
          '<span class="date-pill__dow">' + esc(entry.parts.dowShort) + '</span>' +
          '<span class="date-pill__num">' + esc(entry.parts.dayNum) + '</span>' +
          '<span class="date-pill__month">' + esc(entry.parts.monthShort) + '</span>' +
          '<span class="date-pill__dot" aria-hidden="true"></span>' +
        '</button>'
      );
    }).join('');

    var slotsBlock = '';
    if (!curEntry) {
      var noScheduleHint = clientState.schedules.length === 0
        ? 'Мастер ещё не настроил рабочий график.'
        : ('На ближайшие ' + clientState.daysAhead + ' дней для этой услуги свободного времени нет.');
      slotsBlock =
        '<div class="empty-state">' +
          '<div class="empty-medallion">' + ico('calendar-clock', 26) + '</div>' +
          '<h3 class="card__title">Нет свободных окон</h3>' +
          '<p class="card__text">' + esc(noScheduleHint) + '</p>' +
        '</div>';
    } else {
      var confirmBarHtml = '';
      if (clientState.selectedTime) {
        var endTime = utils.minutesToTime(utils.timeToMinutes(clientState.selectedTime) + srv.duration_min);
        confirmBarHtml =
          '<div class="slot-confirm-bar" id="slot-confirm-bar">' +
            '<div class="slot-confirm-bar__info">' +
              '<span class="slot-confirm-bar__label">Выбрано</span>' +
              '<span class="slot-confirm-bar__val">' + esc(utils.formatShortDate(curEntry.dateStr) + ' · ' + clientState.selectedTime + ' – ' + endTime) + '</span>' +
            '</div>' +
            '<button type="button" class="btn btn--primary" id="btn-continue-step3">Продолжить</button>' +
          '</div>';
      }

      slotsBlock =
        '<div style="font-size:13px;font-weight:600;margin-top:12px;">Свободное время на ' + esc(utils.formatShortDate(curEntry.dateStr)) + ':</div>' +
        '<div class="slot-grid">' +
          curEntry.slots.map(function (slot) {
            var cls = 'slot-btn' + (slot === clientState.selectedTime ? ' slot-btn--selected' : '');
            return '<button type="button" class="' + cls + '" data-pick-slot="' + esc(slot) + '">' + esc(slot) + '</button>';
          }).join('') +
        '</div>' +
        confirmBarHtml;
    }

    var masterTz = getMasterTimezone();
    var tzMeta = window.getTimezoneMeta(masterTz);
    var deviceTz = getDeviceTimezone();
    var tzDiffers = Boolean(deviceTz && deviceTz !== masterTz);
    var tzHintHtml = (tzDiffers || masterTz !== 'Europe/Moscow')
      ? '<div class="tz-hint' + (tzDiffers ? ' tz-hint--accent' : '') + '">' +
          ico('clock', 13) +
          '<span>Время мастера: ' + esc(tzMeta.shortLabel) + ' (' + esc(tzMeta.utc) + ')</span>' +
        '</div>'
      : '';

    return (
      renderStepperHtml() +
      '<div class="card">' +
        '<div class="card__header">' +
          '<div style="min-width:0;">' +
            '<h2 class="card__title step2-title-clamp">' + esc(srv.title) + '</h2>' +
            '<p class="card__text tabular">' + esc(utils.formatPrice(srv.price)) + ' · ' + esc(srv.duration_min) + ' мин</p>' +
          '</div>' +
        '</div>' +
        tzHintHtml +
        '<div class="date-strip" id="client-date-strip">' + pillsHtml + '</div>' +
        slotsBlock +
      '</div>'
    );
  }

  function renderStep3ContactsHtml() {
    var srv = clientState.selectedService;
    var m = clientState.master || {};
    var utils = window.BookingUtils;
    var endTime = utils.minutesToTime(utils.timeToMinutes(clientState.selectedTime) + srv.duration_min);
    var saved = loadSavedContact();
    var tgUser = clientState.user || window.AppUI.getState().user || {};
    var tgName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ');
    var defaultName = saved.name || tgName || '';
    var defaultPhone = saved.phone ? applySoftPhoneMask(saved.phone) : '';
    var tzSuffix = getMasterTimezone() !== 'Europe/Moscow'
      ? (' (' + window.getTimezoneMeta(getMasterTimezone()).utc + ')')
      : '';

    return (
      renderStepperHtml() +
      '<div class="card">' +
        '<div class="card__header">' +
          '<h2 class="card__title">Проверьте детали</h2>' +
          '<button type="button" class="btn btn--secondary btn--sm" id="btn-back-step2">Назад</button>' +
        '</div>' +
        '<div class="info-list">' +
          '<div class="info-row info-row--stacked"><span class="info-row__label">Услуга</span><span class="info-row__value">' + esc(srv.title) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Дата</span><span class="info-row__value">' + esc(utils.formatShortDate(clientState.selectedDate)) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Время</span><span class="info-row__value">' + esc(clientState.selectedTime + ' – ' + endTime + tzSuffix) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Стоимость</span><span class="info-row__value">' + esc(utils.formatPrice(srv.price)) + '</span></div>' +
          (m.address
            ? '<div class="info-row info-row--stacked"><span class="info-row__label">Адрес</span><span class="info-row__value">' + esc(m.address) + '</span></div>'
            : '') +
        '</div>' +
      '</div>' +

      '<form class="card" id="client-booking-form">' +
        '<h2 class="card__title">Ваши контакты</h2>' +
        '<div class="form-group">' +
          '<label class="form-label" for="cl-name">Имя *</label>' +
          '<input class="input" id="cl-name" type="text" maxlength="80" required autocomplete="name" placeholder="Как к вам обращаться" value="' + esc(defaultName) + '">' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label" for="cl-phone">Телефон *</label>' +
          '<input class="input" id="cl-phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="32" required placeholder="+7 (999) 123-45-67" value="' + esc(defaultPhone) + '">' +
          '<span class="form-hint">Нужен мастеру для связи на случай срочных изменений.</span>' +
        '</div>' +
        '<button type="submit" class="btn btn--primary" id="btn-confirm-booking">Подтвердить запись</button>' +
      '</form>'
    );
  }

  function renderStep4ConfirmedHtml() {
    var b = clientState.lastBooking;
    var m = clientState.master || {};
    var utils = window.BookingUtils;
    var tzSuffix = getMasterTimezone() !== 'Europe/Moscow'
      ? (' (' + window.getTimezoneMeta(getMasterTimezone()).utc + ')')
      : '';

    return (
      '<div class="card" style="text-align:center;">' +
        '<div class="empty-medallion">' + ico('check', 26) + '</div>' +
        '<h2 class="screen-title">Вы записаны!</h2>' +
        '<p class="card__text" style="margin-top:6px;">Подробности отправлены в чат с ботом. Напоминание придёт за 24 часа и за 2 часа до визита.</p>' +
        '<div class="info-list" style="text-align:left;margin-top:14px;">' +
          '<div class="info-row"><span class="info-row__label">Мастер</span><span class="info-row__value">' + esc(m.name) + '</span></div>' +
          '<div class="info-row info-row--stacked"><span class="info-row__label">Услуга</span><span class="info-row__value">' + esc(b.service_title) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Дата</span><span class="info-row__value">' + esc(utils.formatShortDate(b.date)) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Время</span><span class="info-row__value">' + esc(b.start_time + ' – ' + b.end_time + tzSuffix) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Стоимость</span><span class="info-row__value">' + esc(utils.formatPrice(b.price)) + '</span></div>' +
          (m.address
            ? '<div class="info-row info-row--stacked"><span class="info-row__label">Адрес</span><span class="info-row__value">' + esc(m.address) + '</span></div>'
            : '') +
        '</div>' +
        (m.note_for_clients
          ? '<div class="client-note-box" style="text-align:left;margin-top:12px;">' + ico('file-text', 15) + '<span>' + esc(m.note_for_clients) + '</span></div>'
          : '') +
        '<div class="mini-actions" style="justify-content:center;margin-top:14px;">' +
          '<button type="button" class="mini-action-btn mini-action-btn--accent" id="btn-add-to-calendar">' + ico('calendar-plus', 14) + '<span>В календарь</span></button>' +
          (m.address
            ? '<button type="button" class="mini-action-btn" data-open-map="1">' + ico('external-link', 14) + '<span>На карте</span></button>'
            : '') +
        '</div>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--primary" id="btn-go-my-bookings">Мои записи</button>' +
          '<button type="button" class="btn btn--secondary" id="btn-book-more">Записаться ещё</button>' +
        '</div>' +
      '</div>' +
      renderViralSignatureHtml()
    );
  }

  /* ========================= MY BOOKINGS HTML ========================= */

  function renderClientBookingCard(b, liveNow) {
    var utils = window.BookingUtils;
    var isCancelled = b.status === 'cancelled';
    var isCompleted = b.status === 'completed';
    var minsUntil = utils.getMinutesUntilVisit(b.date, b.start_time, liveNow);
    var isPast = minsUntil <= 0;
    var isUpcomingConfirmed = !isCancelled && !isCompleted && !isPast;
    var canCancel = isUpcomingConfirmed && minsUntil >= clientState.minCancelLeadMin;
    var isCancelLocked = isUpcomingConfirmed && minsUntil < clientState.minCancelLeadMin;
    var masterUsername = getMasterUsername();

    var badgeHtml = '<span class="badge badge--accent">Подтверждена</span>';
    if (isCancelled) {
      badgeHtml = '<span class="badge badge--danger">Отменена</span>';
    } else if (isCompleted) {
      badgeHtml = '<span class="badge badge--muted">Завершена</span>';
    } else if (isPast) {
      badgeHtml = '<span class="badge badge--muted">Прошла</span>';
    }

    var masterAddress = clientState.master && clientState.master.address ? clientState.master.address : '';
    var addressHtml = masterAddress
      ? '<button type="button" class="address-copy-btn booking-card__address" data-copy-address="1">' +
          '<span class="address-copy-btn__left">' +
            ico('map-pin', 14) +
            '<span>' + esc(masterAddress) + '</span>' +
          '</span>' +
          '<span class="address-copy-btn__copy">' + ico('copy', 14) + '</span>' +
        '</button>'
      : '';

    var activeServiceExists = Boolean(
      !clientState.bookingLimitReached &&
      b.service_id &&
      clientState.services.some(function (s) { return s.id === b.service_id; })
    );

    var footerHtml = '';
    if (canCancel) {
      footerHtml =
        '<div class="booking-card__footer">' +
          '<button type="button" class="btn btn--danger-outline" data-cancel-booking="' + esc(b.id) + '">Отменить</button>' +
        '</div>';
    } else if (isCancelLocked) {
      footerHtml =
        '<div class="booking-card__footer booking-card__footer--between">' +
          '<span class="cancel-locked-hint">Онлайн-отмена закрыта за час до визита</span>' +
          (masterUsername
            ? '<button type="button" class="mini-action-btn mini-action-btn--accent" data-contact-master="1">' + ico('message-circle', 13) + '<span>Написать мастеру</span></button>'
            : '') +
        '</div>';
    } else if ((isCompleted || isPast) && !isCancelled && activeServiceExists) {
      footerHtml =
        '<div class="booking-card__footer">' +
          '<button type="button" class="btn btn--soft-accent btn--sm" data-rebook-service="' + esc(b.service_id) + '">' + ico('rotate-ccw', 14) + '<span>Записаться снова</span></button>' +
        '</div>';
    }

    return (
      '<article class="booking-card' + (isCancelled || isPast ? ' booking-card--muted' : '') + '">' +
        '<div class="booking-card__top">' +
          '<h3 class="booking-card__title">' + esc(b.service_title) + '</h3>' +
          badgeHtml +
        '</div>' +
        '<div class="booking-card__price">' + esc(utils.formatPrice(b.price)) + '</div>' +
        '<div class="booking-card__meta-row booking-card__meta-row--full">' +
          '<span class="meta-token">' + ico('calendar', 14) + '<span>' + esc(utils.formatShortDate(b.date)) + '</span></span>' +
          '<span class="meta-token">' + ico('clock', 14) + '<span>' + esc(b.start_time + '–' + b.end_time) + '</span></span>' +
        '</div>' +
        addressHtml +
        footerHtml +
      '</article>'
    );
  }

  function renderMyBookingsHtml() {
    var list = clientState.myBookings;
    if (list.length === 0) {
      return (
        '<div class="card empty-state">' +
          '<div class="empty-medallion">' + ico('calendar-check', 26) + '</div>' +
          '<h2 class="card__title">У вас пока нет записей</h2>' +
          '<p class="card__text">Выберите услугу и удобное время на вкладке «Записаться».</p>' +
          '<div class="btn-stack">' +
            '<button type="button" class="btn btn--primary" id="btn-empty-go-book">Записаться сейчас</button>' +
          '</div>' +
        '</div>'
      );
    }

    var utils = window.BookingUtils;
    var liveNow = getLiveNow();
    var upcoming = [];
    var history = [];

    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      var isUpcoming = b.status === 'confirmed' && utils.getMinutesUntilVisit(b.date, b.start_time, liveNow) > 0;
      if (isUpcoming) {
        upcoming.push(b);
      } else {
        history.push(b);
      }
    }

    upcoming.sort(function (a, b) {
      return (a.date + ' ' + a.start_time).localeCompare(b.date + ' ' + b.start_time);
    });
    history.sort(function (a, b) {
      return (b.date + ' ' + b.start_time).localeCompare(a.date + ' ' + a.start_time);
    });

    var sectionsHtml = '';
    if (upcoming.length > 0) {
      sectionsHtml +=
        '<section class="bookings-section">' +
          '<h3 class="bookings-section__title">Предстоящие</h3>' +
          upcoming.map(function (b) { return renderClientBookingCard(b, liveNow); }).join('') +
        '</section>';
    }
    if (history.length > 0) {
      sectionsHtml +=
        '<section class="bookings-section">' +
          '<h3 class="bookings-section__title">История</h3>' +
          history.map(function (b) { return renderClientBookingCard(b, liveNow); }).join('') +
        '</section>';
    }
    return sectionsHtml;
  }

  /* ========================= EVENT BINDINGS ========================= */

  function bindViralLink() {
    var viralLink = document.getElementById('viral-master-link');
    if (!viralLink) {
      return;
    }
    viralLink.addEventListener('click', function (e) {
      e.preventDefault();
      window.AppUI.haptic.impact('light');
      window.AppUI.openTelegramUrl(window.buildViralMasterLink());
    });
  }

  function bindCommonActionButtons(container) {
    var addrBtns = container.querySelectorAll('[data-copy-address]');
    for (var i = 0; i < addrBtns.length; i++) {
      addrBtns[i].addEventListener('click', function () {
        var addr = clientState.master && clientState.master.address;
        if (addr) {
          window.AppUI.copyText(addr, 'Адрес скопирован');
        }
      });
    }

    var mapBtns = container.querySelectorAll('[data-open-map]');
    for (var m = 0; m < mapBtns.length; m++) {
      mapBtns[m].addEventListener('click', function () {
        var addr = clientState.master && clientState.master.address;
        if (addr) {
          window.AppUI.haptic.impact('light');
          window.AppUI.openExternalUrl(buildYandexMapsUrl(addr));
        }
      });
    }

    var contactBtns = container.querySelectorAll('[data-contact-master]');
    for (var c = 0; c < contactBtns.length; c++) {
      contactBtns[c].addEventListener('click', function () {
        var uname = getMasterUsername();
        if (uname) {
          window.AppUI.haptic.impact('light');
          window.AppUI.openTelegramUrl('https://t.me/' + encodeURIComponent(uname));
        }
      });
    }

    var toggleNoteBtn = document.getElementById('btn-toggle-master-note');
    if (toggleNoteBtn) {
      toggleNoteBtn.addEventListener('click', function () {
        window.AppUI.haptic.impact('light');
        clientState.noteExpanded = !clientState.noteExpanded;
        render();
      });
    }
  }

  function bindServiceListClicks(listEl) {
    if (!listEl) {
      return;
    }
    listEl.addEventListener('click', function (e) {
      if (clientState.isSubmitting) {
        return;
      }
      var btn = e.target.closest('[data-pick-service]');
      if (!btn) {
        return;
      }
      var id = btn.getAttribute('data-pick-service');
      var srv = clientState.services.find(function (s) { return s.id === id; });
      if (srv) {
        window.AppUI.haptic.impact('light');
        clientState.selectedService = srv;
        clientState.selectedDate = '';
        clientState.selectedTime = '';
        clientState.pendingIdempotencyKey = '';
        clientState.step = 2;
        render();
      }
    });
  }

  function bindWizardEvents() {
    var container = document.getElementById('client-content');
    bindViralLink();
    bindCommonActionButtons(container);

    var stepBtns = container.querySelectorAll('[data-goto-step]');
    for (var st = 0; st < stepBtns.length; st++) {
      stepBtns[st].addEventListener('click', function (e) {
        if (clientState.isSubmitting || window.AppUI.isBusy()) {
          return;
        }
        var targetStep = parseInt(e.currentTarget.getAttribute('data-goto-step'), 10);
        if (targetStep >= 1 && targetStep < clientState.step) {
          window.AppUI.haptic.impact('light');
          clientState.step = targetStep;
          clientState.pendingIdempotencyKey = '';
          if (targetStep === 1) {
            clientState.selectedTime = '';
          }
          render();
        }
      });
    }

    if (clientState.bookingLimitReached && clientState.step !== 4) {
      return;
    }

    if (clientState.step === 1) {
      var listEl = document.getElementById('client-services-list');
      bindServiceListClicks(listEl);

      var searchInput = document.getElementById('client-service-search');
      var clearBtn = document.getElementById('client-service-search-clear');
      if (searchInput && listEl) {
        searchInput.addEventListener('input', function () {
          clientState.serviceSearchQuery = searchInput.value;
          if (clearBtn) {
            clearBtn.hidden = !clientState.serviceSearchQuery;
          }
          listEl.innerHTML = renderServiceItemsHtml(clientState.services, clientState.serviceSearchQuery);
        });
      }
      if (clearBtn && searchInput && listEl) {
        clearBtn.addEventListener('click', function () {
          clientState.serviceSearchQuery = '';
          searchInput.value = '';
          clearBtn.hidden = true;
          listEl.innerHTML = renderServiceItemsHtml(clientState.services, '');
          searchInput.focus();
        });
      }
      return;
    }

    if (clientState.step === 2) {
      // Auto-center selected date pill inside horizontal date-strip
      var dateStrip = document.getElementById('client-date-strip');
      if (dateStrip) {
        var selectedPill = dateStrip.querySelector('.date-pill--selected');
        if (selectedPill && typeof selectedPill.scrollIntoView === 'function') {
          window.requestAnimationFrame(function () {
            try {
              selectedPill.scrollIntoView({ inline: 'center', block: 'nearest' });
            } catch (err) {
              // Ignore older WebView scroll options
            }
          });
        }
      }

      var dateBtns = container.querySelectorAll('[data-pick-date]');
      for (var d = 0; d < dateBtns.length; d++) {
        dateBtns[d].addEventListener('click', function (e) {
          if (e.currentTarget.disabled || clientState.isSubmitting) {
            return;
          }
          window.AppUI.haptic.impact('light');
          clientState.selectedDate = e.currentTarget.getAttribute('data-pick-date');
          clientState.selectedTime = '';
          clientState.pendingIdempotencyKey = '';
          render();
        });
      }

      // Tap selects slot and reveals confirmation bar with full interval + "Продолжить"
      var slotBtns = container.querySelectorAll('[data-pick-slot]');
      for (var s = 0; s < slotBtns.length; s++) {
        slotBtns[s].addEventListener('click', function (e) {
          if (clientState.isSubmitting) {
            return;
          }
          window.AppUI.haptic.impact('light');
          clientState.selectedTime = e.currentTarget.getAttribute('data-pick-slot');
          clientState.pendingIdempotencyKey = '';
          render();
          var confirmBar = document.getElementById('slot-confirm-bar');
          if (confirmBar && typeof confirmBar.scrollIntoView === 'function') {
            window.requestAnimationFrame(function () {
              try {
                confirmBar.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
              } catch (err) {
                // Ignore scroll fallback
              }
            });
          }
        });
      }

      var continueBtn = document.getElementById('btn-continue-step3');
      if (continueBtn) {
        continueBtn.addEventListener('click', function () {
          if (clientState.isSubmitting || !clientState.selectedTime) {
            return;
          }
          window.AppUI.haptic.impact('light');
          clientState.pendingIdempotencyKey = window.BookingUtils.generateUuid();
          clientState.step = 3;
          render();
        });
      }
      return;
    }

    if (clientState.step === 3) {
      document.getElementById('btn-back-step2').addEventListener('click', function () {
        if (clientState.isSubmitting || window.AppUI.isBusy()) {
          return;
        }
        window.AppUI.haptic.impact('light');
        clientState.pendingIdempotencyKey = '';
        clientState.step = 2;
        render();
      });

      var phoneInput = document.getElementById('cl-phone');
      if (phoneInput) {
        phoneInput.addEventListener('input', function () {
          var prevVal = phoneInput.value;
          var formatted = applySoftPhoneMask(prevVal);
          if (formatted !== prevVal) {
            phoneInput.value = formatted;
          }
        });
      }

      document.getElementById('client-booking-form').addEventListener('submit', handleBookingSubmit);
      return;
    }

    if (clientState.step === 4) {
      var calBtn = document.getElementById('btn-add-to-calendar');
      if (calBtn && clientState.lastBooking) {
        calBtn.addEventListener('click', function () {
          window.AppUI.haptic.impact('light');
          window.AppUI.openExternalUrl(buildGoogleCalendarUrl(clientState.lastBooking, clientState.master));
        });
      }

      document.getElementById('btn-go-my-bookings').addEventListener('click', function () {
        window.AppUI.haptic.impact('light');
        clientState.activeTab = 'my';
        render();
      });
      document.getElementById('btn-book-more').addEventListener('click', function () {
        window.AppUI.haptic.impact('light');
        clientState.step = 1;
        clientState.selectedService = null;
        clientState.selectedDate = '';
        clientState.selectedTime = '';
        clientState.pendingIdempotencyKey = '';
        render();
      });
    }
  }

  function setStep3ControlsDisabled(disabled) {
    var backBtn = document.getElementById('btn-back-step2');
    if (backBtn) {
      backBtn.disabled = disabled;
    }
    var stepBtns = document.querySelectorAll('#client-stepper [data-goto-step]');
    for (var i = 0; i < stepBtns.length; i++) {
      stepBtns[i].disabled = disabled;
    }
  }

  async function refreshStorefrontSilently() {
    try {
      var fresh = await window.API.clientBootstrap(clientState.masterId);
      applyBootstrapData(fresh);
      return true;
    } catch (refreshErr) {
      console.warn('[Client] Refresh failed:', refreshErr.message);
      return false;
    }
  }

  async function handleBookingSubmit(e) {
    e.preventDefault();
    if (clientState.isSubmitting || window.AppUI.isBusy()) {
      return;
    }

    var btn = document.getElementById('btn-confirm-booking');
    var name = document.getElementById('cl-name').value.trim();
    var phone = document.getElementById('cl-phone').value.trim();

    if (!name) {
      window.AppUI.showToast('Укажите ваше имя');
      return;
    }
    if (phone.replace(/\D/g, '').length < 10) {
      window.AppUI.showToast('Введите корректный номер телефона');
      return;
    }

    if (!clientState.pendingIdempotencyKey) {
      clientState.pendingIdempotencyKey = window.BookingUtils.generateUuid();
    }

    clientState.isSubmitting = true;
    window.AppUI.setBusy(true);
    setStep3ControlsDisabled(true);
    btn.disabled = true;
    btn.classList.add('is-loading');
    btn.textContent = 'Оформляем запись…';

    try {
      var res = await window.API.clientCreateBooking({
        master_id: clientState.master.tg_id,
        service_id: clientState.selectedService.id,
        date: clientState.selectedDate,
        start_time: clientState.selectedTime,
        client_name: name,
        client_phone: phone,
        idempotency_key: clientState.pendingIdempotencyKey,
        expected_price: clientState.selectedService.price,
        expected_duration_min: clientState.selectedService.duration_min
      });

      saveContact(name, phone);
      clientState.bookedSlots = res.booked_slots || clientState.bookedSlots;
      clientState.myBookings = res.my_bookings || clientState.myBookings;
      clientState.showViralBadge = typeof res.show_viral_badge === 'boolean' ? res.show_viral_badge : clientState.showViralBadge;
      clientState.bookingLimitReached = Boolean(res.booking_limit_reached);
      syncClockFromResponse(res);
      clientState.lastBooking = res.booking;
      clientState.pendingIdempotencyKey = '';
      clientState.step = 4;

      clientState.isSubmitting = false;
      window.AppUI.setBusy(false);
      render();
      window.AppUI.haptic.notification('success');
      window.AppUI.showToast('Запись подтверждена!');
    } catch (err) {
      var errCode = (err && err.code) || '';
      var msg = (err && err.message) || 'Не удалось создать запись';
      window.AppUI.showToast(msg);

      // Keep pendingIdempotencyKey on TIMEOUT/NETWORK_ERROR so a retry won't create duplicates
      if (errCode !== 'TIMEOUT' && errCode !== 'NETWORK_ERROR') {
        clientState.pendingIdempotencyKey = '';
      }

      if (errCode === 'LIMIT_REACHED') {
        clientState.bookingLimitReached = true;
        clientState.step = 1;
        clientState.isSubmitting = false;
        window.AppUI.setBusy(false);
        render();
        return;
      }

      if (errCode === 'PRICE_CHANGED') {
        await refreshStorefrontSilently();
        clientState.selectedService = null;
        clientState.selectedDate = '';
        clientState.selectedTime = '';
        clientState.step = 1;
        clientState.isSubmitting = false;
        window.AppUI.setBusy(false);
        render();
        return;
      }

      if (errCode === 'SLOT_TAKEN' || errCode === 'SLOT_PASSED' || errCode === 'INVALID_SLOT') {
        await refreshStorefrontSilently();
        clientState.selectedTime = '';
        clientState.step = 2;
        clientState.isSubmitting = false;
        window.AppUI.setBusy(false);
        render();
        return;
      }

      clientState.isSubmitting = false;
      window.AppUI.setBusy(false);
      setStep3ControlsDisabled(false);
      if (btn && btn.isConnected) {
        btn.disabled = false;
        btn.classList.remove('is-loading');
        btn.textContent = 'Подтвердить запись';
      }
    }
  }

  function bindMyBookingsEvents() {
    var container = document.getElementById('client-content');
    bindCommonActionButtons(container);

    var emptyBtn = document.getElementById('btn-empty-go-book');
    if (emptyBtn) {
      emptyBtn.addEventListener('click', function () {
        if (clientState.isSubmitting) {
          return;
        }
        window.AppUI.haptic.impact('light');
        clientState.activeTab = 'book';
        clientState.step = 1;
        render();
      });
    }

    var cancelBtns = container.querySelectorAll('[data-cancel-booking]');
    for (var i = 0; i < cancelBtns.length; i++) {
      cancelBtns[i].addEventListener('click', function (e) {
        if (clientState.isSubmitting || window.AppUI.isBusy()) {
          return;
        }
        var bookingId = e.currentTarget.getAttribute('data-cancel-booking');
        var booking = clientState.myBookings.find(function (b) { return b.id === bookingId; });
        if (booking) {
          openCancelConfirmModal(booking);
        }
      });
    }

    var rebookBtns = container.querySelectorAll('[data-rebook-service]');
    for (var r = 0; r < rebookBtns.length; r++) {
      rebookBtns[r].addEventListener('click', function (e) {
        if (clientState.isSubmitting || window.AppUI.isBusy()) {
          return;
        }
        var srvId = e.currentTarget.getAttribute('data-rebook-service');
        var found = clientState.services.find(function (s) { return s.id === srvId; });
        if (!found) {
          window.AppUI.showToast('Услуга больше недоступна');
          return;
        }
        window.AppUI.haptic.impact('light');
        clientState.selectedService = found;
        clientState.selectedDate = '';
        clientState.selectedTime = '';
        clientState.pendingIdempotencyKey = '';
        clientState.activeTab = 'book';
        clientState.step = 2;
        render();
      });
    }
  }

  function openCancelConfirmModal(booking) {
    var utils = window.BookingUtils;
    var bodyHtml =
      '<p class="card__text" style="margin-bottom:14px;">Отменить запись на <b>' +
      esc(booking.service_title) + '</b> (' + esc(utils.formatShortDate(booking.date)) + ' в ' + esc(booking.start_time) + ')?</p>' +
      '<div class="btn-row">' +
        '<button type="button" class="btn btn--secondary" id="btn-keep-booking">Оставить</button>' +
        '<button type="button" class="btn btn--danger" id="btn-do-cancel">Отменить</button>' +
      '</div>';

    window.AppUI.openModal('Отмена записи', bodyHtml);
    var keepBtn = document.getElementById('btn-keep-booking');
    keepBtn.addEventListener('click', function () {
      window.AppUI.closeModal(false);
    });

    document.getElementById('btn-do-cancel').addEventListener('click', async function (e) {
      if (clientState.isSubmitting || window.AppUI.isBusy()) {
        return;
      }
      var btn = e.currentTarget;
      clientState.isSubmitting = true;
      window.AppUI.setBusy(true);
      keepBtn.disabled = true;
      btn.disabled = true;
      btn.classList.add('is-loading');
      btn.textContent = 'Отмена…';

      try {
        var res = await window.API.clientCancelBooking(booking.id);
        clientState.bookedSlots = res.booked_slots || clientState.bookedSlots;
        clientState.myBookings = res.my_bookings || clientState.myBookings;
        clientState.bookingLimitReached = Boolean(res.booking_limit_reached);
        syncClockFromResponse(res);

        clientState.isSubmitting = false;
        window.AppUI.setBusy(false);
        window.AppUI.closeModal(true);
        render();
        window.AppUI.haptic.notification('success');
        window.AppUI.showToast('Запись отменена');
      } catch (err) {
        var errCode = (err && err.code) || '';
        window.AppUI.showToast((err && err.message) || 'Не удалось отменить запись');

        if (errCode === 'CANCEL_TOO_LATE') {
          await refreshStorefrontSilently();
          clientState.isSubmitting = false;
          window.AppUI.setBusy(false);
          window.AppUI.closeModal(true);
          render();
          return;
        }

        clientState.isSubmitting = false;
        window.AppUI.setBusy(false);
        if (keepBtn && keepBtn.isConnected) {
          keepBtn.disabled = false;
        }
        if (btn && btn.isConnected) {
          btn.disabled = false;
          btn.classList.remove('is-loading');
          btn.textContent = 'Отменить';
        }
      }
    });
  }

  window.ClientModule = {
    init: init,
    syncBackButton: syncClientBackButton
  };
})();
