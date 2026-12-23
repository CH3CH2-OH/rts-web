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
