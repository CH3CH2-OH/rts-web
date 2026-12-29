/** 管理后台引导配置：空名称文案、排序和搜索。 */

export function guideAdminCatLabel(title) {
  const text = String(title || '').trim();
  return text || '未命名分类';
}

export function guideAdminEntryLabel(title) {
  const text = String(title || '').trim();
  return text || '未命名条目';
}

export function reorderGuideAdminList(list, from, to) {
  if (!Array.isArray(list)) return false;
  const start = Number(from);
  const end = Number(to);
  if (!Number.isInteger(start) || !Number.isInteger(end)) return false;
  if (start < 0 || start >= list.length || end < 0 || end >= list.length) return false;
  if (start === end) return false;
  const [item] = list.splice(start, 1);
  list.splice(end, 0, item);
  return true;
}

export function moveGuideAdminItem(list, index, delta) {
  if (!Array.isArray(list)) return false;
  const from = Number(index);
  const step = Number(delta);
  const to = from + step;
  if (!Number.isInteger(from) || !Number.isInteger(step)) return false;
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return false;
  const [item] = list.splice(from, 1);
  list.splice(to, 0, item);
  return true;
}

export function nextGuideCatIndexAfterRemove(oldLength, removedIndex) {
  const length = Number(oldLength);
  const index = Number(removedIndex);
  const nextLength = length - 1;
  if (!Number.isInteger(length) || !Number.isInteger(index) || nextLength <= 0) return -1;
  if (index < nextLength) return index;
  return nextLength - 1;
}

function includesQuery(text, query) {
  return String(text || '').toLowerCase().includes(query);
}

export function searchGuideAdmin(catalog, terms, query) {
  const q = String(query || '').trim().toLowerCase();
  const empty = { categories: [], entries: [], terms: [] };
  if (!q) return empty;
  const categories = [];
  const entries = [];
  const termHits = [];
  for (const category of Array.isArray(catalog) ? catalog : []) {
    const catTitle = String(category && category.title || '');
    const catLabel = guideAdminCatLabel(catTitle);
    if (includesQuery(catTitle, q) || includesQuery(catLabel, q)) {
      categories.push({ id: category.id, title: catTitle });
    }
    for (const entry of Array.isArray(category && category.entries) ? category.entries : []) {
      const title = String(entry && entry.title || '');
      const body = String(entry && entry.body || '');
      const entryLabel = guideAdminEntryLabel(title);
      if (includesQuery(title, q) || includesQuery(body, q) || includesQuery(entryLabel, q)) {
        entries.push({
          categoryId: category.id,
          categoryTitle: catTitle,
          id: entry.id,
          title,
        });
      }
    }
  }
  const termSrc = terms && typeof terms === 'object' && !Array.isArray(terms) ? terms : {};
  for (const [name, desc] of Object.entries(termSrc)) {
    if (includesQuery(name, q) || includesQuery(desc, q)) {
      termHits.push({ name, desc: String(desc || '') });
    }
  }
  return { categories, entries, terms: termHits };
}
