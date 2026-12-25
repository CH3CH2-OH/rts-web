export const VERSION_STORE_KEY = 'rts.pwa.clientVersion';

export function normalizeVersion(raw) {
  return String(raw ?? '').trim();
}

export function decideVersionAction({ stored, remote }) {
  const next = normalizeVersion(remote);
  if (!next) return 'skip';
  const prev = normalizeVersion(stored);
  if (!prev) return 'save';
  return prev === next ? 'same' : 'update';
}

function cleanPath(pathname) {
  const path = String(pathname || '');
  if (path.length > 1 && path.endsWith('/')) return path.slice(0, -1);
  return path;
}

export function isSafeReloadPage({ pathname, lobbyHidden, gameOpsHidden, resultHidden }) {
  const path = cleanPath(pathname);
  if (path === '/login' || path === '/m/login') return true;
  if (path !== '/hall' && path !== '/m/hall') return false;
  return !!lobbyHidden && !!gameOpsHidden && !!resultHidden;
}

export function readStoredVersion(storage) {
  try {
    return normalizeVersion(storage && storage.getItem(VERSION_STORE_KEY));
  } catch {
    return '';
  }
}

export function writeStoredVersion(storage, version) {
  const next = normalizeVersion(version);
  if (!next || !storage) return false;
  try {
    storage.setItem(VERSION_STORE_KEY, next);
    return readStoredVersion(storage) === next;
  } catch {
    return false;
  }
}
