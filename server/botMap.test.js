import assert from 'node:assert/strict';
import test from 'node:test';
import { api, createRoomState, inRoom, rooms } from './runtime.js';

test('a bot keeps the room logical map and can preview a route', async () => {
  const { isBot } = await import('./features/bots.js');
  const room = { id: 'bot-map-test', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const live = {
    id: 'map-1',
    name: '测试图',
    width: 4,
    height: 1,
    grid: ['0001..02'],
    terrain: [['sand']],
    decor: [['tree']],
    cellAttrs: null,
    cities: [
      { id: 'front', name: '云中城', x: 0, y: 0, level: 3 },
      { id: 'near', name: '凉州城', x: 1, y: 0, level: 1 },
      { id: 'far', name: '锦城', x: 3, y: 0, level: 2 },
    ],
  };
  const previous = {
    roomMap: api.roomMap,
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    shortestPath: api.shortestPath,
  };
  api.roomMap = () => live;
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.visibleResourceFacts = () => ({
    players: [
      {
        id: 'B2',
        name: '机器人1',
        factionRootId: 'B2',
        cities: [{ id: 'front', x: 0, y: 0 }],
      },
      {
        id: 'P9',
        name: '对方',
        factionRootId: 'P9',
        cities: [{ id: 'near', x: 1, y: 0 }],
      },
    ],
    self: { id: 'B2' },
  });
  api.shortestPath = (map, start, goal) => {
    assert.equal(map.grid[0], '0001..02');
    assert.equal(map.terrain, undefined);
    assert.deepEqual(start, { x: 0, y: 0 });
    assert.deepEqual(goal, { x: 1, y: 0 });
    return [start, goal];
  };
  try {
    inRoom(room, () => {
      room.state.players.set(-2, { uid: -2, id: 'B2', role: 'player', seat: 2, bot: true, name: '机器人1' });
      assert.equal(api.refreshMatchBotFacts(), 1);
      const bot = room.state.players.get(-2);
      assert.equal(isBot(bot), true);
      assert.equal(bot.botMap.decor, undefined);
      const front = bot.botMap.cities.find((city) => city.id === 'front');
      const near = bot.botMap.cities.find((city) => city.id === 'near');
      const far = bot.botMap.cities.find((city) => city.id === 'far');
      assert.equal(front.attackable, false);
      assert.equal(front.occupied, true);
      assert.equal(near.attackable, true);
      assert.equal(near.occupied, true);
      assert.equal(near.ownerName, '对方');
      assert.equal(far.attackable, false);
      assert.equal(far.occupied, false);
      assert.equal(front.neighbors.find((city) => city.id === 'near').occupied, true);
      assert.equal(front.neighbors.some((city) => city.id === 'far'), false);
      const route = api.botRoutePreview(-2, 'front', 'near');
      assert.equal(route.hops, 1);
      live.grid[0] = 'changed';
      assert.equal(bot.botMap.grid[0], '0001..02');
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});
