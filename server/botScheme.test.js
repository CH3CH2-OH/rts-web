import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultBotScheme, normalizeBotSchemeStore, runBotScheme } from './botScheme.js';

function world({ roomMode, victoryMode, troops, food, honor, otherHonor }) {
  return {
    facts: {
      victory: { roomMode, victoryMode: victoryMode || 'honor' },
      resources: {
        day: 4,
        self: {
          id: 'B1',
          factionRootId: 'B1',
          resources: { troops, food, honor: honor || 0 },
          cities: [{ id: 'c0', isMain: true }],
        },
        players: [
          { id: 'B1', factionRootId: 'B1', resources: { troops, food, honor: honor || 0 }, cities: [{ id: 'c0' }] },
          { id: 'P2', factionRootId: 'P2', resources: { honor: otherHonor || 0 }, cities: [{ id: 'c1' }] },
        ],
      },
    },
    map: {
      cities: [
        { id: 'c0', x: 1, y: 1, level: 3, factionRootId: 'B1', ownerId: 'B1', attackable: false },
        { id: 'c1', x: 4, y: 2, level: 3, factionRootId: 'P2', ownerId: 'P2', attackable: true },
      ],
    },
  };
}

function run(input, mind) {
  return runBotScheme({ ...input, selfId: 'B1', mind, scheme: defaultBotScheme() });
}

test('parallel victory and upkeep each issue one command', () => {
  const first = run(world({ roomMode: 'hegemony', troops: 40, food: 200 }));
  const commands = first.issues.filter((issue) => issue.command).map((issue) => issue.command);
  assert.deepEqual(commands, ['attack', 'recruit-troops']);
  assert.equal(first.issues[0].args.cityId, 'c1');
  assert.equal(first.issues[0].args.sources[0].cityId, 'c0');
  assert.equal(first.issues[0].args.sources[0].troops, 30);
  assert.equal(first.issues[0].args.x, 4);
  assert.equal(first.issues[1].args.cityId, 'c0');
  assert.equal(first.issues[1].args.qty, 10);
});

test('low troops follow the last highest city instead of attacking', () => {
  const result = run(world({ roomMode: 'hegemony', troops: 10, food: 5 }));
  const victory = result.issues.find((issue) => issue.branch === 'victory');
  assert.equal(victory.command, 'vassal-request');
  assert.equal(victory.args.kind, 'invite');
  assert.equal(victory.args.playerId, 'P2');
  assert.equal(result.issues.some((issue) => issue.command === 'recruit-troops'), false);
});

test('held while does not issue the attack again', () => {
  const first = run(world({ roomMode: 'hegemony', troops: 40, food: 200 }));
  const mind = {
    branches: {
      victory: { command: 'attack', args: first.issues[0].args, while: first.issues[0].while },
    },
    rejected: {},
  };
  const second = run(world({ roomMode: 'hegemony', troops: 40, food: 200 }), mind);
  assert.equal(second.issues.some((issue) => issue.branch === 'victory'), false);
  assert.equal(second.issues.some((issue) => issue.command === 'recruit-troops'), true);
});

test('failed while releases the held attack', () => {
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 200 });
  sample.map.cities[1].factionRootId = 'B1';
  const mind = {
    branches: {
      victory: {
        command: 'attack',
        args: { cityId: 'c1', x: 4, y: 2 },
        while: { op: 'eq', fact: 'query.highestCitiesLeft', value: 1 },
      },
    },
    rejected: {},
  };
  const result = run(sample, mind);
  const release = result.issues.find((issue) => issue.release);
  assert.equal(release.previous.command, 'attack');
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});

test('a rejected command is not repeated on the same facts', () => {
  const input = world({ roomMode: 'hegemony', troops: 40, food: 200 });
  const first = run(input);
  const attack = first.issues.find((issue) => issue.command === 'attack');
  const mind = { branches: {}, rejected: { [attack.key]: first.stamp } };
  const second = run(input, mind);
  assert.equal(second.issues.some((issue) => issue.command === 'attack'), false);
});

test('a rejected invite falls through to a cabinet application', () => {
  const input = world({ roomMode: 'hegemony', troops: 10, food: 5 });
  const first = run(input);
  const invite = first.issues.find((issue) => issue.command === 'vassal-request');
  const mind = { branches: {}, rejected: { [invite.key]: first.stamp } };
  const second = run(input, mind);
  const victory = second.issues.find((issue) => issue.branch === 'victory');
  assert.equal(victory.args.kind, 'apply');
});

test('honor mode blocks the leader instead of taking the last hegemony city', () => {
  const result = run(world({ roomMode: 'endless', victoryMode: 'honor', troops: 40, food: 200, honor: 5, otherHonor: 20 }));
  const victory = result.issues.find((issue) => issue.branch === 'victory');
  assert.equal(victory.command, 'attack');
  assert.equal(victory.args.cityId, 'c1');
  assert.equal(victory.title, '拦住领先者');
});

test('each scheme keeps its own tree', () => {
  const store = normalizeBotSchemeStore({
    schemes: [
      defaultBotScheme(),
      { id: 'hold', name: '固守', root: { id: 'root', type: 'action', title: '待命', command: null } },
    ],
  });
  assert.equal(store.ok, true);
  assert.deepEqual(store.schemes.map((scheme) => scheme.id), ['default', 'hold']);
  const win = store.schemes[0].root.children[0].children[0];
  assert.equal(win.type, 'action');
  assert.equal(win.command, 'attack');
  assert.equal(win.score, 80);
  const input = world({ roomMode: 'hegemony', troops: 40, food: 200 });
  const result = runBotScheme({ scheme: store.schemes[0], facts: input.facts, map: input.map, selfId: 'B1' });
  assert.equal(result.issues[0].command, 'attack');
  assert.equal(result.issues[0].args.sources[0].troops, 30);
  const old = normalizeBotSchemeStore({ daily: { maxActions: 3 } });
  assert.equal(old.ok, false);
  assert.equal(old.schemes[0].id, 'default');
});

test('score formula below the threshold is skipped', () => {
  const scheme = {
    root: {
      id: 'only',
      type: 'score',
      children: [
        {
          id: 'thin',
          when: [],
          score: { base: 10, add: [{ fact: 'query.marchTroops', weight: 1 }], threshold: 50 },
          then: { type: 'action', command: 'attack', args: {} },
        },
        { id: 'stay', when: [], score: 1, then: { type: 'action', command: null } },
      ],
    },
  };
  const input = world({ roomMode: 'hegemony', troops: 10, food: 10 });
  const result = runBotScheme({ scheme, facts: input.facts, map: input.map, selfId: 'B1' });
  assert.equal(result.issues.some((issue) => issue.command), false);
});
