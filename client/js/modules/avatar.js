/**
 * 玩家头像工具：
 * - 注册时上传的头像以 data URL 存在账号上；旧账号没有头像时按昵称首字生成默认头像。
 * - 大厅、聊天、城池面板和地图核心点共用同一套回退逻辑。
 */

function safeColor(color) {
  const value = String(color || '').trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(value) ? value : '#3fe0c8';
}

function initialOf(name) {
  const text = String(name || '').trim();
  if (!text) return '?';
  const first = Array.from(text)[0] || '?';
  return first.replace(/[<>&"']/g, '');
}

export function defaultAvatar(name, color) {
  const bg = safeColor(color);
  const initial = initialOf(name);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${bg}"/><stop offset="1" stop-color="#14211f"/>
    </linearGradient></defs>
    <rect width="100" height="100" fill="url(#g)"/>
    <circle cx="50" cy="42" r="22" fill="rgba(8,18,18,.55)"/>
    <path d="M18 96c4-22 17-34 32-34s28 12 32 34z" fill="rgba(8,18,18,.55)"/>
    <text x="50" y="56" text-anchor="middle" font-family="Microsoft YaHei, sans-serif"
      font-size="34" font-weight="700" fill="#eaf7f4">${initial}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** 外链头像改走本站，由服务器下载后再显示。浏览器直接请求外链会被证书拦住。 */
function mirroredAvatar(url) {
  if (!/^https?:\/\//i.test(url)) return '';
  return `/api/avatar?url=${encodeURIComponent(url)}`;
}

/** 取玩家头像 URL：优先账号上传的头像，否则生成默认头像 */
export function avatarOf(person) {
  if (!person) return defaultAvatar('?', '#3fe0c8');
  const url = String(person.avatar || '');
  if (url) return mirroredAvatar(url) || url;
  return defaultAvatar(person.name || person.id, person.badgeColor || person.color);
}

/** 把玩家头像应用到 <img>；没有头像时也能显示默认头像 */
export function applyAvatar(img, person) {
  if (!img) return;
  const src = avatarOf(person);
  const fallback = defaultAvatar(
    (person && (person.name || person.id)) || '?',
    person && (person.badgeColor || person.color),
  );
  if (img.dataset.avatarSrc !== src) {
    img.dataset.avatarSrc = src;
    img.onerror = () => {
      img.onerror = null;
      if (img.src === fallback) return;
      img.dataset.avatarSrc = fallback;
      img.src = fallback;
    };
    img.src = src;
  }
  const alt = `${(person && (person.name || person.id)) || '玩家'} 的头像`;
  if (img.alt !== alt) img.alt = alt;
}

export function avatarElement(person, className = '') {
  const img = document.createElement('img');
  img.className = className;
  img.draggable = false;
  applyAvatar(img, person);
  return img;
}
