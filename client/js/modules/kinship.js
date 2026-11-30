/**
 * 房间频道的联姻：发起方选定自己的家族 NPC，对方同意后再选自己的 NPC 或玩家本人。
 * NPC 卡仍由原来的家族持有。
 */

import { net } from '../net.js';
import { familyAllianceChoices, myGender } from './minePanel.js';

let mask = null;
let openOfferId = '';

function genderText(gender) {
  if (gender === 'male') return '男';
  if (gender === 'female') return '女';
  return '未知';
}

function statText(row) {
  return `政 ${Number(row.politics) || 0} · 商 ${Number(row.commerce) || 0} · 军 ${Number(row.military) || 0}`;
}

function closeMask() {
  if (mask) mask.remove();
  mask = null;
  openOfferId = '';
}

function choiceButton(label, detail, onPick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ghost kinship-choice';
  const name = document.createElement('strong');
  name.textContent = label;
  const sub = document.createElement('span');
  sub.textContent = detail;
  btn.append(name, sub);
  btn.addEventListener('click', () => {
    for (const item of btn.parentElement.querySelectorAll('.kinship-choice')) item.classList.remove('is-selected');
    btn.classList.add('is-selected');
    onPick();
  });
  return btn;
}

export function openKinshipPropose(player) {
  if (!player || !player.id) return;
  closeMask();
  const el = document.createElement('div');
  el.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const title = document.createElement('h2');
  title.textContent = '发起联姻';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent = `向 ${player.name || player.id} 提出联姻。选择一名自己的家族成员，对方同意后再选自己的成员或玩家本人。`;
  const list = document.createElement('div');
  list.className = 'kinship-choices';
  let selected = '';
  const choices = familyAllianceChoices();
  if (!choices.length) {
    const empty = document.createElement('p');
    empty.className = 'attack-hint';
    empty.textContent = '没有可联姻的家族成员。成长中、已结婚或正在联姻的不能选。';
    list.append(empty);
  }
  for (const entry of choices) {
    list.append(choiceButton(
      `${entry.name || 'NPC'} · ${genderText(entry.gender)}`,
      statText(entry),
      () => { selected = entry.id; },
    ));
  }
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost';
  cancel.textContent = '取消';
  cancel.addEventListener('click', closeMask);
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'primary';
  confirm.textContent = '确定';
  confirm.disabled = !choices.length;
  confirm.addEventListener('click', () => {
    if (!selected) return;
    net.send({ t: 'kinship-propose', to: player.id, npcId: selected });
    closeMask();
  });
  actions.append(cancel, confirm);
  card.append(title, desc, list, actions);
  el.append(card);
  el.addEventListener('click', (event) => {
    if (event.target === el) closeMask();
  });
  document.body.append(el);
  mask = el;
}

function openIncoming(offer) {
  if (!offer || !offer.offerId || !offer.npc) return;
  if (openOfferId === offer.offerId && mask) return;
  closeMask();
  openOfferId = offer.offerId;
  const el = document.createElement('div');
  el.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const title = document.createElement('h2');
  title.textContent = '联姻通知';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  const npc = offer.npc;
  desc.textContent = `${offer.fromName || '对方'} 想与你联姻，对象是 ${npc.name || 'NPC'}（${genderText(npc.gender)}，${statText(npc)}）。`;
  const list = document.createElement('div');
  list.className = 'kinship-choices';
  list.hidden = true;
  let picked = null;
  const gender = myGender();
  const choices = familyAllianceChoices().filter((entry) => entry.gender && entry.gender !== npc.gender);
  if (gender && gender !== npc.gender) {
    list.append(choiceButton('玩家本人', `你的性别 ${genderText(gender)}`, () => {
      picked = { kind: 'player' };
    }));
  }
  for (const entry of choices) {
    list.append(choiceButton(
      `${entry.name || 'NPC'} · ${genderText(entry.gender)}`,
      statText(entry),
      () => { picked = { kind: 'npc', id: entry.id }; },
    ));
  }
  if (!list.children.length) {
    const empty = document.createElement('p');
    empty.className = 'attack-hint';
    empty.textContent = '没有性别合适的家族成员。';
    list.append(empty);
  }
  const hint = document.createElement('p');
  hint.className = 'attack-hint';
  hint.hidden = true;
  hint.textContent = '同意后选择你的一名家族成员，或选择玩家本人，再点确定。';
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.className = 'ghost';
  reject.textContent = '拒绝';
  reject.addEventListener('click', () => {
    net.send({ t: 'kinship-reject', offerId: offer.offerId });
    closeMask();
  });
  const agree = document.createElement('button');
  agree.type = 'button';
  agree.className = 'primary';
  agree.textContent = '同意';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'primary';
  confirm.textContent = '确定';
  confirm.hidden = true;
  agree.addEventListener('click', () => {
    list.hidden = false;
    hint.hidden = false;
    agree.hidden = true;
    confirm.hidden = false;
  });
  confirm.addEventListener('click', () => {
    if (!picked) return;
    net.send({ t: 'kinship-accept', offerId: offer.offerId, kind: picked.kind, id: picked.id || '' });
    closeMask();
  });
  actions.append(reject, agree, confirm);
  card.append(title, desc, hint, list, actions);
  el.append(card);
  document.body.append(el);
  mask = el;
}

export function initKinship() {
  net.on('kinship-offer', openIncoming);
  net.on('npc-state', (msg) => {
    if (msg && msg.incomingKinship) openIncoming(msg.incomingKinship);
  });
}
