import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('聊天面板选中页签和发送按钮用背景图，不用青色色块', () => {
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/hall.css', import.meta.url), 'utf8');
  const tab = css.slice(css.indexOf('.chat-tab.active'), css.indexOf('.chat-tools'));
  const send = css.slice(css.indexOf('.chat-input-row button'), css.indexOf('.modal-mask.invite-front'));
  const mobileTab = mobileCss.slice(mobileCss.indexOf('.chat-tab.active'), mobileCss.indexOf('.chat-tools'));
  const mobileSend = mobileCss.slice(mobileCss.indexOf('.chat-input-row button'), mobileCss.indexOf('.modal-mask.invite-front'));
  assert.match(tab, /url\("\/assets\/ui\/hall\/chat-tab-on\.png"\)/);
  assert.match(tab, /border-image:/);
  assert.doesNotMatch(tab, /100%\s+100%/);
  assert.doesNotMatch(tab, /background:\s*var\(--accent\)/);
  assert.match(send, /url\("\/assets\/ui\/hall\/chat-send-bg\.png"\)/);
  assert.match(send, /border-image:/);
  assert.doesNotMatch(send, /100%\s+100%/);
  assert.match(mobileTab, /url\("\/m\/assets\/ui\/hall\/chat-tab-on\.png"\)/);
  assert.match(mobileTab, /border-image:/);
  assert.doesNotMatch(mobileTab, /100%\s+100%/);
  assert.doesNotMatch(mobileTab, /background:\s*var\(--accent\)/);
  assert.match(mobileSend, /url\("\/m\/assets\/ui\/hall\/chat-send-bg\.png"\)/);
  assert.match(mobileSend, /border-image:/);
  assert.doesNotMatch(mobileSend, /100%\s+100%/);
  assert.equal(fs.existsSync(new URL('../assets/ui/hall/chat-tab-on.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../assets/ui/hall/chat-send-bg.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/hall/chat-tab-on.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/hall/chat-send-bg.png', import.meta.url)), true);
});

test('聊天列表、输入框、昵称和消息不用青色', () => {
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/hall.css', import.meta.url), 'utf8');
  for (const sheet of [css, mobileCss]) {
    const log = sheet.slice(sheet.indexOf('.chat-log {'), sheet.indexOf('.chat-log li {'));
    const name = sheet.slice(sheet.indexOf('.chat-log strong {'), sheet.indexOf('.chat-log .chat-msg {'));
    const msg = sheet.slice(sheet.indexOf('.chat-log .chat-msg {'), sheet.indexOf('.chat-input-row {'));
    const input = sheet.slice(sheet.indexOf('.chat-input-row input'), sheet.indexOf('.chat-input-row button'));
    assert.match(log, /border(?:-color)?:\s*[^;]*rgba\(196,\s*160,\s*90/);
    assert.doesNotMatch(log, /border:\s*1px solid var\(--border\)/);
    assert.match(name, /color:\s*#e2c37a/);
    assert.doesNotMatch(name, /color:\s*var\(--accent\)/);
    assert.match(msg, /color:\s*#f3ead4/);
    assert.doesNotMatch(msg, /color:\s*var\(--text\)/);
    assert.match(input, /border(?:-color)?:\s*[^;]*rgba\(196,\s*160,\s*90/);
    assert.match(input, /color:\s*#f3ead4/);
  }
});
