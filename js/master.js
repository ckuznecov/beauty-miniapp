/**
 * BeautyBooking TMA - Master Cabinet Module
 * Tabs: Profile, Services, Schedule (+ Free Windows Generator), Bookings (Update 6).
 */
(function () {
  var SPECIALTY_PRESETS = ['Маникюр', 'Брови', 'Ресницы', 'Шугаринг', 'Барбер'];
  var BUFFER_OPTIONS = [0, 5, 10, 15, 20, 30, 45, 60];
  var DURATION_PRESETS = [30, 45, 60, 90, 120, 150];

  var masterState = {
    master: null,
    services: [],
    schedules: [],
    bookedSlots: [],
    serverToday: '',
    serverTime: '',
    freePlanLimit: 15,
    activeTab: 'schedule',
    weeklyDraft: [],
    freeWinServiceId: '',
    freeWinStepMin: 60
  };

  function esc(val) {
    return window.AppUI.escapeHtml(val);
  }

  function formatPrice(price) {
    return Number(price || 0).toLocaleString('ru-RU') + ' ₽';
  }

  function hasSavedWeeklySchedule() {
    return masterState.schedules.some(function (s) {
      return !s.specific_date && s.day_of_week;
    });
  }

  async function init() {
    var data = await window.API.masterBootstrap();
    masterState.master = data.master;
    masterState.services = data.services || [];
    masterState.schedules = data.schedules || [];
    masterState.bookedSlots = data.booked_slots || [];
    masterState.serverToday = data.server_today || window.BookingUtils.getMoscowNow().date;
    masterState.serverTime = data.server_time || window.BookingUtils.getMoscowNow().time;
    masterState.freePlanLimit = data.free_plan_limit || 15;
    masterState.weeklyDraft = window.BookingUtils.buildWeeklyScheduleDraft(masterState.schedules);

    var activeServices = masterState.services.filter(function (s) { return s.is_active; });
    masterState.freeWinServiceId = activeServices.length > 0 ? activeServices[0].id : '';

    var profileIncomplete = !masterState.master.specialty || !masterState.master.address;
    if (profileIncomplete) {
      masterState.activeTab = 'profile';
    } else if (masterState.services.length === 0) {
      masterState.activeTab = 'services';
    } else {
      masterState.activeTab = 'schedule';
    }

    updateHeader();
    syncNavHighlight();
    renderActiveTab();
  }

  function updateHeader() {
    var m = masterState.master || {};
    document.getElementById('master-header-title').textContent = m.name || 'Кабинет мастера';
    document.getElementById('master-header-sub').textContent = m.specialty || 'Заполните специализацию в профиле';
    document.getElementById('master-plan-badge').textContent = m.plan === 'pro' ? 'PRO' : 'Free';
  }

  function syncNavHighlight() {
    var items = document.querySelectorAll('#master-nav .bottom-nav__item');
    for (var i = 0; i < items.length; i++) {
      var tab = items[i].getAttribute('data-tab');
      items[i].classList.toggle('bottom-nav__item--active', tab === masterState.activeTab);
    }
  }

  function setTab(tabName) {
    masterState.activeTab = tabName;
    syncNavHighlight();
    renderActiveTab();
  }

  function renderActiveTab() {
    if (masterState.activeTab === 'schedule') {
      renderScheduleTab();
      return;
    }
    if (masterState.activeTab === 'profile') {
      renderProfileTab();
      return;
    }
    if (masterState.activeTab === 'services') {
      renderServicesTab();
      return;
    }
    renderBookingsPlaceholder();
  }

  function renderBookingsPlaceholder() {
    var container = document.getElementById('master-content');
    container.innerHTML =
      '<div class="card empty-state">' +
        '<div class="empty-state__icon">📋</div>' +
        '<h2 class="card__title">Записи клиентов</h2>' +
        '<p class="card__text">Журнал записей, смена статусов и заметки о клиентах появятся в Обновлении 6. Витрину записи для клиентов запустим уже в Обновлении 5.</p>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--primary" data-jump="schedule">График и окна</button>' +
          '<button type="button" class="btn btn--secondary" data-jump="services">Услуги (' + masterState.services.length + ')</button>' +
        '</div>' +
      '</div>';

    var btns = container.querySelectorAll('[data-jump]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function (e) {
        setTab(e.currentTarget.getAttribute('data-jump'));
      });
    }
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
      serverToday: masterState.serverToday,
      serverTime: masterState.serverTime
    });

    var serviceSelectHtml = activeServices.length > 0
      ? '<div class="form-group">' +
          '<label class="form-label" for="fw-service">Расчёт под услугу</label>' +
          '<select class="select" id="fw-service">' +
            activeServices.map(function (s) {
              var sel = selectedService && s.id === selectedService.id ? ' selected' : '';
              return '<option value="' + esc(s.id) + '"' + sel + '>' + esc(s.title) + ' (' + s.duration_min + ' мин)</option>';
            }).join('') +
          '</select>' +
        '</div>'
      : '<p class="form-hint">Добавьте услуги во вкладке «Услуги» — пока расчёт идёт по 60 мин.</p>';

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
      .filter(function (s) { return Boolean(s.specific_date) && s.specific_date >= masterState.serverToday; })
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
                '<button type="button" class="icon-btn" data-del-exc="' + esc(ex.id) + '" aria-label="Удалить">✕</button>' +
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
          '<span class="badge badge--success">Дней: ' + freeWin.daysWithSlots + '</span>' +
        '</div>' +
        serviceSelectHtml +
        '<div class="chip-row" id="fw-step-chips">' + stepChipsHtml + '</div>' +
        '<div class="preview-box" id="fw-preview">' + esc(freeWin.text) + '</div>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--primary" id="btn-copy-windows">Скопировать окна</button>' +
          '<button type="button" class="btn btn--secondary" id="btn-share-windows">Поделиться</button>' +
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
          '<button type="button" class="btn btn--primary btn--sm" id="btn-add-exc">+ Добавить</button>' +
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

    document.getElementById('fw-step-chips').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-fw-step]');
      if (!chip) {
        return;
      }
      masterState.freeWinStepMin = parseInt(chip.getAttribute('data-fw-step'), 10);
      renderScheduleTab();
    });

    document.getElementById('btn-copy-windows').addEventListener('click', function () {
      window.AppUI.copyText(freeWindowsText);
    });

    document.getElementById('btn-share-windows').addEventListener('click', function () {
      var shareUrl = 'https://t.me/share/url?url=' +
        encodeURIComponent(window.buildMasterBookingLink(masterState.master.tg_id)) +
        '&text=' + encodeURIComponent('\n' + freeWin.bodyWithoutLink);
      var tg = window.Telegram && window.Telegram.WebApp;
      if (tg && typeof tg.openTelegramLink === 'function') {
        tg.openTelegramLink(shareUrl);
      } else {
        window.AppUI.copyText(freeWindowsText);
      }
    });

    var weekList = document.getElementById('weekly-list');
    weekList.addEventListener('change', function (e) {
      var target = e.target;
      var workDay = target.getAttribute('data-day-work');
      if (workDay) {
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
      var btn = e.currentTarget;
      for (var i = 0; i < masterState.weeklyDraft.length; i++) {
        var d = masterState.weeklyDraft[i];
        if (!d.is_day_off && window.BookingUtils.timeToMinutes(d.start_time) >= window.BookingUtils.timeToMinutes(d.end_time)) {
          window.AppUI.showToast('Проверьте время в ' + window.BookingUtils.WEEKDAYS_SHORT[d.day_of_week]);
          return;
        }
      }

      btn.disabled = true;
      btn.textContent = 'Сохранение…';
      try {
        var res = await window.API.masterSaveWeeklySchedule(masterState.weeklyDraft);
        masterState.schedules = res.schedules || [];
        masterState.weeklyDraft = window.BookingUtils.buildWeeklyScheduleDraft(masterState.schedules);
        renderScheduleTab();
        window.AppUI.showToast('Недельный график сохранён');
      } catch (err) {
        window.AppUI.showToast('Ошибка: ' + err.message);
        btn.disabled = false;
        btn.textContent = 'Сохранить график';
      }
    });

    document.getElementById('btn-add-exc').addEventListener('click', openExceptionModal);

    var delBtns = document.querySelectorAll('[data-del-exc]');
    for (var k = 0; k < delBtns.length; k++) {
      delBtns[k].addEventListener('click', async function (e) {
        var btn = e.currentTarget;
        var excId = btn.getAttribute('data-del-exc');
        btn.disabled = true;
        try {
          var res = await window.API.masterDeleteDateException(excId);
          masterState.schedules = res.schedules || [];
          renderScheduleTab();
          window.AppUI.showToast('Исключение удалено');
        } catch (err) {
          btn.disabled = false;
          window.AppUI.showToast('Ошибка: ' + err.message);
        }
      });
    }
  }

  function openExceptionModal() {
    var defaultDate = window.BookingUtils.addDays(masterState.serverToday, 1);
    var formHtml =
      '<form id="exc-form">' +
        '<div class="form-group">' +
          '<label class="form-label" for="exc-date">Дата *</label>' +
          '<input class="input" id="exc-date" type="date" required min="' + esc(masterState.serverToday) + '" value="' + esc(defaultDate) + '">' +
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
      var saveBtn = document.getElementById('btn-save-exc');
      var isOff = document.getElementById('exc-mode').value === 'off';
      var payload = {
        specific_date: document.getElementById('exc-date').value,
        is_day_off: isOff,
        start_time: document.getElementById('exc-start').value,
        end_time: document.getElementById('exc-end').value
      };

      saveBtn.disabled = true;
      saveBtn.textContent = 'Сохранение…';
      try {
        var res = await window.API.masterSaveDateException(payload);
        masterState.schedules = res.schedules || [];
        window.AppUI.closeModal();
        renderScheduleTab();
        window.AppUI.showToast('Исключение сохранено');
      } catch (err) {
        window.AppUI.showToast('Ошибка: ' + err.message);
        saveBtn.disabled = false;
        saveBtn.textContent = 'Сохранить';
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

    var container = document.getElementById('master-content');
    container.innerHTML =
      '<div class="card">' +
        '<div class="card__header">' +
          '<h2 class="card__title">Ссылка для клиентов</h2>' +
          '<span class="badge badge--success">Активна</span>' +
        '</div>' +
        '<p class="card__text">Разместите эту ссылку в шапке профиля, сторис или отправляйте клиентам в мессенджерах.</p>' +
        '<div class="link-box">' + esc(personalLink) + '</div>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--primary" id="btn-copy-master-link">Скопировать</button>' +
          '<button type="button" class="btn btn--secondary" id="btn-share-master-link">Поделиться</button>' +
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
        '<button type="submit" class="btn btn--primary" id="btn-save-profile">Сохранить профиль</button>' +
      '</form>' +

      '<div class="card">' +
        '<div class="card__header">' +
          '<h2 class="card__title">Тариф</h2>' +
          '<span class="badge badge--accent">' + (m.plan === 'pro' ? 'PRO' : 'Бесплатный') + '</span>' +
        '</div>' +
        '<p class="card__text">' +
          (m.plan === 'pro'
            ? 'Безлимитные онлайн-записи и скрытая подпись сервиса.'
            : ('Бесплатный тариф: до ' + masterState.freePlanLimit + ' онлайн-записей в месяц.')) +
        '</p>' +
      '</div>';

    bindProfileEvents(personalLink);
  }

  function bindProfileEvents(personalLink) {
    document.getElementById('btn-copy-master-link').addEventListener('click', function () {
      window.AppUI.copyText(personalLink);
    });

    document.getElementById('btn-share-master-link').addEventListener('click', function () {
      var shareText = 'Записаться ко мне онлайн можно по ссылке:';
      var shareUrl = 'https://t.me/share/url?url=' + encodeURIComponent(personalLink) + '&text=' + encodeURIComponent(shareText);
      var tg = window.Telegram && window.Telegram.WebApp;
      if (tg && typeof tg.openTelegramLink === 'function') {
        tg.openTelegramLink(shareUrl);
      } else {
        window.AppUI.copyText(shareText + ' ' + personalLink);
      }
    });

    document.getElementById('specialty-chips').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-specialty]');
      if (!chip) {
        return;
      }
      document.getElementById('prof-specialty').value = chip.getAttribute('data-specialty');
      var all = document.querySelectorAll('#specialty-chips .chip');
      for (var i = 0; i < all.length; i++) {
        all[i].classList.toggle('chip--active', all[i] === chip);
      }
    });

    document.getElementById('profile-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var saveBtn = document.getElementById('btn-save-profile');
      var payload = {
        name: document.getElementById('prof-name').value.trim(),
        specialty: document.getElementById('prof-specialty').value.trim(),
        address: document.getElementById('prof-address').value.trim(),
        note_for_clients: document.getElementById('prof-note').value.trim(),
        buffer_min: parseInt(document.getElementById('prof-buffer').value, 10)
      };

      if (!payload.name) {
        window.AppUI.showToast('Укажите имя или название студии');
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = 'Сохранение…';
      try {
        var res = await window.API.masterSaveProfile(payload);
        masterState.master = res.master;
        updateHeader();
        window.AppUI.showToast('Профиль сохранён');
      } catch (err) {
        window.AppUI.showToast('Ошибка: ' + err.message);
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Сохранить профиль';
      }
    });
  }

  /* ========================== SERVICES TAB ========================== */

  function renderServicesTab() {
    var list = masterState.services;
    var activeCount = list.filter(function (s) { return s.is_active; }).length;

    var listHtml = list.length === 0
      ? '<div class="card empty-state">' +
          '<div class="empty-state__icon">✨</div>' +
          '<h2 class="card__title">Пока нет услуг</h2>' +
          '<p class="card__text">Добавьте услуги с ценой и длительностью, чтобы клиенты могли записываться онлайн.</p>' +
          '<div class="btn-stack">' +
            '<button type="button" class="btn btn--primary" id="btn-empty-add-service">+ Добавить первую услугу</button>' +
          '</div>' +
        '</div>'
      : '<div class="service-list">' + list.map(renderServiceCard).join('') + '</div>';

    var container = document.getElementById('master-content');
    container.innerHTML =
      '<div class="card">' +
        '<div class="card__header">' +
          '<div>' +
            '<h2 class="card__title">Мои услуги</h2>' +
            '<p class="card__text">Активных: ' + activeCount + ' из ' + list.length + '</p>' +
          '</div>' +
          '<button type="button" class="btn btn--primary btn--sm" id="btn-add-service">+ Добавить</button>' +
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
            '<div class="service-card__meta">⏱ ' + esc(srv.duration_min) + ' мин</div>' +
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
    var serviceId = checkbox.getAttribute('data-toggle-id');
    var nextActive = checkbox.checked;
    checkbox.disabled = true;

    try {
      var res = await window.API.masterToggleService(serviceId, nextActive);
      masterState.services = res.services || masterState.services;
      renderServicesTab();
      window.AppUI.showToast(nextActive ? 'Услуга включена' : 'Услуга скрыта');
    } catch (err) {
      checkbox.checked = !nextActive;
      checkbox.disabled = false;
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
      document.getElementById('srv-duration').value = chip.getAttribute('data-dur');
      var all = document.querySelectorAll('#duration-chips .chip');
      for (var i = 0; i < all.length; i++) {
        all[i].classList.toggle('chip--active', all[i] === chip);
      }
    });

    document.getElementById('service-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var saveBtn = document.getElementById('btn-save-service');
      var payload = {
        id: isEdit ? service.id : '',
        title: document.getElementById('srv-title').value.trim(),
        price: Number(document.getElementById('srv-price').value),
        duration_min: parseInt(document.getElementById('srv-duration').value, 10),
        is_active: document.getElementById('srv-active').checked
      };

      saveBtn.disabled = true;
      saveBtn.textContent = 'Сохранение…';
      try {
        var res = await window.API.masterSaveService(payload);
        masterState.services = res.services || [];
        window.AppUI.closeModal();
        renderServicesTab();
        window.AppUI.showToast(isEdit ? 'Услуга обновлена' : 'Услуга добавлена');
      } catch (err) {
        window.AppUI.showToast('Ошибка: ' + err.message);
        saveBtn.disabled = false;
        saveBtn.textContent = 'Сохранить';
      }
    });
  }

  window.MasterModule = {
    init: init,
    setTab: setTab
  };
})();
