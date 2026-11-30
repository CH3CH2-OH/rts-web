/**
 * 玩家间交易：
 * - 从聊天「房间」玩家列表的个人操作面板发起
 * - 发起方选择「我提供」与「我希望获得」的资源与数量
 * - 接收方弹出交易信息 + 忽略 / 拒绝 / 同意 / 砍价
 * - 砍价会改单回发给对方，双方看到的是同一套交易面板
 */

import { net } from '../net.js';
import { showNotice } from './march.js';
import { me, myPremium, myResources, tradeKinds } from './state.js';
import { heldCaptives } from './minePanel.js';

const TRADE_META = [
  { key: 'money', name: '钱', short: '钱' },
  { key: 'food', name: '粮', short: '粮' },
  { key: 'troops', name: '兵', short: '兵' },
  { key: 'honor', name: '荣誉', short: '荣誉' },
  { key: 'premium', name: '氪金', short: '氪金' },
  { key: 'captive', name: '俘虏', short: '俘虏' },
];

let mask = null;
let active = null; // { kind:'incoming'|'compose', tradeId?, trade?, expiryTimer? }
let queue = []; // 等待展示的 trade-offer
let rosterWait = null;

function allowedKinds() {
  return TRADE_META.filter((k) => tradeKinds[k.key] !== false);
}

function kindMeta(key) {
  return TRADE_META.find((k) => k.key === key) || { key, name: key, short: key };
}

function balanceOf(key) {
  if (key === 'premium') return Math.max(0, Number(myPremium.value) || 0);
  return Math.max(0, Number(myResources[key]) || 0);
}

function textOf(part) {
  if (part && part.key === 'captive') return `俘虏 ${part.captiveName || '俘虏'}`;
  return `${kindMeta(part && part.key).name} ${Number(part && part.qty) || 0}`;
}

function captiveOptionLabel(row) {
  return [row && (row.name || '俘虏'), row && row.ownerName ? `家族 ${row.ownerName}` : ''].filter(Boolean).join(' · ');
}

function canPay(part) {
  if (!part) return false;
  if (part.key === 'captive') return heldCaptives().some((row) => row.id === part.captiveId);
  return balanceOf(part.key) >= Number(part.qty);
}

function askCaptives(targetId, done) {
  rosterWait = done;
  net.send({ t: 'trade-captives', toId: targetId });
  setTimeout(() => {
    if (rosterWait !== done) return;
    rosterWait = null;
    done([]);
  }, 4000);
}

function closeTradeModal({ advance = true } = {}) {
  if (active && active.expiryTimer) clearTimeout(active.expiryTimer);
  if (mask) mask.remove();
  mask = null;
  active = null;
  if (advance && queue.length) setTimeout(() => openIncoming(queue.shift()), 0);
}

function makeMask() {
  const el = document.createElement('div');
  el.className = 'modal-mask';
  el.id = 'tradeMask';
  return el;
}

function makeCard() {
  const card = document.createElement('div');
  card.className = 'modal-card attack-card trade-card';
  return card;
}

function makeSelect(id, selectedKey) {
  const select = document.createElement('select');
  select.id = id;
  for (const kind of allowedKinds()) {
    const option = document.createElement('option');
    option.value = kind.key;
    option.textContent = kind.name;
    if (kind.key === selectedKey) option.selected = true;
    select.append(option);
  }
  return select;
}

function makeComposeField(labelText, selectId, inputId, selectedKey, qty) {
  const field = document.createElement('div');
  field.className = 'trade-field';
  const label = document.createElement('label');
  label.textContent = labelText;
  const row = document.createElement('div');
  row.className = 'trade-field-row';
  const select = makeSelect(selectId, selectedKey);
  const input = document.createElement('input');
  input.id = inputId;
  input.type = 'number';
  input.min = '1';
  input.max = '9999';
  input.step = '1';
  input.value = String(qty || 1);
  const captiveSelect = document.createElement('select');
  captiveSelect.classList.add('hidden');
  row.append(select, input, captiveSelect);
  field.append(label, row);
  return { field, select, input, captiveSelect };
}

function fillCaptiveSelect(select, list, selectedId) {
  const rows = Array.isArray(list) ? list : [];
  select.replaceChildren();
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = rows.length ? '请选择俘虏' : '没有可交易的俘虏';
  select.append(placeholder);
  for (const row of rows) {
    if (!row || !row.id) continue;
    const option = document.createElement('option');
    option.value = row.id;
    option.textContent = captiveOptionLabel(row);
    if (row.id === selectedId) option.selected = true;
    select.append(option);
  }
}

function bindCaptiveField(block, list, selectedId) {
  const sync = () => {
    const captive = block.select.value === 'captive';
    block.input.classList.toggle('hidden', captive);
    block.captiveSelect.classList.toggle('hidden', !captive);
    if (captive) fillCaptiveSelect(block.captiveSelect, list, block.captiveSelect.value || selectedId);
  };
  block.select.addEventListener('change', sync);
  sync();
}

function openComposer({ target, title, intro, tradeId, initialGive, initialWant, theirCaptives }) {
  if (me.deprived) {
    showNotice('你已被剥夺附庸身份，本局无法进行交易');
    return;
  }
  const kinds = allowedKinds();
  if (!kinds.length) {
    showNotice('管理后台已关闭全部交易类型');
    return;
  }
  const currentTarget = target;
  closeTradeModal({ advance: false });
  const el = makeMask();
  const card = makeCard();

  const h = document.createElement('h2');
  h.textContent = title || '发起交易';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent = intro || `与 ${currentTarget.name} 交易：选择你给出的资源或俘虏，以及希望对方回给你的资源或俘虏。`;

  const giveKey = initialGive && initialGive.key || kinds[0].key;
  const wantKey = initialWant && initialWant.key || kinds[0].key;
  const giveQty = initialGive && initialGive.qty || 1;
  const wantQty = initialWant && initialWant.qty || 1;

  const giveBlock = makeComposeField('我提供', 'tradeGiveKind', 'tradeGiveQty', giveKey, giveQty);
  const wantBlock = makeComposeField('我希望获得', 'tradeWantKind', 'tradeWantQty', wantKey, wantQty);
  bindCaptiveField(giveBlock, heldCaptives(), initialGive && initialGive.captiveId);
  bindCaptiveField(wantBlock, theirCaptives, initialWant && initialWant.captiveId);

  const balance = document.createElement('p');
  balance.className = 'trade-balance';
  const updateBalance = () => {
    if (giveBlock.select.value === 'captive') {
      const row = heldCaptives().find((item) => item.id === giveBlock.captiveSelect.value);
      balance.textContent = row ? `你给出俘虏 ${captiveOptionLabel(row)}` : '请选择你要给出的俘虏';
      return;
    }
    balance.textContent = `你当前持有：${kindMeta(giveBlock.select.value).name} ${balanceOf(giveBlock.select.value)}`;
  };
  giveBlock.select.addEventListener('change', updateBalance);
  giveBlock.captiveSelect.addEventListener('change', updateBalance);
  updateBalance();

  const hint = document.createElement('p');
  hint.className = 'attack-hint';
  hint.textContent = '资源数量需为 1–9999 的整数。俘虏按人交易，成交后改由对方持有，并派到对方主城。';
  const error = document.createElement('p');
  error.className = 'attack-error hidden';

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost';
  cancel.textContent = '取消';
  cancel.addEventListener('click', () => closeTradeModal());
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'primary';
  confirm.textContent = tradeId ? '发送还价' : '发送交易';

  function readPart(block) {
    if (block.select.value === 'captive') {
      return { key: 'captive', captiveId: block.captiveSelect.value, qty: 1 };
    }
    return { key: block.select.value, qty: Math.round(Number(block.input.value)) };
  }

  function submit() {
    const give = readPart(giveBlock);
    const want = readPart(wantBlock);
    if (give.key === 'captive' && !give.captiveId) {
      error.textContent = '请选择你要给出的俘虏。';
      error.classList.remove('hidden');
      return;
    }
    if (want.key === 'captive' && !want.captiveId) {
      error.textContent = '请选择你希望获得的俘虏。';
      error.classList.remove('hidden');
      return;
    }
    if (give.key !== 'captive' && (!Number.isFinite(give.qty) || give.qty < 1 || give.qty > 9999)
      || want.key !== 'captive' && (!Number.isFinite(want.qty) || want.qty < 1 || want.qty > 9999)) {
      error.textContent = '交易数量需为 1–9999 的整数。';
      error.classList.remove('hidden');
      return;
    }
    if (tradeId) {
      net.send({ t: 'trade-counter', tradeId, toId: currentTarget.id, give, want });
    } else {
      net.send({ t: 'trade-create', toId: currentTarget.id, give, want });
    }
    closeTradeModal();
  }

  confirm.addEventListener('click', submit);
  actions.append(cancel, confirm);
  card.append(h, desc, giveBlock.field, wantBlock.field, balance, hint, error, actions);
  el.append(card);
  document.body.append(el);
  mask = el;
  active = { kind: 'compose', target: currentTarget };
  setTimeout(() => giveBlock.input.focus(), 0);
}

/** 从聊天玩家操作面板发起交易 */
export function openTradePanel(player) {
  if (!player || !player.id) return;
  const target = { id: player.id, name: player.name || player.id };
  askCaptives(target.id, (captives) => {
    openComposer({ target, title: '发起交易', theirCaptives: captives });
  });
}

function setIncomingButtonsDisabled(disabled) {
  if (!active || active.kind !== 'incoming' || !active.buttons) return;
  for (const btn of active.buttons) btn.disabled = disabled;
}

function openIncoming(trade) {
  if (!trade || !trade.tradeId) return;
  if (me.deprived) {
    showNotice('你已被剥夺附庸身份，本局无法进行交易');
    net.send({ t: 'trade-ignore', tradeId: trade.tradeId });
    return;
  }
  closeTradeModal({ advance: false });
  const el = makeMask();
  const card = makeCard();

  const title = document.createElement('h2');
  title.textContent = '交易请求';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent = `${trade.fromName || '对方'} 想和你交易：`;

  const summary = document.createElement('div');
  summary.className = 'trade-summary';
  const giveLine = document.createElement('div');
  giveLine.className = 'trade-summary-row';
  giveLine.innerHTML = `<span>对方提供</span><strong>${textOf(trade.give)}</strong>`;
  const wantLine = document.createElement('div');
  wantLine.className = 'trade-summary-row';
  wantLine.innerHTML = `<span>对方希望获得</span><strong>${textOf(trade.want)}</strong>`;
  summary.append(giveLine, wantLine);

  const enough = canPay(trade.want);
  const haveText = trade.want && trade.want.key === 'captive'
    ? (enough ? `你持有俘虏 ${trade.want.captiveName || '俘虏'}，同意后交给对方` : '你没有这名俘虏，无法同意')
    : `你当前持有 ${kindMeta(trade.want.key).name} ${balanceOf(trade.want.key)}，本次需要给出 ${Number(trade.want.qty) || 0}${enough ? '' : '（不足，无法同意）'}`;
  const balance = document.createElement('p');
  balance.className = 'trade-balance';
  balance.textContent = haveText;

  const hint = document.createElement('p');
  hint.className = 'attack-hint';
  hint.textContent = '同意会立刻互换资源；砍价会把修改后的条件重新发给对方；忽略不会通知发起方。';
  const error = document.createElement('p');
  error.className = 'attack-error hidden';

  const actions = document.createElement('div');
  actions.className = 'modal-actions trade-actions';
  const ignore = document.createElement('button');
  ignore.type = 'button';
  ignore.className = 'ghost';
  ignore.textContent = '忽略';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.className = 'ghost';
  reject.textContent = '拒绝';
  const counter = document.createElement('button');
  counter.type = 'button';
  counter.className = 'ghost';
  counter.textContent = '砍价';
  const accept = document.createElement('button');
  accept.type = 'button';
  accept.className = 'primary';
  accept.textContent = '同意';
  accept.disabled = !enough || me.deprived;
  if (!enough) {
    accept.title = trade.want && trade.want.key === 'captive'
      ? '你没有这名俘虏'
      : `你的${kindMeta(trade.want.key).name}不足 ${Number(trade.want.qty) || 0}`;
  }
  const buttons = [ignore, reject, counter, accept];

  ignore.addEventListener('click', () => {
    net.send({ t: 'trade-ignore', tradeId: trade.tradeId });
    closeTradeModal();
  });
  reject.addEventListener('click', () => {
    net.send({ t: 'trade-reject', tradeId: trade.tradeId });
    closeTradeModal();
  });
  accept.addEventListener('click', () => {
    setIncomingButtonsDisabled(true);
    net.send({ t: 'trade-accept', tradeId: trade.tradeId });
  });
  counter.addEventListener('click', () => {
    closeTradeModal({ advance: false });
    askCaptives(trade.fromId, (captives) => {
      openComposer({
        target: { id: trade.fromId, name: trade.fromName || trade.fromId },
        title: '砍价 / 还价',
        intro: `修改条件后重新发给 ${trade.fromName || '对方'}。`,
        tradeId: trade.tradeId,
        initialGive: trade.want,
        initialWant: trade.give,
        theirCaptives: captives,
      });
    });
  });

  actions.append(ignore, reject, counter, accept);
  card.append(title, desc, summary, balance, hint, error, actions);
  el.append(card);
  document.body.append(el);

  const expiryTimer = Number(trade.expiresAt) > Date.now()
    ? setTimeout(() => {
        if (active && active.kind === 'incoming' && active.trade && active.trade.tradeId === trade.tradeId) {
          showNotice('这笔交易请求已过期');
          closeTradeModal();
        }
      }, Number(trade.expiresAt) - Date.now())
    : null;

  mask = el;
  active = { kind: 'incoming', trade, buttons, error, expiryTimer };
}

export function initTrade() {
  net.on('trade-captives', (msg) => {
    if (!rosterWait) return;
    const done = rosterWait;
    rosterWait = null;
    done(Array.isArray(msg && msg.captives) ? msg.captives : []);
  });

  net.on('trade-offer', (trade) => {
    if (!trade || !trade.tradeId) return;
    // 已经在处理同一笔交易（例如连续收到重复推送）时不重复弹窗
    if (active && active.kind === 'incoming' && active.trade && active.trade.tradeId === trade.tradeId) return;
    if (queue.some((item) => item.tradeId === trade.tradeId)) return;
    if (active) {
      queue.push(trade);
      return;
    }
    openIncoming(trade);
  });

  net.on('trade-created', (msg) => {
    if (msg && msg.text) showNotice(msg.text);
  });

  net.on('trade-result', (msg) => {
    if (!msg) return;
    if (active && active.kind === 'incoming') {
      if (!msg.ok) {
        if (active.error) {
          active.error.textContent = msg.text || '交易失败';
          active.error.classList.remove('hidden');
        }
        setIncomingButtonsDisabled(false);
        if (msg.text) showNotice(msg.text);
        return;
      }
      if (msg.text) showNotice(msg.text);
      closeTradeModal();
      return;
    }
    if (msg.text) showNotice(msg.text);
  });
}
