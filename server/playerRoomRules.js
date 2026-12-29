export function betaAccessOf(user) {
  return !!(user && user.betaAccess === true);
}

export function playerRoomDefaultRule(ruleSets, defaultRuleId) {
  const id = String(defaultRuleId || '');
  if (!id) return null;
  return (Array.isArray(ruleSets) ? ruleSets : []).find((item) => item && String(item.id) === id) || null;
}

export function playerRoomRuleChoices({ defaultRule, drafts, favorites, uid, betaAccess = false, betaRules = [] }) {
  const self = Number(uid);
  // 官方规则里只有后台指定的默认规则对普通玩家可见；勾选「对内测玩家可见」的规则只追加给内测玩家
  const defaultRuleId = String(defaultRule && defaultRule.id ? defaultRule.id : '');
  const betaList = betaAccess === true
    ? (Array.isArray(betaRules) ? betaRules : [])
        .filter((item) => item && String(item.id) !== defaultRuleId)
        .map((item) => ({ kind: 'beta', id: String(item.id), name: String(item.name || '未命名规则') }))
    : [];
  const defaultEntry = { kind: 'default', id: '', name: '默认规则' };
  if (betaList.length) defaultEntry.extra = betaList;
  return {
    defaultRuleReady: !!defaultRule,
    rules: {
      default: defaultEntry,
      mine: (Array.isArray(drafts) ? drafts : [])
        .filter((row) => Number(row.ownerUid) === self)
        .map((row) => ({ kind: 'mine', id: String(row.id), name: String(row.name || '未命名规则') })),
      favorites: (Array.isArray(favorites) ? favorites : [])
        .filter((row) => Number(row.ownerUid) === self)
        .map((row) => ({ kind: 'favorite', id: String(row.id), name: String(row.name || '未命名规则') })),
    },
  };
}

export function resolveSettingsRuleChange({ isHost, requestedKind, requestedId, currentKind, currentId }) {
  if (!isHost) return { change: false };
  const nextKind = String(requestedKind || currentKind || 'default');
  const nextId = String(requestedId || '');
  const prevKind = String(currentKind || 'default');
  const prevId = String(currentId || '');
  if (nextKind === prevKind && nextId === prevId) return { change: false };
  return { change: true };
}
