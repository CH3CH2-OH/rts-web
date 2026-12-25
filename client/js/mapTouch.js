export const MAP_DRAG_HOLD_MS = 480;
export const MAP_TOUCH_SLOP = 10;

export function createMapTouchState() {
  return {
    pointers: {},
    mode: 'idle',
    startX: 0,
    startY: 0,
    startT: 0,
    lastX: 0,
    lastY: 0,
    pinchStartDist: 0,
    dragged: false,
    pinched: false,
    swiped: false,
  };
}

function cloneState(state) {
  return {
    ...state,
    pointers: { ...state.pointers },
  };
}

function pointerList(state) {
  return Object.values(state.pointers);
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function centerOf(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function mapTouchPointerDown(state, pointer) {
  const next = cloneState(state);
  next.pointers[pointer.id] = { id: pointer.id, x: pointer.x, y: pointer.y };
  const list = pointerList(next);
  if (list.length === 1) {
    next.mode = 'press';
    next.startX = pointer.x;
    next.startY = pointer.y;
    next.startT = pointer.t;
    next.lastX = pointer.x;
    next.lastY = pointer.y;
    next.dragged = false;
    next.pinched = false;
    next.swiped = false;
    next.pinchStartDist = 0;
  } else if (list.length >= 2) {
    next.mode = 'pinch';
    next.pinched = true;
    next.pinchStartDist = distance(list[0], list[1]) || 1;
  }
  return next;
}

export function mapTouchPointerMove(state, pointer) {
  const next = cloneState(state);
  if (!next.pointers[pointer.id]) {
    return { state: next, panDx: 0, panDy: 0, pinchScale: 0, pinchCenter: null };
  }
  next.pointers[pointer.id] = { id: pointer.id, x: pointer.x, y: pointer.y };
  const list = pointerList(next);
  if (list.length >= 2) {
    next.mode = 'pinch';
    next.pinched = true;
    const dist = distance(list[0], list[1]) || 1;
    if (!next.pinchStartDist) next.pinchStartDist = dist;
    return {
      state: next,
      panDx: 0,
      panDy: 0,
      pinchScale: dist / next.pinchStartDist,
      pinchCenter: centerOf(list[0], list[1]),
    };
  }
  if (next.mode === 'press') {
    const moved = Math.hypot(pointer.x - next.startX, pointer.y - next.startY);
    if (pointer.t - next.startT >= MAP_DRAG_HOLD_MS) {
      next.mode = 'ready';
    } else if (moved > MAP_TOUCH_SLOP) {
      next.mode = 'swipe';
      next.swiped = true;
    }
  }
  if (next.mode === 'ready' || next.mode === 'drag') {
    const panDx = pointer.x - next.lastX;
    const panDy = pointer.y - next.lastY;
    next.lastX = pointer.x;
    next.lastY = pointer.y;
    if (panDx || panDy) {
      next.mode = 'drag';
      next.dragged = true;
    }
    return { state: next, panDx, panDy, pinchScale: 0, pinchCenter: null };
  }
  next.lastX = pointer.x;
  next.lastY = pointer.y;
  return { state: next, panDx: 0, panDy: 0, pinchScale: 0, pinchCenter: null };
}

export function mapTouchPointerUp(state, pointer) {
  const next = cloneState(state);
  delete next.pointers[pointer.id];
  const tap = next.mode === 'press'
    && !next.dragged
    && !next.pinched
    && !next.swiped
    && pointer.t - next.startT < MAP_DRAG_HOLD_MS
    && Math.hypot(pointer.x - next.startX, pointer.y - next.startY) <= MAP_TOUCH_SLOP;
  if (!pointerList(next).length) {
    next.mode = 'idle';
    next.pinchStartDist = 0;
  } else if (pointerList(next).length === 1) {
    const remain = pointerList(next)[0];
    next.mode = next.pinched ? 'swipe' : next.mode;
    next.lastX = remain.x;
    next.lastY = remain.y;
  }
  return { state: next, tap };
}
