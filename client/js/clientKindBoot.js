(function () {
  function readClientOverride(search) {
    var query = new URLSearchParams(String(search || '').replace(/^\?/, ''));
    var value = query.get('client') || '';
    return value === 'pc' || value === 'mobile' ? value : '';
  }

  function resolveClientKind(input) {
    var override = readClientOverride(input && input.search);
    if (override) return override;
    if (input && (input.stored === 'pc' || input.stored === 'mobile')) return input.stored;
    var shortSide = Number(input && input.shortSide) || 0;
    if (input && input.coarsePointer && shortSide > 0 && shortSide <= 900) return 'mobile';
    return 'pc';
  }

  function mobileRedirectPath(pathname, search) {
    var path = String(pathname || '');
    if (path === '/m/login' || path === '/m/login/' || path === '/m/hall' || path === '/m/hall/') return null;
    var query = String(search || '');
    var suffix = query && query !== '?' ? (query.charAt(0) === '?' ? query : '?' + query) : '';
    if (path === '/login' || path === '/login/' || path === '/') return '/m/login' + suffix;
    if (path === '/hall' || path === '/hall/') return '/m/hall' + suffix;
    return null;
  }

  var stored = '';
  try { stored = sessionStorage.getItem('rts.client.kind') || ''; } catch (e) {}
  var coarse = false;
  try { coarse = matchMedia('(hover: none), (pointer: coarse)').matches; } catch (e) {}
  var shortSide = Math.min(window.innerWidth || 0, window.innerHeight || 0);
  var kind = resolveClientKind({
    search: location.search,
    stored: stored,
    coarsePointer: coarse,
    shortSide: shortSide,
  });
  try { sessionStorage.setItem('rts.client.kind', kind); } catch (e) {}
  if (kind !== 'mobile') return;
  var next = mobileRedirectPath(location.pathname, location.search);
  if (next) location.replace(next);
})();
