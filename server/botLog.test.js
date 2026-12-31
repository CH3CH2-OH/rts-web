import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  appendBotLogLine,
  botBrainAlreadyLogged,
  botLogFileName,
  botLogUsage,
  clearBotLogs,
  compactBotQuery,
  ensureBotMatchLog,
  pruneBotLogs,
  readBotLogLines,
  resetBotBrainLoggedCache,
  safeBotLog,
  setBotLogEnabled,
} from './botLog.js';
import { formatBotLogExport } from './botLogExport.js';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'rts-bot-log-'));
}

test('log file name keeps room, round, and start time', () => {
  const name = botLogFileName({
    roomId: 'room-2',
    round: 3,
    startedAt: Date.parse('2026-12-29T04:05:06'),
  });
  assert.equal(name, 'room-2-r3-20261229-040506.jsonl');
});

test('unsafe room id characters become underscores', () => {
  const name = botLogFileName({
    roomId: 'room:2/a',
    round: 1,
    startedAt: Date.parse('2026-12-29T04:05:06'),
  });
  assert.equal(name.startsWith('room_2_a-r1-'), true);
});

test('first write creates header then appends think rows', () => {
  const dataDir = tempDir();
  const startedAt = Date.parse('2026-12-29T04:05:06');
  const header = {
    t: 'match',
    roomId: 'room-2',
    roomName: '机器人观察',
    round: 3,
    startedAt,
    mapId: 'map-mwcx6rm411',
    mapName: '15城',
    bots: [{ uid: -2, id: 'B2', name: '机器人1', brain: 'scheme' }],
  };
  const created = ensureBotMatchLog({ dataDir, header });
  assert.equal(created.ok, true);
  const think = {
    t: 'think',
    at: startedAt + 1000,
    day: 1,
    uid: -2,
    id: 'B2',
    name: '机器人1',
    brain: 'scheme',
    issues: [],
    scheme: { id: 'default' },
  };
  const appended = appendBotLogLine({
    dataDir,
    roomId: 'room-2',
    round: 3,
    startedAt,
    row: think,
  });
  assert.equal(appended.ok, true);
  const rows = readBotLogLines(created.path);
  assert.equal(rows[0].t, 'match');
  assert.equal(rows[1].t, 'think');
  assert.equal(botBrainAlreadyLogged(created.path, -2, 'scheme'), true);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('prune deletes files older than 7 days and keeps newer files', () => {
  const dataDir = tempDir();
  const dir = path.join(dataDir, 'bot-logs');
  fs.mkdirSync(dir, { recursive: true });
  const oldFile = path.join(dir, 'old.jsonl');
  const newFile = path.join(dir, 'new.jsonl');
  fs.writeFileSync(oldFile, '{}\n');
  fs.writeFileSync(newFile, '{}\n');
  const now = Date.now();
  fs.utimesSync(oldFile, new Date(now - 8 * 24 * 60 * 60 * 1000), new Date(now - 8 * 24 * 60 * 60 * 1000));
  const result = pruneBotLogs({ dataDir, now, maxAgeMs: 7 * 24 * 60 * 60 * 1000 });
  assert.equal(result.ok, true);
  assert.equal(fs.existsSync(oldFile), false);
  assert.equal(fs.existsSync(newFile), true);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('disabled switch skips writing log lines', () => {
  setBotLogEnabled(false);
  try {
    const dataDir = tempDir();
    const created = ensureBotMatchLog({ dataDir, header: { t: 'match', roomId: 'r1', round: 1, startedAt: Date.now() } });
    assert.equal(created.path, '');
    const appended = appendBotLogLine({ dataDir, roomId: 'r1', round: 1, startedAt: Date.now(), row: { t: 'think' } });
    assert.equal(appended.path, '');
    assert.equal(fs.existsSync(created.path), false);
    fs.rmSync(dataDir, { recursive: true, force: true });
  } finally {
    setBotLogEnabled(true);
  }
});

test('botLogUsage sums current log file sizes', () => {
  const dataDir = tempDir();
  assert.deepEqual(botLogUsage(dataDir), { bytes: 0, files: 0 });
  const dir = path.join(dataDir, 'bot-logs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.jsonl'), '12345');
  fs.writeFileSync(path.join(dir, 'b.jsonl'), 'abc');
  fs.mkdirSync(path.join(dir, 'nested'));
  assert.deepEqual(botLogUsage(dataDir), { bytes: 8, files: 2 });
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('clearBotLogs removes all log files', () => {
  const dataDir = tempDir();
  const dir = path.join(dataDir, 'bot-logs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.jsonl'), '{}\n');
  fs.writeFileSync(path.join(dir, 'b.jsonl'), '{}\n');
  const result = clearBotLogs(dataDir);
  assert.equal(result.removed, 2);
  assert.equal(fs.readdirSync(dir).length, 0);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('safeBotLog swallows write errors', () => {
  const result = safeBotLog(() => {
    throw new Error('disk full');
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'disk full');
});

test('logged neighbors drop hidden troop fields', () => {
  const query = compactBotQuery({
    neighbors: [{
      id: 'c2', x: 2, y: 1, level: 1, ownerId: '', attackable: true, hops: 1, neutral: true,
      troops: 300, infantry: 300, archer: 0, cavalry: 0,
    }],
    expandTarget: { id: 'c2' },
    surviveReady: false,
  });
  assert.deepEqual(query.neighbors[0], {
    id: 'c2', x: 2, y: 1, level: 1, ownerId: '', attackable: true, hops: 1, neutral: true,
  });
  assert.equal(query.neighbors[0].troops, undefined);
});

test('export prints day, stock, branch, command, and result', () => {
  const text = formatBotLogExport([
    { t: 'match', roomId: 'room-2', round: 3, mapName: '15城' },
    {
      t: 'think',
      day: 2,
      name: '机器人1',
      money: 10,
      food: 20,
      troops: 30,
      honor: 1,
      issues: [{ branch: 'expand', command: 'attack', args: { cityId: 'c2' }, ok: true }],
    },
    {
      t: 'seize',
      day: 2,
      name: '机器人1',
      command: 'vassal-choice',
      args: { offerId: 'V-1' },
      ok: false,
    },
  ]);
  assert.equal(text.includes('第 2 天'), true);
  assert.equal(text.includes('机器人1'), true);
  assert.equal(text.includes('expand attack'), true);
  assert.equal(text.includes('成功'), true);
  assert.equal(text.includes('vassal-choice'), true);
  assert.equal(text.includes('被拒'), true);
});

test('export prints plan goal, keep, current step, and reason', () => {
  const text = formatBotLogExport([
    { t: 'match', roomId: 'room-2', round: 3, mapName: '15城' },
    {
      t: 'think',
      day: 2,
      name: '机器人1',
      money: 10,
      food: 20,
      troops: 30,
      honor: 1,
      plan: {
        goal: { win: '占领最高等级城', targetId: 'c2', gap: '每日粮不够养计划兵力' },
        keep: false,
        reason: '还没有计划',
        current: { id: 'build-field', command: 'build', args: { id: 'field' } },
        steps: [{ id: 'build-field', command: 'build' }],
      },
      issues: [{ branch: 'plan', command: 'build', args: { id: 'field' }, ok: true }],
    },
  ]);
  assert.equal(text.includes('占领最高等级城'), true);
  assert.equal(text.includes('还没有计划'), true);
  assert.equal(text.includes('build-field'), true);
});

test('export prints intent and picked stage goal', () => {
  const text = formatBotLogExport([
    { t: 'match', roomId: 'room-2', round: 3, mapName: '15城' },
    {
      t: 'think',
      day: 3,
      name: '机器人1',
      money: 10,
      food: 20,
      troops: 30,
      honor: 1,
      intent: { stance: 'expand', focusCityId: 'c2', reason: '焦点城仍可打' },
      picked: { id: 'attack', score: 88, reason: '推演能打下' },
      issues: [],
    },
  ]);
  assert.equal(text.includes('expand'), true);
  assert.equal(text.includes('c2'), true);
  assert.equal(text.includes('attack'), true);
});

test('brain lookup rereads a small log after the cache is cleared', () => {
  const dataDir = tempDir();
  const startedAt = Date.parse('2026-12-29T04:05:06');
  const created = ensureBotMatchLog({
    dataDir,
    header: { t: 'match', roomId: 'room-2', round: 1, startedAt, bots: [] },
  });
  appendBotLogLine({
    dataDir,
    roomId: 'room-2',
    round: 1,
    startedAt,
    row: { t: 'think', uid: -2, brain: 'scheme', issues: [] },
  });
  resetBotBrainLoggedCache();
  assert.equal(botBrainAlreadyLogged(created.path, -2, 'scheme'), true);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('brain lookup does not reread a log that is already too large', () => {
  const dataDir = tempDir();
  const filePath = path.join(dataDir, 'huge.jsonl');
  fs.writeFileSync(filePath, `${'x'.repeat(2 * 1024 * 1024 + 10)}\n`);
  resetBotBrainLoggedCache();
  const started = Date.now();
  assert.equal(botBrainAlreadyLogged(filePath, -2, 'scheme'), true);
  assert.equal(Date.now() - started < 200, true);
  fs.rmSync(dataDir, { recursive: true, force: true });
});
