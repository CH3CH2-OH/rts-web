/**
 * 商店面板
 * 覆盖位置、宽度和显示方式与「我的」一致；再次点击「商店」收回。
 * 商品（钱/粮）统一用正方形卡片展示：图标、兑换率、购买数量、购买按钮。荣誉在城池面板的计谋页购买。
 * 购买类型 / 兑换数量 / 上架 / 商店开关全部来自服务端运行时 shop 配置，后台改动即时生效。
 */

import { myPremium, myResources, refs, shop } from './state.js';
import { renderSchemePanel } from './schemePanel.js';
import { notifyPanelOpen, onPanelOpen } from './panelBus.js';
import { isSlitOpen, syncSlit } from './panelMotion.js';
import { showGameToast } from './modals.js';
import { net } from '../net.js';
import { RESOURCE_LABELS, resourceIconHtml } from '../resourceKinds.js';

const pendingPurchases = new Set();
const purchaseButtons = new Map();
const quantities = new Map();
let rechargePending = false;
let rechargeToken = 0;

function numberOrZero(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** 购买类型 → 显示名：钱 / 粮 / 兵 / 元宝 / 荣誉 */
const PAY_LABELS = { money: '钱', food: '粮', troops: '兵', premium: '元宝', honor: '荣誉' };

/** 价格：得到的资源和花费的货币。四种资源用统一图标和颜色，元宝仍用文字。 */
function paintShopPrice(el, item) {
  el.replaceChildren();
  const gainKind = RESOURCE_LABELS[item.id] ? item.id : '';
  if (gainKind) {
    const gain = document.createElement('span');
    gain.className = `res-value ${gainKind}`;
    gain.insertAdjacentHTML('beforeend', resourceIconHtml(gainKind));
    gain.append(document.createTextNode(String(amountOf(item))));
    el.append(gain);
  } else {
    el.append(document.createTextNode(`${amountOf(item)} ${item.name || item.id}`));
  }
  el.append(document.createTextNode(' / '));
  const payKind = RESOURCE_LABELS[item.payKind] ? item.payKind : '';
  if (payKind) {
    const pay = document.createElement('span');
    pay.className = `res-value ${payKind}`;
    pay.insertAdjacentHTML('beforeend', resourceIconHtml(payKind));
    pay.append(document.createTextNode(String(priceOf(item))));
    el.append(pay);
  } else {
    el.append(document.createTextNode(`${priceOf(item)} ${PAY_LABELS[item.payKind] || '元宝'}`));
  }
}

/** 玩家在某购买类型下的余额：元宝看账号余额，其余看本局资源 */
function balanceOf(payType) {
  if ((payType || 'premium') === 'premium') return numberOrZero(myPremium.value);
  return numberOrZero(myResources[payType]);
}

/** 单位价格：买一份要花多少货币 */
function priceOf(item) {
  return Math.max(1, Math.round(numberOrZero(item.price) || 1));
}

/** 单位数量：一份给多少资源 */
function amountOf(item) {
  return Math.max(1, Math.round(numberOrZero(item.amount) || 1));
}

/** 商品线性图标（内联 SVG，避免外链资源） */
function iconSvg(id) {
  if (id === 'premium') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10l4 5-9 11-9-11 4-5Z"/><path d="M3 9h18"/></svg>`;
  }
  if (id === 'money') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9 8.5h6M8.5 12h7M12 8.5v8"/></svg>`;
  }
  if (id === 'food') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V9"/><path d="M12 9c0-3 2-5 5-5 0 3-2 5-5 5Z"/><path d="M12 9c0-3-2-5-5-5 0 3 2 5 5 5Z"/><path d="M12 14c0-2 1.5-3.5 4-3.5 0 2-1.5 3.5-4 3.5Z"/><path d="M12 14c0-2-1.5-3.5-4-3.5 0 2 1.5 3.5 4 3.5Z"/></svg>`;
  }
  if (id === 'troops') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6l7-3Z"/><path d="M12 7v10M8.5 10.5h7"/></svg>`;
  }
  if (id === 'honor') {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.2 1 5.9-5.2-2.7-5.2 2.7 1-5.9L3.5 9.7l5.9-.9L12 3.5Z"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/></svg>`;
}

function applyShopPayload(payload) {
  if (!payload || typeof payload !== 'object') return;
  shop.open = !!payload.open;
  shop.auto = !!payload.auto;
  shop.openAt = numberOrZero(payload.openAt);
  shop.closeAt = numberOrZero(payload.closeAt);
  shop.products = Array.isArray(payload.products) ? payload.products : [];
}

/** 登录 / 大厅 / 后台推送都走这里；面板开着就立刻重绘（价格运行时变化） */
export function applyShopSettings(payload) {
  applyShopPayload(payload);
  renderShopPanel();
  renderSchemePanel();
}

function productCard(item) {
  const card = document.createElement('div');
  card.className = `shop-card${shop.open ? '' : ' closed'}${item.enabled === false ? ' off' : ''}`;

  const icon = document.createElement('div');
  icon.className = 'shop-card-icon';
  icon.innerHTML = RESOURCE_LABELS[item.id] ? resourceIconHtml(item.id) : iconSvg(item.id);
  card.append(icon);

  const name = document.createElement('div');
  name.className = 'shop-card-name';
  name.textContent = item.name || item.id;
  card.append(name);

  const price = document.createElement('div');
  price.className = 'shop-card-price';
  paintShopPrice(price, item);
  card.append(price);

  const qty = document.createElement('input');
  qty.className = 'shop-card-qty';
  qty.type = 'number';
  qty.min = '1';
  qty.step = '1';
  qty.dataset.productId = item.id || '';
  qty.value = quantities.get(item.id) || '1';
  qty.inputMode = 'numeric';
  qty.title = `买几份；一份 ${priceOf(item)} ${PAY_LABELS[item.payKind] || '元宝'} 换 ${amountOf(item)} ${item.name || item.id}`;
  qty.placeholder = '份数';
  qty.addEventListener('input', () => quantities.set(item.id, qty.value));
  card.append(qty);

  const btn = document.createElement('button');
  btn.className = 'shop-card-btn';
  btn.type = 'button';
  const pending = pendingPurchases.has(item.id);
  btn.textContent = pending ? '购买中…' : '购买';
  btn.disabled = !shop.open || item.enabled === false || pending;
  btn.addEventListener('click', () => buy(item, qty, btn));
  card.append(btn);
  purchaseButtons.set(item.id, { btn, item });

  return card;
}

function buy(item, qtyInput, btn) {
  if (!shop.open || pendingPurchases.has(item.id)) return;
  const count = Math.round(Number(qtyInput.value));
  if (!Number.isFinite(count) || count < 1) {
    if (refs.shopHint) refs.shopHint.textContent = '请填写有效的购买份数';
    return;
  }
  const payLabel = PAY_LABELS[item.payKind] || '元宝';
  const need = count * priceOf(item);
  const gain = count * amountOf(item);
  const balance = balanceOf(item.payKind);
  if (balance < need) {
    if (refs.shopHint) refs.shopHint.textContent = `${payLabel}不足：需要 ${need}，当前 ${balance}`;
    return;
  }
  pendingPurchases.add(item.id);
  btn.disabled = true;
  btn.textContent = '购买中…';
  if (refs.shopHint) refs.shopHint.textContent = `正在购买：花 ${need} ${payLabel} → ${gain} ${item.name || item.id}…`;
  net.send({ t: 'buy', id: item.id, qty: count });
}

/** 服务端购买结果返回后才恢复按钮；成功与失败都解锁，避免一次点击卡死 */
export function resolveShopPurchase(id, ok) {
  const key = String(id || '');
  if (!key) return;
  pendingPurchases.delete(key);
  const record = purchaseButtons.get(key);
  if (record) {
    const pending = pendingPurchases.has(key);
    record.btn.textContent = pending ? '购买中…' : '购买';
    record.btn.disabled = !shop.open || record.item.enabled === false || pending;
  }
  if (!ok && refs.shopHint) refs.shopHint.textContent = '购买未完成，可修改数量后重试';
}

/** 元宝订单已提交，恢复「购买」按钮；后续到账仍由后台审核触发 */
export function resolveRechargeOrder() {
  rechargeToken++;
  rechargePending = false;
  updateRechargeButton();
}

function updateRechargeButton() {
  const btn = refs.shopRechargeBtn;
  if (!btn) return;
  // 提交等待期间不改变按钮颜色/文案，避免快速回执造成闪烁；rechargePending 仍会阻止重复点击。
  btn.textContent = '购买';
  btn.disabled = !shop.open;
  btn.setAttribute('aria-busy', rechargePending ? 'true' : 'false');
}

/** 元宝商品：和资源商品共用同一套正方形卡片，提交后由管理员审核到账 */
function premiumCard() {
  const card = document.createElement('div');
  card.className = `shop-card${shop.open ? '' : ' closed'}`;

  const icon = document.createElement('div');
  icon.className = 'shop-card-icon';
  icon.innerHTML = iconSvg('premium');
  card.append(icon);

  const name = document.createElement('div');
  name.className = 'shop-card-name';
  name.textContent = '元宝';
  card.append(name);

  const price = document.createElement('div');
  price.className = 'shop-card-price';
  price.textContent = '审核后到账';
  card.append(price);

  const qty = document.createElement('input');
  qty.id = 'shopRechargeAmount';
  qty.className = 'shop-card-qty';
  qty.type = 'number';
  qty.min = '1';
  qty.max = '999999';
  qty.step = '1';
  qty.value = '1';
  qty.inputMode = 'numeric';
  card.append(qty);

  const btn = document.createElement('button');
  btn.id = 'shopRechargeBtn';
  btn.className = 'shop-card-btn';
  btn.type = 'button';
  btn.textContent = rechargePending ? '提交中…' : '购买';
  btn.disabled = !shop.open || rechargePending;
  btn.addEventListener('click', submitRecharge);
  card.append(btn);

  refs.shopRechargeAmount = qty;
  refs.shopRechargeBtn = btn;
  return card;
}

export function renderShopPanel() {
  if (refs.shopPremium) refs.shopPremium.textContent = String(Math.max(0, numberOrZero(myPremium.value)));
  if (refs.shopStateHint) {
    refs.shopStateHint.textContent = shop.open ? '营业中' : '已关闭';
    refs.shopStateHint.classList.toggle('open', shop.open);
  }

  if (refs.shopProducts) {
    const products = Array.isArray(shop.products) ? shop.products : [];
    // 兵在城池面板招兵，荣誉在计谋页购买，商店只显示 channel = shop 的商品
    const shopOnly = products.filter((item) => item && item.channel !== 'city' && item.channel !== 'scheme');
    const inputs = [...refs.shopProducts.querySelectorAll('.shop-card-qty')];
    const sameProducts = shopOnly.length > 0
      && inputs.length === shopOnly.length
      && inputs.every((input, index) => input.dataset.productId === (shopOnly[index].id || ''));
    if (!sameProducts) {
      refs.shopProducts.innerHTML = '';
      purchaseButtons.clear();
      if (shopOnly.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'shop-hint';
        empty.textContent = '商店暂未配置资源商品';
        refs.shopProducts.append(empty);
      } else {
        for (const item of shopOnly) refs.shopProducts.append(productCard(item));
      }
    } else {
      const cards = [...refs.shopProducts.querySelectorAll('.shop-card')];
      cards.forEach((card, index) => {
        const item = shopOnly[index];
        card.className = `shop-card${shop.open ? '' : ' closed'}${item.enabled === false ? ' off' : ''}`;
        const price = card.querySelector('.shop-card-price');
        if (price) paintShopPrice(price, item);
        const qty = card.querySelector('.shop-card-qty');
        const pending = pendingPurchases.has(item.id);
        const btn = card.querySelector('.shop-card-btn');
        if (btn) {
          btn.textContent = pending ? '购买中…' : '购买';
          btn.disabled = !shop.open || item.enabled === false || pending;
        }
        if (qty && document.activeElement !== qty && !quantities.has(item.id)) qty.value = '1';
        purchaseButtons.set(item.id, { btn, item });
      });
    }
  }

  if (refs.shopRechargeGrid) {
    const rechargeInput = refs.shopRechargeGrid.querySelector('input');
    const keepRecharge = rechargeInput && document.activeElement === rechargeInput;
    if (!keepRecharge) {
      refs.shopRechargeGrid.innerHTML = '';
      refs.shopRechargeGrid.append(premiumCard());
    } else if (refs.shopRechargeBtn) {
      refs.shopRechargeBtn.textContent = rechargePending ? '提交中…' : '购买';
      refs.shopRechargeBtn.disabled = !shop.open || rechargePending;
    }
  }

  if (refs.shopHint) {
    refs.shopHint.textContent = shop.open
      ? '每件商品按后台设置的「单位价格 + 单位数量」结算：买 n 份就扣 n×单位价格 的该货币，得到 n×单位数量 资源（例：单位价格 10 元宝、单位数量 100 钱，买 2 份就是花 20 元宝得 200 钱）。输入框里填份数，购买份数不限。「兵」不在商店出售：请到「城池」面板对本城招兵。荣誉由幕府技能「宣传」在使用时立即获得。元宝充值在下方「充值」分区单独提交。'
      : '商店当前已关闭，等待管理员开启（可按后台设定定时开启）。';
  }
}

function setPanelOpen(open) {
  if (!refs.shopPanel) return;
  if (open) notifyPanelOpen('shop');
  syncSlit(refs.shopPanel, open);
  const shopBtn = refs.gameOps && refs.gameOps.querySelector('[data-action="shop"]');
  if (shopBtn) shopBtn.classList.toggle('active', open);
  if (open) renderShopPanel();
}

/** 打开商店面板。总库存的「+」走这里，已打开时保持打开 */
export function openShopPanel() {
  if (!refs.shopPanel) return;
  if (refs.gameOps && refs.gameOps.classList.contains('hidden')) return;
  setPanelOpen(true);
}

/** 点击「商店」：打开；已打开则收回 */
export function toggleShopPanel() {
  if (!refs.shopPanel) return;
  if (refs.gameOps && refs.gameOps.classList.contains('hidden')) return;
  setPanelOpen(!isSlitOpen(refs.shopPanel));
}

/** 离开对局时强制收回 */
export function closeShopPanel() {
  setPanelOpen(false);
}

// 购买元宝：创建待审核订单；订单落库回执后恢复按钮
function submitRecharge() {
  if (!shop.open || rechargePending) return;
  const raw = refs.shopRechargeAmount ? refs.shopRechargeAmount.value : '';
  const amount = Math.round(Number(raw));
  if (!Number.isFinite(amount) || amount < 1 || amount > 999999) {
    showGameToast('请输入 1-999999 之间的整数');
    return;
  }
  rechargePending = true;
  const token = ++rechargeToken;
  updateRechargeButton();
  showGameToast(`正在提交元宝订单（${amount}）…`);
  net.send({ t: 'recharge', amount });
  // 服务端可能因限流/校验只回 toast，这里兜底恢复按钮
  setTimeout(() => {
    if (token !== rechargeToken) return;
    rechargePending = false;
    updateRechargeButton();
  }, 5000);
}

export function initShopPanel() {
  onPanelOpen((source) => {
    if (source !== 'shop') setPanelOpen(false);
  });

  const plusButtons = refs.gameOps ? [...refs.gameOps.querySelectorAll('[data-open-shop]')] : [];
  for (const plus of plusButtons) {
    if (plus.dataset.shopPanelBound === '1') continue;
    plus.dataset.shopPanelBound = '1';
    plus.addEventListener('click', openShopPanel);
  }

  const shopBtn = refs.gameOps && refs.gameOps.querySelector('[data-action="shop"]');
  if (!shopBtn || shopBtn.dataset.shopPanelBound === '1') return;
  shopBtn.dataset.shopPanelBound = '1';
  shopBtn.addEventListener('click', toggleShopPanel);
}
