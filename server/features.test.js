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
    'POST /api/account',
    'POST /api/login',
    'POST /api/register',
  ]);
});

test('chat messages are registered once', async () => {
  const chat = await import('./features/chat.js');
  const handlers = mergeWsHandlers([chat.wsHandlers]);
  assert.deepEqual(Object.keys(handlers).sort(), [
    'chat', 'gchat', 'group-create', 'group-dissolve', 'group-invite', 'group-join', 'group-leave', 'pm', 'room-chat',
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
    'scheme-block', 'scheme-claim', 'scheme-fire', 'scheme-incite', 'scheme-intel', 'scheme-publicity', 'scheme-steal',
  ]);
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
    'attack', 'chase', 'march-to', 'recall-march', 'reinforce-march', 'retarget-cell', 'retarget-march', 'station-march',
  ]);
});

test('faction messages are registered once', async () => {
  const factions = await import('./features/factions.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([factions.wsHandlers])).sort(), [
    'conscript-target-change', 'enfeoff', 'hegemony-choice', 'raise-rebel-price', 'troop-conscript',
    'vassal-cabinet', 'vassal-cabinet-apply', 'vassal-cabinet-apply-reply', 'vassal-cabinet-clear',
    'vassal-choice', 'vassal-deprive', 'vassal-garrison-cancel', 'vassal-garrison-start',
    'vassal-gift-city', 'vassal-gift-reply', 'vassal-mobilize', 'vassal-notice-close',
    'vassal-order-cancel', 'vassal-order-reply', 'vassal-rebel', 'vassal-refresh', 'vassal-request', 'vassal-response', 'vassal-tax',
  ]);
});

test('relief messages are registered once', async () => {
  const relief = await import('./features/relief.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([relief.wsHandlers])).sort(), [
    'relief-dispatch', 'relief-reply', 'relief-request',
  ]);
  assert.deepEqual(relief.httpClaims, []);
  assert.equal(relief.handleHttp({}, {}, new URL('http://localhost/nope')), false);
});

test('room messages and routes are registered once', async () => {
  const roomsFeature = await import('./features/rooms.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([roomsFeature.wsHandlers])).sort(), [
    'color', 'kick-player', 'leave-round', 'load-progress', 'name', 'ping', 'ready', 'round-return', 'start-room', 'stop',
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
  'name', 'color', 'ready', 'start-room', 'kick-player', 'leave-round', 'stop', 'round-return', 'ping', 'load-progress', 'toggle-seat',
  'build', 'cancel-build', 'demolish-building',
  'scheme-block', 'scheme-intel', 'scheme-steal', 'scheme-incite', 'scheme-fire', 'scheme-publicity', 'scheme-claim',
  'hegemony-choice', 'enfeoff', 'vassal-request', 'vassal-response', 'vassal-choice', 'vassal-notice-close',
  'vassal-garrison-start', 'vassal-garrison-cancel', 'lord-skill-use',
  'vassal-refresh', 'vassal-tax', 'vassal-cabinet', 'vassal-cabinet-apply', 'vassal-cabinet-apply-reply', 'vassal-cabinet-clear', 'vassal-gift-city', 'vassal-gift-reply', 'vassal-deprive',
  'vassal-rebel', 'raise-rebel-price', 'vassal-mobilize', 'vassal-order-reply', 'vassal-order-cancel', 'conscript-target-change', 'troop-conscript', 'return-conscript',
  'relief-request', 'relief-reply', 'relief-dispatch', 'aid-request', 'aid-cancel',
  'attack', 'march-to', 'recall-march', 'station-march', 'retarget-march', 'retarget-cell', 'reinforce-march', 'chase',
  'transport-resource', 'transport-task-create', 'transport-task-pause', 'transport-task-resume', 'transport-task-cancel',
  'abandon-city', 'city-defense-upgrade', 'city-defense-repair', 'move-capital', 'recruit-troops', 'cancel-recruit',
  'trade-create', 'trade-captives', 'trade-accept', 'trade-reject', 'trade-ignore', 'trade-counter',
  'chat', 'room-chat', 'pm', 'group-create', 'group-invite', 'group-join', 'group-leave', 'group-dissolve', 'gchat',
  'friend-add', 'friend-accept', 'friend-reject', 'friend-remove',
  'recharge', 'buy',
  'gender-set', 'kinship-propose', 'kinship-reject', 'kinship-accept',
  'npc-draw', 'npc-abandon', 'npc-acquire', 'npc-marry', 'npc-divorce', 'npc-breed',
  'npc-captive-execute', 'npc-captive-notify', 'npc-captive-marry', 'npc-captive-station', 'npc-captive-recall',
  'npc-captive-breed', 'npc-station', 'npc-city-dismiss', 'npc-office-set', 'npc-recall', 'npc-ransom-offer',
  'npc-captive-notice-close', 'npc-ransom-reply', 'npc-release', 'npc-child-abandon', 'npc-child-raise',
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

test('创建规则的匹配标签页和地图、资源、条件并列', () => {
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
  assert.match(rooms, /服务器创建房间/);
  assert.doesNotMatch(rooms, /id="matchDraftSelect"/);
  assert.doesNotMatch(ruleList, /id="matchRoomRuleSelect"/);
  assert.match(ruleEdit, /data-rule-tab="map"/);
  assert.match(ruleEdit, /data-rule-tab="resource"/);
  assert.match(ruleEdit, /data-rule-tab="condition"/);
  assert.match(ruleEdit, /data-rule-tab="match"/);
  assert.match(ruleEdit, /data-rule-tab-pane="match"/);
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
  assert.match(html, /id="view-matchQueue"/);
  assert.match(html, /排位管理/);
  assert.match(html, /匹配管理/);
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
