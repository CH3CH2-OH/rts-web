/** 玩家昵称：2–6 个字符，只允许中文、英文、数字和下划线。 */
export const NICKNAME_HINT = '昵称需要 2–6 个字符，只能使用中文、英文、数字和下划线';
const NICKNAME_PATTERN = /^[\u4e00-\u9fa5A-Za-z0-9_]{2,6}$/;

export function nicknameError(raw) {
  const name = String(raw ?? '').trim();
  return NICKNAME_PATTERN.test(name) ? '' : NICKNAME_HINT;
}
