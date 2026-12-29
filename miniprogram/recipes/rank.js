'use strict';

function blocked(c, ctx) {
  if (ctx.quick && c.minutes > 20) return true;
  var exclude = ctx.exclude || [];
  var tags = c.tags || [];
  for (var i = 0; i < tags.length; i++) {
    if (exclude.indexOf(tags[i]) !== -1) return true;
  }
  var used = ctx.used || [];
  for (var j = 0; j < used.length; j++) {
    if (used[j] && used[j].id === c.id) return true;
  }
  return false;
}
function repeated(c, used, field) {
  var value = c[field];
  if (typeof value !== 'string' || !value.trim()) return false;
  for (var i = 0; i < used.length; i++) {
    if (used[i] && used[i][field] === value) return true;
  }
  return false;
}
function preferHit(c, prefer) {
  var tags = c.tags || [];
  for (var i = 0; i < prefer.length; i++) {
    var word = prefer[i];
    if (!word) continue;
    if (tags.indexOf(word) !== -1 || c.protein === word) return word;
    if (typeof c.veg === 'string' && c.veg.indexOf(word) !== -1) return word;
  }
  return '';
}
function scatter(day, date, slot, id) {
  var text = day + '|' + date + '|' + slot + '|' + id;
  var hash = 2166136261;
  for (var i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  hash ^= hash >>> 16;
  return (hash >>> 0) % 16;
}
function copyCandidate(c, score, reasons) {
  var item = {};
  for (var key in c) if (Object.prototype.hasOwnProperty.call(c, key)) item[key] = c[key];
  item.score = score;
  item.reasons = reasons;
  return item;
}

var DUPLICATES = [
  ['protein', 30, '今日主料重复'],
  ['veg', 14, '今日菜品重复'],
  ['method', 10, '今日做法重复']
];

function rank(candidates, ctx) {
  var weather = ctx.weather;
  var hot = !!weather && (weather.temp >= 28 || (weather.temp >= 25 && weather.humidity >= 75));
  var cold = !!weather && weather.temp <= 12;
  var used = ctx.used || [];
  var recent = ctx.recent || [];
  var prefer = ctx.prefer || [];
  var result = [];
  for (var i = 0; i < (candidates || []).length; i++) {
    var c = candidates[i];
    if (blocked(c, ctx)) continue;
    var score = 0;
    var reasons = [];
    var matched = false;
    if (hot && c.climate === 'fresh') { score += 35; reasons.push('天热偏清爽'); matched = true; }
    if (cold && c.climate === 'warm') { score += 35; reasons.push('天冷偏温热'); matched = true; }
    var hit = preferHit(c, prefer);
    if (hit) { score += 22; reasons.push('合偏好：' + hit); matched = true; }
    if (!matched) reasons.push('按天轮换');
    for (var j = 0; j < DUPLICATES.length; j++) {
      var rule = DUPLICATES[j];
      if (repeated(c, used, rule[0])) { score -= rule[1]; reasons.push(rule[2]); }
    }
    if (recent.indexOf(c.id) !== -1) { score -= 55; reasons.push('近期已选过'); }
    score += scatter(ctx.day, ctx.date, ctx.slot, c.id);
    result.push(copyCandidate(c, score, reasons));
  }
  result.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
  });
  return result;
}

module.exports = { rank: rank };
