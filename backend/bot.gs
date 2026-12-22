/**
 * BeautyBooking TMA - Telegram Bot, Webhook & Booking Notifications
 * Requires Script Properties:
 *   BOT_TOKEN   - token from @BotFather
 *   WEBHOOK_URL - deployed GAS Web App /exec URL
 */

function getBotToken() {
  var token = getConfigProp('BOT_TOKEN', '');
  if (!token) {
    throw new Error('Script Property BOT_TOKEN is not set.');
  }
  return token;
}

function getWebAppUrl() {
  return getConfigProp('WEBAPP_URL', APP_CONFIG.WEBAPP_URL);
}

function callTelegramApi(method, payload) {
  var token = getBotToken();
  var url = 'https://api.telegram.org/bot' + token + '/' + method;
  var options = {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload || {}),
    muteHttpExceptions: true
  };

  var response = UrlFetchApp.fetch(url, options);
  var statusCode = response.getResponseCode();
  var bodyText = response.getContentText();
  var parsed;

  try {
    parsed = JSON.parse(bodyText);
  } catch (err) {
    logEvent('ERROR', 'bot.callTelegramApi', 'Invalid JSON from Telegram: ' + method, {
      statusCode: statusCode,
      body: bodyText
    });
    return { ok: false, description: 'Invalid JSON response from Telegram' };
  }

  if (!parsed.ok) {
    logEvent('ERROR', 'bot.callTelegramApi', 'Telegram API error: ' + method, parsed);
  }
  return parsed;
}

function sendTelegramMessage(chatId, text, replyMarkup, parseMode) {
  var payload = {
    chat_id: chatId,
    text: text,
    disable_web_page_preview: true
  };
  if (parseMode) {
    payload.parse_mode = parseMode;
  }
  if (replyMarkup) {
    payload.reply_markup = replyMarkup;
  }
  return callTelegramApi('sendMessage', payload);
}

function setupWebhook() {
  var webhookUrl = getConfigProp('WEBHOOK_URL', '');
  if (!webhookUrl) {
    webhookUrl = ScriptApp.getService().getUrl();
  }
  if (!webhookUrl || webhookUrl.indexOf('/exec') === -1) {
    throw new Error(
      'Set Script Property WEBHOOK_URL to your deployed Web App URL ending with /exec.'
    );
  }

  var meRes = callTelegramApi('getMe', {});
  var setRes = callTelegramApi('setWebhook', {
    url: webhookUrl,
    drop_pending_updates: true,
    allowed_updates: ['message', 'callback_query']
  });

  callTelegramApi('setMyCommands', {
    commands: [
      { command: 'start', description: 'Открыть запись / Кабинет мастера' }
    ]
  });

  var result = {
    bot: meRes.ok ? meRes.result.username : 'unknown',
    webhookUrl: webhookUrl,
    setWebhook: setRes
  };

  logEvent('INFO', 'bot.setupWebhook', 'Webhook configured', result);
  Logger.log('setupWebhook result: ' + JSON.stringify(result));
  return result;
}

function checkBotStatus() {
  var meRes = callTelegramApi('getMe', {});
  var infoRes = callTelegramApi('getWebhookInfo', {});
  var report = { me: meRes, webhookInfo: infoRes };
  logEvent('INFO', 'bot.checkBotStatus', 'Status checked', report);
  Logger.log(JSON.stringify(report));
  return report;
}

function handleTelegramUpdate(update) {
  try {
    if (!update) {
      return;
    }

    if (update.message && update.message.text) {
      handleIncomingMessage(update.message);
      return;
    }

    if (update.callback_query) {
      callTelegramApi('answerCallbackQuery', {
        callback_query_id: update.callback_query.id
      });
    }
  } catch (err) {
    logEvent('ERROR', 'bot.handleTelegramUpdate', err.message, {
      stack: err.stack,
      update_id: update ? update.update_id : null
    });
  }
}

function handleIncomingMessage(message) {
  var chatId = message.chat.id;
  var text = String(message.text || '').trim();
  var fromUser = message.from || {};

  if (text.indexOf('/start') === 0) {
    var parts = text.split(/\s+/);
    var startPayload = parts.length > 1 ? parts[1].trim() : '';
    handleStartCommand(chatId, fromUser, startPayload);
    return;
  }

  sendTelegramMessage(
    chatId,
    'Используйте кнопку из команды /start, чтобы открыть онлайн-запись или кабинет мастера.'
  );
}

function handleStartCommand(chatId, fromUser, startPayload) {
  var baseUrl = getWebAppUrl();
  var masterMatch = /^m_(\d+)$/.exec(startPayload);

  if (masterMatch) {
    var masterTgId = masterMatch[1];
    var master = findMasterByTgId(masterTgId);
    var clientUrl = appendQueryParam(baseUrl, 'start_param', 'm_' + masterTgId);

    var greeting = master && master.name
      ? 'Здравствуйте! Вы перешли на страницу онлайн-записи к мастеру ' + master.name + '.'
      : 'Здравствуйте! Нажмите кнопку ниже, чтобы выбрать услугу и удобное время.';

    var clientText = greeting + '\n\nПосле записи бот автоматически пришлёт напоминание за 24 часа и за 2 часа до визита.';

    sendTelegramMessage(chatId, clientText, {
      inline_keyboard: [[
        { text: '📅 Записаться онлайн', web_app: { url: clientUrl } }
      ]]
    });

    logEvent('INFO', 'bot.start_client', 'Client opened booking link', {
      client_tg_id: fromUser.id || chatId,
      master_tg_id: masterTgId
    });
    return;
  }

  var masterText =
    'Добро пожаловать в BeautyBooking!\n\n' +
    'Здесь вы можете настроить услуги, рабочий график, принимать онлайн-записи ' +
    'и делиться свободными окнами с клиентами.';

  sendTelegramMessage(chatId, masterText, {
    inline_keyboard: [[
      { text: '✨ Открыть кабинет мастера', web_app: { url: baseUrl } }
    ]]
  });

  logEvent('INFO', 'bot.start_master', 'Master opened bot', {
    tg_id: fromUser.id || chatId,
    username: fromUser.username || ''
  });
}

function appendQueryParam(url, key, value) {
  var sep = url.indexOf('?') === -1 ? '?' : '&';
  return url + sep + encodeURIComponent(key) + '=' + encodeURIComponent(value);
}

function escapeTgHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatRuDateDots(dateStr) {
  var parts = String(dateStr || '').split('-');
  if (parts.length !== 3) {
    return String(dateStr || '');
  }
  return parts[2] + '.' + parts[1] + '.' + parts[0];
}

function isNumericTgId(val) {
  return /^\d+$/.test(String(val || '').trim());
}

/**
 * Sends instant booking confirmation to client and new-booking alert to master.
 */
function notifyNewBooking(master, booking) {
  try {
    var baseUrl = getWebAppUrl();
    var dateDisplay = formatRuDateDots(booking.date);
    var priceDisplay = Number(booking.price || 0) + ' ₽';

    if (isNumericTgId(booking.client_tg_id)) {
      var clientLines = [
        '✅ <b>Вы записаны!</b>',
        '',
        '✨ <b>Услуга:</b> ' + escapeTgHtml(booking.service_title) + ' (' + priceDisplay + ')',
        '📅 <b>Дата:</b> ' + dateDisplay,
        '🕒 <b>Время:</b> ' + escapeTgHtml(booking.start_time) + ' – ' + escapeTgHtml(booking.end_time),
        '👤 <b>Мастер:</b> ' + escapeTgHtml(master.name || 'Мастер')
      ];
      if (master.address) {
        clientLines.push('📍 <b>Адрес:</b> ' + escapeTgHtml(master.address));
      }
      if (master.note_for_clients) {
        clientLines.push('📝 <b>Памятка:</b> ' + escapeTgHtml(master.note_for_clients));
      }
      clientLines.push('');
      clientLines.push('Я напомню о визите за 24 часа и за 2 часа.');

      var clientUrl = appendQueryParam(baseUrl, 'start_param', 'm_' + master.tg_id);
      sendTelegramMessage(booking.client_tg_id, clientLines.join('\n'), {
        inline_keyboard: [[
          { text: '📋 Мои записи', web_app: { url: clientUrl } }
        ]]
      }, 'HTML');
    }

    if (master && isNumericTgId(master.tg_id)) {
      var clientContact = escapeTgHtml(booking.client_name);
      if (booking.client_username) {
        clientContact += ' (@' + escapeTgHtml(booking.client_username) + ')';
      }
      var masterLines = [
        '🔔 <b>Новая онлайн-запись!</b>',
        '',
        '✨ <b>Услуга:</b> ' + escapeTgHtml(booking.service_title) + ' (' + priceDisplay + ')',
        '📅 <b>Дата:</b> ' + dateDisplay,
        '🕒 <b>Время:</b> ' + escapeTgHtml(booking.start_time) + ' – ' + escapeTgHtml(booking.end_time),
        '👤 <b>Клиент:</b> ' + clientContact,
        '📞 <b>Телефон:</b> ' + escapeTgHtml(booking.client_phone)
      ];

      sendTelegramMessage(master.tg_id, masterLines.join('\n'), {
        inline_keyboard: [[
          { text: '✨ Открыть кабинет', web_app: { url: baseUrl } }
        ]]
      }, 'HTML');
    }
  } catch (err) {
    logEvent('WARN', 'bot.notifyNewBooking', 'Notification error: ' + err.message, {
      booking_id: booking ? booking.id : ''
    });
  }
}

/**
 * Notifies client and master when client cancels their booking.
 */
function notifyClientCancelledBooking(master, booking) {
  try {
    var dateDisplay = formatRuDateDots(booking.date);

    if (isNumericTgId(booking.client_tg_id)) {
      var clientMsg =
        '❌ <b>Запись отменена</b>\n\n' +
        'Услуга: ' + escapeTgHtml(booking.service_title) + '\n' +
        'Дата и время: ' + dateDisplay + ', ' + escapeTgHtml(booking.start_time);
      sendTelegramMessage(booking.client_tg_id, clientMsg, null, 'HTML');
    }

    if (master && isNumericTgId(master.tg_id)) {
      var who = escapeTgHtml(booking.client_name);
      if (booking.client_username) {
        who += ' (@' + escapeTgHtml(booking.client_username) + ')';
      }
      var masterMsg =
        '⚠️ <b>Клиент отменил запись</b>\n\n' +
        'Услуга: ' + escapeTgHtml(booking.service_title) + '\n' +
        'Дата и время: ' + dateDisplay + ', ' + escapeTgHtml(booking.start_time) + '\n' +
        'Клиент: ' + who + ' (' + escapeTgHtml(booking.client_phone) + ')\n\n' +
        'Окно снова свободно для записи.';
      sendTelegramMessage(master.tg_id, masterMsg, null, 'HTML');
    }
  } catch (err) {
    logEvent('WARN', 'bot.notifyClientCancelledBooking', 'Notification error: ' + err.message, {
      booking_id: booking ? booking.id : ''
    });
  }
}

/**
 * Notifies Telegram client when master cancels or restores their booking.
 */
function notifyBookingStatusByMaster(master, booking, prevStatus) {
  try {
    if (!booking || !isNumericTgId(booking.client_tg_id)) {
      return;
    }

    var baseUrl = getWebAppUrl();
    var clientUrl = appendQueryParam(baseUrl, 'start_param', 'm_' + (master ? master.tg_id : booking.master_id));
    var dateDisplay = formatRuDateDots(booking.date);
    var masterName = master && master.name ? master.name : 'Мастер';

    if (booking.status === 'cancelled') {
      var cancelMsg =
        '❌ <b>Мастер отменил запись</b>\n\n' +
        '👤 Мастер: ' + escapeTgHtml(masterName) + '\n' +
        '✨ Услуга: ' + escapeTgHtml(booking.service_title) + '\n' +
        '📅 Дата и время: ' + dateDisplay + ', ' + escapeTgHtml(booking.start_time) + '\n\n' +
        'Вы можете выбрать другое удобное время по кнопке ниже.';
      sendTelegramMessage(booking.client_tg_id, cancelMsg, {
        inline_keyboard: [[
          { text: '📅 Выбрать другое время', web_app: { url: clientUrl } }
        ]]
      }, 'HTML');
      return;
    }

    if (booking.status === 'confirmed' && prevStatus === 'cancelled') {
      var restoreMsg =
        '✅ <b>Запись снова подтверждена!</b>\n\n' +
        '👤 Мастер: ' + escapeTgHtml(masterName) + '\n' +
        '✨ Услуга: ' + escapeTgHtml(booking.service_title) + '\n' +
        '📅 Дата и время: ' + dateDisplay + ', ' + escapeTgHtml(booking.start_time) + ' – ' + escapeTgHtml(booking.end_time);
      sendTelegramMessage(booking.client_tg_id, restoreMsg, {
        inline_keyboard: [[
          { text: '📋 Мои записи', web_app: { url: clientUrl } }
        ]]
      }, 'HTML');
    }
  } catch (err) {
    logEvent('WARN', 'bot.notifyBookingStatusByMaster', 'Notification error: ' + err.message, {
      booking_id: booking ? booking.id : ''
    });
  }
}
