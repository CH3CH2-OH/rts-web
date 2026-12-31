import assert from 'node:assert/strict';
import test from 'node:test';
import { botSeatPlan, isBot } from './features/bots.js';
import './features/resources.js';
import { api, createRoomState, inRoom, rooms } from './runtime.js';

test('bot seats fill open seats up to the configured count', () => {
  assert.deepEqual(botSeatPlan({
    fillEmpty: true,
    count: 2,
    capacity: 6,
    humanSeats: [1, 3],
    closedSeats: [2],
    origin: '',
  }), [4, 5]);
});

test('bot seats stay empty when the rule is off, nobody is seated, or the room is a match', () => {
  const base = { fillEmpty: true, count: 2, capacity: 6, humanSeats: [1], closedSeats: [], origin: '' };
  assert.deepEqual(botSeatPlan({ ...base, fillEmpty: false }), []);
  assert.deepEqual(botSeatPlan({ ...base, humanSeats: [] }), []);
  assert.deepEqual(botSeatPlan({ ...base, count: 0 }), []);
  assert.deepEqual(botSeatPlan({ ...base, origin: 'match' }), []);
  assert.deepEqual(botSeatPlan({ ...base, origin: 'ranked' }), []);
  assert.deepEqual(botSeatPlan({ ...base, origin: 'tutorial' }), []);
});

test('each room copies only the scheme it selected', () => {
  const room = { id: 'bot-scheme-pick', origin: '', closedSeats: [], state: createRoomState() };
  rooms.set(room.id, room);
  const previousCfg = api.cfg;
  const previousSchemes = api.botSchemes;
  const previousCatalog = api.lordCatalog;
  const previousBadge = api.factionBadgeForColor;
  api.botSchemes = [
    { id: 'default', name: '默认方案', root: { id: 'root', type: 'parallel', title: '并行', children: [] } },
    { id: 'hold', name: '固守', root: { id: 'root', type: 'action', title: '待命', command: null, args: {} } },
  ];
  api.cfg = () => ({ capacity: 4, bots: { fillEmpty: true, count: 1, schemeId: 'hold' } });
  api.lordCatalog = [{ id: 7, name: '测试主公' }];
  api.factionBadgeForColor = () => ({ glyph: '', color: '', key: '' });
  try {
    inRoom(room, () => {
      room.state.players.set(1, { uid: 1, role: 'player', seat: 1, name: '玩家' });
      api.seatMatchBots();
      const bot = [...room.state.players.values()].find(isBot);
      assert.equal(bot.botScheme.id, 'hold');
      assert.equal(bot.botScheme.root.type, 'action');
      assert.equal(bot.botScheme.root.command, null);
    });
  } finally {
    rooms.delete(room.id);
    api.botSchemes = previousSchemes;
    if (previousCfg === undefined) delete api.cfg;
    else api.cfg = previousCfg;
    if (previousCatalog === undefined) delete api.lordCatalog;
    else api.lordCatalog = previousCatalog;
    if (previousBadge === undefined) delete api.factionBadgeForColor;
    else api.factionBadgeForColor = previousBadge;
  }
});

test('seating copies the scheme onto the bot and leaving removes only bots', () => {
  const room = { id: 'bot-seat-test', origin: '', closedSeats: [], state: createRoomState() };
  rooms.set(room.id, room);
  const previousCfg = api.cfg;
  const previousCatalog = api.lordCatalog;
  const previousBadge = api.factionBadgeForColor;
  api.cfg = () => ({ capacity: 4, bots: { fillEmpty: true, count: 2, schemeId: 'default' } });
  api.lordCatalog = [{ id: 7, name: '测试主公' }];
  api.factionBadgeForColor = () => ({ glyph: '', color: '', key: '' });
  try {
    inRoom(room, () => {
      room.state.players.set(1, { uid: 1, role: 'player', seat: 1, name: '玩家' });
      const names = api.seatMatchBots();
      assert.deepEqual(names, ['机器人1', '机器人2']);
      const bots = [...room.state.players.values()].filter(isBot);
      assert.equal(bots.length, 2);
      assert.deepEqual(bots.map((bot) => bot.seat), [2, 3]);
      for (const bot of bots) {
        assert.equal(bot.ready, true);
        assert.equal(bot.ws, null);
        assert.equal(bot.lordId, 7);
        assert.equal(bot.lordRandom, false);
        assert.equal(bot.botScheme.id, 'default');
        assert.equal(bot.botScheme.root.type, 'parallel');
        assert.ok(bot.uid < 0);
      }
      assert.deepEqual(api.clearMatchBots(), ['机器人1', '机器人2']);
      assert.equal([...room.state.players.values()].some(isBot), false);
      assert.equal(room.state.players.has(1), true);
    });
  } finally {
    rooms.delete(room.id);
    if (previousCfg === undefined) delete api.cfg;
    else api.cfg = previousCfg;
    if (previousCatalog === undefined) delete api.lordCatalog;
    else api.lordCatalog = previousCatalog;
    if (previousBadge === undefined) delete api.factionBadgeForColor;
    else api.factionBadgeForColor = previousBadge;
  }
});

test('each seated bot copies its roster name and brain', () => {
  const room = { id: 'bot-roster-seat', origin: '', closedSeats: [], state: createRoomState() };
  rooms.set(room.id, room);
  const previousCfg = api.cfg;
  const previousSchemes = api.botSchemes;
  const previousRoster = api.botRoster;
  const previousWeights = api.botWeights;
  const previousCatalog = api.lordCatalog;
  const previousBadge = api.factionBadgeForColor;
  api.botSchemes = [
    { id: 'default', name: '默认方案', root: { id: 'root', type: 'parallel', title: '并行', children: [] } },
    { id: 'hold', name: '固守', root: { id: 'root', type: 'action', title: '待命', command: null, args: {} } },
  ];
  api.botRoster = [
    { name: '张角', style: 'aggressive' },
    { name: '陈平', style: 'diplomatic' },
  ];
  api.botWeights = { daily: { maxActions: 3 } };
  api.cfg = () => ({ capacity: 4, bots: { fillEmpty: true, count: 2, schemeId: 'default' } });
  api.lordCatalog = [{ id: 7, name: '测试主公' }];
  api.factionBadgeForColor = () => ({ glyph: '', color: '', key: '' });
  try {
    inRoom(room, () => {
      room.state.players.set(1, { uid: 1, role: 'player', seat: 1, name: '玩家' });
      api.seatMatchBots();
      const bots = [...room.state.players.values()].filter(isBot).sort((a, b) => a.seat - b.seat);
      assert.equal(bots[0].name, '张角');
      assert.equal(bots[0].botStyle, 'aggressive');
      assert.equal(bots[1].name, '陈平');
      assert.equal(bots[1].botStyle, 'diplomatic');
      assert.equal(bots[1].botWeightConfig.daily.maxActions, 3);
      assert.equal(bots[0].botWeightConfig.plan.probeTroops, 3);
      assert.equal(bots[1].botWeightConfig.plan.probeTroops, 3);
      assert.equal(bots[0].botWeightConfig.late.allowAlly, 1);
      assert.equal(bots[0].botWeightConfig.late.allowSplit, 1);
      assert.equal(bots[0].botWeightConfig.late.seekRate, 5);
    });
  } finally {
    rooms.delete(room.id);
    api.botSchemes = previousSchemes;
    api.botRoster = previousRoster;
    api.botWeights = previousWeights;
    if (previousCfg === undefined) delete api.cfg;
    else api.cfg = previousCfg;
    if (previousCatalog === undefined) delete api.lordCatalog;
    else api.lordCatalog = previousCatalog;
    if (previousBadge === undefined) delete api.factionBadgeForColor;
    else api.factionBadgeForColor = previousBadge;
  }
});

test('snapshot restore puts match bots back on their old seats', () => {
  const room = { id: 'bot-restore-seat', origin: '', closedSeats: [], state: createRoomState() };
  rooms.set(room.id, room);
  const previousCfg = api.cfg;
  const previousRoster = api.botRoster;
  const previousCatalog = api.lordCatalog;
  const previousBadge = api.factionBadgeForColor;
  api.botRoster = [];
  api.cfg = () => ({ capacity: 5, bots: { fillEmpty: true, count: 1, schemeId: 'default' } });
  api.lordCatalog = [{ id: 7, name: '测试主公' }];
  api.factionBadgeForColor = () => ({ glyph: '', color: '', key: '' });
  try {
    inRoom(room, () => {
      room.state.phase = 'playing';
      room.state.roundPlayers = new Set([219, -1]);
      room.state.roundLeft = new Set();
      room.state.roundProfiles = new Map([
        [219, { uid: 219, id: 'P-219', name: '1234', seat: 1 }],
        [-1, { uid: -1, id: 'B1', name: '机器人1', seat: 2, cityId: 'c-huang', homeCityId: 'c-huang', cityIds: ['c-huang'], lordId: 7 }],
      ]);
      api.restoreMatchBots();
      const bot = room.state.players.get(-1);
      assert.equal(!!bot, true);
      assert.equal(isBot(bot), true);
      assert.equal(bot.name, '机器人1');
      assert.equal(bot.seat, 2);
      assert.equal(bot.botStyle, 'steady');
      assert.equal(bot.cityId, 'c-huang');
    });
  } finally {
    rooms.delete(room.id);
    api.botRoster = previousRoster;
    if (previousCfg === undefined) delete api.cfg;
    else api.cfg = previousCfg;
    if (previousCatalog === undefined) delete api.lordCatalog;
    else api.lordCatalog = previousCatalog;
    if (previousBadge === undefined) delete api.factionBadgeForColor;
    else api.factionBadgeForColor = previousBadge;
  }
});

test('round profile keeps the seated bot style', () => {
  const room = { id: 'bot-profile-style', origin: '', closedSeats: [], state: createRoomState() };
  rooms.set(room.id, room);
  const previousCfg = api.cfg;
  const previousRoster = api.botRoster;
  const previousCatalog = api.lordCatalog;
  const previousBadge = api.factionBadgeForColor;
  api.botRoster = [{ name: '张角', style: 'aggressive' }];
  api.cfg = () => ({ capacity: 4, bots: { fillEmpty: true, count: 1, schemeId: 'default' } });
  api.lordCatalog = [{ id: 7, name: '测试主公' }];
  api.factionBadgeForColor = () => ({ glyph: '', color: '', key: '' });
  const previousPlayerCity = api.playerCity;
  const previousOwned = api.ownedCityIdsOf;
  const previousMain = api.designatedMainCityId;
  api.playerCity = (player) => (player && player.cityId ? { id: player.cityId, name: player.cityName || '' } : null);
  api.ownedCityIdsOf = (uid) => {
    const player = room.state.players.get(Number(uid));
    return player && player.cityId ? [player.cityId] : [];
  };
  api.designatedMainCityId = (player) => (player && player.cityId) || '';
  try {
    inRoom(room, () => {
      room.state.phase = 'playing';
      room.state.roundProfiles = new Map();
      room.state.players.set(1, { uid: 1, role: 'player', seat: 1, name: '玩家' });
      api.seatMatchBots();
      const bot = [...room.state.players.values()].find(isBot);
      const profile = api.roundProfileOf(bot.uid);
      assert.equal(profile.botStyle, 'aggressive');
      room.state.players.delete(bot.uid);
      const restored = api.roundProfileOf(bot.uid);
      assert.equal(restored.botStyle, 'aggressive');
    });
  } finally {
    rooms.delete(room.id);
    api.botRoster = previousRoster;
    if (previousCfg === undefined) delete api.cfg;
    else api.cfg = previousCfg;
    if (previousCatalog === undefined) delete api.lordCatalog;
    else api.lordCatalog = previousCatalog;
    if (previousBadge === undefined) delete api.factionBadgeForColor;
    else api.factionBadgeForColor = previousBadge;
    if (previousPlayerCity === undefined) delete api.playerCity;
    else api.playerCity = previousPlayerCity;
    if (previousOwned === undefined) delete api.ownedCityIdsOf;
    else api.ownedCityIdsOf = previousOwned;
    if (previousMain === undefined) delete api.designatedMainCityId;
    else api.designatedMainCityId = previousMain;
  }
});

test('an empty roster still seats scheme bots from the room scheme', () => {
  const room = { id: 'bot-roster-fallback', origin: '', closedSeats: [], state: createRoomState() };
  rooms.set(room.id, room);
  const previousCfg = api.cfg;
  const previousRoster = api.botRoster;
  const previousCatalog = api.lordCatalog;
  const previousBadge = api.factionBadgeForColor;
  api.botRoster = [];
  api.cfg = () => ({ capacity: 4, bots: { fillEmpty: true, count: 1, schemeId: 'default' } });
  api.lordCatalog = [{ id: 7, name: '测试主公' }];
  api.factionBadgeForColor = () => ({ glyph: '', color: '', key: '' });
  try {
    inRoom(room, () => {
      room.state.players.set(1, { uid: 1, role: 'player', seat: 1, name: '玩家' });
      api.seatMatchBots();
      const bot = [...room.state.players.values()].find(isBot);
      assert.equal(bot.name, '机器人1');
      assert.equal(bot.botStyle, 'steady');
      assert.equal(bot.botScheme.id, 'default');
    });
  } finally {
    rooms.delete(room.id);
    api.botRoster = previousRoster;
    if (previousCfg === undefined) delete api.cfg;
    else api.cfg = previousCfg;
    if (previousCatalog === undefined) delete api.lordCatalog;
    else api.lordCatalog = previousCatalog;
    if (previousBadge === undefined) delete api.factionBadgeForColor;
    else api.factionBadgeForColor = previousBadge;
  }
});
