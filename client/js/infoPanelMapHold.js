/** 点地图时，这些状态还要靠地图完成操作，势力 / 进程 / 通知先留着。 */
export function mapClickHoldsInfoPanels(flags) {
  if (!flags || typeof flags !== 'object') return false;
  return !!(
    flags.attackTargetPicking
    || flags.schemeCityPick
    || flags.daggerCityPick
    || flags.fortressPick
    || flags.reinforcePick
    || flags.retargetPick
    || flags.lordHexPick
    || flags.transportPick
    || flags.giftPick
  );
}

/** 手机点地图收起军事面板；电脑点地图仍用来选攻打目标。 */
export function mapClickClosesAttackPanel(mobile) {
  return mobile === true;
}
