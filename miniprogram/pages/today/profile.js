function normalizeStart(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const [year, month, day] = value.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1] ? value : '';
}

function normalizeNames(value) {
  const names = [];
  if (!Array.isArray(value)) return names;
  for (const item of value) {
    const name = typeof item === 'string' ? item.trim() : '';
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

const timeLimits = [0, 25, 30, 35, 40, 45, 50, 55, 60, 75, 90, 120];
const kitchenDefaults = { people: 2, burners: 2, limit: 55, soyMain: false };
const stockLimit = 10000000;

function validKitchenValue(key, value) {
  if (key === 'people') return Number.isInteger(value) && value >= 1 && value <= 8;
  if (key === 'burners') return value === 1 || value === 2;
  if (key === 'limit') return timeLimits.includes(value);
  if (key === 'soyMain') return typeof value === 'boolean';
  return false;
}

function kitchenValues(source) {
  const values = { ...kitchenDefaults };
  for (const key of Object.keys(values)) {
    if (validKitchenValue(key, source[key])) values[key] = source[key];
  }
  return values;
}

function kitchenData(draft) {
  const { people, burners, limit, soyMain } = kitchenValues(draft);
  return {
    draftPeople: people, draftBurners: burners, draftLimit: limit, draftSoyMain: soyMain,
    timeOptions: timeLimits.map((value) => ({ value, label: value ? String(value) : '不限' })),
  };
}

function setKitchen(draft, key, value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  if (!validKitchenValue(key, value)) return null;
  return { ...draft, ...kitchenValues(draft), [key]: value };
}

// Keep inventory by exact ingredient and unit. Exclusion groups such as 鸡肉
// also cover cooked ingredients, which cannot be interchanged in the pantry.
function normalizeStock(rows, items) {
  if (!Array.isArray(rows)) return [];
  const units = Array.isArray(items) ? new Map(items.map((item) => [item.name, item.unit])) : null;
  const available = new Map();
  for (const row of rows) {
    if (!row || typeof row.name !== 'string' || !row.name.trim() || !['克', '个', '毫升'].includes(row.unit)) continue;
    if (units && units.get(row.name) !== row.unit) continue;
    if (!Number.isInteger(row.qty) || row.qty <= 0 || row.qty > stockLimit) continue;
    const previous = available.get(row.name);
    const qty = row.qty + (previous ? previous.qty : 0);
    if (qty <= stockLimit && (!previous || previous.unit === row.unit)) {
      available.set(row.name, { name: row.name, qty, unit: row.unit });
    }
  }
  return [...available.values()];
}

function setStock(draft, items, name, qty) {
  const item = Array.isArray(items) && items.find((food) => food.name === name);
  if (!item || !['克', '个', '毫升'].includes(item.unit)) return null;
  if (qty === '') qty = 0;
  if (typeof qty === 'string' && /^\d+$/.test(qty)) qty = Number(qty);
  if (!Number.isInteger(qty) || qty < 0 || qty > stockLimit) return null;
  const inventory = normalizeStock(draft.inventory, items).filter((row) => row.name !== name);
  if (qty) inventory.push({ name, qty, unit: item.unit });
  return { ...draft, inventory };
}

const stockCategories = [
  { key: 'meat', title: '肉蛋鱼', names: ['鸡蛋', '鸡胸肉', '熟鸡胸肉', '熟鸡肉', '牛肉', '瘦牛肉末', '猪肉', '瘦猪肉末', '鲈鱼肉', '鳕鱼肉', '虾仁'] },
  { key: 'veg', title: '蔬菜', names: ['番茄', '胡萝卜', '小白菜', '菠菜', '油麦菜', '菜心', '生菜', '娃娃菜', '空心菜', '包菜', '西兰花', '西葫芦', '冬瓜', '南瓜', '黄瓜', '丝瓜', '甜椒', '白萝卜', '莲藕'] },
  { key: 'staple', title: '谷薯', names: ['熟米饭', '小米', '燕麦片', '小麦挂面', '荞麦面', '鲜米粉', '全麦粉', '小麦馒头', '小麦馒头片', '玉米面', '玉米粒', '山药', '土豆', '芋头', '红薯', '紫薯'] },
  { key: 'dairy', title: '奶豆', names: ['牛奶', '原味酸奶', '北豆腐', '毛豆', '鲜豌豆', '红扁豆'] },
  { key: 'mushroom', title: '菌菇', names: ['鲜香菇', '口蘑', '平菇', '杏鲍菇'] },
  { key: 'fruit', title: '水果', names: ['苹果', '香蕉', '梨'] },
  { key: 'other', title: '其他', names: ['蒜', '盐', '菜籽油', '水', '汤底用水'] },
];

function inventoryData(draft, items, category, editingName) {
  const foods = Array.isArray(items) ? items : [];
  const quantities = new Map(normalizeStock(draft.inventory, foods).map((row) => [row.name, row.qty]));
  const groups = stockCategories.map(({ key, title }) => ({ key, title, rows: [] }));
  const filled = { key: 'filled', title: '已填', rows: [] };
  for (const { name, unit } of foods) {
    const row = { name, unit, qty: quantities.get(name) || '' };
    const i = stockCategories.findIndex((group) => group.names.includes(name));
    groups[i < 0 ? groups.length - 1 : i].rows.push(row);
    // Keep the active input mounted while a user clears the old value to retype it.
    if (row.qty || (category === 'filled' && row.name === editingName)) filled.rows.push(row);
  }
  const available = groups.filter((group) => group.rows.length);
  available.push(filled);
  const selected = available.find((group) => group.key === category) || available[0];
  return {
    stockGroups: available.map(({ key, title, rows }) => ({ key, title, count: rows.filter((row) => row.qty).length })),
    stockGroup: selected.key, stockRows: selected.rows, stockCount: quantities.size,
  };
}

function createDraft(profile, items) {
  const source = profile && typeof profile === 'object' ? profile : {};
  const exclude = normalizeNames(source.exclude);
  const prefer = normalizeNames(source.prefer).filter((name) => !exclude.includes(name));
  const draft = { start: normalizeStart(source.start), quick: Boolean(source.quick), exclude, prefer };
  // Legacy callers without an ingredient catalogue still read the four original fields.
  // The settings page supplies its catalogue when migrating older saved profiles.
  if (!items && !('inventory' in source) && !Object.keys(kitchenDefaults).some((key) => key in source)) return draft;
  return { ...draft, ...kitchenValues(source), inventory: normalizeStock(source.inventory, items) };
}

function chooseIngredient(draft, kind, name, foods) {
  const validKind = kind === 'exclude' || kind === 'prefer';
  if (!validKind || !Array.isArray(foods) || !foods.includes(name)) return null;
  let exclude = draft.exclude.slice();
  let prefer = draft.prefer.slice();
  if (kind === 'exclude') {
    const adding = !exclude.includes(name);
    exclude = adding ? [...exclude, name] : exclude.filter((item) => item !== name);
    if (adding) prefer = prefer.filter((item) => item !== name);
  } else if (prefer.includes(name)) {
    prefer = prefer.filter((item) => item !== name);
  } else {
    if (exclude.includes(name)) return null;
    prefer = [...prefer, name];
  }
  return { ...draft, exclude, prefer };
}

function ingredientRows(draft, foods) {
  const excluded = new Set(draft.exclude);
  const preferred = new Set(draft.prefer);
  return foods.map((name) => ({
    name,
    excluded: excluded.has(name),
    preferred: preferred.has(name),
  }));
}

function profileSummary(profile, today) {
  const draft = createDraft(profile);
  const listLabel = (list, empty) =>
    !list.length ? empty : list.length === 1 ? list[0] : `${list[0]}等 ${list.length} 种`;
  let startLabel = '未设置';
  if (draft.start) {
    const [year, month, day] = draft.start.split('-');
    const sameYear = year === today.slice(0, 4);
    startLabel = sameYear
      ? `${Number(month)}月${Number(day)}日`
      : `${year}年${Number(month)}月${Number(day)}日`;
  }
  return {
    startLabel,
    excludeLabel: listLabel(draft.exclude, '无忌口'),
    preferLabel: listLabel(draft.prefer, '不限'),
  };
}

module.exports = {
  createDraft, chooseIngredient, ingredientRows, profileSummary,
  kitchenData, setKitchen, inventoryData, setStock,
};
