/* global document, window */
// Runs before the app bundle so the first paint already has the saved theme,
// language and text direction. Keep in sync with src/stores/ui-prefs.ts
// (storage key "pk3d-ui") and src/i18n/index.ts (storage key "pk3d-lang").
(function () {
  var root = document.documentElement;
  var theme = 'system';
  try {
    var saved = JSON.parse(localStorage.getItem('pk3d-ui') || 'null');
    if (saved && saved.state && typeof saved.state.theme === 'string') theme = saved.state.theme;
  } catch {
    /* storage unavailable or corrupt: fall back to the system theme */
  }
  var dark =
    theme === 'dark' ||
    (theme !== 'light' &&
      !(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches));
  root.classList.toggle('dark', dark);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0b141c' : '#f7f5ef');
  try {
    if (localStorage.getItem('pk3d-lang') === 'ur') {
      root.lang = 'ur';
      root.dir = 'rtl';
    }
  } catch {
    /* keep the defaults from index.html */
  }
})();
