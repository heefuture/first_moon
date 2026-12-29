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

function createDraft(profile) {
  const source = profile || {};
  const exclude = normalizeNames(source.exclude);
  const prefer = normalizeNames(source.prefer).filter((name) => !exclude.includes(name));
  return { start: normalizeStart(source.start), quick: Boolean(source.quick), exclude, prefer };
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

module.exports = { createDraft, chooseIngredient, ingredientRows, profileSummary };
