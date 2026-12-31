import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db/index.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/* 日志总开关：关闭后不再落盘任何机器人决策日志。初始值由启动方从持久化配置注入。 */
let logEnabled = true;

export function setBotLogEnabled(value) {
  logEnabled = value !== false;
}

export function isBotLogEnabled() {
  return logEnabled;
}

export function botLogDir(dataDir = DATA_DIR) {
  return path.join(dataDir || DATA_DIR, 'bot-logs');
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function localStamp(startedAt) {
  const date = new Date(Number(startedAt) || 0);
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function safeRoomId(roomId) {
  return String(roomId || 'room').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
}

export function botLogFileName({ roomId, round, startedAt }) {
  const n = Math.max(0, Math.floor(Number(round) || 0));
  return `${safeRoomId(roomId)}-r${n}-${localStamp(startedAt)}.jsonl`;
}

export function botLogFilePath({ dataDir, roomId, round, startedAt }) {
  return path.join(botLogDir(dataDir), botLogFileName({ roomId, round, startedAt }));
}

export function readBotLogLines(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  return fs.readFileSync(filePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/* 去重记忆：避免每轮决策都把整份 jsonl 重新读回并解析。
 * key=文件路径，value=该文件已记录“大脑配置”的 (uid,brain) 集合。 */
const brainLoggedCache = new Map();
const BRAIN_KEY = (brain) => (brain === 'weights' ? 'weights' : 'scheme');

function touchBrainLogged(filePath, uid, brain) {
  let entry = brainLoggedCache.get(filePath);
  if (!entry) {
    entry = new Map();
    brainLoggedCache.set(filePath, entry);
  }
  const key = `${Number(uid)}|${BRAIN_KEY(brain)}`;
  entry.set(key, true);
}

const BRAIN_SCAN_MAX_BYTES = 2 * 1024 * 1024;

export function botBrainAlreadyLogged(filePath, uid, brain) {
  const key = `${Number(uid)}|${BRAIN_KEY(brain)}`;
  const cached = brainLoggedCache.get(filePath);
  if (cached && cached.has(key)) return true;
  // 对局日志一大就不能在思考热路径上整文件回读，否则重启后会把本地服务卡住。
  try {
    if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).size > BRAIN_SCAN_MAX_BYTES) {
      touchBrainLogged(filePath, uid, brain);
      return true;
    }
  } catch {
    return false;
  }
  // 缓存未命中才回读整份文件；命中后把已存在的大脑配置一并记入缓存。
  const rows = readBotLogLines(filePath);
  for (const row of rows) {
    if (row && row.t === 'think' && row.uid != null) {
      touchBrainLogged(filePath, row.uid, row.brain);
    }
  }
  const next = brainLoggedCache.get(filePath);
  return Boolean(next && next.has(key));
}

export function resetBotBrainLoggedCache() {
  brainLoggedCache.clear();
}

function writeLine(filePath, row) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let text;
  try {
    text = JSON.stringify(row);
  } catch (err) {
    if (!row || row.t !== 'think') throw err;
    const compact = { ...row };
    delete compact.facts;
    delete compact.map;
    delete compact.mind;
    text = JSON.stringify(compact);
  }
  fs.appendFileSync(filePath, `${text}\n`);
}

export function ensureBotMatchLog({ dataDir, header }) {
  if (!logEnabled) return { ok: true, path: '' };
  const filePath = botLogFilePath({
    dataDir,
    roomId: header && header.roomId,
    round: header && header.round,
    startedAt: header && header.startedAt,
  });
  if (!fs.existsSync(filePath)) writeLine(filePath, header);
  return { ok: true, path: filePath };
}

export function appendBotLogLine({ dataDir, roomId, round, startedAt, row }) {
  if (!logEnabled) return { ok: true, path: '' };
  const filePath = botLogFilePath({ dataDir, roomId, round, startedAt });
  writeLine(filePath, row);
  if (row && row.t === 'think' && row.uid != null) touchBrainLogged(filePath, row.uid, row.brain);
  return { ok: true, path: filePath };
}

export function botLogUsage(dataDir = DATA_DIR) {
  const dir = botLogDir(dataDir);
  if (!fs.existsSync(dir)) return { bytes: 0, files: 0 };
  let bytes = 0;
  let files = 0;
  for (const name of fs.readdirSync(dir)) {
    const filePath = path.join(dir, name);
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) continue;
    bytes += stat.size;
    files += 1;
  }
  return { bytes, files };
}

/** 清空 bot-logs 目录下全部日志文件，返回删除数量。 */
export function clearBotLogs(dataDir = DATA_DIR) {
  const dir = botLogDir(dataDir);
  if (!fs.existsSync(dir)) return { ok: true, removed: 0 };
  let removed = 0;
  for (const name of fs.readdirSync(dir)) {
    const filePath = path.join(dir, name);
    const stat = fs.statSync(filePath);
    if (stat.isFile()) {
      fs.unlinkSync(filePath);
      removed += 1;
    }
  }
  return { ok: true, removed };
}

export function pruneBotLogs({ dataDir, now = Date.now(), maxAgeMs = 7 * DAY_MS } = {}) {
  const dir = botLogDir(dataDir);
  if (!fs.existsSync(dir)) return { ok: true, removed: 0 };
  let removed = 0;
  for (const name of fs.readdirSync(dir)) {
    const filePath = path.join(dir, name);
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) continue;
    if ((Number(now) || Date.now()) - stat.mtimeMs > Math.max(0, Number(maxAgeMs) || 0)) {
      fs.unlinkSync(filePath);
      removed += 1;
    }
  }
  return { ok: true, removed };
}

export function safeBotLog(fn) {
  try {
    return fn();
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    console.log('[机器人日志]', message);
    return { ok: false, error: message };
  }
}

export function compactBotQuery(query) {
  const neighbors = Array.isArray(query && query.neighbors) ? query.neighbors.map((row) => ({
    id: row.id,
    x: row.x,
    y: row.y,
    level: row.level,
    ownerId: row.ownerId || '',
    attackable: row.attackable === true,
    hops: row.hops,
    neutral: row.neutral === true,
  })) : [];
  return {
    neighbors,
    expandTarget: query && query.expandTarget || null,
    victoryTarget: query && query.victoryTarget || null,
    followTarget: query && query.followTarget || null,
    surviveReady: !!(query && query.surviveReady),
    recruitReady: !!(query && query.recruitReady),
    stockpileReady: !!(query && query.stockpileReady),
    garrisons: Array.isArray(query && query.garrisons) ? query.garrisons : [],
  };
}

export function ownCityLogRows(facts) {
  const cities = facts && facts.resources && facts.resources.self && Array.isArray(facts.resources.self.cities)
    ? facts.resources.self.cities
    : [];
  return cities.map((city) => {
    const stock = city && city.resources ? city.resources : {};
    return {
      id: city.id,
      isMain: city.isMain === true,
      money: Math.max(0, Math.floor(Number(stock.money) || 0)),
      food: Math.max(0, Math.floor(Number(stock.food) || 0)),
      infantry: Math.max(0, Math.floor(Number(stock.infantry) || 0)),
      archer: Math.max(0, Math.floor(Number(stock.archer) || 0)),
      cavalry: Math.max(0, Math.floor(Number(stock.cavalry) || 0)),
      troops: Math.max(0, Math.floor(Number(stock.troops) || 0)),
    };
  });
}
