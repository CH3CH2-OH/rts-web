/** 浏览器缩放时保持游戏窗口的排版比例，再整页缩回当前视口。拖动窗口大小仍按新窗口重排。 */

const DPR_EPS = 0.01;
const PHYSICAL_SLOP = 0.03;

export function stageZoomFrame(metrics, base) {
  const physicalW = metrics.innerWidth * metrics.dpr;
  const physicalH = metrics.innerHeight * metrics.dpr;
  const nextBase = { dpr: metrics.dpr, physicalW, physicalH };
  if (!base) {
    return {
      scale: 1,
      layoutWidth: metrics.innerWidth,
      layoutHeight: metrics.innerHeight,
      base: nextBase,
    };
  }
  const dprChanged = Math.abs(metrics.dpr - base.dpr) > DPR_EPS;
  const widthClose = Math.abs(physicalW - base.physicalW) <= Math.max(24, Math.abs(base.physicalW) * PHYSICAL_SLOP);
  const heightClose = Math.abs(physicalH - base.physicalH) <= Math.max(24, Math.abs(base.physicalH) * PHYSICAL_SLOP);
  if (dprChanged && widthClose && heightClose) {
    const ratio = metrics.dpr / base.dpr;
    return {
      scale: base.dpr / metrics.dpr,
      layoutWidth: Math.round(metrics.innerWidth * ratio),
      layoutHeight: Math.round(metrics.innerHeight * ratio),
      base,
    };
  }
  return {
    scale: 1,
    layoutWidth: metrics.innerWidth,
    layoutHeight: metrics.innerHeight,
    base: nextBase,
  };
}

export function layoutOffset(viewport, origin, scale) {
  if (scale === 1) return viewport;
  return (viewport - origin) / scale;
}

export function layoutSpan(viewportSpan, scale) {
  if (scale === 1) return viewportSpan;
  return viewportSpan / scale;
}

function fittedBody() {
  const body = document.body;
  if (!body || !body.classList.contains('is-zoom-fit')) return null;
  const rect = body.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return {
    scaleX: body.offsetWidth / rect.width,
    scaleY: body.offsetHeight / rect.height,
    left: rect.left,
    top: rect.top,
  };
}

/** 视口坐标换成游戏窗口缩放前的排版坐标。未缩放时原样返回。 */
export function toLayoutX(viewportX) {
  const fit = fittedBody();
  if (!fit) return viewportX;
  return (viewportX - fit.left) * fit.scaleX;
}

export function toLayoutY(viewportY) {
  const fit = fittedBody();
  if (!fit) return viewportY;
  return (viewportY - fit.top) * fit.scaleY;
}

export function toLayoutLength(viewportSpan) {
  const fit = fittedBody();
  if (!fit) return viewportSpan;
  return viewportSpan * fit.scaleX;
}

function metricsOf() {
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    dpr: window.devicePixelRatio || 1,
  };
}

function applyFrame(frame) {
  const body = document.body;
  if (!body) return;
  const fitted = frame.scale !== 1;
  body.classList.toggle('is-zoom-fit', fitted);
  if (!fitted) {
    body.style.width = '';
    body.style.height = '';
    body.style.transform = '';
    body.style.transformOrigin = '';
    return;
  }
  body.style.width = `${frame.layoutWidth}px`;
  body.style.height = `${frame.layoutHeight}px`;
  body.style.transformOrigin = '0 0';
  body.style.transform = `scale(${frame.scale})`;
}

export function installStageZoom() {
  let base = null;
  const sync = () => {
    const frame = stageZoomFrame(metricsOf(), base);
    base = frame.base;
    applyFrame(frame);
  };
  sync();
  window.addEventListener('resize', sync);
  window.visualViewport?.addEventListener('resize', sync);
}
