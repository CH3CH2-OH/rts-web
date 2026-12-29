/** 游戏大厅指引：左侧条目，右侧演示图和正文，术语可悬浮或点击查看解释。 */

import { markGuideTerms, searchGuideEntries } from '../guideTerms.js';
import { placeGuideTermTip } from '../guideTermTip.js';
import { net } from '../net.js';
import { openPage } from './generals.js';

let selectedId = '';
let query = '';
let pinnedTerm = '';
let hoverTerm = '';
let bound = false;
let catalog = [];
let terms = {};

function el(id) {
  return document.getElementById(id);
}

function currentEntry() {
  const rows = searchGuideEntries(catalog, query);
  return rows.find((row) => row.id === selectedId) || rows[0] || null;
}

function hideTermTip() {
  const tip = el('guideTermTip');
  if (tip) tip.hidden = true;
  pinnedTerm = '';
  hoverTerm = '';
}

function placeTermTip(anchor) {
  const tip = el('guideTermTip');
  const main = tip?.parentElement;
  if (!tip || !main || !anchor) return;
  const placed = placeGuideTermTip({
    anchor: anchor.getBoundingClientRect(),
    tip: { width: tip.offsetWidth, height: tip.offsetHeight },
    host: main.getBoundingClientRect(),
    hostLayout: { width: main.offsetWidth, height: main.offsetHeight },
    view: { width: window.innerWidth, height: window.innerHeight },
  });
  tip.style.left = `${placed.left}px`;
  tip.style.top = `${placed.top}px`;
}

function showTermTip(term, anchor) {
  const tip = el('guideTermTip');
  const name = el('guideTermName');
  const desc = el('guideTermDesc');
  if (!tip || !terms[term]) return;
  if (name) name.textContent = term;
  if (desc) desc.textContent = terms[term];
  tip.hidden = false;
  placeTermTip(anchor);
}

function paintGuideText(body) {
  const root = el('guideText');
  if (!root) return;
  root.replaceChildren();
  for (const part of markGuideTerms(body, terms)) {
    if (!part.term) {
      root.append(document.createTextNode(part.text));
      continue;
    }
    const mark = document.createElement('span');
    mark.className = 'guide-term';
    mark.dataset.term = part.term;
    mark.textContent = part.text;
    mark.addEventListener('mouseenter', () => {
      hoverTerm = part.term;
      if (!pinnedTerm) showTermTip(hoverTerm, mark);
    });
    mark.addEventListener('mouseleave', () => {
      hoverTerm = '';
      if (!pinnedTerm) hideTermTip();
    });
    mark.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      pinnedTerm = part.term;
      showTermTip(pinnedTerm, mark);
    });
    root.append(mark);
  }
}

function unloadGuideMedia() {
  const demo = el('guideDemo');
  const video = el('guideDemoVideo');
  if (demo) {
    demo.hidden = true;
    demo.removeAttribute('src');
  }
  if (video) {
    video.pause();
    video.hidden = true;
    video.controls = false;
    video.removeAttribute('src');
    video.removeAttribute('poster');
    video.load();
  }
}

function showGuideVideoFirstFrame(video) {
  const freeze = () => {
    video.pause();
    if (video.currentTime > 0.05) return;
    try {
      video.currentTime = 0.01;
    } catch {
      video.pause();
    }
  };
  video.addEventListener('loadeddata', freeze, { once: true });
}

function paintGuideEntry() {
  const entry = currentEntry();
  const demo = el('guideDemo');
  const video = el('guideDemoVideo');
  unloadGuideMedia();
  if (!entry) {
    paintGuideText('没有找到对应条目。');
    hideTermTip();
    return;
  }
  selectedId = entry.id;
  if (entry.video && video) {
    video.hidden = false;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = false;
    video.controls = false;
    video.preload = 'metadata';
    if (entry.image) video.poster = entry.image;
    showGuideVideoFirstFrame(video);
    video.src = entry.video;
    video.addEventListener('click', () => {
      video.controls = true;
      video.muted = false;
      video.play().catch(() => {});
    }, { once: true });
  } else if (entry.image && demo) {
    demo.hidden = false;
    demo.src = entry.image;
    demo.alt = entry.title || '演示图片';
  }
  paintGuideText(entry.body || '');
  hideTermTip();
}

function paintGuideCatalog() {
  const root = el('guideCatalog');
  if (!root) return;
  const rows = searchGuideEntries(catalog, query);
  const keep = rows.some((row) => row.id === selectedId) ? selectedId : (rows[0]?.id || '');
  selectedId = keep;
  root.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'guide-empty';
    empty.textContent = '没有找到条目';
    root.append(empty);
    paintGuideEntry();
    return;
  }
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.categoryId)) grouped.set(row.categoryId, { title: row.categoryTitle, entries: [] });
    grouped.get(row.categoryId).entries.push(row);
  }
  for (const [categoryId, group] of grouped) {
    const block = document.createElement('section');
    block.className = 'guide-cat';
    block.dataset.guideCat = categoryId;
    const title = document.createElement('h3');
    title.className = 'guide-cat-title';
    title.textContent = group.title;
    block.append(title);
    for (const entry of group.entries) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'guide-entry' + (entry.id === selectedId ? ' is-on' : '');
      btn.dataset.guideEntry = entry.id;
      btn.textContent = entry.title;
      block.append(btn);
    }
    root.append(block);
  }
  paintGuideEntry();
}

async function loadGuideConfig() {
  const res = await fetch(`/api/guide?token=${encodeURIComponent(net.token || '')}`, { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '指引加载失败');
  catalog = Array.isArray(data.catalog) ? data.catalog : [];
  terms = data.terms && typeof data.terms === 'object' ? data.terms : {};
}

export async function openGuide() {
  openPage('guidePage');
  query = '';
  const search = el('guideSearch');
  if (search) search.value = '';
  try {
    await loadGuideConfig();
  } catch (err) {
    catalog = [];
    terms = {};
    paintGuideText((err && err.message) || '指引加载失败');
  }
  selectedId = catalog[0]?.entries[0]?.id || '';
  paintGuideCatalog();
}

function bindGuidePage() {
  if (bound) return;
  bound = true;
  el('hallGuideBtn')?.addEventListener('click', () => {
    openGuide().catch(() => {});
  });
  el('guideSearch')?.addEventListener('input', (event) => {
    query = event.target.value || '';
    paintGuideCatalog();
  });
  el('guideCatalog')?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-guide-entry]');
    if (!btn) return;
    selectedId = btn.dataset.guideEntry;
    paintGuideCatalog();
  });
  document.addEventListener('click', (event) => {
    if (!pinnedTerm) return;
    const target = event.target;
    if (target instanceof Element && (target.closest('.guide-term') || target.closest('#guideTermTip'))) return;
    hideTermTip();
  });
}

export function initGuidePage() {
  if (!el('guidePage')) return;
  bindGuidePage();
}
