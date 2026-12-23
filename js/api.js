/**
 * Okoshko TMA - Unified Backend Transport Layer (v1.1.4)
 * All network communication goes exclusively through this module.
 * Migrating from GAS to VPS requires replacing only this file.
 */
(function () {
  var READ_ACTIONS = {
    master_bootstrap: true,
    master_get_bookings: true,
    client_bootstrap: true
  };
  var READ_RETRY_DELAY_MS = 950;

  function getTelegramInitData() {
    if (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData) {
      return window.Telegram.WebApp.initData;
    }
    return '';
  }

  function delay(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function makeApiError(message, code, retryable) {
    var err = new Error(message || 'Ошибка сервера');
    err.code = code || 'API_ERROR';
    err.retryable = Boolean(retryable);
    return err;
  }

  async function executeFetch(action, data, timeoutMs) {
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
        throw makeApiError('Сервер вернул некорректный ответ. Попробуйте ещё раз.', 'BAD_RESPONSE', true);
      }

      if (!response.ok || !parsed.ok) {
        throw makeApiError(
          parsed.error || ('Ошибка сервера (' + response.status + ')'),
          parsed.error_code || 'API_ERROR',
          false
        );
      }

      return parsed;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw makeApiError('Превышено время ожидания ответа от сервера.', 'TIMEOUT', true);
      }
      if (err && typeof err.code === 'string') {
        throw err;
      }
      throw makeApiError('Проблема с сетью. Проверьте интернет-соединение.', 'NETWORK_ERROR', true);
    } finally {
      if (timerId) {
        clearTimeout(timerId);
      }
    }
  }

  /**
   * Sends an API action. Performs 1 automatic retry with backoff ONLY for read actions
   * on transient network/timeout errors. Never retries mutations.
   */
  async function request(action, data, options) {
    var opts = options || {};
    var timeoutMs = opts.timeoutMs || (window.APP_CONFIG && window.APP_CONFIG.REQUEST_TIMEOUT_MS) || 20000;
    var canRetry = Boolean(READ_ACTIONS[action]);

    try {
      return await executeFetch(action, data, timeoutMs);
    } catch (firstErr) {
      if (!canRetry || !firstErr || !firstErr.retryable) {
        throw firstErr;
      }
      await delay(READ_RETRY_DELAY_MS);
      return executeFetch(action, data, timeoutMs);
    }
  }

  window.API = {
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
