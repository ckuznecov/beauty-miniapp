/**
 * Окошко TMA — Weekly Schedules, Date Exceptions & Conflict Detection (v1.2.1)
 * Split from monolithic db.gs for fast GAS editor loading.
 */

/* ============================ SCHEDULES ============================ */

function serializeSchedule(row) {
  var dayVal = row.day_of_week !== '' && row.day_of_week !== null ? Number(row.day_of_week) : '';
  return {
    id: String(row.id || ''),
    master_id: String(row.master_id || '').trim(),
    day_of_week: isNaN(dayVal) ? '' : dayVal,
    specific_date: normalizeDateCell(row.specific_date),
    start_time: normalizeTimeCell(row.start_time),
    end_time: normalizeTimeCell(row.end_time),
    is_day_off: toBool(row.is_day_off, false)
  };
}

function getSchedulesByMasterId(masterId) {
  var target = String(masterId);
  var rows = readSheetObjects('schedules');
  var result = [];

  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].master_id) === target) {
      result.push(serializeSchedule(rows[i]));
    }
  }
  return result;
}

function resolveDayScheduleServer(dateStr, schedules) {
  var i;
  for (i = 0; i < schedules.length; i++) {
    if (schedules[i].specific_date === dateStr) {
      if (schedules[i].is_day_off || !schedules[i].start_time || !schedules[i].end_time) {
        return { isDayOff: true };
      }
      return {
        isDayOff: false,
        startMin: timeStrToMinutes(schedules[i].start_time),
        endMin: timeStrToMinutes(schedules[i].end_time)
      };
    }
  }

  var dow = getIsoDayOfWeekServer(dateStr);
  for (i = 0; i < schedules.length; i++) {
    if (!schedules[i].specific_date && Number(schedules[i].day_of_week) === dow) {
      if (schedules[i].is_day_off || !schedules[i].start_time || !schedules[i].end_time) {
        return { isDayOff: true };
      }
      return {
        isDayOff: false,
        startMin: timeStrToMinutes(schedules[i].start_time),
        endMin: timeStrToMinutes(schedules[i].end_time)
      };
    }
  }

  return { isDayOff: true };
}

/**
 * Finds confirmed future bookings that conflict with the updated schedule.
 */
function findScheduleConflicts(masterId, schedules, specificDateOnly, preloadedBookings, masterTimezone) {
  var targetMaster = String(masterId);
  var tz = masterTimezone ? normalizeTimezone(masterTimezone) : null;
  if (!tz) {
    var masterRow = findMasterByTgId(targetMaster);
    tz = normalizeTimezone(masterRow && masterRow.timezone);
  }
  var todayStr = todayDateStr(tz);
  var nowMin = timeStrToMinutes(nowTimeStr(tz));
  var rows = Array.isArray(preloadedBookings) ? preloadedBookings : readSheetObjects('bookings');
  var conflicts = [];

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r.master_id) !== targetMaster) {
      continue;
    }
    if (String(r.status || '').toLowerCase() !== 'confirmed') {
      continue;
    }
    var bDate = normalizeDateCell(r.date);
    if (!bDate || bDate < todayStr) {
      continue;
    }
    if (specificDateOnly && bDate !== specificDateOnly) {
      continue;
    }

    var bStartStr = normalizeTimeCell(r.start_time);
    var bEndStr = normalizeTimeCell(r.end_time);
    var bStart = timeStrToMinutes(bStartStr);
    var bEnd = timeStrToMinutes(bEndStr);
    if (bDate === todayStr && bEnd <= nowMin) {
      continue;
    }

    var daySched = resolveDayScheduleServer(bDate, schedules);
    if (daySched.isDayOff || bStart < daySched.startMin || bEnd > daySched.endMin) {
      conflicts.push({
        booking_id: String(r.id || ''),
        date: bDate,
        start_time: bStartStr,
        end_time: bEndStr,
        client_name: String(r.client_name || ''),
        service_title: String(r.service_title || ''),
        reason: daySched.isDayOff ? 'day_off' : 'outside_hours'
      });
    }
  }

  conflicts.sort(function (a, b) {
    return (a.date + ' ' + a.start_time).localeCompare(b.date + ' ' + b.start_time);
  });
  return conflicts;
}

/**
 * Batch-updates all 7 weekly schedule days in a single matrix pass inside ScriptLock
 * and returns { schedules, conflicts }.
 */
function saveMasterWeeklySchedule(masterId, daysList) {
  var targetMaster = String(masterId);
  if (!Array.isArray(daysList) || daysList.length === 0) {
    throw createAppError('VALIDATION_ERROR', 'Не переданы данные недельного графика');
  }

  var normalizedDays = [];
  for (var d = 0; d < daysList.length; d++) {
    var item = daysList[d];
    var dayNum = parseInt(item.day_of_week, 10);
    if (isNaN(dayNum) || dayNum < 1 || dayNum > 7) {
      continue;
    }
    var isDayOff = toBool(item.is_day_off, false);
    var startTime = normalizeTimeCell(item.start_time || '10:00');
    var endTime = normalizeTimeCell(item.end_time || '19:00');

    if (!isDayOff) {
      if (!isValidTimeStr(startTime) || !isValidTimeStr(endTime)) {
        throw createAppError('VALIDATION_ERROR', 'Некорректный формат времени (ЧЧ:ММ)');
      }
      if (timeStrToMinutes(startTime) >= timeStrToMinutes(endTime)) {
        throw createAppError('VALIDATION_ERROR', 'Время окончания должно быть позже времени начала');
      }
    }

    normalizedDays.push({
      day_of_week: dayNum,
      is_day_off: isDayOff,
      start_time: isDayOff ? '' : startTime,
      end_time: isDayOff ? '' : endTime
    });
  }

  if (normalizedDays.length === 0) {
    throw createAppError('VALIDATION_ERROR', 'Не переданы корректные дни недели');
  }

  return withScriptLock(function () {
    var sheet = getSheet('schedules');
    var meta = getSheetHeaderMap('schedules', sheet);
    var lastRow = sheet.getLastRow();
    var values = [];
    var displayValues = [];

    if (lastRow >= 2) {
      var range = sheet.getRange(2, 1, lastRow - 1, meta.colCount);
      values = range.getValues();
      displayValues = range.getDisplayValues();
    }

    var colId = meta.map.id;
    var colMaster = meta.map.master_id;
    var colDow = meta.map.day_of_week;
    var colSpecDate = meta.map.specific_date;

    var weeklyIdxByDay = {};
    for (var r = 0; r < values.length; r++) {
      var rowMaster = unsanitizeFromSheet(displayValues[r][colMaster]).trim();
      var rowSpecDate = unsanitizeFromSheet(displayValues[r][colSpecDate]).trim();
      if (rowMaster === targetMaster && !rowSpecDate) {
        var dow = Number(values[r][colDow]);
        if (dow >= 1 && dow <= 7) {
          weeklyIdxByDay[dow] = r;
        }
      }
    }

    var modifiedFlags = {};
    var minModIdx = -1;
    var maxModIdx = -1;
    var newRows = [];

    for (var i = 0; i < normalizedDays.length; i++) {
      var daySpec = normalizedDays[i];
      var existingIdx = typeof weeklyIdxByDay[daySpec.day_of_week] !== 'undefined'
        ? weeklyIdxByDay[daySpec.day_of_week]
        : -1;

      var record = {
        id: existingIdx !== -1 ? unsanitizeFromSheet(values[existingIdx][colId]) : generateId('sch'),
        master_id: targetMaster,
        day_of_week: daySpec.day_of_week,
        specific_date: '',
        start_time: daySpec.start_time,
        end_time: daySpec.end_time,
        is_day_off: daySpec.is_day_off
      };

      if (existingIdx !== -1) {
        values[existingIdx] = objectToRow('schedules', record, values[existingIdx], meta);
        modifiedFlags[existingIdx] = true;
        if (minModIdx === -1 || existingIdx < minModIdx) {
          minModIdx = existingIdx;
        }
        if (maxModIdx === -1 || existingIdx > maxModIdx) {
          maxModIdx = existingIdx;
        }
      } else {
        newRows.push(objectToRow('schedules', record, null, meta));
      }
    }

    // Batch-write modified existing rows in one contiguous matrix write
    if (minModIdx !== -1) {
      var batchSlice = [];
      for (var rowIdx = minModIdx; rowIdx <= maxModIdx; rowIdx++) {
        if (modifiedFlags[rowIdx]) {
          batchSlice.push(values[rowIdx]);
        } else {
          // Preserve untouched rows safely, ensuring TEXT_FORMAT_COLUMNS stay sanitized strings
          var preservedRow = values[rowIdx].slice();
          for (var col = 0; col < meta.headers.length; col++) {
            if (TEXT_FORMAT_COLUMNS.indexOf(meta.headers[col]) !== -1) {
              preservedRow[col] = sanitizeForSheet(unsanitizeFromSheet(displayValues[rowIdx][col]));
            }
          }
          batchSlice.push(preservedRow);
        }
      }
      var startUpdateRow = minModIdx + 2;
      applyRowTextFormatsBatch(sheet, startUpdateRow, batchSlice.length, meta);
      sheet.getRange(startUpdateRow, 1, batchSlice.length, meta.colCount).setValues(batchSlice);
    }

    // Batch-append all new weekly rows in a single matrix write
    if (newRows.length > 0) {
      var startNewRow = Math.max(lastRow + 1, 2);
      ensureRowCapacity(sheet, startNewRow + newRows.length - 1);
      applyRowTextFormatsBatch(sheet, startNewRow, newRows.length, meta);
      sheet.getRange(startNewRow, 1, newRows.length, meta.colCount).setValues(newRows);
    }

    var schedules = getSchedulesByMasterId(targetMaster);
    var conflicts = findScheduleConflicts(targetMaster, schedules, '');
    return { schedules: schedules, conflicts: conflicts };
  });
}

function saveMasterDateException(masterId, excData) {
  var targetMaster = String(masterId);
  var specificDate = normalizeDateCell(excData && excData.specific_date);
  if (!isValidDateStr(specificDate)) {
    throw createAppError('VALIDATION_ERROR', 'Укажите корректную дату (ГГГГ-ММ-ДД)');
  }

  var isDayOff = toBool(excData.is_day_off, true);
  var startTime = normalizeTimeCell(excData.start_time || '10:00');
  var endTime = normalizeTimeCell(excData.end_time || '19:00');

  if (!isDayOff) {
    if (!isValidTimeStr(startTime) || !isValidTimeStr(endTime)) {
      throw createAppError('VALIDATION_ERROR', 'Некорректный формат времени');
    }
    if (timeStrToMinutes(startTime) >= timeStrToMinutes(endTime)) {
      throw createAppError('VALIDATION_ERROR', 'Время окончания должно быть позже времени начала');
    }
  }

  return withScriptLock(function () {
    var rows = readSheetObjects('schedules');
    var existing = null;
    for (var i = 0; i < rows.length; i++) {
      if (
        String(rows[i].master_id) === targetMaster &&
        normalizeDateCell(rows[i].specific_date) === specificDate
      ) {
        existing = rows[i];
        break;
      }
    }

    var record = {
      id: existing ? String(existing.id) : generateId('exc'),
      master_id: targetMaster,
      day_of_week: '',
      specific_date: specificDate,
      start_time: isDayOff ? '' : startTime,
      end_time: isDayOff ? '' : endTime,
      is_day_off: isDayOff
    };

    if (existing) {
      updateRowObject('schedules', existing._row, record);
    } else {
      appendRowObject('schedules', record);
    }

    var schedules = getSchedulesByMasterId(targetMaster);
    var conflicts = findScheduleConflicts(targetMaster, schedules, specificDate);
    return { schedules: schedules, conflicts: conflicts };
  });
}

function deleteMasterDateException(masterId, excId) {
  var targetMaster = String(masterId);
  var targetId = String(excId || '').trim();
  if (!targetId) {
    throw createAppError('VALIDATION_ERROR', 'Не указан ID исключения');
  }

  return withScriptLock(function () {
    var rows = readSheetObjects('schedules');
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].id) === targetId) {
        if (String(rows[i].master_id) !== targetMaster) {
          throw createAppError('FORBIDDEN', 'Нет доступа к этой записи графика');
        }
        getSheet('schedules').deleteRow(rows[i]._row);
        return getSchedulesByMasterId(targetMaster);
      }
    }
    throw createAppError('NOT_FOUND', 'Исключение не найдено');
  });
}
