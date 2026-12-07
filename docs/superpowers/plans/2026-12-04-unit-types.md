# 兵种 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把兵分成步兵、弓兵、骑兵，招兵、库存、运输、出征和交战都按兵种计算，克制时 1 换 2。

**Architecture:** 克制、选目标和裁兵顺序放在 `server/unitTypes.js`。城池库存保存三个数，`troops` 只是和。行军记录 `unitType`。城池战和野战按每一支部队重算伤害；堡垒战仍是双方合计各减 1。弓兵营和骑兵营进游戏规则，效果只作用于这座城的对应兵种。

**Tech Stack:** Node.js ES modules、`node:test`、现有 `server/features` 与 `api`、城池面板、攻打面板、管理后台游戏规则。

## Global Constraints

- 兵种标识是 `infantry`、`archer`、`cavalry`，名称是步兵、弓兵、骑兵。一支部队只有一种兵。
- 弓兵克制步兵，骑兵克制弓兵，步兵克制骑兵。克制打掉 2，否则打掉 1。破釜沉舟只乘在没有援军的出征部队上。守军不受破釜沉舟影响，守军克制时仍打掉 2。
- 每一拍按开始前的人数选目标，然后同时结算。优先打克制兵种里人数最多的；没有则打人数最多的敌军。人数相同打先入场的。入场时间相同按部队 id 字典序。守军同时出现时按步兵、弓兵、骑兵视为入场。
- 城防按攻方入场顺序先吸收，尽了再打到选中的守军。额外城防在普通城防前面。堡垒战不使用克制。
- 步兵默认可招。弓兵、骑兵必须这座城有已建成的对应营。三种价格相同。一座城可以三种同时招。
- 现有 `barracks` 改名为步兵营，id 不变。新增 `archerBarracks`、`cavalryBarracks`。默认 60 钱、20 粮、15 秒、每城 3 座、不产兵。粮耗减免默认 10%，移动加速和招兵时间默认 0。效果只看这座城已建成的对应营，单项最高 100%。
- 旧的单个兵数读成步兵。已在路上的部队记为步兵。
- 运输的钱、粮、兵、疑军共用一条进度：开始跑时从源城扣除，走完才入账。取消或送不到则退回。运兵必须带兵种。
- 粮不够时先裁单兵粮耗最高的兵种；相同则人数多的优先；再相同按步兵、弓兵、骑兵。疑军不吃粮。
- 策反只抽被点名那座城的一种兵。征调由被征调方选兵种，每城每种兵一支。
- 模块之间不互相 import。纯计算可以 import `server/unitTypes.js`。`server/index.js` 不新增玩法函数。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。

## File Structure

- Create: `server/unitTypes.js` — 兵种、克制、选目标、按拍结算、裁兵顺序。
- Create: `server/unitTypes.test.js` — 上面这些纯计算。
- Modify: `server/features/resources.js` — 三种库存、分兵种粮耗和裁兵。
- Modify: `server/config-defaults.js`、`server/features/buildings.js` — 两种新营，以及兵营不产兵。
- Modify: `server/features/admin.js`、`client/admin/admin.js` — 游戏规则里的两张营卡。
- Modify: `server/features/marches.js` — 分城分兵种的营效果、部队兵种、城池战和野战按支结算。
- Modify: `server/features/cities.js` — 按「城 + 兵种」招兵，失去营时取消。
- Modify: `server/features/transport.js` — 出发即扣、完成入账、运兵带兵种。
- Modify: `server/features/lords.js` — 把疑军的扣除和放回登记给运输。
- Modify: `server/features/schemes.js` — 策反抽一种，情报显示三种。
- Modify: `server/features/factions.js` — 征调按兵种，丢城时退招兵和在途运输。
- Create: `client/js/unitKinds.js`、`client/js/unitKinds.test.js` — 客户端的兵种名和城池行。
- Modify: `client/js/modules/playerPanel.js`、`client/js/modules/march.js`、`client/js/modules/view.js` — 招兵、运输、攻打和地图标记。

---

### Task 1: 兵种纯计算

**Files:**
- Create: `server/unitTypes.js`
- Test: `server/unitTypes.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `UNIT_TYPES`、`UNIT_LABELS`、`BARRACKS_OF_TYPE`
  - `unitTypeOf(value) -> string`
  - `typeOfBarracks(buildingId) -> string`
  - `countsOf(source) -> { infantry, archer, cavalry, troops }`
  - `hitDamage(attackerType, defenderType) -> 1 | 2`
  - `pickTarget(attacker, enemies) -> enemy | null`
  - `resolveExchange({ armies, wall, ticks, damageOf }) -> { armies, wall }`
  - `cutOrder(rows) -> string[]`

`armies` 每一项是 `{ id, side, unitType, troops, joinedAt }`。`damageOf(army)` 缺省当 1。`rows` 每一项是 `{ unitType, troops, rate }`。

- [ ] **Step 1: Write the failing test**

把下面的测试写进 `server/unitTypes.test.js`。

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countsOf, hitDamage, pickTarget, resolveExchange, cutOrder,
} from './unitTypes.js';

test('没有分兵种的旧兵数全部算步兵', () => {
  assert.deepEqual(countsOf({ troops: 12 }), {
    infantry: 12, archer: 0, cavalry: 0, troops: 12,
  });
});

test('克制打掉 2，同兵种打掉 1', () => {
  assert.equal(hitDamage('archer', 'infantry'), 2);
  assert.equal(hitDamage('cavalry', 'archer'), 2);
  assert.equal(hitDamage('infantry', 'cavalry'), 2);
  assert.equal(hitDamage('infantry', 'infantry'), 1);
  assert.equal(hitDamage('archer', 'cavalry'), 1);
});

test('优先打克制兵种里人数最多的，人数相同打先入场的', () => {
  const enemies = [
    { id: 'late', unitType: 'infantry', troops: 10, joinedAt: 2 },
    { id: 'early', unitType: 'infantry', troops: 10, joinedAt: 1 },
    { id: 'horse', unitType: 'cavalry', troops: 50, joinedAt: 0 },
  ];
  assert.equal(pickTarget({ unitType: 'archer' }, enemies).id, 'early');
});

test('弓兵和步兵打骑兵时，骑兵只还手打弓兵', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 0,
    armies: [
      { id: 'arch', side: 'attacker', unitType: 'archer', troops: 100, joinedAt: 0 },
      { id: 'foot', side: 'attacker', unitType: 'infantry', troops: 100, joinedAt: 1 },
      { id: 'horse', side: 'defender', unitType: 'cavalry', troops: 100, joinedAt: 0 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.deepEqual(byId, { arch: 98, foot: 100, horse: 97 });
});

test('城防按攻方入场顺序吸收，溢出打到选中的守军', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 3,
    armies: [
      { id: 'first', side: 'attacker', unitType: 'archer', troops: 10, joinedAt: 0 },
      { id: 'second', side: 'attacker', unitType: 'cavalry', troops: 10, joinedAt: 1 },
      { id: 'foot', side: 'defender', unitType: 'infantry', troops: 10, joinedAt: 0 },
      { id: 'arch', side: 'defender', unitType: 'archer', troops: 10, joinedAt: 1 },
    ],
  });
  assert.equal(result.wall, 0);
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.equal(byId.foot, 10);
  assert.equal(byId.arch, 9);
});

test('粮耗高的兵种先裁，粮耗相同人数多的先裁', () => {
  assert.deepEqual(cutOrder([
    { unitType: 'infantry', troops: 30, rate: 1 },
    { unitType: 'archer', troops: 10, rate: 1 },
    { unitType: 'cavalry', troops: 4, rate: 2 },
  ]), ['cavalry', 'infantry', 'archer']);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/unitTypes.test.js`
Expected: FAIL，找不到 `./unitTypes.js`

- [ ] **Step 3: Write minimal implementation**

创建 `server/unitTypes.js`：

```javascript
export const UNIT_TYPES = Object.freeze(['infantry', 'archer', 'cavalry']);

export const UNIT_LABELS = Object.freeze({
  infantry: '步兵',
  archer: '弓兵',
  cavalry: '骑兵',
});

export const BARRACKS_OF_TYPE = Object.freeze({
  infantry: 'barracks',
  archer: 'archerBarracks',
  cavalry: 'cavalryBarracks',
});

const COUNTER = Object.freeze({
  archer: 'infantry',
  cavalry: 'archer',
  infantry: 'cavalry',
});

const TYPE_RANK = Object.freeze({ infantry: 0, archer: 1, cavalry: 2 });

export function unitTypeOf(value) {
  const id = String(value || '');
  return UNIT_TYPES.includes(id) ? id : '';
}

export function typeOfBarracks(buildingId) {
  const id = String(buildingId || '');
  return UNIT_TYPES.find((type) => BARRACKS_OF_TYPE[type] === id) || '';
}

export function countsOf(source) {
  const raw = source && typeof source === 'object' ? source : {};
  const split = UNIT_TYPES.some((type) => raw[type] !== undefined && raw[type] !== null && raw[type] !== '');
  const counts = { infantry: 0, archer: 0, cavalry: 0 };
  if (split) {
    for (const type of UNIT_TYPES) counts[type] = Math.max(0, Math.floor(Number(raw[type]) || 0));
  } else {
    counts.infantry = Math.max(0, Math.floor(Number(raw.troops) || 0));
  }
  counts.troops = UNIT_TYPES.reduce((sum, type) => sum + counts[type], 0);
  return counts;
}

export function hitDamage(attackerType, defenderType) {
  return COUNTER[attackerType] === defenderType ? 2 : 1;
}

function byArrival(a, b) {
  const at = Number(a.joinedAt) || 0;
  const bt = Number(b.joinedAt) || 0;
  if (at !== bt) return at - bt;
  return String(a.id || '').localeCompare(String(b.id || ''));
}

export function pickTarget(attacker, enemies) {
  const live = (enemies || []).filter((row) => Math.floor(Number(row && row.troops) || 0) > 0);
  if (!attacker || !live.length) return null;
  const countered = live.filter((row) => row.unitType === COUNTER[attacker.unitType]);
  const choices = countered.length ? countered : live;
  const most = Math.max(...choices.map((row) => Math.floor(Number(row.troops) || 0)));
  const tied = choices.filter((row) => Math.floor(Number(row.troops) || 0) === most);
  tied.sort(byArrival);
  return tied[0];
}

export function resolveExchange({ armies, wall, ticks, damageOf }) {
  const rows = (armies || []).map((row) => ({ ...row, troops: Math.max(0, Math.floor(Number(row.troops) || 0)) }));
  let shield = Math.max(0, Math.floor(Number(wall) || 0));
  const steps = Math.max(0, Math.floor(Number(ticks) || 0));
  const scaleOf = typeof damageOf === 'function' ? damageOf : () => 1;
  for (let tick = 0; tick < steps; tick += 1) {
    const plans = [];
    for (const army of rows) {
      if (army.troops <= 0) continue;
      const enemies = rows.filter((row) => row.side !== army.side && row.troops > 0);
      const target = pickTarget(army, enemies);
      if (!target) continue;
      const scale = Math.max(1, Math.round(Number(scaleOf(army)) || 1));
      plans.push({ army, target, damage: hitDamage(army.unitType, target.unitType) * scale });
    }
    if (!plans.length) break;
    const incoming = new Map();
    const attackers = plans.filter((plan) => plan.army.side === 'attacker').sort((a, b) => byArrival(a.army, b.army));
    for (const plan of attackers) {
      let damage = plan.damage;
      if (shield > 0) {
        const absorbed = Math.min(shield, damage);
        shield -= absorbed;
        damage -= absorbed;
      }
      if (damage > 0) incoming.set(plan.target.id, (incoming.get(plan.target.id) || 0) + damage);
    }
    for (const plan of plans) {
      if (plan.army.side === 'attacker') continue;
      incoming.set(plan.target.id, (incoming.get(plan.target.id) || 0) + plan.damage);
    }
    for (const army of rows) army.troops = Math.max(0, army.troops - (incoming.get(army.id) || 0));
  }
  return { armies: rows, wall: shield };
}

export function cutOrder(rows) {
  const list = (rows || []).map((row) => ({
    unitType: unitTypeOf(row.unitType),
    troops: Math.max(0, Math.floor(Number(row.troops) || 0)),
    rate: Number(row.rate) || 0,
  })).filter((row) => row.unitType && row.troops > 0);
  list.sort((a, b) => (
    b.rate - a.rate
    || b.troops - a.troops
    || TYPE_RANK[a.unitType] - TYPE_RANK[b.unitType]
  ));
  return list.map((row) => row.unitType);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/unitTypes.test.js`
Expected: PASS，6 个测试

- [ ] **Step 5: Commit**

```powershell
git add server/unitTypes.js server/unitTypes.test.js
git commit -m "feat: add unit type combat math"
```

---

### Task 2: 城池库存分成三种兵

**Files:**
- Modify: `server/features/resources.js`
- Test: `server/unitTypes.test.js` 不改。另写断言进 `server/features.test.js` 会拖进整份模块表，所以本任务把库存测试放在新建的 `server/troopStock.test.js`。

**Interfaces:**
- Consumes: `countsOf`
- Produces:
  - `api.troopCountsOfCity(cityId) -> { infantry, archer, cavalry, troops }`
  - `api.addCityTroopKind(cityId, unitType, delta) -> number`，返回实际变动
  - `api.troopsOfCity(cityId)` 仍返回三种之和

- [ ] **Step 1: Write the failing test**

创建 `server/troopStock.test.js`：

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import './features/resources.js';

test('旧库存的兵数读成步兵，加弓兵后总数跟着变', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  roomContext.run(state, () => {
    state.cityResources.set('c1', { money: 0, food: 0, troops: 8 });
    assert.deepEqual(api.troopCountsOfCity('c1'), {
      infantry: 8, archer: 0, cavalry: 0, troops: 8,
    });
    assert.equal(api.addCityTroopKind('c1', 'archer', 3), 3);
    assert.equal(api.troopsOfCity('c1'), 11);
    assert.equal(api.addCityTroopKind('c1', 'archer', -10), -3);
    assert.equal(api.troopCountsOfCity('c1').archer, 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/troopStock.test.js`
Expected: FAIL，`api.troopCountsOfCity` 不是函数

- [ ] **Step 3: Write minimal implementation**

在 `server/features/resources.js` 顶部 import `countsOf`、`unitTypeOf`。`cityStockOf` 返回前调用 `syncTroopSum(stock)`。

```javascript
function syncTroopSum(stock) {
  if (!stock || typeof stock !== 'object') return stock;
  const counts = countsOf(stock);
  stock.infantry = counts.infantry;
  stock.archer = counts.archer;
  stock.cavalry = counts.cavalry;
  stock.troops = counts.troops;
  return stock;
}

function troopCountsOfCity(cityId) {
  return countsOf(cityStockOf(cityId));
}

function addCityTroopKind(cityId, unitType, delta) {
  const type = unitTypeOf(unitType);
  const change = Math.round(Number(delta) || 0);
  if (!type || !change) return 0;
  const stock = cityStockOf(cityId);
  const have = Math.max(0, Math.floor(Number(stock[type]) || 0));
  const next = Math.max(0, have + change);
  stock[type] = next;
  syncTroopSum(stock);
  return next - have;
}
```

`addCityStock` 在 `key === 'troops'` 时改为调用 `addCityTroopKind(cityId, 'infantry', delta)`，这样还没改完的旧调用先动步兵。`cityStockRow` 返回前也 `syncTroopSum`。在 `/* BEGIN API */` 里登记 `troopCountsOfCity` 和 `addCityTroopKind`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/troopStock.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/features/resources.js server/troopStock.test.js
git commit -m "feat: store infantry, archers, and cavalry on each city"
```

---

### Task 3: 游戏规则里的弓兵营和骑兵营

**Files:**
- Modify: `server/config-defaults.js`
- Modify: `server/features/buildings.js`
- Modify: `client/admin/admin.js`
- Test: `server/troopStock.test.js` 末尾追加，不新建进程要加载的第二份规则文件

**Interfaces:**
- Consumes: `DEFAULT_BUILDINGS`、`normalizeBuilding`
- Produces: 规则建筑列表含 `barracks`、`archerBarracks`、`cavalryBarracks`。名称「兵营」会被归一成「步兵营」。三种营 `produce` 都是 `none`，`output` 都是 0。

- [ ] **Step 1: Write the failing test**

在 `server/troopStock.test.js` 追加：

```javascript
import { normalizeBuilding, DEFAULT_BUILDINGS } from './config-defaults.js';

test('弓兵营和骑兵营使用兵营默认值，且不产兵', () => {
  const ids = DEFAULT_BUILDINGS.map((row) => row.id);
  assert.deepEqual(ids.filter((id) => String(id).includes('arracks')), [
    'barracks', 'archerBarracks', 'cavalryBarracks',
  ]);
  const archer = DEFAULT_BUILDINGS.find((row) => row.id === 'archerBarracks');
  assert.equal(archer.name, '弓兵营');
  assert.equal(archer.costMoney, 60);
  assert.equal(archer.costFood, 20);
  assert.equal(archer.buildSeconds, 15);
  assert.equal(archer.maxCount, 3);
  assert.equal(archer.upkeepReduce, 10);
  const named = normalizeBuilding({ id: 'barracks', name: '兵营' }, DEFAULT_BUILDINGS.find((row) => row.id === 'barracks'));
  assert.equal(named.name, '步兵营');
  assert.equal(named.produce, 'none');
  assert.equal(normalizeBuilding({}, archer).produce, 'none');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/troopStock.test.js`
Expected: FAIL，列表里没有 `archerBarracks`

- [ ] **Step 3: Write minimal implementation**

在 `server/config-defaults.js` 的 `barracks` 定义后面复制两份，id 分别是 `archerBarracks`、`cavalryBarracks`，name 是弓兵营、骑兵营，note 写明粮耗、移动和招兵时间只对该兵种生效。`barracks.name` 改为 `步兵营`。

`normalizeBuilding` 里把 `fb.id === 'barracks'` 的产兵特判改成：

```javascript
const barracksIds = new Set(['barracks', 'archerBarracks', 'cavalryBarracks']);
const isBarracks = barracksIds.has(fb.id);
```

`produce` 和 `output` 用 `isBarracks`。name 这一行改为：

```javascript
name: (fb.id === 'barracks' && clean(src.name, 12) === '兵营')
  ? '步兵营'
  : (clean(src.name, 12) || fb.name),
```

`buildings.js` 的 `normalizeRuleBuildings` 和 `loadBuildings` 已经按 `DEFAULT_BUILDINGS` 补齐缺失 id。`server/features/rooms.js` 创建房间时那一段只 `map` 已有建筑、不会补上缺的营。把它改成 `api.normalizeRuleBuildings(...)`，这样已保存规则和已经开局的房间读入时都会带上弓兵营、骑兵营，且不覆盖原来的步兵营数值。

`client/admin/admin.js` 里两处 `b.id === 'barracks'` 和 `b.id !== 'barracks'` 改成判断这三个 id。粮耗、移动加速、招兵时间这三行对三种营都显示，title 改成「只对这座城的对应兵种生效，多座叠加，最高 100%」。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/troopStock.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/config-defaults.js server/features/buildings.js client/admin/admin.js server/troopStock.test.js
git commit -m "feat: add archer and cavalry barracks to game rules"
```

---

### Task 4: 兵营效果按城和兵种

**Files:**
- Modify: `server/features/marches.js`
- Modify: `server/features/resources.js`
- Test: `server/troopStock.test.js`

**Interfaces:**
- Consumes: `BARRACKS_OF_TYPE`、`api.buildingsOfCity`、`api.roomBuildings`
- Produces: `api.barracksEffectPercent(uid, field, cityId, unitType) -> number`。旧的两参调用视为步兵、且把该玩家每一座城的步兵营加总，避免没传城的旧调用突然变成 0。新调用必须传 `cityId` 和 `unitType`。

- [ ] **Step 1: Write the failing test**

```javascript
test('弓兵营只减少这座城弓兵的粮耗比例', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  roomContext.run(state, () => {
    api.relationProfile = () => ({ uid: 1 });
    api.roomBuildings = () => [
      { id: 'archerBarracks', upkeepReduce: 10 },
      { id: 'barracks', upkeepReduce: 10 },
    ];
    api.buildingsOfCity = (_player, cityId) => (
      cityId === 'c1' ? [{ id: 'archerBarracks', cityId: 'c1' }] : []
    );
    api.buildingIdOf = (entry) => entry.id;
    assert.equal(api.barracksEffectPercent(1, 'upkeepReduce', 'c1', 'archer'), 10);
    assert.equal(api.barracksEffectPercent(1, 'upkeepReduce', 'c1', 'infantry'), 0);
    assert.equal(api.barracksEffectPercent(1, 'upkeepReduce', 'c2', 'archer'), 0);
  });
});
```

这个测试要在 `import './features/marches.js'` 之后跑。把该 import 加到 `server/troopStock.test.js`。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/troopStock.test.js`
Expected: FAIL，第三、第四个参数被忽略，或函数仍只认 `barracks`

- [ ] **Step 3: Write minimal implementation**

把 `marches.js` 的 `barracksEffectPercent` 换成：

```javascript
function barracksEffectPercent(uid, field, cityId = '', unitType = '') {
  const profile = api.relationProfile(uid);
  if (!profile) return 0;
  const type = unitTypeOf(unitType) || 'infantry';
  const buildingId = BARRACKS_OF_TYPE[type];
  const def = api.roomBuildings().find((item) => item && item.id === buildingId);
  const each = Math.max(0, Math.min(100, Math.round(Number(def && def[field]) || 0)));
  if (!each) return 0;
  const cities = cityId
    ? [String(cityId)]
    : (typeof api.ownedCityIdsOf === 'function' ? api.ownedCityIdsOf(uid) : []);
  let count = 0;
  for (const id of cities) {
    for (const entry of api.buildingsOfCity(profile, id)) {
      if (api.buildingIdOf(entry) === buildingId) count += 1;
    }
  }
  return Math.min(100, each * count);
}
```

`resources.js` 的 `troopUpkeepReductionOf` 改为接收 `(p, cityId, unitType)`，内部调用 `api.barracksEffectPercent(p.uid, 'upkeepReduce', cityId, unitType)`。还没做分兵种粮耗之前，现有粮耗调用先传该城和 `infantry`，避免继续把所有城的步兵营加到每一座城上。`playerTroopFoodRate` 增加 `cityId`、`unitType` 参数。

`marchTimeScale` 改为 `marchTimeScale(march)`，用 `march.unitType || 'infantry'` 和 `api.marchOriginCityId(march)` 取 `marchSpeedBonus`。没写 `unitType` 的旧部队按步兵。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/troopStock.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/features/marches.js server/features/resources.js server/troopStock.test.js
git commit -m "feat: scope barracks bonuses to one city and one unit type"
```

---

### Task 5: 按兵种招兵

**Files:**
- Modify: `server/features/cities.js`
- Modify: `server/features/buildings.js`
- Modify: `server/features/schemes.js`
- Modify: `server/features/factions.js`
- Test: `server/troopStock.test.js`

**Interfaces:**
- Consumes: `typeOfBarracks`、`api.barracksEffectPercent`、`api.addCityTroopKind`、`api.buildingsOfCity`
- Produces: 招兵任务键是 `` `${cityId}:${unitType}` ``。`msg.unitType` 缺省或非法时拒绝。`api.noteBarracksLost(uid, cityId, buildingId)` 在拆除和放火后调用。

- [ ] **Step 1: Write the failing test**

用房间上下文调用 `api` 上已导出的 `recruitTroopsOrder`。测试玩家、城池归属和 `cfg()` 按 `server/fortress.test.js` 的 `withRoom` 方式补齐最小桩：`state.phase = 'playing'`，`state.roundPlayers` 含该 uid，`api.playerCities` 返回这座城，`api.cfg` 返回 `recruitEnabled: true`、`recruitPrice: 1`、`recruitAmount: 1`、`recruitPayKind: 'money'`。城库存钱足够。

断言三条：

- `unitType: 'infantry'` 且没有步兵营时，`recruit-result.ok` 为 true，任务键是 `c1:infantry`。
- `unitType: 'archer'` 且这座城没有弓兵营时，`ok` 为 false，库存钱不变。
- 已有 `c1:archer` 任务且这座城只剩 0 座弓兵营时，`api.noteBarracksLost(uid, 'c1', 'archerBarracks')` 后任务消失，未进账的预扣退回钱。
- 已有 `c1:infantry` 任务时，`api.noteBarracksLost(uid, 'c1', 'barracks')` 不删除任务。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/troopStock.test.js`
Expected: FAIL，任务仍用城 id 当键，或弓兵在没有营时也被接受

- [ ] **Step 3: Write minimal implementation**

`cities.js`：

```javascript
function recruitJobKey(cityId, unitType) {
  return `${cityId}:${unitType}`;
}

function recruitJobsOfCity(cityId) {
  const prefix = `${cityId}:`;
  return [...state.recruitJobs.entries()].filter(([key]) => String(key).startsWith(prefix));
}
```

`recruitTroopsOrder` 读取 `unitTypeOf(msg.unitType)`，空则 toast「请选择兵种」并返回。弓兵和骑兵用 `api.buildingsOfCity(p, city.id)` 数对应营，少于 1 座则 toast「请先建造弓兵营」或「请先建造骑兵营」。`recruitDurationMs` 仍先按兵营缩短，再乘主公军事和这座城 NPC 的军事系数。兵营百分比改为 `api.barracksEffectPercent(p.uid, 'recruitTimeBonus', cityId, job.unitType || unitType)`。`soldierIntervalMs(uid, cityId)` 从这座城正在结算的那一笔任务读取 `unitType`。`restampRecruitJobs()` 不改参数，重算时用每一笔自己的兵种。`state.recruitJobs.set(recruitJobKey(city.id, unitType), job)`，`job.unitType = unitType`。完成一个兵时 `api.addCityTroopKind(cityId, job.unitType, job.amount)`，不要再写总 `troops`。

把 `cities.js`、`factions.js` 里 `state.recruitJobs.get(cityId)` 和 `delete(cityId)` 换成 `recruitJobsOfCity`。弃城和 `cancelTasksOfCity` 对这座城每一笔任务都 `refundFundedSoldier` 加 `refundRecruitEscrow`。

`noteBarracksLost`：

```javascript
function noteBarracksLost(uid, cityId, buildingId) {
  const type = typeOfBarracks(buildingId);
  if (!type) return;
  const profile = api.relationProfile(uid);
  const left = api.buildingsOfCity(profile, cityId)
    .filter((entry) => api.buildingIdOf(entry) === buildingId).length;
  const key = recruitJobKey(cityId, type);
  const job = state.recruitJobs.get(key);
  if (type === 'infantry' || left > 0) {
    if (job) restampRecruitJobs();
    return;
  }
  if (!job) return;
  if (job.funded) refundFundedSoldier(job);
  refundRecruitEscrow(job);
  state.recruitJobs.delete(key);
}
```

`buildings.js` 的 `demolishBuilding` 在 `list.splice` 之后调用 `api.noteBarracksLost(p.uid, removed.cityId || primaryCityId, buildingIdOf(removed))`。`schemes.js` 放火 `splice` 成功后，以及 `onLordFireSuccess` 额外烧毁的那一座，同样调用。登记到各自的 `/* BEGIN API */`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/troopStock.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/features/cities.js server/features/buildings.js server/features/schemes.js server/features/factions.js server/troopStock.test.js
git commit -m "feat: recruit each unit type separately"
```

---

### Task 6: 运输出发即扣，完成才入账

**Files:**
- Modify: `server/features/transport.js`
- Modify: `server/features/lords.js`
- Modify: `server/features/factions.js`
- Test: `server/troopStock.test.js`

**Interfaces:**
- Consumes: `api.addCityTroopKind`、`api.troopCountsOfCity`、`unitTypeOf`
- Produces: 任务上的 `held`。开始跑进度时扣除。`finishTransportTaskCycle` 只把 `held` 加到目的城。`cancelTransportTask` 和 `cancelTasksOfCity` 把未入账的 `held` 退回。兵的 load 是 `{ kind: 'troops', unitType, amount }`。

- [ ] **Step 1: Write the failing test**

准备源城步兵 5、弓兵 4，目的城全 0。创建一个非周期运兵任务，兵种 `archer`、数量 2，并让 `transportTaskCycleMs` 大于 0。断言创建后源城弓兵是 2、目的城弓兵是 0。把 `finishAt` 拨到过去并调用 `api.settleTransportTasks()`，目的城弓兵变为 2。再测一笔已扣除未完成的任务被 `api.cancelTransportTask` 后，弓兵回到扣除前的数量。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/troopStock.test.js`
Expected: FAIL，目的城在任务刚创建时就已经入账，或取消不退兵

- [ ] **Step 3: Write minimal implementation**

`parseTransportLoads`：`kind === 'troops'` 时要求 `unitTypeOf(item.unitType)`，否则返回 `{ error: '请选择兵种' }`。去重键用 `` `${kind}:${unitType || ''}` ``。

把 `shipTransportTask` 拆成两段：

钱、粮、兵在 `takeTransportLoad` 里从源城扣除。疑军不要调用 `transferCityDecoys`，那个函数会立刻送到目的城。把 `peelCityDecoys` 和 `ensureCityDecoyArmy` 登记到 `lords.js` 的 `api`。扣除时 `api.peelCityDecoys(task.uid, sourceCityId, amount)`，完成时 `api.ensureCityDecoyArmy(targetUid, targetCityId, amount)`，取消时放回源城。

```javascript
function takeTransportLoad(route, load) {
  if (load.kind === 'troops') {
    return api.addCityTroopKind(route.sourceCity.id, load.unitType, -load.amount) === -load.amount;
  }
  if (load.kind === 'decoys') {
    const peeled = api.peelCityDecoys(route.ownerUid, route.sourceCity.id, load.amount);
    return peeled && !peeled.error;
  }
  api.addCityStock(route.sourceCity.id, load.kind, -load.amount);
  return true;
}

function giveTransportLoad(cityId, ownerUid, load) {
  if (load.kind === 'troops') api.addCityTroopKind(cityId, load.unitType, load.amount);
  else if (load.kind === 'decoys') api.ensureCityDecoyArmy(ownerUid, cityId, load.amount);
  else api.addCityStock(cityId, load.kind, load.amount);
}
```

`task.held = task.loads` 只在每一项都扣成功后写下。`beginTransportTaskCycle` 之前调用扣除；不够则 `holdTransportCountdown`，不写 `held`。`finishTransportTaskCycle` 在 `task.held` 存在时把货物交给目的城，然后 `task.held = null`。`cancelTransportTask` 在删除前把 `held` 退回源城。`factions.js` 的 `cancelTasksOfCity` 删任务前同样退回。退回时源城已不属于 `task.uid`，用 `api.designatedMainCityId`，再没有就用 `api.ownedCityIdsOf(task.uid)[0]`。都没有则丢弃。

`transportAvailability` 对兵用 `api.troopCountsOfCity(cityId)[unitType]`，再减去该兵种已被征召占用的数量。征召占用在 Task 10 之前先当 0。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/troopStock.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/features/transport.js server/features/lords.js server/features/factions.js server/troopStock.test.js
git commit -m "feat: deliver transport only after its timer finishes"
```

---

### Task 7: 出征每支部队一种兵

**Files:**
- Modify: `server/features/marches.js`
- Test: `server/troopStock.test.js`

**Interfaces:**
- Consumes: `api.troopCountsOfCity`、`api.addCityTroopKind`、`unitTypeOf`
- Produces: 新建行军有 `unitType`。从城内派出的 `sources` 每一项带 `unitType`。同一次出征的不同兵种变成不同 `march`。缺兵种或数量超过该兵种可出动数时拒绝，不扣兵。

- [ ] **Step 1: Write the failing test**

城内步兵 6、弓兵 4。一次出征 sources 为 `[{ type: 'city', cityId: 'c1', unitType: 'infantry', troops: 2 }, { type: 'city', cityId: 'c1', unitType: 'archer', troops: 3 }]`。断言生成两支 march，`unitType` 分别是 `infantry` 和 `archer`，人数是 2 和 3，城内剩下步兵 4、弓兵 1。再发一支没有 `unitType` 的城内出征，断言被拒绝且库存不变。

测试直接调用 `api.attackOrder`。桩只补路径、地图和广播。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/troopStock.test.js`
Expected: FAIL，两支出征被合成一支，或没有 `unitType`

- [ ] **Step 3: Write minimal implementation**

从城内扣兵的地方改成 `api.addCityTroopKind(cityId, unitType, -count)`。创建 march 时写 `march.unitType = unitType`。读取旧 march 时没有 `unitType` 就补成 `infantry`。同一 source 列表按兵种拆开，每种一支，不把人数加总后再创建。已在城外的 march 再分兵时，新 march 复制原来的 `unitType`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/troopStock.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/features/marches.js server/troopStock.test.js
git commit -m "feat: send one unit type on each march"
```

---

### Task 8: 城池战和野战按支结算

**Files:**
- Modify: `server/features/marches.js`
- Test: `server/troopStock.test.js`

**Interfaces:**
- Consumes: `resolveExchange`、`TYPE_RANK` 不导出，守军 `joinedAt` 直接用 0、1、2
- Produces: 非堡垒战斗的 `api.battleCountsAt` 用 `resolveExchange`。`battle.attackerArmies` 和 `battle.defenderArmies` 带 `unitType`、`joinedAt`、`initial`。堡垒战分支保持原样。

- [ ] **Step 1: Write the failing test**

造一场非堡垒战斗：攻方一支 10 弓兵，守军步兵 10，城防 0，`lossIntervalMs` 1000，`startedAt` 距现在 1000。`api.battleCountsAt` 返回攻方 9、守方 8。把 `fortress: true`、`defenseWallStart: 5`、攻方 5 的战斗再算 1000 毫秒，攻方剩 4，城防剩 4，守方兵力保持 0。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/troopStock.test.js`
Expected: FAIL，双方都剩 9

- [ ] **Step 3: Write minimal implementation**

`startBattle` 写入 `unitType: march.unitType || 'infantry'` 和 `joinedAt: now`。并入已有战斗时，先用 `battleCountsAt` 取出当前剩余，把每一支旧 army 的 `initial` 改成剩余人数，新部队 `initial` 用它自己的人数，然后把 `startedAt` 设为现在。这样下一次重算不会把已经损失的兵再打一遍。守军按 `api.troopCountsOfCity` 拆成最多三支，`joinedAt` 用步兵 0、弓兵 1、骑兵 2，`garrison: true`。中立城只有一个数时整支算步兵。

`battleCountsAt` 在 `if (battle.fortress)` 之后、旧的双方各减 1 之前：

```javascript
const ticks = Math.floor(elapsed / interval);
const armies = [
  ...(battle.attackerArmies || []).map((army) => ({
    id: army.marchId || 'attacker',
    side: 'attacker',
    unitType: army.unitType || 'infantry',
    troops: army.initial,
    joinedAt: army.joinedAt || 0,
  })),
  ...(battle.defenderArmies || []).map((army, index) => ({
    id: army.marchId || `garrison:${army.unitType || index}`,
    side: 'defender',
    unitType: army.unitType || 'infantry',
    troops: army.initial,
    joinedAt: army.joinedAt || 0,
  })),
];
const exchange = resolveExchange({
  armies,
  wall: defensePools(battle).total,
  ticks,
  damageOf: (army) => (army.side === 'attacker' ? battleHits(battle).attacker : 1),
});
```

把 `exchange.armies` 按 id 写回双方剩余兵力，城防用 `exchange.wall` 走现有的 `finishDefense`。三方 `parties` 各用 `party:${index}` 当 `side`，同样放进 `armies`。有 `parties` 时不再走 `multiSideLossCounts`。

守军伤害不吃 `battleHits(battle).defender`，因为那个值对守军固定是 1，克制的 2 已经在 `hitDamage` 里。攻方破釜沉舟仍用 `battleHits(battle).attacker` 当倍率。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/troopStock.test.js`
Expected: PASS

再跑：`node --test server/fortress.test.js`
Expected: PASS，堡垒战没有被改成克制

- [ ] **Step 5: Commit**

```powershell
git add server/features/marches.js server/troopStock.test.js
git commit -m "feat: resolve battles per army and unit type"
```

---

### Task 9: 分兵种粮耗

**Files:**
- Modify: `server/features/resources.js`
- Test: `server/troopStock.test.js`

**Interfaces:**
- Consumes: `cutOrder`、`api.barracksEffectPercent`、`api.troopCountsOfCity`、`api.addCityTroopKind`
- Produces: `cityTroopFoodOf(p, cityId)` 是三种兵各自粮耗之和。粮不够时按 `cutOrder` 裁，同一种兵里城内和该兵种行军按人数比例分摊。

- [ ] **Step 1: Write the failing test**

城内步兵 10、骑兵 4。步兵营使步兵单兵粮耗为 1，骑兵没有营所以单兵粮耗为 2。规则 `troopFoodPerDay` 配成能得出这个结果的值。粮食只够留下全部步兵和 1 名骑兵。结算后骑兵剩 1，步兵仍是 10。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/troopStock.test.js`
Expected: FAIL，两种兵被按总人数比例一起裁

- [ ] **Step 3: Write minimal implementation**

`troopsEatingAt` 按兵种返回三个数：库存加该城出发、该兵种的行军，行军人数减去疑军。`cityTroopFoodOf` 对每种兵用 `playerTroopFoodRate(p, cityId, type) * militaryFoodFactor * npcUpkeepFactor` 后向上取整，再相加。

`settleTroopFood` 先算这座城粮食够养活多少「粮耗单位」。按 `cutOrder` 从贵的兵种开始整支裁掉，直到剩下的粮耗可以被粮食支付。同一种兵的城内和行军用现有 `applyTroopGroupShares` 的比例算法，但只传入该兵种的库存和该兵种的 march。裁城内时用 `addCityTroopKind`，不要改别的兵种。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/troopStock.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/features/resources.js server/troopStock.test.js
git commit -m "feat: charge and cut food separately for each unit type"
```

---

### Task 10: 策反和征调

**Files:**
- Modify: `server/features/schemes.js`
- Modify: `server/features/factions.js`
- Test: `server/troopStock.test.js`

**Interfaces:**
- Consumes: `api.troopCountsOfCity`、`api.addCityTroopKind`、`UNIT_TYPES`
- Produces: 策反结果 `reward.unitType`。征调 source 带 `unitType`。情报的兵力字段带 `infantry`、`archer`、`cavalry`。

- [ ] **Step 1: Write the failing test**

被点名的城有步兵 1、弓兵 0、骑兵 9。把 `Math.random` 固定返回 0，策反配置数量 5。断言只抽到步兵 1，骑兵仍是 9，奖励 `unitType` 是 `infantry`。领取后主城步兵增加 1。

征调服从时 source `{ cityId: 'c1', unitType: 'cavalry', troops: 2 }`，断言新 march 的 `unitType` 是 `cavalry`，城内骑兵减少 2。同一座城再带一条弓兵 source 也成功。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/troopStock.test.js`
Expected: FAIL，策反按总兵数扣除，奖励没有 `unitType`

- [ ] **Step 3: Write minimal implementation**

策反成功时只读 `api.troopCountsOfCity(city.id)`。候选是人数大于 0 的兵种，等概率用 `Math.floor(Math.random() * candidates.length)`。抽取量是 `min(配置数量, 该兵种人数)`。`api.addCityTroopKind(city.id, type, -amount)`。`reward: { troops: amount, unitType: type }`。领取时 `api.addCityTroopKind(主城, reward.unitType, amount)`。提示文本写 `UNIT_LABELS[type]`。

情报行除总兵外增加三种兵的人数。

征调校验把 `同一座城池只能选择一次` 改成同一座城同一种兵只能选择一次。扣兵和创建 march 使用 source 的 `unitType`。没带兵种则拒绝。交战中的城仍拒绝派出守军。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/troopStock.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/features/schemes.js server/features/factions.js server/troopStock.test.js
git commit -m "feat: incite and conscript a chosen unit type"
```

---

### Task 11: 城池面板、攻打面板和地图标记

**Files:**
- Create: `client/js/unitKinds.js`
- Create: `client/js/unitKinds.test.js`
- Modify: `client/js/modules/playerPanel.js`
- Modify: `client/js/modules/march.js`
- Modify: `client/js/modules/view.js`

**Interfaces:**
- Consumes: 服务端下发的 `infantry`、`archer`、`cavalry`，以及 march 的 `unitType`
- Produces:
  - `cityTroopLines(counts) -> [{ label, value }]`
  - `garrisonSendRows(counts) -> [{ unitType, label, troops }]`
  - `marchKindLabel(unitType) -> string`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { cityTroopLines, garrisonSendRows, marchKindLabel } from './unitKinds.js';

test('城池行和出征行按步兵、弓兵、骑兵列出人数', () => {
  assert.deepEqual(cityTroopLines({ infantry: 2, archer: 0, cavalry: 5 }).map((row) => row.label), [
    '城内步兵', '城内弓兵', '城内骑兵', '城外步兵', '城外弓兵', '城外骑兵',
  ]);
  assert.deepEqual(garrisonSendRows({ infantry: 2, archer: 0, cavalry: 5 }).map((row) => row.unitType), [
    'infantry', 'archer', 'cavalry',
  ]);
  assert.equal(marchKindLabel('archer'), '弓兵');
});
```

`cityTroopLines` 接收 `{ inside, outside }`，两边都是三个数。测试传入 inside `{ infantry: 2, archer: 0, cavalry: 5 }` 和 outside 全 0。上面的断言按这个形状改第一参。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/unitKinds.test.js`
Expected: FAIL，找不到模块

- [ ] **Step 3: Write minimal implementation**

`client/js/unitKinds.js` 写出三个函数。标签顺序固定为步兵、弓兵、骑兵。人数用 `Math.max(0, Math.floor(Number(value) || 0))`。

`playerPanel.js` 的城池卡片用 `cityTroopLines` 替换「城内兵数」「城外兵数」两行。招兵弹窗加三个兵种选项，默认步兵；发送 `recruit-troops` 时带 `unitType`。运输选「兵」时显示兵种选项，load 带 `unitType`。没有弓兵营或骑兵营时，对应招兵选项不可选，旁边写「需建造弓兵营」或「需建造骑兵营」。

`march.js` 的城内守军行改用 `garrisonSendRows`。提交的 source 带 `unitType` 和该行填写的数量。城外部队行显示 `marchKindLabel`，提交时带它自己的 `unitType`。

`view.js` 画部队人数时在人数旁写 `marchKindLabel(march.unitType)`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/unitKinds.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add client/js/unitKinds.js client/js/unitKinds.test.js client/js/modules/playerPanel.js client/js/modules/march.js client/js/modules/view.js
git commit -m "feat: show and choose unit types in the city and attack panels"
```
