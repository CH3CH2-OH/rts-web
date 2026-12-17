/**
 * 播放新手引导用的手指点击。素材是 Spine 4.2 导出的 uieffect_61
 * （json 骨骼、atlas、png）。光圈在骨骼原点，手指在右下方点一下。
 */

import { toLayoutX, toLayoutY } from '../stageScale.js';

const ASSET = '/assets/tutorial/uieffect_61';
const VIEW = 260;

let ready = null;
let canvas = null;
let gl = null;
let texture = null;
let program = null;
let buffer = null;
let playing = false;
let last = 0;
let clock = 0;

function loadText(url) {
  return fetch(url, { cache: 'no-store' }).then((res) => {
    if (!res.ok) throw new Error(url);
    return res.text();
  });
}

function parseAtlas(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line);
  const page = { width: 1, height: 1 };
  const regions = {};
  let region = null;
  let pageNamed = false;
  for (const line of lines) {
    const split = line.indexOf(':');
    if (split < 0) {
      if (!pageNamed) {
        pageNamed = true;
        continue;
      }
      region = {
        name: line,
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        offsetX: 0,
        offsetY: 0,
        originalWidth: 0,
        originalHeight: 0,
      };
      regions[line] = region;
      continue;
    }
    const key = line.slice(0, split);
    const value = line.slice(split + 1);
    if (!region && key === 'size') {
      const size = value.split(',');
      page.width = Number(size[0]) || 1;
      page.height = Number(size[1]) || 1;
      continue;
    }
    if (!region) continue;
    if (key === 'bounds') {
      const box = value.split(',');
      region.x = Number(box[0]) || 0;
      region.y = Number(box[1]) || 0;
      region.width = Number(box[2]) || 0;
      region.height = Number(box[3]) || 0;
    } else if (key === 'offsets') {
      const box = value.split(',');
      region.offsetX = Number(box[0]) || 0;
      region.offsetY = Number(box[1]) || 0;
      region.originalWidth = Number(box[2]) || 0;
      region.originalHeight = Number(box[3]) || 0;
    }
  }
  return { page, regions };
}

function keyTime(key) {
  return Number(key && key.time) || 0;
}

function sample(keys, time, fallback, read) {
  if (!Array.isArray(keys) || !keys.length) return fallback;
  if (time < keyTime(keys[0])) return fallback;
  let prev = keys[0];
  for (let i = 1; i < keys.length; i += 1) {
    const next = keys[i];
    if (time < keyTime(next)) {
      const span = keyTime(next) - keyTime(prev);
      const t = span <= 0 ? 1 : (time - keyTime(prev)) / span;
      const from = read(prev, fallback);
      const to = read(next, fallback);
      if (typeof from === 'number') return from + (to - from) * t;
      return {
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
      };
    }
    prev = next;
  }
  return read(prev, fallback);
}

function numKey(key, fallback) {
  return key && key.value != null ? Number(key.value) : fallback;
}

function vecKey(key, fallback) {
  return {
    x: key && key.x != null ? Number(key.x) : fallback.x,
    y: key && key.y != null ? Number(key.y) : fallback.y,
  };
}

function boneLocal(setup, timelines, time) {
  const rotation = sample(
    timelines && timelines.rotate,
    time,
    Number(setup.rotation) || 0,
    numKey,
  );
  const translate = sample(
    timelines && timelines.translate,
    time,
    { x: Number(setup.x) || 0, y: Number(setup.y) || 0 },
    vecKey,
  );
  const scale = sample(
    timelines && timelines.scale,
    time,
    {
      x: setup.scaleX == null ? 1 : Number(setup.scaleX),
      y: setup.scaleY == null ? 1 : Number(setup.scaleY),
    },
    vecKey,
  );
  return { x: translate.x, y: translate.y, rotation, scaleX: scale.x, scaleY: scale.y };
}

function worldOf(local, parent) {
  const rot = local.rotation * Math.PI / 180;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const a = cos * local.scaleX;
  const b = sin * local.scaleX;
  const c = -sin * local.scaleY;
  const d = cos * local.scaleY;
  if (!parent) {
    return { a, b, c, d, x: local.x, y: local.y };
  }
  return {
    a: parent.a * a + parent.c * b,
    b: parent.b * a + parent.d * b,
    c: parent.a * c + parent.c * d,
    d: parent.b * c + parent.d * d,
    x: parent.x + parent.a * local.x + parent.c * local.y,
    y: parent.y + parent.b * local.x + parent.d * local.y,
  };
}

function hexColor(text) {
  const hex = String(text || 'ffffffff');
  const value = Number.parseInt(hex, 16);
  if (!Number.isFinite(value)) return [1, 1, 1, 1];
  return [
    ((value >> 24) & 255) / 255,
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  ];
}

function sampleColor(keys, time) {
  const white = [1, 1, 1, 1];
  if (!Array.isArray(keys) || !keys.length || time < keyTime(keys[0])) return white;
  let prev = keys[0];
  for (let i = 1; i < keys.length; i += 1) {
    const next = keys[i];
    if (time < keyTime(next)) {
      const span = keyTime(next) - keyTime(prev);
      const t = span <= 0 ? 1 : (time - keyTime(prev)) / span;
      const from = hexColor(prev.color);
      const to = hexColor(next.color);
      return from.map((channel, index) => channel + (to[index] - channel) * t);
    }
    prev = next;
  }
  return hexColor(prev.color);
}

function attachmentName(keys, time, setupName) {
  if (!Array.isArray(keys) || !keys.length || time < keyTime(keys[0])) return setupName;
  let name = setupName;
  for (const key of keys) {
    if (time < keyTime(key)) break;
    name = key.name || '';
  }
  return name;
}

function durationOf(animation) {
  let end = 0.67;
  const visit = (keys) => {
    if (!Array.isArray(keys)) return;
    for (const key of keys) end = Math.max(end, keyTime(key));
  };
  const bones = animation.bones || {};
  const slots = animation.slots || {};
  for (const bone of Object.values(bones)) {
    visit(bone.rotate);
    visit(bone.translate);
    visit(bone.scale);
  }
  for (const slot of Object.values(slots)) {
    visit(slot.rgba);
    visit(slot.attachment);
  }
  return end || 0.67;
}

function regionOffset(attachment, region) {
  const width = Number(attachment.width) || region.originalWidth || region.width;
  const height = Number(attachment.height) || region.originalHeight || region.height;
  const scaleX = attachment.scaleX == null ? 1 : Number(attachment.scaleX);
  const scaleY = attachment.scaleY == null ? 1 : Number(attachment.scaleY);
  const originalW = region.originalWidth || width;
  const originalH = region.originalHeight || height;
  let localX = -width / 2 + (region.offsetX / originalW) * width;
  let localY = -height / 2 + (region.offsetY / originalH) * height;
  let localX2 = localX + (region.width / originalW) * width;
  let localY2 = localY + (region.height / originalH) * height;
  localX *= scaleX;
  localY *= scaleY;
  localX2 *= scaleX;
  localY2 *= scaleY;
  return [
    [localX, localY],
    [localX, localY2],
    [localX2, localY2],
    [localX2, localY],
  ];
}

function compile(glContext, type, source) {
  const shader = glContext.createShader(type);
  glContext.shaderSource(shader, source);
  glContext.compileShader(shader);
  return shader;
}

function bootGl(node) {
  gl = node.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: true,
  });
  if (!gl) return false;
  const vertex = compile(gl, gl.VERTEX_SHADER, `
    attribute vec2 a_pos;
    attribute vec2 a_uv;
    attribute vec4 a_color;
    varying vec2 v_uv;
    varying vec4 v_color;
    void main() {
      gl_Position = vec4(a_pos, 0.0, 1.0);
      v_uv = a_uv;
      v_color = a_color;
    }
  `);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, `
    precision mediump float;
    varying vec2 v_uv;
    varying vec4 v_color;
    uniform sampler2D u_tex;
    void main() {
      gl_FragColor = texture2D(u_tex, v_uv) * v_color;
    }
  `);
  program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  buffer = gl.createBuffer();
  gl.enable(gl.BLEND);
  return true;
}

function uploadTexture(image) {
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(url));
    image.src = url;
  });
}

function ensureClip() {
  if (ready) return ready;
  ready = Promise.all([
    loadText(`${ASSET}.json`),
    loadText(`${ASSET}.atlas`),
    loadImage(`${ASSET}.png`),
  ]).then(([jsonText, atlasText, image]) => {
    const skeleton = JSON.parse(jsonText);
    const atlas = parseAtlas(atlasText);
    const skin = (skeleton.skins || []).find((item) => item.name === 'default') || skeleton.skins[0];
    return { skeleton, atlas, image, skin };
  }).catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

function applyPoint(matrix, x, y) {
  return {
    x: matrix.x + matrix.a * x + matrix.c * y,
    y: matrix.y + matrix.b * x + matrix.d * y,
  };
}

function pushSprite(data, clip, slot, matrix, color, additive) {
  const region = clip.atlas.regions[slot.attachmentName];
  const skinSlots = clip.skin && clip.skin.attachments;
  const attachments = skinSlots && skinSlots[slot.name];
  const attachment = attachments && attachments[slot.attachmentName];
  if (!region || !attachment) return;
  const corners = regionOffset(attachment, region);
  const page = clip.atlas.page;
  const u0 = region.x / page.width;
  const u1 = (region.x + region.width) / page.width;
  const vTop = region.y / page.height;
  const vBottom = (region.y + region.height) / page.height;
  const uvs = [
    [u0, vBottom],
    [u0, vTop],
    [u1, vTop],
    [u1, vBottom],
  ];
  const pixels = corners.map((corner) => {
    const world = applyPoint(matrix, corner[0], corner[1]);
    const px = (VIEW / 2) + world.x * (VIEW / 318);
    const py = (VIEW / 2) - world.y * (VIEW / 318);
    return [
      (px / VIEW) * 2 - 1,
      1 - (py / VIEW) * 2,
    ];
  });
  const order = [0, 1, 2, 0, 2, 3];
  for (const index of order) {
    data.push(
      pixels[index][0], pixels[index][1],
      uvs[index][0], uvs[index][1],
      color[0], color[1], color[2], color[3],
      additive ? 1 : 0,
    );
  }
}

function drawFrame(clip, time) {
  const ratio = window.devicePixelRatio || 1;
  const size = Math.round(VIEW * ratio);
  if (canvas.width !== size) {
    canvas.width = size;
    canvas.height = size;
  }
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  const animation = clip.skeleton.animations.animation;
  const bones = {};
  bones.root = { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 };
  for (const setup of clip.skeleton.bones) {
    if (setup.name === 'root') continue;
    const local = boneLocal(setup, animation.bones && animation.bones[setup.name], time);
    bones[setup.name] = worldOf(local, bones[setup.parent] || bones.root);
  }
  const normal = [];
  const added = [];
  for (const slot of clip.skeleton.slots) {
    const timelines = animation.slots && animation.slots[slot.name];
    const name = attachmentName(timelines && timelines.attachment, time, slot.attachment || '');
    if (!name || slot.blend === 'additive') continue;
    const color = sampleColor(timelines && timelines.rgba, time);
    const target = slot.blend === 'additive' ? added : normal;
    pushSprite(target, clip, { ...slot, attachmentName: name }, bones[slot.bone] || bones.root, color, slot.blend === 'additive');
  }
  gl.useProgram(program);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  const stride = 9 * 4;
  const paint = (list, blend) => {
    if (!list.length) return;
    gl.blendFunc(gl.ONE, blend);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.DYNAMIC_DRAW);
    const pos = gl.getAttribLocation(program, 'a_pos');
    const uv = gl.getAttribLocation(program, 'a_uv');
    const color = gl.getAttribLocation(program, 'a_color');
    gl.enableVertexAttribArray(pos);
    gl.enableVertexAttribArray(uv);
    gl.enableVertexAttribArray(color);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, stride, 0);
    gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, stride, 8);
    gl.vertexAttribPointer(color, 4, gl.FLOAT, false, stride, 16);
    gl.drawArrays(gl.TRIANGLES, 0, list.length / 9);
  };
  paint(added, gl.ONE);
  paint(normal, gl.ONE_MINUS_SRC_ALPHA);
}

function frame(now) {
  if (!playing) return;
  if (!last) last = now;
  const delta = Math.min(0.05, (now - last) / 1000);
  last = now;
  ensureClip().then((clip) => {
    if (!playing || !gl) return;
    const length = durationOf(clip.skeleton.animations.animation);
    clock = (clock + delta) % length;
    drawFrame(clip, clock);
  }).catch(() => {
    playing = false;
  });
  window.requestAnimationFrame(frame);
}

export function showTutorialFinger(point) {
  canvas = document.getElementById('tutorialFinger');
  if (!canvas) return;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    canvas.hidden = true;
    playing = false;
    return;
  }
  canvas.hidden = false;
  canvas.style.pointerEvents = 'none';
  canvas.style.left = `${toLayoutX(point.x) - VIEW / 2}px`;
  canvas.style.top = `${toLayoutY(point.y) - VIEW / 2}px`;
  if (!gl && !bootGl(canvas)) {
    canvas.hidden = true;
    return;
  }
  if (!playing) {
    playing = true;
    last = 0;
    ensureClip().then((clip) => uploadTexture(clip.image)).catch(() => {
      playing = false;
    });
    window.requestAnimationFrame(frame);
  }
}
