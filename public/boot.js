// Runs before the first paint: theme, glass and page font come from the last visit.
// It is a file of its own so the site can forbid inline scripts.
try {
  var t = localStorage.getItem('nd-theme');
  // First visit opens on Forest.
  document.documentElement.dataset.theme = t || 'forest';
  // The background photo starts loading now instead of after the app. On a first visit it is Forest's first photo.
  var b = t ? localStorage.getItem('nd-backdrop') : 'forest-mist-pines';
  if (b && /^[a-z-]+$/.test(b)) {
    var p = document.createElement('link');
    p.rel = 'preload';
    p.as = 'image';
    p.href = '/backdrops/' + b + '.webp';
    document.head.appendChild(p);
  }
  // Pages can be solid instead of glass.
  if (localStorage.getItem('nd-glass') === 'off') document.documentElement.dataset.glass = 'off';
  // A Google page font goes in before the first paint, so pages do not flash the default font.
  var f = JSON.parse(localStorage.getItem('nd-font') || 'null');
  if (f && f.href && f.stack) {
    var l = document.createElement('link');
    l.id = 'nd-page-font';
    l.rel = 'stylesheet';
    l.href = f.href;
    document.head.appendChild(l);
    document.documentElement.dataset.font = 'google';
    document.documentElement.style.setProperty('--page-font', f.stack);
    document.documentElement.style.setProperty('--head-font', f.stack);
    document.documentElement.style.setProperty('--page-scale', String(f.scale || 1));
  }
  // On a phone the app always opens on Home, not on the Settings screen a tab was left on.
  if (location.hash === '#/settings' && matchMedia('(max-width: 860px)').matches) history.replaceState(null, '', location.pathname + location.search + '#/');
} catch (e) {}
