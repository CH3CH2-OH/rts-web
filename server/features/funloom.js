/**
 * Funloom 外部登录。
 * 浏览器只负责打开授权页；授权码在这里用 Server SDK 兑换，再发本机对局凭证。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFunloomSettings, loadOAuthProvider, saveFunloomSettings } from '../db/index.js';
import { createFunloomServerClient } from '@funloom/sdk/server';
import { FunloomApiError } from '@funloom/sdk/errors';
import { api, sendJson, readJsonBody } from '../runtime.js';

const EXTERNAL_ID_RE = /^rts-\d{6}$/;
const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../funloom.env');

function loadEnvFile() {
  let text = '';
  try {
    text = fs.readFileSync(envFile, 'utf8');
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (key && process.env[key] == null) process.env[key] = value;
  }
}

loadEnvFile();

function seedFunloomSettings() {
  const stored = loadFunloomSettings();
  if (stored.appId || stored.appSecret || stored.apiBaseUrl || stored.frontendBaseUrl) return;
  const appId = String(process.env.FUNLOOM_APP_ID || '').trim();
  const appSecret = String(process.env.FUNLOOM_APP_SECRET || '').trim();
  const apiBaseUrl = String(process.env.FUNLOOM_API_BASE_URL || '').trim();
  const frontendBaseUrl = String(process.env.FUNLOOM_FRONTEND_BASE_URL || '').trim();
  if (!appId && !appSecret && !apiBaseUrl && !frontendBaseUrl) return;
  saveFunloomSettings({ appId, appSecret, apiBaseUrl, frontendBaseUrl });
  console.log('[Funloom] 已把本机环境变量中的登录配置写入数据库');
}

seedFunloomSettings();

let serverClient = null;
let serverClientKey = '';

function funloomEnv() {
  const stored = loadFunloomSettings();
  return {
    appId: stored.appId,
    appSecret: stored.appSecret,
    apiBaseUrl: stored.apiBaseUrl,
    frontendBaseUrl: stored.frontendBaseUrl,
    redirectUri: String(process.env.FUNLOOM_REDIRECT_URI || '').trim(),
    enabled: !!stored.enabled,
  };
}

function configuredEnv() {
  const env = funloomEnv();
  if (!env.appId || !env.appSecret || !env.apiBaseUrl || !env.frontendBaseUrl) return null;
  return env;
}

function redirectFromRequest(req) {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwarded === 'https' || forwarded === 'http'
    ? forwarded
    : (req.socket && req.socket.encrypted ? 'https' : 'http');
  const host = String(req.headers.host || 'localhost');
  return `${proto}://${host}/login`;
}

function client() {
  const env = configuredEnv();
  if (!env) {
    serverClient = null;
    serverClientKey = '';
    return null;
  }
  const key = `${env.apiBaseUrl}\n${env.appId}\n${env.appSecret}`;
  if (!serverClient || serverClientKey !== key) {
    serverClient = createFunloomServerClient({
      apiBaseUrl: env.apiBaseUrl,
      appId: env.appId,
      appSecret: env.appSecret,
    });
    serverClientKey = key;
  }
  return serverClient;
}

function funloomErrorText(err) {
  const code = err && err.code;
  if (code === 'INVALID_AUTH_CODE' || code === 'AUTH_CODE_EXPIRED' || code === 'AUTH_CODE_CONSUMED') {
    return 'Funloom 授权已失效，请重新点击登录';
  }
  if (code === 'REDIRECT_URI_NOT_ALLOWED') return 'Funloom 回调地址未在平台放行';
  if (code === 'UNAUTHORIZED' || code === 'TOKEN_EXPIRED') return 'Funloom 应用凭证无效';
  return 'Funloom 登录失败，请重试';
}

function funloomReady(req) {
  const env = configuredEnv();
  if (!env) return { ok: false, error: 'Funloom 登录尚未配置' };
  if (!env.enabled) return { ok: false, error: 'Funloom 登录未启用' };
  return { ok: true, env };
}

function sendConfig(req, res) {
  const ready = funloomReady(req);
  if (!ready.ok) {
    return sendJson(res, 200, { ok: true, configured: false, error: ready.error });
  }
  const env = ready.env;
  return sendJson(res, 200, {
    ok: true,
    configured: true,
    appId: env.appId,
    apiBaseUrl: env.apiBaseUrl,
    frontendBaseUrl: env.frontendBaseUrl,
    redirectUri: env.redirectUri || redirectFromRequest(req),
  });
}

function sendProviderSwitches(res) {
  const funloom = loadFunloomSettings();
  const google = loadOAuthProvider('google');
  const wechat = loadOAuthProvider('wechat');
  const douyin = loadOAuthProvider('douyin');
  return sendJson(res, 200, {
    ok: true,
    funloom: !!funloom.enabled,
    google: !!google.enabled,
    wechat: !!wechat.enabled,
    douyin: !!douyin.enabled,
  });
}

function publicImageUrl(raw, base) {
  let url;
  try {
    url = new URL(String(raw || ''), base);
  } catch {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  if (url.username || url.password) return '';
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return '';
  if (isPrivateAddress(host)) return '';
  return url.href;
}

function isPrivateAddress(host) {
  const zone = host.split('%')[0];
  if (zone.includes(':')) {
    return zone === '::1' || zone.startsWith('fc') || zone.startsWith('fd') || zone.startsWith('fe80');
  }
  const parts = zone.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!parts) return false;
  const nums = parts.slice(1).map(Number);
  if (nums.some((num) => num > 255)) return true;
  const [a, b] = nums;
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127);
}

function resolveAvatarUrl(raw, apiBaseUrl) {
  const value = String(raw || '').trim();
  if (!value) return '';
  const root = String(apiBaseUrl || '').trim();
  const apiRoot = root ? (root.endsWith('/') ? root : `${root}/`) : undefined;
  return publicImageUrl(value, apiRoot);
}

async function applyReturnedProfile(funloom, user, binding) {
  const token = String(binding && binding.profileAccessToken || '').trim();
  if (!token || typeof funloom.auth.getUserProfile !== 'function' || typeof api.applyFunloomProfile !== 'function') return;
  try {
    const profile = await funloom.auth.getUserProfile(token);
    const avatar = resolveAvatarUrl(profile && profile.avatarUrl, configuredEnv() && configuredEnv().apiBaseUrl);
    if (profile && profile.avatarUrl && !avatar) {
      console.warn('[Funloom] 平台头像地址无法用于展示');
    }
    api.applyFunloomProfile(user.uid, {
      nickname: profile && profile.nickname,
      avatar,
    });
  } catch (err) {
    console.warn(`[Funloom] 读取平台昵称和头像失败：${err && err.message ? err.message : err}`);
  }
}

async function prepare(req, res) {
  if (typeof api.allowLogin === 'function' && !api.allowLogin()) {
    return sendJson(res, 429, { ok: false, error: '操作过于频繁，请稍后再试' });
  }
  if (!client()) return sendJson(res, 503, { ok: false, error: 'Funloom 登录尚未配置' });
  if (!configuredEnv().enabled) return sendJson(res, 403, { ok: false, error: 'Funloom 登录未启用' });
  try {
    const body = await readJsonBody(req, 8 * 1024);
    const requested = String(body.externalUserId || '').trim();
    const user = api.reserveFunloomAccount(EXTERNAL_ID_RE.test(requested) ? requested : '');
    return sendJson(res, 200, { ok: true, externalUserId: user.externalUserId });
  } catch (err) {
    if (err && (err.message === 'too-large' || err.message === 'bad-json')) {
      const status = err.message === 'too-large' ? 413 : 400;
      return sendJson(res, status, { ok: false, error: err.message === 'bad-json' ? '请求体不是合法 JSON' : '请求过大' });
    }
    console.warn(`[Funloom] 预留账号失败：${err && err.message ? err.message : err}`);
    return sendJson(res, 500, { ok: false, error: 'Funloom 登录失败，请重试' });
  }
}

async function exchange(req, res) {
  if (typeof api.allowLogin === 'function' && !api.allowLogin()) {
    return sendJson(res, 429, { ok: false, error: '操作过于频繁，请稍后再试' });
  }
  const funloom = client();
  if (!funloom) return sendJson(res, 503, { ok: false, error: 'Funloom 登录尚未配置' });
  if (!configuredEnv().enabled) return sendJson(res, 403, { ok: false, error: 'Funloom 登录未启用' });

  try {
    const body = await readJsonBody(req, 16 * 1024);
    const code = String(body.code || '').trim();
    const externalUserId = String(body.externalUserId || '').trim();
    if (!code || code.length > 512) {
      return sendJson(res, 400, { ok: false, error: '没有收到 Funloom 授权码' });
    }
    if (!EXTERNAL_ID_RE.test(externalUserId)) {
      return sendJson(res, 400, { ok: false, error: 'Funloom 登录状态无效，请重新点击登录' });
    }
    const reservedHit = typeof api.findUserByExternalUserId === 'function'
      ? api.findUserByExternalUserId(externalUserId)
      : null;
    const reserved = reservedHit && reservedHit.user;
    if (!reserved) {
      return sendJson(res, 400, { ok: false, error: 'Funloom 登录状态无效，请重新点击登录' });
    }

    const binding = await funloom.auth.exchangeCode({ code, externalUserId });
    const link = binding && binding.link;
    const funloomUserId = String(link && link.funloomUserId || '').trim();
    if (!funloomUserId) {
      return sendJson(res, 502, { ok: false, error: 'Funloom 没有返回玩家身份' });
    }

    const linkedHit = typeof api.findUserByFunloomId === 'function'
      ? api.findUserByFunloomId(funloomUserId)
      : null;
    const user = (linkedHit && linkedHit.user) || reserved;
    if (user.loginBanned) {
      return sendJson(res, 403, { ok: false, error: '该账号已被禁止登录', reason: 'login-banned' });
    }

    const stable = user.externalUserId || externalUserId;
    if (!linkedHit) {
      api.bindFunloomIdentity(user.uid, { funloomUserId, externalUserId: stable });
    }
    if (String(link.externalUserId || '') !== stable) {
      try {
        await funloom.auth.linkExternalUser({ externalUserId: stable, funloomUserId });
      } catch (err) {
        console.warn(`[Funloom] 回写外部账号绑定失败：${err.message}`);
      }
    }
    api.bindFunloomIdentity(user.uid, { funloomUserId, externalUserId: stable });
    await applyReturnedProfile(funloom, user, binding);

    const ip = typeof api.normalizeIp === 'function' ? api.normalizeIp(req) : '';
    const payload = api.openAccountSession(user, ip);
    payload.externalUserId = stable;
    payload.funloomLinked = true;
    return sendJson(res, 200, payload);
  } catch (err) {
    if (err instanceof FunloomApiError) {
      console.warn(`[Funloom] 兑换授权码失败：${err.code || err.status} ${err.message}`);
      return sendJson(res, err.status && err.status >= 400 && err.status < 500 ? 400 : 502, {
        ok: false,
        error: funloomErrorText(err),
      });
    }
    if (err && (err.message === 'too-large' || err.message === 'bad-json')) {
      const code = err.message === 'too-large' ? 413 : 400;
      return sendJson(res, code, { ok: false, error: err.message === 'bad-json' ? '请求体不是合法 JSON' : '请求过大' });
    }
    console.warn(`[Funloom] 登录失败：${err && err.message ? err.message : err}`);
    return sendJson(res, 500, { ok: false, error: 'Funloom 登录失败，请重试' });
  }
}

export const wsHandlers = {};

export const httpClaims = [
  { method: 'GET', pathname: '/api/oauth/providers' },
  { method: 'GET', pathname: '/api/funloom/config' },
  { method: 'POST', pathname: '/api/funloom/prepare' },
  { method: 'POST', pathname: '/api/funloom/exchange' },
];

export function handleHttp(req, res, url) {
  if (url.pathname === '/api/oauth/providers' && req.method === 'GET') {
    sendProviderSwitches(res);
    return true;
  }
  if (url.pathname === '/api/funloom/config' && req.method === 'GET') {
    sendConfig(req, res);
    return true;
  }
  if (url.pathname === '/api/funloom/prepare' && req.method === 'POST') {
    prepare(req, res);
    return true;
  }
  if (url.pathname === '/api/funloom/exchange' && req.method === 'POST') {
    exchange(req, res);
    return true;
  }
  return false;
}
