export const CLIENT_STORE_KEY = 'rts.client.kind';

export function readClientOverride(search) {
  const query = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  const value = query.get('client') || '';
  return value === 'pc' || value === 'mobile' ? value : '';
}

export function isMobileClient(input) {
  return resolveClientKind(input) === 'mobile';
}

export function resolveClientKind(input) {
  const override = readClientOverride(input && input.search);
  if (override) return override;
  if (input && (input.stored === 'pc' || input.stored === 'mobile')) return input.stored;
  const shortSide = Number(input && input.shortSide) || 0;
  if (input && input.coarsePointer && shortSide > 0 && shortSide <= 900) return 'mobile';
  return 'pc';
}

export function mobileRedirectPath(pathname, search) {
  const path = String(pathname || '');
  if (path === '/m/login' || path === '/m/login/' || path === '/m/hall' || path === '/m/hall/') return null;
  const query = String(search || '');
  const suffix = query && query !== '?' ? (query.startsWith('?') ? query : `?${query}`) : '';
  if (path === '/login' || path === '/login/' || path === '/') return `/m/login${suffix}`;
  if (path === '/hall' || path === '/hall/') return `/m/hall${suffix}`;
  return null;
}

export function hallBasePath(pathname) {
  return String(pathname || '').startsWith('/m/') ? '/m/hall' : '/hall';
}

export function loginBasePath(pathname) {
  return String(pathname || '').startsWith('/m/') ? '/m/login' : '/login';
}
