import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('电脑和手机各有一份 MiniSLG 清单', () => {
  const pc = JSON.parse(fs.readFileSync(new URL('../manifest-pc.webmanifest', import.meta.url), 'utf8'));
  const mobile = JSON.parse(fs.readFileSync(new URL('../m/manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(pc.name, 'MiniSLG');
  assert.equal(pc.short_name, 'MiniSLG');
  assert.equal(pc.id, '/pc');
  assert.equal(pc.start_url, '/login?client=pc');
  assert.equal(pc.display, 'standalone');
  assert.equal(mobile.name, 'MiniSLG');
  assert.equal(mobile.short_name, 'MiniSLG');
  assert.equal(mobile.id, '/m');
  assert.equal(mobile.start_url, '/m/login');
  assert.equal(mobile.display, 'standalone');
  assert.equal(mobile.orientation, 'landscape');
  for (const manifest of [pc, mobile]) {
    const sizes = manifest.icons.map((icon) => icon.sizes);
    assert.ok(sizes.includes('192x192'));
    assert.ok(sizes.includes('512x512'));
  }
});

test('电脑页挂电脑清单，手机页挂手机清单，启动页和后台不挂', () => {
  const login = fs.readFileSync(new URL('../login.html', import.meta.url), 'utf8');
  const hall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const mobileLogin = fs.readFileSync(new URL('../m/login.html', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const boot = fs.readFileSync(new URL('../boot.html', import.meta.url), 'utf8');
  const admin = fs.readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
  assert.match(login, /rel="manifest" href="\/manifest-pc\.webmanifest"/);
  assert.match(hall, /rel="manifest" href="\/manifest-pc\.webmanifest"/);
  assert.match(mobileLogin, /rel="manifest" href="\/m\/manifest\.webmanifest"/);
  assert.match(mobileHall, /rel="manifest" href="\/m\/manifest\.webmanifest"/);
  assert.doesNotMatch(boot, /rel="manifest"/);
  assert.doesNotMatch(admin, /rel="manifest"/);
  for (const html of [login, hall, mobileLogin, mobileHall]) {
    assert.match(html, /apple-mobile-web-app-capable/);
    assert.match(html, /apple-touch-icon/);
  }
});

test('服务端按清单类型返回 webmanifest', () => {
  const source = fs.readFileSync(new URL('../../server/index.js', import.meta.url), 'utf8');
  assert.match(source, /'\.webmanifest':\s*'application\/manifest\+json/);
});

function loadPwaBoot(sandbox) {
  const source = fs.readFileSync(new URL('./pwaBoot.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, sandbox);
  return sandbox.window.rtsPwaBoot;
}

test('独立窗口掉登录回到对应端登录页，标签页仍回启动页', () => {
  const standalone = {
    window: {},
    navigator: { standalone: true },
    matchMedia: () => ({ matches: true }),
  };
  standalone.window = standalone;
  const boot = loadPwaBoot(standalone);
  assert.equal(boot.isStandalone(), true);
  assert.equal(boot.loggedOutPath('/hall'), '/login');
  assert.equal(boot.loggedOutPath('/m/hall'), '/m/login');
  assert.equal(boot.loginReloadPath('/login', '?client=pc'), null);
  assert.equal(boot.loginReloadPath('/m/login', ''), null);

  const tab = {
    window: {},
    navigator: { standalone: false },
    matchMedia: () => ({ matches: false }),
  };
  tab.window = tab;
  const tabBoot = loadPwaBoot(tab);
  assert.equal(tabBoot.isStandalone(), false);
  assert.equal(tabBoot.loggedOutPath('/hall'), '/');
  assert.equal(tabBoot.loggedOutPath('/m/hall'), '/');
  assert.equal(tabBoot.loginReloadPath('/login', ''), '/');
});

test('登录页和大厅页加载独立窗口脚本', () => {
  for (const file of ['../login.html', '../hall.html', '../m/login.html', '../m/hall.html']) {
    const html = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(html, /<script src="\/js\/pwaBoot\.js"><\/script>/);
    assert.match(html, /rtsPwaBoot/);
  }
});

test('登录和大厅启动 PWA 登记，后台不登记', () => {
  const loginJs = fs.readFileSync(new URL('./login.js', import.meta.url), 'utf8');
  const mainJs = fs.readFileSync(new URL('./main.js', import.meta.url), 'utf8');
  const pwaJs = fs.readFileSync(new URL('./pwa.js', import.meta.url), 'utf8');
  const admin = fs.readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(loginJs, /installPwa/);
  assert.match(mainJs, /installPwa/);
  assert.match(pwaJs, /serviceWorker\.register\('\/sw\.js'/);
  assert.match(pwaJs, /需要联网才能对局/);
  assert.match(pwaJs, /catch/);
  assert.doesNotMatch(admin, /sw\.js/);
  assert.match(sw, /minislg-pwa-v1/);
  assert.match(pwaJs, /\/api\/version/);
  assert.match(pwaJs, /startVersionWatch/);
  assert.match(pwaJs, /30000/);
});
