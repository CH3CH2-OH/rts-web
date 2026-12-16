export function tutorialClicks(step, sub, ctx) {
  const cityA = ctx && ctx.cityA;
  const cityN = ctx && ctx.cityN;
  const botId = (ctx && ctx.botId) || 'bot';
  const tagOpen = !!(ctx && ctx.tagOpen);
  if (step === 'farm') {
    if (sub <= 0) return { kind: 'city', cityId: String(cityA) };
    if (sub === 1) return { kind: 'node', selector: '#cityInfoTools [data-city-view="build"]' };
    return { kind: 'node', selector: '[data-building-id="field"] [data-build-go]' };
  }
  if (step === 'recruit') {
    if (tagOpen) {
      if (sub <= 0) return { kind: 'node', selector: '#cityInfoTools [data-city-view="detail"]' };
      return { kind: 'node', selector: '#recruitModalMask [data-recruit-confirm]' };
    }
    return { kind: 'city', cityId: String(cityA) };
  }
  if (step === 'wait') return { kind: 'none' };
  if (step === 'march') {
    if (sub <= 0) return { kind: 'city', cityId: String(cityN) };
    if (sub === 1) return { kind: 'node', selector: '#cityInfoAction' };
    if (sub === 2) return { kind: 'node', selector: '#apSources [data-tutorial-troop="infantry"]' };
    if (sub === 3) return { kind: 'node', selector: '#apSources [data-tutorial-troop="infantry"] .ap-stepper' };
    return { kind: 'node', selector: '#apActionBtn' };
  }
  if (step === 'occupy') return { kind: 'free' };
  if (step === 'cabinet') {
    if (sub <= 0) return { kind: 'node', selector: '#gameOps [data-action="subordinate"]' };
    if (sub === 1) return { kind: 'node', selector: '#vassalTabDiplomacyBtn' };
    if (sub === 2) return { kind: 'node', selector: `#pmPlayerList .pm-player-info[data-id="${botId}"]` };
    return { kind: 'node', selector: '#playerActionMask [data-vassal-kind="invite"]' };
  }
  return { kind: 'none' };
}

export function nextSub(step, sub) {
  const max = { farm: 2, recruit: 1, march: 4, cabinet: 3 }[step];
  if (max == null) return sub;
  return Math.min(max, sub + 1);
}
