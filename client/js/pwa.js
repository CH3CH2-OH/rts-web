import {
  decideVersionAction,
  isSafeReloadPage,
  readStoredVersion,
  writeStoredVersion,
} from './pwaVersion.js';

const HINT_ID = 'pwaOfflineHint';
const VERSION_POLL_MS = 30000;

let pendingReload = false;
let watchStarted = false;

function hintNode() {
  let node = document.getElementById(HINT_ID);
  if (node) return node;
  node = document.createElement('div');
  node.id = HINT_ID;
  node.hidden = true;
  node.textContent = '需要联网才能对局';
  document.body.appendChild(node);
  return node;
}

function syncOfflineHint() {
  const node = hintNode();
  node.hidden = navigator.onLine;
}

function pageReloadState() {
  const lobby = document.getElementById('lobbyBody');
  const gameOps = document.getElementById('gameOps');
  const result = document.getElementById('roundResult');
  return {
    pathname: location.pathname,
    lobbyHidden: !lobby || lobby.hidden,
    gameOpsHidden: !gameOps || gameOps.classList.contains('hidden'),
    resultHidden: !result || result.classList.contains('hidden'),
  };
}

function canReloadNow() {
  return isSafeReloadPage(pageReloadState());
}

async function readRemoteVersion() {
  const res = await fetch('/api/version', { cache: 'no-store' });
  if (!res.ok) return '';
  const data = await res.json();
  return String(data && data.version || '').trim();
}

function reloadWithVersion(version) {
  if (!writeStoredVersion(localStorage, version)) return;
  pendingReload = false;
  location.reload();
}

async function checkClientVersion() {
  let remote = '';
  try {
    remote = await readRemoteVersion();
  } catch {
    return;
  }
  const action = decideVersionAction({
    stored: readStoredVersion(localStorage),
    remote,
  });
  if (action === 'save') {
    writeStoredVersion(localStorage, remote);
    return;
  }
  if (action !== 'update' && !pendingReload) return;
  if (!canReloadNow()) {
    pendingReload = true;
    return;
  }
  reloadWithVersion(remote || readStoredVersion(localStorage));
}

function startVersionWatch() {
  if (watchStarted) return;
  watchStarted = true;
  checkClientVersion();
  setInterval(checkClientVersion, VERSION_POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkClientVersion();
  });
  window.addEventListener('focus', () => { checkClientVersion(); });
  window.addEventListener('pageshow', () => { checkClientVersion(); });
  const watchIds = ['lobbyBody', 'gameOps', 'roundResult'];
  const observer = new MutationObserver(() => {
    if (pendingReload && canReloadNow()) checkClientVersion();
  });
  for (const id of watchIds) {
    const node = document.getElementById(id);
    if (!node) continue;
    observer.observe(node, { attributes: true, attributeFilter: ['hidden', 'class'] });
  }
}

export async function installPwa() {
  syncOfflineHint();
  window.addEventListener('online', syncOfflineHint);
  window.addEventListener('offline', syncOfflineHint);
  startVersionWatch();
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('/sw.js');
  } catch {
    /* 登记失败就继续按普通网页玩 */
  }
}
