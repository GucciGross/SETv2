// A lesson link should survive sign-in without accepting a general return URL.
// Rebuild only known workspace views. Never copy search text, credentials,
// import actions or arbitrary query strings into history or an SSO callback.
const id = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const workspace = new RegExp('^/app/space/' + id + '(?=/|$)');
const routes = new RegExp('^/(?:page/' + id + '|h5p/' + id + '|notebook/(?:' + id + '|none)/deck/' + id +
  '|notebook/' + id + '|notes(?:/' + id + ')?|work(?:/' + id + ')?|canvas|memory|tasks|paths|practice|settings|pages|notebooks|activity|h5p|inbox|learning|knowledge-health|workflows)$');
const uuid = new RegExp('^' + id + '$');

function installation(q: URLSearchParams, key: string) {
  const values = q.getAll(key);
  if (!values.length) return null;
  return values.length === 1 && uuid.test(values[0]) ? values[0] : '';
}

export const assignmentConnection = (q: URLSearchParams) => installation(q, 'connection');
export const inboxAgent = (q: URLSearchParams) => installation(q, 'forAgent');

// A review link can select one fixed SET action. It cannot supply keywords,
// instructions, recipients, pickup settings or consent to future updates.
const setTasks = ['prepare_my_tasks', 'list_my_tasks', 'get_next_learning_step', 'get_agent_permissions', 'list_pages', 'find_passages'] as const;
export type SetTask = typeof setTasks[number];
export function assignmentTask(q: URLSearchParams) {
  const values = q.getAll('setTask');
  return values.length === 1 && assignmentConnection(q) ? setTasks.find(id => id === values[0]) : undefined;
}

// Opening a review never changes how this member's assignments run.
export function pickupReview(q: URLSearchParams) {
  const values = q.getAll('review');
  return values.length === 1 && values[0] === 'pickup' && !!assignmentConnection(q) && !q.has('setTask');
}

// A brief is a read of the signed-in member's own priorities. It never
// starts a watch, names a connection or accepts task details from the URL.
export function requestsBrief(q: URLSearchParams) {
  return !q.has('release') && q.getAll('brief').length === 1 && q.get('brief') === '1';
}

export function taskFragment(hash: string) {
  const match = /^#task-(0|[1-9]\d{0,8})-([a-f0-9]{32})$/.exec(hash);
  return match ? { index: Number(match[1]), revision: match[2] } : null;
}

export function workspaceLink(value: unknown): string | null {
  if (value === '/enterprise') return value;
  if (typeof value !== 'string' || value.length > 1024 || /[\\\s]/.test(value)) return null;
  const path = value.split(/[?#]/, 1)[0];
  const root = workspace.exec(path)?.[0];
  if (!root) return null;
  const url = new URL(value, 'https://set.invalid');
  if (url.pathname !== path) return null;
  const route = url.pathname.slice(root.length);
  if (!route || route === '/') return root;
  if (!routes.test(route)) return null;
  const q = url.searchParams;
  const valid = (key: string) => uuid.test(q.get(key) ?? '');
  const base = root + route;
  if (route === '/canvas' && valid('object')) return base + '?object=' + q.get('object');
  if (route.startsWith('/notebook/') && !route.includes('/deck/') && valid('source'))
    return base + '?source=' + q.get('source') + (valid('chunk') ? '&chunk=' + q.get('chunk') : '');
  if (route.startsWith('/page/') && valid('path') && /^\d{1,8}$/.test(q.get('step') ?? ''))
    return base + '?path=' + q.get('path') + '&step=' + q.get('step');
  if (route.startsWith('/page/') && taskFragment(url.hash)) return base + url.hash;
  if (route.startsWith('/h5p/') && q.get('preview') === '1') return base + '?preview=1';
  if (route === '/h5p' && valid('fromReply')) return base + '?fromReply=' + q.get('fromReply');
  if (route === '/tasks' && requestsBrief(q)) return base + '?brief=1';
  if (route === '/tasks' && valid('release')) return base + '?release=' + q.get('release');
  if (route === '/paths') {
    if (valid('procedure')) return base + '?procedure=' + q.get('procedure') +
      (url.hash.startsWith('#suggestion-') && uuid.test(url.hash.slice(12)) ? url.hash : '');
    if (valid('draft')) return base + '?draft=' + q.get('draft');
    if (valid('path') && valid('edition')) return base + '?path=' + q.get('path') + '&edition=' + q.get('edition');
    if (uuid.test(url.hash.slice(1))) return base + url.hash;
    if (q.has('alignment')) return base + '?alignment';
  }
  if (route === '/inbox' && q.get('view') === 'agents') {
    // Keep the named installation on a blank form, but never carry draft
    // contents, recipient IDs, pickup settings or actions across sign-in.
    const inbox = base + '?view=agents';
    const filter = q.get('filter');
    const view = filter && ['unread', 'watching', 'stopped', 'active', 'attention', 'saved'].includes(filter) ? '&filter=' + filter : '';
    const agent = inboxAgent(q);
    const scope = agent ? '&forAgent=' + agent : '';
    if (q.has('requestId')) return valid('requestId') && agent !== '' ? inbox + '&requestId=' + q.get('requestId') + view + scope : inbox;
    if (q.get('new') === '1') {
      const connection = assignmentConnection(q);
      if (connection !== null) {
        const task = assignmentTask(q);
        const review = task ? '&setTask=' + task : pickupReview(q) ? '&review=pickup' : '';
        return connection ? inbox + '&new=1&connection=' + connection + review : inbox;
      }
      return inbox + '&new=1' + (q.get('setup') === 'set' ? '&setup=set' : '');
    }
    return inbox + view + scope;
  }
  if (route === '/settings') {
    if (q.get('tab') === 'health') return base + '?tab=health';
    if (q.get('tab') !== 'mcp') return root;
    const tab = q.get('connect');
    const setup = q.get('setup') === 'app' ? '&setup=app' : '';
    if (!tab) return base + '?tab=mcp' + setup;
    if (tab === 'agents') return base + '?tab=mcp&connect=agents' + (valid('assigned') ? '&assigned=' + q.get('assigned') : setup);
    return base + '?tab=mcp' + (tab && ['api', 'access', 'sources', 'manage'].includes(tab) ? '&connect=' + tab : '');
  }
  if (route === '/workflows' && q.get('view') === 'agent') return base + '?view=agent';
  if (route === '/practice') {
    const params = new URLSearchParams();
    if (valid('path')) params.set('path', q.get('path')!);
    if (['challenge', 'plan'].includes(q.get('view') ?? '')) params.set('view', q.get('view')!);
    if (q.get('filter') === 'again') params.set('filter', 'again');
    if (params.size) return base + '?' + params;
  }
  return base;
}

const key = 'set_workspace_return';
export function saveWorkspaceLink(link: string | null) {
  try {
    if (!link) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify({ link, until: Date.now() + 15 * 60_000 }));
  } catch { /* A working sign-in takes precedence over restoring a location. */ }
}

export function savedWorkspaceLink() {
  try {
    const row = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (row && row.until > Date.now()) return workspaceLink(row.link);
  } catch { /* A browser can disable session storage. */ }
  return null;
}
