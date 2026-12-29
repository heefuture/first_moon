const categories = [
  { key: 'staple', label: '主食' },
  { key: 'meat', label: '荤菜' },
  { key: 'veg', label: '素菜' },
  { key: 'soup', label: '汤品' },
];

const categoryKeys = new Set(categories.map(({ key }) => key));

function isDish(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    categoryKeys.has(value.course)
  );
}

function validDishes(pool) {
  return Array.isArray(pool) ? pool.filter(isDish) : [];
}

function normalizeIds(ids) {
  if (typeof ids === 'string') return ids.length > 0 ? [ids] : [];
  if (!Array.isArray(ids)) return [];
  return ids.filter((id) => typeof id === 'string' && id.length > 0);
}

function isSet(slot) {
  return slot === 'lunch' || slot === 'dinner';
}

function arrange(pool, ids) {
  const dishes = validDishes(pool);
  const preferred = new Set(normalizeIds(ids));
  const result = [];

  for (const category of categories) {
    let chosen = null;
    for (const id of preferred) {
      chosen = dishes.find((dish) => dish.course === category.key && dish.id === id);
      if (chosen) break;
    }
    if (!chosen) {
      chosen = dishes.find((dish) => dish.course === category.key);
    }
    if (chosen) result.push(chosen);
  }

  return result;
}

function candidates(pool, meals, key) {
  if (!categoryKeys.has(key)) return [];

  const mealIds = new Set();
  if (Array.isArray(meals)) {
    for (const meal of meals) {
      if (isDish(meal)) mealIds.add(meal.id);
    }
  }

  const seen = new Set();
  const result = [];
  for (const dish of validDishes(pool)) {
    if (dish.course !== key || seen.has(dish.id)) continue;
    seen.add(dish.id);
    if (!mealIds.has(dish.id)) result.push(dish);
  }
  return result;
}

function replace(pool, meals, key, id) {
  const result = Array.isArray(meals) ? meals.slice() : [];
  if (!categoryKeys.has(key)) return result;

  const index = result.findIndex((meal) => isDish(meal) && meal.course === key);
  if (index === -1) return result;

  const target = candidates(pool, meals, key).find((dish) => dish.id === id);
  if (!target) return result;

  result[index] = target;
  return result;
}

function idsByCategory(meals) {
  const ids = new Map();
  if (!Array.isArray(meals)) return ids;

  for (const dish of meals) {
    if (isDish(dish) && !ids.has(dish.course)) {
      ids.set(dish.course, dish.id);
    }
  }
  return ids;
}

function changes(before, after) {
  const beforeIds = idsByCategory(before);
  const afterIds = idsByCategory(after);
  const result = [];

  for (const { key } of categories) {
    if (beforeIds.get(key) !== afterIds.get(key)) result.push(key);
  }
  return result;
}

module.exports = { categories, isSet, arrange, candidates, replace, changes };
