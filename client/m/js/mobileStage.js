export const DESIGN_WIDTH = 1920;
export const DESIGN_HEIGHT = 1080;

export function usableStageSize(box) {
  return {
    width: Math.max(0, box.width - (box.insetLeft || 0) - (box.insetRight || 0)),
    height: Math.max(0, box.height - (box.insetTop || 0) - (box.insetBottom || 0)),
  };
}

export function stageFitScale(usableWidth, usableHeight) {
  if (!usableWidth || !usableHeight) return 1;
  return Math.min(usableWidth / DESIGN_WIDTH, usableHeight / DESIGN_HEIGHT);
}

export function stageFillSize(usableWidth, usableHeight) {
  const scale = stageFitScale(usableWidth, usableHeight);
  if (!usableWidth || !usableHeight) {
    return { scale, width: DESIGN_WIDTH, height: DESIGN_HEIGHT };
  }
  return {
    scale,
    width: usableWidth / scale,
    height: usableHeight / scale,
  };
}

export function isPortrait(width, height) {
  return height > width;
}

export function layoutStageSize(doc, win) {
  const root = doc && doc.documentElement;
  const width = (root && root.clientWidth) || (win && win.innerWidth) || 0;
  const height = (root && root.clientHeight) || (win && win.innerHeight) || 0;
  return { width, height };
}

const EMPTY_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

function insetNumber(raw) {
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : 0;
}

export function readSafeAreaInsets(doc) {
  if (!doc || !doc.body || typeof doc.createElement !== 'function') return { ...EMPTY_INSETS };
  let probe = null;
  try {
    probe = doc.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
    doc.body.appendChild(probe);
    const style = doc.defaultView.getComputedStyle(probe);
    return {
      top: insetNumber(style.paddingTop),
      right: insetNumber(style.paddingRight),
      bottom: insetNumber(style.paddingBottom),
      left: insetNumber(style.paddingLeft),
    };
  } catch {
    return { ...EMPTY_INSETS };
  } finally {
    if (probe && typeof probe.remove === 'function') probe.remove();
  }
}

export function landscapeSafeInsets(insets) {
  return {
    top: (insets && insets.top) || 0,
    right: (insets && insets.right) || 0,
    bottom: 0,
    left: (insets && insets.left) || 0,
  };
}

export function safeAreaBox({ layout, insets, scale }) {
  const usable = usableStageSize({
    width: layout.width,
    height: layout.height,
    insetTop: insets.top,
    insetRight: insets.right,
    insetBottom: insets.bottom,
    insetLeft: insets.left,
  });
  const safeScale = scale || 1;
  return {
    left: (insets.left || 0) / safeScale,
    top: (insets.top || 0) / safeScale,
    width: usable.width / safeScale,
    height: usable.height / safeScale,
  };
}

/** 对局里地图左右铺满舞台。顶边仍让出安全区，操作栏再按左右安全区往里收。 */
export function inGameSafeBox({ layout, insets, scale, fillWidth, fillHeight }) {
  const box = safeAreaBox({ layout, insets, scale });
  return {
    left: 0,
    top: box.top,
    width: fillWidth || box.width,
    height: box.height || fillHeight,
  };
}

export function preventPageZoom(doc) {
  if (!doc || typeof doc.addEventListener !== 'function') return;
  const stop = (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
  };
  doc.addEventListener('gesturestart', stop);
  doc.addEventListener('gesturechange', stop);
  doc.addEventListener('gestureend', stop);
  doc.addEventListener('touchmove', (event) => {
    if (event && event.touches && event.touches.length > 1) stop(event);
  }, { passive: false });
  doc.addEventListener('contextmenu', (event) => {
    const target = event && event.target;
    if (target && typeof target.closest === 'function' && target.closest('.lobby-head-profile')) {
      stop(event);
    }
  });
}

export async function lockLandscape(win) {
  const orientation = win && win.screen && win.screen.orientation;
  if (!orientation || typeof orientation.lock !== 'function') return false;
  try {
    await orientation.lock('landscape');
    return true;
  } catch {
    return false;
  }
}

export function installMobileStage() {
  const hint = document.getElementById('rotateHint');
  const stage = document.getElementById('mobileStage');
  const safe = document.getElementById('mobileSafe');
  const lobby = document.getElementById('lobby');
  let applying = false;
  let locked = false;
  const tryLock = async () => {
    if (locked) return;
    locked = await lockLandscape(window);
  };
  const sync = () => {
    if (applying) return;
    applying = true;
    const layout = layoutStageSize(document, window);
    const portrait = isPortrait(layout.width, layout.height);
    document.body.classList.toggle('is-portrait-lock', portrait);
    if (hint) hint.hidden = !portrait;
    if (!stage || portrait) {
      applying = false;
      return;
    }
    const insets = landscapeSafeInsets(readSafeAreaInsets(document));
    const usable = usableStageSize({
      width: layout.width,
      height: layout.height,
      insetTop: insets.top,
      insetRight: insets.right,
      insetBottom: insets.bottom,
      insetLeft: insets.left,
    });
    const scale = stageFitScale(usable.width, usable.height);
    const fillWidth = layout.width / scale;
    const fillHeight = layout.height / scale;
    stage.style.width = `${fillWidth}px`;
    stage.style.height = `${fillHeight}px`;
    stage.style.left = '50%';
    stage.style.top = '50%';
    stage.style.marginLeft = `${-fillWidth / 2}px`;
    stage.style.marginTop = `${-fillHeight / 2}px`;
    stage.style.transform = `scale(${scale})`;
    if (safe) {
      const inGame = Boolean(lobby && lobby.classList.contains('hidden'));
      const box = inGame
        ? inGameSafeBox({ layout, insets, scale, fillWidth, fillHeight })
        : safeAreaBox({ layout, insets, scale });
      safe.style.left = `${box.left}px`;
      safe.style.top = `${box.top}px`;
      safe.style.width = `${box.width}px`;
      safe.style.height = `${box.height}px`;
      stage.style.setProperty('--safe-left', `${(insets.left || 0) / scale}px`);
      stage.style.setProperty('--safe-right', `${(insets.right || 0) / scale}px`);
      stage.style.setProperty('--safe-top', `${box.top}px`);
    }
    window.dispatchEvent(new Event('resize'));
    applying = false;
  };
  preventPageZoom(document);
  tryLock();
  sync();
  window.addEventListener('resize', sync);
  window.addEventListener('orientationchange', sync);
  window.visualViewport?.addEventListener('resize', sync);
  window.addEventListener('pointerdown', () => { tryLock(); }, { once: true });
  if (lobby && typeof MutationObserver === 'function') {
    new MutationObserver(sync).observe(lobby, { attributes: true, attributeFilter: ['class'] });
  }
}
