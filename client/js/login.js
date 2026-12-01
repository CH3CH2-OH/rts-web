/**
 * 登录页
 *   1) 本机已有可用 token → 直接进大厅
 *   2) 账号名或昵称 + 密码 → POST /api/login 换 token，写进 localStorage 后进 /hall
 *   3) 账号名 + 昵称 + 密码 → POST /api/register 注册新账号（登录后可在头像面板修改昵称/头像）
 *   4) /login?switch=1 → 清掉本机账号，用另一个账号登录
 */

import { accountUid, hallPath, readStoredToken } from './accountUrl.js';

const refs = {
  form: document.getElementById('loginForm'),
  account: document.getElementById('account'),
  password: document.getElementById('password'),
  newname: document.getElementById('newname'),
  avatarInput: document.getElementById('avatarInput'),
  avatarPreview: document.getElementById('avatarPreview'),
  avatarPlaceholder: document.getElementById('avatarPlaceholder'),
  loginBtn: document.getElementById('loginBtn'),
  registerBtn: document.getElementById('registerBtn'),
  error: document.getElementById('formError'),
  sub: document.getElementById('loginSub'),
  existingBox: document.getElementById('existingBox'),
  existingLabel: document.getElementById('existingLabel'),
};

let avatarData = '';
let avatarBusy = false;

const params = new URLSearchParams(location.search);
const forceSwitch = params.get('switch') === '1';
const wasRevoked = params.get('revoked') === '1';
const passwordReady = params.get('password') === '1';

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

function setError(text) {
  refs.error.textContent = text || '';
  refs.error.className = `hint${text ? ' error' : ''}`;
}

function busy(on) {
  refs.loginBtn.disabled = on;
  refs.registerBtn.disabled = on;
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

async function boot() {
  if (passwordReady) {
    clearToken();
    refs.sub.textContent = '密码已设置，请用新密码重新登录。';
    refs.account.focus();
    return;
  }

  if (wasRevoked) {
    // 被其他窗口顶下线：凭证已作废，清掉后重新登录（会把那个窗口顶下线）
    clearToken();
    setError('');
    refs.sub.textContent = '账号已在其他窗口登录，本窗口的凭证已作废。在这里重新登录即可抢回来（另一个窗口会被下线）。';
    refs.account.focus();
    return;
  }

  if (forceSwitch) {
    clearToken();
    refs.sub.textContent = '旧的账号已从本机清除。用账号名或昵称，加上密码登录另一个账号。';
    refs.account.focus();
    return;
  }

  const token = readStoredToken();
  if (!token) return;

  const acc = await fetchAccount(token);
  if (acc) {
    // 已有可用凭证：直接进大厅，地址带上这个账号的 uid 和 token
    refs.existingBox.hidden = false;
    refs.existingLabel.textContent = `${acc.username}（${acc.id}）`;
    location.replace(hallPath(accountUid(acc), token));
    return;
  }

  // 凭证失效（例如这个账号在别处重新登录过），清掉再让用户登录
  clearToken();
}

function finish(data, okText) {
  try {
    localStorage.setItem('rts.account.token', data.token);
  } catch {
    /* 存不下就只靠地址栏 */
  }
  if (okText) refs.sub.textContent = okText;
  location.replace(hallPath(accountUid(data), data.token));
}

let loginBusy = false;

refs.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (loginBusy) return;
  const account = refs.account.value.trim();
  if (!account) {
    setError('请先填账号名或昵称');
    refs.account.focus();
    return;
  }

  loginBusy = true;
  busy(true);
  setError('');
  try {
    const data = await postJson('/api/login', { account, password: refs.password.value });
    finish(data);
  } catch (err) {
    setError(err.message || '登录失败，请重试');
    loginBusy = false;
    busy(false);
  }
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

refs.registerBtn.addEventListener('click', async () => {
  const username = refs.account.value.trim();
  const name = refs.newname.value.trim();
  if (!/^[\u4e00-\u9fa5A-Za-z0-9_]{2,6}$/.test(name)) {
    setError('昵称需要 2–6 个字符，只能使用中文、英文、数字和下划线');
    refs.newname.focus();
    return;
  }
  if (avatarBusy) {
    setError('头像还在处理，请稍等');
    return;
  }
  if (!username) {
    setError('请填账号名（2–16 位中文、字母、数字、下划线或短横线）');
    refs.account.focus();
    return;
  }
  if (!name) {
    setError('请填昵称（会显示在座位和聊天里）');
    refs.newname.focus();
    return;
  }
  const password = refs.password.value;
  const invalidPassword = passwordError(password);
  if (invalidPassword) {
    setError(invalidPassword);
    refs.password.focus();
    return;
  }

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
    finish(data, `账号 ${data.username}（昵称 ${data.name}）已创建，正在进入大厅…`);
  } catch (err) {
    setError(err.message || '注册失败，请重试');
    busy(false);
  }
});

boot();
