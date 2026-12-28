import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('背包格子、介绍面板、标题和按钮不用青色', () => {
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/hall.css', import.meta.url), 'utf8');
  for (const sheet of [css, mobileCss]) {
    const board = sheet.slice(sheet.indexOf('.bag-board {'), sheet.indexOf('.bag-board.is-scroll {'));
    const slot = sheet.slice(sheet.indexOf('.bag-slot {'), sheet.indexOf('.bag-slot.is-on {'));
    const card = sheet.slice(sheet.indexOf('.bag-card {'), sheet.indexOf('.bag-card.rarity-white'));
    const detail = sheet.slice(sheet.indexOf('.bag-detail {'), sheet.indexOf('.bag-detail h3 {'));
    const title = sheet.slice(sheet.indexOf('.bag-detail h3 {'), sheet.indexOf('.bag-detail-name {'));
    const name = sheet.slice(sheet.indexOf('.bag-detail-name {'), sheet.indexOf('.bag-detail-text {'));
    const text = sheet.slice(sheet.indexOf('.bag-detail-text {'), sheet.indexOf('.bag-detail-actions {'));
    const sell = sheet.slice(sheet.indexOf('.bag-detail-actions .ghost'), sheet.indexOf('.bag-detail-actions .primary'));
    assert.match(board, /border(?:-color)?:\s*[^;]*rgba\(196,\s*160,\s*90/);
    assert.doesNotMatch(board, /rgba\(215,\s*224,\s*223/);
    assert.match(slot, /border(?:-color)?:\s*[^;]*rgba\(196,\s*160,\s*90/);
    assert.doesNotMatch(slot, /rgba\(215,\s*224,\s*223/);
    assert.match(card, /color:\s*#f3ead4/);
    assert.doesNotMatch(card, /#f4f7f6|#102022/);
    assert.match(detail, /border(?:-color)?:\s*[^;]*rgba\(196,\s*160,\s*90/);
    assert.doesNotMatch(detail, /var\(--border\)/);
    assert.match(title, /color:\s*#e2c37a/);
    assert.match(name, /color:\s*#e2c37a/);
    assert.match(text, /color:\s*#cbb892/);
    assert.doesNotMatch(text, /var\(--dim/);
    assert.match(sell, /border(?:-color)?:\s*[^;]*rgba\(196,\s*160,\s*90/);
    assert.match(sell, /color:\s*#f3ead4/);
  }
});
