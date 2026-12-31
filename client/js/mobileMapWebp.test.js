import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileMapRoot = path.resolve(here, '../m/assets/map');
const desktopMapRoot = path.resolve(here, '../assets/map');

function loadMobileAssetRewrite() {
  const source = fs.readFileSync(path.resolve(here, '../m/js/mobileAssets.js'), 'utf8');
  const sandbox = {
    window: {},
    document: {
      documentElement: null,
      addEventListener() {},
    },
    HTMLImageElement: { prototype: {} },
    HTMLMediaElement: { prototype: {} },
    Element: { prototype: { setAttribute() {}, getAttribute() { return ''; } } },
    CSSStyleDeclaration: { prototype: {} },
    MutationObserver: class {
      observe() {}
    },
  };
  vm.runInNewContext(source, sandbox);
  return sandbox.window.rtsMobileAssets;
}

function walkFiles(root) {
  const files = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(full));
    else files.push(full);
  }
  return files;
}

test('手机页把地图 PNG 地址改成自己的 WebP', () => {
  const assets = loadMobileAssetRewrite();
  assert.equal(assets.rewriteAssetUrl('/assets/map/castle.png'), '/m/assets/map/castle.webp');
  assert.equal(
    assets.rewriteAssetUrl('/assets/map/terrain-civ6/ground/grass.png'),
    '/m/assets/map/terrain-civ6/ground/grass.webp',
  );
  assert.equal(
    assets.rewriteAssetUrl('/assets/map/backgrounds/map-mwajf8ih3.png?v=9'),
    '/m/assets/map/backgrounds/map-mwajf8ih3.webp?v=9',
  );
  assert.equal(
    assets.rewriteAssetText('url("/assets/map/decor/fortress.png")'),
    'url("/m/assets/map/decor/fortress.webp")',
  );
  assert.equal(assets.rewriteAssetUrl('/assets/ui/nav/nav-ribbon.png'), '/m/assets/ui/nav/nav-ribbon.png');
  assert.equal(assets.rewriteAssetUrl('/assets/map/backgrounds/map-1.webp'), '/m/assets/map/backgrounds/map-1.webp');
});

test('手机地图目录只保留 WebP，电脑地图仍用原来的 PNG', () => {
  const mobileFiles = walkFiles(mobileMapRoot);
  const desktopPng = path.join(desktopMapRoot, 'castle.png');
  assert.equal(fs.existsSync(desktopPng), true);
  assert.ok(mobileFiles.length >= 300);
  for (const file of mobileFiles) {
    assert.equal(path.extname(file).toLowerCase(), '.webp', file);
  }
  assert.equal(fs.existsSync(path.join(mobileMapRoot, 'castle.webp')), true);
  assert.equal(fs.existsSync(path.join(mobileMapRoot, 'terrain-civ6/ground/grass.webp')), true);
  assert.equal(fs.existsSync(path.join(mobileMapRoot, 'backgrounds/map-mwajf8ih3.webp')), true);
  assert.equal(fs.existsSync(path.join(mobileMapRoot, 'castle.png')), false);
});
