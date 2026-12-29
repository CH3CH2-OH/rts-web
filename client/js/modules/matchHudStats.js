/**
 * 局内导航栏的延迟和帧率显示。开关记在本机，默认显示帧率、不显示延迟。
 */

const LATENCY_KEY = 'rts.showMatchLatency';
const FPS_KEY = 'rts.showMatchFps';

let frames = 0;
let fpsWindowStart = 0;
let fps = 0;

function readFlag(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    return raw === '1';
  } catch {
    return fallback;
  }
}

function writeFlag(key, on) {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* 隐私模式不记 */
  }
}

function showLatency() {
  return readFlag(LATENCY_KEY, false);
}

function showFps() {
  return readFlag(FPS_KEY, true);
}

function paintFps() {
  const el = document.getElementById('fpsText');
  if (!el) return;
  el.textContent = fps > 0 ? `${fps}fps` : '--fps';
}

function applyHudStats() {
  const latencyChip = document.getElementById('latencyChip');
  const fpsChip = document.getElementById('fpsChip');
  const latencyToggle = document.getElementById('showMatchLatencyToggle');
  const fpsToggle = document.getElementById('showMatchFpsToggle');
  const latencyOn = showLatency();
  const fpsOn = showFps();
  if (latencyChip) latencyChip.hidden = !latencyOn;
  if (fpsChip) fpsChip.hidden = !fpsOn;
  if (latencyToggle) latencyToggle.checked = latencyOn;
  if (fpsToggle) fpsToggle.checked = fpsOn;
  paintFps();
}

export function noteMatchFrame(now) {
  const at = Number(now) || performance.now();
  frames += 1;
  if (!fpsWindowStart) fpsWindowStart = at;
  const elapsed = at - fpsWindowStart;
  if (elapsed < 1000) return;
  fps = Math.max(0, Math.round((frames * 1000) / elapsed));
  frames = 0;
  fpsWindowStart = at;
  if (showFps()) paintFps();
}

export function initMatchHudStats() {
  applyHudStats();
  const latencyToggle = document.getElementById('showMatchLatencyToggle');
  const fpsToggle = document.getElementById('showMatchFpsToggle');
  if (latencyToggle) {
    latencyToggle.addEventListener('change', () => {
      writeFlag(LATENCY_KEY, latencyToggle.checked);
      applyHudStats();
    });
  }
  if (fpsToggle) {
    fpsToggle.addEventListener('change', () => {
      writeFlag(FPS_KEY, fpsToggle.checked);
      applyHudStats();
    });
  }
}
