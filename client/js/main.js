/**
 * 客户端入口
 *   - 连接即登录：服务端用本地 token 认出账号，ID / 昵称刷新不变
 *   - 12 个座位，全部普通玩家，没有房主，也没有观战席；坐满后拒绝新玩家进入，不设候补队列
 *   - 大厅：准备、坐满后任意玩家可以开始、倒计时、结束对局回大厅
 *   - canvas 画占位画面；对局阶段在 modules/view.js 接入真实玩法
 *
 * 模块划分（client/js/modules/）：
 *   state.js   共享状态 + DOM 引用（不渲染）
 *   session.js 网络事件、登录身份、大厅/对局数据下发、退出本局/退出登录
 *   lobby.js   大厅座位、势力颜色、准备按钮
 *   chat.js    公共 / 房间 / 附庸 / 内阁 / 系统
 *   schemePanel.js 计谋子视图（幕府技能，按后台配置显示，入口在城池面板内）
 *   view.js    canvas 渲染与动画
 *   modals.js  提示弹窗（房间已满等）
 */

import { installPwa } from './pwa.js';
import { initBuildPanel } from './modules/buildPanel.js';

installPwa();
import { initChat } from './modules/chat.js';
import { initLobbyActions } from './modules/lobby.js';
import { initMarch } from './modules/march.js';
import { initMinePanel } from './modules/minePanel.js';
import { initPlayerPanel } from './modules/playerPanel.js';
import { initProfilePanel } from './modules/profilePanel.js';
import { initSchemePanel } from './modules/schemePanel.js';
import { initSession } from './modules/session.js';
import { initNotices } from './modules/notices.js';
import { initInfoPanelDismiss } from './modules/infoPanelDismiss.js';
import { initRoomPicker, enterRoom, offerTutorialIfPending, start as startRoomPicker } from './modules/roomPicker.js';
import { initMatchmaking } from './modules/matchmaking.js';
import { initShopPanel } from './modules/shopPanel.js';
import { initTrade } from './modules/trade.js';
import { initKinship } from './modules/kinship.js';
import { initTroopPanel } from './modules/troopPanel.js';
import { initVassal } from './modules/vassal.js';
import { net } from './net.js';
import { accountUid, readStoredToken, readUrlAuth, writeHallQuery } from './accountUrl.js';
import { initHallSmoke, syncHallBackground } from './modules/hallSmoke.js';
import { initReplay } from './modules/replay.js';
import { initMatchHudStats } from './modules/matchHudStats.js';
import { initAchievements } from './modules/achievements.js';
import { initRoomBroadcast } from './modules/roomBroadcast.js';
import { initView } from './modules/view.js';
import { initTutorial } from './modules/tutorial.js';
import { initWorkshop } from './modules/workshop.js';
import { installLongPressTips } from './longPressTip.js';
import { installStageZoom } from './stageScale.js';

installStageZoom();
installLongPressTips(document);

document.addEventListener('selectstart', (event) => {
  const target = event.target;
  if (target instanceof Element && target.closest('input, textarea, [contenteditable="true"]')) return;
  event.preventDefault();
});

initView();
initRoomBroadcast();
initHallSmoke();
initReplay();
initMatchHudStats();
initChat();
initLobbyActions();
initPlayerPanel();
initMinePanel();
initShopPanel();
initTroopPanel();
initBuildPanel();
initSchemePanel();
initMarch();
initVassal();
initTrade();
initKinship();
initSession();
initNotices();
initInfoPanelDismiss();
initAchievements();
initRoomPicker();
initTutorial();
initWorkshop();
initMatchmaking({ enterRoom });
initProfilePanel();
// 登录后先进游戏大厅：服务端判定断线重连才弹「回到原房间」，否则显示房间卡片列表
startRoomPicker();
ensureHallQuery();
net.on('login', () => syncHallBackground());

/** 大厅地址补上 uid 和 token。直接打开 /hall 时用本机最近一次登录补全。 */
async function ensureHallQuery() {
  const current = readUrlAuth();
  const token = current.token || readStoredToken();
  if (!token || (current.token && current.uid)) return;
  try {
    const res = await fetch(`/api/account?token=${encodeURIComponent(token)}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (!data || !data.ok) return;
    writeHallQuery(accountUid(data), token);
    if (data.tutorialOffer) offerTutorialIfPending(true);
    syncHallBackground();
  } catch {
    /* 补不上地址也不影响进大厅 */
  }
}

// [扩展点] 自定义消息处理：net.on('你的消息类型', fn)
