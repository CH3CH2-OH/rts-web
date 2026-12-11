import { metaValue, setMetaValue } from '../db/index.js';
import { api, readJsonBody, sendJson } from '../runtime.js';

export const DEFAULT_CLIENT_VERSION = '1.001t.1211';
const META_KEY = 'client.version';

export function normalizeClientVersion(raw) {
  const version = String(raw ?? '').trim();
  if (!version) return { error: '请填写版本号' };
  if (version.length > 32) return { error: '版本号最多 32 个字符' };
  if (!/^[\w.+-]+$/.test(version)) return { error: '版本号只能包含字母、数字、点、下划线、加号和短横线' };
  return { version };
}

export function clientVersion() {
  const parsed = normalizeClientVersion(metaValue(META_KEY));
  return parsed.version || DEFAULT_CLIENT_VERSION;
}

export function saveClientVersion(raw) {
  const parsed = normalizeClientVersion(raw);
  if (parsed.error) return parsed;
  setMetaValue(META_KEY, parsed.version);
  return { version: parsed.version };
}

/* BEGIN API */
Object.assign(api, {
  clientVersion,
  saveClientVersion,
  saveVersionBody,
});
/* END API */

export const wsHandlers = {};
export const httpClaims = [
  { method: 'GET', pathname: '/api/version' },
];

export function handleHttp(req, res, url) {
  if (url.pathname !== '/api/version' || req.method !== 'GET') return false;
  sendJson(res, 200, { version: clientVersion() });
  return true;
}

export async function saveVersionBody(req) {
  const body = await readJsonBody(req, 4 * 1024);
  return saveClientVersion(body && body.version);
}
