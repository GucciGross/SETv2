import { api, getToken } from './api';

export const THEME_CHANGED = 'set:theme-changed';
let choiceRevision = 0;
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
  document.documentElement.dataset.setTheme = theme;
  window.dispatchEvent(new Event(THEME_CHANGED));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#f6f7f9' : '#121316');
}

export function currentTheme(): Theme {
  try {
    const stored = document.documentElement.dataset.setTheme ?? localStorage.getItem('set_theme');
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
export async function saveThemePreference(theme: Theme) {
  choiceRevision++;
  applyTheme(theme);
  const result = await api.put('/users/preferences', { theme });
  return result?.preferences?.theme === theme;
}

/** Pull the account's theme (cross-device sync); applies it when present. */
export async function syncThemeFromAccount() {
  try {
    const token = getToken();
    if (!token) return;
    const whenRequested = choiceRevision;
    const data = await api.get('/users/preferences');
    // A slow initial read must not undo a newer choice or follow a sign-out.
    if (token !== getToken() || choiceRevision !== whenRequested) return;
    const theme = data?.preferences?.theme;
    if (theme === 'light' || theme === 'dark' || theme === 'system') applyTheme(theme);
  } catch {
    /* offline / logged out — keep device theme */
  }
}
