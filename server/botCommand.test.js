import assert from 'node:assert/strict';
import test from 'node:test';
import { botCommandCatalog } from './features/bots.js';
import { api, createRoomState, inRoom, rooms } from './runtime.js';

test('the command catalog lists in-match actions and skips the lobby', () => {
  const rows = botCommandCatalog();
  const names = rows.map((row) => row.name);
  assert.equal(new Set(names).size, names.length);
  for (const name of ['attack', 'transport-task-create', 'vassal-cabinet-apply', 'lord-skill-use', 'npc-draw']) {
    assert.equal(names.includes(name), true);
  }
  for (const name of ['ready', 'start-room', 'recharge', 'ping', 'tutorial-skip', 'buy', 'trade-create', 'trade-accept']) {
    assert.equal(names.includes(name), false);
  }
  assert.equal(rows.find((row) => row.name === 'attack').group, '行军');
});

test('issuing a catalog command uses the same handler as a human', () => {
  const room = { id: 'bot-command-test', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = api.wsHandlers;
  const seen = [];
  api.wsHandlers = {
    attack(player, msg) {
      seen.push({ uid: player.uid, cityId: msg.cityId });
      return { accepted: true };
    },
  };
  try {
    inRoom(room, () => {
      room.state.players.set(-3, { uid: -3, id: 'B3', role: 'player', bot: true, ws: null, windowStart: 0, windowCount: 0 });
      const issued = api.issueBotCommand(-3, 'attack', { cityId: 'near' });
      assert.equal(issued.ok, true);
      assert.deepEqual(seen, [{ uid: -3, cityId: 'near' }]);
      assert.equal(issued.result.accepted, true);
      const refused = api.issueBotCommand(-3, 'ready', {});
      assert.equal(refused.ok, false);
      assert.equal(seen.length, 1);
    });
  } finally {
    rooms.delete(room.id);
    if (previous === undefined) delete api.wsHandlers;
    else api.wsHandlers = previous;
  }
});
