/**
 * BeautyBooking TMA - Unified Backend Transport Layer
 * All network communication goes exclusively through this module.
 * Migrating from GAS to VPS requires replacing only this file.
 */
(function () {
  function getTelegramInitData() {
    if (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData) {
      return window.Telegram.WebApp.initData;
    }
    return '';
  }

  async function request(action, data, options) {
    var opts = options || {};
    var timeoutMs = opts.timeoutMs || window.APP_CONFIG.REQUEST_TIMEOUT_MS || 20000;
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timerId = null;

    if (controller) {
      timerId = setTimeout(function () {
        controller.abort();
      }, timeoutMs);
    }

    var bodyPayload = {
      action: action,
      initData: getTelegramInitData(),
      data: data || {}
    };

    try {
      var response = await fetch(window.APP_CONFIG.API_URL, {
        method: 'POST',
        redirect: 'follow',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify(bodyPayload),
        signal: controller ? controller.signal : undefined
      });

      var rawText = await response.text();
      var parsed;

      try {
        parsed = JSON.parse(rawText);
      } catch (parseErr) {
        console.error('[API] Non-JSON response:', rawText.slice(0, 300));
        throw new Error('Сервер вернул некорректный ответ. Попробуйте ещё раз.');
      }

      if (!response.ok || !parsed.ok) {
        throw new Error(parsed.error || ('Ошибка сервера (' + response.status + ')'));
      }

      return parsed;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Превышено время ожидания ответа от сервера.');
      }
      throw err;
    } finally {
      if (timerId) {
        clearTimeout(timerId);
      }
    }
  }

  window.API = {
    ping: function () {
      return request('ping', {});
    },
    authCheck: function () {
      return request('auth_check', {});
    },
    masterBootstrap: function () {
      return request('master_bootstrap', {});
    },
    masterGetBookings: function () {
      return request('master_get_bookings', {});
    },
    masterUpdateBookingStatus: function (bookingId, status) {
      return request('master_update_booking_status', { booking_id: bookingId, status: status });
    },
    masterCreateManualBooking: function (bookingData) {
      return request('master_create_manual_booking', bookingData);
    },
    masterSaveClientNote: function (clientKey, note) {
      return request('master_save_client_note', { client_key: clientKey, note: note });
    },
    masterSaveProfile: function (profileData) {
      return request('master_save_profile', profileData);
    },
    masterSaveService: function (serviceData) {
      return request('master_save_service', serviceData);
    },
    masterToggleService: function (serviceId, isActive) {
      return request('master_toggle_service', { id: serviceId, is_active: isActive });
    },
    masterSaveWeeklySchedule: function (days) {
      return request('master_save_weekly_schedule', { days: days });
    },
    masterSaveDateException: function (excData) {
      return request('master_save_date_exception', excData);
    },
    masterDeleteDateException: function (excId) {
      return request('master_delete_date_exception', { id: excId });
    },
    clientBootstrap: function (masterId) {
      return request('client_bootstrap', { master_id: masterId });
    },
    clientCreateBooking: function (bookingData) {
      return request('client_create_booking', bookingData);
    },
    clientCancelBooking: function (bookingId) {
      return request('client_cancel_booking', { booking_id: bookingId });
    }
  };
})();
