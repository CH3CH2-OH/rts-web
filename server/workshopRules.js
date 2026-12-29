import { nextPublishVersion } from './workshopMaps.js';

export { nextPublishVersion };
export const WORKSHOP_RULE_MAX = 20;
export const WORKSHOP_RULE_NAME_MAX = 12;

export function normalizeRuleName(name) {
  return String(name || '').trim();
}

export function workshopRuleNameError(name, ownerDrafts, selfId) {
  const next = normalizeRuleName(name);
  if (!next) return '请填写规则名称';
  if (next.length > WORKSHOP_RULE_NAME_MAX) return '规则名称最长 12 字';
  const taken = (Array.isArray(ownerDrafts) ? ownerDrafts : []).some((row) => (
    String(row.id) !== String(selfId || '') && normalizeRuleName(row.name) === next
  ));
  return taken ? '已有同名规则' : '';
}

export function workshopRuleSaveError(rule) {
  if (!rule || typeof rule !== 'object') return '规则数据无效';
  return workshopRuleNameError(rule.name, [], '');
}

export function workshopRulePublishError(rule) {
  return workshopRuleSaveError(rule);
}

export function ruleWarehouseList(drafts, versions) {
  const latest = new Map();
  for (const row of Array.isArray(versions) ? versions : []) {
    const key = String(row.draftId || '');
    const prev = latest.get(key);
    if (!prev || Number(row.version) > Number(prev.version)) latest.set(key, row);
  }
  return (Array.isArray(drafts) ? drafts : [])
    .filter((draft) => draft && draft.listed === true && Number(draft.latestVersion) > 0)
    .map((draft) => {
      const version = latest.get(String(draft.id));
      if (!version || Number(version.version) !== Number(draft.latestVersion)) return null;
      const rule = version.rule || {};
      return {
        draftId: draft.id,
        ownerUid: draft.ownerUid,
        name: rule.name || draft.name,
        version: Number(version.version),
        versionLabel: String(version.versionLabel || ''),
        description: String(version.description || ''),
        rule,
      };
    })
    .filter(Boolean);
}

export function ruleFavoriteCopy({ uid, draft, version, authorName, now }) {
  const rule = structuredClone(version.rule || {});
  return {
    id: `rfav-${uid}-${draft.id}-v${version.version}`,
    ownerUid: Number(uid),
    sourceDraftId: String(draft.id),
    sourceVersion: Number(version.version),
    authorUid: Number(draft.ownerUid),
    authorName: String(authorName || ''),
    name: String(rule.name || draft.name || ''),
    description: String(version.description || ''),
    versionLabel: String(version.versionLabel || ''),
    rule,
    createdAt: Number(now) || Date.now(),
  };
}

export function resolvePlayerRoomRule({ uid, kind, id, defaultRule, drafts, favorites, betaAccess = false, betaRules = [] }) {
  const self = Number(uid);
  const picked = String(kind || 'default');
  if (!defaultRule) return { error: '请先到管理后台指定自创房间规则' };
  if (picked === 'default' || picked === '') {
    return {
      kind: 'default',
      rule: defaultRule,
      ruleId: String(defaultRule.id),
      ruleLabel: '默认规则',
    };
  }
  if (picked === 'beta') {
    // 标记「对内测玩家可见」的官方规则：仅内测玩家可选用
    if (betaAccess !== true) return { error: '规则不可见' };
    const rule = (Array.isArray(betaRules) ? betaRules : []).find((item) => String(item.id) === String(id || ''));
    if (!rule) return { error: '规则不存在' };
    return { kind: 'beta', rule, ruleId: String(rule.id), ruleLabel: `规则「${rule.name || '未命名规则'}」` };
  }
  if (picked === 'mine') {
    const draft = (drafts || []).find((item) => String(item.id) === String(id || ''));
    if (!draft) return { error: '规则不存在' };
    if (Number(draft.ownerUid) !== self) return { error: '只能使用自己保存的规则' };
    const rule = draft.rule || draft;
    return { kind: 'mine', rule, ruleId: String(draft.id), ruleLabel: `规则「${rule.name || draft.name}」` };
  }
  if (picked === 'favorite') {
    const fav = (favorites || []).find((item) => String(item.id) === String(id || ''));
    if (!fav) return { error: '收藏不存在' };
    if (Number(fav.ownerUid) !== self) return { error: '只能使用自己收藏的规则' };
    return { kind: 'favorite', rule: fav.rule, ruleId: String(fav.id), ruleLabel: `规则「${fav.name}」` };
  }
  return { error: '请选择游戏规则' };
}
