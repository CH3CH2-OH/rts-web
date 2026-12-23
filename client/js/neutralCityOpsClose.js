/** 点中立城时，已打开的城池操作面板应收起。地图选点操作进行中则留下。 */
export function neutralCityClickClosesCityOps(flags) {
  if (!flags || typeof flags !== 'object') return false;
  return flags.cityOpsOpen === true && flags.neutral === true && flags.mapHold !== true;
}
