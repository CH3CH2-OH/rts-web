const FIELD_MAP = [
  ['fCountdown', 'countdownSeconds'],
  ['fMoney', 'startMoney'],
  ['fFood', 'startFood'],
  ['fTroops', 'startTroops'],
  ['fHonor', 'startHonor'],
  ['fDay', 'daySeconds'],
  ['fMinMoney', 'minDailyMoney'],
  ['fMinFood', 'minDailyFood'],
  ['fTroopFood', 'troopFoodPerDay'],
  ['fTraitPolitics', 'traitPoliticsPercent'],
  ['fTraitCommerce', 'traitCommercePercent'],
  ['fTraitMilitary', 'traitMilitaryPercent'],
  ['fRecruitPayKind', 'recruitPayKind'],
  ['fRecruitPrice', 'recruitPrice'],
  ['fRecruitCooldown', 'recruitCooldownMs'],
  ['fTransportCooldown', 'transportCooldownMs'],
  ['fCapitalMoveCooldown', 'capitalMoveCooldownMs'],
  ['fBuildingLimit', 'buildingLimit'],
  ['fFamilyMax', 'familyMax'],
  ['fCaptiveMax', 'captiveMax'],
  ['fMaxBuilds', 'maxConcurrentBuilds'],
  ['fMarchSeconds', 'marchMsPerTile'],
  ['fMarchInsideMs', 'marchInsideMsPerTile'],
  ['fBattleSeconds', 'battleLossMs'],
  ['fRaidMoneyPercent', 'raidMoneyPercent'],
  ['fRaidFoodPercent', 'raidFoodPercent'],
  ['fRaidHonorCost', 'raidHonorCost'],
  ['fSeizeGarrisonSeconds', 'seizeGarrisonSeconds'],
  ['fOccupationShieldDays', 'occupationShieldDays'],
  ['fCabinetMax', 'cabinetMax'],
  ['fCabinetApplyCooldownSeconds', 'cabinetApplyCooldownSeconds'],
  ['fVassalDecisionSeconds', 'vassalDecisionSeconds'],
  ['fConscriptMarchSeconds', 'conscriptMarchSeconds'],
  ['fConscriptCooldownSeconds', 'conscriptCooldownSeconds'],
  ['fReliefRejectSeconds', 'reliefRejectSeconds'],
  ['fReliefDispatchSeconds', 'reliefDispatchSeconds'],
  ['fAidRejectSeconds', 'aidRejectSeconds'],
  ['fAidDispatchSeconds', 'aidDispatchSeconds'],
  ['fVassalRequestCooldownSeconds', 'vassalRequestCooldownSeconds'],
  ['fNpcBreedDays', 'npcBreedDays'],
  ['fNpcGrowthDays', 'npcGrowthDays'],
  ['fNpcBreedLimit', 'npcBreedLimit'],
  ['fVassalTaxMoneyMin', 'vassalTaxMoneyMin'],
  ['fVassalTaxMoneyMax', 'vassalTaxMoneyMax'],
  ['fVassalTaxFoodMin', 'vassalTaxFoodMin'],
  ['fVassalTaxFoodMax', 'vassalTaxFoodMax'],
  ['fCityDecay', 'cityDecayPercent'],
  ['fCityDecayFrom', 'cityDecayFrom'],
  ['fSettleCountdownMs', 'settleCountdownMs'],
];

const COST_KEYS = [
  ['money', 'Money'],
  ['food', 'Food'],
  ['troops', 'Troops'],
  ['premium', 'Premium'],
  ['honor', 'Honor'],
];

const COST_GROUPS = [
  ['fDepriveCost', 'depriveCost'],
  ['fDefyCost', 'defyCost'],
  ['fEnfeoffReward', 'enfeoffReward'],
  ['fNpcMarryCost', 'npcMarryCost'],
  ['fNpcDivorceCost', 'npcDivorceCost'],
  ['fNpcBreedCost', 'npcBreedCost'],
  ['fNpcDrawCost', 'npcDrawCost'],
];

const NESTED_FIELDS = [
  ['fFortressBuildMoney', ['fortress', 'buildMoney']],
  ['fFortressAbsorb', ['fortress', 'absorb']],
  ['fFortressRepairMoney', ['fortress', 'repairMoney']],
  ['fFortressRepairCooldown', ['fortress', 'repairCooldownMs']],
  ['fFarmBuildMoney', ['farm', 'buildMoney']],
  ['fFarmDefense', ['farm', 'defense']],
  ['fFarmFoodBonus', ['farm', 'foodBonusPercent']],
  ['fFarmRepairMoney', ['farm', 'repairMoney']],
  ['fFarmPlunderFood', ['farm', 'plunder', 'food']],
  ['fFarmRepairCooldown', ['farm', 'repairCooldownMs']],
  ['fMarketBuildMoney', ['market', 'buildMoney']],
  ['fMarketDefense', ['market', 'defense']],
  ['fMarketMoneyBonus', ['market', 'moneyBonusPercent']],
  ['fMarketRepairMoney', ['market', 'repairMoney']],
  ['fMarketPlunderMoney', ['market', 'plunder', 'money']],
  ['fMarketRepairCooldown', ['market', 'repairCooldownMs']],
];

const SCHEME_ADMIN_SPEC = [
  { key: 'block', name: '阻断', badge: '每日消耗', note: '开启时支付一次，之后每进入新的一天再支付一次；资源不足自动关闭。冷却结束前不能再次开启。持续时间大于 0 时到点自动关闭；填 0 则没有持续时间，一直有效直到手动关闭或资源不足。', cooldownMs: 0, durationMs: 0 },
  { key: 'intel', name: '情报', badge: '侦查情报', note: '侦查目标城池；目标开启阻断则失败。结果立即弹出。冷却结束前不能再次使用。持续时间大于 0 时，成功后的这段时间情报保持生效；填 0 则没有持续时间。', cooldownMs: 20000, durationMs: 0 },
  { key: 'steal', name: '盗窃', badge: '按比例偷取', note: '按配置比例偷取目标城池当前钱或粮的一种；目标开启阻断则失败。成功后在结果弹窗中领取。', rate: true, percent: true, kinds: true, cooldownMs: 20000, durationMs: 0 },
  { key: 'incite', name: '策反', badge: '按配置数量', note: '成功后从目标城池转移兵力到自己；目标开启阻断则失败。成功或失败都会立即弹出结果，冷却结束前不能再次使用。', rate: true, amount: true, cooldownMs: 30000, durationMs: 0 },
  { key: 'fire', name: '放火', badge: '指定焚毁', note: '按玩家指定焚毁目标城池的一座已建成建筑；目标开启阻断则失败。结果立即弹出。冷却结束前不能再次使用。持续时间大于 0 时，成功后的这段时间放火保持生效；填 0 则没有持续时间。', rate: true, cooldownMs: 30000, durationMs: 0 },
];

const TROOP_TYPES = [['infantry', '步兵'], ['archer', '弓兵'], ['cavalry', '骑兵']];
const BUILDING_SKILLS = [
  { key: 'fire', name: '放火' },
  { key: 'incite', name: '策反' },
  { key: 'steal', name: '盗窃' },
  { key: 'intel', name: '情报' },
  { key: 'block', name: '阻断' },
  { key: 'publicity', name: '宣传' },
];

function clone(value) {
  return value == null ? value : structuredClone(value);
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function isUnitBarracks(id) {
  return id === 'barracks' || id === 'archerBarracks' || id === 'cavalryBarracks';
}

function ratioToPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return String(Math.round(n * 100));
}

function percentToRatio(value) {
  if (value === '' || value === undefined || value === null) return value;
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  return Math.round(n) / 100;
}

function getPath(src, path) {
  let cur = src;
  for (const key of path) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = cur[key];
  }
  return cur;
}

function setPath(target, path, value) {
  let cur = target;
  for (let i = 0; i < path.length - 1; i += 1) {
    const key = path[i];
    if (!cur[key] || typeof cur[key] !== 'object') cur[key] = {};
    cur = cur[key];
  }
  cur[path[path.length - 1]] = value;
}

export function createRuleEditor({ root, allowHiddenFromPlayers = false } = {}) {
  if (!root) throw new Error('规则编辑器缺少容器');
  let current = {
    name: '',
    fixed: {},
    cityLevels: [],
    buildings: [],
    match: null,
    hiddenFromPlayers: false,
  };
  let mode = 'edit';
  let levelDraft = [];
  let buildingDraft = [];
  let neutralDraft = { plans: [] };

  function q(id) {
    return root.querySelector(`#${id}`);
  }

  function showRuleEntry(id) {
    const entries = [...root.querySelectorAll('#rulesForm [data-rule-entry]')];
    const currentEntry = entries.find((node) => node.dataset.ruleEntry === id);
    if (!currentEntry) return;
    const pane = currentEntry.classList.contains('rule-tab-pane') ? currentEntry : currentEntry.closest('.rule-tab-pane');
    for (const item of root.querySelectorAll('.rule-tab-pane')) item.hidden = item !== pane;
    const blocks = pane ? [...pane.querySelectorAll(':scope > [data-rule-entry]')] : [];
    if (currentEntry === pane) {
      for (const block of blocks) block.hidden = false;
    } else {
      for (const block of blocks) block.hidden = block !== currentEntry;
    }
    for (const btn of root.querySelectorAll('#ruleEntryNav [data-rule-entry]')) {
      const active = btn.dataset.ruleEntry === id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    const currentBtn = root.querySelector(`#ruleEntryNav [data-rule-entry="${id}"]`);
    const group = currentBtn?.closest('.rule-entry-group') || null;
    for (const item of root.querySelectorAll('#ruleEntryNav .rule-entry-group')) {
      item.hidden = item !== group;
    }
    for (const cat of root.querySelectorAll('#ruleEntryNav .rule-entry-cat')) {
      const on = cat.dataset.ruleEntry === id || (!!group && cat.dataset.ruleCat === group.dataset.ruleGroup);
      cat.classList.toggle('is-active', on);
      cat.setAttribute('aria-selected', on ? 'true' : 'false');
    }
    const crumb = q('ruleEntryCrumb');
    if (crumb) crumb.textContent = (currentBtn && currentBtn.textContent.trim()) || id;
  }

  function initSchemeConfigForm() {
    const box = q('ruleSchemeFields');
    if (!box || box.dataset.ready === '1') return;
    const publicity = box.querySelector('[data-scheme-card="publicity"]');
    box.innerHTML = SCHEME_ADMIN_SPEC.map((item) => {
      const costCells = COST_KEYS.map(
        ([key, label]) =>
          `<span class="cost-cell"><em>${label}</em><input type="number" min="0" max="9999" step="1" data-scheme="${item.key}" data-field="cost" data-cost="${key}" /></span>`,
      ).join('');
      const stats = [];
      if (item.cooldownMs != null) {
        stats.push(`<label class="scheme-admin-stat">冷却 <input type="number" min="0" max="219000000" step="1" data-scheme="${item.key}" data-field="cooldownMs" /> 毫秒</label>`);
      }
      if (item.durationMs != null) {
        stats.push(`<label class="scheme-admin-stat">持续时间 <input type="number" min="0" max="219000000" step="1" value="0" data-scheme="${item.key}" data-field="durationMs" /> 毫秒</label>`);
      }
      if (item.rate) {
        stats.push(`<label class="scheme-admin-stat">成功率 <input type="number" min="0" max="100" step="1" data-scheme="${item.key}" data-field="successRate" /> %</label>`);
      }
      if (item.amount) {
        stats.push(`<label class="scheme-admin-stat">${item.key === 'incite' ? '策反兵数' : '偷取数量'} <input type="number" min="0" max="9999" step="1" data-scheme="${item.key}" data-field="amount" /></label>`);
      }
      if (item.percent) {
        stats.push(`<label class="scheme-admin-stat">偷取比例 <input type="number" min="0" max="100" step="1" data-scheme="${item.key}" data-field="percent" /> %</label>`);
      }
      const kinds = item.kinds
        ? `<div class="scheme-admin-kinds"><span>可偷种类</span><label><input type="checkbox" data-scheme="${item.key}" data-field="kinds" data-kind="money" /> 钱</label><label><input type="checkbox" data-scheme="${item.key}" data-field="kinds" data-kind="food" /> 粮</label></div>`
        : '';
      return `<div class="scheme-admin-card" data-scheme-card="${item.key}">
        <div class="scheme-admin-head"><strong>${item.name}</strong><span>${item.badge || ''}</span></div>
        <div class="cost-grid">${costCells}</div>
        ${stats.length ? `<div class="scheme-admin-stats">${stats.join('')}</div>` : ''}
        ${kinds}
        <p class="field-tip">${item.note}</p>
      </div>`;
    }).join('');
    if (publicity) box.appendChild(publicity);
    box.dataset.ready = '1';
  }

  function bindNav() {
    const nav = root.querySelector('#ruleEntryNav');
    if (!nav || nav.dataset.bound === '1') return;
    nav.dataset.bound = '1';
    nav.addEventListener('click', (event) => {
      const cat = event.target.closest('.rule-entry-cat');
      if (cat && nav.contains(cat)) {
        if (cat.dataset.ruleEntry) showRuleEntry(cat.dataset.ruleEntry);
        else if (cat.dataset.ruleCat) {
          const group = nav.querySelector(`.rule-entry-group[data-rule-group="${cat.dataset.ruleCat}"]`);
          const keep = group?.querySelector('.rule-entry-btn.is-active') || group?.querySelector('[data-rule-entry]');
          if (keep) showRuleEntry(keep.dataset.ruleEntry);
        }
        return;
      }
      const btn = event.target.closest('[data-rule-entry]');
      if (!btn || !nav.contains(btn)) return;
      showRuleEntry(btn.dataset.ruleEntry);
    });
    const form = root.querySelector('#rulesForm');
    if (form) form.addEventListener('submit', (event) => event.preventDefault());
    q('defenseAddLevel')?.addEventListener('click', () => {
      const rows = readDefenseLevels();
      if (rows.length >= 10) return;
      rows.push({ absorb: 0, money: 0, food: 0, troops: 0, repairMoney: 0, repairFood: 0, repairTroops: 0 });
      renderDefenseLevels(rows);
    });
    q('defenseRemoveLevel')?.addEventListener('click', () => {
      const rows = readDefenseLevels();
      if (rows.length <= 1) return;
      rows.pop();
      renderDefenseLevels(rows);
    });
    q('battleLossTierAdd')?.addEventListener('click', () => {
      const tiers = readBattleLossTiers(true);
      const last = Number(tiers.length ? tiers[tiers.length - 1].troops : NaN);
      tiers.push({ troops: Number.isFinite(last) ? last + 10 : 10, percent: 20 });
      renderBattleLossTiers(tiers);
    });
    q('battleLossTierRemove')?.addEventListener('click', () => {
      const tiers = readBattleLossTiers(true);
      if (!tiers.length) return;
      tiers.pop();
      renderBattleLossTiers(tiers);
    });
    q('battleDamageLevelAdd')?.addEventListener('click', () => {
      const levels = readBattleDamageLevels(true);
      const last = Number(levels.length ? levels[levels.length - 1].times : NaN);
      levels.push({ times: Number.isFinite(last) ? last + 1 : 2, multiplier: 2 });
      renderBattleDamageLevels(levels);
    });
    q('battleDamageLevelRemove')?.addEventListener('click', () => {
      const levels = readBattleDamageLevels(true);
      if (!levels.length) return;
      levels.pop();
      renderBattleDamageLevels(levels);
    });
  }

  function fillCost(prefix, value) {
    const src = value && typeof value === 'object' ? value : {};
    for (const [key, suffix] of COST_KEYS) {
      const node = q(`${prefix}${suffix}`);
      if (node) node.value = num(src[key], 0);
    }
  }

  function readCost(prefix) {
    const out = {};
    for (const [key, suffix] of COST_KEYS) {
      const node = q(`${prefix}${suffix}`);
      out[key] = node ? num(node.value, 0) : 0;
    }
    return out;
  }

  function fillFields(fixed) {
    const src = fixed && typeof fixed === 'object' ? fixed : {};
    for (const [id, key] of FIELD_MAP) {
      const node = q(id);
      if (!node || src[key] === undefined || src[key] === null) continue;
      if (node.type === 'checkbox') node.checked = src[key] === true;
      else node.value = src[key];
    }
    const cutoff = q('fVictoryCountdownCutoffMs');
    if (cutoff) {
      const raw = src.victoryCountdownCutoffMs;
      cutoff.value = raw === undefined || raw === null ? 0 : Math.max(0, Math.round(num(raw) / 60000));
    }
    for (const [id, path] of NESTED_FIELDS) {
      const node = q(id);
      if (!node) continue;
      const value = getPath(src, path);
      if (value === undefined || value === null) continue;
      node.value = value;
    }
    for (const [prefix, key] of COST_GROUPS) fillCost(prefix, src[key]);
    const inner = q('fRaidDemolishInnerBuildings');
    const outer = q('fRaidDemolishOuterBuildings');
    if (inner) inner.checked = src.raidDemolishInnerBuildings === true;
    if (outer) outer.checked = src.raidDemolishOuterBuildings === true;
    const botFill = q('ruleBotFillEmpty');
    const botCount = q('ruleBotCount');
    const bots = src.bots && typeof src.bots === 'object' ? src.bots : {};
    if (botFill) botFill.checked = bots.fillEmpty === true;
    if (botCount) botCount.value = bots.count || 0;
    const matchLord = q('matchLordSeconds');
    const rankedLord = q('rankedLordSeconds');
    const match = current.match && typeof current.match === 'object' ? current.match : {};
    if (matchLord) matchLord.value = match.matchLordSeconds || 30;
    if (rankedLord) rankedLord.value = match.rankedLordSeconds || 30;
    fillScheme(src.scheme);
    fillPublicity(src.scheme);
    renderDefenseLevels(defenseRowsOf(src.cityDefense));
    renderBattleLossTiers(Array.isArray(src.battleLossTiers) ? src.battleLossTiers : []);
    renderBattleDamageLevels((Array.isArray(src.battleDamageLevels) ? src.battleDamageLevels : []).map((level) => ({
      times: Number(level && level.times),
      multiplier: !level || level.multiplier === undefined || level.multiplier === null ? Number(level && level.times) : Number(level.multiplier),
    })));
    renderRebelPrices(q('fRebelPriceLevels'), src.rebelPriceMax, src.rebelPriceLevels, src.rebelCost);
    renderRebelPrices(q('fCabinetRebelPriceLevels'), src.cabinetRebelPriceMax, src.cabinetRebelPriceLevels, src.cabinetRebelCost || src.rebelCost);
  }

  function fillPublicity(scheme) {
    const src = scheme && typeof scheme === 'object' ? scheme.publicity : {};
    const row = src && typeof src === 'object' ? src : {};
    const cost = row.cost && typeof row.cost === 'object' ? row.cost : {};
    const kind = ['money', 'food', 'troops', 'honor', 'premium'].find((key) => num(cost[key]) > 0) || 'money';
    if (q('fPublicityPayKind')) q('fPublicityPayKind').value = kind;
    if (q('fPublicityCostAmount')) q('fPublicityCostAmount').value = num(cost[kind], 0);
    if (q('fCooldownPublicity')) q('fCooldownPublicity').value = num(row.cooldownMs, 20000);
    if (q('fPublicityHonor')) q('fPublicityHonor').value = row.honor === undefined ? 5 : num(row.honor, 5);
  }

  function fillScheme(scheme) {
    initSchemeConfigForm();
    const src = scheme && typeof scheme === 'object' ? scheme : {};
    const box = q('ruleSchemeFields');
    if (!box) return;
    for (const item of SCHEME_ADMIN_SPEC) {
      const card = box.querySelector(`[data-scheme-card="${item.key}"]`);
      if (!card) continue;
      const conf = src[item.key] && typeof src[item.key] === 'object' ? src[item.key] : {};
      const cost = conf.cost && typeof conf.cost === 'object' ? conf.cost : {};
      for (const [key] of COST_KEYS) {
        const input = card.querySelector(`[data-field="cost"][data-cost="${key}"]`);
        if (input) input.value = num(cost[key], 0);
      }
      if (item.cooldownMs != null) {
        const input = card.querySelector('[data-field="cooldownMs"]');
        if (input) input.value = num(conf.cooldownMs, item.cooldownMs);
      }
      if (item.durationMs != null) {
        const input = card.querySelector('[data-field="durationMs"]');
        if (input) input.value = num(conf.durationMs, item.durationMs);
      }
      if (item.rate) {
        const input = card.querySelector('[data-field="successRate"]');
        if (input) input.value = num(conf.successRate, 0);
      }
      if (item.amount) {
        const input = card.querySelector('[data-field="amount"]');
        if (input) input.value = num(conf.amount, 0);
      }
      if (item.percent) {
        const input = card.querySelector('[data-field="percent"]');
        if (input) input.value = num(conf.percent, 0);
      }
      if (item.kinds) {
        const allowed = Array.isArray(conf.kinds) ? conf.kinds : ['money', 'food'];
        for (const kind of ['money', 'food']) {
          const input = card.querySelector(`[data-field="kinds"][data-kind="${kind}"]`);
          if (input) input.checked = allowed.includes(kind);
        }
      }
    }
  }

  function readScheme() {
    const box = q('ruleSchemeFields');
    const out = { ...(current.fixed && current.fixed.scheme && typeof current.fixed.scheme === 'object' ? current.fixed.scheme : {}) };
    for (const item of SCHEME_ADMIN_SPEC) {
      const card = box ? box.querySelector(`[data-scheme-card="${item.key}"]`) : null;
      const conf = {};
      const cost = {};
      if (card) {
        for (const [key] of COST_KEYS) {
          const input = card.querySelector(`[data-field="cost"][data-cost="${key}"]`);
          cost[key] = num(input && input.value, 0);
        }
        if (item.cooldownMs != null) conf.cooldownMs = Math.max(0, Math.round(num(card.querySelector('[data-field="cooldownMs"]')?.value, 0)));
        if (item.durationMs != null) conf.durationMs = Math.max(0, Math.round(num(card.querySelector('[data-field="durationMs"]')?.value, 0)));
        if (item.rate) conf.successRate = num(card.querySelector('[data-field="successRate"]')?.value, 0);
        if (item.amount) conf.amount = num(card.querySelector('[data-field="amount"]')?.value, 0);
        if (item.percent) conf.percent = num(card.querySelector('[data-field="percent"]')?.value, 0);
        if (item.kinds) {
          conf.kinds = ['money', 'food'].filter((kind) => card.querySelector(`[data-field="kinds"][data-kind="${kind}"]`)?.checked);
        }
      }
      out[item.key] = { cost, ...conf };
    }
    const payKind = q('fPublicityPayKind')?.value || 'money';
    const amount = num(q('fPublicityCostAmount')?.value, 0);
    const publicityCost = { money: 0, food: 0, troops: 0, honor: 0, premium: 0 };
    publicityCost[payKind] = amount;
    out.publicity = {
      ...(out.publicity && typeof out.publicity === 'object' ? out.publicity : {}),
      cost: publicityCost,
      cooldownMs: Math.max(0, Math.round(num(q('fCooldownPublicity')?.value, 0))),
      honor: num(q('fPublicityHonor')?.value, 0),
    };
    return out;
  }

  function defenseRowsOf(config) {
    const source = config && Array.isArray(config.levels) ? config.levels : [];
    const shared = config && config.repairCost && typeof config.repairCost === 'object' ? config.repairCost : null;
    if (!source.length) return [{ absorb: 5, money: 100, food: 0, troops: 0, repairMoney: 50, repairFood: 0, repairTroops: 0 }];
    return source.slice(0, 10).map((row) => {
      const cost = row && row.cost && typeof row.cost === 'object' ? row.cost : {};
      const repair = row && row.repairCost && typeof row.repairCost === 'object' ? row.repairCost : (shared || {});
      return {
        absorb: Math.max(0, Math.round(num(row && row.absorb, 0))),
        money: Math.max(0, Math.round(num(cost.money, 0))),
        food: Math.max(0, Math.round(num(cost.food, 0))),
        troops: Math.max(0, Math.round(num(cost.troops, 0))),
        repairMoney: Math.max(0, Math.round(num(repair.money, 50))),
        repairFood: Math.max(0, Math.round(num(repair.food, 0))),
        repairTroops: Math.max(0, Math.round(num(repair.troops, 0))),
      };
    });
  }

  function renderDefenseLevels(levels) {
    const box = q('fDefenseLevels');
    if (!box) return;
    const rows = Array.isArray(levels) && levels.length ? levels : defenseRowsOf(null);
    box.replaceChildren();
    rows.forEach((row, index) => {
      const block = document.createElement('div');
      block.className = 'battle-loss-tier defense-level';
      const title = document.createElement('strong');
      title.className = 'battle-damage-title';
      title.textContent = `第${index + 1}级`;
      const field = (label, key, value) => {
        const line = document.createElement('label');
        line.className = 'battle-damage-field';
        const name = document.createElement('span');
        name.textContent = label;
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '0';
        input.step = '1';
        input.value = String(num(value, 0));
        input.dataset.key = key;
        line.append(name, input);
        return line;
      };
      block.append(
        title,
        field('防御力', 'absorb', row.absorb),
        field('升级钱', 'money', row.money),
        field('升级粮', 'food', row.food),
        field('升级兵', 'troops', row.troops),
        field('修复钱', 'repairMoney', row.repairMoney),
        field('修复粮', 'repairFood', row.repairFood),
        field('修复兵', 'repairTroops', row.repairTroops),
      );
      box.append(block);
    });
  }

  function readDefenseLevels() {
    const box = q('fDefenseLevels');
    if (!box) return [];
    return [...box.querySelectorAll('.defense-level')].map((row) => ({
      absorb: Math.max(0, Math.round(num(row.querySelector('[data-key="absorb"]')?.value, 0))),
      money: Math.max(0, Math.round(num(row.querySelector('[data-key="money"]')?.value, 0))),
      food: Math.max(0, Math.round(num(row.querySelector('[data-key="food"]')?.value, 0))),
      troops: Math.max(0, Math.round(num(row.querySelector('[data-key="troops"]')?.value, 0))),
      repairMoney: Math.max(0, Math.round(num(row.querySelector('[data-key="repairMoney"]')?.value, 0))),
      repairFood: Math.max(0, Math.round(num(row.querySelector('[data-key="repairFood"]')?.value, 0))),
      repairTroops: Math.max(0, Math.round(num(row.querySelector('[data-key="repairTroops"]')?.value, 0))),
    }));
  }

  function renderBattleLossTiers(tiers) {
    const box = q('battleLossTiers');
    if (!box) return;
    const list = Array.isArray(tiers) ? tiers : [];
    box.replaceChildren();
    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'battle-loss-empty';
      empty.textContent = '还没有梯度。';
      box.append(empty);
      if (q('battleLossTierRemove')) q('battleLossTierRemove').hidden = true;
      return;
    }
    list.forEach((tier, index) => {
      const row = document.createElement('div');
      row.className = 'battle-loss-tier';
      const title = document.createElement('strong');
      title.className = 'battle-damage-title';
      title.textContent = `第${index + 1}梯度`;
      const troops = document.createElement('input');
      troops.type = 'number';
      troops.value = tier.troops == null ? '' : String(tier.troops);
      troops.dataset.tierField = 'troops';
      const percent = document.createElement('input');
      percent.type = 'number';
      percent.value = tier.percent == null ? '' : String(tier.percent);
      percent.dataset.tierField = 'percent';
      const line = (label, input, unit) => {
        const wrap = document.createElement('label');
        wrap.className = 'battle-damage-field';
        const name = document.createElement('span');
        name.textContent = label;
        const u = document.createElement('span');
        u.className = 'unit';
        u.textContent = unit;
        wrap.append(name, input, u);
        return wrap;
      };
      row.append(title, line('超过人数', troops, '人'), line('加速', percent, '%'));
      box.append(row);
    });
    if (q('battleLossTierRemove')) q('battleLossTierRemove').hidden = false;
  }

  function readBattleLossTiers(raw = false) {
    const box = q('battleLossTiers');
    if (!box) return [];
    return [...box.querySelectorAll('.battle-loss-tier')].map((row) => {
      const troops = row.querySelector('[data-tier-field="troops"]')?.value ?? '';
      const percent = row.querySelector('[data-tier-field="percent"]')?.value ?? '';
      return raw ? { troops, percent } : { troops: num(troops, 0), percent: num(percent, 0) };
    });
  }

  function renderBattleDamageLevels(levels) {
    const box = q('battleDamageLevels');
    if (!box) return;
    const list = Array.isArray(levels) ? levels : [];
    box.replaceChildren();
    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'battle-loss-empty';
      empty.textContent = '还没有伤害配置。';
      box.append(empty);
      if (q('battleDamageLevelRemove')) q('battleDamageLevelRemove').hidden = true;
      return;
    }
    list.forEach((level, index) => {
      const row = document.createElement('div');
      row.className = 'battle-damage-level';
      const title = document.createElement('strong');
      title.className = 'battle-damage-title';
      title.textContent = `第${index + 1}梯度`;
      const times = document.createElement('input');
      times.type = 'number';
      times.value = ratioToPercent(level.times);
      times.dataset.damageField = 'times';
      const multiplier = document.createElement('input');
      multiplier.type = 'number';
      multiplier.value = ratioToPercent(level.multiplier == null ? level.times : level.multiplier);
      multiplier.dataset.damageField = 'multiplier';
      const line = (label, input) => {
        const wrap = document.createElement('label');
        wrap.className = 'battle-damage-field';
        const name = document.createElement('span');
        name.textContent = label;
        const u = document.createElement('span');
        u.className = 'unit';
        u.textContent = '%';
        wrap.append(name, input, u);
        return wrap;
      };
      row.append(title, line('超过倍数', times), line('伤害倍数', multiplier));
      box.append(row);
    });
    if (q('battleDamageLevelRemove')) q('battleDamageLevelRemove').hidden = false;
  }

  function readBattleDamageLevels(raw = false) {
    const box = q('battleDamageLevels');
    if (!box) return [];
    return [...box.querySelectorAll('.battle-damage-level')].map((row) => {
      const times = row.querySelector('[data-damage-field="times"]')?.value ?? '';
      const multiplier = row.querySelector('[data-damage-field="multiplier"]')?.value ?? '';
      if (raw) {
        return {
          times: percentToRatio(times),
          multiplier: percentToRatio(multiplier),
        };
      }
      return { times: percentToRatio(times), multiplier: percentToRatio(multiplier) };
    });
  }

  function renderRebelPrices(box, maxValue, levels, legacyBase) {
    if (!box) return;
    const max = Math.max(0, Math.min(10, Math.round(num(maxValue, 0))));
    const rows = Array.isArray(levels) ? levels : [];
    box.replaceChildren();
    for (let level = 0; level <= max; level += 1) {
      const saved = rows.find((row) => Number(row && row.level) === level) || {};
      const rebel = saved.rebel && typeof saved.rebel === 'object' ? saved.rebel : (legacyBase && typeof legacyBase === 'object' ? legacyBase : {});
      const block = document.createElement('div');
      block.className = 'battle-loss-tier rebel-price-level';
      block.dataset.level = String(level);
      const title = document.createElement('strong');
      title.className = 'battle-damage-title';
      title.textContent = `第${level}级`;
      block.append(title);
      for (const [key, name] of COST_KEYS) {
        const line = document.createElement('label');
        line.className = 'battle-damage-field';
        const label = document.createElement('span');
        label.textContent = name;
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '0';
        input.dataset.kind = 'rebel';
        input.dataset.cost = key;
        input.value = String(num(rebel[key], 0));
        line.append(label, input);
        block.append(line);
      }
      if (level > 0) {
        const upgrade = saved.upgrade && typeof saved.upgrade === 'object' ? saved.upgrade : {};
        for (const [key, name] of COST_KEYS) {
          const line = document.createElement('label');
          line.className = 'battle-damage-field';
          const label = document.createElement('span');
          label.textContent = `升级${name}`;
          const input = document.createElement('input');
          input.type = 'number';
          input.min = '0';
          input.dataset.kind = 'upgrade';
          input.dataset.cost = key;
          input.value = String(num(upgrade[key], 0));
          line.append(label, input);
          block.append(line);
        }
      }
      box.append(block);
    }
  }

  function readRebelPrices(box) {
    if (!box) return [];
    return [...box.querySelectorAll('.rebel-price-level')].map((row) => {
      const readKind = (kind) => {
        const out = {};
        for (const [key] of COST_KEYS) {
          out[key] = num(row.querySelector(`[data-kind="${kind}"][data-cost="${key}"]`)?.value, 0);
        }
        return out;
      };
      const level = Number(row.dataset.level) || 0;
      const item = { level, rebel: readKind('rebel') };
      if (level > 0) item.upgrade = readKind('upgrade');
      return item;
    });
  }

  function levelUnits(seed, level) {
    const units = { infantry: 0, archer: 0, cavalry: 0 };
    if (seed && seed.units && typeof seed.units === 'object') {
      for (const [id] of TROOP_TYPES) units[id] = Math.max(0, Math.min(9999, Math.floor(num(seed.units[id], 0))));
      return units;
    }
    const troops = seed ? Math.max(0, Math.min(9999, num(seed.troops, 0))) : (level === 1 ? Math.max(0, num(q('fTroops')?.value, 0)) : 0);
    units.infantry = troops;
    return units;
  }

  function normalizeLevels(seeds) {
    const seedRows = Array.isArray(seeds) ? seeds : [];
    return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((level) => {
      const seed = seedRows.find((item) => Number(item.level) === level);
      const units = levelUnits(seed, level);
      return {
        level,
        units,
        troops: units.infantry + units.archer + units.cavalry,
        buildings: seed
          ? (Array.isArray(seed.buildings) ? seed.buildings : [])
            .filter((b) => b && b.id && Number(b.count) > 0)
            .map((b) => ({ id: String(b.id), count: Math.max(1, Number(b.count) || 1) }))
          : [],
      };
    });
  }

  function appendCountCards(list, rows) {
    list.classList.add('level-pick-grid');
    for (const row of rows) {
      const card = document.createElement('label');
      card.className = 'level-pick-card';
      const title = document.createElement('strong');
      title.textContent = row.title;
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = String(row.max);
      input.step = '1';
      input.value = String(Math.max(0, Math.min(row.max, Math.floor(num(row.value, 0)))));
      const paint = () => {
        const value = Math.max(0, Math.min(row.max, Math.floor(num(input.value, 0))));
        card.classList.toggle('is-on', value > 0);
        row.onInput(value);
      };
      input.addEventListener('input', paint);
      paint();
      card.append(title, input);
      list.append(card);
    }
  }

  function renderRuleCityLevels() {
    const list = q('ruleCityLevels');
    if (!list) return;
    list.replaceChildren();
    const defs = buildingDraft.filter((b) => b && b.id && b.enabled !== false);
    for (const rowData of levelDraft) {
      const card = document.createElement('div');
      card.className = `level-card${rowData.level === 1 ? ' level-one' : ''}`;
      const head = document.createElement('div');
      head.className = 'level-card-head';
      const title = document.createElement('strong');
      title.textContent = `${rowData.level} 级`;
      const badge = document.createElement('span');
      badge.className = `level-badge${rowData.level === 1 ? ' assignable' : ''}`;
      badge.textContent = rowData.level === 1 ? '参与玩家分配' : '固定中立城';
      head.append(title, badge);
      card.append(head);
      const troopList = document.createElement('div');
      troopList.className = 'level-buildings';
      appendCountCards(troopList, TROOP_TYPES.map(([id, name]) => ({
        title: name,
        value: rowData.units[id],
        max: 9999,
        onInput(value) {
          rowData.units[id] = value;
          rowData.troops = TROOP_TYPES.reduce((sum, [type]) => sum + (Number(rowData.units[type]) || 0), 0);
        },
      })));
      card.append(troopList);
      const buildingHead = document.createElement('div');
      buildingHead.className = 'level-buildings-title';
      buildingHead.textContent = '可持有建筑';
      card.append(buildingHead);
      const buildingList = document.createElement('div');
      buildingList.className = 'level-buildings';
      appendCountCards(buildingList, defs.map((def) => {
        const existing = rowData.buildings.find((b) => b.id === def.id) || null;
        return {
          title: def.name || def.id,
          value: existing ? existing.count : 0,
          max: 99,
          onInput(value) {
            if (value <= 0) {
              rowData.buildings = rowData.buildings.filter((b) => b.id !== def.id);
              return;
            }
            const entry = rowData.buildings.find((b) => b.id === def.id);
            if (entry) entry.count = value;
            else rowData.buildings.push({ id: def.id, count: value });
          },
        };
      }));
      card.append(buildingList);
      list.append(card);
    }
  }

  function renderNeutralCity() {
    const list = q('ruleNeutralCity');
    if (!list) return;
    list.replaceChildren();
    const card = document.createElement('div');
    card.className = 'level-card level-neutral';
    const head = document.createElement('div');
    head.className = 'level-card-head';
    const title = document.createElement('strong');
    title.textContent = '无主 1 级城';
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'btn ghost small';
    add.textContent = '增加方案';
    add.addEventListener('click', () => {
      if (mode === 'view') return;
      neutralDraft.plans.push({
        id: `plan-${Date.now().toString(36)}`,
        buildings: [],
        units: { infantry: 0, archer: 0, cavalry: 0 },
      });
      renderNeutralCity();
    });
    head.append(title, add);
    card.append(head);
    const plans = document.createElement('div');
    plans.className = 'neutral-plan-list';
    neutralDraft.plans.forEach((plan, index) => {
      const cell = document.createElement('div');
      cell.className = 'neutral-plan-cell';
      const label = document.createElement('span');
      label.className = 'neutral-plan-name';
      const troops = TROOP_TYPES.filter(([id]) => num(plan.units[id]) > 0).map(([id, name]) => `${name} ${plan.units[id]}`);
      label.textContent = `方案 ${index + 1}${troops.length ? ` · ${troops.join(' ')}` : ''}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn ghost small';
      remove.textContent = '删除';
      remove.addEventListener('click', () => {
        if (mode === 'view') return;
        neutralDraft.plans = neutralDraft.plans.filter((row) => row.id !== plan.id);
        renderNeutralCity();
      });
      cell.append(label, remove);
      const troopList = document.createElement('div');
      troopList.className = 'level-buildings';
      appendCountCards(troopList, TROOP_TYPES.map(([id, name]) => ({
        title: name,
        value: plan.units[id],
        max: 9999,
        onInput(value) { plan.units[id] = value; },
      })));
      cell.append(troopList);
      plans.append(cell);
    });
    card.append(plans);
    list.append(card);
  }

  function renderRuleBuildings(list) {
    buildingDraft = (Array.isArray(list) ? list : []).map((b) => ({
      ...b,
      skills: Array.isArray(b.skills) ? [...b.skills] : [],
    }));
    const grid = q('ruleBuildingGrid');
    if (!grid) return;
    grid.replaceChildren();
    for (const b of buildingDraft) {
      const card = document.createElement('div');
      card.className = `building-card${b.enabled ? '' : ' off'}`;
      const head = document.createElement('div');
      head.className = 'b-card-head';
      const name = document.createElement('input');
      name.className = 'b-name';
      name.maxLength = 12;
      name.value = b.name || '';
      name.addEventListener('input', () => { b.name = name.value; });
      const idTag = document.createElement('span');
      idTag.className = 'b-id';
      idTag.textContent = b.id;
      const openLabel = document.createElement('label');
      openLabel.className = 'b-open';
      const openChk = document.createElement('input');
      openChk.type = 'checkbox';
      openChk.checked = b.enabled !== false;
      openChk.addEventListener('change', () => {
        b.enabled = openChk.checked;
        card.classList.toggle('off', !b.enabled);
      });
      openLabel.append(openChk, document.createTextNode('开放'));
      head.append(name, idTag, openLabel);
      const numRow = (labelText, key, unit) => {
        const row = document.createElement('div');
        row.className = 'b-row';
        const lab = document.createElement('label');
        lab.textContent = labelText;
        const tail = document.createElement('span');
        tail.className = 'tail';
        const input = document.createElement('input');
        input.type = 'number';
        input.value = String(b[key] ?? 0);
        input.addEventListener('input', () => {
          const n = Number(input.value);
          if (Number.isFinite(n)) b[key] = n;
        });
        const unitEl = document.createElement('span');
        unitEl.className = 'unit';
        unitEl.textContent = unit;
        tail.append(input, unitEl);
        row.append(lab, tail);
        return row;
      };
      const costRow = () => {
        const block = document.createElement('div');
        block.className = 'b-cost';
        const lab = document.createElement('label');
        lab.textContent = '建造消耗';
        const gridCost = document.createElement('div');
        gridCost.className = 'cost-grid';
        for (const [key, label] of [['costMoney', '钱'], ['costFood', '粮'], ['costTroops', '兵'], ['costHonor', '荣誉']]) {
          const cell = document.createElement('span');
          cell.className = 'cost-cell';
          const em = document.createElement('em');
          em.textContent = label;
          const input = document.createElement('input');
          input.type = 'number';
          input.value = String(b[key] ?? 0);
          input.addEventListener('input', () => {
            const n = Number(input.value);
            if (Number.isFinite(n)) b[key] = n;
          });
          cell.append(em, input);
          gridCost.append(cell);
        }
        block.append(lab, gridCost);
        return block;
      };
      card.append(head, costRow(), numRow('建造耗时', 'buildSeconds', '秒'), numRow('取消折损', 'cancelLoss', '%'));
      if (!isUnitBarracks(b.id)) {
        const row = document.createElement('div');
        row.className = 'b-row';
        const lab = document.createElement('label');
        lab.textContent = '每游戏日产出';
        const tail = document.createElement('span');
        tail.className = 'tail';
        const sel = document.createElement('select');
        for (const [key, label] of [['money', '钱'], ['food', '粮'], ['troops', '兵'], ['stratagem', '计谋'], ['none', '无产出']]) {
          const opt = document.createElement('option');
          opt.value = key;
          opt.textContent = label;
          if (key === b.produce) opt.selected = true;
          sel.append(opt);
        }
        sel.addEventListener('change', () => { b.produce = sel.value; });
        const out = document.createElement('input');
        out.type = 'number';
        out.value = String(b.output ?? 0);
        out.addEventListener('input', () => {
          const n = Number(out.value);
          if (Number.isFinite(n)) b.output = n;
        });
        tail.append(sel, out);
        row.append(lab, tail);
        card.append(row);
      }
      card.append(numRow('每方上限', 'maxCount', '座'));
      if (b.id === 'shogunate') {
        const block = document.createElement('div');
        block.className = 'b-skills';
        const lab = document.createElement('label');
        lab.textContent = '幕府技能（随本套规则启用）';
        const skillGrid = document.createElement('div');
        skillGrid.className = 'b-skill-grid';
        for (const skill of BUILDING_SKILLS) {
          const option = document.createElement('label');
          option.className = 'b-skill-option';
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.checked = Array.isArray(b.skills) && b.skills.includes(skill.key);
          input.addEventListener('change', () => {
            if (!Array.isArray(b.skills)) b.skills = [];
            if (input.checked) {
              if (!b.skills.includes(skill.key)) b.skills.push(skill.key);
            } else {
              b.skills = b.skills.filter((key) => key !== skill.key);
            }
          });
          option.append(input, document.createTextNode(skill.name));
          skillGrid.append(option);
        }
        block.append(lab, skillGrid);
        card.append(block);
      }
      if (isUnitBarracks(b.id)) {
        card.append(numRow('粮耗减免', 'upkeepReduce', '%'));
        card.append(numRow('移动加速', 'marchSpeedBonus', '%'));
        card.append(numRow('招兵时间', 'recruitTimeBonus', '%'));
      }
      grid.append(card);
    }
  }

  function readRulesForm() {
    const next = { ...(current.fixed && typeof current.fixed === 'object' ? current.fixed : {}) };
    for (const [id, key] of FIELD_MAP) {
      const node = q(id);
      if (!node) continue;
      if (node.type === 'checkbox') next[key] = node.checked === true;
      else if (node.tagName === 'SELECT') next[key] = node.value;
      else {
        const n = Number(node.value);
        next[key] = Number.isFinite(n) ? n : node.value;
      }
    }
    const cutoff = q('fVictoryCountdownCutoffMs');
    if (cutoff) next.victoryCountdownCutoffMs = Math.max(0, Math.round(num(cutoff.value, 0) * 60000));
    for (const [id, path] of NESTED_FIELDS) {
      const node = q(id);
      if (!node) continue;
      setPath(next, path, num(node.value, 0));
    }
    for (const [prefix, key] of COST_GROUPS) next[key] = readCost(prefix);
    const inner = q('fRaidDemolishInnerBuildings');
    const outer = q('fRaidDemolishOuterBuildings');
    if (inner) next.raidDemolishInnerBuildings = inner.checked === true;
    if (outer) next.raidDemolishOuterBuildings = outer.checked === true;
    next.bots = {
      fillEmpty: q('ruleBotFillEmpty') ? q('ruleBotFillEmpty').checked === true : false,
      count: Math.max(0, Math.min(12, Math.round(num(q('ruleBotCount') && q('ruleBotCount').value, 0)))),
      schemeId: String((q('ruleBotScheme') && q('ruleBotScheme').value) || (next.bots && next.bots.schemeId) || 'default'),
    };
    next.scheme = readScheme();
    const defenseRows = readDefenseLevels();
    if (defenseRows.length) {
      next.cityDefense = {
        levels: defenseRows.map((row) => ({
          absorb: row.absorb,
          cost: { money: row.money, food: row.food, troops: row.troops },
          repairCost: { money: row.repairMoney, food: row.repairFood, troops: row.repairTroops },
        })),
      };
    }
    next.battleLossTiers = readBattleLossTiers();
    next.battleDamageLevels = readBattleDamageLevels();
    const rebel = readRebelPrices(q('fRebelPriceLevels'));
    if (rebel.length) {
      next.rebelPriceLevels = rebel;
      next.rebelPriceMax = rebel.length - 1;
    }
    const cabinetRebel = readRebelPrices(q('fCabinetRebelPriceLevels'));
    if (cabinetRebel.length) {
      next.cabinetRebelPriceLevels = cabinetRebel;
      next.cabinetRebelPriceMax = cabinetRebel.length - 1;
    }
    next.neutralCity = clone(neutralDraft);
    return next;
  }

  function read() {
    const name = String((q('ruleSetNameInput') && q('ruleSetNameInput').value) || '').trim();
    const hidden = allowHiddenFromPlayers && q('ruleHiddenFromPlayers')
      ? q('ruleHiddenFromPlayers').checked === true
      : false;
    return {
      name,
      config: readRulesForm(),
      cityLevels: levelDraft.map((row) => ({
        level: row.level,
        units: { ...row.units },
        troops: TROOP_TYPES.reduce((sum, [type]) => sum + (Number(row.units[type]) || 0), 0),
        buildings: row.buildings.map((b) => ({ id: b.id, count: Math.max(1, Math.min(99, Math.floor(num(b.count, 1)))) })),
      })),
      buildings: buildingDraft.map((b) => ({ ...b, skills: Array.isArray(b.skills) ? [...b.skills] : [] })),
      match: {
        ...(current.match && typeof current.match === 'object' ? current.match : {}),
        matchLordSeconds: Number(q('matchLordSeconds') && q('matchLordSeconds').value) || 30,
        rankedLordSeconds: Number(q('rankedLordSeconds') && q('rankedLordSeconds').value) || 30,
      },
      hiddenFromPlayers: hidden,
    };
  }

  function setMode(nextMode) {
    mode = nextMode === 'view' ? 'view' : 'edit';
    const readonly = mode === 'view';
    root.querySelectorAll('input, select, textarea, button.rule-entry-cat, button.rule-entry-btn').forEach((node) => {
      if (node.classList.contains('rule-entry-cat') || node.classList.contains('rule-entry-btn')) return;
      node.disabled = readonly;
    });
    root.querySelectorAll('#rulesForm button, .level-card button').forEach((node) => {
      node.disabled = readonly;
    });
    const view = q('ruleViewPanel');
    const form = q('rulesForm');
    const nav = q('ruleEntryNav');
    if (view) view.hidden = !readonly;
    if (form) form.hidden = readonly;
    if (nav) nav.hidden = readonly;
    if (readonly) {
      const body = q('ruleViewBody');
      if (body) {
        const fixed = current.fixed || {};
        body.innerHTML = `<div class="rule-view-row"><span class="rule-view-label">规则名称</span><span class="rule-view-value">${current.name || ''}</span></div>`
          + `<div class="rule-view-row"><span class="rule-view-label">初始金钱</span><span class="rule-view-value">${fixed.startMoney ?? ''}</span></div>`
          + `<div class="rule-view-row"><span class="rule-view-label">初始粮草</span><span class="rule-view-value">${fixed.startFood ?? ''}</span></div>`
          + `<div class="rule-view-row"><span class="rule-view-label">产出周期</span><span class="rule-view-value">${fixed.daySeconds ?? ''}</span></div>`;
      }
    }
  }

  async function mount() {
    if (!root.querySelector('#rulesForm')) {
      const res = await fetch('/rule-editor.html', { cache: 'no-store' });
      root.innerHTML = await res.text();
    }
    const hiddenLabel = root.querySelector('label[for="ruleHiddenFromPlayers"]');
    if (hiddenLabel) hiddenLabel.hidden = !allowHiddenFromPlayers;
    initSchemeConfigForm();
    bindNav();
    showRuleEntry('map');
  }

  async function load(rule) {
    await mount();
    const src = rule && typeof rule === 'object' ? rule : {};
    const body = src.rule && typeof src.rule === 'object' ? src.rule : src;
    current = {
      name: String(src.name || body.name || ''),
      fixed: clone(body.fixed || src.fixed || {}) || {},
      cityLevels: clone(body.cityLevels || src.cityLevels || []) || [],
      buildings: clone(body.buildings || src.buildings || []) || [],
      match: clone(body.match || src.match || null),
      hiddenFromPlayers: src.hiddenFromPlayers === true,
    };
    if (q('ruleSetNameInput')) q('ruleSetNameInput').value = current.name;
    if (q('ruleHiddenFromPlayers')) q('ruleHiddenFromPlayers').checked = current.hiddenFromPlayers;
    fillFields(current.fixed);
    renderRuleBuildings(current.buildings);
    levelDraft = normalizeLevels(current.cityLevels);
    const neutral = current.fixed && current.fixed.neutralCity;
    const plans = neutral && Array.isArray(neutral.plans) ? neutral.plans : [];
    neutralDraft = {
      plans: plans.map((plan, index) => ({
        id: String(plan.id || `plan-${index + 1}`),
        buildings: Array.isArray(plan.buildings) ? plan.buildings : [],
        units: {
          infantry: num(plan.units && plan.units.infantry, plan.troops || 0),
          archer: num(plan.units && plan.units.archer, 0),
          cavalry: num(plan.units && plan.units.cavalry, 0),
        },
      })),
    };
    renderRuleCityLevels();
    renderNeutralCity();
    setMode(mode);
  }

  return {
    mount,
    load,
    read,
    setMode,
  };
}
