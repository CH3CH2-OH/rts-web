import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db/index.js';

const DAY_MS = 24 * 60 * 60 * 1000;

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

export function botBrainAlreadyLogged(filePath, uid, brain) {
  const key = brain === 'weights' ? 'weights' : 'scheme';
  return readBotLogLines(filePath).some((row) => (
    row && row.t === 'think' && Number(row.uid) === Number(uid) && row[key]
  ));
}

function writeLine(filePath, row) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.appendFileSync(filePath, `${JSON.stringify(row)}\n`);
}

export function ensureBotMatchLog({ dataDir, header }) {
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
  const filePath = botLogFilePath({ dataDir, roomId, round, startedAt });
  writeLine(filePath, row);
  return { ok: true, path: filePath };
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
