/**
 * BeautyBooking TMA - Date Helpers, Slot Engine & Free-Windows Text Generator
 */
(function () {
  var WEEKDAYS_SHORT = { 1: 'Пн', 2: 'Вт', 3: 'Ср', 4: 'Чт', 5: 'Пт', 6: 'Сб', 7: 'Вс' };
  var WEEKDAYS_FULL = {
    1: 'Понедельник',
    2: 'Вторник',
    3: 'Среда',
    4: 'Четверг',
    5: 'Пятница',
    6: 'Суббота',
    7: 'Воскресенье'
  };
  var MONTHS_GEN = [
    'янв', 'фев', 'мар', 'апр', 'мая', 'июн',
    'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'
  ];

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatPrice(price) {
    return Number(price || 0).toLocaleString('ru-RU') + ' ₽';
  }

  /**
   * Formats Russian phone numbers (10 digits or 11 starting with 7/8) as "+7 (999) 995-99-55".
   */
  function formatPhone(raw) {
    var str = String(raw || '').trim();
    if (!str) {
      return '';
    }
    var digits = str.replace(/\D/g, '');
    if (digits.length === 11 && (digits[0] === '7' || digits[0] === '8')) {
      var d11 = digits.slice(1);
      return '+7 (' + d11.slice(0, 3) + ') ' + d11.slice(3, 6) + '-' + d11.slice(6, 8) + '-' + d11.slice(8, 10);
    }
    if (digits.length === 10) {
      return '+7 (' + digits.slice(0, 3) + ') ' + digits.slice(3, 6) + '-' + digits.slice(6, 8) + '-' + digits.slice(8, 10);
    }
    return str;
  }

  /**
   * Builds a safe tel: href with leading "+" even when Sheets strips it.
   */
  function formatTelHref(raw) {
    var digits = String(raw || '').replace(/\D/g, '');
    if (!digits) {
      return '';
    }
    if (digits.length === 11 && (digits[0] === '7' || digits[0] === '8')) {
      return 'tel:+7' + digits.slice(1);
    }
    if (digits.length === 10) {
      return 'tel:+7' + digits;
    }
    return 'tel:+' + digits;
  }


  function timeToMinutes(timeStr) {
    if (!timeStr) {
      return 0;
    }
    var parts = String(timeStr).split(':');
    return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
  }

  function minutesToTime(totalMin) {
    var h = Math.floor(totalMin / 60);
    var m = totalMin % 60;
    return pad2(h) + ':' + pad2(m);
  }


  /**
   * Computes current date/time in the given IANA timezone (default Europe/Moscow)
   * adjusted by serverClockOffsetMs.
   */
  function getSyncedMoscowNow(clockOffsetMs, fallbackDate, fallbackTime, timeZone) {
    var syncedMs = Date.now() + (Number(clockOffsetMs) || 0);
    var tz = timeZone || (window.APP_CONFIG && window.APP_CONFIG.TIMEZONE) || 'Europe/Moscow';
    try {
      var now = new Date(syncedMs);
      var parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).formatToParts(now);

      var map = {};
      for (var i = 0; i < parts.length; i++) {
        map[parts[i].type] = parts[i].value;
      }
      var hh = map.hour === '24' ? '00' : map.hour;
      return {
        date: map.year + '-' + map.month + '-' + map.day,
        time: hh + ':' + map.minute,
        nowMs: syncedMs
      };
    } catch (err) {
      return {
        date: fallbackDate || new Date(syncedMs).toISOString().slice(0, 10),
        time: fallbackTime || '09:00',
        nowMs: syncedMs
      };
    }
  }

  /**
   * Returns signed minutes remaining from syncedNow { date, time } until visit (dateStr, timeStr).
   * Positive = future visit, <= 0 = already started or passed.
   */
  function getMinutesUntilVisit(dateStr, timeStr, syncedNow) {
    if (!dateStr || !timeStr || !syncedNow || !syncedNow.date || !syncedNow.time) {
      return -1;
    }
    var dayDiffMs = parseIsoDate(dateStr).getTime() - parseIsoDate(syncedNow.date).getTime();
    var dayDiffMin = Math.round(dayDiffMs / 60000);
    return dayDiffMin + (timeToMinutes(timeStr) - timeToMinutes(syncedNow.time));
  }

  /**
   * Generates a client-side UUID v4 string for idempotency keys.
   */
  function generateUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.floor(Math.random() * 16);
      var v = c === 'x' ? r : ((r & 0x3) | 0x8);
      return v.toString(16);
    });
  }

  /**
   * Validates Telegram username to prevent malformed or unsafe URLs.
   */
  function sanitizeTgUsername(raw) {
    var clean = String(raw || '').replace(/^@/, '').trim();
    return /^[A-Za-z0-9_]{3,32}$/.test(clean) ? clean : '';
  }

  function getMoscowNow(fallbackDate, fallbackTime, timeZone) {
    var tz = timeZone || (window.APP_CONFIG && window.APP_CONFIG.TIMEZONE) || 'Europe/Moscow';
    try {
      var now = new Date();
      var parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).formatToParts(now);

      var map = {};
      for (var i = 0; i < parts.length; i++) {
        map[parts[i].type] = parts[i].value;
      }
      var hh = map.hour === '24' ? '00' : map.hour;
      return {
        date: map.year + '-' + map.month + '-' + map.day,
        time: hh + ':' + map.minute
      };
    } catch (err) {
      return {
        date: fallbackDate || new Date().toISOString().slice(0, 10),
        time: fallbackTime || '09:00'
      };
    }
  }

  function parseIsoDate(dateStr) {
    var parts = String(dateStr).split('-');
    return new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0));
  }

  function formatIsoDate(dateObj) {
    return (
      dateObj.getUTCFullYear() +
      '-' + pad2(dateObj.getUTCMonth() + 1) +
      '-' + pad2(dateObj.getUTCDate())
    );
  }

  function addDays(dateStr, daysOffset) {
    var d = parseIsoDate(dateStr);
    d.setUTCDate(d.getUTCDate() + daysOffset);
    return formatIsoDate(d);
  }

  function getIsoDayOfWeek(dateStr) {
    var day = parseIsoDate(dateStr).getUTCDay();
    return day === 0 ? 7 : day;
  }

  function formatShortDate(dateStr) {
    var d = parseIsoDate(dateStr);
    var dow = getIsoDayOfWeek(dateStr);
    return WEEKDAYS_SHORT[dow] + ', ' + d.getUTCDate() + ' ' + MONTHS_GEN[d.getUTCMonth()];
  }

  function getDateParts(dateStr) {
    var d = parseIsoDate(dateStr);
    var dow = getIsoDayOfWeek(dateStr);
    return {
      dateStr: dateStr,
      dayNum: d.getUTCDate(),
      monthShort: MONTHS_GEN[d.getUTCMonth()],
      dowShort: WEEKDAYS_SHORT[dow]
    };
  }

  function buildWeeklyScheduleDraft(schedules) {
    var savedByDay = {};
    var list = schedules || [];
    for (var i = 0; i < list.length; i++) {
      if (!list[i].specific_date && list[i].day_of_week) {
        savedByDay[Number(list[i].day_of_week)] = list[i];
      }
    }

    var result = [];
    for (var day = 1; day <= 7; day++) {
      var saved = savedByDay[day];
      if (saved) {
        result.push({
          day_of_week: day,
          is_day_off: Boolean(saved.is_day_off),
          start_time: saved.start_time || '10:00',
          end_time: saved.end_time || '19:00'
        });
      } else {
        result.push({
          day_of_week: day,
          is_day_off: day === 7,
          start_time: '10:00',
          end_time: day === 6 ? '17:00' : '19:00'
        });
      }
    }
    return result;
  }

  function resolveDaySchedule(dateStr, schedules) {
    var list = schedules || [];
    var i;

    for (i = 0; i < list.length; i++) {
      if (list[i].specific_date === dateStr) {
        if (list[i].is_day_off || !list[i].start_time || !list[i].end_time) {
          return { isDayOff: true, source: 'exception' };
        }
        return {
          isDayOff: false,
          source: 'exception',
          startTime: list[i].start_time,
          endTime: list[i].end_time,
          startMin: timeToMinutes(list[i].start_time),
          endMin: timeToMinutes(list[i].end_time)
        };
      }
    }

    var dow = getIsoDayOfWeek(dateStr);
    for (i = 0; i < list.length; i++) {
      if (!list[i].specific_date && Number(list[i].day_of_week) === dow) {
        if (list[i].is_day_off || !list[i].start_time || !list[i].end_time) {
          return { isDayOff: true, source: 'weekly' };
        }
        return {
          isDayOff: false,
          source: 'weekly',
          startTime: list[i].start_time,
          endTime: list[i].end_time,
          startMin: timeToMinutes(list[i].start_time),
          endMin: timeToMinutes(list[i].end_time)
        };
      }
    }

    return { isDayOff: true, source: 'none' };
  }

  function generateFreeSlots(opts) {
    var dateStr = opts.dateStr;
    var durationMin = Math.max(10, Number(opts.durationMin) || 60);
    var bufferMin = Math.max(0, Number(opts.bufferMin) || 0);
    var stepMin = Math.max(15, Number(opts.stepMin) || 30);
    var minLeadMin = typeof opts.minLeadMin === 'number' ? opts.minLeadMin : 30;

    var daySched = resolveDaySchedule(dateStr, opts.schedules);
    if (daySched.isDayOff || daySched.startMin >= daySched.endMin) {
      return [];
    }

    var now = getMoscowNow(opts.nowDateStr, opts.nowTimeStr, opts.timeZone);
    var nowDate = opts.nowDateStr || now.date;
    var nowTime = opts.nowTimeStr || now.time;

    if (dateStr < nowDate) {
      return [];
    }
    var minAllowedStart = dateStr === nowDate ? (timeToMinutes(nowTime) + minLeadMin) : 0;

    var dayBookings = (opts.bookings || []).filter(function (b) {
      return b.date === dateStr && String(b.status || '').toLowerCase() !== 'cancelled';
    }).map(function (b) {
      return {
        startMin: timeToMinutes(b.start_time),
        endMin: timeToMinutes(b.end_time)
      };
    });

    var slots = [];
    for (var start = daySched.startMin; start + durationMin <= daySched.endMin; start += stepMin) {
      if (start < minAllowedStart) {
        continue;
      }

      var hasConflict = false;
      for (var i = 0; i < dayBookings.length; i++) {
        var b = dayBookings[i];
        if (start < (b.endMin + bufferMin) && (start + durationMin + bufferMin) > b.startMin) {
          hasConflict = true;
          break;
        }
      }

      if (!hasConflict) {
        slots.push(minutesToTime(start));
      }
    }

    return slots;
  }

  function buildFreeWindowsText(opts) {
    var master = opts.master || {};
    var service = opts.service || null;
    var daysCount = opts.daysCount || 7;
    var stepMin = opts.stepMin || 60;
    var durationMin = service ? Number(service.duration_min) : 60;
    var bufferMin = Number(master.buffer_min) || 0;
    var masterTz = master.timezone || (window.APP_CONFIG && window.APP_CONFIG.TIMEZONE) || 'Europe/Moscow';
    var now = getMoscowNow(opts.serverToday, opts.serverTime, masterTz);
    var todayStr = opts.serverToday || now.date;
    var nowTime = opts.serverTime || now.time;

    var lines = [];
    var header = '✨ Свободные окна на ближайшие ' + daysCount + ' дней';
    if (master.name) {
      header += ' — ' + master.name;
    }
    lines.push(header);

    if (service && service.title) {
      lines.push('Услуга: ' + service.title + ' (' + durationMin + ' мин)');
    }
    if (masterTz !== 'Europe/Moscow' && typeof window.getTimezoneMeta === 'function') {
      var tzMeta = window.getTimezoneMeta(masterTz);
      lines.push('🕒 Время: ' + tzMeta.shortLabel + ' (' + tzMeta.utc + ')');
    }
    lines.push('');

    var daysWithSlots = 0;
    for (var offset = 0; offset < daysCount; offset++) {
      var dateStr = addDays(todayStr, offset);
      var slots = generateFreeSlots({
        dateStr: dateStr,
        durationMin: durationMin,
        bufferMin: bufferMin,
        stepMin: stepMin,
        timeZone: masterTz,
        schedules: opts.schedules,
        bookings: opts.bookings,
        nowDateStr: todayStr,
        nowTimeStr: nowTime
      });

      if (slots.length > 0) {
        daysWithSlots++;
        var prefix = offset === 0 ? 'Сегодня (' + formatShortDate(dateStr) + ')' : formatShortDate(dateStr);
        lines.push('📅 ' + prefix + ': ' + slots.join(', '));
      }
    }

    if (daysWithSlots === 0) {
      lines.push('На ближайшие ' + daysCount + ' дней свободных окон пока нет.');
      lines.push('Настройте рабочие дни в графике ниже и сохраните изменения.');
    }

    var bodyWithoutLink = lines.join('\n');
    lines.push('');
    lines.push('📲 Записаться онлайн:');
    lines.push(window.buildMasterBookingLink(master.tg_id));

    return {
      text: lines.join('\n'),
      bodyWithoutLink: bodyWithoutLink,
      daysWithSlots: daysWithSlots
    };
  }

  window.BookingUtils = {
    WEEKDAYS_SHORT: WEEKDAYS_SHORT,
    WEEKDAYS_FULL: WEEKDAYS_FULL,
    formatPrice: formatPrice,
    formatPhone: formatPhone,
    formatTelHref: formatTelHref,
    timeToMinutes: timeToMinutes,
    minutesToTime: minutesToTime,
    getMoscowNow: getMoscowNow,
    getSyncedMoscowNow: getSyncedMoscowNow,
    getMinutesUntilVisit: getMinutesUntilVisit,
    generateUuid: generateUuid,
    sanitizeTgUsername: sanitizeTgUsername,
    addDays: addDays,
    getIsoDayOfWeek: getIsoDayOfWeek,
    formatShortDate: formatShortDate,
    getDateParts: getDateParts,
    buildWeeklyScheduleDraft: buildWeeklyScheduleDraft,
    resolveDaySchedule: resolveDaySchedule,
    generateFreeSlots: generateFreeSlots,
    buildFreeWindowsText: buildFreeWindowsText
  };
})();
