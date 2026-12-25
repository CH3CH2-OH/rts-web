/**
 * 大厅账号信息面板：
 * 点击标题栏头像打开，支持上传新头像、修改昵称、退出登录。
 */

import { net } from '../net.js';
import { nicknameError } from '../nickname.js';
import { avatarOf } from './avatar.js';
import { toLayoutX, toLayoutY } from '../stageScale.js';
import { lobby, me, refs } from './state.js';
import { acceptHoverTip } from '../longPressTip.js';
import { loginBasePath } from '../clientKind.js';

let pendingAvatar = '';
let busy = false;
let rankState = null;
const HAN_TITLE = /^\p{Script=Han}{1,4}$/u;

function el(id) {
  return document.getElementById(id);
}

function setHint(text, isError = false) {
  const hint = el('profileHint');
  if (!hint) return;
  hint.textContent = text || '';
  hint.classList.toggle('error', !!isError);
}

function syncFields(preserveName = false) {
  const avatar = el('profileAvatarPreview');
  const display = el('profileDisplayName');
  const username = el('profileUsername');
  const nameInput = el('profileNameInput');
  if (avatar) avatar.src = pendingAvatar || avatarOf(me);
  if (display) display.textContent = me.name || me.id || '—';
  if (username) username.textContent = me.username ? `账号：${me.username}` : '';
  const funloom = el('profileFunloom');
  if (funloom) funloom.textContent = me.funloomLinked ? 'Funloom 已绑定' : '未绑定 Funloom';
  const funloomNote = el('profileFunloomNote');
  if (funloomNote) funloomNote.hidden = !me.funloomLinked;
  if (nameInput && !preserveName) nameInput.value = me.name || '';
}

async function refreshFromAccount() {
  if (!net.token) return;
  try {
    const res = await fetch(`/api/account?token=${encodeURIComponent(net.token)}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json().catch(() => null);
    if (!data || !data.ok) return;
    if (data.name) me.name = data.name;
    if (data.username) me.username = data.username;
    me.funloomLinked = !!data.funloomLinked;
    if (typeof data.avatar === 'string') me.avatar = data.avatar;
    setRank(data.rank || null);
    syncFields(true);
    const nameInput = el('profileNameInput');
    if (nameInput && !nameInput.value) nameInput.value = me.name || '';
    if (refs.lobbyHeadAvatar) refs.lobbyHeadAvatar.src = avatarOf(me);
    if (refs.lobbyHeadName) refs.lobbyHeadName.textContent = me.name || me.id || '—';
    enforceNicknameLock();
    enforcePasswordLock(data.passwordSet);
  } catch {
    /* 账号接口暂不可用时保留当前页面数据 */
  }
}

function openProfile() {
  if (!me.id && !net.token) return;
  pendingAvatar = '';
  setHint('');
  syncFields();
  const modal = el('profileModal');
  if (modal) modal.classList.remove('hidden');
  refreshFromAccount();
}

export function closeProfile() {
  const modal = el('profileModal');
  if (modal) modal.classList.add('hidden');
}

let nicknameLocked = false;
let passwordLocked = false;

export function enforcePasswordLock(passwordSet) {
  const mask = el('passwordLock');
  if (!mask || passwordSet === undefined) return;
  passwordLocked = passwordSet === false;
  mask.classList.toggle('hidden', !passwordLocked);
  if (passwordLocked) el('passwordLockInput')?.focus();
}

export function enforceNicknameLock() {
  const mask = el('nicknameLock');
  if (!mask) return;
  const invalid = nicknameError(me.name || '');
  nicknameLocked = !!invalid;
  mask.classList.toggle('hidden', !invalid);
  const hint = el('nicknameLockHint');
  if (hint) {
    hint.textContent = invalid
      ? `当前昵称「${me.name || '未设置'}」不符合规则。${invalid}。修改完成前不能进行其他操作。`
      : '';
  }
  if (invalid && !passwordLocked) {
    const input = el('nicknameLockInput');
    input?.focus();
  }
}

function passwordError(value) {
  const password = String(value ?? '');
  if (password.length < 4 || password.length > 64) return '密码需要 4–64 个字符';
  return '';
}

async function saveForcedPassword() {
  if (busy || !passwordLocked) return;
  const input = el('passwordLockInput');
  const again = el('passwordLockInput2');
  const error = el('passwordLockError');
  const password = input ? input.value : '';
  const invalid = passwordError(password);
  if (invalid) {
    if (error) error.textContent = invalid;
    input?.focus();
    return;
  }
  if ((again ? again.value : '') !== password) {
    if (error) error.textContent = '两次输入的密码不一致';
    again?.focus();
    return;
  }
  const saveBtn = el('passwordLockSave');
  busy = true;
  if (saveBtn) saveBtn.disabled = true;
  if (error) error.textContent = '';
  try {
    const res = await fetch('/api/account/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: net.token, password, password2: again ? again.value : '' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || '保存失败，请重试');
    net.close();
    net.forgetToken();
    location.replace(`${loginBasePath(location.pathname)}?password=1`);
  } catch (err) {
    if (error) error.textContent = err.message || '保存失败，请重试';
    busy = false;
    if (saveBtn) saveBtn.disabled = false;
  }
}

async function saveForcedNickname() {
  if (busy) return;
  const input = el('nicknameLockInput');
  const error = el('nicknameLockError');
  const name = (input ? input.value : '').trim();
  const invalid = nicknameError(name);
  if (invalid) {
    if (error) error.textContent = invalid;
    input?.focus();
    return;
  }
  const saveBtn = el('nicknameLockSave');
  busy = true;
  if (saveBtn) saveBtn.disabled = true;
  if (error) error.textContent = '';
  try {
    const res = await fetch('/api/account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: net.token, name }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || '保存失败，请重试');
    me.name = data.name || name;
    if (typeof data.avatar === 'string' && data.avatar) me.avatar = data.avatar;
    const row = lobby.players.find((p) => p && p.id === me.id);
    if (row) row.name = me.name;
    if (refs.lobbyHeadAvatar) refs.lobbyHeadAvatar.src = avatarOf(me);
    if (refs.lobbyHeadName) refs.lobbyHeadName.textContent = me.name || me.id || '—';
    if (input) input.value = '';
    enforceNicknameLock();
  } catch (err) {
    if (error) error.textContent = err.message || '保存失败，请重试';
  } finally {
    busy = false;
    if (saveBtn) saveBtn.disabled = false;
  }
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

/** 居中裁成正方形，缩到 128×128 后转 JPEG data URL */
async function compressAvatar(file) {
  if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error('请选择 PNG / JPG / WebP 图片');
  }
  if (file.size > 8 * 1024 * 1024) throw new Error('图片不能超过 8MB');
  const img = await loadImage(file);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const side = Math.min(width, height);
  const sx = (width - side) / 2;
  const sy = (height - side) / 2;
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

async function saveProfile() {
  if (busy) return;
  const nameInput = el('profileNameInput');
  const name = (nameInput ? nameInput.value : '').trim();
  const invalid = nicknameError(name);
  if (invalid) {
    setHint(invalid, true);
    nameInput?.focus();
    return;
  }
  const saveBtn = el('profileSaveBtn');
  const logoutBtn = el('profileLogoutBtn');
  busy = true;
  if (saveBtn) saveBtn.disabled = true;
  if (logoutBtn) logoutBtn.disabled = true;
  setHint('保存中…');
  try {
    const body = { token: net.token, name };
    if (pendingAvatar) body.avatar = pendingAvatar;
    const chosen = selectedTitle();
    if (chosen) {
      const titleInput = el('profileTitleText');
      const titleText = titleInput ? titleInput.value.trim() : '';
      if (chosen.custom && !HAN_TITLE.test(titleText)) {
        setHint('称号要填 1 到 4 个汉字', true);
        titleInput?.focus();
        return;
      }
      body.titleId = chosen.id;
      body.titleText = chosen.custom ? titleText : (rankState.titleText || '');
    }
    const res = await fetch('/api/account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || '保存失败，请重试');

    me.name = data.name || name;
    me.avatar = data.avatar || me.avatar || '';
    if (data.username) me.username = data.username;
    if (data.rank) setRank(data.rank);
    const row = lobby.players.find((p) => p && p.id === me.id);
    if (row) {
      row.name = me.name;
      row.avatar = me.avatar;
    }
    if (refs.lobbyHeadAvatar) refs.lobbyHeadAvatar.src = avatarOf(me);
    if (refs.lobbyHeadName) refs.lobbyHeadName.textContent = me.name || me.id || '—';
    pendingAvatar = '';
    closeProfile();
    enforceNicknameLock();
  } catch (err) {
    setHint(err.message || '保存失败，请重试', true);
  } finally {
    busy = false;
    if (saveBtn) saveBtn.disabled = false;
    if (logoutBtn) logoutBtn.disabled = false;
  }
}

function setRank(rank) {
  rankState = rank || null;
  const line = el('profileRankLine');
  const progress = el('profileRankProgress');
  if (line) line.textContent = rankState ? rankState.line : '庶民 · 0星';
  if (progress) progress.textContent = rankState ? rankState.progressLine : '0/20';
  renderTitleChoices();
}

function placeRankHelp() {
  const pop = el('profileRankHelpPop');
  const card = document.querySelector('.profile-modal-card');
  const block = el('profileRankBlock');
  if (!pop || !card || !block) return;
  const cardRect = card.getBoundingClientRect();
  const blockRect = block.getBoundingClientRect();
  const width = pop.getBoundingClientRect().width || pop.offsetWidth || 180;
  let left = cardRect.right + 10;
  if (left + width > window.innerWidth - 8) left = Math.max(8, cardRect.left - width - 10);
  pop.style.left = `${toLayoutX(left)}px`;
  pop.style.top = `${toLayoutY(blockRect.top)}px`;
}

function renderRankHelp() {
  const pop = el('profileRankHelpPop');
  if (!pop) return;
  const titles = rankState && Array.isArray(rankState.titles) ? rankState.titles : [];
  if (!titles.length) return;
  pop.replaceChildren();
  for (const item of titles) {
    const line = document.createElement('p');
    line.textContent = item.label;
    pop.append(line);
  }
}

function renderTitleChoices() {
  const box = el('profileTitles');
  const input = el('profileTitleText');
  renderRankHelp();
  if (!box) return;
  const titles = rankState && Array.isArray(rankState.titles) ? rankState.titles : [];
  const selected = titles.find((item) => item.selected) || null;
  box.replaceChildren();
  if (!titles.length) {
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = '暂无称号';
    box.append(empty);
    box.disabled = true;
    if (input) input.hidden = true;
    return;
  }
  box.disabled = false;
  for (const item of titles) {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = item.label;
    option.disabled = !item.unlocked;
    option.selected = !!item.selected;
    box.append(option);
  }
  if (box.dataset.bound !== '1') {
    box.dataset.bound = '1';
    box.addEventListener('change', () => {
      const list = rankState && Array.isArray(rankState.titles) ? rankState.titles : [];
      for (const other of list) other.selected = other.id === box.value;
      const chosen = list.find((item) => item.selected);
      const text = el('profileTitleText');
      if (text) text.hidden = !(chosen && chosen.custom);
    });
  }
  if (!input) return;
  input.hidden = !(selected && selected.custom);
  if (selected && selected.custom && input.value !== (rankState.titleText || '') && document.activeElement !== input) {
    input.value = rankState.titleText || '';
  }
}

function selectedTitle() {
  const titles = rankState && Array.isArray(rankState.titles) ? rankState.titles : [];
  return titles.find((item) => item.selected) || null;
}

function logout() {
  net.close();
  net.forgetToken();
  location.replace(`${loginBasePath(location.pathname)}?switch=1`);
}

export function initProfilePanel() {
  const profile = el('lobbyHeadProfile');
  if (profile) {
    profile.addEventListener('click', openProfile);
    profile.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openProfile();
      }
    });
  }

  const closeBtn = el('profileCloseBtn');
  if (closeBtn) closeBtn.addEventListener('click', closeProfile);

  const modal = el('profileModal');
  if (modal) {
    modal.addEventListener('click', (event) => {
      if (event.target === modal) closeProfile();
    });
  }

  const avatarInput = el('profileAvatarInput');
  if (avatarInput) {
    avatarInput.addEventListener('change', async () => {
      const file = avatarInput.files && avatarInput.files[0];
      if (!file) return;
      setHint('处理头像中…');
      try {
        pendingAvatar = await compressAvatar(file);
        syncFields(true);
        setHint('新头像已选好，点「保存修改」生效');
      } catch (err) {
        pendingAvatar = '';
        syncFields(true);
        setHint(err.message || '头像处理失败', true);
      } finally {
        avatarInput.value = '';
      }
    });
  }

  const saveBtn = el('profileSaveBtn');
  if (saveBtn) saveBtn.addEventListener('click', saveProfile);

  const lockSave = el('nicknameLockSave');
  if (lockSave) lockSave.addEventListener('click', saveForcedNickname);
  const passwordSave = el('passwordLockSave');
  if (passwordSave) passwordSave.addEventListener('click', saveForcedPassword);
  const passwordInput = el('passwordLockInput2');
  if (passwordInput) {
    passwordInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        saveForcedPassword();
      }
    });
  }
  const lockInput = el('nicknameLockInput');
  if (lockInput) {
    lockInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        saveForcedNickname();
      }
    });
  }

  const logoutBtn = el('profileLogoutBtn');
  if (logoutBtn) logoutBtn.addEventListener('click', logout);

  const help = el('profileRankHelp');
  const helpWrap = help && help.parentElement;
  if (helpWrap) {
    helpWrap.addEventListener('mouseenter', () => {
      if (!acceptHoverTip(helpWrap)) return;
      placeRankHelp();
    });
    help.addEventListener('focus', () => {
      if (!acceptHoverTip(helpWrap)) return;
      placeRankHelp();
    });
  }

  document.addEventListener('keydown', (event) => {
    if (passwordLocked) {
      const mask = el('passwordLock');
      const inside = mask && mask.contains(event.target);
      if (!inside || event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (nicknameLocked) {
      const mask = el('nicknameLock');
      const inside = mask && mask.contains(event.target);
      if (!inside || event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.key === 'Escape' && modal && !modal.classList.contains('hidden')) closeProfile();
  }, true);

  const blockLockedPointer = (event) => {
    const mask = passwordLocked ? el('passwordLock') : nicknameLocked ? el('nicknameLock') : null;
    if (!mask) return;
    if (mask.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  for (const type of ['pointerdown', 'mousedown', 'click', 'contextmenu', 'wheel', 'touchstart']) {
    document.addEventListener(type, blockLockedPointer, true);
  }

}
