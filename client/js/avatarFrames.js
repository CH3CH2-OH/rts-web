/** 商城「头像框」货品。立绘在 client/assets/frames。 */

export const AVATAR_FRAMES = Object.freeze([
  { code: 'dragon', name: '金龙', file: 'dragon.png', opening: { x: 0.121, y: 0.137, w: 0.762, h: 0.75 } },
  { code: 'jade', name: '青玉', file: 'jade.png', opening: { x: 0.164, y: 0.164, w: 0.672, h: 0.656 } },
  { code: 'flame', name: '赤焰', file: 'flame.png', opening: { x: 0.137, y: 0.176, w: 0.73, h: 0.629 } },
  { code: 'iron', name: '玄铁', file: 'iron.png', opening: { x: 0.117, y: 0.109, w: 0.77, h: 0.754 } },
  { code: 'thunder', name: '紫电', file: 'thunder.png', opening: { x: 0.137, y: 0.145, w: 0.727, h: 0.672 } },
]);

const byCode = new Map(AVATAR_FRAMES.map((item) => [item.code, item]));
const images = new Map();
let loading = null;

export function loadAvatarFrameImages() {
  if (typeof Image === 'undefined') return Promise.resolve();
  if (!loading) {
    loading = Promise.all(AVATAR_FRAMES.map((item) => new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        images.set(item.code, img);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = `/assets/frames/${item.file}?v=2`;
    })));
  }
  return loading;
}

export function avatarFrameImage(code) {
  return images.get(String(code || '')) || null;
}

export function isAvatarFrame(code) {
  return byCode.has(String(code || ''));
}

/** 头像框中间透明窗，相对整张图的位置。头像画在这扇窗里。 */
export function avatarFrameOpening(code) {
  const item = byCode.get(String(code || ''));
  return item && item.opening ? item.opening : { x: 0.14, y: 0.14, w: 0.72, h: 0.72 };
}

export function avatarFrameCatalog() {
  return AVATAR_FRAMES.map((item) => ({
    code: item.code,
    name: item.name,
    file: item.file,
  }));
}
