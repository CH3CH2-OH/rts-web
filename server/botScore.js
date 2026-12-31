/** 阶段目标连续打分。保命是硬约束，不参加风格比较。 */

import { estimateFight } from './botPlan.js';
import { memoryScoreAdjust } from './botMind.js';

function n(value) {
  return Math.max(0, Math.floor(Number(value) || 0));
}

function clamp(value) {
  return Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
}

function styleOf(style) {
  const row = style && typeof style === 'object' ? style : {};
  return {
    attack: n(row.attack),
    farm: n(row.farm),
    ally: n(row.ally),
    scheme: n(row.scheme),
    caution: n(row.caution),
  };
}

function ownTroops(facts, query) {
  const fromQuery = (query && query.cities || []).reduce((sum, city) => sum + n(city && city.troops), 0);
  if (fromQuery > 0) return fromQuery;
  return n(facts && facts.resources && facts.resources.self && facts.resources.self.resources && facts.resources.self.resources.troops);
}

function ownArmy(facts, query) {
  const cities = (query && query.cities) || [];
  if (cities.length) {
    return cities.reduce((army, city) => {
      army.infantry += n(city && city.infantry);
      army.archer += n(city && city.archer);
      army.cavalry += n(city && city.cavalry);
      army.troops += n(city && city.troops);
      return army;
    }, { infantry: 0, archer: 0, cavalry: 0, troops: 0 });
  }
  const troops = ownTroops(facts, query);
  return { infantry: troops, archer: 0, cavalry: 0, troops };
}

function focusCity(query, intent) {
  const focusId = intent && intent.focusCityId ? String(intent.focusCityId) : '';
  const neighbors = (query && query.neighbors) || [];
  if (focusId) {
    const hit = neighbors.find((row) => row && String(row.id) === focusId && row.attackable);
    if (hit) return hit;
  }
  return neighbors.find((row) => row && row.attackable) || null;
}

function knownProbe(query, cityId) {
  const probe = query && query.probes && query.probes[cityId];
  return probe && probe.known ? probe : null;
}

function pushGoal(goals, id, score, reason) {
  goals.push({ id, score: clamp(score), reason });
}

export function scoreBotGoals({ facts, query, mind, style, intent, planConfig, late } = {}) {
  const q = query || {};
  if (q.surviveReady) {
    const picked = { id: 'survive', score: 100, reason: '粮不够撑过保命天数' };
    return { goals: [picked], picked };
  }

  const tilts = styleOf(style);
  const mood = (mind && mind.mood) || {};
  const memory = (mind && mind.memory) || {};
  const day = n(facts && facts.resources && facts.resources.day);
  const pressure = n(mood.pressure);
  const momentum = n(mood.momentum);
  const goals = [];

  const foodDays = Number(q.foodDays);
  const foodNeed = Number.isFinite(foodDays) && foodDays < 6 ? 12 : 0;
  pushGoal(goals, 'farm', tilts.farm + foodNeed + pressure / 5 - momentum / 8, '补粮');

  if (q.recruitReady) {
    pushGoal(goals, 'recruit', tilts.farm * 0.35 + tilts.attack * 0.35 + pressure / 6, '补兵');
  }

  const city = focusCity(q, intent);
  if (city) {
    const probe = knownProbe(q, city.id);
    const focusBonus = intent && String(intent.focusCityId) === String(city.id) ? 8 : 0;
    if (!probe) {
      const failures = n(q.probes && q.probes[city.id] && q.probes[city.id].failures);
      const cap = n(planConfig && planConfig.maxProbeTimes) || 2;
      if (failures < cap) {
        pushGoal(goals, 'probe', tilts.attack * 0.55 + tilts.scheme * 0.2 + focusBonus - tilts.caution / 8, '探明守军');
      }
    } else {
      const fight = estimateFight(ownArmy(facts, q), probe, facts && facts.rules && facts.rules.battleDamageLevels, 0);
      let attack = tilts.attack + focusBonus + momentum / 4 - pressure / 3 - tilts.caution / 10;
      if (fight.win) attack += 16;
      else if (n(fight.defenderLeft && fight.defenderLeft.troops) + 2 < n(probe.troops)) attack += 6;
      else attack -= 28;
      pushGoal(goals, 'attack', attack, fight.win ? '推演能打下' : '推演未拿下');
      if (!fight.win) {
        pushGoal(goals, 'chip', tilts.attack * 0.7 + focusBonus - tilts.caution / 6, '削守');
      }
    }
  }

  const assault = !!(late && late.assault);
  const preferAttack = !!(late && late.preferAttack);
  const seekAlly = !!(late && late.seekAlly);
  if (preferAttack) {
    const combat = goals.find((goal) => goal.id === 'attack' || goal.id === 'probe' || goal.id === 'chip');
    if (combat) combat.score = Math.max(combat.score, 90);
  }
  const canAlly = !late || late.allowAlly !== false;
  if (canAlly && (!late || !late.joined)) {
    const requests = (facts && facts.diplomacy && facts.diplomacy.requests) || [];
    const incoming = requests.find((row) => row && row.role === 'incoming');
    if (incoming) {
      const adjust = memoryScoreAdjust(memory, incoming.fromId, day);
      let reply = tilts.ally + adjust + pressure / 4;
      if (seekAlly) reply = Math.max(reply, 90);
      pushGoal(goals, 'reply', reply, '回应结盟');
    } else if (!late || !late.member) {
      const other = city && city.ownerId ? city.ownerId : (intent && intent.focusPlayerId);
      const adjust = other ? memoryScoreAdjust(memory, other, day) : 0;
      const cities = ((facts && facts.resources && facts.resources.self && facts.resources.self.cities) || []).length;
      let ally = tilts.ally + adjust + pressure / 5 + Math.min(8, cities) - momentum / 10;
      if (seekAlly) ally = Math.max(ally, 90);
      pushGoal(goals, 'ally', ally, '求盟');
    }
  }

  if (assault) {
    const highestId = q.lastHighest && q.lastHighest.id;
    const probe = highestId ? knownProbe(q, highestId) : (city ? knownProbe(q, city.id) : null);
    if (q.lastHighest && q.lastHighest.attackable && probe) {
      const fight = estimateFight(ownArmy(facts, q), probe, facts && facts.rules && facts.rules.battleDamageLevels, 0);
      if (fight.win) {
        const attack = goals.find((goal) => goal.id === 'attack');
        if (attack) attack.score = Math.max(attack.score, 96);
        else pushGoal(goals, 'attack', 96, '推演能打下');
      } else {
        const recruit = goals.find((goal) => goal.id === 'recruit');
        if (recruit) recruit.score = Math.max(recruit.score, 90);
        else pushGoal(goals, 'recruit', 90, '最高城打不下，先招兵');
      }
    } else if (city) {
      const stepProbe = knownProbe(q, city.id);
      if (stepProbe) {
        const fight = estimateFight(ownArmy(facts, q), stepProbe, facts && facts.rules && facts.rules.battleDamageLevels, 0);
        if (fight.win) {
          const attack = goals.find((goal) => goal.id === 'attack');
          if (attack) attack.score = Math.max(attack.score, 96);
          else pushGoal(goals, 'attack', 96, '推演能打下');
        } else {
          const recruit = goals.find((goal) => goal.id === 'recruit');
          if (recruit) recruit.score = Math.max(recruit.score, 90);
          else pushGoal(goals, 'recruit', 90, '最高城打不下，先招兵');
        }
      } else {
        const probeGoal = goals.find((goal) => goal.id === 'probe');
        if (probeGoal) probeGoal.score = Math.max(probeGoal.score, 90);
        else pushGoal(goals, 'probe', 90, '探明最高城');
      }
    }
  }

  if (facts && facts.schemes) {
    pushGoal(goals, 'scheme', tilts.scheme + (city && knownProbe(q, city.id) ? 6 : 0), '计谋');
  }

  const people = facts && facts.people;
  if (people && Array.isArray(people.family) && people.family.some((row) => row && row.appointable)) {
    pushGoal(goals, 'office', 28 + tilts.farm / 8, '任官');
  }

  if (facts && facts.transports) {
    pushGoal(goals, 'transport', tilts.farm * 0.4 + tilts.caution / 6, '运输');
  }

  goals.sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));
  return { goals, picked: goals[0] || { id: 'farm', score: 0, reason: '没有更高目标' } };
}
