/**
 * 局域网 Web 游戏 · 服务端骨架（多房间 · 账号化登录 · 玩家自建房）
 *
 * 一个 Node.js 进程同时做两件事：
 *   1) HTTP 静态托管 client/ 目录（浏览器直接访问 http://<局域网IP>:3000）
 *   2) 在同一个端口上挂 WebSocket，玩家之间/玩家与服务端实时通信
 *
 * 身份规则（账号化）：
 *   - 登录页把账号名/昵称换成一张一次性凭证（token），存在 localStorage，连接时带上
 *   - 服务端把 token 绑定到固定账号（ID、昵称），账号存盘在 SQLite
 *   - 同一个账号只保留最新一个会话：新登录/新连接会顶掉旧连接，并作废旧 token（close code 4001）
 *   - 不与 IP 关联：同一台设备/同一个网络可以登录多个账号，各占一个座位
 *
 * 房间规则：
 *   - 管理后台创建的房间：固定座位数，坐满且全部准备 → 自动倒计时开局，没有房主
 *   - 玩家自建房：1–12 人，创建者为房主；房主可踢人，并可在「当前在座玩家全部准备」后手动开始
 *   - 房主在大厅/倒计时阶段离开 → 房间立即解散
 *   - 房主在对局中退出 → 本局继续；结算时由胜利方接管，多名同胜时由领主当房主，倒计时结束后回到房间。原房主不再占着这间房，可以另开新房间
 *   - 同一账号同时只能有一间尚未交由系统托管的自建房
 *   - 坐满后拒绝新连接：close code 4002，不设候补队列
 *
 * 玩法本身（对局内的规则与状态广播）在 [扩展点] 处继续写。
 *
 * 启动：npm start
 * 参数：--port 3000  --host 0.0.0.0
 */

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { collectLanHosts, ensureLanHttpsCert, findOpenSsl, HTTPS_PORT, installLanCaCert } from './lanHttps.js';
// HTTPS 端口固定 3443，和 HTTP 3000 分开。
import { createdLevelNumbers, ensureLevelMarkers, normalizeDecorGrid } from '../client/js/decor.js';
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
} from './db/index.js';
import { factionRootFrom, hegemonyWinnerFromOwners } from './hegemony.js';
import { attackFrontTouches, citiesTouch, fieldActionAllowed } from './attackTarget.js';
import { defaultNpcCatalog, adoptPortraitCatalog, normalizeNpcCatalog, publicNpc, portraitOf, portraitChoices, assignChildPortrait, NPC_DRAW_COUNT, NPC_OWN_MAX, unpackNpcStore, packNpcStore, rollOffspring, clampProgressDays, clampBreedLimit, clampActionCost, emptyActionCost, DEFAULT_BREED_DAYS, DEFAULT_GROWTH_DAYS, DEFAULT_BREED_LIMIT } from './npc.js';
import { offerAllowsVassal, secondaryCityIds } from './vassalCapture.js';
import { planSeizeGarrisonByMarch } from './seizeGarrison.js';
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
} from './battleArrival.js';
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
} from './config-defaults.js';
import { buildingProduction, cityOutputAfterDecay, scaleCountByFactor, withCityDailyFloor } from './production.js';
import { mergeHttpClaims, mergeWsHandlers } from './registry.js';
import * as accounts from './features/accounts.js';
import * as replay from './features/replay.js';
import * as funloom from './features/funloom.js';
import * as chat from './features/chat.js';
import * as shop from './features/shop.js';
import * as trade from './features/trade.js';
import * as schemes from './features/schemes.js';
import * as fortresses from './features/fortresses.js';
import * as estates from './features/estates.js';
import * as buildings from './features/buildings.js';
import * as transport from './features/transport.js';
import * as people from './features/people.js';
import * as resources from './features/resources.js';
import * as cities from './features/cities.js';
import * as marches from './features/marches.js';
import * as factions from './features/factions.js';
import * as relief from './features/relief.js';
import * as roomsFeature from './features/rooms.js';
import * as leaderboard from './features/leaderboard.js';
import * as rank from './features/rank.js';
import * as matchmaking from './features/matchmaking.js';
import * as generals from './features/generals.js';
import * as lords from './features/lords.js';
import * as drawRates from './features/drawRates.js';
import * as bots from './features/bots.js';
import * as achievements from './features/achievements.js';
import * as friends from './features/friends.js';
import * as tutorial from './features/tutorial.js';
import * as guide from './features/guide.js';
import * as workshop from './features/workshop.js';
import * as cityIcons from './features/cityIcons.js';
import * as troopIcons from './features/troopIcons.js';
import * as avatarFrames from './features/avatarFrames.js';
import * as admin from './features/admin.js';
import * as versionFeature from './features/version.js';
import {
  api, state, rooms, roomDrafts, ruleSets, sessions, roomContext, gate,
  currentRoom, currentRoomId, inRoom, forEachRoom, send, broadcast, sendJson, readJsonBody,
  createRoomState, publishBinding,
} from './runtime.js';

export const wsHandlers = mergeWsHandlers([
  accounts.wsHandlers, replay.wsHandlers, funloom.wsHandlers, chat.wsHandlers, shop.wsHandlers, trade.wsHandlers, schemes.wsHandlers, fortresses.wsHandlers, estates.wsHandlers,
  buildings.wsHandlers, transport.wsHandlers, people.wsHandlers, resources.wsHandlers, cities.wsHandlers,
  marches.wsHandlers, factions.wsHandlers, relief.wsHandlers, roomsFeature.wsHandlers, leaderboard.wsHandlers, rank.wsHandlers, matchmaking.wsHandlers, generals.wsHandlers, lords.wsHandlers, drawRates.wsHandlers, bots.wsHandlers, achievements.wsHandlers, friends.wsHandlers, tutorial.wsHandlers, guide.wsHandlers, workshop.wsHandlers, admin.wsHandlers,
]);

export const httpClaims = mergeHttpClaims([
  accounts.httpClaims,
  replay.httpClaims,
  funloom.httpClaims,
  roomsFeature.httpClaims,
  leaderboard.httpClaims,
  rank.httpClaims,
  matchmaking.httpClaims,
  generals.httpClaims,
  lords.httpClaims,
  drawRates.httpClaims,
  bots.httpClaims,
  achievements.httpClaims,
  cityIcons.httpClaims,
  troopIcons.httpClaims,
  avatarFrames.httpClaims,
  shop.httpClaims,
  tutorial.httpClaims,
  guide.httpClaims,
  workshop.httpClaims,
  versionFeature.httpClaims,
  admin.httpClaims,
  [{ method: 'GET', pathname: '/api/health' }],
]);

export { mergeWsHandlers };

api.wsHandlers = wsHandlers;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = path.resolve(__dirname, '..', 'client');

/* ------------------------------------------------------------------ */
/* 配置                                                                */
/* ------------------------------------------------------------------ */

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        out[key] = next;
        i++;
      } else {
        out[key] = true;
      }
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const PORT = Number(args.port || process.env.PORT || 3000);
const HOST = args.host || process.env.HOST || '0.0.0.0';






// 势力颜色：座位上每个玩家选一个，同一房间内不允许重复


// 每种势力颜色配一个固定徽章符号：颜色不重复，徽章也就不重复。
// 附庸显示宗主这一套「颜色 + 符号」，解除关系后重新按自己的颜色取回默认徽章。






/** 沿宗主链找到最上层的势力，附庸和宗主共用同一个徽章 */




/* ------------------------------------------------------------------ */
/* 后台配置与地图                                                      */
/* ------------------------------------------------------------------ */

// 地图格子：每格只属于一座城（或空地）。字符表 0-9a-z 是城池下标（对应 map.cities 的顺序），"." 表示空地
// 一格 = 一个六边形（尖顶 / 奇数行右移半格），几何在 client/js/hex.js，服务端只负责存取
// 不再有草地/森林/沙地/水域/岩石地形
// 地图格子编码：每格占 2 个字符的十六进制下标（00-ff），空地记为 ".."。
// 旧版单字符 0-9a-z 格式在加载时由 normalizeGrid 一次性转换；城下标 0-35 与旧字符一一对应。



 // 双位十六进制可表示 00-ff，一张地图最多 256 座城

/** 城下标 → 格子编码（双位十六进制）；越界返回空串 */


/** 格子编码 → 城下标；空地 / 非法编码返回 -1 */


/** 取某行第 x 格的编码串（双字符定长） */


/** 旧版单字符 → 城下标（仅用于识别旧地图） */


// 兼容旧调用名









/**
 * 兼容旧数据的等级列表归一化：只保留合法等级。
 * 新规则下等级固定在地图城池上，count 字段仅用于读取旧规则，不再参与分配。
 */


/** 地图实际出现的固定等级（不再由规则随机分配） */


/**
 * 游戏规则里的城池等级默认值：{ level, troops, buildings:[{id,count}] }。
 * 等级由地图上的每座城固定决定，这里只配置该等级城池开局给多少兵、带哪些建筑。
 * count 字段仅保留给旧规则兼容，不再参与分配。
 */


/**
 * 归一化城池：每座城最多一个核心点，且核心点必须落在自己城池的领地里。
 * 同时按城池新下标重写 grid（被丢弃的城池，其格子回落成空地）。
 */


/** 每座城至少有一个领地格与另一座城的领地相邻（六边形 6 邻格） */

// 地图尺寸不再设下限上限约束（编辑器是无限画布，保存时按领地外缘裁切）；这里只留一个防呆上限




















/* ------------------------------------------------------------------ */
/* 建筑（管理后台可改的参数：田地 / 坊市 / 兵营 / 幕府）                */
/* ------------------------------------------------------------------ */

// 老 id 迁移：细作 → 幕府


// 建筑参数的默认值在 api.config-defaults.js（只读）；这里只做读库与归一化


/** 规则里的建筑配置：固定四种建筑；缺省项沿用当前模板 / 默认值 */









/** 当前房间的运行时配置；没有房间上下文时退回模板 */


/** 当前房间的建筑参数；每个房间创建时从模板复制，之后互不影响 */




// 下发给客户端的建筑表：只带已开放的建筑





// 默认值只读；地图不进入规则配置，房间创建时必须显式选择地图







/* 计谋：把计谋参数写成服务器上的引用清单，供幕府技能核对 */






/** 每个房间的计谋引用清单：server/data/rooms/<房间 id>/shogunate-schemes.json */

/* ------------------------------------------------------------------ */
/* 商店（全房间共用一份配置：价格/上架/开关，改动即时生效不用重启）        */
/* ------------------------------------------------------------------ */


// 全服商店：所有房间读这一份；新建房间时仍复制进 runtime.shop，便于房间存档对齐








/** 旧档把抽卡消耗和家族进度存在 NPC 名单里。缺这些字段时，用当时的名单配置补上。 */


/** 归一化后的配置总会带上默认值，所以只在原始存档缺字段时，才用 NPC 名单里的旧值覆盖。 */

// 全服广播（跨房间）：账号元宝到账这类全局消息用


/** 房间正在使用的商店。后台保存前各房间可以不同；保存后会被写成同一份。 */








// 旧的全服商店记录没有价格。后台表单先显示正在对局的房间，避免一打开就把默认价写进所有房间。






// 把全服商店抄进每个房间的运行时，避免房间存档里还留着旧的按房间配置


// 后台保存商店：更新全服配置 → 写入每个房间 → 落库 → 广播给所有房间


// 定时开关：每 10 秒检查一次。保存成全服配置之后，各房间副本一致，会一起切换。







/* ------------------------------------------------------------------ */
/* 账号持久化                                                          */
/* ------------------------------------------------------------------ */










// 写库沿用原来的 300ms 防抖：登录/连接/选色这类高频改动合并成一次事务




/* ------------------------------------------------------------------ */
/* 元宝（账号级余额，跨对局保留）                                        */
/* ------------------------------------------------------------------ */











// 账号名 → { key, user }；账号名大小写不敏感


// 登录标识可以是账号名，也可以是昵称：先按账号名找，找不到再按昵称找


// 给账号发一张新凭证（调用前先 revokeTokensOfUser，保证一个账号只有一张有效凭证）






/* ------------------------------------------------------------------ */
/* 运行状态（多房间）                                                   */
/* ------------------------------------------------------------------ */

// 每个房间一份独立的对局状态；具体实现见 createRoomState()




/** 计谋冷却在创建房间时固定：运行时更新只保留原值 */




/** 创建（或找回）房间；持久化在 SQLite 的 rooms scope */


/** 配置摘要：后台「选择配置」列表和预览用 */












/** 用「游戏规则」拼出创建房间的完整快照；地图与等级默认值都随规则一起固定。运行时配置沿用当前模板 */


/** 地图可作为开局主城的 1 级城数量：玩家/后台建房的人数上限只看它，规则不再保存座位数 */


/** 这套规则最多能坐多少人：只看地图 1 级城数量，最终不超过 12 个房间座位 */


/** 把后台排程的新规则套用到房间：进入倒计时/开局前调用；只替换固定快照，不动在线玩家 */










/**
 * 解散玩家自建房间：所有在房间里的玩家都收到提示并回到大厅选房。
 * 关闭码 4004 会让客户端停止重连并重新选择房间；reason 用来区分“房主离开”与“房间不存在”。
 */


/**
 * 房主在对局中退出：对局继续。
 * 结算时由胜利方接管房间；胜方有多人时由领主当房主。倒计时结束后回到房间，不解散。
 */


/** 结算时把空出来的房主交给胜利方。多名同胜时领主优先；领主不在房间里再交给仍在房间的同胜玩家。 */


/** 找出该账号尚未结束、且仍由本人当房主的自建房间（系统托管中的房间不再占用名额） */


/** 房间列表持久化（静态信息 + 固定快照 + 运行时配置；对局状态仍不入库） */


/** 把房间当前状态压成后台用的一行摘要（必须在房间上下文里调用） */


// 启动时只恢复已保存的房间。没有房间就保持空列表，等玩家或后台再创建。
{
  const stored = dbLoadRooms();
  if (Array.isArray(stored) && stored.length) {
    for (const item of stored) {
      if (!item || !item.id) continue;
      api.copyMissingNpcProgress(item.fixed);
      if (item.pendingRule) api.copyMissingNpcProgress(item.pendingRule.fixed);
      api.addRoom(item.name || api.config.applied.roomName, {
        id: item.id,
        createdAt: item.createdAt,
        fixed: item.fixed,
        fixedMap: item.fixedMap,
        cityLevels: item.cityLevels,
        runtime: item.runtime,
        ruleId: item.ruleId,
        ruleLabel: item.ruleLabel,
        pendingRule: item.pendingRule || null,
        mode: item.mode,
        listed: item.listed,
        playerCreated: item.playerCreated === true,
        hostUid: item.hostUid ?? null,
        hostName: item.hostName || '',
        startManual: item.startManual === true,
        dissolveAfterRound: item.dissolveAfterRound === true,
        systemHosted: item.systemHosted === true,
        origin: item.origin === 'ranked' ? 'ranked' : (item.origin === 'match' ? 'match' : ''),
        matchRoster: Array.isArray(item.matchRoster) ? item.matchRoster : [],
        closedSeats: Array.isArray(item.closedSeats) ? item.closedSeats : [],
        code: item.code || '',
      });
      const room = rooms.get(item.id);
      if (room) room.name = String(item.name || api.config.applied.roomName).trim().slice(0, 12) || room.name;
    }
    // 让 gate.nextRoomSeq 跳过已用编号
    for (const id of rooms.keys()) {
      const m = /^room-(\d+)$/.exec(id);
      if (m) gate.nextRoomSeq = Math.max(gate.nextRoomSeq, Number(m[1]) + 1);
    }
    api.saveRoomsConfig();
  }
  for (const room of rooms.values()) api.writeRoomSchemeProfile(room);
  const firstRoom = rooms.values().next().value;
  gate.fallbackState = firstRoom ? firstRoom.state : null;
}

// 启动时恢复「已保存的房间配置」草稿；它们只存在后台，不生成房间
{
  const stored = dbLoadRoomDrafts();
  roomDrafts.length = 0;
  let npcProgressCopied = false;
  if (Array.isArray(stored)) {
    for (const item of stored) {
      if (!item || !item.id || !item.name) continue;
      if (api.copyMissingNpcProgress(item.fixed)) npcProgressCopied = true;
      roomDrafts.push({
        id: String(item.id),
        name: String(item.name).trim().slice(0, 12),
        createdAt: Number(item.createdAt) || Date.now(),
        sourceLabel: String(item.sourceLabel || '当前规则模板'),
        ruleId: String(item.ruleId || 'template'),
        ruleLabel: String(item.ruleLabel || '当前规则模板'),
        mapId: String(item.mapId || ''),
        mapLabel: String(item.mapLabel || ''),
        mode: String(item.mode || '') === 'hegemony' ? 'hegemony' : 'endless',
        publishedRoomId: String(item.publishedRoomId || ''),
        fixed: item.fixed,
        fixedMap: item.fixedMap,
        cityLevels: item.cityLevels,
        runtime: item.runtime,
      });
      const m = /^room-draft-(\d+)$/.exec(item.id);
      if (m) gate.nextRoomDraftSeq = Math.max(gate.nextRoomDraftSeq, Number(m[1]) + 1);
    }
  }

  // 旧数据兼容：已保存房间没有发布关联时，按同名房间找回；同时补房间的规则来源
  let draftsChanged = false;
  let roomsChanged = false;
  for (const draft of roomDrafts) {
    let linked = draft.publishedRoomId ? rooms.get(draft.publishedRoomId) : null;
    if (!linked) {
      linked = [...rooms.values()].find((room) => room.name === draft.name) || null;
      if (linked) {
        draft.publishedRoomId = linked.id;
        draftsChanged = true;
      }
    }
    if (linked) {
      if (!linked.ruleId || linked.ruleId === 'template') {
        linked.ruleId = draft.ruleId || 'template';
        linked.ruleLabel = draft.ruleLabel || '当前规则模板';
        roomsChanged = true;
      }
    }
  }
  if (draftsChanged || npcProgressCopied) api.saveRoomDraftsConfig();
  if (roomsChanged) api.saveRoomsConfig();
}

// 启动时恢复「已保存的游戏规则」；创建房间时按规则 + 地图生成房间配置
{
  const stored = dbLoadRuleSets();
  ruleSets.length = 0;
  let migrated = false;
  let npcProgressCopied = false;
  if (Array.isArray(stored)) {
    for (const item of stored) {
      if (!item || !item.id || !item.name) continue;
      // 旧规则没有地图：迁移到当前第一张地图，保持这些规则仍可用于创建房间
      const legacyMap = api.maps[0] || null;
      const mapId = String(item.mapId || (legacyMap ? legacyMap.id : ''));
      const map = api.maps.find((m) => m.id === mapId) || legacyMap;
      if (!item.mapId && legacyMap) migrated = true;
      const fixed = item.fixed;
      if (api.copyMissingNpcProgress(fixed)) npcProgressCopied = true;
      ruleSets.push({
        id: String(item.id),
        name: String(item.name).trim().slice(0, 12),
        createdAt: Number(item.createdAt) || Date.now(),
        fixed,
        mapId: map ? map.id : '',
        cityLevels: api.normalizeCityLevelDefaults(
          Array.isArray(item.cityLevels) ? item.cityLevels : [],
          api.normalizeCityLevels(map && map.levels),
          fixed && fixed.startTroops,
        ),
        // 旧规则没有建筑配置：按当前建筑模板补齐，保持原有创建房间的行为
        buildings: api.normalizeRuleBuildings(item.buildings),
        match: item.match && typeof item.match === 'object' ? item.match : null,
        hiddenFromPlayers: item.hiddenFromPlayers === true,
      });
      const m = /^rule-set-(\d+)$/.exec(item.id);
      if (m) gate.nextRuleSetSeq = Math.max(gate.nextRuleSetSeq, Number(m[1]) + 1);
    }
  }
  if (migrated || npcProgressCopied) api.saveRuleSetsConfig();
  if (migrated) {
    console.log(`[后台] 已把未绑定地图的旧游戏规则迁移到地图「${api.maps[0].name}」`);
  }
  if (npcProgressCopied) {
    console.log('[后台] 已把 NPC 名单里的抽卡消耗、繁衍天数、繁衍次数、成长天数写入已保存的游戏规则');
  }
}



// 大厅玩家列表的先后顺序：有座位的按座位号，候补的按进场顺序排在后面

































// 「进入游戏」推送：只发给本局玩家（开局时已准备、非候补的人），客户端收到这条才进对局。
// rejoin 为真表示断线重连补发，客户端不再弹城池分配窗。





// 已准备的本局候选人：有座位 + 已准备（候补不在其中）


// 开始标准：座位全部坐满，且所有在座玩家都已准备（等价于已准备人数 = 座位数）


/* ------------------------------------------------------------------ */
/* 城池分配（进入倒计时时随机发牌：一人一座，互不重复）                  */
/* ------------------------------------------------------------------ */



// 1 级城参与倒计时分配；2 级以上为默认中立空城，不进入分配池






/** 同一张地图正在被房间使用、且尺寸没变时，把地形写进对局快照并推给客户端。 */






/** 未被玩家分配的 1 级城：使用规则里独立的「无主城池」配置 */




// 每局开始时按地图固定等级初始化：玩家占有的 1 级城保留；
// 所有没有玩家归属的城都是中立城，其中 1 级城使用「无主城池」配置，2 级以上使用对应等级配置。






/** 攻下无主城：归属转到攻方，守军建筑一并转成本城建筑，新城的收益按副城统一衰减重新计算 */


/** 把本局玩家资料里的城池列表与当前归属同步 */


/** 解除某人的全部直接附庸；附庸保留自己的城池，成为独立势力（下级附庸仍挂在附庸名下） */


/** 地图上的最高等级与全部最高等级城；争霸胜负看这些城是否被同一势力占完（附庸的城算宗主） */


/** 争霸模式胜利判定：同一名未退出玩家占完所有最高等级城。附庸及其下级占领的城算该宗主占领 */


/** 退出时把玩家账面上的钱粮兵按城池数量均分；除不尽的零头留给主城 */


/**
 * 争霸模式只剩一名活跃玩家时弹「继续争霸 / 登基」。
 * 只有玩家主动退出导致人数降到 1 时才设置标记，避免开局单人房立刻弹窗。
 */




/** 退出争霸后无主化：城池归属解除，已完成建筑、钱粮兵留在城里。
 * 建筑进入 neutralCities.buildings，之后被攻下时随城转给攻方。
 */




// Fisher-Yates 洗牌，保证随机且不重复发同一座城


// 把一座城挂到玩家名下；主城只在玩家还没有主城时才设置




/** 放弃一座自己的城：解除归属，钱粮兵和已建成建筑留在城里，成为无主城。 */


/** 把一座副城升为主城。没有城池归属的建筑仍留在原来的主城。 */










// 倒计时开始时调用：只有地图上固定的 1 级城进入分配池，随机分给「已准备的本局玩家」。
// 2 级以上的城位置和等级都固定，不参与随机分配；未分到玩家的 1 级城按无主城池处理。


// 开局前补齐：倒计时期间玩家若有进出，缺城的人从还没分出去的1级城里补一座




/** 当前主城：仍归本人的 homeCityId。新一局开局城会写入它；被剥夺后为空，分封时改成新领地。 */


// 按权威归属表反查某个玩家拥有的城池；重连/快照恢复时即使玩家对象上的
// cityId/cityIds 丢失，也能从 cityOwners 找回，避免“进房间后城池全丢”。


/* ------------------------ 每城钱粮兵库存 ------------------------ */



/** 库存写入时记下城池。刷新时只序列化这些城，不再把每个玩家的城池都转成字符串。 */


/** 某座城的库存账本；不存在时补一个全 0 账本 */


/** 下发给客户端的单城库存（避免把内部对象引用直接暴露出去） */


/** 某座城当前库存兵力 */


/** 部队是从哪座城派出来的。旧行军没有记下城池时，用出发核心格反查。 */


/** 按投入比例把一方剩余兵力分给各支部队，最后一支拿走余数，避免合计少 1 */










/** 这支部队此刻还活着的兵。交战中按投入比例取它自己的那一份，不把援军算进发起者。 */




/** 交战折损写回各支部队自己的剩余兵力，城池守军仍只改被打的那一座城 */


/**
 * 城池卡片上的兵：城里库存加上从这座城派出、还没损耗的部队。
 * 出兵只是把兵记到部队上，卡片数字不变；交战折损、粮耗裁兵才会下降。
 */


/** 这座城正在进行的城池战。野外遭遇不算。 */


/**
 * 把兵力补进正在交战的守军。新兵算这座城自己的守军，按补兵后的兵力重新计折损。
 * 守军或攻方已经归零时不再加入，返回 false。
 */


/** 返程抵达时把剩余兵力还给派出它的那座城；这座城正在交战时，这些兵加入守军 */


/** 占领选择还没结束时，记下这支攻方部队回到了哪座城，方便之后把留守兵划出来 */


/** 还能转入新城的兵力：只算攻方自己主城、副城派出且还停在城下的部队。征召和援军不算。 */




/** 按每支部队填写的留守数扣兵。先核对每支都还在，再一起扣除。 */




/** 已就绪或超时领命、尚未随军出发的征召兵力。这些兵还在城里，但不能被该玩家自己再用。 */


/** 扣掉已征召兵力后，这座城还能被玩家自己派出的兵 */


/** 把某座城的兵力设成指定值；交战只改被打的那一座，不动玩家其他城 */


/** 某座城招兵冷却的结束天数（已过期或没在冷却时返回 0） */


/** 某座源城运输冷却的结束时刻（毫秒时间戳；已过期或没在冷却时返回 0） */


/**
 * 恢复冷却表（cityId -> 结束天数）。
 * 旧快照里存的是毫秒时间戳（约 1.7e12），按量级识别后换算成「剩余天数 + 当前天」；
 * 新口径直接存天数，只保留还没到期的项。
 */


/**
 * 恢复运输冷却（cityId -> 结束时刻的毫秒时间戳）。
 * 新口径直接存时间戳。旧快照里存的是游戏内结束天数，按剩余天数换算成从现在起的毫秒。
 */


/** 直接增减某座城的库存；负值不会把库存减到 0 以下 */


/** 玩家当前所有城池的库存合计（玩家总资源 = 各城库存之和） */


/** 玩家当前所有行军/驻军部队：兵力只是离开城池，不应从玩家总兵力中消失 */


/** 正在交战中的部队 id：交战期间兵力由战斗结算接管，清扫时要跳过 */


/**
 * 兜底清扫兵力为 0 的残留部队。
 * 粮耗裁兵、快照恢复等路径可能只把兵力置 0 而留下部队记录，这些记录会继续被画到地图上
 * （“士兵贴图仍在、兵力为 0”）。交战中部队跳过，交给 finishBattle / beginReturn 处理。
 */


/** 玩家城池的库存分配顺序：主城优先，其余按取得顺序 */


/**
 * 给玩家总账增减某项资源。钱粮兵会落到具体城池库存上：
 * - 增加时优先进入主城；
 * - 扣减时按主城、副城顺序依次扣，扣不出的部分按 0 处理（调用方应先校验余额）。
 */


/** 直接把某项玩家总资源设成目标值（内部转成对城池库存的增减） */


/** 玩家资源对象：money/food/troops 映射到各城库存总和，honor 仍按玩家记 */


/** 把玩家各城库存合计同步到界面/旧逻辑使用的总账对象 */



// 玩家当前拥有的城池列表；顺序就是取得顺序，收益系数按这个顺序算第几座城


// 本局玩家的基础信息：id / 昵称 / 颜色 / 座位 / 城池 / 当前资源（服务端权威）


/** 本局参与者的资料（玩家离线/退出后仍能从 roundProfiles 取到） */


/** 本局参与者对象：在线给真实玩家对象，离线给快照对象（产出/资源/城池都按 uid 取） */


/** 本局所有参与者（含离线/已退出但房间仍在的人） */


/** 仍在局内的参与者（主动退出本局的人不算，用于「一方独存」判定） */




/* ------------------------------------------------------------------ */
/* 座位                                                                */
/* ------------------------------------------------------------------ */



// 空出座位后，按进场顺序把「候补」玩家补成正式玩家






// 优先沿用自己的历史颜色；被别人占了就重新分配一个空闲色


// 倒计时开始时由服务器统一分配颜色：按座位顺序取调色板，一人一色；未准备的人不分配


/* ------------------------------------------------------------------ */
/* 大厅流程                                                            */
/* ------------------------------------------------------------------ */









// 按当前 api.cfg().roundSeconds 排本局结束定时器；0 = 不限时。改配置后调用即可动态生效


/* ------------------------------------------------------------------ */
/* 对局统一时钟（服务端权威） + 每日系统产出                            */
/* ------------------------------------------------------------------ */

// 本局玩家（roundPlayers 里、当前还在线的人）




// 某位玩家本局已有的建筑列表（只含已完成的建筑，产出按这里算）


// 某座城自己的建筑；旧数据没有 cityId 时统一视为玩家主城


// 统一的副城衰减百分比：从第 cityDecayFrom 座城开始，这些城共用一档；每多一座再加一个该百分比。
// 旧房间快照只有逐档数组 cityIncomeDecay，取其第一档作为每档百分比。缺省从第 4 座开始。


/** 发起分封的领主奖励。旧房间快照没有这项时按全 0，不发放。 */


/** 把分封奖励发给领主：钱粮兵进主城，荣誉进本局，元宝进账号。 */


// 玩家持有 count 座城时，衰减区的收益系数：
// 从第 cityDecayFrom 座（默认第 4 座）起，这些城统一按 (城池数 - 起点 + 1) × 每档百分比衰减。
// 例：每档 10%、从第 4 座起 → 持有 4 座时第 4 座 90%，持有 5 座时第 4 座起都 80%；城池减少时自动回落。
// 主城和起点之前的副城始终 100%。


// 某座城的收益系数：当前主城始终 100%。起点之前的城也不衰减。


// 人物属性：开局每项随机 0-20。10 为基准，每高 1 点 +1%，每低 1 点 -1%。








/** 本局还没有性别的玩家由系统随机分配，已有性别的不改。 */
















/** 家族 / 俘虏上限：房间快照里有就用快照，否则用这间房当前规则配置，都没有则按 12 */
























































































/** 把刚被俘虏的 NPC 记给原主。在线立刻弹窗，断线重连后还没关掉就再弹。 */






















/**
 * 战后认的主城：和城池面板「主城」是同一座，即当前城序第一座。
 * 打下这一座才能附庸；打下其余城只能劫掠或占领。
 */




































/** 游戏规则里的「每点影响」百分比。房间快照没存这项时按默认 1% */


/** 相对 10 点的加减成比例：每点按规则里的百分比计算 */


/** 军事相对 10 点的时间系数：高于 10 缩短，低于 10 拉长。 */


/** 规则里的运输冷却毫秒。旧快照只有游戏天数时，按这一天多少秒换算，不把「1 天」当成 1 毫秒。 */




/** 规则里每个兵的倒计时毫秒。旧快照只有游戏天数时，按这一天多少秒换算，不把「1 天」当成 1 毫秒。 */


/** 每个兵的倒计时毫秒。兵营先缩短规则里的默认时间，再按玩家和该城 NPC 的军事连乘。规则为 0 才是马上入账。 */


// 单座城的产出：每日最低系统产出加上折算后的建筑产出，再乘这座城的收益系数。
// 副城衰减打在整座城的产出上，只有基础产出的副城也会少产。
// 玩家自己的政治、商业只作用在建筑产出上。派遣到这座城的 NPC 再缩放衰减后的钱粮。
// resources 和 game-start 两个资源快照共用，保证切城时产出显示口径一致。


// 某位玩家正在建造的建筑


// 某位玩家当前拥有的建筑总数 = 已完成 + 在建（用于后台/统计展示）


// 某座城自己的在建建筑；建造上限按城池分别计算


// 某座城当前拥有的建筑总数 = 该城已完成 + 该城在建




// 某位玩家已经拥有（含在建）的指定建筑数量，用于全局统计


// 某座城已经拥有（含在建）的指定建筑数量；单种上限也按城池分别计算




// 建造完成：从在建队列移入已完成列表，重算当天产出，并广播资源






/** 建造花费的钱粮兵从这座城进出，荣誉从玩家账上进出。城已不在手里时，钱粮兵退回主城。 */


// 取消建造：停掉对应定时器、从在建队列移除，按建筑配置的取消折损返还资源


// 拆除已建成建筑：只移除这一座实例（同类建筑的其他实例保留），
// 返还口径与建造中途取消一致：建造时成本 ×（100 - 折损）/ 100。


// 玩家发起建造：数量是这座城同时开工的座数。先整单校验，再一次扣费并入队。


// 某位玩家当天的产出：每座城先拿每日最低系统产出，再加该城折算后的建筑产出，最后相加。


/**
 * 每日产出入账：有主的城把自己的产出记进该城库存。
 * 产出 = 这座城的每日最低系统产出 + 这座城折算后的建筑产出。
 * 无主城没有每日最低系统产出，已建成建筑也暂停入账。
 */


/** 无主城当天不入账：已建成建筑暂停产出，重新占领后再结算。 */


// 每日总产出：自己每座城（每日最低系统产出 + 建筑产出）之和 + 名下附庸按税率上缴的钱粮


// 开局时给每位本局玩家按配置初始化资源（之后的产出都在这个账本上累加）


// 取某位局内玩家的当前资源（账本里没有就退回开局配置）


/** 一名玩家的资源快照。cityFilter 有值时只组装这些城，其余城沿用上一拍已经序列化的结果。 */


// 对局玩家的资源快照（整包发给每位局内玩家，重连时用）







/** 上一拍已经发出去的公开切片，用来只推有变化的玩家和城池 */

/** 没人指出具体城池时，仍整表比较。招兵、运输、战斗改库存时只记下城池。 */


















/** 别人需要的那一部分。商店、建造队列、迁都和元宝不在这里。partial 时只序列化这次带来的城。 */
















/** 玩家自己的出征部队（只下发给本人） */






/**
 * 所有玩家可见的行军路线与交战快照。
 * 传入 viewerUid 时给每支行军带上「是否本人」的权威标记，客户端不再依赖
 * 公开玩家 ID 自行推断归属；非核心格驻扎/交战中/返程中的部队同样包含在内。
 */










/** 路线、状态、时间没变时不算结构变化。兵力单独走小包。 */








/**
 * 只改了兵力时广播小包，不重复发送整条路线。
 * 路线、抵达、增援或交战结构变了，仍发完整 march-state。
 */










/* ------------------------ 六边形最短路径 ------------------------ */



/**
 * 两座城的领地是否接壤：遍历 A 城所有格子，只要有一个六边形邻居属于 B 城就算接壤。
 * 地图 grid 用双位十六进制编码表示城池归属，城市数组下标与编码下标一致。
 */




/**
 * BFS 最短路径。每一格都保留。
 * 抽掉城池之间的空格会让这一段在同样时间内跨过很多格，行军看起来突然加速。
 */








/* ------------------------ 追击：位置与距离 ------------------------ */

// 追击部队明显快于普通行军（约 4 倍），才能在目标换格子重算路线的情况下仍逐步缩短距离

// 同一格或相邻格即视为「追上」（贴到目标所在格交战）




/** 相邻两格的行军步数。旧路线抽掉空格后，两格之间按真实六边形距离计，避免这段被当成一步。 */




/** 进度 0–1 对应的格子下标。有 stepMs 时按每步实际耗时，否则按六边形距离。 */




/** 已经在路上、但路线被抽掉空格的部队：按当前所在位置改成一格一格的剩余时间，避免后半段突然加速。 */


/** 按服务器时间推算部队当前所在格子（与客户端绘制用的进度算法一致） */




/* ------------------------ 资源 / 部队 ------------------------ */


/** 玩家城池内当前可再次派出的兵力，不包含已在行军/驻扎的部队 */


/** 本局劫掠百分比：游戏规则 0–100，缺省 40。只扣被攻打那一座城的钱、粮，不包括兵。 */


/** 劫掠消耗的攻方荣誉。旧快照没有这项时按默认 10。0 表示不消耗。 */


/** 按百分比从这一座城的库存扣钱或粮，返回实际扣走的数量。其他城不动。 */


/** 按百分比从无主城自己的钱粮里扣，城仍无主。 */




/** 城池守军剩余。援军记在援军部队上，不并进这座城的库存 */


/** 运输资源的资源键与中文名 */


/**
 * 城池之间运输钱 / 粮 / 兵。
 * 源城必须是当前玩家自己的城；目的地必须是同一势力（自己 / 宗主链 / 附庸树）的城。
 * 运达是即时结算：扣源城库存、加目的城库存，并刷新双方玩家的总资源视图。
 */


/** 运输任务的一轮间隔。规则为 0 时，周期任务至少隔 1 秒，避免空转。 */






/** 本局任务已清空时告诉还连着的客户端，避免下一局仍显示上一局的任务 */












/** 库存不够时停住剩余时间。已经在等资源时不重复改写。 */
















/** 单个兵的倒计时毫秒。军事比例缩短或拉长这段毫秒；规则为 0，或比例被减到 0，才立刻入账。 */


/** 一个兵的价款，单位是千分之一货币（单位价格 / 单位数量） */




/** 扣整数货币。数量为 0 视为成功。元宝成功返回 'premium'。 */




/** 把退回的千分之一货币积进余额，凑满 1 再真正入账 */


/** 招成一个兵时要扣的整数货币。不足 1 的尾数先积在招兵余额里。 */




/** 先扣这一个兵的费用。钱不够返回 false，不开始进度。 */


/** 取消已经扣过费、但还没入账的这一个兵，把这一份费用退回。 */






/** 费用已经扣过，倒计时走完后入账 1 兵。 */




/** 下一名兵还没扣费。进度停在起点，凑够后再扣并开始。 */








/** 先扣一个兵的费用再走进度。到点入账后扣下一个；扣不起就停在起点，凑够后再扣并继续。 */




/**
 * 城池面板招兵：填写的是兵数。不预扣整批费用。
 * 先扣一个兵的费用，再走这个兵的进度；到点 +1 兵后扣下一个。
 * 下一次扣不起时进度停在起点，凑够一个兵的费用后再扣并继续。
 */


/** 取消这座城的整次招兵。正在倒计时且已扣费的这一名，费用退回。 */


/** 把一支部队改为返程状态：沿原路返回出生核心格 */


/** 占领还没选定驻军时，攻方部队停在城下，先不返回触发城池。 */


/** 已经回到别的城的残兵，改记回触发城池。部队还在路上时不动。 */



/** 这次城破可以选择占领。只有攻方自己主城、副城的部队等驻军确定后再回城。 */


/** 留守只能来自攻方自己的主城和副城。征召部队、援军、野外驻军都不算。 */


/** 主城部队排在前面，驻军先从主城出征的兵力里扣。 */


/* ------------------------ 交战结算 ------------------------ */

/** 续算行军时用出发时记下的基础速度，避免兵营加成被算第二次。 */


/** 玩家已建成兵营的某项百分比合计。每座加一次后台配置的百分比，不封顶。 */


/** 玩家已建成兵营的移动加速合计。每座加一次后台配置的百分比。 */


/** 速度加成换算成耗时比例。10% 加成表示同样的路少花约 9% 时间。 */


/** 每格行军毫秒。旧快照只有秒数时乘 1000，不把「1 秒」当成 1 毫秒。 */


/**
 * 城内每格毫秒。快照写了城内速度就用它；旧快照只有加成百分比时，按城外速度折算。
 * 没有这两项时与城外速度相同。
 */


/** 这一格是不是自己的主城、副城，自己内阁成员的主城、副城，或自己作为内阁时领主的主城、副城。普通附庸和外人的城不算。 */


/**
 * 整条路线的耗时。
 * attack：城外用城外速度，落在自己的城、内阁成员的城，或内阁成员所在领主的城里用城内速度。
 * inside：整段都用城内速度。返程不用这个模式。
 * occupied：改打其他城时，仍在自己的城、内阁成员的城，或内阁成员所在领主的城里用城内速度。
 * baseMs 是这一次实际使用的城外基础速度，还没算兵营加成；追击会把它按比例缩短，城内速度跟着同一比例缩短。
 * 兵营加成按玩家已建成兵营数量，把城外、城内和返程耗时一起缩短。
 */




/** 规则保存后，正在用这套规则的房间立刻改折损速度，下一场交战按新间隔扣兵。 */


/** 折损间隔毫秒。旧快照只有秒数时乘 1000。 */














/** 这座城是否还在城池战里。野外遭遇不算，交战中不能升级或修复城防。 */










/** 把一段实际走过的路线并入历史路线，自动去掉与上一段末尾重复的起点 */


/** 部队当前已走过的这一段路线（用于战斗中断/变更目标时保留路线历史） */


/**
 * 野外遭遇战后：被追击部队若还有剩余兵力，从相遇格继续向原目标城池行军。
 * 找不到目标城池 / 路线时才退回。返回是否成功继续行军。
 */


/* ------------------------ 宗主 / 附庸 ------------------------ */



/** 把后台配置的消耗对象补齐成五货币结构（缺省 = 0） */


/** 某项附庸事务的消耗（cfg 里存的是对象） */


/** 内阁叛乱消耗。旧房间快照没有这项时，沿用附庸叛乱消耗。 */




/** 规则保存后，正在用这套规则的房间立刻改征召倒计时。已经弹出的那一次仍按原来的结束时间。 */


/** 规则保存后，正在用这套规则的房间立刻改分封奖励，并让房间里的人拿到新配置。 */


/** 规则保存后，正在用这套规则的房间立刻改劫掠荣誉消耗。 */


/** 规则保存后，正在用这套规则的房间改城外 / 城内移速。已经出发的部队仍用自己的 stepMs。 */






/** 附庸税种：税分「对钱」「对粮」两路，各自的区间与税率都独立 */




/** 某个税种的附庸税率范围：后台「游戏规则」配置，0–100，下限不会高于上限 */


/** 两个税种的税率范围：{ money: {min,max}, food: {min,max} } */


/** 把税率压到当前配置范围内（用于默认值 / 展示） */


/** 校验税率是否落在配置范围内（用于玩家提交） */




/** 税率文案：「钱 30% / 粮 30%」 */


/** 内阁成员不上缴：钱、粮税率都按 0。解除内阁后恢复原来保存的税率。 */


/**
 * 读取附庸税率：新格式 taxMoneyRate / taxFoodRate 各自独立；
 * 旧快照 / 旧关系里只有单一 taxRate 时，两个税种都按它换算。
 */


/** 消耗文案：「钱 100、粮 20」；全 0 返回「免费」 */


/** 动作描述里的支付短语：免费时不要写成「支付 免费」 */


/** 当前玩家是否付得起这笔消耗（元宝看账号余额） */


/** 扣掉一笔消耗；调用前请先用 canAffordCost 校验 */


/* ------------------------------------------------------------------ */
/* 幕府计谋：阻断 / 情报 / 盗窃 / 策反 / 放火                            */
/* ------------------------------------------------------------------ */
















/** 这座城自己建成了幕府，才能从这里调用幕府技能 */










/** 距离某个游戏内天数开始还有多少毫秒（用于把计谋结果安排在冷却结束的那一天送达） */






























/** 情报里的城池身份：城主当前主城标主城，其余己方城标副城，没有城主标中立 */
















/** targetUid 是否（直接或间接）是 uid 的宗主 */






/** 旧档把内阁挂在城上。读出来后改记在附庸关系上，不再要求指定城池。 */




/** 领主当前的附庸 / 内阁叛乱代价等级，不超过规则里的最大等级 */




/** 内阁人数上限：游戏规则里的 cabinetMax。旧房间快照没有这项时按默认 3 人。0 = 不能设置内阁。 */


/** 某位宗主当前的内阁人数 */










/**
 * 建立宗主 / 附庸关系：rates 为 {money, food} 两个税率（旧调用只传数字时两个税种都按它）。
 * 附庸的主城和副城都留在附庸名下，不因结成附庸而转移。
 */


/**
 * 分封领地：宗主把一座尚未分配的城池封给当前无城池的玩家。
 * 被分封者获得城池后操作区恢复；同时建立「分封者宗主 / 被分封者附庸」关系。
 */


/**
 * 邀请内阁 / 申请内阁：向另一位玩家发出请求。
 * 同意后直接结成内阁。邀请时发起方为领主；申请时被申请者成为领主。
 */


/** 被发起方回应内阁请求：同意后对方直接成为内阁，拒绝则什么都不发生 */


/** 把 vassalUid 及其全部下级附庸改挂到新宗主名下（守方原本的附庸全部转给攻方） */


/** 每日按税率向附庸收钱粮，直接转入宗主账本；返回本日实际征收汇总 */


/** 战败城破：攻方选择「附庸」或「劫掠」后结算 */


/** 把一座城的已完成建筑和在建工程从原主转到新主；库存按城池 id 记账，随归属一起走 */


/**
 * 这座城被占之前，派在城里的 NPC 是否处于俘虏状态。
 * 城主自己的家族成员、以及派在附庸城里的（黄色）不算俘虏。
 */


/** 这座城里、相对原城主而言处于俘虏状态的卡牌 id */


/**
 * 攻占成功后整理城里的 NPC。
 * 丢掉的是副城，并且城已归新主人时：
 * 守方派在城里的非俘虏变成新主人的俘虏，人留在这座城。
 * 留在这座城的俘虏，以及已经离开的任职者，官职都解除。
 * 属于新主人家族的俘虏脱离俘虏，仍派在这座副城，属性照常生效。
 * 第三方俘虏留在这座城，持有者改为新主人。
 * 城仍归守方（劫掠，或附庸后留下的主城）时，原有俘虏改关到新持有者的主城。
 * 持有者改走之后，守方不再持有这些俘虏。
 */


/** 这座城被其他玩家占领时，取消记在这座城上的运输、招兵、建造和迁都。 */


/** 守方失去一座副城，该城成为攻方的副城（攻方已有主城时不会改主城） */




/**
 * 玩家城被攻下后弹出选择。
 * 玩家主城：附庸 / 劫掠。
 * 玩家副城：劫掠 / 占领。
 */


/** 主城战败才能选「附庸」。副城只能劫掠或占领。 */


/**
 * 把已打开的城破选择收成附庸。
 * auto 为真时用默认税率，校验失败也会关掉这次选择，避免倒计时结束后弹窗还留着。
 */










/** 倒计时结束仍未选择：能附庸就按默认税率附庸，否则只关闭这次选择。 */




/** 守方看到的城破提示。主城只显示等待处置倒计时；副城只告知攻方是谁。 */




/** 主城守方的倒计时弹窗在攻方做出选择或超时后关掉。副城提示由守方自己关。 */




/** 断线重连后，倒计时还没结束的城破选择再发给攻方，守方提示也补上。 */


/** 城破后，还在赶往这座城的主城、副城部队留在城下，等设置留守。征召和其他部队立即返程。 */








/** 城池战胜利后给攻方一个限时选择。玩家主城是附庸或劫掠，玩家副城和无主城是劫掠或占领。 */


/** 用公开玩家 id（P-xxx）在本局参与者里找人 */


/** 校验 p 是不是 vassal 的直接宗主，返回附庸参与者资料 */


/** 宗主把附庸设为内阁。不挂城池，税收立即变为 0。 */


/** 解除附庸的内阁，之后按原来保存的税率上缴 */


/** 赠送城池后，领主派在这座城的家族和关在这里的俘虏回到领主主城 */




/** 领主与内阁成员之间互相赠送。返回接收方。 */


/** 领主和内阁成员把一座副城互相赠送。主城留下，对方原有主城不变。 */


/** 宗主调整某位附庸的税率（钱 / 粮 两个税种一起改） */


/**
 * 剥夺领地：把 fromUid 名下全部城池、城池建筑和在建工程转给 toUid。
 * 复制分封的反向操作，保证宗主城池数与收益系数（按统一副城衰减重新计算）和在建工程都同步变化。
 */


/**
 * 被剥夺后把当事人剩余的钱粮兵显式清零。
 * 城池库存正常会随领地转移给宗主；这里兜底处理转移失败或仍有残留城池的情况，
 * 同时重建玩家资源视图，保证下发的总资源立即为 0。
 */


/**
 * 剥夺 / 退出时统计附庸各城库存合计（钱粮兵已随城转移，不再二次搬账）。
 * 荣誉与账号元宝余额不参与转移。
 */








/**
 * 剥夺附庸时，把该玩家正在行军、驻军、返程和交战中的兵力清零。
 * 别人的援军留在战场上。一方因此归零时结束交战，但不因此改城池归属。
 */




/** 宗主支付配置费用后剥夺附庸身份，并把其领地与钱粮兵收归宗主 */


/** 领主支付规则里的升级消耗，把附庸或内阁的叛乱代价提高一级 */


/** 附庸支付配置费用后主动叛乱，解除自己的附庸身份 */


/** 把待处理的征调推给附庸（在线才发） */


/** 附庸重连/进局时补发未处理的征调 */


/** 被设为内阁时弹窗告知。对方不在线就留到上线后再发。 */


/* ------------------------------------------------------------------ */
/* 征调决策窗口：附庸必须在 N 秒内领命 / 抗命，超时按全量领命处理        */
/* ------------------------------------------------------------------ */

















/** 宗主在限时内没有出征：取消已就绪的征召，并进入再次征召冷却 */


/** 征调状态回执给宗主：pending / preparing / ready / obeyed / defied / dispatched */




/** 把该玩家各城已征召、尚未出发的兵力告诉他自己，出征时要预留 */


/** 超时未就绪：每座有兵的城留下 1 兵，其余登记为领命，等宗主出征时随军出发 */




/**
 * 宗主征调附庸：由宗主指定这次要攻打的城池，附庸在自己的征调面板里选择出兵城池与数量。
 * 附庸没有兵力时直接告知无需征调。
 */


/** 附庸回应征调：领命出兵 / 支付抗命费用后拒绝 */




/** 还在赶往这座城、尚未进入交战的守方驰援。攻方部队不算驰援。 */


/**
 * 攻方兵力归零、守军守住城池：还在朝这座城行军的攻方部队不消失，抵达后继续攻打。
 * 已经停在野外、又算攻方的驻军不再回城。
 */


/** 赶到时交战已经分出归零：战败的攻方部队消灭，其余错过战斗的部队回撤 */


/**
 * 驰援还没到核心格，城池战已经结束：
 * 守军守住了就回撤；城被攻方占了就继续前进，抵达后与原攻方交战。
 */


/** 原攻方若还在从这座城返程，把这支兵留在城里，作为驰援抵达后的守军 */


/** 驰援抵达时城池战已结束，且城已被原攻方占领：就地转成攻打原攻方 */




/** 把一支部队并入守方（城池援军或野外遭遇的援军），交战按新兵力重新计时 */


/** 把攻方援军并入攻方，交战按新兵力重新计时；战果仍记给原始发起进攻者 */








/** 把当前剩余兵力记成新的起点，避免第三方加入或援军到达后把已经折损的兵力算回去。 */












/** 兵力归零的一方退出，剩下的各方按当前兵力继续各减 1。 */








/** 不同势力的部队加入这场交战，成为新的一方；同势力则并入已有的那一方。 */




/** 走到正在交战的格子上的其他势力，加入这场，不再单独错过。 */




/* ------------------------ 追击：每帧跟踪目标 ------------------------ */





/* ------------------------ 行军 / 战斗主循环 ------------------------ */

/** 行军途中经过同一非核心格：不同势力部队也立即开战 */




/* ------------------------ 追击：下达命令 ------------------------ */



/** 野外遭遇：同格部队就地交战；追击追上时也复用这套结算 */










/* ------------------------ 指定来源出兵（弹窗选择城池） ------------------------ */

/** 客户端「设置出兵数量」弹窗提交的来源列表：城池或野外驻军，每条自带数量 */


/** 从指定城池派出一支攻城部队，并扣该城库存 */


/** 玩家确认新的攻打目标后，把攻占后正在返程的部队从当前位置转去打这座城。 */


/**
 * 玩家在弹窗里明确选了出兵来源（哪几座城 / 哪支野外驻军、各出多少兵）时走这里。
 * 先把所有条目校验完再执行，任何一项不合法都不会只派出部分部队。
 */


/**
 * 交战折损先吃掉未被征召的兵。未被征召的兵不够再守时，这城退出本次征召，剩下的兵留下防守。
 */


/** 宗主自己不出兵，只让已就绪的征召部队出征 */


/**
 * 宗主真正发起出征时，把之前已「领命」（含 15 秒超时自动领命）的附庸承诺转化为行军。
 * 这些行军的 claimUid 仍是宗主，攻下的城池只归宗主。
 */


/** 这座城当前的城池战。野外遭遇不算。 */


/**
 * 正在交战的城，其他势力仍可以出征、改派和征调。
 * 抵达后不并入原攻方或守方，作为新的一方加入这场交战。
 */


/** 攻方已经在和这名守方交战（城池战或野外遭遇）时，不能再派兵打他。 */




/**
 * 玩家在弹窗里指定了出兵城池的行军驻扎：按选择逐城发兵，先整体校验再执行。
 */


/**
 * 行军到城池领地里的非核心格并驻扎，不触发攻城。
 * 非城池格子不能驻扎。接壤与否都允许行军；核心格必须走 attackOrder。
 */


/** 该格是否为某座城的核心格；非核心格才允许野外遭遇战 */


/** 让一支部队留在指定格驻守；遭遇战胜利方也用它接管同一格 */


/** 同一非核心格上是否有敌对势力的部队；有则返回其中一支部队 */


/** 抵达 / 驻军 / 行军途中同格时，非同势力部队立即在非核心格开战 */


/** 驻军部队抵达领地空格：直接驻扎；若同格已有敌对部队，则改为野外遭遇战 */


/** 驻军：部队立即停在当前格驻守，之后仍可召回 */


/** 变更目标：从当前位置重新计算到新城池的最短路线，保留已经走过的历史路线 */


/**
 * 变更驻扎点：把已在野外的部队改派到地图上某个非核心格（城池领地内的空格）驻扎。
 * 与 changeMarchTarget 的区别是目标是一个格子而不是城池核心；部队转为 role='move'。
 */


/** 把已出动的部队改派去本势力正在交战的城池，到达后加入守军 */


/** 从交战中撤出这支部队，带走它当前剩余的兵，战斗按剩下的兵力继续或结束 */





/** 每座已建成兵营降低的每日每兵粮耗百分比；多座兵营相加，最多 100% */


/** 行军/驻军的粮耗归属城池：从部队发兵城池的核心格反查 cityId */


/** 粮草不足时优先削减野外驻扎/行军部队，尽量保留城池内兵力 */


/** 这座城要供养的兵：城内库存加上从这座城派出的行军和驻军 */


/** 玩家军事和兵营决定的每兵粮耗。派遣 NPC 的军事在此之后按城再乘一次。 */


/** 这座城当天的粮耗。没有兵就是 0；驻城 NPC 的军事和 10 点有差时，粮耗至少差 1。 */


/** 每日兵粮结算：城池兵和从该城派出的驻军，都从该城库存扣粮 */


/** 把裁兵结果发给该玩家，客户端用游戏内 toast 弹出 */


// 切换一天：服务端改统一时钟，有主城按底数加建筑产出入账，无主城建筑暂停入账，然后广播资源


// 开局启动对局时钟：day=1，之后每「产出周期」（后台配置的 daySeconds）秒推进一天


// 从快照恢复时按当天已过去的进度对齐下一次推进，避免重启后倒计时先归零、服务器却还没结算


// 对局结束/重置：停表、清掉本局资源账本，下一局重新按配置初始化


/* ------------------------------------------------------------------ */
/* 对局结算 / 玩家退出 / 房间快照                                      */
/* ------------------------------------------------------------------ */



/** 胜者名下的内阁成员。结算时与胜者同胜。 */




/** 结算界面自动回房倒计时（秒）：到点结束本局、房间回到空闲，玩家仍留在房间里 */








/** 结束本局并进入结算：停止时钟/部队，弹出结算界面；10 秒倒计时后自动结束本局回到空闲房间 */


/** 荣誉达标检查：任意参与者荣誉达到目标即立刻结算 */


/** 清理某位玩家在本局的部队/交战引用（退出本局时用） */


/**
 * 争霸模式退出结算：
 * - 附庸：全部领地与账本钱粮兵转给宗主，收益按宗主当前副城数量重新套用统一衰减；
 * - 宗主：直接附庸全部解除关系并独立，自己的城池变为无主城；
 * - 独立势力：城池变为无主城。
 * 无主城保留已完成建筑与分到该城的钱粮兵。
 */


/** 玩家主动「退出本局」：不立即解散房间，按胜利条件决定结算或保留快照 */


/**
 * 结算结束（10 秒倒计时到点，或玩家提前点「返回」）：
 * 结束本局、清空本局运行态，玩家回到房间大厅，房间回到空闲状态，可直接准备下一局。
 */


/* ------------------------------------------------------------------ */
/* 房间快照：全部离线 / 服务重启后仍保留本局，并补算离线期间产出        */
/* ------------------------------------------------------------------ */





/** 按「玩家缺席期间」补算若干天产出；返回补算的天数 */







// 倒计时每 1 秒递减；tick 只发已准备玩家（后台改倒计时秒数时也用这里重排）






/**
 * 所有本局玩家都退出后（或结算结束）：把房间彻底恢复为空闲状态。
 * 清除本局全部运行态（城池/资源/部队/交战/建筑/计谋/关系/交易/快照），
 * 保留在线大厅玩家和座位，但取消准备与对局身份。
 * keepRound=true 时保留局数，结算回房后下一局接着计数；默认归零。
 */


// 后台「解散房间」：结束当前对局/倒计时，所有玩家回到大厅列表并取消准备（座位保留，回合数归零）


/* ------------------------------------------------------------------ */
/* 后台：重置房间                                                      */
/* ------------------------------------------------------------------ */

// 「重置房间」：结束当前对局 → 房间回到空闲大厅 → 清空该房间全部运行时数据 → 玩家回到房间大厅。
// 保留项只有在线连接（players）、进场顺序（nextSeq）、房间创建时间（startedAt）和座位号：
// 这些都是「房间大厅」层面的东西，重置的是本局运行态，不是把人赶出房间。






/* ------------------------------------------------------------------ */
/* 后台：应用配置                                                      */
/* ------------------------------------------------------------------ */

// 后台「应用配置」后重置整个房间：正在进行的对局立即结束、所有人回大厅并取消准备，
// 再按进场顺序（seq）重新排座：前 capacity 人坐 1..capacity 号座，其余按顺序进候补队列




/* ------------------------------------------------------------------ */
/* 静态资源                                                            */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function serveStatic(req, res) {
  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Bad Request');
    return;
  }
  // 入口：/ 先显示健康游戏忠告，由启动页自己跳到 /login
  if (pathname === '/') pathname = '/boot.html';
  if (pathname.startsWith('/vendor/funloom/')) {
    const name = pathname.slice('/vendor/funloom/'.length);
    const allowed = name === 'browser.js' || name === 'http.js' || name === 'errors.js';
    if (!allowed) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
      return;
    }
    const candidates = [
      path.resolve(__dirname, '../node_modules/@funloom/sdk/dist', name),
      path.resolve(__dirname, 'node_modules/@funloom/sdk/dist', name),
    ];
    const sdkFile = candidates.find((item) => fs.existsSync(item));
    if (!sdkFile) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
      return;
    }
    fs.readFile(sdkFile, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(data);
    });
    return;
  }
  if (pathname === '/login' || pathname === '/login/') pathname = '/login.html';
  if (pathname === '/hall' || pathname === '/hall/') pathname = '/hall.html';
  if (pathname === '/m/login' || pathname === '/m/login/') pathname = '/m/login.html';
  if (pathname === '/m/hall' || pathname === '/m/hall/') pathname = '/m/hall.html';
  // 管理后台单独入口：/admin 与 /admin/ 都指向后台首页
  if (pathname === '/admin' || pathname === '/admin/') pathname = '/admin/index.html';

  const filePath = path.resolve(CLIENT_DIR, '.' + pathname);
  if (!filePath.startsWith(CLIENT_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}

/* ------------------------------------------------------------------ */
/* 玩家间交易                                                          */
/* ------------------------------------------------------------------ */





/** 读取某位玩家在某种交易资源上的可用余额 */












/** 记下这名俘虏当前确实由 uid 持有，并把名字写进交易条目 */


/** 接收一名仍是俘虏的人：需要主城，且不能超过俘虏上限。回到家族主人手里则解除俘虏 */






/** 校验一笔交易：资源看类型、数量和余额；俘虏看持有者和接收上限 */


/** 删除同一对玩家之间尚未处理的旧交易，避免同时挂多单 */






/** 把一名俘虏从持有者交给接收方。接收方是家族主人时解除俘虏并派回其主城 */












/* ------------------------------------------------------------------ */
/* 消息协议                                                            */
/* ------------------------------------------------------------------ */













/** 注册头像：只接受客户端压缩后的方形 data URL，限制体积与图片 MIME */




/** 未上传头像时生成持久化默认头像：昵称首字 + 按昵称固定的底色 */


/** 被剥夺附庸身份后，本局不允许再发起的操作消息（退局 / 聊天不受影响） */


/* 消息分发在 registry.dispatchMessage，由房间连接回调调用。 */

/* ------------------------------------------------------------------ */
/* 登录 API（/api/login、/api/account）                                */
/* ------------------------------------------------------------------ */

// 注册/登录频率限制：只按进程整体计数，不按 IP 判断（同一网络下多人登录互不影响）
 // 每分钟最多这么多次注册/登录请求




/** 账号资料（昵称/头像）改动后，同步到所有房间里该账号的在线对象与对局档案 */




/**
 * 断线重连判定：这个账号还有没有一局没打完、掉线后仍保留席位的对局。
 * 只认服务端权威的本局参与者表（roundPlayers / roundLeft），不看客户端记住的房间；
 * 有就返回那一局的房间信息，没有返回 null，客户端据此进游戏大厅（而不是直接进房间）。
 */


/**
 * 断线重连弹窗里的「退出本局」：人可以不在线。
 * 对局中走和在线退出相同的结算；结算中只放弃席位，不再回到这一局。
 */


/* ------------------------------------------------------------------ */
/* HTTP + WebSocket                                                    */
/* ------------------------------------------------------------------ */

function handleRequest(req, res) {
  const url = new URL(req.url, 'http://localhost');

  if (funloom.handleHttp(req, res, url)) return;
  if (accounts.handleHttp(req, res, url)) return;
  if (replay.handleHttp(req, res, url)) return;
  if (roomsFeature.handleHttp(req, res, url)) return;
  if (leaderboard.handleHttp(req, res, url)) return;
  if (rank.handleHttp(req, res, url)) return;
  if (matchmaking.handleHttp(req, res, url)) return;
  if (generals.handleHttp(req, res, url)) return;
  if (lords.handleHttp(req, res, url)) return;
  if (drawRates.handleHttp(req, res, url)) return;
  if (bots.handleHttp(req, res, url)) return;
  if (achievements.handleHttp(req, res, url)) return;
  if (cityIcons.handleHttp(req, res, url)) return;
  if (troopIcons.handleHttp(req, res, url)) return;
  if (avatarFrames.handleHttp(req, res, url)) return;
  if (shop.handleHttp(req, res, url)) return;
  if (tutorial.handleHttp(req, res, url)) return;
  if (guide.handleHttp(req, res, url)) return;
  if (workshop.handleHttp(req, res, url)) return;
  if (versionFeature.handleHttp(req, res, url)) return;
  if (admin.handleHttp(req, res, url)) return;

  if (url.pathname === '/api/health') {
    const payload = healthPayload();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
    return;
  }

  serveStatic(req, res);
}

function attachWs(target) {
  const wss = new WebSocketServer({ server: target, path: '/ws' });
  wss.on('connection', (ws, req) => api.handleConnection(ws, req));
  return wss;
}

const server = http.createServer(handleRequest);
attachWs(server);

function healthPayload() {
  const first = rooms.values().next().value;
  if (!first) return { ok: true, rooms: 0, players: [] };
  return inRoom(first, () => ({
    ok: true,
    phase: state.phase,
    round: state.round,
    day: state.day,
    dayStartedAt: state.dayStartedAt,
    daySeconds: api.cfg().daySeconds,
    capacity: api.cfg().capacity,
    config: api.publicConfig(),
    accounts: Object.keys(api.accounts.users).length,
    players: api.seatedPlayers().map((p) => ({
      id: p.id,
      name: p.name,
      seat: p.seat,
      ready: p.ready,
    })),
    rooms: rooms.size,
    uptime: Math.round((Date.now() - state.startedAt) / 1000),
  }));
}

function boot() {
  api.writeSchemeProfile();
  if (typeof api.resetOwnedGeneralsToStarter === 'function') api.resetOwnedGeneralsToStarter();
  if (typeof api.pruneBotLogs === 'function') api.pruneBotLogs();
}
boot();

function startHttps(lan) {
  try {
    const hosts = collectLanHosts(os.networkInterfaces());
    const cert = ensureLanHttpsCert({
      dataDir: DATA_DIR,
      hosts,
      opensslPath: findOpenSsl(),
    });
    const trust = installLanCaCert({ caCertPath: cert.caCertPath });
    const httpsServer = https.createServer({
      key: fs.readFileSync(cert.keyPath),
      cert: fs.readFileSync(cert.certPath),
    }, handleRequest);
    attachWs(httpsServer);
    httpsServer.on('error', (err) => {
      console.log(`  HTTPS 没开起来: ${err && err.message ? err.message : err}`);
    });
    httpsServer.listen(HTTPS_PORT, HOST, () => {
      console.log(`  本机 HTTPS:  https://localhost:${HTTPS_PORT}`);
      for (const ip of lan) console.log(`  局域网 HTTPS: https://${ip}:${HTTPS_PORT}`);
      console.log(`  WebSocket:  wss://<同一地址>:${HTTPS_PORT}/ws`);
      console.log(`  局域网根证书: ${cert.caCertPath}`);
      console.log(`  ${trust.message}`);
    });
  } catch (err) {
    console.log(`  HTTPS 没开起来: ${err && err.message ? err.message : err}`);
  }
}

function start() {
  server.listen(PORT, HOST, () => {
  api.startShopScheduleTimer();
  // 服务重启后按房间恢复未结束的对局快照，并把停机期间的每日产出补上
  for (const room of rooms.values()) inRoom(room, () => api.restoreRoundSnapshotFromDisk());
  for (const room of [...rooms.values()]) inRoom(room, () => api.sweepOfflinePlayers());
  // 启动时清理历史遗留：没有真人成员的自建房，不能残留机器人/空房主
  for (const room of [...rooms.values()]) inRoom(room, () => api.resetPlayerRoomHostIfEmpty(room));
  const lan = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const it of list || []) {
      if (it.family === 'IPv4' && !it.internal) lan.push(it.address);
    }
  }

  console.log('');
  console.log('  局域网 Web 游戏 · 服务端已启动');
  console.log(`  本机访问:   http://localhost:${PORT}`);
  for (const ip of lan) console.log(`  局域网访问: http://${ip}:${PORT}`);
  console.log(`  WebSocket:  ws://<同一地址>:${PORT}/ws`);
  console.log(`  管理后台:   http://localhost:${PORT}/admin  （局域网同地址 /admin）`);
  if (!process.env.RTS_NO_HTTPS) startHttps(lan);
  console.log(`  座位：${api.cfg().capacity} 名玩家（无房主），满员且全员准备后开始；地图 ${api.roomMap()?.name || '无'}`);
  const summary = storageSummary();
  console.log(
    `  存储：SQLite ${path.relative(process.cwd(), summary.file)}（账号 ${summary.users} / 凭证 ${summary.tokens} / 地图 ` +
      `${summary.maps} / 建筑 ${summary.buildings}）；JSON 仅作迁移备份，不再写入`,
  );
  console.log(`  账号：账号名或昵称 + 登录密码；没有密码的旧账号进大厅后必须设置。同一账号只保留最新一张凭证`);
  console.log(`  规则：座位/倒计时/单局时长/初始资源/计谋冷却，存于 game_rules 表`);
  console.log('');
});
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) start();

/* [扩展点] 玩法循环：例如固定步长的游戏 tick、房间状态广播
 * setInterval(() => { ... }, 1000 / 30);
 */
