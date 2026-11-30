import test from 'node:test';
import assert from 'node:assert/strict';
import { defenderBecomesVassal, offerAllowsVassal, resolveVassalCapture, secondaryCityIds } from './vassalCapture.js';

test('附庸打下对方主城时，对方成为附庸的宗主的附庸', () => {
  const plan = resolveVassalCapture({
    attackerLordUid: 'A',
    defenderUid: 'C',
    defenderLordUid: '',
    cityIsMain: true,
  });
  assert.deepEqual(plan, { action: 'vassalize', lordUid: 'A', vassalUid: 'C' });
});

test('附庸打下对方副城时，城池收归宗主，对方不附庸', () => {
  const plan = resolveVassalCapture({
    attackerLordUid: 'A',
    defenderUid: 'C',
    defenderLordUid: '',
    cityIsMain: false,
  });
  assert.deepEqual(plan, { action: 'seize', lordUid: 'A', fromUid: 'C' });
});

test('附庸打下别人的附庸的主城时，被打的附庸改投，原宗主不附庸', () => {
  const plan = resolveVassalCapture({
    attackerLordUid: 'A',
    defenderUid: 'D',
    defenderLordUid: 'C',
    cityIsMain: true,
  });
  assert.deepEqual(plan, { action: 'vassalize', lordUid: 'A', vassalUid: 'D' });
  assert.notEqual(plan.vassalUid, 'C');
});

test('主城之后的城池算副城', () => {
  assert.deepEqual(secondaryCityIds(['main', 'west', 'east']), ['west', 'east']);
  assert.deepEqual(secondaryCityIds(['main']), []);
  assert.deepEqual(secondaryCityIds([]), []);
});

test('只有攻占的城是守方主城时，守方才成为附庸', () => {
  assert.equal(defenderBecomesVassal('main', 'main'), true);
  assert.equal(defenderBecomesVassal('west', 'main'), false);
  assert.equal(defenderBecomesVassal('vassal-city', 'main'), false);
  assert.equal(defenderBecomesVassal('main', ''), false);
});

test('战后面板：主城只能附庸，副城不能附庸', () => {
  assert.equal(offerAllowsVassal({ capturedCityId: 'main', mainCityId: 'main' }), true);
  assert.equal(offerAllowsVassal({ capturedCityId: 'main', mainCityId: 'main', defenderIsVassal: true }), true);
  assert.equal(offerAllowsVassal({ capturedCityId: 'west', mainCityId: 'main' }), false);
  assert.equal(offerAllowsVassal({ capturedCityId: 'west', mainCityId: 'main', defenderIsVassal: true }), false);
});

test('攻方自己没有宗主时不走附庸占领结算', () => {
  const plan = resolveVassalCapture({
    attackerLordUid: '',
    defenderUid: 'C',
    defenderLordUid: '',
    cityIsMain: true,
  });
  assert.equal(plan, null);
});
