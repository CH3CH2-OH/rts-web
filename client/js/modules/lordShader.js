/** 主公界面换人时的金痕转场。背景 cover，人物贴底 contain，人物越靠近画面边缘越透明。 */

const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform vec2 uView;
uniform vec2 uFromSize;
uniform vec2 uToSize;
uniform float uProgress;
uniform float uFit;
uniform float uAnchor;
uniform float uHasFrom;
uniform float uFromScreen;
uniform float uVignette;
uniform float uFadePx;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

vec2 fitUv(vec2 uv, vec2 texSize) {
  float viewAspect = uView.x / max(uView.y, 1.0);
  float texAspect = texSize.x / max(texSize.y, 1.0);
  float x = uv.x;
  float y = 1.0 - uv.y;
  if (uFit < 0.5) {
    if (texAspect < viewAspect) {
      float frac = texAspect / viewAspect;
      y = (1.0 - frac) * 0.5 + y * frac;
    } else {
      float frac = viewAspect / texAspect;
      x = (1.0 - frac) * 0.5 + x * frac;
    }
  } else if (texAspect < viewAspect) {
    float frac = texAspect / viewAspect;
    x = (x - 0.5) / frac + 0.5;
  } else {
    float frac = viewAspect / texAspect;
    float top = uAnchor > 0.5 ? (1.0 - frac) : (1.0 - frac) * 0.5;
    y = (y - top) / frac;
  }
  return vec2(x, y);
}

vec4 sampleMapped(sampler2D tex, vec2 uv, vec2 texSize, float screenSpace) {
  vec2 tuv = screenSpace > 0.5 ? uv : fitUv(uv, texSize);
  if (tuv.x < 0.0 || tuv.x > 1.0 || tuv.y < 0.0 || tuv.y > 1.0) return vec4(0.0);
  return texture2D(tex, tuv);
}

// 立绘在画面上的矩形。contain 贴底时左右或上方会留空，渐隐跟这张图的边走，不跟画布空边走。
float figureEdge(vec2 uv, vec2 texSize) {
  float viewAspect = uView.x / max(uView.y, 1.0);
  float texAspect = texSize.x / max(texSize.y, 1.0);
  float x0 = 0.0;
  float x1 = 1.0;
  float y0 = 0.0;
  float y1 = 1.0;
  if (uFit >= 0.5 && texAspect < viewAspect) {
    float frac = texAspect / viewAspect;
    x0 = 0.5 - frac * 0.5;
    x1 = 0.5 + frac * 0.5;
  } else if (uFit >= 0.5 && texAspect > viewAspect) {
    float frac = viewAspect / texAspect;
    if (uAnchor > 0.5) {
      y1 = frac;
    } else {
      y0 = 0.5 - frac * 0.5;
      y1 = 0.5 + frac * 0.5;
    }
  }
  float dx = min(uv.x - x0, x1 - uv.x) * uView.x;
  float dy = min(uv.y - y0, y1 - uv.y) * uView.y;
  float fade = max(uFadePx, 0.001);
  float ax = dx / fade;
  float ay = dy / fade;
  // 直边仍按 40px 渐隐。角上改用到内角的圆弧，避免横竖两条渐隐叠成一块直角。
  float dist = min(ax, ay);
  if (ax < 1.0 && ay < 1.0) dist = max(0.0, 1.0 - length(vec2(1.0 - ax, 1.0 - ay)));
  return smoothstep(0.0, 1.0, dist);
}

void main() {
  float sweep = vUv.x * 0.42 + (1.0 - vUv.y) * 0.58;
  float n = noise(vUv * 8.0);
  float fine = noise(vUv * 21.0 + 3.7);
  float field = sweep * 0.58 + n * 0.30 + fine * 0.12;
  float lead = uProgress * 1.32 - 0.16;
  float reveal = smoothstep(field - 0.07, field + 0.07, lead);
  float alive = smoothstep(0.0, 0.05, uProgress) * (1.0 - smoothstep(0.94, 1.0, uProgress));
  float rim = smoothstep(0.16, 0.0, abs(lead - field)) * alive;
  vec2 kick = vec2(noise(vUv * 5.0 + uProgress) - 0.5, noise(vUv * 5.0 + 9.0) - 0.5) * rim * 0.05;
  vec2 uv = vUv + kick;
  vec4 fromCol = uHasFrom > 0.5
    ? sampleMapped(uFrom, uv, uFromSize, uFromScreen)
    : vec4(0.0);
  vec2 toUv = fitUv(uv, uToSize);
  vec4 toCol = vec4(0.0);
  if (toUv.x >= 0.0 && toUv.x <= 1.0 && toUv.y >= 0.0 && toUv.y <= 1.0) {
    float shift = rim * 0.014;
    vec4 toR = texture2D(uTo, toUv + vec2(shift, 0.0));
    vec4 toB = texture2D(uTo, toUv - vec2(shift, 0.0));
    vec4 toC = texture2D(uTo, toUv);
    toCol = vec4(toR.r, toC.g, toB.b, toC.a);
  }
  if (uVignette > 0.5 && uFadePx > 0.5) {
    if (uHasFrom > 0.5) fromCol.a *= figureEdge(vUv, uFromScreen > 0.5 ? uView : uFromSize);
    toCol.a *= figureEdge(vUv, uToSize);
  }
  float m = reveal;
  vec3 rgb = mix(fromCol.rgb, toCol.rgb, m);
  float alpha = mix(fromCol.a, toCol.a, m);
  vec3 gold = vec3(1.0, 0.74, 0.32);
  rgb += gold * rim * 0.9 * max(alpha, max(fromCol.a, toCol.a));
  rgb += vec3(1.0, 0.94, 0.82) * smoothstep(0.045, 0.0, abs(lead - field)) * alive * alpha;
  gl_FragColor = vec4(rgb, alpha);
}
`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function ease(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

const decodedImages = new Map();

function createSlot(canvas, { fit, anchor, vignette }) {
  const gl = canvas.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: false,
    antialias: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) return null;
  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, 'aPos');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
    -1, -1, 1, -1, -1, 1,
    -1, 1, 1, -1, 1, 1,
  ]), gl.STATIC_DRAW);
  const uniform = {};
  for (const name of ['uFrom', 'uTo', 'uView', 'uFromSize', 'uToSize', 'uProgress', 'uFit', 'uAnchor', 'uHasFrom', 'uFromScreen', 'uVignette', 'uFadePx']) {
    uniform[name] = gl.getUniformLocation(program, name);
  }
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let fadeCss = 40;
  let token = 0;
  let raf = 0;
  let running = false;
  let fromTex = null;
  let toTex = null;
  let fromScreen = false;
  let showing = '';
  let progress = 1;
  let tweenFrom = 1;
  let tweenStart = 0;
  let tweenMs = 0;

  function makeTexture(image) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    return {
      tex,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      screen: false,
    };
  }

  function drop(entry) {
    if (entry) gl.deleteTexture(entry.tex);
  }

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (w < 2 || h < 2) return false;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    return true;
  }

  function draw(nextProgress) {
    if (!toTex || gl.isContextLost() || !resize()) return false;
    progress = nextProgress;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fromTex ? fromTex.tex : toTex.tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, toTex.tex);
    gl.uniform1i(uniform.uFrom, 0);
    gl.uniform1i(uniform.uTo, 1);
    gl.uniform2f(uniform.uView, canvas.width, canvas.height);
    gl.uniform2f(uniform.uFromSize, fromTex ? fromTex.width : 1, fromTex ? fromTex.height : 1);
    gl.uniform2f(uniform.uToSize, toTex.width, toTex.height);
    gl.uniform1f(uniform.uProgress, progress);
    gl.uniform1f(uniform.uFit, fit === 'contain' ? 1 : 0);
    gl.uniform1f(uniform.uAnchor, anchor === 'bottom' ? 1 : 0);
    gl.uniform1f(uniform.uHasFrom, fromTex ? 1 : 0);
    gl.uniform1f(uniform.uFromScreen, fromScreen ? 1 : 0);
    gl.uniform1f(uniform.uVignette, vignette ? 1 : 0);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    gl.uniform1f(uniform.uFadePx, vignette ? fadeCss * dpr : 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    return true;
  }

  function stopLoop() {
    cancelAnimationFrame(raf);
    raf = 0;
    running = false;
  }

  function finish() {
    if (fromTex && fromTex !== toTex) drop(fromTex);
    fromTex = null;
    fromScreen = false;
    running = false;
    progress = 1;
    raf = 0;
  }

  function frame(now) {
    raf = 0;
    if (!toTex) {
      running = false;
      return;
    }
    const u = tweenMs <= 0 ? 1 : Math.min(1, Math.max(0, (now - tweenStart) / tweenMs));
    const t = tweenMs <= 0 ? 1 : tweenFrom + (1 - tweenFrom) * ease(u);
    const drew = draw(t);
    if (t < 1 || !drew) {
      running = true;
      raf = requestAnimationFrame(frame);
      return;
    }
    finish();
  }

  function arm(fromProgress, ms) {
    tweenFrom = fromProgress;
    tweenStart = performance.now();
    tweenMs = ms;
    progress = fromProgress;
    stopLoop();
    if (ms <= 0) {
      draw(1);
      finish();
      return;
    }
    running = true;
    raf = requestAnimationFrame(frame);
  }

  // 连点时不把半截画面截下来重头再播，进度只往前走，并尽快收到最新一位。
  function retarget(image) {
    const next = makeTexture(image);
    if (reduce) {
      if (fromTex && fromTex !== next) drop(fromTex);
      if (toTex && toTex !== next && toTex !== fromTex) drop(toTex);
      fromTex = null;
      fromScreen = false;
      toTex = next;
      stopLoop();
      progress = 1;
      draw(1);
      return;
    }
    if (!toTex) {
      toTex = next;
      arm(0, 520);
      draw(0);
      return;
    }
    if (!running) {
      if (fromTex && fromTex !== toTex) drop(fromTex);
      fromTex = toTex;
      fromScreen = false;
      toTex = next;
      arm(0, 860);
      draw(0);
      return;
    }
    if (toTex !== fromTex) drop(toTex);
    toTex = next;
    const remain = Math.max(140, Math.round((1 - progress) * 360));
    arm(progress, remain);
    draw(progress);
  }

  function show(url) {
    if (!url) {
      hide();
      return;
    }
    if (url === showing) return;
    const mine = ++token;
    showing = url;
    const ready = decodedImages.get(url);
    if (ready) {
      retarget(ready);
      return;
    }
    const image = new Image();
    image.onload = () => {
      decodedImages.set(url, image);
      if (mine !== token) return;
      retarget(image);
    };
    image.onerror = () => {
      if (mine !== token) return;
      showing = '';
    };
    image.src = url;
  }

  function hide() {
    token += 1;
    stopLoop();
    drop(fromTex);
    drop(toTex);
    fromTex = null;
    toTex = null;
    fromScreen = false;
    showing = '';
    progress = 1;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => {
      if (toTex) draw(progress);
    });
    observer.observe(canvas);
  }
  function setFade(px) {
    const n = Math.round(Number(px));
    fadeCss = Number.isFinite(n) ? Math.min(400, Math.max(0, n)) : 40;
    if (toTex) draw(progress);
  }

  return { show, hide, setFade };
}

let sceneSlot = null;
let figureSlot = null;
let figureCanvas = null;
let shaderReady = true;

function sceneCanvas() {
  return document.getElementById('lordSceneGl');
}

function ensureScene() {
  if (!shaderReady) return null;
  if (sceneSlot) return sceneSlot;
  const canvas = sceneCanvas();
  if (!canvas) return null;
  sceneSlot = createSlot(canvas, { fit: 'cover', anchor: 'center' });
  if (!sceneSlot) shaderReady = false;
  return sceneSlot;
}

export function lordShaderEnabled() {
  ensureScene();
  return shaderReady && !!sceneSlot;
}

export function setLordSceneShader(url) {
  const canvas = sceneCanvas();
  const slot = ensureScene();
  if (!slot || !canvas) return false;
  if (!url) {
    slot.hide();
    canvas.hidden = true;
    return true;
  }
  canvas.hidden = false;
  slot.show(url);
  return true;
}

export function mountLordFigure(portrait, url, label, fadePx) {
  if (!lordShaderEnabled() || !portrait || !url) return false;
  if (!figureCanvas) {
    figureCanvas = document.createElement('canvas');
    figureCanvas.className = 'lord-sheet-figure';
    figureSlot = createSlot(figureCanvas, { fit: 'contain', anchor: 'bottom', vignette: true });
    if (!figureSlot) return false;
  }
  figureCanvas.setAttribute('aria-label', label || '主公');
  portrait.append(figureCanvas);
  figureSlot.setFade(fadePx);
  figureSlot.show(url);
  return true;
}
