/**
 * 登录页
 *   1) 本机已有可用 token → 直接进大厅
 *   2) 登录：账号名或昵称 + 密码 → POST /api/login
 *   3) 注册：账号名 + 昵称 + 密码 → POST /api/register
 *   4) /login?switch=1 → 清掉本机账号，用另一个账号登录
 *   5) Funloom 按钮：Browser SDK 打开授权页，回调后把授权码交给 /api/funloom/exchange
 *   6) /login?funloom=1 → 已绑定且未封禁的 Funloom 账号进大厅，否则清掉当前登录并直接拉起 Funloom
 */

import { accountUid, hallPath, readStoredToken } from './accountUrl.js';
import { hallPathWithTutorial } from './tutorialEntry.js';
import { decideFunloomEntry } from './funloomEntry.js';
import { loginBasePath } from './clientKind.js';
import { installPwa } from './pwa.js';

installPwa();

const MODE = {
  login: {
    account: '账号 / 昵称',
    accountPlaceholder: '填账号名或昵称',
    password: '登录密码',
    passwordPlaceholder: '请输入密码',
    passwordAutocomplete: 'current-password',
    submit: '登录',
    switchText: '没有账号？',
    switchAction: '去注册',
  },
  register: {
    account: '账号名',
    accountPlaceholder: '2–16 位中文、字母、数字、下划线或短横线',
    password: '登录密码',
    passwordPlaceholder: '4–64 个字符',
    passwordAutocomplete: 'new-password',
    submit: '注册并进入',
    switchText: '已有账号？',
    switchAction: '去登录',
  },
};

const refs = {
  form: document.getElementById('loginForm'),
  account: document.getElementById('account'),
  password: document.getElementById('password'),
  newname: document.getElementById('newname'),
  registerFields: document.getElementById('registerFields'),
  avatarInput: document.getElementById('avatarInput'),
  avatarPreview: document.getElementById('avatarPreview'),
  avatarPlaceholder: document.getElementById('avatarPlaceholder'),
  submitBtn: document.getElementById('submitBtn'),
  agree: document.getElementById('agree'),
  agreeRow: document.getElementById('agreeRow'),
  oauthRow: document.getElementById('oauthRow'),
  funloomBtn: document.getElementById('funloomBtn'),
  googleBtn: document.getElementById('googleBtn'),
  wechatBtn: document.getElementById('wechatBtn'),
  douyinBtn: document.getElementById('douyinBtn'),
  forgotBtn: document.getElementById('forgotBtn'),
  switchText: document.getElementById('switchText'),
  switchBtn: document.getElementById('switchBtn'),
  existingBox: document.getElementById('existingBox'),
  existingLabel: document.getElementById('existingLabel'),
};

let avatarData = '';
let avatarBusy = false;
let mode = 'login';
let loginBusy = false;

document.addEventListener('contextmenu', (event) => {
  event.preventDefault();
});

document.addEventListener('selectstart', (event) => {
  const tag = event.target && event.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  event.preventDefault();
});

const params = new URLSearchParams(location.search);
const forceSwitch = params.get('switch') === '1';
const wasRevoked = params.get('revoked') === '1';
const passwordReady = params.get('password') === '1';
const forceFunloom = params.get('funloom') === '1';

function passwordError(value) {
  const password = String(value ?? '');
  if (password.length < 4 || password.length > 64) return '密码需要 4–64 个字符';
  return '';
}

function clearToken() {
  try {
    localStorage.removeItem('rts.account.token');
  } catch {
    /* ignore */
  }
}

function clearFieldMessages() {
  for (const input of [refs.account, refs.password, refs.newname]) {
    const box = input && input.closest('.field-box');
    if (!box) continue;
    box.classList.remove('is-invalid');
    const msg = box.querySelector('.field-msg');
    if (msg) msg.textContent = '';
  }
}

function showInField(input, text) {
  clearFieldMessages();
  if (!text || !input) return;
  const box = input.closest('.field-box');
  if (!box) return;
  box.classList.add('is-invalid');
  const msg = box.querySelector('.field-msg');
  if (msg) msg.textContent = text;
  input.focus();
}

function fieldForMessage(text, input) {
  if (input) return input;
  if (/密码/.test(text || '')) return refs.password;
  if (/昵称|头像/.test(text || '') && refs.registerFields && !refs.registerFields.hidden) return refs.newname;
  return refs.account;
}

function setError(text, input) {
  if (!text) {
    clearFieldMessages();
    return;
  }
  showInField(fieldForMessage(text, input), text);
}

function agreed() {
  return !!(refs.agree && refs.agree.checked);
}

function syncControls() {
  refs.submitBtn.disabled = loginBusy;
  refs.funloomBtn.disabled = loginBusy;
  refs.switchBtn.disabled = loginBusy;
}

function showAgreeToast() {
  if (!refs.agreeRow) return;
  refs.agreeRow.classList.remove('is-alert');
  void refs.agreeRow.offsetWidth;
  refs.agreeRow.classList.add('is-alert');
}

function busy(on) {
  loginBusy = on;
  syncControls();
}

let oauthEnabled = { funloom: false, google: false, wechat: false, douyin: false };

function applyOauthVisibility() {
  const loginMode = mode === 'login';
  refs.funloomBtn.hidden = !(loginMode && oauthEnabled.funloom);
  refs.googleBtn.hidden = !(loginMode && oauthEnabled.google);
  refs.wechatBtn.hidden = !(loginMode && oauthEnabled.wechat);
  refs.douyinBtn.hidden = !(loginMode && oauthEnabled.douyin);
  const any = !refs.funloomBtn.hidden || !refs.googleBtn.hidden || !refs.wechatBtn.hidden || !refs.douyinBtn.hidden;
  refs.oauthRow.hidden = !any;
}

async function refreshOauthSwitches() {
  try {
    const res = await fetch('/api/oauth/providers');
    const data = await res.json();
    if (data && data.ok) {
      oauthEnabled = {
        funloom: !!data.funloom,
        google: !!data.google,
        wechat: !!data.wechat,
        douyin: !!data.douyin,
      };
    }
  } catch {
    /* 开关接口失败时保持按钮隐藏 */
  }
  applyOauthVisibility();
}

function setMode(next) {
  mode = next === 'register' ? 'register' : 'login';
  const copy = MODE[mode];
  refs.oauthRow.hidden = mode !== 'login';
  applyOauthVisibility();
  refs.forgotBtn.hidden = mode !== 'login';
  refs.account.setAttribute('aria-label', copy.account);
  refs.account.placeholder = copy.accountPlaceholder;
  refs.password.setAttribute('aria-label', copy.password);
  refs.password.placeholder = copy.passwordPlaceholder;
  refs.password.autocomplete = copy.passwordAutocomplete;
  refs.submitBtn.textContent = copy.submit;
  refs.switchText.textContent = copy.switchText;
  refs.switchBtn.textContent = copy.switchAction;
  refs.registerFields.hidden = mode !== 'register';
  setError('');
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片无法读取'));
    };
    img.src = url;
  });
}

/** 居中裁成正方形，缩到 128×128 后转 JPEG data URL，避免把大图塞进账号库 */
async function compressAvatar(file) {
  if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error('请选择 PNG / JPG / WebP 图片');
  }
  if (file.size > 8 * 1024 * 1024) throw new Error('图片不能超过 8MB');
  const img = await loadImage(file);
  const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
  const sx = ((img.naturalWidth || img.width) - side) / 2;
  const sy = ((img.naturalHeight || img.height) - side) / 2;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, sx, sy, side, side, 0, 0, 128, 128);
  let data = canvas.toDataURL('image/jpeg', 0.84);
  if (data.length > 60 * 1024) data = canvas.toDataURL('image/jpeg', 0.66);
  if (data.length > 60 * 1024) throw new Error('图片细节太多，请换一张小一点的');
  return data;
}

const FUNLOOM_EXTERNAL_KEY = 'rts.funloom.externalUserId';

/** 局域网 http 页面没有 randomUUID，用 getRandomValues 生成一次性 state。 */
function randomState() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function rememberedExternalUserId() {
  try {
    return localStorage.getItem(FUNLOOM_EXTERNAL_KEY) || '';
  } catch {
    return '';
  }
}

function rememberExternalUserId(id) {
  const value = String(id || '').trim();
  if (!/^rts-\d{6}$/.test(value)) return;
  try {
    localStorage.setItem(FUNLOOM_EXTERNAL_KEY, value);
  } catch {
    /* ignore */
  }
}

async function prepareFunloomLogin() {
  const res = await fetch('/api/funloom/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ externalUserId: rememberedExternalUserId() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.externalUserId) {
    throw new Error(data.error || 'Funloom 登录失败，请重试');
  }
  rememberExternalUserId(data.externalUserId);
  return data.externalUserId;
}

async function loadFunloomConfig() {
  const res = await fetch('/api/funloom/config');
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.configured) {
    throw new Error(data.error || 'Funloom 登录尚未配置');
  }
  return data;
}

async function funloomBrowser(cfg) {
  const { createFunloomBrowserClient } = await import('/vendor/funloom/browser.js');
  return createFunloomBrowserClient({
    appId: cfg.appId,
    apiBaseUrl: cfg.apiBaseUrl,
    frontendBaseUrl: cfg.frontendBaseUrl,
    window,
  });
}

function clearFunloomState() {
  try {
    sessionStorage.removeItem('funloom.oauth.state');
    sessionStorage.removeItem('funloom.oauth.externalUserId');
  } catch {
    /* ignore */
  }
}

/** 授权页回到 /login?code=&state= 时兑换成本机凭证。不是回调则返回 false。 */
async function completeFunloomCallback() {
  const query = new URLSearchParams(location.search);
  if (!query.get('code') && !query.get('error')) return false;

  busy(true);
  setError('');
  try {
    const cfg = await loadFunloomConfig();
    const funloom = await funloomBrowser(cfg);
    const result = funloom.auth.handleCallback(location.href);
    const expectedState = sessionStorage.getItem('funloom.oauth.state') || '';
    const externalUserId = sessionStorage.getItem('funloom.oauth.externalUserId') || '';
    clearFunloomState();
    history.replaceState(null, '', loginBasePath(location.pathname));

    if (result.error) {
      setError(result.error === 'access_denied' ? '已取消 Funloom 登录' : 'Funloom 登录未完成');
      busy(false);
      return true;
    }
    if (!expectedState || result.state !== expectedState) {
      setError('登录状态已失效，请重新点击 Funloom 登录');
      busy(false);
      return true;
    }
    if (result.externalUserId && externalUserId && result.externalUserId !== externalUserId) {
      setError('登录状态已失效，请重新点击 Funloom 登录');
      busy(false);
      return true;
    }
    if (!result.code) {
      setError('没有收到 Funloom 授权码');
      busy(false);
      return true;
    }
    const data = await postJson('/api/funloom/exchange', {
      code: result.code,
      externalUserId: externalUserId || result.externalUserId || '',
    });
    rememberExternalUserId(data.externalUserId);
    finish(data);
    return true;
  } catch (err) {
    history.replaceState(null, '', loginBasePath(location.pathname));
    setError(err.message || 'Funloom 登录失败，请重试');
    busy(false);
    return true;
  }
}

async function fetchAccount(token) {
  const res = await fetch(`/api/account?token=${encodeURIComponent(token)}`);
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  return data && data.ok ? data : null;
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) {
    const err = new Error(data.error || '操作失败，请重试');
    err.reason = data.reason || '';
    throw err;
  }
  return data;
}

function revealLogin() {
  document.documentElement.classList.remove('checking-login');
}

async function startFunloomLogin() {
  busy(true);
  setError('');
  try {
    const cfg = await loadFunloomConfig();
    const funloom = await funloomBrowser(cfg);
    const state = randomState();
    const externalUserId = await prepareFunloomLogin();
    sessionStorage.setItem('funloom.oauth.state', state);
    sessionStorage.setItem('funloom.oauth.externalUserId', externalUserId);
    funloom.auth.openAuthorize({
      redirectUri: cfg.redirectUri,
      state,
      externalUserId,
    });
  } catch (err) {
    clearFunloomState();
    busy(false);
    throw err;
  }
}

async function boot() {
  await refreshOauthSwitches();
  setMode('login');
  if (await completeFunloomCallback()) {
    revealLogin();
    return;
  }
  if (!forceFunloom && (passwordReady || wasRevoked || forceSwitch)) {
    clearToken();
    revealLogin();
    refs.account.focus();
    return;
  }

  const token = readStoredToken();
  const acc = token ? await fetchAccount(token) : null;
  const next = decideFunloomEntry({ forceFunloom, account: acc });
  if (next === 'hall') {
    location.replace(hallPathWithTutorial(accountUid(acc), token, null, hallPath, acc.tutorialOffer));
    return;
  }
  if (next === 'blocked') {
    clearToken();
    history.replaceState(null, '', loginBasePath(location.pathname));
    revealLogin();
    setError('该账号已被禁止登录');
    return;
  }
  if (next === 'funloom') {
    clearToken();
    try {
      await startFunloomLogin();
    } catch (err) {
      revealLogin();
      setError(err.message || 'Funloom 登录失败，请重试');
    }
    return;
  }

  if (token && !acc) clearToken();
  revealLogin();
}

function finish(data) {
  try {
    localStorage.setItem('rts.account.token', data.token);
  } catch {
    /* 存不下就只靠地址栏 */
  }
  location.replace(hallPathWithTutorial(accountUid(data), data.token, null, hallPath, data.tutorialOffer));
}

function markPasswordEmpty(on) {
  const box = refs.password.closest('.field-box');
  if (box) box.classList.toggle('is-empty', on);
}

async function submitLogin() {
  const account = refs.account.value.trim();
  const password = refs.password.value;
  if (!account) {
    markPasswordEmpty(false);
    if (refs.agreeRow) refs.agreeRow.classList.remove('is-alert');
    setError('请输入账号或昵称', refs.account);
    return;
  }
  clearFieldMessages();
  if (!password) {
    if (refs.agreeRow) refs.agreeRow.classList.remove('is-alert');
    markPasswordEmpty(true);
    return;
  }
  markPasswordEmpty(false);
  if (!agreed()) {
    showAgreeToast();
    return;
  }
  if (refs.agreeRow) refs.agreeRow.classList.remove('is-alert');

  loginBusy = true;
  busy(true);
  setError('');
  try {
    const data = await postJson('/api/login', { account, password });
    finish(data);
  } catch (err) {
    setError(err.message || '登录失败，请重试');
    loginBusy = false;
    busy(false);
  }
}

async function submitRegister() {
  const username = refs.account.value.trim();
  const name = refs.newname.value.trim();
  if (!username) {
    setError('请填账号名（2–16 位中文、字母、数字、下划线或短横线）', refs.account);
    refs.account.focus();
    return;
  }
  if (!/^[\u4e00-\u9fa5A-Za-z0-9_]{2,6}$/.test(name)) {
    setError('昵称需要 2–6 个字符，只能使用中文、英文、数字和下划线', refs.newname);
    refs.newname.focus();
    return;
  }
  if (avatarBusy) {
    setError('头像还在处理，请稍等');
    return;
  }
  const password = refs.password.value;
  const invalidPassword = passwordError(password);
  if (invalidPassword) {
    setError(invalidPassword, refs.password);
    refs.password.focus();
    return;
  }

  loginBusy = true;
  busy(true);
  setError('');
  try {
    const data = await postJson('/api/register', {
      username,
      name,
      avatar: avatarData,
      password,
      password2: password,
    });
    finish(data);
  } catch (err) {
    setError(err.message || '注册失败，请重试');
    loginBusy = false;
    busy(false);
  }
}

refs.form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (loginBusy) return;
  if (mode === 'register') {
    if (!agreed()) {
      showAgreeToast();
      return;
    }
    submitRegister();
    return;
  }
  submitLogin();
});

refs.agree.addEventListener('change', () => {
  if (agreed() && refs.agreeRow) refs.agreeRow.classList.remove('is-alert');
  syncControls();
});

for (const input of [refs.account, refs.password, refs.newname]) {
  input.addEventListener('input', () => {
    const box = input.closest('.field-box');
    if (box && box.classList.contains('is-invalid')) clearFieldMessages();
    if (input === refs.password && input.value) markPasswordEmpty(false);
  });
}

syncControls();

for (const [button, name] of [
  [refs.googleBtn, 'Google'],
  [refs.wechatBtn, '微信'],
  [refs.douyinBtn, '抖音'],
]) {
  button.addEventListener('click', () => {
    if (loginBusy) return;
    setError(`${name} 登录尚未接入`);
  });
}

refs.funloomBtn.addEventListener('click', async () => {
  if (loginBusy) return;
  try {
    await startFunloomLogin();
  } catch (err) {
    setError(err.message || 'Funloom 登录失败，请重试');
  }
});

const ageTip = document.getElementById('ageTip');
const ageSheet = document.getElementById('ageSheet');
const ageSheetClose = document.getElementById('ageSheetClose');

function setAgeSheet(open) {
  ageSheet.hidden = !open;
  ageTip.setAttribute('aria-expanded', open ? 'true' : 'false');
}

ageTip.addEventListener('click', () => setAgeSheet(ageSheet.hidden));
ageSheetClose.addEventListener('click', () => setAgeSheet(false));
ageSheet.addEventListener('click', (event) => {
  if (event.target === ageSheet) setAgeSheet(false);
});

refs.switchBtn.addEventListener('click', () => {
  if (loginBusy) return;
  setMode(mode === 'login' ? 'register' : 'login');
  refs.account.focus();
});

refs.avatarInput.addEventListener('change', async () => {
  const file = refs.avatarInput.files && refs.avatarInput.files[0];
  if (!file) return;
  avatarBusy = true;
  setError('');
  try {
    avatarData = await compressAvatar(file);
    refs.avatarPreview.src = avatarData;
    refs.avatarPreview.hidden = false;
    refs.avatarPlaceholder.hidden = true;
  } catch (err) {
    avatarData = '';
    refs.avatarPreview.hidden = true;
    refs.avatarPlaceholder.hidden = false;
    setError(err.message || '头像读取失败');
  } finally {
    avatarBusy = false;
  }
});

async function loadBuildVersion() {
  const node = document.getElementById('buildVersion');
  if (!node) return;
  try {
    const res = await fetch('/api/version');
    const data = await res.json();
    const version = String(data && data.version || '').trim();
    if (version) node.textContent = `version: ${version}`;
  } catch {
    node.textContent = '';
  }
}

loadBuildVersion();
boot();
