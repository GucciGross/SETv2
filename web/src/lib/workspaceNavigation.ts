import type { Space } from '../stores/app';

/** Only remember an explicit choice. A shared link can open another workspace
 * without changing the next sign-in. Never trust the cached id as a membership. */
export function rememberWorkspace(userId: string, spaceId: string) {
  try {
    localStorage.setItem('set_workspace:' + userId, spaceId);
    return true;
  } catch { return false; }
}

export function savedWorkspace(userId: string) {
  try { return localStorage.getItem('set_workspace:' + userId); }
  catch { return null; }
}

export function initialWorkspace(spaces: Space[], requested?: string | null, userId?: string) {
  const target = spaces.find(s => s.id === requested);
  if (target) return target;
  if (userId) {
    const saved = savedWorkspace(userId);
    const choice = spaces.find(s => s.id === saved && (!s.cloud || s.cloud.active));
    if (choice) return choice;
  }
  return spaces.find(s => s.cloud?.active) ?? spaces[0];
}

/** Detail pages keep their collection selected. Keep database and page IDs
 * out of breadcrumbs, even while their titles are still loading. */
const sections: Record<string, string> = {
  page: 'pages', 'knowledge-health': 'pages', db: 'databases', notebook: 'notebooks', model: 'models',
  practice: 'tasks', learning: 'tasks', workflows: 'inbox',
};
const titles: Record<string, string> = {
  '': 'Home', pages: 'Pages', graph: 'Graph', databases: 'Databases',
  notebooks: 'Notebooks', inbox: 'Inbox', tasks: 'My Tasks', paths: 'Learning Paths',
  settings: 'Settings', coding: 'Coding', research: 'Deep Research', activity: 'Activity',
  h5p: 'H5P Studio', models: '3D & CAD', terminal: 'Terminal', canvas: 'Canvas',
  library: 'Library', docs: 'Documentation', captures: 'Captures', skills: 'Skills',
  study: 'Study', paper: 'Paper',
};

export function workspaceSection(path: string) {
  const segment = path.split('/')[0];
  return Object.hasOwn(sections, segment) ? sections[segment] : segment;
}

export function workspaceTitle(path: string, search: string) {
  if (path === 'learning') return 'My learning';
  if (path === 'workflows') return 'Workflows';
  if (path === 'practice') return new URLSearchParams(search).get('view') === 'plan' ? 'Review plan' : 'Practice';
  const section = workspaceSection(path);
  return Object.hasOwn(titles, section) ? titles[section] : 'Workspace';
}

// Direct tracking inside the drawer range. Beyond the open position an
// additional drag can move it at most 12px, covered by the leading edge.
export const drawerWidth = 256;
export function drawerPosition(startOpen: boolean, dx: number, reducedMotion: boolean) {
  const x = Math.max(-drawerWidth, dx - (startOpen ? 0 : drawerWidth));
  if (x <= 0) return x;
  return reducedMotion ? 0 : 12 * x / (x + 56);
}
