import assert from 'node:assert/strict';
import test from 'node:test';
import { botSeatPlan, isBot } from './features/bots.js';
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
        assert.equal(typeof bot.botScheme.config, 'object');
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
