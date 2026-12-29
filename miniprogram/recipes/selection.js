'use strict';

function asIds(raw) {
  var source;
  if (typeof raw === 'string') {
    source = raw === '' ? [] : [raw];
  } else if (Array.isArray(raw)) {
    source = raw;
  } else {
    return [];
  }

  var ids = [];
  for (var i = 0; i < source.length; i++) {
    var id = source[i];
    if (typeof id === 'string' && id !== '' && ids.indexOf(id) === -1) {
      ids.push(id);
    }
  }
  return ids;
}

function toggleId(raw, id) {
  var ids = asIds(raw);
  if (typeof id !== 'string' || id === '') {
    return ids;
  }

  var index = ids.indexOf(id);
  if (index === -1) {
    ids.push(id);
  } else {
    ids.splice(index, 1);
  }
  return ids;
}

function copyWithChecked(item, checked) {
  var copy = {};
  for (var key in item) {
    if (Object.prototype.hasOwnProperty.call(item, key)) {
      copy[key] = item[key];
    }
  }
  copy.checked = checked;
  return copy;
}

function choices(pool, raw, count) {
  var list = Array.isArray(pool) ? pool : [];
  var limit = count === undefined ? 4 : Math.floor(Number(count));
  if (isNaN(limit) || limit < 0) {
    limit = 0;
  }

  var selected = asIds(raw);
  var poolIds = [];
  var i;
  for (i = 0; i < list.length; i++) {
    poolIds.push(list[i].id);
  }

  var ids = [];
  for (i = 0; i < selected.length; i++) {
    if (poolIds.indexOf(selected[i]) !== -1) {
      ids.push(selected[i]);
    }
  }

  var items = [];
  var shown = [];
  var initialCount = Math.min(limit, list.length);
  for (i = 0; i < initialCount; i++) {
    var baseItem = list[i];
    items.push(copyWithChecked(baseItem, ids.indexOf(baseItem.id) !== -1));
    shown.push(baseItem.id);
  }

  for (i = 0; i < list.length; i++) {
    var extraItem = list[i];
    if (ids.indexOf(extraItem.id) !== -1 && shown.indexOf(extraItem.id) === -1) {
      items.push(copyWithChecked(extraItem, true));
      shown.push(extraItem.id);
    }
  }

  return {
    items: items,
    ids: ids,
    more: items.length < list.length
  };
}

function pad(value, width) {
  var text = String(value);
  while (text.length < width) {
    text = '0' + text;
  }
  return text;
}

function toUtcDate(iso) {
  var parts = iso.split('-');
  var date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return date;
}

function formatDate(date) {
  return pad(date.getUTCFullYear(), 4) + '-' +
    pad(date.getUTCMonth() + 1, 2) + '-' +
    pad(date.getUTCDate(), 2);
}

function shiftDate(iso, n) {
  var date = toUtcDate(iso);
  date.setUTCDate(date.getUTCDate() + Number(n));
  return formatDate(date);
}

var WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

function weekOf(iso, today) {
  var weekDay = toUtcDate(iso).getUTCDay();
  var offset = (weekDay + 6) % 7;
  var monday = shiftDate(iso, -offset);
  var days = [];

  for (var i = 0; i < 7; i++) {
    var date = shiftDate(monday, i);
    days.push({
      date: date,
      label: WEEK_LABELS[i],
      num: Number(date.slice(8, 10)),
      active: date === iso,
      today: date === today
    });
  }
  return days;
}

module.exports = {
  asIds: asIds,
  toggleId: toggleId,
  choices: choices,
  weekOf: weekOf,
  shiftDate: shiftDate
};
