import { net } from '../net.js';
import { paintResourceValues } from '../resourceKinds.js';
import { followActions, followCamera, worldAt } from '../replayPlayback.js';
import { listSaved, rememberSave, watchButtonVisible } from '../replayLibrary.js';
import { aimReplayCamera, hasReplayGrid, paintReplayFrame } from '../replayStage.js';
import { openPage } from './generals.js';
import { matchCameraOnCity, paintMatchFrame } from './view.js';
import { getGameMap, marchView, me, roundRoster, setGameMap } from './state.js';

const COLORS = ['#e23d3d', '#3d7de2', '#3dbe6e', '#e2b43d', '#9b4de2', '#e27a3d'];
const DB_NAME = 'rts-replays';

let library = [];
let playing = null;
let drag = null;

function el(id) {
  return document.getElementById(id);
}

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('replays')) db.createObjectStore('replays', { keyPath: 'matchId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readAll() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction('replays').objectStore('replays').getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

async function putFile(record) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction('replays', 'readwrite').objectStore('replays').put(record);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function deleteFile(matchId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction('replays', 'readwrite').objectStore('replays').delete(matchId);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function replayRecordingOn() {
  const toggle = el('replayRecordToggle');
  return !!(toggle && toggle.checked);
}

function paintList() {
  const list = el('replayLocalList');
  const block = el('replayLibrary');
  if (!list || !block) return;
  const on = replayRecordingOn();
  block.hidden = !on;
  list.replaceChildren();
  if (!on) return;
  const rows = listSaved(library);
  if (!rows.length) {
    const empty = document.createElement('li');
    empty.className = 'replay-list-empty';
    empty.textContent = '还没有保存的回放';
    list.append(empty);
    return;
  }
  for (const row of rows) {
    const item = document.createElement('li');
    item.className = 'replay-list-item';
    const name = document.createElement('strong');
    name.className = 'replay-list-name';
    name.textContent = row.roomName || '对局';
    const meta = document.createElement('span');
    meta.className = 'replay-list-meta';
    const when = row.startedAt ? new Date(row.startedAt).toLocaleString() : '';
    const players = ((row.file && row.file.players) || []).map((player) => player && player.name).filter(Boolean);
    meta.textContent = [when, players.join('、')].filter(Boolean).join(' · ');
    const actions = document.createElement('div');
    actions.className = 'replay-list-actions';
    const watch = document.createElement('button');
    watch.type = 'button';
    watch.textContent = '观看';
    watch.addEventListener('click', () => startReplay(row.file, 'settings'));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '删除';
    remove.addEventListener('click', async () => {
      await deleteFile(row.matchId);
      library = library.filter((entry) => entry.matchId !== row.matchId);
      paintList();
    });
    const share = document.createElement('button');
    share.type = 'button';
    share.textContent = '分享';
    share.addEventListener('click', () => shareFile(row, item));
    actions.append(watch, remove, share);
    item.append(name, actions, meta);
    list.append(item);
  }
}

async function shareFile(row, item) {
  const res = await fetch('/api/replay/share', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: net.token, file: row.file }),
  });
  const data = await res.json().catch(() => ({}));
  const note = document.createElement('span');
  note.textContent = data && data.ok ? `回放码 ${data.code}` : (data.error || '文件太大，分享失败');
  item.append(note);
}

async function saveLocal(file) {
  const record = {
    matchId: file.matchId,
    roomName: file.roomName || '',
    startedAt: file.startedAt || 0,
    file,
  };
  try {
    await putFile(record);
    const kept = rememberSave(library.filter((row) => row.matchId !== record.matchId), record, { quota: true });
    if (!kept.ok) return kept;
    library = library.filter((row) => row.matchId !== record.matchId);
    library.push(record);
    paintList();
    return { ok: true };
  } catch (err) {
    const failed = rememberSave(library, record, { quota: false });
    const setting = el('replaySettingError');
    if (setting) setting.textContent = failed.error;
    void err;
    return failed;
  }
}

export async function claimReplay(matchId) {
  if (!net.token || !matchId) return;
  const res = await fetch(`/api/replay/claim/${encodeURIComponent(matchId)}?token=${encodeURIComponent(net.token)}`);
  if (!res.ok) return;
  const file = await res.json();
  if (!file || file.v !== 1) return;
  const saved = await saveLocal(file);
  const button = el('roundResultReplay');
  if (button) {
    const tutorial = document.getElementById('roundResult')?.dataset.tutorial === '1';
    button.hidden = tutorial || !watchButtonVisible(!!(saved && saved.ok));
    if (saved && saved.ok) button.file = file;
  }
}

function clockText(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function playersOf(file) {
  return (file.players || []).map((player, index) => ({
    uid: player.uid,
    name: player.name || '',
    color: COLORS[index % COLORS.length],
  }));
}

function cityColor(map, city) {
  const found = (map && map.cities || []).find((item) => item && city && item.id === city.id);
  return (found && found.color) || '';
}

function present(file, ms) {
  const canvas = el('replayCanvas');
  if (!canvas || !playing) return;
  const world = worldAt(file, ms, playing.cache);
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  const map = playing.map;
  if (!playing.aimed && cssW > 2 && cssH > 2) {
    const box = followCamera(world, playing.uid);
    const aim = box.points.find((point) => Number.isInteger(point.x) && Number.isInteger(point.y));
    const placed = aim && hasReplayGrid(map) ? matchCameraOnCity(cssW, cssH, map, aim) : null;
    playing.camera = placed || aimReplayCamera(cssW, cssH, map, aim || null);
    playing.aimed = true;
  }
  const players = (file.players || []).map((player, index) => {
    const cities = (world.cities || []).filter((city) => Number(city.ownerUid) === Number(player.uid));
    return {
      id: player.uid,
      uid: player.uid,
      name: player.name || '',
      color: cityColor(map, cities[0]) || COLORS[index % COLORS.length],
      cities: cities.map((city, cityIndex) => ({
        id: city.id,
        name: city.name || '',
        x: city.x,
        y: city.y,
        isMain: cityIndex === 0,
        color: cityColor(map, city),
      })),
    };
  });
  const saved = {
    map: getGameMap(),
    players: roundRoster.players,
    marches: marchView.marches,
    battles: marchView.battles,
    id: me.id,
  };
  setGameMap(map || { cities: [] });
  roundRoster.players = players;
  marchView.marches = (world.marches || []).map((march) => ({
    ...march,
    playerId: march.playerId != null ? march.playerId : march.uid,
  }));
  marchView.battles = (world.battles || []).map((battle) => ({
    ...battle,
    target: battle.target && Number.isFinite(Number(battle.target.x)) ? battle.target : { x: battle.x, y: battle.y },
  }));
  me.id = playing.uid;
  try {
    if (hasReplayGrid(map)) {
      paintMatchFrame(canvas, performance.now(), playing.camera, (file.startedAt || 0) + world.t);
    } else {
      const dpr = window.devicePixelRatio || 1;
      const pixelW = Math.max(1, Math.round(cssW * dpr));
      const pixelH = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
      }
      const ctx = canvas.getContext('2d');
      if (ctx) {
        paintReplayFrame(ctx, cssW, cssH, dpr, {
          map,
          world,
          players: playersOf(file),
          camera: playing.camera,
          now: (file.startedAt || 0) + world.t,
        });
      }
    }
  } finally {
    setGameMap(saved.map);
    roundRoster.players = saved.players;
    marchView.marches = saved.marches;
    marchView.battles = saved.battles;
    me.id = saved.id;
  }
  const row = (world.resources || []).find((item) => Number(item.uid) === Number(playing.uid)) || {};
  const res = el('replayRes');
  if (res) {
    paintResourceValues(res, [
      { kind: 'money', text: String(row.money || 0) },
      { kind: '', text: '  ' },
      { kind: 'food', text: String(row.food || 0) },
      { kind: '', text: '  ' },
      { kind: 'troops', text: String(row.troops || 0) },
      { kind: '', text: '  ' },
      { kind: 'honor', text: String(row.honor || 0) },
    ]);
  }
  const day = el('replayDay');
  if (day) day.textContent = `第 ${world.day || 1} 天`;
  const clock = el('replayClock');
  if (clock) clock.textContent = `${clockText(ms)} / ${clockText(playing.duration)}`;
  const scrub = el('replayScrub');
  if (scrub && document.activeElement !== scrub) scrub.value = String(Math.round(ms));
}

function paintMarks() {
  const box = el('replayMarks');
  if (!box || !playing) return;
  box.replaceChildren();
  for (const action of followActions(playing.file, playing.uid)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action.text;
    button.addEventListener('click', () => {
      playing.ms = action.t;
      present(playing.file, playing.ms);
    });
    box.append(button);
  }
}

function stopLoop() {
  if (playing && playing.frame) cancelAnimationFrame(playing.frame);
}

function tick(now) {
  if (!playing) return;
  const last = playing.lastNow || now;
  if (!playing.paused) playing.ms = Math.min(playing.duration, playing.ms + (now - last) * playing.speed);
  playing.lastNow = now;
  present(playing.file, playing.ms);
  playing.frame = requestAnimationFrame(tick);
}

function copyLoadedMap(cities) {
  const live = getGameMap();
  if (!hasReplayGrid(live)) return null;
  const byId = new Map((live.cities || []).filter((city) => city && city.id).map((city) => [String(city.id), city]));
  const wanted = cities || [];
  if (!wanted.length || !wanted.every((city) => {
    const found = byId.get(String(city && city.id));
    return found && Number(found.x) === Number(city.x) && Number(found.y) === Number(city.y);
  })) return null;
  return {
    id: live.id || '',
    name: live.name || '',
    width: live.width,
    height: live.height,
    grid: live.grid.slice(),
    terrain: Array.isArray(live.terrain) ? live.terrain.slice() : [],
    wildTerrain: live.wildTerrain || '',
    background: live.background || '',
    backgroundMode: live.backgroundMode || '',
    updatedAt: live.updatedAt || 0,
    decor: Array.isArray(live.decor) ? live.decor.slice() : [],
    levelMarkers: live.levelMarkers || null,
    cities: (live.cities || []).map((city) => ({
      id: city.id,
      name: city.name || '',
      x: city.x,
      y: city.y,
      level: city.level || 1,
      color: city.color || '',
    })),
  };
}

async function resolveMap(file) {
  const stored = (file && file.map) || { cities: [] };
  const cities = stored.cities || [];
  if (hasReplayGrid(stored) && Array.isArray(stored.decor)) return stored;
  if (hasReplayGrid(stored)) {
    const richer = copyLoadedMap(cities);
    if (richer) return richer;
    return stored;
  }
  const loaded = copyLoadedMap(cities);
  if (loaded) return loaded;
  if (!net.token || !cities.length) return stored;
  try {
    const res = await fetch('/api/replay/map', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: net.token,
        cities: cities.map((city) => ({ id: city.id, x: city.x, y: city.y })),
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data && data.ok && hasReplayGrid(data.map)) return data.map;
  } catch {
    /* 找不到地图时仍用城池坐标 */
  }
  return stored;
}

function showStage(file) {
  const stage = el('replayStage');
  if (stage) stage.hidden = false;
  const note = el('replayStageNote');
  if (note) {
    const ready = hasReplayGrid(playing && playing.map);
    note.hidden = ready;
    note.textContent = ready ? '' : '没有找到这张地图的格子，只标出了城池位置';
  }
  const pause = el('replayPause');
  if (pause) pause.textContent = '暂停';
  for (const id of ['replaySpeed1', 'replaySpeed2', 'replaySpeed4']) {
    const button = el(id);
    if (button) button.classList.toggle('is-on', id === 'replaySpeed1');
  }
  const follow = el('replayFollow');
  if (follow) {
    follow.replaceChildren();
    for (const player of file.players || []) {
      const option = document.createElement('option');
      option.value = String(player.uid);
      option.textContent = player.name || String(player.uid);
      follow.append(option);
    }
    follow.value = String(playing.uid);
  }
  const scrub = el('replayScrub');
  if (scrub) {
    scrub.max = String(playing.duration);
    scrub.value = '0';
  }
  const result = el('roundResult');
  if (result) result.classList.add('hidden');
  paintMarks();
}

export function startReplay(file, returnTo) {
  if (!file || !Array.isArray(file.frames)) {
    const error = el('replayCodeError');
    if (error) error.textContent = '这份回放打不开';
    return;
  }
  stopLoop();
  const duration = file.frames.reduce((max, frame) => Math.max(max, Number(frame.t) || 0), 0);
  const first = (file.players && file.players[0] && file.players[0].uid) || 0;
  const token = {};
  playing = {
    file,
    returnTo,
    uid: first,
    ms: 0,
    speed: 1,
    paused: false,
    duration,
    cache: { marks: [] },
    lastNow: 0,
    frame: 0,
    map: file.map || { cities: [] },
    camera: { panX: 0, panY: 0, scale: 1 },
    aimed: false,
    token,
  };
  showStage(file);
  playing.frame = requestAnimationFrame(tick);
  resolveMap(file).then((map) => {
    if (!playing || playing.token !== token) return;
    playing.map = map;
    playing.aimed = false;
    const row = library.find((item) => item.matchId === file.matchId);
    if (row && hasReplayGrid(map)) {
      row.file = { ...row.file, map };
      file.map = map;
      putFile(row).catch(() => {});
    }
    const note = el('replayStageNote');
    if (note) note.hidden = hasReplayGrid(map);
    present(file, playing.ms);
  });
}

function exitReplay() {
  stopLoop();
  const returnTo = playing && playing.returnTo;
  playing = null;
  drag = null;
  const stage = el('replayStage');
  if (stage) stage.hidden = true;
  if (returnTo === 'result') {
    const result = el('roundResult');
    if (result) result.classList.remove('hidden');
  } else {
    openPage('settingsPage');
  }
}

async function loadSetting() {
  if (!net.token) return;
  const res = await fetch(`/api/replay/setting?token=${encodeURIComponent(net.token)}`);
  const data = await res.json().catch(() => ({}));
  const toggle = el('replayRecordToggle');
  if (toggle && data && data.ok) toggle.checked = !!data.enabled;
  paintList();
}

export function initReplay() {
  const toggle = el('replayRecordToggle');
  if (toggle) {
    toggle.addEventListener('change', async () => {
      const previous = !toggle.checked;
      const error = el('replaySettingError');
      if (error) error.textContent = '';
      try {
        const res = await fetch('/api/replay/setting', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: net.token, enabled: toggle.checked }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error('没保存成功');
        toggle.checked = !!data.enabled;
        paintList();
      } catch {
        toggle.checked = previous;
        if (error) error.textContent = '没保存成功';
      }
    });
  }
  const settings = document.getElementById('hallSettingsBtn');
  if (settings) settings.addEventListener('click', () => { loadSetting(); paintList(); });
  readAll().then((rows) => {
    library = rows;
    paintList();
  }).catch(() => {});
  loadSetting();
  const form = el('replayCodeForm');
  if (form) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const code = (el('replayCodeInput').value || '').trim();
      const error = el('replayCodeError');
      if (error) error.textContent = '';
      const res = await fetch(`/api/replay/shared/${encodeURIComponent(code)}?token=${encodeURIComponent(net.token)}`);
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.ok === false) {
        if (error) error.textContent = '回放不存在或已超过 1 天';
        return;
      }
      startReplay(data, 'settings');
      const bar = el('replayBar');
      if (bar) bar.querySelectorAll('[data-replay-save]').forEach((node) => node.remove());
      const save = document.createElement('button');
      save.type = 'button';
      save.dataset.replaySave = '1';
      save.textContent = '存到本机';
      save.addEventListener('click', () => saveLocal(data));
      if (bar) bar.append(save);
    });
  }
  const watch = el('roundResultReplay');
  if (watch) watch.addEventListener('click', () => { if (watch.file) startReplay(watch.file, 'result'); });
  const exit = el('replayExit');
  if (exit) exit.addEventListener('click', exitReplay);
  const pause = el('replayPause');
  if (pause) {
    pause.addEventListener('click', () => {
      if (!playing) return;
      playing.paused = !playing.paused;
      pause.textContent = playing.paused ? '播放' : '暂停';
    });
  }
  for (const [id, speed] of [['replaySpeed1', 1], ['replaySpeed2', 2], ['replaySpeed4', 4]]) {
    const button = el(id);
    if (button) {
      button.addEventListener('click', () => {
        if (!playing) return;
        playing.speed = speed;
        playing.paused = false;
        const pause = el('replayPause');
        if (pause) pause.textContent = '暂停';
        for (const other of ['replaySpeed1', 'replaySpeed2', 'replaySpeed4']) {
          const node = el(other);
          if (node) node.classList.toggle('is-on', other === id);
        }
      });
    }
  }
  const canvas = el('replayCanvas');
  if (canvas) {
    canvas.addEventListener('pointerdown', (event) => {
      if (!playing) return;
      drag = { x: event.clientX, y: event.clientY, panX: playing.camera.panX, panY: playing.camera.panY };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!drag || !playing) return;
      playing.camera.panX = drag.panX + (event.clientX - drag.x);
      playing.camera.panY = drag.panY + (event.clientY - drag.y);
      present(playing.file, playing.ms);
    });
    canvas.addEventListener('pointerup', () => { drag = null; });
    canvas.addEventListener('pointercancel', () => { drag = null; });
    canvas.addEventListener('wheel', (event) => {
      if (!playing) return;
      event.preventDefault();
      const next = Math.min(4, Math.max(0.4, playing.camera.scale * (event.deltaY < 0 ? 1.1 : 0.9)));
      const rect = canvas.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const ratio = next / playing.camera.scale;
      playing.camera.panX = px - (px - playing.camera.panX) * ratio;
      playing.camera.panY = py - (py - playing.camera.panY) * ratio;
      playing.camera.scale = next;
      present(playing.file, playing.ms);
    }, { passive: false });
  }
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && playing) exitReplay();
  });
  const scrub = el('replayScrub');
  if (scrub) {
    scrub.addEventListener('input', () => {
      if (!playing) return;
      playing.ms = Number(scrub.value) || 0;
      present(playing.file, playing.ms);
    });
  }
  const follow = el('replayFollow');
  if (follow) {
    follow.addEventListener('change', () => {
      if (!playing) return;
      playing.uid = Number(follow.value);
      playing.cache = { marks: [] };
      playing.aimed = false;
      paintMarks();
      present(playing.file, playing.ms);
    });
  }
}
