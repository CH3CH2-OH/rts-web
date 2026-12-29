/** 房间和匹配组队共用的座位卡片。 */

import { applyAvatar, avatarOf } from './avatar.js';
import { avatarFrameCatalog, avatarFrameOpening, isAvatarFrame } from '../avatarFrames.js';

const flipped = new Map();

function bucket(scope) {
  let set = flipped.get(scope);
  if (!set) {
    set = new Set();
    flipped.set(scope, set);
  }
  return set;
}

export function forgetSeats(scope, ids) {
  const set = bucket(scope);
  for (const id of set) {
    if (!ids.has(id)) set.delete(id);
  }
}

function cssImage(url) {
  return `url("${String(url || '').replace(/["\\\n\r]/g, '')}")`;
}

function cornerNode(corner) {
  if (!corner || !corner.text) return null;
  const node = document.createElement('span');
  node.className = `seat-corner${corner.host ? ' host' : ''}`;
  node.textContent = corner.text;
  return node;
}

function labelNodes(seat) {
  const lord = document.createElement('span');
  lord.className = `p-lord${seat.lordName ? '' : ' is-empty'}`;
  lord.textContent = seat.lordName || '未选主公';
  const name = document.createElement('span');
  name.className = 'p-name';
  name.textContent = seat.name || seat.id;
  const meta = [lord, name];
  for (const tag of seat.tags || []) {
    const node = document.createElement('span');
    node.className = tag.className || 'p-tag';
    node.textContent = tag.text;
    meta.push(node);
  }
  return meta;
}

function kickNode(seat) {
  const kick = document.createElement('button');
  kick.className = 'p-kick';
  kick.type = 'button';
  kick.textContent = '踢出';
  kick.title = seat.kickTitle || `将 ${seat.name || seat.id} 移出`;
  kick.addEventListener('click', (ev) => {
    ev.stopPropagation();
    seat.onKick();
  });
  return kick;
}

function front(seat) {
  const node = document.createElement('div');
  node.className = 'seat-face seat-front';
  node.style.backgroundImage = cssImage(seat.lordPortrait);
  const foot = document.createElement('div');
  foot.className = 'seat-foot';
  foot.append(...labelNodes(seat));
  node.append(foot);
  const corner = cornerNode(seat.corner);
  if (corner) node.append(corner);
  return node;
}

function back(seat) {
  const node = document.createElement('div');
  node.className = 'seat-face seat-back';
  const avatar = document.createElement('img');
  avatar.className = 'p-avatar';
  applyAvatar(avatar, seat);
  avatar.alt = `${seat.name || seat.id} 的头像`;
  avatar.draggable = false;
  const meta = labelNodes(seat);
  meta.splice(1, 0, avatar);
  node.append(...meta);
  const corner = cornerNode(seat.corner);
  if (corner) node.append(corner);
  return node;
}

function hostMarkNode() {
  const node = document.createElement('span');
  node.className = 'p-host-mark';
  node.textContent = '房主';
  return node;
}

function roomBelow(seat) {
  return !!(seat.hostMark || seat.onKick);
}

function seatCard(scope, seat) {
  const card = document.createElement(scope === 'room' && roomBelow(seat) ? 'div' : 'li');
  const mine = seat.mine ? ' me' : '';
  if (!seat.lordPortrait) {
    card.className = `seat${mine}`;
    const avatar = document.createElement('img');
    avatar.className = 'p-avatar';
    applyAvatar(avatar, seat);
    avatar.alt = `${seat.name || seat.id} 的头像`;
    avatar.draggable = false;
    const meta = labelNodes(seat);
    meta.splice(1, 0, avatar);
    card.append(...meta);
    const corner = cornerNode(seat.corner);
    if (corner) card.append(corner);
  } else {
    const set = bucket(scope);
    const showing = set.has(seat.id);
    card.className = `seat can-flip${mine}${showing ? ' is-avatar' : ''}`;
    card.title = showing ? '点击翻回主公立绘' : '点击翻到玩家头像';
    const flip = document.createElement('div');
    flip.className = 'seat-flip';
    flip.append(front(seat), back(seat));
    card.append(flip);
    card.addEventListener('click', (ev) => {
      if (ev.target.closest('.p-kick')) return;
      const next = !set.has(seat.id);
      if (next) set.add(seat.id);
      else set.delete(seat.id);
      card.classList.toggle('is-avatar', next);
      card.title = next ? '点击翻回主公立绘' : '点击翻到玩家头像';
    });
  }
  if (seat.ready) {
    const badge = document.createElement('span');
    badge.className = `seat-ready${seat.ready.on ? ' is-ready' : ''}`;
    badge.textContent = seat.ready.text;
    card.append(badge);
  }
  return card;
}

export function createSeatCard(scope, seat) {
  const card = seatCard(scope, seat);
  if (!(scope === 'room' && roomBelow(seat))) {
    if (seat.onKick) card.append(kickNode(seat));
    return card;
  }
  const slot = document.createElement('li');
  slot.className = 'seat-slot';
  slot.append(card);
  if (seat.hostMark) slot.append(hostMarkNode());
  if (seat.onKick) slot.append(kickNode(seat));
  return slot;
}

function seatCrown(host) {
  const crown = document.createElement('span');
  crown.className = `room-seat-crown${host ? '' : ' is-off'}`;
  crown.textContent = '♛';
  if (host) crown.title = '房主';
  return crown;
}

function wrapRoomSeat(card, host) {
  const slot = document.createElement('li');
  slot.className = 'room-seat-slot';
  slot.append(seatCrown(host), card);
  return slot;
}

function roomSeatAvatar(seat, src, alt) {
  const avatar = document.createElement('img');
  avatar.className = 'room-seat-avatar';
  avatar.src = src;
  avatar.alt = alt;
  avatar.draggable = false;
  const code = String(seat.avatarFrame || '');
  const item = isAvatarFrame(code) ? avatarFrameCatalog().find((row) => row.code === code) : null;
  if (!item) return avatar;
  const opening = avatarFrameOpening(code);
  const wrap = document.createElement('span');
  wrap.className = 'room-seat-avatar-wrap has-frame';
  wrap.style.setProperty('--open-x', `${opening.x * 100}%`);
  wrap.style.setProperty('--open-y', `${opening.y * 100}%`);
  wrap.style.setProperty('--open-w', `${opening.w * 100}%`);
  wrap.style.setProperty('--open-h', `${opening.h * 100}%`);
  const frame = document.createElement('img');
  frame.className = 'room-seat-frame';
  frame.src = `/assets/frames/${item.file}?v=2`;
  frame.alt = '';
  frame.draggable = false;
  wrap.append(avatar, frame);
  return wrap;
}

export function createRoomSeatCard(seat) {
  const card = document.createElement('div');
  const picked = !!(seat.lordName);
  const showLord = picked && !!seat.lordAvatar;
  card.className = `room-seat${seat.mine ? ' me' : ''}${seat.isHost ? ' is-host' : ''}${picked ? ' has-lord' : ''}`;
  const playerName = seat.name || seat.id;
  const avatar = roomSeatAvatar(
    showLord ? { ...seat, avatarFrame: '' } : seat,
    showLord ? seat.lordAvatar : avatarOf(seat),
    showLord ? `${seat.lordName} 的头像` : `${playerName} 的头像`,
  );
  const ready = document.createElement('span');
  ready.className = `room-seat-ready${seat.ready ? ' is-on' : ''}`;
  ready.textContent = seat.ready ? '准备' : '未准备';
  const name = document.createElement('span');
  name.className = 'room-seat-name';
  name.textContent = picked ? `【${playerName}】${seat.lordName}` : playerName;
  name.title = name.textContent;
  card.append(avatar, ready, name);
  if (seat.onKick) {
    const kick = document.createElement('button');
    kick.type = 'button';
    kick.className = 'room-seat-kick';
    kick.textContent = '踢出';
    kick.addEventListener('click', (ev) => {
      ev.stopPropagation();
      seat.onKick();
    });
    card.append(kick);
  }
  return wrapRoomSeat(card, !!seat.isHost);
}

function emptySeatAvatar() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <rect width="100" height="100" fill="#132033"/>
    <circle cx="50" cy="38" r="16" fill="#2c415c"/>
    <path d="M20 90c7-20 18-30 30-30s23 10 30 30" fill="#2c415c"/>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function createRoomEmptySeat({ index, onInvite }) {
  const card = document.createElement('div');
  card.className = 'room-seat is-empty';
  card.dataset.seat = String(index);
  const avatar = document.createElement('img');
  avatar.className = 'room-seat-avatar is-empty';
  avatar.src = emptySeatAvatar();
  avatar.alt = '空座位';
  avatar.draggable = false;
  card.append(avatar);
  if (onInvite) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'room-seat-invite';
    button.textContent = '邀请好友';
    button.addEventListener('click', () => onInvite(index));
    card.append(button);
  }
  return wrapRoomSeat(card, false);
}

export function createPartySeat(seat) {
  const card = document.createElement('div');
  card.className = `room-seat party-seat${seat.mine ? ' me' : ''}${seat.isHost ? ' is-host' : ''}`;
  const avatar = document.createElement('img');
  avatar.className = 'room-seat-avatar';
  applyAvatar(avatar, seat);
  avatar.alt = `${seat.name || seat.id} 的头像`;
  avatar.draggable = false;
  const ready = document.createElement('span');
  ready.className = `room-seat-ready${seat.ready ? ' is-on' : ''}`;
  ready.textContent = seat.ready ? '准备' : '未准备';
  const name = document.createElement('span');
  name.className = 'room-seat-name';
  name.textContent = seat.name || seat.id;
  card.append(avatar, ready, name);
  if (seat.onKick) {
    const kick = document.createElement('button');
    kick.type = 'button';
    kick.className = 'room-seat-kick';
    kick.textContent = '移出';
    kick.addEventListener('click', (ev) => {
      ev.stopPropagation();
      seat.onKick();
    });
    card.append(kick);
  }
  return wrapRoomSeat(card, !!seat.isHost);
}

export function createPartyEmptySeat({ canInvite, showInvite = true, reason, onInvite }) {
  const card = document.createElement('div');
  card.className = 'room-seat party-seat is-empty';
  const avatar = document.createElement('img');
  avatar.className = 'room-seat-avatar is-empty';
  avatar.src = emptySeatAvatar();
  avatar.alt = '空座位';
  avatar.draggable = false;
  card.append(avatar);
  if (showInvite) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'party-seat-invite';
    button.textContent = '邀请好友';
    button.disabled = !canInvite;
    if (!canInvite) button.title = reason || '只有队长可以邀请';
    if (canInvite && onInvite) button.addEventListener('click', () => onInvite());
    card.append(button);
  }
  return wrapRoomSeat(card, false);
}

export function createEmptySeat({ index, label, onClick, closed }) {
  const li = document.createElement('li');
  li.className = `seat free${closed ? ' is-closed' : ''}${onClick ? ' can-toggle' : ''}`;
  const name = document.createElement('span');
  name.className = 'p-name';
  name.textContent = label || (closed ? '禁用座位' : '空位');
  li.append(name);
  if (onClick) {
    li.title = closed ? '点击恢复空位' : '点击禁用这个座位';
    li.addEventListener('click', onClick);
  }
  if (index) li.dataset.seat = String(index);
  return li;
}
