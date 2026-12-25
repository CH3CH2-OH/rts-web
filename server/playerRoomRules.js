export function betaAccessOf(user) {
  return !!(user && user.betaAccess === true);
}

export function playerRoomDefaultRule(ruleSets, defaultRuleId) {
  const id = String(defaultRuleId || '');
  if (!id) return null;
  return (Array.isArray(ruleSets) ? ruleSets : []).find((item) => item && String(item.id) === id) || null;
}

export function playerRoomRuleChoices({ defaultRule, drafts, favorites, uid }) {
  const self = Number(uid);
  return {
    defaultRuleReady: !!defaultRule,
    rules: {
      default: { kind: 'default', id: '', name: '默认规则' },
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
