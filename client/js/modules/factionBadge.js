/**
 * 势力徽章解析
 * 服务端给每位开局玩家分配唯一势力颜色；客户端按颜色取固定符号。
 * 附庸沿宗主链取宗主徽章，解除关系后 relations 里没有这条关系，自然回落到自己的默认徽章。
 */
import { relations, roundRoster } from './state.js';

const BADGE_GLYPHS = ['★', '⬢', '▲', '◆', '✦', '❖', '♜', '✚', '⬟', '✹', '◈', '⬣'];
const BADGE_BY_HEX = {
  '#3fe0c8': '★',
  '#e8b45a': '⬢',
  '#e0564f': '▲',
  '#4aa3e0': '◆',
  '#9d7ce8': '✦',
  '#6fbf5f': '❖',
  '#ef8a3a': '♜',
  '#d9609f': '✚',
  '#a7b3b1': '⬟',
  '#5b7ce0': '✹',
  '#d3c04a': '◈',
  '#e8f2f0': '⬣',
};

export const DEFAULT_BADGE_TEXT = '#061312';
export const NEUTRAL_BADGE = { glyph: '◇', color: '#7f8b93', textColor: DEFAULT_BADGE_TEXT };

function normalizeHex(raw) {
  const text = String(raw || '');
  return /^#[0-9a-f]{6}$/i.test(text) ? text : '';
}

export function badgeForColor(color) {
  const hex = normalizeHex(color);
  if (!hex) return NEUTRAL_BADGE;
  const glyph = BADGE_BY_HEX[hex.toLowerCase()];
  if (glyph) return { glyph, color: hex, textColor: DEFAULT_BADGE_TEXT };
  const r = parseInt(hex.slice(1, 3), 16) || 0;
  const g = parseInt(hex.slice(3, 5), 16) || 0;
  const b = parseInt(hex.slice(5, 7), 16) || 0;
  return { glyph: BADGE_GLYPHS[(r + g + b) % BADGE_GLYPHS.length], color: hex, textColor: DEFAULT_BADGE_TEXT };
}

function ownBadge(player) {
  if (!player) return NEUTRAL_BADGE;
  if (player.badge) {
    return {
      glyph: String(player.badge),
      color: normalizeHex(player.badgeColor) || normalizeHex(player.color) || NEUTRAL_BADGE.color,
      textColor: normalizeHex(player.badgeTextColor) || DEFAULT_BADGE_TEXT,
    };
  }
  return badgeForColor(player.color);
}

function relationOf(vassalId) {
  const list = Array.isArray(relations.list) ? relations.list : [];
  return list.find((row) => row && row.vassalId === vassalId) || null;
}

export function badgeForPlayer(player) {
  if (!player) return NEUTRAL_BADGE;
  let current = player;
  const seen = new Set();
  while (current && current.id && !seen.has(current.id)) {
    seen.add(current.id);
    const relation = relationOf(current.id);
    if (!relation) break;
    if (relation.lordBadge) {
      return {
        glyph: String(relation.lordBadge),
        color: normalizeHex(relation.lordBadgeColor) || normalizeHex(current.color) || NEUTRAL_BADGE.color,
        textColor: normalizeHex(relation.lordBadgeTextColor) || DEFAULT_BADGE_TEXT,
      };
    }
    const lord = (Array.isArray(roundRoster.players) ? roundRoster.players : []).find(
      (row) => row && row.id === relation.lordId,
    );
    if (!lord) break;
    current = lord;
  }
  return current ? ownBadge(current) : ownBadge(player);
}
