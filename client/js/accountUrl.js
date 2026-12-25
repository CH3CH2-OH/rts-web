/**
 * 登录后的地址带上 uid 和 token。
 * 同一个浏览器的不同标签页不再共用一份 localStorage 凭证，各用地址栏里的账号。
 */

import { hallBasePath } from './clientKind.js';

const TOKEN_KEY = 'rts.account.token';

export function uidFromPlayerId(id) {
  const match = String(id || '').match(/^P-(\d+)$/i);
  return match ? String(Number(match[1])) : '';
}

export function readUrlAuth() {
  const query = new URLSearchParams(location.search);
  const token = query.get('token') || '';
  return {
    token: token.length >= 16 ? token : '',
    uid: query.get('uid') || '',
  };
}

export function readStoredToken() {
  try {
    const token = localStorage.getItem(TOKEN_KEY) || '';
    return token.length >= 16 ? token : '';
  } catch {
    return '';
  }
}

/** 只在本标签页的凭证还是 localStorage 里那张时才改写，避免盖掉另一个标签页刚登录的账号。 */
export function rememberToken(token, previous = '') {
  if (!token) return;
  try {
    const current = localStorage.getItem(TOKEN_KEY) || '';
    if (!current || current === previous || current === token) localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* 存不下就只靠地址栏 */
  }
}

export function hallPath(uid, token) {
  const query = new URLSearchParams();
  if (uid != null && String(uid) !== '') query.set('uid', String(uid));
  if (token) query.set('token', token);
  const search = query.toString();
  const base = hallBasePath(typeof location === 'undefined' ? '/hall' : location.pathname);
  return search ? `${base}?${search}` : base;
}

/** 把当前大厅地址补上 uid、token，不刷新页面。 */
export function writeHallQuery(uid, token) {
  if (!token) return;
  const path = location.pathname;
  if (path !== '/hall' && path !== '/hall/' && path !== '/m/hall' && path !== '/m/hall/') return;
  const url = new URL(location.href);
  if (uid != null && String(uid) !== '') url.searchParams.set('uid', String(uid));
  url.searchParams.set('token', token);
  const next = `${url.pathname}${url.search}${url.hash}`;
  const now = `${location.pathname}${location.search}${location.hash}`;
  if (next !== now) history.replaceState(null, '', next);
}

export function accountUid(data) {
  if (!data) return '';
  if (data.uid != null && String(data.uid) !== '') return String(data.uid);
  return uidFromPlayerId(data.id);
}
