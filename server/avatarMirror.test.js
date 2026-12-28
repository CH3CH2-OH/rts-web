import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { acceptedAvatarUrl, loadMirroredAvatar, sniffImage } from './avatarMirror.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('只接受 Funloom 头像地址', () => {
  const ok = 'https://neo.kurangames.cn/interactive-fiction-game-avatar/abc/face.png';
  assert.equal(acceptedAvatarUrl(ok), ok);
  assert.equal(acceptedAvatarUrl('https://evil.example/interactive-fiction-game-avatar/a.png'), '');
  assert.equal(acceptedAvatarUrl('https://neo.kurangames.cn/admin'), '');
  assert.equal(
    acceptedAvatarUrl('http://neo.kurangames.cn/interactive-fiction-game-avatar/a.png'),
    'http://neo.kurangames.cn/interactive-fiction-game-avatar/a.png',
  );
  assert.equal(
    acceptedAvatarUrl('https://kurangames.cn/interactive-fiction-game-avatar/1/face.jpg'),
    'https://kurangames.cn/interactive-fiction-game-avatar/1/face.jpg',
  );
  assert.equal(sniffImage(PNG).type, 'image/png');
});

test('头像下载后从本机缓存读取', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-avatar-'));
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(PNG);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/interactive-fiction-game-avatar/u/face.png`;
  const hosts = new Set(['127.0.0.1']);
  try {
    const first = await loadMirroredAvatar(url, { cacheDir, hosts });
    assert.equal(first.type, 'image/png');
    assert.equal(first.body.equals(PNG), true);
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    const second = await loadMirroredAvatar(url, { cacheDir, hosts });
    assert.equal(second.body.equals(PNG), true);
  } finally {
    if (server.listening) server.close();
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});
