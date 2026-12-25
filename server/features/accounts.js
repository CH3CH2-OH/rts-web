import {
  api, state, send, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId,
  rooms, roomDrafts, ruleSets, sessions, sendJson, readJsonBody, roomContext, gate, publishBinding,
} from '../runtime.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { loadMirroredAvatar } from '../avatarMirror.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { createdLevelNumbers, ensureLevelMarkers, normalizeDecorGrid } from '../../client/js/decor.js';
import {
  DATA_DIR,
  DB_FILE,
  loadAccounts as dbLoadAccounts,
  saveAccounts as dbSaveAccounts,
  loadConfig as dbLoadConfig,
  saveConfig as dbSaveConfig,
  loadMaps as dbLoadMaps,
  saveMaps as dbSaveMaps,
  loadBuildings as dbLoadBuildings,
  saveBuildings as dbSaveBuildings,
  loadRechargeOrders,
  createRechargeOrder,
  decideRechargeOrder,
  rechargeOrderStats,
  loadShop,
  saveShop,
  loadRooms as dbLoadRooms,
  saveRooms as dbSaveRooms,
  loadRoomDrafts as dbLoadRoomDrafts,
  saveRoomDrafts as dbSaveRoomDrafts,
  loadRuleSets as dbLoadRuleSets,
  saveRuleSets as dbSaveRuleSets,
  loadRoundSnapshot,
  saveRoundSnapshot,
  clearRoundSnapshot,
  loadNpcs as dbLoadNpcs,
  saveNpcs as dbSaveNpcs,
  storageSummary,
  verifyAdminLogin,
  createAdmin,
  changeAdminPassword,
  deleteAdmin,
  listAdmins,
  adminAllowIp,
  bindAdminAllowIp,
  createAdminSession,
  adminFromSession,
  revokeAdminSession,
  hashPassword,
  passwordMatches,
} from '../db/index.js';
import { factionRootFrom, hegemonyWinnerFromOwners } from '../hegemony.js';
import { attackFrontTouches, citiesTouch, fieldActionAllowed } from '../attackTarget.js';
import { defaultNpcCatalog, adoptPortraitCatalog, normalizeNpcCatalog, publicNpc, portraitOf, portraitChoices, assignChildPortrait, NPC_DRAW_COUNT, NPC_OWN_MAX, unpackNpcStore, packNpcStore, rollOffspring, clampProgressDays, clampBreedLimit, clampActionCost, emptyActionCost, DEFAULT_BREED_DAYS, DEFAULT_GROWTH_DAYS, DEFAULT_BREED_LIMIT } from '../npc.js';
import { offerAllowsVassal, secondaryCityIds } from '../vassalCapture.js';
import { planSeizeGarrisonByMarch } from '../seizeGarrison.js';
import {
  isCommittedAttackerMarch,
  isDefenderReliefMarch,
  joinsOngoingAttack,
  lateArrivalDisposition,
  shouldRecallOnCityBreak,
  autoReinforceUids,
  canRelieveCity,
  settleBattleTroops,
  battleLossCounts,
  multiSideLossCounts,
  isCaptureReturnMarch,
  sideTroopsAfterRemoval,
  reinforceCityGarrison,
  returnSpeedMode,
  hopUsesInsideSpeed,
} from '../battleArrival.js';
import {
  COST_KINDS,
  DEFAULT_BUILDINGS,
  DEFAULT_CONFIG,
  DEFAULT_SHOP,
  PRODUCE_KINDS,
  RESOURCE_KINDS,
  SHOP_PAY_KINDS,
  SHOP_PRODUCT_KINDS,
  SHOGUNATE_SKILLS,
  TRADE_KINDS,
  clampInt,
  normalizeBuilding as normalizeBuildingParams,
  normalizeConfig,
  normalizeSchemeConfig,
  normalizeShop,
  DEFENSE_LEVEL_CAP,
  rebelPriceLevelCost,
  rebelPriceUpgradeCost,
} from '../config-defaults.js';
import { buildingProduction, cityOutputAfterDecay, scaleCountByFactor, withCityDailyFloor } from '../production.js';

const USERNAME_PATTERN = /^[\u4e00-\u9fa5A-Za-z0-9_-]{2,16}$/;

const TOKEN_PATTERN = /^[a-zA-Z0-9_-]{16,64}$/;

const NICKNAME_PATTERN = /^[\u4e00-\u9fa5A-Za-z0-9_]{2,6}$/;
const NICKNAME_HINT = '昵称需要 2–6 个字符，只能使用中文、英文、数字和下划线';

function nicknameOf(raw) {
  const name = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!NICKNAME_PATTERN.test(name)) return { error: NICKNAME_HINT };
  return { name };
}

function nicknameOk(raw) {
  return !nicknameOf(raw).error;
}

function nicknameKey(raw) {
  return String(raw || '').trim().toLowerCase();
}

function nicknameOwner(name, exceptKey = '') {
  const wanted = nicknameKey(name);
  if (!wanted) return null;
  for (const [otherKey, other] of Object.entries(accounts.users)) {
    if (otherKey === exceptKey) continue;
    if (nicknameKey(other && other.name) === wanted) return { key: otherKey, user: other };
  }
  return null;
}

function uniqueNickname(preferred, exceptKey = '') {
  const parsed = nicknameOf(preferred);
  if (!parsed.error && !nicknameOwner(parsed.name, exceptKey)) return parsed.name;
  for (let n = 1; n <= 99; n += 1) {
    const candidate = `玩家${String(n).padStart(2, '0')}`;
    if (!nicknameOwner(candidate, exceptKey)) return candidate;
  }
  return '';
}

const MAX_AVATAR_LEN = 64 * 1024;
const AVATAR_CACHE_DIR = path.join(DATA_DIR, 'avatars');

const AVATAR_DATA_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

const LOGIN_RATE_LIMIT = 120;

const loginWindow = { start: 0, count: 0 };

function usernameKey(raw) {
  return String(raw || '').trim().toLowerCase();
}

function loadAccounts() {
  try {
    return dbLoadAccounts();
  } catch (err) {
    console.warn(`[账号] 读库失败：${err.message}`);
    return { nextUid: 1, users: {}, tokens: {} };
  }
}

function writeAccounts() {
  try {
    dbSaveAccounts(accounts);
  } catch (err) {
    console.warn(`[账号] 写库失败：${err.message}`);
  }
}

function saveAccounts() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeAccounts();
  }, 300);
}

function flushAccounts() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  writeAccounts();
}

function playerId(uid) {
  return `P-${String(uid).padStart(3, '0')}`;
}

function premiumOfUser(user) {
  return Math.max(0, Math.ceil(Number(user && user.premium) || 0));
}

function starDisksOfUser(user) {
  return Math.max(0, Math.round(Number(user && user.starDisks) || 0));
}

function findUserByUid(uid) {
  for (const [key, user] of Object.entries(accounts.users)) {
    if (Number(user.uid) === Number(uid)) return { key, user };
  }
  return null;
}

function premiumOfUid(uid) {
  const hit = findUserByUid(uid);
  return hit ? premiumOfUser(hit.user) : 0;
}

function starDisksOfUid(uid) {
  const hit = findUserByUid(uid);
  return hit ? starDisksOfUser(hit.user) : 0;
}

function defaultName(uid) {
  return `玩家${String(uid).padStart(2, '0')}`;
}

function isAccountToken(token) {
  return TOKEN_PATTERN.test(String(token || ''));
}

function accountBrief(uid) {
  const hit = findUserByUid(uid);
  if (!hit || !hit.user) return null;
  return {
    uid: Number(hit.user.uid),
    name: hit.user.name || '',
    avatar: hit.user.avatar || '',
    color: hit.user.color || '',
    lordId: typeof api.lordPickOf === 'function' ? Number(api.lordPickOf(uid)) || 0 : 0,
  };
}

function findAccount(token) {
  if (!isAccountToken(token)) return null;
  const key = accounts.tokens[token];
  return (key && accounts.users[key]) || null;
}

function findUserByUsername(username) {
  const key = usernameKey(username);
  if (!key) return null;
  const user = accounts.users[key];
  return user ? { key, user } : null;
}

function findUserByFunloomId(funloomUserId) {
  const want = String(funloomUserId || '').trim();
  if (!want) return null;
  for (const [key, user] of Object.entries(accounts.users)) {
    if (user && user.funloomUserId === want) return { key, user };
  }
  return null;
}

function findUserByExternalUserId(externalUserId) {
  const want = String(externalUserId || '').trim();
  if (!want) return null;
  for (const [key, user] of Object.entries(accounts.users)) {
    if (user && user.externalUserId === want) return { key, user };
  }
  return null;
}

function funloomExternalId(uid) {
  return `rts-${String(uid).padStart(6, '0')}`;
}

function allocateFunloomUsername() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const bytes = randomBytes(8);
    let suffix = '';
    for (const byte of bytes) suffix += alphabet[byte % alphabet.length];
    const candidate = `fl${suffix}`;
    if (!findUserByUsername(candidate)) return candidate;
  }
  return '';
}

function decorateFunloomAccount(user, { funloomUserId = '', externalUserId = '' } = {}) {
  const exceptKey = usernameKey(user.username);
  user.name = uniqueNickname(defaultName(user.uid), exceptKey);
  if (!user.name) throw new Error('nickname-exhausted');
  user.avatar = defaultAvatarForName(user.name);
  user.avatarDefault = true;
  user.funloomUserId = String(funloomUserId || user.funloomUserId || '');
  user.externalUserId = externalUserId || user.externalUserId || funloomExternalId(user.uid);
  if (typeof api.ensureStarterGeneral === 'function') api.ensureStarterGeneral(user.uid);
  saveAccounts();
  return user;
}

function createFunloomShell() {
  const username = allocateFunloomUsername();
  if (!username) throw new Error('funloom-username');
  const user = createUser(
    username,
    '玩家',
    '',
    true,
    hashPassword(randomBytes(16).toString('hex')),
  );
  return decorateFunloomAccount(user);
}

function createFunloomUser({ funloomUserId }) {
  const platformId = String(funloomUserId || '').trim();
  if (!platformId) throw new Error('missing-funloom-user');
  const existing = findUserByFunloomId(platformId);
  if (existing) return existing.user;
  const user = createFunloomShell();
  user.funloomUserId = platformId;
  saveAccounts();
  console.log(`[账号] ${user.id} 已绑定 Funloom 玩家 ${platformId}`);
  return user;
}

function reserveFunloomAccount(externalUserId = '') {
  const requested = String(externalUserId || '').trim();
  if (requested) {
    const existing = findUserByExternalUserId(requested);
    if (existing) return existing.user;
  }
  const user = createFunloomShell();
  console.log(`[账号] ${user.id} 预留 Funloom 绑定 ${user.externalUserId}`);
  return user;
}

function bindFunloomIdentity(uid, { funloomUserId, externalUserId } = {}) {
  const hit = findUserByUid(uid);
  if (!hit) return null;
  if (funloomUserId) hit.user.funloomUserId = String(funloomUserId);
  if (externalUserId) hit.user.externalUserId = String(externalUserId);
  saveAccounts();
  return hit.user;
}

function funloomDisplayName(raw) {
  const cleaned = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!cleaned) return '';
  const direct = nicknameOf(cleaned);
  if (!direct.error) return direct.name;
  const compact = Array.from(cleaned).filter((ch) => /[\u4e00-\u9fa5A-Za-z0-9_]/.test(ch)).join('');
  const sliced = Array.from(compact).slice(0, 6).join('');
  const parsed = nicknameOf(sliced);
  return parsed.error ? '' : parsed.name;
}

function funloomAvatarValue(raw) {
  const value = String(raw || '').trim();
  if (!value || value.length > 500) return '';
  if (value.startsWith('data:image/')) {
    try {
      return sanitizeAvatar(value);
    } catch {
      return '';
    }
  }
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

function applyFunloomProfile(uid, profile = {}) {
  const hit = findUserByUid(uid);
  if (!hit) return null;
  const user = hit.user;
  const nextName = funloomDisplayName(profile.nickname);
  const avatar = String(profile.avatar || '').trim();
  if (!user.nameCustom && nextName && nextName !== user.name) {
    if (nicknameOwner(nextName, hit.key)) {
      console.warn(`[账号] ${user.id} 的 Funloom 昵称「${nextName}」已被占用，保留「${user.name}」`);
    } else {
      user.name = nextName;
      if (!avatar && !user.avatarCustom && (user.avatarDefault || !user.avatar)) {
        user.avatar = defaultAvatarForName(nextName);
        user.avatarDefault = true;
      }
    }
  }
  if (!user.avatarCustom) {
    const storedAvatar = funloomAvatarValue(avatar);
    if (storedAvatar) {
      user.avatar = storedAvatar;
      user.avatarDefault = false;
    } else if (avatar) {
      console.warn('[账号] Funloom 头像未能写入');
    }
  }
  saveAccounts();
  refreshAccountProfile(user);
  return user;
}

function resolveAccount(login) {
  const raw = String(login || '').trim();
  if (!raw) return { error: '请填账号名或昵称' };

  const byUsername = findUserByUsername(raw);
  if (byUsername) return byUsername;

  const wanted = raw.toLowerCase();
  const hits = Object.entries(accounts.users).filter(
    ([, user]) => String(user.name || '').trim().toLowerCase() === wanted,
  );
  if (hits.length === 1) return { key: hits[0][0], user: hits[0][1] };
  if (hits.length > 1) {
    return {
      error: `有 ${hits.length} 个账号的昵称都叫「${raw}」，请改用账号名登录`,
      reason: 'ambiguous',
    };
  }
  return { error: '没有这个账号或昵称，请先注册', reason: 'no-user' };
}

function issueToken(key) {
  const token = randomBytes(16).toString('hex'); // 32 位 hex，符合 TOKEN_PATTERN
  accounts.tokens[token] = key;
  return token;
}

function revokeTokensOfUser(key, keepToken = '') {
  let count = 0;
  for (const [token, k] of Object.entries(accounts.tokens)) {
    if (k !== key || token === keepToken) continue;
    delete accounts.tokens[token];
    count += 1;
  }
  return count;
}

const PASSWORD_HINT = '密码需要 4–64 个字符';

function passwordOf(raw) {
  const password = String(raw ?? '');
  if (password.length < 4 || password.length > 64) return { error: PASSWORD_HINT };
  if (/[\u0000-\u001f\u007f]/.test(password)) return { error: PASSWORD_HINT };
  return { password };
}

function hasPassword(user) {
  return !!(user && user.passwordHash);
}

function createUser(username, name, avatar = '', avatarDefault = false, passwordHash = '') {
  const key = usernameKey(username);
  const uid = accounts.nextUid++;
  const user = {
    uid,
    id: playerId(uid),
    name,
    username,
    color: '',
    createdAt: Date.now(),
    lastSeen: Date.now(),
    lastIp: '',
    premium: 0,
    starDisks: 0,
    avatar: String(avatar || ''),
    avatarDefault: !!avatarDefault,
    passwordHash: String(passwordHash || ''),
    tutorialDone: false,
    betaAccess: false,
  };
  accounts.users[key] = user;
  saveAccounts();
  console.log(`[账号] 注册新账号 ${user.id}「${username}」（昵称 ${name}）`);
  return user;
}

function sanitizeText(raw, maxLen) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, maxLen);
}

function sanitizeAvatar(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (value.length > MAX_AVATAR_LEN) throw new Error('avatar-too-large');
  if (!AVATAR_DATA_RE.test(value)) throw new Error('avatar-format');
  return value;
}

function escapeXmlText(value) {
  return String(value ?? '').replace(/[<>&"']/g, (ch) => {
    if (ch === '<') return '&lt;';
    if (ch === '>') return '&gt;';
    if (ch === '&') return '&amp;';
    if (ch === '"') return '&quot;';
    return '&apos;';
  });
}

function defaultAvatarForName(name) {
  const initial = Array.from(String(name || '玩家').trim())[0] || '玩';
  const palette = ['#3fe0c8', '#59a7ff', '#ff9f43', '#b78cff', '#ff6b9a', '#8ed05b'];
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  const bg = palette[hash % palette.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="${bg}"/>
  <circle cx="50" cy="42" r="24" fill="api.rgba(8,18,18,.45)"/>
  <path d="M16 100c4-24 17-37 34-37s30 13 34 37z" fill="api.rgba(8,18,18,.45)"/>
  <text x="50" y="57" text-anchor="middle" font-family="Microsoft YaHei, sans-serif"
    font-size="38" font-weight="700" fill="#eaf7f4">${escapeXmlText(initial)}</text>
</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

function openAccountSession(user, ip) {
  const key = usernameKey(user.username);
  user.lastSeen = Date.now();
  user.lastIp = ip || '';

  // 同一次点击会把登录请求打出两次。第二次若再作废凭证，大厅里那张刚发的凭证会失效，
  // 点进房间就会被当成未登录退回登录页。短时间内重复登录沿用刚发的凭证。
  const recent = recentLogins.get(key);
  if (recent && Date.now() - recent.at < 4000 && findAccount(recent.token)) {
    return recent.payload;
  }

  // 后登录顶掉前一个：先断掉在线旧会话，再把该账号所有旧 token 作废，最后发新凭证
  const online = state.players ? state.players.get(user.uid) : null;
  if (online) {
    send(online.ws, { t: 'toast', text: '该账号已在其他窗口登录，当前连接被替换' });
    try {
      online.ws.close(4001, 'replaced');
    } catch {
      /* ignore */
    }
    state.players.delete(user.uid);
  }
  const revoked = revokeTokensOfUser(key);
  const token = issueToken(key);
  flushAccounts();
  console.log(`[账号] ${user.id}「${user.username}」登录成功${revoked ? `，作废旧凭证 ${revoked} 张` : ''}`);

  const payload = {
    ok: true,
    token,
    uid: user.uid,
    id: user.id,
    username: user.username,
    name: user.name,
    avatar: user.avatar || '',
    tutorialOffer: typeof api.tutorialReady === 'function' ? api.tutorialReady(user) : false,
    passwordSet: hasPassword(user),
  };
  recentLogins.set(key, { token, at: Date.now(), payload });
  return payload;
}

function allowLogin() {
  const now = Date.now();
  if (now - loginWindow.start > 60 * 1000) {
    loginWindow.start = now;
    loginWindow.count = 1;
    return true;
  }
  loginWindow.count += 1;
  return loginWindow.count <= LOGIN_RATE_LIMIT;
}

function refreshAccountProfile(user) {
  if (!user) return;
  for (const room of rooms.values()) {
    const hasLive = room.state.players.has(user.uid);
    const hasProfile = room.state.roundProfiles.has(user.uid);
    if (!hasLive && !hasProfile) continue;
    inRoom(room, () => {
      const live = state.players.get(user.uid);
      if (live) {
        live.name = user.name;
        live.avatar = user.avatar || '';
      }
      const profile = state.roundProfiles.get(user.uid);
      if (profile) {
        profile.name = user.name;
        profile.avatar = user.avatar || '';
      }
      api.broadcastLobby();
      if (state.phase === 'playing' || state.phase === 'result') {
        api.broadcastResources();
        api.broadcastRelations();
        if (typeof api.broadcastNpcState === 'function') api.broadcastNpcState();
      }
    });
  }
}

async function handleLoginApi(req, res, url) {
  const ip = api.normalizeIp(req);

  if (url.pathname === '/api/account' && req.method === 'GET') {
    const token = url.searchParams.get('token') || '';
    const acc = findAccount(token);
    if (!acc) return sendJson(res, 401, { ok: false, error: '账号无效或不存在' });
    if (typeof api.ensureStarterGeneral === 'function') api.ensureStarterGeneral(acc.uid);
    return sendJson(res, 200, {
      ok: true,
      uid: acc.uid,
      id: acc.id,
      name: acc.name,
      nameOk: nicknameOk(acc.name),
      username: acc.username,
      avatar: acc.avatar || '',
      passwordSet: hasPassword(acc),
      funloomLinked: !!acc.funloomUserId,
      loginBanned: !!acc.loginBanned,
      premium: premiumOfUser(acc),
      starDisks: starDisksOfUser(acc),
      rank: typeof api.accountRank === 'function' ? api.accountRank(acc.uid) : null,
      tutorialOffer: typeof api.tutorialReady === 'function' ? api.tutorialReady(acc) : false,
    });
  }

  // 修改账号资料：昵称 / 头像。头像不传就保留原头像。
  if (url.pathname === '/api/account' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req, 96 * 1024);
      const token = String(body.token || url.searchParams.get('token') || '').trim();
      const acc = findAccount(token);
      if (!acc) return sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      const key = usernameKey(acc.username);
      const parsed = nicknameOf(body.name);
      if (parsed.error) return sendJson(res, 400, { ok: false, error: parsed.error });
      const name = parsed.name;
      if (nicknameOwner(name, key)) {
        return sendJson(res, 409, { ok: false, error: '这个昵称已经有人用了，换一个' });
      }
      let avatar = acc.avatar || '';
      let avatarDefault = !!acc.avatarDefault || avatar.startsWith('data:image/svg+xml');
      const nameChanged = name !== acc.name;
      if (Object.prototype.hasOwnProperty.call(body, 'avatar')) {
        const clean = sanitizeAvatar(body.avatar);
        if (!clean) return sendJson(res, 400, { ok: false, error: '请先上传一张头像图片' });
        avatar = clean;
        avatarDefault = false;
      } else if (nameChanged && (avatarDefault || !avatar)) {
        // 默认头像跟随昵称首字：只改昵称时重新生成，不影响用户自己上传的头像。
        avatar = defaultAvatarForName(name);
        avatarDefault = true;
      }
      if (Object.prototype.hasOwnProperty.call(body, 'titleId')) {
        if (typeof api.chooseRankTitle !== 'function') {
          return sendJson(res, 400, { ok: false, error: '保存失败' });
        }
        const nextTitle = api.chooseRankTitle(acc.uid, body.titleId, body.titleText);
        if (!nextTitle.ok) return sendJson(res, 400, { ok: false, error: nextTitle.error });
      }
      if (nameChanged) acc.nameCustom = true;
      if (Object.prototype.hasOwnProperty.call(body, 'avatar')) acc.avatarCustom = true;
      acc.name = name;
      acc.avatar = avatar;
      acc.avatarDefault = avatarDefault;
      delete acc.gender;
      acc.lastSeen = Date.now();
      acc.lastIp = ip;
      saveAccounts();
      refreshAccountProfile(acc);
      console.log(`[账号] ${acc.id}「${acc.username}」更新资料`);
      return sendJson(res, 200, {
        ok: true,
        id: acc.id,
        username: acc.username,
        name: acc.name,
        avatar: acc.avatar || '',
        passwordSet: hasPassword(acc),
        rank: typeof api.accountRank === 'function' ? api.accountRank(acc.uid) : null,
      });
    } catch (err) {
      if (err.message === 'avatar-too-large') {
        return sendJson(res, 413, { ok: false, error: '头像图片太大了，请换一张小一点的' });
      }
      if (err.message === 'avatar-format') {
        return sendJson(res, 400, { ok: false, error: '头像格式不支持，请上传 PNG / JPG / WebP' });
      }
      const code = err.message === 'too-large' ? 413 : 400;
      return sendJson(res, code, { ok: false, error: err.message === 'bad-json' ? '请求体不是合法 JSON' : '保存失败' });
    }
  }

  // 注册：账号名 + 昵称 + 登录密码
  if (url.pathname === '/api/register' && req.method === 'POST') {
    if (!allowLogin()) return sendJson(res, 429, { ok: false, error: '操作过于频繁，请稍后再试' });
    try {
      const body = await readJsonBody(req, 96 * 1024);
      const username = String(body.username ?? '').trim();
      const parsed = nicknameOf(body.name);
      const password = passwordOf(body.password);
      const avatar = sanitizeAvatar(body.avatar);
      if (!USERNAME_PATTERN.test(username)) {
        return sendJson(res, 400, { ok: false, error: '账号名需要 2–16 位中文、字母、数字、下划线或短横线' });
      }
      if (parsed.error) return sendJson(res, 400, { ok: false, error: parsed.error });
      if (password.error) return sendJson(res, 400, { ok: false, error: password.error });
      if (Object.prototype.hasOwnProperty.call(body, 'password2') && String(body.password2) !== password.password) {
        return sendJson(res, 400, { ok: false, error: '两次输入的密码不一致' });
      }
      const name = parsed.name;
      if (findUserByUsername(username)) {
        return sendJson(res, 409, { ok: false, error: '这个账号名已经有人用了，换一个' });
      }
      if (nicknameOwner(name)) {
        return sendJson(res, 409, { ok: false, error: '这个昵称已经有人用了，换一个' });
      }
      const generatedAvatar = avatar ? '' : defaultAvatarForName(name);
      const user = createUser(username, name, avatar || generatedAvatar, !avatar, hashPassword(password.password));
      user.lastIp = ip;
      if (typeof api.ensureStarterGeneral === 'function') api.ensureStarterGeneral(user.uid);
      const token = issueToken(usernameKey(username));
      flushAccounts();
      return sendJson(res, 200, {
        ok: true,
        token,
        uid: user.uid,
        id: user.id,
        username: user.username,
        name: user.name,
        avatar: user.avatar,
        passwordSet: true,
      });
    } catch (err) {
      if (err.message === 'avatar-too-large') {
        return sendJson(res, 413, { ok: false, error: '头像图片太大了，请换一张小一点的' });
      }
      if (err.message === 'avatar-format') {
        return sendJson(res, 400, { ok: false, error: '头像格式不支持，请上传 PNG / JPG / WebP' });
      }
      const code = err.message === 'too-large' ? 413 : 400;
      return sendJson(res, code, { ok: false, error: err.message === 'bad-json' ? '请求体不是合法 JSON' : '注册失败' });
    }
  }

  // 无密码的旧账号：设置登录密码。成功后作废全部凭证，客户端回到登录页用新密码再登。
  if (url.pathname === '/api/account/password' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req, 16 * 1024);
      const token = String(body.token || '').trim();
      const acc = findAccount(token);
      if (!acc) return sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      if (hasPassword(acc)) return sendJson(res, 400, { ok: false, error: '这个账号已经有登录密码' });
      const password = passwordOf(body.password);
      if (password.error) return sendJson(res, 400, { ok: false, error: password.error });
      if (String(body.password2 ?? '') !== password.password) {
        return sendJson(res, 400, { ok: false, error: '两次输入的密码不一致' });
      }
      const key = usernameKey(acc.username);
      acc.passwordHash = hashPassword(password.password);
      acc.lastSeen = Date.now();
      recentLogins.delete(key);
      revokeTokensOfUser(key);
      flushAccounts();
      console.log(`[账号] ${acc.id}「${acc.username}」已设置登录密码`);
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      const code = err.message === 'too-large' ? 413 : 400;
      return sendJson(res, code, { ok: false, error: err.message === 'bad-json' ? '请求体不是合法 JSON' : '保存失败' });
    }
  }

  // 登录：账号名或昵称，加上密码。没有密码的旧账号仍可先进入大厅，随后必须设置密码。
  // 成功后作废该账号此前所有凭证，并踢掉在线旧会话 —— 一个账号只保留最新一个会话。
  if (url.pathname === '/api/login' && req.method === 'POST') {
    if (!allowLogin()) return sendJson(res, 429, { ok: false, error: '操作过于频繁，请稍后再试' });

    try {
      const body = await readJsonBody(req, 64 * 1024);
      const account = String(body.account ?? body.username ?? body.name ?? '').trim();
      if (!account) return sendJson(res, 400, { ok: false, error: '请填账号名或昵称' });

      const found = resolveAccount(account);
      if (!found.key) {
        return sendJson(res, found.reason === 'ambiguous' ? 409 : 404, {
          ok: false,
          error: found.error,
          reason: found.reason || 'no-user',
        });
      }
      const { user } = found;
      if (user.funloomUserId) {
        return sendJson(res, 403, {
          ok: false,
          error: '这个账号请使用 Funloom 登录',
          reason: 'funloom',
        });
      }
      const password = String(body.password ?? '');
      if (hasPassword(user)) {
        if (!password) return sendJson(res, 401, { ok: false, error: '请填写登录密码', reason: 'bad-password' });
        if (!passwordMatches(password, user.passwordHash)) {
          return sendJson(res, 401, { ok: false, error: '密码不正确', reason: 'bad-password' });
        }
      }
      if (user.loginBanned) {
        return sendJson(res, 403, { ok: false, error: '该账号已被禁止登录', reason: 'login-banned' });
      }

      return sendJson(res, 200, openAccountSession(user, ip));
    } catch (err) {
      const code = err.message === 'too-large' ? 413 : 400;
      return sendJson(res, code, { ok: false, error: err.message === 'bad-json' ? '请求体不是合法 JSON' : '登录失败' });
    }
  }

  return sendJson(res, 404, { ok: false, error: '未知接口' });
}

function sendPremiumNow(uid) {
  const online = state.players.get(uid);
  if (online) send(online.ws, { t: 'premium', premium: premiumOfUid(uid) });
}

const accounts = loadAccounts();
/** 同一账号刚发出的登录结果。重复提交时复用，避免把大厅正在用的凭证作废。 */
const recentLogins = new Map();

let saveTimer = null;

publishBinding('accounts', () => accounts, () => { throw new Error('accounts is not reassigned'); });
publishBinding('saveTimer', () => saveTimer, (value) => { saveTimer = value; });

/* BEGIN API */
Object.assign(api, {
  usernameKey,
  loadAccounts,
  saveAccounts,
  playerId,
  premiumOfUser,
  starDisksOfUser,
  findUserByUid,
  premiumOfUid,
  starDisksOfUid,
  defaultName,
  isAccountToken,
  findAccount,
  accountBrief,
  findUserByUsername,
  findUserByFunloomId,
  findUserByExternalUserId,
  reserveFunloomAccount,
  createFunloomUser,
  bindFunloomIdentity,
  applyFunloomProfile,
  openAccountSession,
  resolveAccount,
  issueToken,
  revokeTokensOfUser,
  createUser,
  sanitizeText,
  sanitizeAvatar,
  escapeXmlText,
  defaultAvatarForName,
  allowLogin,
  refreshAccountProfile,
  handleLoginApi,
  sendPremiumNow,
  handleHttp,
});
/* END API */

export const wsHandlers = {};
export const httpClaims = [
  { method: 'POST', pathname: '/api/login' },
  { method: 'POST', pathname: '/api/register' },
  { method: 'GET', pathname: '/api/account' },
  { method: 'POST', pathname: '/api/account' },
  { method: 'POST', pathname: '/api/account/password' },
  { method: 'GET', pathname: '/api/avatar' },
];

function sendMirroredAvatar(res, raw) {
  loadMirroredAvatar(raw, { cacheDir: AVATAR_CACHE_DIR })
    .then((hit) => {
      if (!hit) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': hit.type,
        'Cache-Control': 'public, max-age=86400',
        'Content-Length': hit.body.length,
      });
      res.end(hit.body);
    })
    .catch((err) => {
      console.warn(`[头像] 未能下载：${err.message}`);
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Bad Gateway');
      }
    });
}

export function handleHttp(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/avatar') {
    sendMirroredAvatar(res, url.searchParams.get('url') || '');
    return true;
  }
  if (
    url.pathname === '/api/login'
    || url.pathname === '/api/register'
    || url.pathname === '/api/account'
    || url.pathname === '/api/account/password'
  ) {
    handleLoginApi(req, res, url);
    return true;
  }
  return false;
}
