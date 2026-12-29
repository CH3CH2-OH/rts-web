import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('创意工坊列表、预览、导航和弹窗不用青色', () => {
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/hall.css', import.meta.url), 'utf8');
  for (const sheet of [css, mobileCss]) {
    const nav = sheet.slice(sheet.indexOf('.workshop-nav .hall-menu-btn'), sheet.indexOf('.workshop-shell {'));
    const kind = sheet.slice(sheet.indexOf('.workshop-kind-bar .hall-menu-btn {'), sheet.indexOf('.workshop-kind-bar .hall-menu-btn:hover'));
    const card = sheet.slice(sheet.indexOf('.workshop-card {'), sheet.indexOf('.workshop-card.is-map {'));
    const field = sheet.slice(sheet.indexOf('.workshop-card-field {'), sheet.indexOf('.workshop-card-field.is-wide {'));
    const key = sheet.slice(sheet.indexOf('.workshop-card-k {'), sheet.indexOf('.workshop-card-v {'));
    const value = sheet.slice(sheet.indexOf('.workshop-card-v {'), sheet.indexOf('.workshop-card-field.is-wide .workshop-card-v'));
    const desc = sheet.slice(sheet.indexOf('.workshop-card-desc {'), sheet.indexOf('.workshop-card-desc .workshop-card-v'));
    const empty = sheet.slice(sheet.indexOf('.workshop-card.is-empty {'), sheet.indexOf('.workshop-preview {'));
    const preview = sheet.slice(sheet.indexOf('.workshop-preview {'), sheet.indexOf('.workshop-preview[hidden]'));
    const page = sheet.slice(sheet.indexOf('.workshop-page-label {'), sheet.indexOf('.workshop-list > .hall-page-note'));
    const pager = sheet.slice(sheet.indexOf('.workshop-pager .hall-menu-btn'), sheet.indexOf('#workshopPage .btn'));
    const btn = sheet.slice(sheet.indexOf('#workshopPage .btn {'), sheet.indexOf('#workshopPage .btn.tiny'));
    const modal = sheet.slice(sheet.indexOf('#workshopNewModal .modal-card'), sheet.indexOf('#pwaOfflineHint'));
    assert.match(nav, /border-color:\s*#e2c37a/);
    assert.doesNotMatch(nav, /#3fe0c8/);
    assert.match(kind, /rgba\(196,\s*160,\s*90/);
    assert.doesNotMatch(kind, /126,\s*168,\s*196/);
    assert.match(card, /rgba\(196,\s*160,\s*90/);
    assert.doesNotMatch(card, /126,\s*168,\s*196/);
    assert.match(field, /rgba\(196,\s*160,\s*90/);
    assert.match(key, /color:\s*#cbb892/);
    assert.match(value, /color:\s*#f3ead4/);
    assert.match(desc, /rgba\(196,\s*160,\s*90/);
    assert.match(empty, /rgba\(196,\s*160,\s*90/);
    assert.match(preview, /rgba\(196,\s*160,\s*90/);
    assert.doesNotMatch(preview, /63,\s*224,\s*200/);
    assert.match(page, /color:\s*#f3ead4/);
    assert.match(pager, /rgba\(196,\s*160,\s*90/);
    assert.match(pager, /color:\s*#f3ead4/);
    assert.match(btn, /rgba\(196,\s*160,\s*90/);
    assert.doesNotMatch(btn, /63,\s*224,\s*200/);
    assert.match(modal, /#e2c37a/);
    assert.doesNotMatch(modal, /#3fe0c8|var\(--accent\)/);
  }
  const publish = css.slice(css.indexOf('.workshop-publish-field label'), css.indexOf('.workshop-card-fav {'));
  assert.match(publish, /color:\s*#cbb892/);
  assert.match(publish, /rgba\(196,\s*160,\s*90/);
  assert.match(publish, /color:\s*#f3ead4/);
  assert.doesNotMatch(publish, /63,\s*224,\s*200|#8fb0ad|#d7ece8/);
  const pageVars = css.slice(css.indexOf('#workshopPage {'), css.indexOf('#workshopPage {') + 180);
  assert.match(pageVars, /--accent:\s*#e2c37a/);
  assert.match(pageVars, /--text:\s*#f3ead4/);
  const ruleEditor = fs.readFileSync(new URL('../css/rule-editor.css', import.meta.url), 'utf8');
  const mobileRuleEditor = fs.readFileSync(new URL('../m/css/rule-editor.css', import.meta.url), 'utf8');
  for (const sheet of [ruleEditor, mobileRuleEditor]) {
    const workshopRule = sheet.slice(sheet.indexOf('#workshopPage .rule-entry-cat.is-active'));
    assert.match(sheet, /\.workshop-rule-editor \{ --border-dim:\s*rgba\(196,\s*160,\s*90/);
    assert.match(workshopRule, /#e2c37a|#f0d48a/);
    assert.doesNotMatch(workshopRule, /#3fe0c8|63,\s*224,\s*200/);
  }
  for (const file of ['../css/workshop-map.css', '../m/css/workshop-map.css']) {
    const mapCss = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(mapCss, /#3fe0c8|63,\s*224,\s*200/);
    assert.match(mapCss, /#e2c37a|196,\s*160,\s*90/);
  }
});
