'use strict';

const BREAKFAST_METHODS = new Set(['porridge', 'soup', 'vermicelli', 'steam']);
const BREAKFAST_MAINS = new Set(['egg', 'tofu', 'chicken', 'beef', 'pork']);
const BREAKFAST_VEGETABLES = new Set([
  'tomato',
  'zucchini',
  'cabbage',
  'carrot',
  'pumpkin',
  'broccoli',
  'spinach',
  'mushroom',
]);
const FRUIT_IDS = new Set([
  'steam-apple',
  'steam-pear',
  'steam-banana',
  'yogurt-apple',
  'yogurt-pear',
  'yogurt-banana',
]);

function pictureKey(meal) {
  if (meal === null || typeof meal !== 'object') return '';
  const id = meal.id;
  if (typeof id !== 'string') return '';
  if (/^(extra|fast)-[0-9]{2}$/.test(id)) return id;
  if (/^set-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return id;
  if (FRUIT_IDS.has(id)) return id;

  const parts = id.split('-');
  if (parts.length !== 3) return '';
  const [method, main, vegetable] = parts;
  if (
    !BREAKFAST_METHODS.has(method) ||
    !BREAKFAST_MAINS.has(main) ||
    !BREAKFAST_VEGETABLES.has(vegetable)
  ) {
    return '';
  }
  return `${method}-${vegetable}`;
}

function resolvePicture(meal, local, failed) {
  const isFailed = (url) => failed instanceof Set && failed.has(url);

  if (meal !== null && typeof meal === 'object') {
    const cover = meal.cover;
    if (typeof cover === 'string' && cover.length > 0 && !isFailed(cover)) {
      return cover;
    }
  }

  const key = pictureKey(meal);
  if (key === '' || local === null || typeof local !== 'object') return '';
  if (!Object.prototype.hasOwnProperty.call(local, key)) return '';

  const source = local[key];
  if (typeof source !== 'string' || source.length === 0 || isFailed(source)) {
    return '';
  }
  return source;
}

module.exports = { pictureKey, resolvePicture };
