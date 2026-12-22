/**
 * BeautyBooking TMA - Telegram Bot, Webhook, Notifications & Scheduled Reminders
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

/**
 * One-click installer for automatic 24h & 2h reminders (runs every 15 minutes).
 */
function setupReminderTrigger() {
  removeReminderTriggers();
  ScriptApp.newTrigger('processBookingReminders')
    .timeBased()
    .everyMinutes(15)
    .create();

  var result = { ok: true, handler: 'processBookingReminders', interval_min: 15 };
  logEvent('INFO', 'bot.setupReminderTrigger', 'Reminder trigger installed', result);
  Logger.log('setupReminderTrigger result: ' + JSON.stringify(result));
  return result;
}

/**
 * Removes all triggers bound to processBookingReminders to prevent duplicates.
 */
function removeReminderTriggers() {
  var triggers = ScriptApp.getProjectTriggers();
  var removed = 0;
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'processBookingReminders') {
      ScriptApp.deleteTrigger(triggers[i]);
      removed++;
    }
  }
  return removed;
}

/**
 * Scheduled job: sends 24h and 2h visit reminders to clients in Telegram.
 * Can also be run manually from the GAS editor to test immediately.
 */
function processBookingReminders() {
  var stats = { checked_at: nowIso(), due_found: 0, sent_24h: 0, sent_2h: 0, errors: 0 };
  try {
    var dueList = findDueBookingReminders();
    stats.due_found = dueList.length;

    for (var i = 0; i < dueList.length; i++) {
      var item = dueList[i];
      var res = sendBookingReminderMessage(item.master, item.booking, item.type);
      if (res && res.ok) {
        markBookingReminderSent(item.booking.id, item.type);
        if (item.type === '24h') {
          stats.sent_24h++;
        } else {
          stats.sent_2h++;
        }
      } else {
        stats.errors++;
      }
    }

    if (stats.due_found > 0) {
      logEvent('INFO', 'bot.processBookingReminders', 'Reminders batch processed', stats);
    }
    Logger.log('processBookingReminders: ' + JSON.stringify(stats));
    return stats;
  } catch (err) {
    logEvent('ERROR', 'bot.processBookingReminders', err.message, { stack: err.stack });
    Logger.log('processBookingReminders error: ' + err.message);
    throw err;
  }
}

function sendBookingReminderMessage(master, booking, reminderType) {
  var baseUrl = getWebAppUrl();
  var clientUrl = appendQueryParam(baseUrl, 'start_param', 'm_' + master.tg_id);
  var dateDisplay = formatRuDateDots(booking.date);

  var headline = reminderType === '2h'
    ? '🔔 <b>Напоминание: скоро ваш визит!</b>'
    : '⏰ <b>Напоминание о записи завтра</b>';

  var lines = [
    headline,
    '',
    '✨ <b>Услуга:</b> ' + escapeTgHtml(booking.service_title),
    '📅 <b>Дата:</b> ' + dateDisplay,
    '🕒 <b>Время:</b> ' + escapeTgHtml(booking.start_time) + ' – ' + escapeTgHtml(booking.end_time),
    '👤 <b>Мастер:</b> ' + escapeTgHtml(master.name || 'Мастер')
  ];

  if (master.address) {
    lines.push('📍 <b>Адрес:</b> ' + escapeTgHtml(master.address));
  }
  if (master.note_for_clients) {
    lines.push('📝 <b>Памятка:</b> ' + escapeTgHtml(master.note_for_clients));
  }
  lines.push('');
  lines.push('Если планы изменились, запись можно отменить в приложении.');

  return sendTelegramMessage(booking.client_tg_id, lines.join('\n'), {
    inline_keyboard: [[
      { text: '📋 Мои записи', web_app: { url: clientUrl } }
    ]]
  }, 'HTML');
}

function checkBotStatus() {
  var meRes = callTelegramApi('getMe', {});
  var infoRes = callTelegramApi('getWebhookInfo', {});
  var triggers = ScriptApp.getProjectTriggers().map(function (t) {
    return t.getHandlerFunction();
  });
  var report = { me: meRes, webhookInfo: infoRes, triggers: triggers };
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

  var isViral = startPayload === 'viral_master';
  var masterText = isViral
    ? 'Добро пожаловать в BeautyOkno! ✨\n\n' +
      'Запустите собственную онлайн-запись в Telegram за 3 минуты:\n' +
      '• Личная ссылка для клиентов\n' +
      '• Автонапоминания за 24ч и 2ч\n' +
      '• Кнопка «Скопировать свободные окна»\n\n' +
      'Бесплатно до ' + APP_CONFIG.FREE_PLAN_MONTHLY_LIMIT + ' онлайн-записей в месяц.'
    : 'Добро пожаловать в BeautyOkno!\n\n' +
      'Здесь вы можете настроить услуги, рабочий график, принимать онлайн-записи ' +
      'и делиться свободными окнами с клиентами.';

  sendTelegramMessage(chatId, masterText, {
    inline_keyboard: [[
      { text: isViral ? '✨ Создать кабинет мастера' : '✨ Открыть кабинет мастера', web_app: { url: baseUrl } }
    ]]
  });

  logEvent('INFO', isViral ? 'bot.start_viral_master' : 'bot.start_master', 'Master opened bot', {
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

function notifyMasterLimitReached(master, used, limit) {
  try {
    if (!master || !isNumericTgId(master.tg_id)) {
      return;
    }
    var baseUrl = getWebAppUrl();
    var msg =
      '⚠️ <b>Достигнут лимит бесплатного тарифа (' + used + '/' + limit + ')</b>\n\n' +
      'В этом месяце вы приняли ' + used + ' онлайн-записей. ' +
      'Новые клиенты временно не смогут записываться онлайн до начала следующего месяца или перехода на тариф PRO.\n\n' +
      'Ручное добавление записей в кабинете мастера продолжает работать без ограничений.';

    sendTelegramMessage(master.tg_id, msg, {
      inline_keyboard: [[
        { text: '👤 Открыть профиль', web_app: { url: baseUrl } }
      ]]
    }, 'HTML');
  } catch (err) {
    logEvent('WARN', 'bot.notifyMasterLimitReached', 'Notification error: ' + err.message, {});
  }
}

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
