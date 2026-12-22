/**
 * BeautyBooking TMA - Master Cabinet Module
 * Update 3: Auto-registration, Profile settings, Personal link, Services CRUD.
 */
(function () {
  var SPECIALTY_PRESETS = ['Маникюр', 'Брови', 'Ресницы', 'Шугаринг', 'Барбер'];
  var BUFFER_OPTIONS = [0, 5, 10, 15, 20, 30, 45, 60];
  var DURATION_PRESETS = [30, 45, 60, 90, 120, 150];

  var masterState = {
    master: null,
    services: [],
    freePlanLimit: 15,
    activeTab: 'profile',
    isBusy: false
  };

  function esc(val) {
    return window.AppUI.escapeHtml(val);
  }

  function formatPrice(price) {
    return Number(price || 0).toLocaleString('ru-RU') + ' ₽';
  }

  /**
   * Initializes Master Cabinet by loading master profile & services from backend.
   */
  async function init() {
    var data = await window.API.masterBootstrap();
    masterState.master = data.master;
    masterState.services = data.services || [];
    masterState.freePlanLimit = data.free_plan_limit || 15;

    // Open Profile first for new/incomplete masters; Services otherwise until Update 6
    var profileIncomplete = !masterState.master.specialty || !masterState.master.address;
    masterState.activeTab = profileIncomplete ? 'profile' : 'services';

    updateHeader();
    syncNavHighlight();
    renderActiveTab();
  }

  function updateHeader() {
    var m = masterState.master || {};
    var titleEl = document.getElementById('master-header-title');
    var subEl = document.getElementById('master-header-sub');
    var badgeEl = document.getElementById('master-plan-badge');

    titleEl.textContent = m.name || 'Кабинет мастера';
    subEl.textContent = m.specialty || 'Заполните специализацию в профиле';
    badgeEl.textContent = m.plan === 'pro' ? 'PRO' : 'Free';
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
    if (masterState.activeTab === 'profile') {
      renderProfileTab();
      return;
    }
    if (masterState.activeTab === 'services') {
      renderServicesTab();
      return;
    }
    if (masterState.activeTab === 'schedule') {
      renderPlaceholderTab(
        '🗓️',
        'График и свободные окна',
        'Настройка рабочих дней, выходных и кнопка «Скопировать свободные окна» появятся в Обновлении 4.'
      );
      return;
    }
    renderPlaceholderTab(
      '📋',
      'Записи клиентов',
      'Список записей, смена статусов и заметки о клиентах появятся в Обновлении 6. Пока заполните Профиль и Услуги.'
    );
  }

  function renderPlaceholderTab(icon, title, text) {
    var container = document.getElementById('master-content');
    container.innerHTML =
      '<div class="card empty-state">' +
        '<div class="empty-state__icon">' + icon + '</div>' +
        '<h2 class="card__title">' + esc(title) + '</h2>' +
        '<p class="card__text">' + esc(text) + '</p>' +
        '<div class="btn-row">' +
          '<button type="button" class="btn btn--secondary" data-jump="profile">Профиль</button>' +
          '<button type="button" class="btn btn--primary" data-jump="services">Услуги (' + masterState.services.length + ')</button>' +
        '</div>' +
      '</div>';

    var jumpBtns = container.querySelectorAll('[data-jump]');
    for (var i = 0; i < jumpBtns.length; i++) {
      jumpBtns[i].addEventListener('click', function (e) {
        setTab(e.currentTarget.getAttribute('data-jump'));
      });
    }
  }

  /**
   * Renders Profile tab: personal booking link + profile form + plan card.
   */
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
      var val = chip.getAttribute('data-specialty');
      document.getElementById('prof-specialty').value = val;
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

  /**
   * Renders Services tab with add button, list, edit and visibility toggles.
   */
  function renderServicesTab() {
    var list = masterState.services;
    var activeCount = list.filter(function (s) { return s.is_active; }).length;

    var listHtml = '';
    if (list.length === 0) {
      listHtml =
        '<div class="card empty-state">' +
          '<div class="empty-state__icon">✨</div>' +
          '<h2 class="card__title">Пока нет услуг</h2>' +
          '<p class="card__text">Добавьте услуги с ценой и длительностью, чтобы клиенты могли записываться онлайн.</p>' +
          '<div class="btn-stack">' +
            '<button type="button" class="btn btn--primary" id="btn-empty-add-service">+ Добавить первую услугу</button>' +
          '</div>' +
        '</div>';
    } else {
      listHtml = '<div class="service-list">' + list.map(renderServiceCard).join('') + '</div>';
    }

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
      addBtn.addEventListener('click', function () {
        openServiceModal(null);
      });
    }

    var emptyAddBtn = document.getElementById('btn-empty-add-service');
    if (emptyAddBtn) {
      emptyAddBtn.addEventListener('click', function () {
        openServiceModal(null);
      });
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

  /**
   * Opens bottom-sheet modal to create or edit a service.
   */
  function openServiceModal(service) {
    var isEdit = Boolean(service);
    var title = isEdit ? 'Редактировать услугу' : 'Новая услуга';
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

    window.AppUI.openModal(title, formHtml);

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
