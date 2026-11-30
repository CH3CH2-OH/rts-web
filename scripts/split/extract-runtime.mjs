import fs from 'node:fs';

const src = fs.readFileSync('server/index.js', 'utf8');
const nl = src.includes('\r\n') ? '\r\n' : '\n';
const lines = src.split(/\r?\n/);

function grab(start, end) {
  return lines.slice(start - 1, end).join(nl);
}

const createRoomState = grab(1062, 1191);
const sendFns = grab(2114, 2124);
const jsonFns = grab(16895, 16928);

const chunks = [
  [16895, 16928],
  [16589, 16590],
  [2114, 2124],
  [1193, 1241],
  [1062, 1191],
].sort((a, b) => b[0] - a[0]);

for (const [start, end] of chunks) lines.splice(start - 1, end - start + 1);

const runtime = [
  "import { AsyncLocalStorage } from 'node:async_hooks';",
  '',
  'export const gate = {',
  '  fallbackState: null,',
  '  nextRoomSeq: 1,',
  '  nextRoomDraftSeq: 1,',
  '  nextRuleSetSeq: 1,',
  '};',
  '',
  'export const api = {};',
  '',
  'export function publishBinding(name, read, write) {',
  '  Object.defineProperty(api, name, { get: read, set: write, enumerable: true, configurable: true });',
  '}',
  '',
  'export const rooms = new Map();',
  'export const roomDrafts = [];',
  'export const ruleSets = [];',
  'export const sessions = new Map();',
  '',
  'export const roomContext = new AsyncLocalStorage();',
  '',
  'export const state = new Proxy(',
  '  {},',
  '  {',
  '    get(_target, key) {',
  '      const s = roomContext.getStore() || gate.fallbackState;',
  '      return s ? s[key] : undefined;',
  '    },',
  '    set(_target, key, value) {',
  '      const s = roomContext.getStore() || gate.fallbackState;',
  '      if (s) s[key] = value;',
  '      return true;',
  '    },',
  '  },',
  ');',
  '',
  `export ${createRoomState}`,
  '',
  'export function currentRoom() {',
  '  const s = roomContext.getStore() || gate.fallbackState;',
  '  for (const room of rooms.values()) if (room.state === s) return room;',
  '  return null;',
  '}',
  '',
  'export function currentRoomId() {',
  '  const room = currentRoom();',
  '  return room ? room.id : \'\';',
  '}',
  '',
  'export function inRoom(room, fn) {',
  '  if (!room) return fn();',
  '  return roomContext.run(room.state, fn);',
  '}',
  '',
  'export function forEachRoom(fn) {',
  '  for (const room of [...rooms.values()]) inRoom(room, () => fn(room));',
  '}',
  '',
  `export ${sendFns}`,
  '',
  `export ${jsonFns}`,
  '',
].join(nl);

fs.writeFileSync('server/index.js', lines.join(nl));
fs.writeFileSync('server/runtime.js', runtime);
console.log('index lines', lines.length);
