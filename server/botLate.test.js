import assert from 'node:assert/strict';
import test from 'node:test';
import { botLateState, pickLateAllyTarget, lateAttackTarget, lordHaulIssue, lordBarracksIssue, seekAllyDayRoll, cabinetPromoteIssue, cabinetApplyIssue, memberHaulKind, memberProduceIssue } from './botLate.js';

function facts(extra = {}) {
  return {
    victory: { roomMode: 'hegemony' },
    diplomacy: { relations: extra.relations || [] },
    resources: {
      self: { id: 'B1', cities: [{ id: 'c0', isMain: true }] },
      players: [
        { id: 'B1', cities: [{ id: 'c0', isMain: true }] },
        { id: 'B2', cities: [{ id: 'c9', isMain: true }] },
      ],
    },
    ...extra.facts,
  };
}

test('hegemony phases follow the first relation and whether the bot has joined', () => {
  const open = botLateState({
    facts: facts(),
    query: { neighbors: [{ id: 'n1', neutral: true, attackable: true }] },
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 } },
    selfId: 'B1',
    day: 4,
  });
  assert.equal(open.hegemony, true);
  assert.equal(open.anyRelation, false);
  assert.equal(open.joined, false);
  assert.equal(open.preferAttack, true);
  assert.equal(open.seekAlly, false);
  assert.equal(open.assault, false);

  const seen = botLateState({
    facts: facts({ relations: [{ lordId: 'B8', vassalId: 'B9' }] }),
    query: { neighbors: [{ id: 'n1', neutral: true, attackable: true }] },
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 } },
    selfId: 'B1',
    day: 4,
  });
  assert.equal(seen.anyRelation, true);
  assert.equal(seen.joined, false);
  assert.equal(seen.seekAlly, true);
  assert.equal(seen.preferAttack, false);
  assert.equal(seen.assault, false);

  const joined = botLateState({
    facts: facts({ relations: [{ lordId: 'B2', vassalId: 'B1' }] }),
    query: { neighbors: [] },
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 5 } },
    selfId: 'B1',
    day: 4,
  });
  assert.equal(joined.joined, true);
  assert.equal(joined.assault, true);
  assert.equal(joined.seekAlly, false);

  const endless = botLateState({
    facts: facts({ facts: { victory: { roomMode: 'endless' } } }),
    query: { neighbors: [] },
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 100 } },
    selfId: 'B1',
    day: 4,
  });
  assert.equal(endless.hegemony, false);
  assert.equal(endless.preferAttack, false);
  assert.equal(endless.seekAlly, false);
  assert.equal(endless.assault, false);
});

test('seek roll is stable for the same bot and day', () => {
  assert.equal(seekAllyDayRoll('B1', 4), seekAllyDayRoll('B1', 4));
  const always = botLateState({
    facts: facts(),
    query: {},
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 100 } },
    selfId: 'B1',
    day: 4,
  });
  assert.equal(always.seekAlly, true);
  assert.equal(always.preferAttack, false);
});

test('a vassal is not the lord and split follows the seated switch', () => {
  const state = botLateState({
    facts: facts({ relations: [{ lordId: 'B2', vassalId: 'B1', money: 9999, food: 9999, troops: 9999 }] }),
    query: { highestCitiesLeft: 1, neighbors: [] },
    weights: { late: { allowAlly: 1, allowSplit: 0 } },
  });
  assert.equal(state.member, true);
  assert.equal(state.joined, true);
  assert.equal(state.isLord, false);
  assert.equal(state.lordId, 'B2');
  assert.equal(state.lordMainCityId, 'c9');
  assert.equal(state.allowSplit, false);
  assert.equal(state.split, false);
});

test('late ally prefers the side that already holds more highest cities', () => {
  const target = pickLateAllyTarget({
    resources: {
      day: 20,
      self: { id: 'B1' },
      players: [
        { id: 'B1', cities: [{ id: 'a' }] },
        { id: 'B2', cities: [{ id: 'b' }, { id: 'c' }] },
        { id: 'B3', cities: [{ id: 'd' }] },
      ],
    },
    diplomacy: { relations: [] },
  }, {
    cities: [
      { id: 'h1', level: 2, ownerId: 'B2' },
      { id: 'h2', level: 2, ownerId: 'B2' },
      { id: 'n1', level: 1, ownerId: 'B1', neighborIds: ['n2'] },
      { id: 'n2', level: 1, ownerId: 'B3', neighborIds: ['n1'] },
    ],
  }, 'B1', { memory: {} });
  assert.equal(target.id, 'B2');
  assert.equal(target.kind, 'apply');
});

test('ally target skips players who already joined a faction', () => {
  const target = pickLateAllyTarget({
    resources: {
      day: 20,
      self: { id: 'B1' },
      players: [
        { id: 'B1', cities: [{ id: 'a' }] },
        { id: 'B2', cities: [{ id: 'b' }, { id: 'c' }] },
        { id: 'B3', cities: [{ id: 'd' }] },
      ],
    },
    diplomacy: { relations: [{ lordId: 'B2', vassalId: 'B4' }] },
  }, {
    cities: [
      { id: 'h1', level: 2, ownerId: 'B2' },
      { id: 'h2', level: 2, ownerId: 'B2' },
      { id: 'n1', level: 1, ownerId: 'B1', neighborIds: ['n2'] },
      { id: 'n2', level: 1, ownerId: 'B3', neighborIds: ['n1'] },
    ],
  }, 'B1', { memory: {} });
  assert.equal(target.id, 'B3');
});

test('late target is the highest city when it can be attacked, otherwise the stepping neighbor', () => {
  const map = {
    cities: [
      { id: 'home', neighborIds: ['step'], ownerId: 'B1' },
      { id: 'step', neighborIds: ['home', 'peak'], ownerId: '', level: 1 },
      { id: 'peak', neighborIds: ['step'], ownerId: 'P9', level: 2 },
    ],
  };
  const open = lateAttackTarget({
    lastHighest: { id: 'peak', attackable: true, ownerId: 'P9' },
    neighbors: [{ id: 'peak', attackable: true, level: 2 }],
  }, map);
  assert.equal(open.id, 'peak');
  const step = lateAttackTarget({
    lastHighest: { id: 'peak', attackable: false, ownerId: 'P9' },
    neighbors: [{ id: 'step', attackable: true, level: 1, neutral: true }],
  }, map);
  assert.equal(step.id, 'step');
});

test('a vassal hauls only the assigned resource to the lord main city', () => {
  const issue = lordHaulIssue({
    rules: { recruitPrice: 10, recruitPayKind: 'money' },
    resources: {
      self: {
        id: 'B1',
        cities: [{ id: 'c0', isMain: true, resources: { money: 80, food: 40 } }],
      },
    },
    diplomacy: {
      relations: [{ lordId: 'B2', vassalId: 'B1', money: 5000, food: 5000 }],
    },
    transports: { tasks: [] },
  }, {
    member: true,
    split: true,
    lordMainCityId: 'lord-main',
  });
  assert.equal(issue.command, 'transport-resource');
  assert.equal(issue.args.targetCityId, 'lord-main');
  assert.equal(issue.args.sourceCityId, 'c0');
  assert.equal(issue.args.kind, 'food');
  assert.equal(issue.args.amount, 40);
});

test('a food hauler still hauls food when money is only the recruit reserve', () => {
  const issue = lordHaulIssue({
    rules: { recruitPrice: 10, recruitPayKind: 'money' },
    resources: {
      self: {
        id: 'B1',
        cities: [{ id: 'c0', isMain: true, resources: { money: 30, food: 40 } }],
      },
    },
    diplomacy: {
      relations: [{ lordId: 'B2', vassalId: 'B1' }],
    },
    transports: { tasks: [] },
  }, {
    member: true,
    split: true,
    lordMainCityId: 'lord-main',
  });
  assert.equal(issue.command, 'transport-resource');
  assert.equal(issue.args.kind, 'food');
  assert.equal(issue.args.amount, 40);
});

test('cabinet haul kinds follow food, food, money by cabinet order', () => {
  const relations = [
    { lordId: 'B9', vassalId: 'B3', cabinet: true, cabinetAt: 30 },
    { lordId: 'B9', vassalId: 'B1', cabinet: true, cabinetAt: 10 },
    { lordId: 'B9', vassalId: 'B2', cabinet: true, cabinetAt: 20 },
    { lordId: 'B9', vassalId: 'B4', cabinet: false },
  ];
  const facts = { resources: { self: { id: 'B1' } }, diplomacy: { relations } };
  assert.equal(memberHaulKind(facts, 'B1'), 'food');
  assert.equal(memberHaulKind({ ...facts, resources: { self: { id: 'B2' } } }, 'B2'), 'food');
  assert.equal(memberHaulKind({ ...facts, resources: { self: { id: 'B3' } } }, 'B3'), 'money');
  assert.equal(memberHaulKind({ ...facts, resources: { self: { id: 'B4' } } }, 'B4'), 'food');
});

test('the third cabinet hauls spare money and keeps three recruits', () => {
  const issue = lordHaulIssue({
    rules: { recruitPrice: 10, recruitPayKind: 'money' },
    resources: {
      self: {
        id: 'B3',
        cities: [{ id: 'c0', isMain: true, resources: { money: 80, food: 40 } }],
      },
    },
    diplomacy: {
      relations: [
        { lordId: 'B9', vassalId: 'B1', cabinet: true, cabinetAt: 10 },
        { lordId: 'B9', vassalId: 'B2', cabinet: true, cabinetAt: 20 },
        { lordId: 'B9', vassalId: 'B3', cabinet: true, cabinetAt: 30 },
      ],
    },
    transports: { tasks: [] },
  }, {
    member: true,
    split: true,
    lordMainCityId: 'lord-main',
  });
  assert.equal(issue.command, 'transport-resource');
  assert.equal(issue.args.kind, 'money');
  assert.equal(issue.args.amount, 50);
});

test('haul stays off when split is closed or the lord city is unknown', () => {
  const facts = {
    rules: { recruitPrice: 10, recruitPayKind: 'money' },
    resources: { self: { cities: [{ id: 'c0', resources: { money: 80, food: 40 } }] } },
    transports: { tasks: [] },
  };
  assert.equal(lordHaulIssue(facts, { member: true, split: false, lordMainCityId: 'lord-main' }), null);
  assert.equal(lordHaulIssue(facts, { member: true, split: true, lordMainCityId: '' }), null);
});

const barracksRules = {
  buildingLimit: 4,
  buildings: [
    { id: 'field', enabled: true, maxCount: 4, costMoney: 30, costFood: 0 },
    { id: 'market', enabled: true, maxCount: 2, costMoney: 50, costFood: 10 },
    { id: 'barracks', enabled: true, maxCount: 3, costMoney: 60, costFood: 20 },
    { id: 'archerBarracks', enabled: true, maxCount: 3, costMoney: 60, costFood: 20 },
    { id: 'cavalryBarracks', enabled: true, maxCount: 3, costMoney: 60, costFood: 20 },
  ],
};

test('a lord with followers demolishes a field before building a missing barracks', () => {
  const issue = lordBarracksIssue({
    rules: barracksRules,
    resources: {
      self: {
        cities: [{ id: 'c0', isMain: true, buildingCount: 2, resources: { money: 200, food: 200 } }],
        buildings: {
          completed: [
            { id: 'field', cityId: 'c0' },
            { id: 'barracks', cityId: 'c0' },
          ],
          pending: [],
        },
      },
    },
  }, { joined: true, split: true, isLord: true, hasFollowers: true, member: false });
  assert.equal(issue.command, 'demolish-building');
  assert.equal(issue.args.id, 'field');
  assert.equal(issue.args.cityId, 'c0');
});

test('a lord builds the missing barracks type when a slot is free', () => {
  const issue = lordBarracksIssue({
    rules: barracksRules,
    resources: {
      self: {
        cities: [{ id: 'c0', isMain: true, buildingCount: 1, resources: { money: 200, food: 200 } }],
        buildings: { completed: [{ id: 'barracks', cityId: 'c0' }], pending: [] },
      },
    },
  }, { joined: true, split: true, isLord: true, hasFollowers: true, member: false });
  assert.equal(issue.command, 'build');
  assert.equal(issue.args.id, 'archerBarracks');
});

test('vassals do not demolish fields for barracks', () => {
  const issue = lordBarracksIssue({
    rules: barracksRules,
    resources: {
      self: {
        cities: [{ id: 'c0', isMain: true, buildingCount: 1, resources: { money: 200, food: 200 } }],
        buildings: { completed: [{ id: 'field', cityId: 'c0' }], pending: [] },
      },
    },
  }, { joined: true, split: true, isLord: false, hasFollowers: false, member: true });
  assert.equal(issue, null);
});

test('a lord promotes a vassal while a cabinet seat remains', () => {
  const issue = cabinetPromoteIssue({
    split: true, isLord: true, member: false, cabinetOpen: true, promoteVassalId: 'B2',
  });
  assert.equal(issue.command, 'vassal-cabinet');
  assert.equal(issue.args.vassalId, 'B2');
});

test('a vassal applies for cabinet while a seat remains', () => {
  const issue = cabinetApplyIssue({
    split: true, member: true, cabinet: false, cabinetOpen: true,
  });
  assert.equal(issue.command, 'vassal-cabinet-apply');
});

test('cabinet conversion stops when split is closed or seats are full', () => {
  assert.equal(cabinetPromoteIssue({ split: false, isLord: true, member: false, cabinetOpen: true, promoteVassalId: 'B2' }), null);
  assert.equal(cabinetApplyIssue({ split: true, member: true, cabinet: false, cabinetOpen: false }), null);
});

const produceRules = {
  buildingLimit: 4,
  buildings: [
    { id: 'field', enabled: true, maxCount: 4, costMoney: 30, costFood: 0, produce: 'food' },
    { id: 'market', enabled: true, maxCount: 2, costMoney: 50, costFood: 10, produce: 'money' },
  ],
  farm: { buildMoney: 100, defense: 10 },
  market: { buildMoney: 100, defense: 10 },
};

test('a food hauler builds a field in a city that still has a slot', () => {
  const issue = memberProduceIssue({
    rules: produceRules,
    resources: {
      self: {
        id: 'B1',
        cities: [
          { id: 'c0', isMain: true, buildingCount: 1, resources: { money: 200, food: 40 } },
          { id: 'c1', buildingCount: 0, resources: { money: 200, food: 40 } },
        ],
        buildings: { completed: [{ id: 'field', cityId: 'c0' }], pending: [] },
      },
    },
    diplomacy: { relations: [{ lordId: 'B9', vassalId: 'B1', cabinet: true, cabinetAt: 10 }] },
  }, null, { member: true, split: true });
  assert.equal(issue.command, 'build');
  assert.equal(issue.args.id, 'field');
  assert.equal(['c0', 'c1'].includes(issue.args.cityId), true);
});

test('a food hauler fills the next city after the main city is full', () => {
  const issue = memberProduceIssue({
    rules: produceRules,
    resources: {
      self: {
        id: 'B1',
        cities: [
          { id: 'c0', isMain: true, buildingCount: 4, resources: { money: 200, food: 40 } },
          { id: 'c1', buildingCount: 0, resources: { money: 200, food: 40 } },
        ],
        buildings: {
          completed: [
            { id: 'field', cityId: 'c0' },
            { id: 'field', cityId: 'c0' },
            { id: 'field', cityId: 'c0' },
            { id: 'field', cityId: 'c0' },
          ],
          pending: [],
        },
      },
    },
    diplomacy: { relations: [{ lordId: 'B9', vassalId: 'B1', cabinet: true, cabinetAt: 10 }] },
  }, null, { member: true, split: true });
  assert.equal(issue.command, 'build');
  assert.equal(issue.args.id, 'field');
  assert.equal(issue.args.cityId, 'c1');
});

test('a money hauler builds a market instead of a field', () => {
  const issue = memberProduceIssue({
    rules: produceRules,
    resources: {
      self: {
        id: 'B3',
        cities: [{ id: 'c0', isMain: true, buildingCount: 0, resources: { money: 200, food: 40 } }],
        buildings: { completed: [], pending: [] },
      },
    },
    diplomacy: {
      relations: [
        { lordId: 'B9', vassalId: 'B1', cabinet: true, cabinetAt: 10 },
        { lordId: 'B9', vassalId: 'B2', cabinet: true, cabinetAt: 20 },
        { lordId: 'B9', vassalId: 'B3', cabinet: true, cabinetAt: 30 },
      ],
    },
  }, null, { member: true, split: true });
  assert.equal(issue.command, 'build');
  assert.equal(issue.args.id, 'market');
  assert.equal(issue.args.cityId, 'c0');
});

test('a food hauler builds a farm on a free outer cell when inner fields are full', () => {
  const issue = memberProduceIssue({
    rules: produceRules,
    resources: {
      self: {
        id: 'B1',
        cities: [{ id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 4, resources: { money: 200, food: 40 } }],
        buildings: {
          completed: [
            { id: 'field', cityId: 'c0' },
            { id: 'field', cityId: 'c0' },
            { id: 'field', cityId: 'c0' },
            { id: 'field', cityId: 'c0' },
          ],
          pending: [],
        },
      },
    },
    diplomacy: { relations: [{ lordId: 'B9', vassalId: 'B1', cabinet: true, cabinetAt: 10 }] },
    estates: [],
    fortresses: [],
  }, {
    width: 3,
    height: 3,
    grid: ['......', '000000', '......'],
    cities: [{ id: 'c0', x: 1, y: 1 }],
  }, { member: true, split: true });
  assert.equal(issue.command, 'estate-build');
  assert.equal(issue.args.kind, 'farm');
  assert.equal(issue.args.cityId, 'c0');
  assert.equal(issue.args.x === 1 && issue.args.y === 1, false);
});

test('member produce stays off when split is closed', () => {
  assert.equal(memberProduceIssue({
    rules: produceRules,
    resources: { self: { id: 'B1', cities: [{ id: 'c0', buildingCount: 0, resources: { money: 200, food: 40 } }] } },
    diplomacy: { relations: [{ lordId: 'B9', vassalId: 'B1' }] },
  }, null, { member: true, split: false }), null);
});
