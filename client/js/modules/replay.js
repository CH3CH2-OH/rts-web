import { net } from '../net.js';
import { followActions, followCamera, worldAt } from '../replayPlayback.js';
import { listSaved, rememberSave, watchButtonVisible } from '../replayLibrary.js';
import { openPage } from './generals.js';
import { renderLobby } from './lobby.js';
import { focusCameraOnCity, markReplayFrame } from './view.js';
import {
  attackState,
  getGameMap,
  marchView,
  myResources,
  replayWatch,
  refs,
  roundRoster,
  setGameMap,
} from './state.js';

const COLORS = ['#e23d3d', '#3d7de2', '#3dbe6e', '#e2b43d', '#9b4de2', '#e27a3d'];
const DB_NAME = 'rts-replays';

let library = [];
let playing = null;
let savedView = null;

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
    button.hidden = !watchButtonVisible(!!(saved && saved.ok));
    if (saved && saved.ok) button.file = file;
  }
}

function showResources(world, uid) {
  const row = (world.resources || []).find((item) => Number(item.uid) === Number(uid)) || {};
  const money = el('resMoney');
  const food = el('resFood');
  const troops = el('resTroops');
  const honor = el('resHonor');
  if (money) money.textContent = String(row.money || 0);
  if (food) food.textContent = String(row.food || 0);
  if (troops) troops.textContent = String(row.troops || 0);
  if (honor) honor.textContent = String(row.honor || 0);
  myResources.money = row.money || 0;
  myResources.food = row.food || 0;
  myResources.troops = row.troops || 0;
  myResources.honor = row.honor || 0;
}

function present(file, ms) {
  const world = worldAt(file, ms, playing.cache);
  const uid = playing.uid;
  roundRoster.players = (file.players || []).map((player, index) => ({
    id: player.uid,
    uid: player.uid,
    name: player.name || '',
    color: COLORS[index % COLORS.length],
    cities: (world.cities || []).filter((city) => Number(city.ownerUid) === Number(player.uid)).map((city, cityIndex) => ({
      id: city.id,
      name: city.name || '',
      x: city.x,
      y: city.y,
      isMain: cityIndex === 0,
    })),
  }));
  marchView.marches = world.marches || [];
  marchView.battles = world.battles || [];
  replayWatch.serverNow = (file.startedAt || 0) + world.t;
  showResources(world, uid);
  if (!playing.aimed) {
    const box = followCamera(world, uid);
    const aim = box.points.find((point) => Number.isInteger(point.x) && Number.isInteger(point.y));
    if (aim) focusCameraOnCity(aim);
    playing.aimed = true;
  }
  markReplayFrame();
  const scrub = el('replayScrub');
  if (scrub && document.activeElement !== scrub) scrub.value = String(ms);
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

export function startReplay(file, returnTo) {
  if (!file || !Array.isArray(file.frames)) {
    const error = el('replayCodeError');
    if (error) error.textContent = '这份回放打不开';
    return;
  }
  stopLoop();
  if (!savedView) {
    savedView = {
      map: getGameMap(),
      players: roundRoster.players.slice(),
      marches: marchView.marches.slice(),
      battles: marchView.battles.slice(),
    };
  }
  const duration = file.frames.reduce((max, frame) => Math.max(max, Number(frame.t) || 0), 0);
  const first = (file.players && file.players[0] && file.players[0].uid) || 0;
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
  };
  replayWatch.on = true;
  replayWatch.returnTo = returnTo;
  attackState.active = false;
  setGameMap(file.map || { cities: [] });
  const live = el('liveOps');
  const bar = el('replayBar');
  if (live) live.hidden = true;
  if (bar) bar.hidden = false;
  if (refs.gameOps) refs.gameOps.classList.remove('hidden');
  const result = el('roundResult');
  if (result) result.classList.add('hidden');
  const follow = el('replayFollow');
  if (follow) {
    follow.replaceChildren();
    for (const player of file.players || []) {
      const option = document.createElement('option');
      option.value = String(player.uid);
      option.textContent = player.name || String(player.uid);
      follow.append(option);
    }
    follow.value = String(first);
  }
  const scrub = el('replayScrub');
  if (scrub) {
    scrub.max = String(duration);
    scrub.value = '0';
  }
  paintMarks();
  renderLobby();
  playing.frame = requestAnimationFrame(tick);
}

function exitReplay() {
  stopLoop();
  const returnTo = playing && playing.returnTo;
  playing = null;
  replayWatch.on = false;
  replayWatch.serverNow = 0;
  const live = el('liveOps');
  const bar = el('replayBar');
  if (live) live.hidden = false;
  if (bar) bar.hidden = true;
  if (savedView) {
    setGameMap(savedView.map);
    roundRoster.players = savedView.players;
    marchView.marches = savedView.marches;
    marchView.battles = savedView.battles;
    savedView = null;
  }
  renderLobby();
  if (returnTo === 'result') {
    const result = el('roundResult');
    if (result) result.classList.remove('hidden');
  } else {
    openPage('settingsPage');
  }
  markReplayFrame();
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
      const save = document.createElement('button');
      save.type = 'button';
      save.textContent = '存到本机';
      save.addEventListener('click', () => saveLocal(data));
      el('replayBar').append(save);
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
    if (button) button.addEventListener('click', () => { if (playing) { playing.speed = speed; playing.paused = false; } });
  }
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
