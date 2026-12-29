/** 指引黄字解释贴在对应词条旁边，并按屏幕边缘收进可视范围。 */

const MARGIN = 8;
const GAP = 8;

function scaleOf(host, hostLayout) {
  const scaleX = hostLayout.width > 0 ? host.width / hostLayout.width : 1;
  const scaleY = hostLayout.height > 0 ? host.height / hostLayout.height : 1;
  return {
    x: scaleX > 0 ? scaleX : 1,
    y: scaleY > 0 ? scaleY : 1,
  };
}

function clamp(value, min, max) {
  if (max < min) return min;
  return Math.max(min, Math.min(value, max));
}

export function placeGuideTermTip({ anchor, tip, host, hostLayout, view }) {
  const layout = hostLayout || { width: host.width, height: host.height };
  const scale = scaleOf(host, layout);
  const tipViewW = tip.width * scale.x;
  const tipViewH = tip.height * scale.y;
  const viewWidth = view && view.width ? view.width : host.left + host.width;
  const viewHeight = view && view.height ? view.height : host.top + host.height;

  let left = anchor.left;
  let top = anchor.bottom + GAP;
  if (top + tipViewH > viewHeight - MARGIN) {
    const above = anchor.top - GAP - tipViewH;
    top = above >= MARGIN ? above : clamp(viewHeight - MARGIN - tipViewH, MARGIN, viewHeight - MARGIN);
  }
  left = clamp(left, MARGIN, viewWidth - MARGIN - tipViewW);
  top = clamp(top, MARGIN, viewHeight - MARGIN - tipViewH);

  return {
    left: (left - host.left) / scale.x,
    top: (top - host.top) / scale.y,
  };
}
