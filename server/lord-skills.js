/** 横征暴敛分两拍。shown：刚释放，本轮结算仍用原税率。live：下一轮已经开始，这一轮结算按技能税率征收。结算后清空。 */

export function nextExtortStage(stage) {
  if (stage === 'shown') return 'live';
  return '';
}

export function extortCollects(stage) {
  return stage === 'live';
}
