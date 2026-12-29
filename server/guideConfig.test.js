import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db/index.js';
import { defaultGuideConfig, normalizeGuideConfig, saveGuideImage, saveGuideVideo } from './features/guide.js';

function webp() {
  const payload = Buffer.concat([Buffer.from('WEBPVP8 '), Buffer.alloc(4)]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(payload.length, 0);
  return Buffer.concat([Buffer.from('RIFF'), size, payload]);
}

function mp4() {
  return Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
    0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x00, 0x00,
    0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
  ]);
}

function dataUrl(buf, mime) {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

test('没有保存过时，引导配置带上默认条目和术语', () => {
  const config = defaultGuideConfig();
  assert.ok(config.catalog.length >= 1);
  assert.ok(config.catalog[0].entries.length >= 1);
  assert.equal(typeof config.catalog[0].entries[0].title, 'string');
  assert.equal(typeof config.catalog[0].entries[0].body, 'string');
  assert.equal(typeof config.catalog[0].entries[0].image, 'string');
  assert.ok(config.terms['城池']);
});

test('引导配置会丢掉空条目，并只保留可用的图片地址', () => {
  const config = normalizeGuideConfig({
    catalog: [
      {
        id: 'hall',
        title: '大厅',
        entries: [
          { id: 'ok', title: '游戏大厅', image: '/assets/ui/hall/hall-home-bg.jpg', body: '登录后进入游戏大厅。' },
          { id: 'bad-image', title: '坏图', image: 'javascript:alert(1)', body: '这段还在。' },
          { id: '', title: '', image: '', body: '' },
        ],
      },
      { id: '', title: '', entries: [] },
    ],
    terms: {
      城池: '可以占领的据点。',
      '': '空术语丢掉',
      超长: 'x'.repeat(400),
    },
  });
  assert.equal(config.catalog.length, 1);
  assert.deepEqual(config.catalog[0].entries.map((row) => row.id), ['ok', 'bad-image']);
  assert.equal(config.catalog[0].entries[0].image, '/assets/ui/hall/hall-home-bg.jpg');
  assert.equal(config.catalog[0].entries[1].image, '');
  assert.equal(config.terms['城池'], '可以占领的据点。');
  assert.equal(config.terms[''], undefined);
  assert.equal(config.terms['超长'].length, 200);
});

test('引导配置保留 WEBP 演示图和 MP4 演示视频，丢掉其它格式', () => {
  const config = normalizeGuideConfig({
    catalog: [
      {
        id: 'hall',
        title: '大厅',
        entries: [
          {
            id: 'webp',
            title: '演示图',
            image: '/api/guide/image/guide-demo.webp',
            video: '/api/guide/video/guide-demo.mp4',
            body: '看演示。',
          },
          {
            id: 'bad-video',
            title: '坏视频',
            image: '/assets/ui/hall/hall-home-bg.jpg',
            video: '/assets/ui/hall/demo.webm',
            body: '这段还在。',
          },
        ],
      },
    ],
    terms: {},
  });
  assert.equal(config.catalog[0].entries[0].image, '/api/guide/image/guide-demo.webp');
  assert.equal(config.catalog[0].entries[0].video, '/api/guide/video/guide-demo.mp4');
  assert.equal(config.catalog[0].entries[1].video, '');
});

test('引导条目可以不使用演示图片和演示视频', () => {
  const config = normalizeGuideConfig({
    catalog: [
      {
        id: 'hall',
        title: '大厅',
        entries: [
          { id: 'text-only', title: '只看文字', image: '', video: '', body: '这一条没有演示图和演示视频。' },
        ],
      },
    ],
    terms: {},
  });
  assert.equal(config.catalog[0].entries[0].image, '');
  assert.equal(config.catalog[0].entries[0].video, '');
  assert.equal(config.catalog[0].entries[0].body, '这一条没有演示图和演示视频。');
});

test('引导图片只收 WEBP，引导视频只收 MP4', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  assert.equal(saveGuideImage(dataUrl(png, 'image/png')).error, '演示图片请上传 WEBP');
  const image = saveGuideImage(dataUrl(webp(), 'image/webp'));
  assert.equal(image.ok, true);
  assert.match(image.url, /^\/api\/guide\/image\/guide-[A-Za-z0-9._-]+\.webp$/);
  assert.equal(saveGuideVideo(dataUrl(Buffer.from('not-mp4'), 'video/mp4')).error, '演示视频请上传 MP4');
  const video = saveGuideVideo(dataUrl(mp4(), 'video/mp4'));
  assert.equal(video.ok, true);
  assert.match(video.url, /^\/api\/guide\/video\/guide-[A-Za-z0-9._-]+\.mp4$/);
  for (const url of [image.url, video.url]) {
    const name = url.split('/').pop();
    const dir = url.includes('/video/') ? 'guide-videos' : 'guide-images';
    fs.rmSync(path.join(DATA_DIR, dir, name), { force: true });
  }
});

test('引导配置保留条目正文里的换行和空行', () => {
  const config = normalizeGuideConfig({
    catalog: [
      {
        id: 'hall',
        title: '大厅',
        entries: [
          { id: 'home', title: '游戏大厅', body: '第一行\n\n第二行' },
        ],
      },
    ],
    terms: {},
  });
  assert.equal(config.catalog[0].entries[0].body, '第一行\n\n第二行');
});

test('只有名称、还没有条目的分类保存后仍保留', () => {
  const config = normalizeGuideConfig({
    catalog: [
      { id: 'hall', title: '大厅', entries: [{ id: 'home', title: '游戏大厅', body: '进入大厅。' }] },
      { id: 'install', title: '安装', entries: [] },
    ],
    terms: {},
  });
  assert.deepEqual(config.catalog.map((row) => row.title), ['大厅', '安装']);
});

test('引导配置整理后仍保持分类和条目的提交顺序', () => {
  const config = normalizeGuideConfig({
    catalog: [
      {
        id: 'city',
        title: '城池',
        entries: [
          { id: 'take', title: '占领城池', body: '打下城池。' },
          { id: 'farm', title: '建造田地', body: '建造田地。' },
        ],
      },
      {
        id: 'hall',
        title: '大厅',
        entries: [
          { id: 'home', title: '游戏大厅', body: '进入大厅。' },
        ],
      },
    ],
    terms: {},
  });
  assert.deepEqual(config.catalog.map((row) => row.id), ['city', 'hall']);
  assert.deepEqual(config.catalog[0].entries.map((row) => row.id), ['take', 'farm']);
});
