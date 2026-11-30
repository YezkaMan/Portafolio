(() => {
  'use strict';

  const KEY = 'portfolio-theme';
  const root = document.documentElement;
  let saved = 'dark';

  try {
    saved = localStorage.getItem(KEY) || 'dark';
  } catch (_) {
    // Keep a usable default when storage is disabled.
  }

  function applyTheme(theme, persist = true) {
    const isDark = theme === 'dark';
    root.dataset.theme = isDark ? 'dark' : 'light';
    root.style.colorScheme = isDark ? 'dark' : 'light';

    document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
      const label = isDark ? 'Modo claro' : 'Modo oscuro';
      const action = isDark ? 'Activar modo claro' : 'Activar modo oscuro';
      button.setAttribute('aria-label', action);
      button.title = action;
      const icon = button.querySelector('[data-theme-icon]');
      const text = button.querySelector('[data-theme-label]');
      if (icon) icon.textContent = isDark ? '☼' : '☾';
      if (text) text.textContent = label;
    });

    if (persist) {
      try {
        localStorage.setItem(KEY, isDark ? 'dark' : 'light');
      } catch (_) {
        // The selected theme still applies for the current page.
      }
    }
  }

  applyTheme(saved, false);
  document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
    button.addEventListener('click', () => {
      applyTheme(root.dataset.theme === 'dark' ? 'light' : 'dark');
    });
  });
})();
