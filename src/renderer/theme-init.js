'use strict';

// Applied before the stylesheet paints so switching themes does not flash the
// previous palette while the renderer and main process synchronize.
(function applyInitialTheme() {
  const theme = new URLSearchParams(window.location.search).get('theme');
  if (theme === 'dark' || theme === 'light') {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }
})();
