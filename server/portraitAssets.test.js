import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { IMAGE_MAX_BYTES } from './assetFile.js';
import { npcAvatarUrl } from './npc.js';
import { savePortraitUpload } from './portraitAssets.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

function webp() {
  const payload = Buffer.concat([Buffer.from('WEBPVP8 '), Buffer.alloc(4)]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(payload.length, 0);
  return Buffer.concat([Buffer.from('RIFF'), size, payload]);
}

function dataUrl(buf, mime) {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

test('portrait upload accepts jpg, png and webp under 10MB', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-portraits-'));
  const bust = savePortraitUpload({
    group: 'lord',
    id: 'zao-zhi',
    slot: 'bust',
    dataUrl: dataUrl(jpeg, 'image/jpeg'),
  }, root);
  assert.equal(bust.url, '/assets/lords/zao-zhi.jpg');

  const replaced = savePortraitUpload({
    group: 'lord',
    id: 'zao-zhi',
    slot: 'bust',
    dataUrl: dataUrl(webp(), 'image/webp'),
  }, root);
  assert.equal(replaced.url, '/assets/lords/zao-zhi.webp');
  assert.equal(fs.existsSync(path.join(root, 'lords', 'zao-zhi.jpg')), false);
  assert.equal(fs.readFileSync(path.join(root, 'lords', 'zao-zhi.webp')).toString('ascii', 0, 4), 'RIFF');

  const figure = savePortraitUpload({
    group: 'lord',
    id: 'zao-zhi',
    slot: 'figure',
    dataUrl: dataUrl(png, 'image/png'),
  }, root);
  assert.equal(figure.url, '/assets/lords/figures/zao-zhi.png');

  const npcAvatar = savePortraitUpload({
    group: 'npc',
    id: 'liqingzhao',
    slot: 'avatar',
    dataUrl: dataUrl(jpeg, 'image/jpg'),
  }, root);
  assert.equal(npcAvatar.url, '/assets/npc/avatars/liqingzhao.jpg');

  const skill = savePortraitUpload({
    group: 'skill',
    id: '1000001',
    slot: 'icon',
    dataUrl: dataUrl(png, 'image/png'),
  }, root);
  assert.equal(skill.icon, 's1000001');
  assert.equal(skill.url, '/assets/lords/skills/s1000001.png');

  const tooBig = Buffer.alloc(IMAGE_MAX_BYTES + 1);
  tooBig[0] = 0xff;
  tooBig[1] = 0xd8;
  tooBig[2] = 0xff;
  assert.equal(savePortraitUpload({
    group: 'lord',
    id: 'zao-zhi',
    slot: 'avatar',
    dataUrl: dataUrl(tooBig, 'image/jpeg'),
  }, root).error, '图片需小于 10MB');
  assert.equal(savePortraitUpload({
    group: 'lord',
    id: 'zao-zhi',
    slot: 'bust',
    dataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
  }, root).error, '请上传 JPG、PNG 或 WEBP 图片');
  assert.equal(savePortraitUpload({ group: 'lord', id: '../zao-zhi', slot: 'avatar', dataUrl: dataUrl(jpeg, 'image/jpeg') }, root).error, '图片编号不正确');
  assert.equal(savePortraitUpload({ group: 'npc', id: 'missing-person', slot: 'figure', dataUrl: dataUrl(png, 'image/png') }, root).error, 'NPC 立绘不存在');
  assert.equal(savePortraitUpload({ group: 'skill', id: '12', slot: 'icon', dataUrl: dataUrl(jpeg, 'image/jpeg') }, root).error, '技能编号不正确');
  fs.rmSync(root, { recursive: true, force: true });
});

test('npc avatar url stays empty until that file exists', () => {
  assert.equal(npcAvatarUrl('/assets/npc/not-a-person.png'), '');
  assert.equal(npcAvatarUrl('/assets/npc/../liqingzhao.png'), '');
  assert.equal(npcAvatarUrl('/assets/npc/not-a-person.webp'), '');
});
