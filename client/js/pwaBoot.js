(function (root) {
  function isStandalone() {
    try {
      if (root.navigator && root.navigator.standalone) return true;
      return !!(root.matchMedia && root.matchMedia('(display-mode: standalone)').matches);
    } catch (e) {
      return false;
    }
  }

  function loggedOutPath(pathname) {
    if (!isStandalone()) return '/';
    return String(pathname || '').startsWith('/m/') ? '/m/login' : '/login';
  }

  function loginReloadPath() {
    return isStandalone() ? null : '/';
  }

  root.rtsPwaBoot = { isStandalone: isStandalone, loggedOutPath: loggedOutPath, loginReloadPath: loginReloadPath };
})(typeof window !== 'undefined' ? window : globalThis);
