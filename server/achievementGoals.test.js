import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-goals-'));
process.env.RTS_DATA_DIR = dataDir;

const ACTION_IDS = [
  'recruit-npc-1',
  'appoint-official-1',
  'lord-skill-1',
  'transport-1',
  'build-wall-1',
  'scheme-1',
];

test('新的局内目标写进目录，完成一次就发 5 点荣誉', async () => {
  const { api, createRoomState, gate, roomContext, state } = await import('./runtime.js');
  await import('./features/achievements.js');
  const list = api.achievementCatalog();
  const added = list.filter((row) => ACTION_IDS.includes(row.id));
  assert.equal(added.length, ACTION_IDS.length);
  for (const row of added) {
    assert.equal(row.count, 1);
    assert.equal(row.rewardType, 'honor');
    assert.equal(row.rewardAmount, 5);
  }
  assert.equal(api.achievementCatalog().filter((row) => ACTION_IDS.includes(row.id)).length, ACTION_IDS.length);

  const meta = api.achievementFormMeta();
  for (const id of ['recruitNpc', 'appointOfficial', 'lordSkill', 'transport', 'buildWall', 'scheme']) {
    assert.ok(meta.conditions.some((item) => item.id === id));
  }

  const room = createRoomState();
  gate.fallbackState = room;
  const resources = { honor: 1 };
  roomContext.run(room, () => {
    state.phase = 'playing';
    state.players.set(7, { uid: 7, name: '甲', ws: null });
    api.resourcesOf = () => resources;
    api.noteGoalEvent(7, 'scheme');
    assert.equal(state.goalProgress.get(7).counts.scheme, 1);
    assert.ok(state.goalProgress.get(7).done.includes('scheme-1'));
    assert.equal(resources.honor, 6);

    api.noteGoalEvent(7, 'scheme');
    assert.equal(state.goalProgress.get(7).counts.scheme, 2);
    assert.equal(state.goalProgress.get(7).done.filter((id) => id === 'scheme-1').length, 1);
    assert.equal(resources.honor, 6);

    const kept = api.normalizeGoalRow(state.goalProgress.get(7));
    assert.equal(kept.counts.scheme, 2);
    assert.equal(kept.counts.transport, 0);
    assert.deepEqual(kept.done, ['scheme-1']);
  });
});
