import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, rooms, inRoom } from './runtime.js';
import * as lords from './features/lords.js';
import './features/marches.js';

function listen(player) {
  const box = [];
  player.ws = {
    readyState: 1,
    send(raw) { box.push(JSON.parse(raw)); },
  };
  player.heard = box;
  return player;
}

test('水淹七军只减己方势力城池范围内的非己方部队', async () => {
  let skillId = 0;
  let lordId = 0;
  for (let id = 1; id <= 40; id += 1) {
    const lord = typeof api.lordPublicOf === 'function' ? api.lordPublicOf(id) : null;
    const skill = lord && Array.isArray(lord.skills) ? lord.skills.find((row) => row.name === '水淹七军') : null;
    if (!skill) continue;
    skillId = skill.id;
    lordId = id;
    break;
  }
  assert.ok(skillId, '水淹七军技能不在主公库里');

  const roomState = createRoomState();
  roomState.phase = 'playing';
  const room = { id: 'room-flood', state: roomState };
  const caster = listen({ uid: 7, id: 'guan', name: '关羽' });
  const enemy = listen({ uid: 8, id: 'cao', name: '曹操' });
  const ally = listen({ uid: 11, id: 'vassal', name: '附庸' });
  const stranger = listen({ uid: 12, id: 'stranger', name: '路人' });
  const cities = [
    { id: 'ours', name: '荆州' },
    { id: 'vassal', name: '江陵' },
    { id: 'other', name: '许昌' },
  ];
  const marches = {
    road: {
      id: 'road', uid: 8, role: 'attack', status: 'marching', targetCityId: 'ours', troops: 5, cell: { x: 0, y: 0 },
    },
    land: {
      id: 'land', uid: 8, role: 'move', status: 'marching', troops: 3, cell: { x: 1, y: 0 },
    },
    elsewhere: {
      id: 'elsewhere', uid: 8, role: 'attack', status: 'marching', targetCityId: 'other', troops: 6, cell: { x: 3, y: 0 },
    },
    own: {
      id: 'own', uid: 11, role: 'attack', status: 'marching', targetCityId: 'ours', troops: 7, cell: { x: 1, y: 0 },
    },
    back: {
      id: 'back', uid: 8, role: 'attack', status: 'returning', targetCityId: 'ours', troops: 4, cell: { x: 0, y: 0 },
    },
    support: {
      id: 'support', uid: 8, role: 'support', supportSide: 'attacker', status: 'marching', targetCityId: 'ours', troops: 2, cell: { x: 0, y: 0 },
    },
    defend: {
      id: 'defend', uid: 8, role: 'support', supportSide: 'defender', status: 'marching', targetCityId: 'ours', troops: 5, cell: { x: 0, y: 0 },
    },
    both: {
      id: 'both', uid: 8, playerId: 'cao', playerName: '曹操', role: 'attack', status: 'fighting',
      targetCityId: 'ours', troops: 8, initialTroops: 8, battleId: 'B-flood', cell: { x: 1, y: 0 },
    },
    vassalRoad: {
      id: 'vassalRoad', uid: 8, role: 'attack', status: 'marching', targetCityId: 'vassal', troops: 9, cell: { x: 2, y: 0 },
    },
    last: {
      id: 'last', uid: 8, role: 'attack', status: 'fighting', targetCityId: 'ours', troops: 1, cell: { x: 0, y: 0 },
    },
  };
  const stubNames = ['roomMap', 'cityIndexAt', 'marchCellAt', 'factionRootUid', 'bumpMarchStruct', 'broadcastResources', 'broadcastMarchState', 'cfg'];
  const stubs = Object.fromEntries(stubNames.map((name) => [name, api[name]]));
  api.roomMap = () => ({ cities });
  api.cityIndexAt = (_map, x) => (x === 1 ? 0 : x === 2 ? 1 : x === 3 ? 2 : -1);
  api.marchCellAt = (march) => march.cell || null;
  api.factionRootUid = (uid) => (Number(uid) === 11 ? 7 : Number(uid));
  api.bumpMarchStruct = () => {};
  api.broadcastResources = () => {};
  api.broadcastMarchState = () => {};
  api.cfg = () => ({ daySeconds: 10 });
  rooms.set(room.id, room);
  try {
    inRoom(room, () => {
      for (const player of [caster, enemy, ally, stranger]) {
        roomState.players.set(player.uid, player);
        roomState.roundPlayers.add(player.uid);
      }
      roomState.roundProfiles.set(caster.uid, { uid: caster.uid, lordId });
      roomState.cityOwners.set('ours', 7);
      roomState.cityOwners.set('vassal', 11);
      roomState.cityOwners.set('other', 12);
      const battle = {
        id: 'B-flood',
        cityId: 'ours',
        cityName: '荆州',
        field: false,
        attacker: { uid: 8, id: 'cao', name: '曹操' },
        defender: { uid: 7, id: 'guan', name: '关羽' },
        attackerMarchId: 'both',
        defenderMarchId: '',
        attackerTroops: 8,
        defenderTroops: 6,
        initialAttacker: 8,
        initialDefender: 6,
        attackerArmies: [{ marchId: 'both', initial: 8 }],
        defenderArmies: [{ marchId: '', garrison: true, initial: 6 }],
        attackerCursor: 0,
        defenderCursor: 0,
        attackerSupportMarchIds: [],
        supportMarchIds: [],
        parties: [],
        startedAt: Date.now(),
        lossIntervalMs: 4000,
      };
      roomState.battles.set(battle.id, battle);
      for (const march of Object.values(marches)) roomState.marches.set(march.id, march);
      lords.wsHandlers['lord-skill-use'](caster, { skillId });
      assert.equal(marches.road.troops, 5);
      assert.equal(marches.support.troops, 2);
      assert.equal(marches.vassalRoad.troops, 8);
      assert.equal(marches.last.troops, 1);
      assert.equal(roomState.marches.has('last'), true);
      assert.equal(marches.land.troops, 2);
      assert.equal(marches.both.troops, 7);
      assert.equal(battle.attackerTroops, 7);
      assert.equal(battle.initialAttacker, 7);
      assert.equal(battle.defenderTroops, 6);
      const shown = api.battleRow(battle).attackerPlayers;
      assert.equal(shown.length, 1);
      assert.equal(shown[0].troops, 7);
      assert.equal(marches.elsewhere.troops, 6);
      assert.equal(marches.own.troops, 7);
      assert.equal(marches.back.troops, 4);
      assert.equal(marches.defend.troops, 5);
      const reply = caster.heard.find((msg) => msg.t === 'lord-skill-result');
      assert.equal(String(reply && reply.text || '').includes('3'), true);
      const lossNotes = (player) => player.heard.filter((msg) => msg.t === 'player-notice' && msg.kind === 'loss');
      const lossToasts = (player) => player.heard.filter((msg) => msg.t === 'toast' && msg.category === 'loss');
      const paired = (player, snippet) => {
        assert.equal(lossNotes(player).some((msg) => String(msg.text).includes(snippet)), true);
        assert.equal(lossToasts(player).some((msg) => String(msg.text).includes(snippet)), true);
      };
      paired(caster, '荆州');
      paired(caster, '2');
      paired(ally, '江陵');
      paired(ally, '1');
      paired(enemy, '荆州');
      paired(enemy, '2');
      paired(enemy, '江陵');
      assert.equal(lossNotes(stranger).length, 0);
      assert.equal(lossToasts(stranger).length, 0);
    });
  } finally {
    rooms.delete(room.id);
    for (const [name, value] of Object.entries(stubs)) {
      if (value === undefined) delete api[name];
      else api[name] = value;
    }
  }
});
