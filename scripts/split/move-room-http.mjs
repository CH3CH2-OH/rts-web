import fs from 'node:fs';

let index = fs.readFileSync('server/index.js', 'utf8');
const nl = index.includes('\r\n') ? '\r\n' : '\n';
const caseStart = index.indexOf("    case 'name':");
const ping = index.indexOf("    case 'ping':");
if (caseStart < 0 || ping < caseStart) throw new Error('cases missing');
const ret = index.indexOf('return;', ping);
const after = index.indexOf('\n', ret) + 1;
index = index.slice(0, caseStart) + index.slice(after);

const httpStart = index.indexOf('  // 大厅选房用：公开的房间列表');
const httpEnd = index.indexOf("  if (url.pathname === '/api/health')");
if (httpStart < 0 || httpEnd < httpStart) throw new Error(`http block missing ${httpStart} ${httpEnd}`);
const httpBody = index.slice(httpStart, httpEnd);
index = index.slice(0, httpStart) + `  if (roomsHandle(req, res, url)) return;${nl}${nl}` + index.slice(httpEnd);
index = index.replace(
  "wss.on('connection', handleConnection);",
  "wss.on('connection', (ws, req) => api.handleConnection(ws, req));",
);
index = index.replace(
  "import { handleHttp as accountsHandle } from './features/accounts.js';",
  "import { handleHttp as accountsHandle } from './features/accounts.js';\nimport { handleHttp as roomsHandle, wsHandlers as roomHandlers } from './features/rooms.js';",
);
const faction = '  if (factionHandlers[msg.t]) return factionHandlers[msg.t](p, msg);';
if (!index.includes(faction)) throw new Error('faction dispatch missing');
index = index.replace(faction, `${faction}${nl}  if (roomHandlers[msg.t]) return roomHandlers[msg.t](p, msg);`);
fs.writeFileSync('server/index.js', index);

let rooms = fs.readFileSync('server/features/rooms.js', 'utf8');
const placeholder = `export const httpClaims = [];${nl}export function handleHttp(_req, _res, _url) {${nl}  return false;${nl}}`;
const handler = [
  'export const httpClaims = [',
  "  { method: 'GET', pathname: '/api/rooms' },",
  "  { method: 'GET', pathname: '/api/player-room-options' },",
  "  { method: 'POST', pathname: '/api/player-rooms' },",
  "  { method: 'POST', pathname: '/api/leave-round' },",
  "  { method: 'GET', pathname: '/api/reconnect' },",
  '];',
  '',
  'function handleRoomRoutes(req, res, url) {',
  httpBody.trimEnd(),
  '}',
  '',
  'export function handleHttp(req, res, url) {',
  '  const path = url.pathname;',
  "  const claimed = path === '/api/rooms'",
  "    || (path === '/api/player-room-options' && req.method === 'GET')",
  "    || (path === '/api/player-rooms' && req.method === 'POST')",
  "    || (path === '/api/leave-round' && req.method === 'POST')",
  "    || path === '/api/reconnect';",
  '  if (!claimed) return false;',
  '  handleRoomRoutes(req, res, url);',
  '  return true;',
  '}',
].join(nl);
if (!rooms.includes(placeholder)) throw new Error('claims placeholder missing');
rooms = rooms.replace(placeholder, handler);
fs.writeFileSync('server/features/rooms.js', rooms);
console.log('moved room http', httpBody.length);
