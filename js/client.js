/**
 * Okoshko TMA - Client Booking Storefront Module (v1.1.4)
 * Flow: Service -> Date & Slot -> Contact Info -> Confirmation (+ Viral Badge on Free) + My Bookings.
 */
(function () {
  var DEFAULT_DAYS_AHEAD = 14;
  var DEFAULT_MIN_LEAD_MIN = 30;
  var DEFAULT_CANCEL_LEAD_MIN = 60;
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

  async function init(masterId) {
    clientState.masterId = String(masterId);
    var res = await window.API.clientBootstrap(clientState.masterId);
    applyBootstrapData(res);
    clientState.activeTab = 'book';
    clientState.step = 1;
    clientState.selectedService = null;
    clientState.selectedDate = '';
    clientState.selectedTime = '';
    clientState.pendingIdempotencyKey = '';
    clientState.lastBooking = null;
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
    clientState.daysAhead = Math.min(DEFAULT_DAYS_AHEAD, Math.max(1, maxDays));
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

    var badgeEl = document.getElementById('client-header-badge');
    if (badgeEl) {
      if (clientState.bookingLimitReached) {
        badgeEl.textContent = 'Пауза';
        badgeEl.className = 'badge badge--muted';
      } else {
        badgeEl.textContent = 'Онлайн';
        badgeEl.className = 'badge badge--success';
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
    window.AppUI.setBackHandler(null);
  }

  function render() {
    if (!isClientScreenActive()) {
      return;
    }
    updateHeader();
    syncClientBackButton();
    var container = document.getElementById('client-content');
    var activeCount = getActiveMyBookingsCount();
    var myLabel = activeCount > 0 ? ('Мои записи (' + activeCount + ')') : 'Мои записи';

    var navHtml =
      '<div class="segmented" id="client-tabs">' +
        '<button type="button" class="segmented__btn' + (clientState.activeTab === 'book' ? ' segmented__btn--active' : '') + '" data-ctab="book">Записаться</button>' +
        '<button type="button" class="segmented__btn' + (clientState.activeTab === 'my' ? ' segmented__btn--active' : '') + '" data-ctab="my">' + esc(myLabel) + '</button>' +
      '</div>';

    var bodyHtml = clientState.activeTab === 'my' ? renderMyBookingsHtml() : renderBookingWizardHtml();
    container.innerHTML = navHtml + bodyHtml;

    bindTabEvents();
    if (clientState.activeTab === 'my') {
      bindMyBookingsEvents();
    } else {
      bindWizardEvents();
    }
  }

  function bindTabEvents() {
    document.getElementById('client-tabs').addEventListener('click', function (e) {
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
    if (!m.address && !m.note_for_clients) {
      return '';
    }
    return (
      '<div class="card">' +
        (m.address
          ? '<button type="button" class="address-copy-btn" data-copy-address="1">' +
              '<span class="address-copy-btn__left">' +
                '<span class="meta-line__icon">' + ico('map-pin', 15) + '</span>' +
                '<span class="meta-line__text">' + esc(m.address) + '</span>' +
              '</span>' +
              '<span class="address-copy-btn__copy">' + ico('copy', 15) + '</span>' +
            '</button>'
          : '') +
        (m.note_for_clients
          ? '<div class="meta-line"' + (m.address ? ' style="margin-top:8px;"' : '') + '><span class="meta-line__icon">' + ico('file-text', 15) + '</span><span>' + esc(m.note_for_clients) + '</span></div>'
          : '') +
      '</div>'
    );
  }

  function renderStepperHtml() {
    if (clientState.step === 4) {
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
      '<a href="' + esc(viralUrl) + '" class="viral-card" id="viral-master-link">' +
        '<div class="viral-card__eyebrow">' + ico('sparkles', 15) + '<span>Онлайн-запись работает на ' + esc(brand) + '</span></div>' +
        '<div class="viral-card__text">Вы тоже мастер? Принимайте записи в Telegram с автонапоминаниями.</div>' +
        '<div class="viral-card__cta"><span>Подключить себе бесплатно</span>' + ico('chevron-right', 15) + '</div>' +
      '</a>'
    );
  }

  function renderBookingWizardHtml() {
    if (clientState.step === 4) {
      return renderStep4ConfirmedHtml();
    }
    if (clientState.bookingLimitReached) {
      return (
        renderMasterNoteCard() +
        '<div class="card empty-state">' +
          '<div class="empty-medallion empty-medallion--muted">' + ico('pause', 26) + '</div>' +
          '<h2 class="card__title">Онлайн-запись временно на паузе</h2>' +
          '<p class="card__text">Мастер достиг лимита онлайн-записей на этот месяц. Напишите мастеру напрямую, чтобы подобрать свободное окошко.</p>' +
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

    var cardsHtml = services.map(function (srv) {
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

    return renderStepperHtml() + renderMasterNoteCard() + '<div class="service-list">' + cardsHtml + '</div>';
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
      slotsBlock =
        '<div style="font-size:13px;font-weight:600;margin-top:12px;">Свободное время на ' + esc(utils.formatShortDate(curEntry.dateStr)) + ':</div>' +
        '<div class="slot-grid">' +
          curEntry.slots.map(function (slot) {
            var cls = 'slot-btn' + (slot === clientState.selectedTime ? ' slot-btn--selected' : '');
            return '<button type="button" class="' + cls + '" data-pick-slot="' + esc(slot) + '">' + esc(slot) + '</button>';
          }).join('') +
        '</div>';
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
          '<div>' +
            '<h2 class="card__title">' + esc(srv.title) + '</h2>' +
            '<p class="card__text tabular">' + esc(utils.formatPrice(srv.price)) + ' · ' + esc(srv.duration_min) + ' мин</p>' +
          '</div>' +
          '<button type="button" class="btn btn--secondary btn--sm" id="btn-back-step1">Изменить</button>' +
        '</div>' +
        tzHintHtml +
        '<div class="date-strip">' + pillsHtml + '</div>' +
        slotsBlock +
      '</div>'
    );
  }

  function renderStep3ContactsHtml() {
    var srv = clientState.selectedService;
    var utils = window.BookingUtils;
    var endTime = utils.minutesToTime(utils.timeToMinutes(clientState.selectedTime) + srv.duration_min);
    var saved = loadSavedContact();
    var tgUser = clientState.user || window.AppUI.getState().user || {};
    var tgName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ');
    var defaultName = saved.name || tgName || '';
    var defaultPhone = saved.phone ? utils.formatPhone(saved.phone) : '';

    return (
      renderStepperHtml() +
      '<div class="card">' +
        '<div class="card__header">' +
          '<h2 class="card__title">Проверьте детали</h2>' +
          '<button type="button" class="btn btn--secondary btn--sm" id="btn-back-step2">Назад</button>' +
        '</div>' +
        '<div class="info-list">' +
          '<div class="info-row"><span class="info-row__label">Услуга</span><span class="info-row__value">' + esc(srv.title) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Дата</span><span class="info-row__value">' + esc(utils.formatShortDate(clientState.selectedDate)) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Время</span><span class="info-row__value">' + esc(clientState.selectedTime + ' – ' + endTime + (getMasterTimezone() !== 'Europe/Moscow' ? (' (' + window.getTimezoneMeta(getMasterTimezone()).utc + ')') : '')) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Стоимость</span><span class="info-row__value">' + esc(utils.formatPrice(srv.price)) + '</span></div>' +
        '</div>' +
      '</div>' +

      '<form class="card" id="client-booking-form">' +
        '<h2 class="card__title">Ваши контакты</h2>' +
        '<div class="form-group">' +
          '<label class="form-label" for="cl-name">Имя *</label>' +
          '<input class="input" id="cl-name" type="text" maxlength="80" required placeholder="Как к вам обращаться" value="' + esc(defaultName) + '">' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label" for="cl-phone">Телефон *</label>' +
          '<input class="input" id="cl-phone" type="tel" maxlength="32" required placeholder="+7 (999) 123-45-67" value="' + esc(defaultPhone) + '">' +
          '<span class="form-hint">Нужен мастеру для связи на случай срочных изменений.</span>' +
        '</div>' +
        '<button type="submit" class="btn btn--primary" id="btn-confirm-booking">Подтвердить запись</button>' +
      '</form>'
    );
  }

  function renderStep4ConfirmedHtml() {
    var b = clientState.lastBooking;
    var m = clientState.master;
    var utils = window.BookingUtils;

    return (
      '<div class="card" style="text-align:center;">' +
        '<div class="empty-medallion">' + ico('check', 26) + '</div>' +
        '<h2 class="screen-title">Вы записаны!</h2>' +
        '<p class="card__text" style="margin-top:6px;">Подробности отправлены в чат с ботом. Напоминание придёт за 24 часа и за 2 часа до визита.</p>' +
        '<div class="info-list" style="text-align:left;margin-top:14px;">' +
          '<div class="info-row"><span class="info-row__label">Мастер</span><span class="info-row__value">' + esc(m.name) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Услуга</span><span class="info-row__value">' + esc(b.service_title) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Дата</span><span class="info-row__value">' + esc(utils.formatShortDate(b.date)) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Время</span><span class="info-row__value">' + esc(b.start_time + ' – ' + b.end_time + (getMasterTimezone() !== 'Europe/Moscow' ? (' (' + window.getTimezoneMeta(getMasterTimezone()).utc + ')') : '')) + '</span></div>' +
          '<div class="info-row"><span class="info-row__label">Стоимость</span><span class="info-row__value">' + esc(utils.formatPrice(b.price)) + '</span></div>' +
          (m.address ? '<div class="info-row' + (m.address.length > 28 ? ' info-row--stacked' : '') + '"><span class="info-row__label">Адрес</span><span class="info-row__value">' + esc(m.address) + '</span></div>' : '') +
        '</div>' +
        (m.note_for_clients
          ? '<div class="client-note-box" style="text-align:left;margin-top:12px;">' + ico('file-text', 15) + '<span>' + esc(m.note_for_clients) + '</span></div>'
          : '') +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--primary" id="btn-go-my-bookings">Мои записи</button>' +
          '<button type="button" class="btn btn--secondary" id="btn-book-more">Записаться ещё</button>' +
        '</div>' +
      '</div>' +
      renderViralSignatureHtml()
    );
  }

  /* ========================= MY BOOKINGS HTML ========================= */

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

    return '<div class="service-list">' + list.map(function (b) {
      var isCancelled = b.status === 'cancelled';
      var isCompleted = b.status === 'completed';
      var minsUntil = utils.getMinutesUntilVisit(b.date, b.start_time, liveNow);
      var isPast = minsUntil <= 0;
      var canCancel = !isCancelled && !isCompleted && minsUntil >= clientState.minCancelLeadMin;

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

      return (
        '<article class="booking-card' + (isCancelled || isPast ? ' booking-card--muted' : '') + '">' +
          '<div class="booking-card__top">' +
            '<h3 class="booking-card__title">' + esc(b.service_title) + ' · ' + esc(utils.formatPrice(b.price)) + '</h3>' +
            badgeHtml +
          '</div>' +
          '<div class="booking-card__meta-row booking-card__meta-row--full">' +
            '<span class="meta-token">' + ico('calendar', 14) + '<span>' + esc(utils.formatShortDate(b.date)) + '</span></span>' +
            '<span class="meta-token">' + ico('clock', 14) + '<span>' + esc(b.start_time + '–' + b.end_time) + '</span></span>' +
          '</div>' +
          addressHtml +
          (canCancel
            ? '<div class="booking-card__footer">' +
                '<button type="button" class="btn btn--danger-outline" data-cancel-booking="' + esc(b.id) + '">Отменить</button>' +
              '</div>'
            : '') +
        '</article>'
      );
    }).join('') + '</div>';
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

  function bindAddressCopyButtons(container) {
    var addrBtns = container.querySelectorAll('[data-copy-address]');
    for (var i = 0; i < addrBtns.length; i++) {
      addrBtns[i].addEventListener('click', function () {
        var addr = clientState.master && clientState.master.address;
        if (addr) {
          window.AppUI.copyText(addr, 'Адрес скопирован');
        }
      });
    }
  }

  function bindWizardEvents() {
    var container = document.getElementById('client-content');
    bindViralLink();
    bindAddressCopyButtons(container);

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
      var pickBtns = container.querySelectorAll('[data-pick-service]');
      for (var i = 0; i < pickBtns.length; i++) {
        pickBtns[i].addEventListener('click', function (e) {
          if (clientState.isSubmitting) {
            return;
          }
          var id = e.currentTarget.getAttribute('data-pick-service');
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
      return;
    }

    if (clientState.step === 2) {
      var back1 = document.getElementById('btn-back-step1');
      if (back1) {
        back1.addEventListener('click', function () {
          if (clientState.isSubmitting) {
            return;
          }
          window.AppUI.haptic.impact('light');
          clientState.step = 1;
          clientState.pendingIdempotencyKey = '';
          render();
        });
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

      var slotBtns = container.querySelectorAll('[data-pick-slot]');
      for (var s = 0; s < slotBtns.length; s++) {
        slotBtns[s].addEventListener('click', function (e) {
          if (clientState.isSubmitting) {
            return;
          }
          window.AppUI.haptic.impact('light');
          clientState.selectedTime = e.currentTarget.getAttribute('data-pick-slot');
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

      document.getElementById('client-booking-form').addEventListener('submit', handleBookingSubmit);
      return;
    }

    if (clientState.step === 4) {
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
    bindAddressCopyButtons(container);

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

    var cancelBtns = document.querySelectorAll('[data-cancel-booking]');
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
    init: init
  };
})();
