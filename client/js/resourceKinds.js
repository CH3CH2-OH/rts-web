/**
 * 钱、粮、兵、荣誉的统一引用。
 * 图标地址和数值颜色只在 client/css/style.css 的 :root 里改
 * （--res-money、--res-money-icon，粮、兵、荣誉同样）。
 * 画图标用 resourceIconHtml，数值加上 res-value 和资源名。
 */

export const RESOURCE_LABELS = {
  money: '钱',
  food: '粮',
  troops: '兵',
  honor: '荣誉',
};

export const RESOURCE_KINDS = Object.keys(RESOURCE_LABELS);

/** 资源图标。样式表按类名套用 :root 里的图标。 */
export function resourceIconHtml(kind) {
  const label = RESOURCE_LABELS[kind];
  if (!label) return '';
  return `<span class="res-kind-icon ${kind}" role="img" aria-label="${label}"></span>`;
}

/** 把一组资源数值画进容器。kind 为空时只写文字。相同内容不重复改 DOM。 */
export function paintResourceValues(el, parts) {
  if (!el) return;
  const list = Array.isArray(parts) ? parts : [];
  const stamp = list.map((part) => `${part && part.kind || ''}:${part && part.text != null ? part.text : ''}`).join('|');
  if (el.dataset.resStamp === stamp) return;
  el.dataset.resStamp = stamp;
  el.replaceChildren();
  for (const part of list) {
    const text = String(part && part.text != null ? part.text : '');
    const kind = part && part.kind;
    if (!RESOURCE_LABELS[kind]) {
      el.append(document.createTextNode(text));
      continue;
    }
    const bit = document.createElement('span');
    bit.className = `res-value ${kind}`;
    bit.insertAdjacentHTML('afterbegin', resourceIconHtml(kind));
    bit.append(document.createTextNode(text));
    el.append(bit);
  }
}
