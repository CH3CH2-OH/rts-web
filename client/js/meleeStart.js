/**
 * 胜利倒计时配置了定时关闭时，距鏖战开始还剩几分钟。
 * 未配置、没有开局时间、或已经到点时返回 null。不足一分钟仍显示 1。
 */
export function meleeStartRemainMinutes(cutoffMs, roundStartedAt, now) {
  const limit = Math.round(Number(cutoffMs));
  if (!Number.isFinite(limit) || limit <= 0) return null;
  const started = Number(roundStartedAt) || 0;
  if (!started) return null;
  const at = Number(now);
  if (!Number.isFinite(at)) return null;
  const remain = started + limit - at;
  if (remain <= 0) return null;
  return Math.ceil(remain / 60000);
}
