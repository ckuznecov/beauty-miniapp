/**
 * BeautyBooking TMA - Telegram Bot & Webhook Handler
 * Requires Script Properties:
 *   BOT_TOKEN   - token from @BotFather
 *   WEBHOOK_URL - deployed GAS Web App /exec URL
 */

/**
 * Reads BOT_TOKEN from Script Properties.
 */
function getBotToken() {
  var token = getConfigProp('BOT_TOKEN', '');
  if (!token) {
    throw new Error('Script Property BOT_TOKEN is not set.');
  }
  return token;
}

/**
 * Returns Mini App frontend URL.
 */
function getWebAppUrl() {
  return getConfigProp('WEBAPP_URL', APP_CONFIG.WEBAPP_URL);
}

/**
 * Calls Telegram Bot API method with JSON payload.
 */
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

/**
 * Sends a text message to a Telegram chat.
 */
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

/**
 * One-click webhook installer for smartphone workflow.
 * Run this function from GAS editor after deploying Web App and setting Script Properties.
 */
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
 * Diagnostic helper to inspect bot identity and current webhook state.
 */
function checkBotStatus() {
  var meRes = callTelegramApi('getMe', {});
  var infoRes = callTelegramApi('getWebhookInfo', {});
  var report = { me: meRes, webhookInfo: infoRes };
  logEvent('INFO', 'bot.checkBotStatus', 'Status checked', report);
  Logger.log(JSON.stringify(report));
  return report;
}

/**
 * Entry point for incoming Telegram webhook updates.
 */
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

/**
 * Handles text messages and /start deep-links.
 */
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

/**
 * Routes /start between client deep-link (m_<tg_id>) and master cabinet.
 */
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

/**
 * Appends query parameter to URL cleanly.
 */
function appendQueryParam(url, key, value) {
  var sep = url.indexOf('?') === -1 ? '?' : '&';
  return url + sep + encodeURIComponent(key) + '=' + encodeURIComponent(value);
}
