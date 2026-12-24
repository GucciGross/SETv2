export type Theme = 'dark' | 'light' | 'system';
const scheme = window.matchMedia('(prefers-color-scheme: light)');

/** Apply the theme to <html> and remember it on this device. */
export function applyTheme(theme: Theme) {
  const light = theme === 'light' || (theme === 'system' && scheme.matches);
  document.documentElement.classList.toggle('light', light);
  // Embedded controls, including CopilotKit, also consult the dark class
  // supplied by index.html before SET loads the account preference.
  document.documentElement.classList.toggle('dark', !light);
  try {
    localStorage.setItem('set_theme', theme);
  } catch {
    /* private mode */
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#f6f7f9' : '#121316');
}

export function currentTheme(): Theme {
  try {
    const stored = localStorage.getItem('set_theme');
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    return 'dark';
  }
}

/** Boot-time: apply the remembered theme before first paint. */
applyTheme(currentTheme());
scheme.addEventListener('change', () => {
  if (currentTheme() === 'system') applyTheme('system');
});

/** Persist the choice to the account so it follows the user across devices. */
export function saveThemePreference(theme: Theme) {
  try {
    const token = localStorage.getItem('set_token');
    if (token) {
      void fetch('/api/users/preferences', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ theme }),
      });
    }
  } catch {
    /* device-local is fine */
  }
}

/** Pull the account's theme (cross-device sync); applies it when present. */
export async function syncThemeFromAccount() {
  try {
    const token = localStorage.getItem('set_token');
    if (!token) return;
    const res = await fetch('/api/users/preferences', { headers: { authorization: `Bearer ${token}` } });
    const data = await res.json();
    const theme = data?.preferences?.theme;
    if (theme === 'light' || theme === 'dark' || theme === 'system') applyTheme(theme);
  } catch {
    /* offline / logged out — keep device theme */
  }
}
