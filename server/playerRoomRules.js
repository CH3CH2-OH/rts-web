export function betaAccessOf(user) {
  return !!(user && user.betaAccess === true);
}

export function playerRoomDefaultRule(ruleSets, defaultRuleId) {
  const id = String(defaultRuleId || '');
  if (!id) return null;
  return (Array.isArray(ruleSets) ? ruleSets : []).find((item) => item && String(item.id) === id) || null;
}

export function playerRoomRuleOptions(ruleSets, betaAccess) {
  if (!betaAccess) return [];
  return (Array.isArray(ruleSets) ? ruleSets : [])
    .filter((item) => item && item.id)
    .map((item) => ({
      id: String(item.id),
      name: String(item.name || '未命名规则').slice(0, 24),
    }));
}

export function resolveCreateRoomRuleId({ betaAccess, requestedRuleId, defaultRuleId, ruleSets }) {
  const fallback = playerRoomDefaultRule(ruleSets, defaultRuleId);
  if (!fallback) return { error: '请先到管理后台指定自创房间规则' };
  if (!betaAccess) return { ruleId: String(fallback.id) };
  const requested = String(requestedRuleId || '').trim() || String(fallback.id);
  const chosen = (Array.isArray(ruleSets) ? ruleSets : []).find((item) => item && String(item.id) === requested);
  if (!chosen) return { error: '该游戏规则不存在，无法创建房间' };
  return { ruleId: String(chosen.id) };
}

export function resolveSettingsRuleId({ betaAccess, isHost, requestedRuleId, currentRuleId, ruleSets }) {
  const current = String(currentRuleId || '');
  if (!isHost || !betaAccess) return { ruleId: current, change: false };
  const requested = String(requestedRuleId || current).trim();
  if (!requested || requested === current) return { ruleId: current, change: false };
  const chosen = (Array.isArray(ruleSets) ? ruleSets : []).find((item) => item && String(item.id) === requested);
  if (!chosen) return { error: '这套规则不能用' };
  return { ruleId: String(chosen.id), change: true };
}
