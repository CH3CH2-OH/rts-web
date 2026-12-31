/** 画布后备像素按屏幕上实际看到的尺寸计算。手机舞台被 CSS 缩小后，不再按放大后的布局尺寸乘设备像素比。 */

export function canvasPaintDpr({
  devicePixelRatio = 1,
  clientWidth = 1,
  viewWidth = 1,
  maxDevicePixelRatio = 2,
} = {}) {
  const screenDpr = Math.min(
    Math.max(1, Number(maxDevicePixelRatio) || 2),
    Math.max(1, Number(devicePixelRatio) || 1),
  );
  const cssW = Math.max(1, Number(clientWidth) || 1);
  const visualW = Math.max(1, Number(viewWidth) || cssW);
  return (visualW / cssW) * screenDpr;
}

/** 手机舞台缩小前，画布的布局宽度会暂时等于屏幕宽度的放大值。这时改用屏幕宽度。 */
export function canvasViewWidth({
  clientWidth = 1,
  rectWidth = 1,
  viewportWidth = 1,
  mobileStage = false,
} = {}) {
  const client = Math.max(1, Number(clientWidth) || 1);
  const rect = Math.max(1, Number(rectWidth) || client);
  if (mobileStage && rect >= client - 1) {
    const view = Number(viewportWidth) || rect;
    if (view > 0 && view < client) return view;
  }
  return rect;
}
