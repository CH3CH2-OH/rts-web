import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

function read(rel) {
  return fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
}

test('电脑和手机设置页都有显示局内延迟和显示局内帧率开关', () => {
  for (const file of ['../hall.html', '../m/hall.html']) {
    const html = read(file);
    const settings = html.slice(html.indexOf('id="settingsPage"'), html.indexOf('id="profileLogoutBtn"'));
    assert.match(settings, /for="showMatchLatencyToggle"/);
    assert.match(settings, /显示局内延迟/);
    assert.match(settings, /id="showMatchLatencyToggle"/);
    assert.match(settings, /for="showMatchFpsToggle"/);
    assert.match(settings, /显示局内帧率/);
    assert.match(settings, /id="showMatchFpsToggle"/);
  }
});

test('电脑和手机局内导航栏把延迟标题改成帧率，延迟芯片默认隐藏', () => {
  for (const file of ['../hall.html', '../m/hall.html']) {
    const html = read(file);
    const ops = html.slice(html.indexOf('id="gameOps"'), html.indexOf('id="liveOps"'));
    assert.match(ops, /id="fpsChip"/);
    assert.match(ops, /<em>帧率<\/em>/);
    assert.match(ops, /id="fpsText"/);
    assert.match(ops, /id="latencyChip"[^>]*hidden/);
    assert.match(ops, /id="latencyText"/);
    assert.match(ops, /id="fpsChip"[\s\S]*<em>帧率<\/em>/);
  }
});

test('局内延迟和帧率开关写入本机，帧率跟画面循环刷新', () => {
  const hud = read('./modules/matchHudStats.js');
  const main = read('./main.js');
  const view = read('./modules/view.js');
  assert.match(hud, /rts\.showMatchLatency/);
  assert.match(hud, /rts\.showMatchFps/);
  assert.match(hud, /showMatchLatencyToggle/);
  assert.match(hud, /showMatchFpsToggle/);
  assert.match(hud, /fpsText/);
  assert.match(hud, /\$\{fps\}fps/);
  assert.match(hud, /export function noteMatchFrame/);
  assert.match(hud, /export function initMatchHudStats/);
  assert.match(main, /initMatchHudStats/);
  assert.match(view, /noteMatchFrame/);
});
