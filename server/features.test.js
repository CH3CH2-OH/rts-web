import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { mergeHttpClaims, mergeWsHandlers } from './registry.js';

test('duplicate ws handler throws before listen', () => {
  assert.throws(
    () => mergeWsHandlers([{ ping(p, msg) {} }, { ping(p, msg) {} }]),
    /duplicate ws handler: ping/,
  );
});

test('account routes are claimed once', async () => {
  const accounts = await import('./features/accounts.js');
  const claims = mergeHttpClaims([accounts.httpClaims]);
  const keys = claims.map((item) => `${item.method} ${item.pathname}`);
  assert.deepEqual(keys.sort(), [
    'GET /api/account',
    'GET /api/avatar',
    'POST /api/account',
    'POST /api/account/password',
    'POST /api/login',
    'POST /api/register',
  ]);
});

test('chat messages are registered once', async () => {
  const chat = await import('./features/chat.js');
  const handlers = mergeWsHandlers([chat.wsHandlers]);
  assert.deepEqual(Object.keys(handlers).sort(), [
    'chat', 'faction-chat', 'pm', 'room-chat',
  ]);
});

test('shop messages are registered once', async () => {
  const shop = await import('./features/shop.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([shop.wsHandlers])).sort(), ['buy', 'recharge']);
});

test('trade messages are registered once', async () => {
  const trade = await import('./features/trade.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([trade.wsHandlers])).sort(), [
    'trade-accept', 'trade-captives', 'trade-counter', 'trade-create', 'trade-ignore', 'trade-reject',
  ]);
});

test('scheme messages are registered once', async () => {
  const schemes = await import('./features/schemes.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([schemes.wsHandlers])).sort(), [
    'scheme-block', 'scheme-claim', 'scheme-dagger', 'scheme-fire', 'scheme-incite', 'scheme-intel', 'scheme-publicity', 'scheme-steal',
  ]);
});

test('scheme results arrive immediately and cooldown only blocks the next cast', async () => {
  await import('./features/schemes.js');
  const { api } = await import('./runtime.js');
  const now = 5_000_000;
  assert.equal(api.schemeOutcomeReadyAt(now, now + 30000), now);
});

test('two shogunates in one city keep separate scheme cooldowns', async () => {
  await import('./features/buildings.js');
  await import('./features/schemes.js');
  const { api } = await import('./runtime.js');
  const list = [
    { id: 'shogunate', key: 'sg1', cityId: 'ningxia', name: '幕府' },
    { id: 'shogunate', key: 'sg1', cityId: 'ningxia', name: '幕府' },
  ];
  api.ensureShogunateKeys(list);
  assert.notEqual(list[0].key, list[1].key);

  const shared = { id: 'shogunate', key: 'sg1', cityId: 'ningxia', name: '幕府' };
  const aliased = [shared, shared];
  api.ensureShogunateKeys(aliased);
  assert.notEqual(aliased[0], aliased[1]);
  assert.notEqual(String(aliased[0].key), String(aliased[1].key));
});

test('twin schemes follow shogunate cooldown without paying scheme cost', async () => {
  await import('./features/schemes.js');
  const { api } = await import('./runtime.js');
  assert.deepEqual(api.schemeCastPlan({ lordFree: true, followCooldown: true }), {
    lordFree: true,
    respectCooldown: true,
    payCost: false,
    startCooldown: true,
  });
  assert.deepEqual(api.schemeCastPlan({ lordFree: true }), {
    lordFree: true,
    respectCooldown: false,
    payCost: false,
    startCooldown: false,
  });
  assert.deepEqual(api.schemeCastPlan({}), {
    lordFree: false,
    respectCooldown: true,
    payCost: true,
    startCooldown: true,
  });
});

test('building messages are registered once', async () => {
  const buildings = await import('./features/buildings.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([buildings.wsHandlers])).sort(), [
    'build', 'cancel-build', 'demolish-building',
  ]);
});

test('transport messages are registered once', async () => {
  const transport = await import('./features/transport.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([transport.wsHandlers])).sort(), [
    'transport-resource', 'transport-task-cancel', 'transport-task-create', 'transport-task-pause', 'transport-task-resume',
  ]);
});

test('people messages are registered once', async () => {
  const people = await import('./features/people.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([people.wsHandlers])).sort(), [
    'gender-set', 'kinship-accept', 'kinship-propose', 'kinship-reject',
    'npc-abandon', 'npc-acquire', 'npc-breed', 'npc-captive-breed', 'npc-captive-execute',
    'npc-captive-marry', 'npc-captive-notice-close', 'npc-captive-notify', 'npc-captive-recall',
    'npc-captive-station', 'npc-child-abandon', 'npc-child-raise', 'npc-city-dismiss', 'npc-divorce',
    'npc-draw', 'npc-marry', 'npc-office-set', 'npc-ransom-offer', 'npc-ransom-reply', 'npc-recall', 'npc-release', 'npc-station',
  ]);
});

test('resources module loads and claims no messages', async () => {
  const resources = await import('./features/resources.js');
  assert.deepEqual(resources.wsHandlers, {});
  assert.equal(typeof resources.handleHttp, 'function');
});

test('city messages are registered once', async () => {
  const cities = await import('./features/cities.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([cities.wsHandlers])).sort(), [
    'abandon-city', 'cancel-recruit', 'city-defense-repair', 'city-defense-upgrade', 'move-capital', 'recruit-troops',
  ]);
});

test('march messages are registered once', async () => {
  const marches = await import('./features/marches.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([marches.wsHandlers])).sort(), [
    'attack', 'battle-detail', 'battle-dismiss', 'chase', 'estate-plunder', 'march-to', 'recall-march', 'reinforce-march', 'retarget-cell', 'retarget-march', 'return-conscript', 'station-march',
  ]);
});

test('faction messages are registered once', async () => {
  const factions = await import('./features/factions.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([factions.wsHandlers])).sort(), [
    'conscript-target-change', 'enfeoff', 'faction-badge-set', 'hegemony-choice', 'raise-rebel-price', 'troop-conscript',
    'vassal-cabinet', 'vassal-cabinet-apply', 'vassal-cabinet-apply-reply', 'vassal-cabinet-clear',
    'vassal-choice', 'vassal-deprive', 'vassal-garrison-cancel', 'vassal-garrison-start',
    'vassal-gift-city', 'vassal-gift-reply', 'vassal-mobilize', 'vassal-notice-close',
    'vassal-order-cancel', 'vassal-order-reply', 'vassal-rebel', 'vassal-refresh', 'vassal-request', 'vassal-response', 'vassal-tax',
  ]);
});

test('relief messages are registered once', async () => {
  const relief = await import('./features/relief.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([relief.wsHandlers])).sort(), [
    'aid-cancel', 'aid-request', 'relief-dispatch', 'relief-reply', 'relief-request',
  ]);
  assert.deepEqual(relief.httpClaims, []);
  assert.equal(relief.handleHttp({}, {}, new URL('http://localhost/nope')), false);
});

test('room messages and routes are registered once', async () => {
  const roomsFeature = await import('./features/rooms.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([roomsFeature.wsHandlers])).sort(), [
    'color', 'kick-player', 'leave-round', 'load-progress', 'name', 'ping', 'ready', 'room-invite', 'room-invite-answer', 'room-settings', 'round-return', 'start-room', 'stop', 'toggle-seat',
  ]);
  const keys = roomsFeature.httpClaims.map((item) => `${item.method} ${item.pathname}`).sort();
  assert.deepEqual(keys, [
    'GET /api/player-room-options',
    'GET /api/reconnect',
    'GET /api/room-lookup',
    'GET /api/rooms',
    'POST /api/leave-round',
    'POST /api/player-rooms',
  ]);
});

test('admin claims only the /api/admin prefix', async () => {
  const admin = await import('./features/admin.js');
  assert.deepEqual(admin.httpClaims, [{ method: '*', pathname: '/api/admin', prefix: true }]);
  assert.deepEqual(admin.wsHandlers, {});
});

test('duplicate http claim throws before listen', () => {
  assert.throws(
    () => mergeHttpClaims([[{ method: 'POST', pathname: '/api/login' }], [{ method: 'POST', pathname: '/api/login' }]]),
    /duplicate http claim: POST \/api\/login/,
  );
});

const MESSAGE_NAMES = [
  'name', 'color', 'ready', 'start-room', 'kick-player', 'leave-round', 'stop', 'round-return', 'ping', 'load-progress', 'toggle-seat', 'room-invite', 'room-invite-answer', 'room-settings',
  'build', 'cancel-build', 'demolish-building',
  'scheme-block', 'scheme-intel', 'scheme-steal', 'scheme-incite', 'scheme-fire', 'scheme-dagger', 'scheme-publicity', 'scheme-claim',
  'hegemony-choice', 'enfeoff', 'vassal-request', 'vassal-response', 'vassal-choice', 'vassal-notice-close',
  'vassal-garrison-start', 'vassal-garrison-cancel', 'lord-skill-use',
  'vassal-refresh', 'vassal-tax', 'vassal-cabinet', 'vassal-cabinet-apply', 'vassal-cabinet-apply-reply', 'vassal-cabinet-clear', 'vassal-gift-city', 'vassal-gift-reply', 'vassal-deprive',
  'vassal-rebel', 'raise-rebel-price', 'vassal-mobilize', 'vassal-order-reply', 'vassal-order-cancel', 'conscript-target-change', 'troop-conscript', 'return-conscript',
  'relief-request', 'relief-reply', 'relief-dispatch', 'aid-request', 'aid-cancel',
  'attack', 'battle-detail', 'battle-dismiss', 'march-to', 'recall-march', 'station-march', 'retarget-march', 'retarget-cell', 'reinforce-march', 'chase',
  'transport-resource', 'transport-task-create', 'transport-task-pause', 'transport-task-resume', 'transport-task-cancel',
  'abandon-city', 'city-defense-upgrade', 'city-defense-repair', 'fortress-build', 'fortress-repair', 'fortress-demolish', 'estate-build', 'estate-repair', 'estate-demolish', 'estate-plunder', 'move-capital', 'recruit-troops', 'cancel-recruit',
  'trade-create', 'trade-captives', 'trade-accept', 'trade-reject', 'trade-ignore', 'trade-counter',
  'chat', 'room-chat', 'pm', 'faction-chat', 'faction-badge-set',
  'friend-add', 'friend-accept', 'friend-reject', 'friend-remove',
  'recharge', 'buy',
  'gender-set', 'kinship-propose', 'kinship-reject', 'kinship-accept',
  'npc-draw', 'npc-abandon', 'npc-acquire', 'npc-marry', 'npc-divorce', 'npc-breed',
  'npc-captive-execute', 'npc-captive-notify', 'npc-captive-marry', 'npc-captive-station', 'npc-captive-recall',
  'npc-captive-breed', 'npc-station', 'npc-city-dismiss', 'npc-office-set', 'npc-recall', 'npc-ransom-offer',
  'npc-captive-notice-close', 'npc-ransom-reply', 'npc-release', 'npc-child-abandon', 'npc-child-raise',
  'tutorial-ack', 'tutorial-saw', 'tutorial-skip',
];

test('index registers every current message and http path once', async () => {
  const index = await import('./index.js');
  assert.deepEqual(Object.keys(index.wsHandlers).sort(), [...MESSAGE_NAMES].sort());
  const paths = index.httpClaims.map((item) => item.pathname);
  for (const path of ['/api/login', '/api/register', '/api/account', '/api/rooms', '/api/room-lookup', '/api/player-room-options', '/api/player-rooms', '/api/leave-round', '/api/reconnect', '/api/health', '/api/admin']) {
    assert.equal(paths.includes(path), true, path);
  }
  assert.throws(
    () => index.mergeWsHandlers([{ ping() {} }, { ping() {} }]),
    /duplicate ws handler: ping/,
  );
});

test('rank module serves ranked profile and claims', async () => {
  const rank = await import('./features/rank.js');
  assert.deepEqual(rank.wsHandlers, {});
  assert.deepEqual(rank.httpClaims, [
    { method: 'GET', pathname: '/api/ranked' },
    { method: 'POST', pathname: '/api/ranked/claim' },
  ]);
  assert.equal(rank.handleHttp({}, {}, new URL('http://localhost/nope')), false);
});

test('匹配房间跳过段位结算，排位房间仍结算', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /settlesRank\(currentRoom\(\)\?\.origin\)/);
  assert.match(source, /不能进入这间房间/);
  assert.match(source, /有人没有进入房间，匹配已取消/);
  assert.match(source, /closeReason: 'match-cancelled'/);
  assert.match(source, /scheduleMatchFlow\(room\)/);
  assert.match(source, /hallReturn/);
});

test('matchmaking module claims its hall routes', async () => {
  const matchmaking = await import('./features/matchmaking.js');
  assert.deepEqual(matchmaking.wsHandlers, {});
  assert.deepEqual(matchmaking.httpClaims.map((item) => `${item.method} ${item.pathname}`), [
    'GET /api/match/state',
    'GET /api/match/candidates',
    'POST /api/match/invite',
    'POST /api/match/answer',
    'POST /api/match/leave',
    'POST /api/match/start',
    'POST /api/match/cancel',
    'POST /api/match/ready',
    'POST /api/match/kick',
  ]);
});

test('client surfaces mention rank fields', () => {
  const hall = fs.readFileSync(new URL('../client/hall.html', import.meta.url), 'utf8');
  const profile = fs.readFileSync(new URL('../client/js/modules/profilePanel.js', import.meta.url), 'utf8');
  const picker = fs.readFileSync(new URL('../client/js/modules/roomPicker.js', import.meta.url), 'utf8');
  const chat = fs.readFileSync(new URL('../client/js/modules/chat.js', import.meta.url), 'utf8');
  const session = fs.readFileSync(new URL('../client/js/modules/session.js', import.meta.url), 'utf8');
  assert.match(hall, /id="profileRankLine"/);
  assert.match(hall, /id="profileTitles"/);
  assert.doesNotMatch(hall, /id="leaderboardBtn"/);
  assert.match(hall, /id="hallFindBtn"/);
  assert.match(hall, /id="findRoomCode"/);
  assert.match(picker, /房间号不正确/);
  assert.match(picker, /房间不存在/);
  assert.match(profile, /titleId/);
  assert.doesNotMatch(picker, /loadLeaderboard/);
  assert.match(chat, /还没有段位/);
  assert.match(chat, /爵位：/);
  assert.match(chat, /排行榜/);
  assert.match(session, /rankLine/);
  assert.match(hall, /id="rankedPage"/);
  assert.match(hall, /id="matchPage"/);
  assert.match(hall, /id="rankedTaskBtn"/);
  assert.match(hall, /id="rankedTaskPanel"/);
  assert.doesNotMatch(hall, /抽卡券奖励/);
  assert.match(session, /返回匹配组队/);
  assert.match(session, /返回排位组队/);
  assert.doesNotMatch(picker, /匹配模式还没开放/);
  assert.doesNotMatch(picker, /排位模式还没开放/);
});

test('导入地图时保留文件里的原编号', async () => {
  const { importedMapId } = await import('./features/admin.js');
  const admin = fs.readFileSync(new URL('../client/admin/admin.js', import.meta.url), 'utf8');
  const editor = fs.readFileSync(new URL('../client/js/mapEditorCore.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.equal(importedMapId('map-mxfhmheg7'), 'map-mxfhmheg7');
  assert.equal(importedMapId(' map-1 '), 'map-1');
  assert.equal(importedMapId(''), '');
  assert.equal(importedMapId('../map-1'), null);
  assert.match(editor, /id: map\.id/);
  assert.match(editor, /\/maps\/import/);
  assert.match(admin, /请先导入这张地图，再导入规则/);
  assert.match(server, /keptId: Boolean\(requested\)/);
  assert.match(server, /按原编号更新地图/);
});

test('规则城池等级不再要求先选地图', () => {
  const admin = fs.readFileSync(new URL('../client/admin/admin.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../client/admin/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /id="ruleMapSelect"/);
  assert.doesNotMatch(admin, /先选择地图/);
  assert.match(admin, /\[1, 2, 3, 4, 5, 6, 7, 8, 9, 10\]/);
});

test('创建规则按基础、城池、建筑、战斗、计谋、势力、人物分组', () => {
  const html = fs.readFileSync(new URL('../client/admin/index.html', import.meta.url), 'utf8');
  const admin = fs.readFileSync(new URL('../client/admin/admin.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  const roomFeature = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  const matchmaking = fs.readFileSync(new URL('./features/matchmaking.js', import.meta.url), 'utf8');
  const rooms = html.slice(html.indexOf('id="view-rooms"'), html.indexOf('id="view-createRoom"'));
  const ruleList = html.slice(html.indexOf('id="view-rules"'), html.indexOf('id="view-ruleEdit"'));
  const ruleEdit = html.slice(html.indexOf('id="view-ruleEdit"'), html.indexOf('id="view-maps"'));
  assert.match(rooms, /id="matchRoomRuleSelect"/);
  assert.match(rooms, /id="rankedRoomRuleSelect"/);
  assert.match(rooms, /默认开房设置/);
  assert.match(rooms, /id="roomAdminTabs"/);
  assert.match(rooms, /id="roomIdleMinutesInput"/);
  assert.match(rooms, /对局空闲解散/);
  assert.match(admin, /\/room-idle-minutes/);
  assert.match(server, /\/room-idle-minutes/);
  assert.doesNotMatch(rooms, /id="matchDraftSelect"/);
  assert.doesNotMatch(ruleList, /id="matchRoomRuleSelect"/);
  assert.match(ruleEdit, /data-rule-tab="economy"/);
  assert.match(ruleEdit, /data-rule-group="economy"[\s\S]*data-rule-entry="map"/);
  assert.match(admin, /增加方案/);
  assert.match(admin, /部队兵种/);
  assert.match(admin, /步兵/);
  assert.match(admin, /弓兵/);
  assert.match(admin, /骑兵/);
  assert.match(admin, /初始建筑/);
  assert.doesNotMatch(ruleEdit, /data-rule-tab="map"/);
  assert.match(ruleEdit, /data-rule-tab="city"/);
  assert.match(ruleEdit, /data-rule-tab="building"/);
  assert.match(ruleEdit, /data-rule-tab-pane="building"/);
  assert.match(ruleEdit, /data-rule-tab="battle"/);
  assert.match(ruleEdit, /data-rule-tab="scheme"/);
  assert.match(ruleEdit, /data-rule-tab="faction"/);
  assert.match(ruleEdit, /data-rule-tab="people"/);
  assert.match(ruleEdit, /data-rule-group="economy"[\s\S]*data-rule-entry="opening"/);
  assert.match(ruleEdit, /data-rule-entry="bots"/);
  assert.match(ruleEdit, /id="ruleBotFillEmpty"/);
  assert.match(ruleEdit, /id="ruleBotCount"/);
  assert.match(ruleEdit, /id="ruleBotScheme"/);
  assert.match(admin, /bots: \{/);
  assert.doesNotMatch(ruleEdit, /data-rule-tab="opening"/);
  assert.doesNotMatch(ruleEdit, /data-rule-tab-pane="opening"/);
  assert.doesNotMatch(ruleEdit, /data-rule-tab="condition"/);
  assert.match(ruleEdit, /id="matchLordSeconds"/);
  assert.match(ruleEdit, /id="rankedLordSeconds"/);
  assert.doesNotMatch(ruleEdit, /每升一星/);
  assert.match(html, /data-ranked-tab="settings"/);
  assert.match(html, /data-ranked-tab="rewards"/);
  assert.match(html, /段位奖励/);
  assert.match(html, /id="rankRewardTabs"/);
  assert.match(html, /id="rankPromotionList"/);
  assert.match(html, /id="rankSettingList"/);
  assert.match(html, /id="addRankSettingBtn"/);
  assert.doesNotMatch(html, /id="view-rankRewards"/);
  assert.match(admin, /增加\$\{name\}奖励/);
  assert.doesNotMatch(ruleEdit, /id="matchDraftSelect"/);
  assert.match(admin, /match: readMatchForm\(\)/);
  assert.match(admin, /\/match-room-rules/);
  assert.match(server, /\/rank-rewards/);
  assert.match(server, /match: storeRuleMatch\(body\.match\)/);
  assert.match(server, /const nextMatch = storeRuleMatch\(body\.match\)/);
  assert.match(server, /ruleSet\.match = nextMatch/);
  assert.match(roomFeature, /settings\.matchRuleId/);
  assert.match(roomFeature, /settings\.rankedRuleId/);
  assert.match(roomFeature, /built\.config\.fixed\.capacity = need/);
  assert.match(html, /id="view-rankedQueue"/);
  assert.doesNotMatch(html, /id="view-matchQueue"/);
  assert.match(html, /排位管理/);
  assert.doesNotMatch(html, /匹配管理/);
  assert.match(html, /id="roomAdminTabs"/);
  assert.match(admin, /\/queue-size/);
  assert.match(server, /\/queue-size/);
  assert.match(matchmaking, /settings\.matchRuleId/);
  assert.match(matchmaking, /api\.matchRuleSummary/);
});

test('ranked room keeps the chosen lord when refreshing an online profile', async () => {
  const { api, gate, rooms, inRoom } = await import('./runtime.js');
  const resources = await import('./features/resources.js');
  const roomState = {
    players: new Map(),
    roundProfiles: new Map(),
    cityAssignments: new Map(),
    cityOwners: new Map(),
    roundHonor: new Map(),
    roundResources: new Map(),
    roundLeft: new Set(),
    roundDeprived: new Set(),
    vassalInfo: new Map(),
  };
  const room = { id: 'room-lord-test', origin: 'ranked', state: roomState };
  const previousFallback = gate.fallbackState;
  const stubNames = [
    'playerCity', 'designatedMainCityId', 'mapCities', 'ensureRoundResources',
    'effectiveFactionBadgeOf', 'factionRootNameOf', 'playerTraitsOf', 'lordPublicOf',
    'premiumOfUid', 'capitalMovePublic', 'ownedCityIdsOf', 'roomBuildings', 'buildingsOf',
    'traitPointPercent',
  ];
  const stubs = Object.fromEntries(stubNames.map((name) => [name, api[name]]));
  api.playerCity = () => null;
  api.designatedMainCityId = () => '';
  api.mapCities = () => [];
  api.ensureRoundResources = () => ({ money: 0, food: 0, troops: 0, honor: 0 });
  api.effectiveFactionBadgeOf = (uid) => {
    api.roundProfileOf(uid);
    return { glyph: '', color: '', key: '' };
  };
  api.factionRootNameOf = () => '';
  api.playerTraitsOf = () => ({ politics: 1, commerce: 1, military: 1 });
  api.lordPublicOf = (id) => (Number(id) ? { id: Number(id), name: '枣祗' } : null);
  api.premiumOfUid = () => 0;
  api.capitalMovePublic = () => null;
  api.ownedCityIdsOf = () => [];
  api.roomBuildings = () => [];
  api.buildingsOf = () => [];
  api.traitPointPercent = () => 0;
  rooms.set(room.id, room);
  try {
    const player = {
      uid: 62, id: 'p62', name: '那骐铄', seat: 1, lordId: 1, color: '', avatar: '', cityIds: [],
    };
    inRoom(room, () => {
      roomState.players.set(player.uid, player);
      roomState.roundProfiles.set(player.uid, {
        uid: player.uid, id: player.id, name: player.name, seat: 1, lordId: 1,
      });
      const row = api.playerInfoRow(player);
      assert.equal(row.lord && row.lord.name, '枣祗');
      assert.equal(roomState.roundProfiles.get(player.uid).lordId, 1);
    });
  } finally {
    rooms.delete(room.id);
    gate.fallbackState = previousFallback;
    for (const [name, value] of Object.entries(stubs)) {
      if (value === undefined) delete api[name];
      else api[name] = value;
    }
  }
});

test('图穷匕见失败时由目标获得放出城的破城，成功后所有幕府移除该计谋', async () => {
  const lords = await import('./features/lords.js');
  await import('./features/schemes.js');
  await import('./features/cities.js');
  await import('./features/factions.js');
  const { api, createRoomState, rooms, inRoom } = await import('./runtime.js');
  let skillId = 0;
  let lordId = 0;
  for (let id = 1; id <= 40; id += 1) {
    const lord = typeof api.lordPublicOf === 'function' ? api.lordPublicOf(id) : null;
    const skill = lord && Array.isArray(lord.skills) ? lord.skills.find((row) => row.name === '图穷匕见') : null;
    if (!skill) continue;
    skillId = skill.id;
    lordId = id;
    break;
  }
  assert.ok(skillId, '图穷匕见技能不在主公库里');

  const roomState = createRoomState();
  roomState.phase = 'playing';
  const room = { id: 'room-dagger', state: roomState };
  const stock = { money: 20000 };
  const offers = [];
  const stubNames = [
    'buildingsOf', 'buildingsOfCity', 'playerCities', 'playerCity', 'buildingIdOf', 'mapCities',
    'activeRoundParticipants', 'cityLevelOf', 'mainCityIdOf', 'cityStockOf', 'addCityStock',
    'broadcastResources', 'broadcastMarchState', 'openVassalOffer', 'cfg', 'runtimeOf', 'lordDaggerSuccessRate',
  ];
  const stubs = Object.fromEntries(stubNames.map((name) => [name, api[name]]));
  const listen = (player) => {
    const box = [];
    player.ws = {
      readyState: 1,
      send(raw) { box.push(JSON.parse(raw)); },
    };
    player.heard = box;
    return player;
  };
  const caster = listen({
    uid: 91001, id: 'jing', name: '荆轲',
    cities: [{ id: 'c1', name: '蓟城', x: 1, y: 1 }, { id: 'c3', name: '副城', x: 2, y: 2 }],
    buildings: [
      { id: 'shogunate', key: 'sg-main', cityId: 'c1' },
      { id: 'shogunate', key: 'sg-sub', cityId: 'c3' },
    ],
  });
  const blocked = listen({
    uid: 91002, id: 'qin', name: '秦王',
    cities: [{ id: 'c2', name: '咸阳', x: 3, y: 3 }],
    buildings: [{ id: 'shogunate', key: 'sg-qin', cityId: 'c2' }],
  });
  const other = listen({
    uid: 91003, id: 'jing2', name: '荆轲二',
    cities: [{ id: 'b1', name: '易水', x: 4, y: 4 }],
    buildings: [{ id: 'shogunate', key: 'sg-b', cityId: 'b1' }],
  });
  const openTarget = listen({
    uid: 91004, id: 'zhao', name: '赵王',
    cities: [{ id: 'b2', name: '邯郸', x: 5, y: 5 }],
    buildings: [],
  });
  const people = [caster, blocked, other, openTarget];
  api.buildingsOf = (player) => player.buildings || [];
  api.buildingsOfCity = (player, cityId) => (player.buildings || []).filter((entry) => String(entry.cityId) === String(cityId));
  api.playerCities = (player) => player.cities || [];
  api.playerCity = (player) => (player.cities || [])[0] || null;
  api.buildingIdOf = (entry) => (entry && entry.id) || '';
  api.mapCities = () => people.flatMap((player) => player.cities);
  api.activeRoundParticipants = () => people;
  api.cityLevelOf = () => 1;
  api.mainCityIdOf = (uid) => (Number(uid) === other.uid ? 'b1' : 'c1');
  api.cityStockOf = () => stock;
  api.addCityStock = (_id, key, delta) => { stock[key] = (Number(stock[key]) || 0) + delta; };
  api.broadcastResources = () => {};
  api.broadcastMarchState = () => {};
  api.openVassalOffer = (battle, uid) => { offers.push({ battle, uid }); return true; };
  const previousCfg = api.cfg;
  api.cfg = () => {
    const base = typeof previousCfg === 'function' ? previousCfg() : {};
    return { ...base, daySeconds: base.daySeconds || 10, scheme: base.scheme || {} };
  };
  api.runtimeOf = () => ({ scheme: {} });
  let daggerRate = 100;
  api.lordDaggerSuccessRate = () => daggerRate;
  rooms.set(room.id, room);
  try {
    inRoom(room, () => {
      for (const player of people) {
        roomState.players.set(player.uid, player);
        roomState.roundPlayers.add(player.uid);
      }
      roomState.roundProfiles.set(caster.uid, { uid: caster.uid, lordId });
      roomState.roundProfiles.set(other.uid, { uid: other.uid, lordId });
      roomState.schemeState.set(blocked.uid, {
        blockActive: false,
        blocks: { 'sg-qin': { active: true, since: 1, paidDay: 1 } },
        cooldowns: {},
        byBuilding: {},
        results: [],
      });

      lords.wsHandlers['lord-skill-use'](caster, { skillId });
      const armed = caster.heard.find((msg) => msg.t === 'scheme-state');
      assert.deepEqual((armed && armed.daggerCities || []).slice().sort(), ['c1', 'c3']);
      assert.equal(armed && armed.daggerSuccessRate, 100);
      assert.equal(offers.length, 0);

      assert.equal(api.runDaggerScheme(caster, { buildingKey: 'sg-main', cityId: 'c1' }), false);
      assert.equal(offers.length, 0);
      assert.deepEqual(api.lordDaggerCities(caster.uid).slice().sort(), ['c1', 'c3']);

      const latestToast = () => [...caster.heard].reverse().find((msg) => msg.t === 'toast');
      roomState.occupationShields.set('c2', Date.now() + 86400000);
      assert.equal(api.runDaggerScheme(caster, { buildingKey: 'sg-main', cityId: 'c2' }), false);
      assert.equal(offers.length, 0);
      assert.match(String(latestToast() && latestToast().text), /占领保护/);
      assert.deepEqual(api.lordDaggerCities(caster.uid).slice().sort(), ['c1', 'c3']);
      roomState.occupationShields.delete('c2');

      roomState.vassalInfo.set(blocked.uid, { lordUid: caster.uid, cabinet: false });
      assert.equal(api.runDaggerScheme(caster, { buildingKey: 'sg-main', cityId: 'c2' }), false);
      assert.match(String(latestToast() && latestToast().text), /附庸/);
      roomState.vassalInfo.set(blocked.uid, { lordUid: caster.uid, cabinet: true });
      assert.equal(api.runDaggerScheme(caster, { buildingKey: 'sg-main', cityId: 'c2' }), false);
      assert.match(String(latestToast() && latestToast().text), /内阁/);
      roomState.vassalInfo.delete(blocked.uid);
      roomState.vassalInfo.set(caster.uid, { lordUid: blocked.uid, cabinet: false });
      assert.equal(api.runDaggerScheme(caster, { buildingKey: 'sg-main', cityId: 'c2' }), false);
      assert.match(String(latestToast() && latestToast().text), /领主/);
      roomState.vassalInfo.set(caster.uid, { lordUid: 1, cabinet: false });
      roomState.vassalInfo.set(blocked.uid, { lordUid: 1, cabinet: true });
      assert.equal(api.runDaggerScheme(caster, { buildingKey: 'sg-main', cityId: 'c2' }), false);
      assert.match(String(latestToast() && latestToast().text), /内阁/);
      assert.equal(offers.length, 0);
      assert.deepEqual(api.lordDaggerCities(caster.uid).slice().sort(), ['c1', 'c3']);
      roomState.vassalInfo.clear();

      assert.equal(api.runDaggerScheme(caster, { buildingKey: 'sg-sub', cityId: 'c2' }), true);
      assert.equal(offers.length, 1);
      assert.equal(offers[0].uid, blocked.uid);
      assert.equal(offers[0].battle.cityId, 'c3');
      assert.equal(offers[0].battle.daggerSeize, true);
      assert.equal(offers[0].battle.defender.uid, caster.uid);
      assert.ok(caster.heard.some((msg) => msg.t === 'toast' && msg.category === 'warn' && String(msg.text).includes('图穷匕见')));
      assert.ok(caster.heard.some((msg) => msg.t === 'player-notice' && msg.kind === 'warn' && String(msg.text).includes('图穷匕见')));
      assert.ok(blocked.heard.some((msg) => msg.t === 'toast' && msg.category === 'warn' && String(msg.text).includes('图穷匕见')));
      assert.ok(blocked.heard.some((msg) => msg.t === 'player-notice' && msg.kind === 'warn' && String(msg.text).includes('图穷匕见')));
      assert.deepEqual(api.lordDaggerCities(caster.uid), []);

      assert.equal(api.runDaggerScheme(caster, { buildingKey: 'sg-main', cityId: 'c2' }), false);
      assert.equal(offers.length, 1);

      lords.wsHandlers['lord-skill-use'](other, { skillId });
      assert.deepEqual(api.lordDaggerCities(other.uid), ['b1']);
      daggerRate = 0;
      assert.equal(api.runDaggerScheme(other, { buildingKey: 'sg-b', cityId: 'b2' }), true);
      assert.equal(offers.length, 2);
      assert.equal(offers[1].uid, openTarget.uid);
      assert.equal(offers[1].battle.cityId, 'b1');
      assert.notEqual(offers[1].battle.daggerSeize, true);
      assert.equal(offers[1].battle.defender.uid, other.uid);
      assert.deepEqual(api.lordDaggerCities(other.uid), []);

      daggerRate = 100;
      api.resetLordSkills();
      lords.wsHandlers['lord-skill-use'](other, { skillId });
      assert.deepEqual(api.lordDaggerCities(other.uid), ['b1']);
      assert.equal(api.runDaggerScheme(other, { buildingKey: 'sg-b', cityId: 'b2' }), true);
      assert.equal(offers.length, 3);
      assert.equal(offers[2].uid, other.uid);
      assert.equal(offers[2].battle.cityId, 'b2');
      assert.notEqual(offers[2].battle.daggerSeize, true);
      assert.equal(offers[2].battle.defender.uid, openTarget.uid);
      assert.ok(other.heard.some((msg) => msg.t === 'toast' && msg.category === 'warn' && String(msg.text).includes('图穷匕见')));
      assert.ok(other.heard.some((msg) => msg.t === 'player-notice' && msg.kind === 'warn' && String(msg.text).includes('图穷匕见')));
      assert.ok(openTarget.heard.some((msg) => msg.t === 'toast' && msg.category === 'warn' && String(msg.text).includes('图穷匕见')));
      assert.ok(openTarget.heard.some((msg) => msg.t === 'player-notice' && msg.kind === 'warn' && String(msg.text).includes('图穷匕见')));
      assert.deepEqual(api.lordDaggerCities(other.uid), []);
      assert.equal(stock.money, 11000);
    });
  } finally {
    rooms.delete(room.id);
    for (const [name, value] of Object.entries(stubs)) {
      if (value === undefined) delete api[name];
      else api[name] = value;
    }
  }
});

test('地图编辑超过 1 小时未保存就退出', async () => {
  const { mapEditLockDecision, MAP_EDIT_UNSAVED_MS } = await import('./features/admin.js');
  const start = 1_000_000;
  const hour = MAP_EDIT_UNSAVED_MS;
  const held = mapEditLockDecision({ username: 'wt', at: start + hour, since: start }, 'wt', start + hour);
  assert.equal(held.expired, false);
  assert.equal(held.since, start);
  const expired = mapEditLockDecision({ username: 'wt', at: start + hour, since: start }, 'wt', start + hour + 1);
  assert.equal(expired.expired, true);
  const saved = mapEditLockDecision({ username: 'wt', at: start + hour, since: start + hour }, 'wt', start + hour + hour);
  assert.equal(saved.expired, false);
  assert.equal(saved.since, start + hour);
  const fresh = mapEditLockDecision(null, 'wt', start);
  assert.equal(fresh.expired, false);
  assert.equal(fresh.since, start);
  const other = mapEditLockDecision({ username: 'wt', since: start }, 'ccc', start + hour + 1);
  assert.equal(other.expired, false);
  assert.equal(other.since, start + hour + 1);

  const admin = fs.readFileSync(new URL('../client/admin/admin.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.match(server, /code: 'edit-expired'/);
  assert.match(server, /markMapEditSaved\(map\.id, adminUser\)/);
  assert.match(admin, /function forceLeaveMapEdit/);
  assert.match(admin, /error\.code === 'edit-expired'\) forceLeaveMapEdit/);
  assert.match(admin, /switchView\('rooms'\)/);
});

test('强制结束游戏规则编辑后，占用心跳会被拒绝', async () => {
  const { closeRuleEditors, ruleEditClosed } = await import('./features/admin.js');
  const now = 5_000_000;
  assert.equal(ruleEditClosed(now, now).ok, true);
  const rejected = ruleEditClosed(now, now + 1);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 'edit-lock');
  assert.match(rejected.error, /强制结束/);
  const closed = closeRuleEditors(now, 1000);
  assert.equal(closed.until, now + 1000);
  assert.equal(ruleEditClosed(now + 999).ok, false);
  assert.equal(ruleEditClosed(now + 1000).ok, true);
  closeRuleEditors(Date.now(), 0);

  const server = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.match(server, /p === '\/rule-sets\/close-editors'/);
  assert.match(server, /kind === 'rule'\) \{\s*const closed = ruleEditClosed\(\)/);
});
