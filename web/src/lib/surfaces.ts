import { workspaceLink } from './workspaceLink';

/** The workspace owns the data and the route. Only explicit choices set a
 * startup preference, and deep links never change that preference. */
export type Surface = 'set' | 'notes' | 'canvas' | 'work';
export function surfaceFor(path: string): Surface {
  const segment = path.split('/')[0];
  return segment === 'notes' || segment === 'canvas' || segment === 'work' ? segment : 'set';
}

const visits = new Map<string, string>();
const key = (user: string, space: string) => `set_surface:${user}:${space}`;
export function rememberVisit(user: string, space: string, path: string, suffix = '') {
  // No searches, invites, setup paths or one-shot actions in return links.
  const deck = /^notebook\/(?:none|[a-f0-9-]{36})\/deck\/[a-f0-9-]{36}$/.test(path);
  if (!deck && !/^(?:[a-z-]+(?:\/[a-f0-9-]{36})?)?$/.test(path)) return;
  if (/^(?:settings|captures|docs|skills)$/.test(path)) return;
  const surface = surfaceFor(path);
  // Only keep reading positions that the sign-in return path can reconstruct.
  // The inbox and tool setup can contain commands. The task brief is one-shot.
  if (suffix && /^(?:paths|practice|tasks|page\/.+|notebook\/.+|h5p\/.+)$/.test(path)) {
    const root = '/app/space/' + space + '/';
    const link = workspaceLink(root + path + suffix);
    if (link?.startsWith(root) && (path !== 'tasks' || link.startsWith(root + 'tasks?release=')))
      path = link.slice(root.length);
  }
  visits.set(key(user, space) + ':' + surface, path);
}

export function chooseSurface(user: string, space: string, surface: Surface) {
  try {
    localStorage.setItem(key(user, space), surface);
  } catch {
    /* private browsing */
  }
}

export function startSurface(user: string, space: string) {
  let value: string | null = null;
  try {
    value = localStorage.getItem(key(user, space));
  } catch {
    /* private browsing */
  }
  // A canvas can be disabled between sessions. Open it through the current, checked switcher.
  return value === 'notes' || value === 'work' ? '/' + value : '';
}

export function backToSurface(user: string, space: string, surface: Surface) {
  const path = visits.get(key(user, space) + ':' + surface) ?? (surface === 'set' ? '' : surface);
  return '/app/space/' + space + (path ? '/' + path : '');
}
