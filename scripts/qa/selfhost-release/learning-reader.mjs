// Run from the source archive root. Load the views and dependencies from
// that tree even when this fixture comes from the later checklist commit.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const web = resolve('web');
const require = createRequire(resolve(web, 'package.json'));
const { chromium } = require('playwright');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');
const { default: config } = await import(resolve(web, 'tailwind.config.js'));

const id = n => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [space, user, path, page, other, issue, author, event, request] =
  Array.from({ length: 9 }, (_, i) => id(i + 1));
const base = '/app/space/' + space;
const source = base + '/page/' + page;
const target = source + '?path=' + path + '&step=2';
const api = '/api/spaces/' + space;
const tools = '/api/v1/spaces/' + space + '/tools/';
const pageRead = '/api/pages/' + page;
const links = pageRead + '/backlinks?references=1';
const pathRead = '/api/paths/' + path;
const title = 'Returns desk handover';
const when = '2026-03-04T12:00:00Z';
const assignment = { id: path, title: 'Closing both branches', total: 3, done: 2,
  nextPageId: page, nextPageTitle: title, nextIndex: 2, due_date: null };
// The first and third positions use the same page. The middle page shares
// only the title. The page reference alone cannot identify the live step.
const lessons = [2, 0].map(index => ({ pathId: path, title: assignment.title, index,
  total: 3, assigned: true, done: index === 0 }));
const ref = { kind: 'page', id: page, revision: 'a'.repeat(32), releaseId: null };
const linked = { kind: 'issue', sourceKind: 'page', sourceId: page, id: issue,
  version: 3, title: 'Check the cart location', assigned: 'person', assignee: 'Sam' };
const detail = {
  issue: { id: issue, title: linked.title, state: 'review', version: 3, description: 'Confirm the new position.',
    labels: [], blockedBy: [], blockers: [], priority: 'normal', sources: [ref], assigneeName: 'Sam',
    outcome: { userId: author, agentId: null, summary: 'Moved the cart.', decision: null, evidence: [] } },
  sources: [{ ref, title, url: source, status: 'current' }], evidence: [],
  history: [{ issueId: issue, version: 3, eventId: event, requestId: request, createdAt: when,
    userId: author, action: 'submitted', changes: { state: 'review' }, message: '' }], nextOffset: null,
};
const routes = {
  [api + '/mytasks']: { paths: [assignment], tasks: [], completedToday: 0 },
  [api + '/procedure-tasks']: { tasks: [] },
  [api + '/learning-week?zone=UTC']: { days: Array.from({ length: 7 }, (_, i) =>
    ({ day: '2026-03-0' + (i + 1), lessons: i === 3 ? 2 : 0, submissions: 0 })) },
  [api + '/mastery']: { mastery: {} },
  [api + '/h5p/activities?kind=page&parentId=' + page + '&offset=0']: { activities: [], total: 0 },
  [pathRead]: { path: { id: path, space_id: space, title: assignment.title, assignees: [user],
    items: [{ pageId: page }, { pageId: other }, { pageId: page, note: 'Check the final location.' }] },
    progress: [0, 1].map(item_index => ({ item_index, done: true })) },
  [links]: { backlinks: [], outgoing: [], connections: { more: false, references: [linked] },
    trail: { lessons, superseded: false, workingCopy: false, editionUrl: null } },
  [pageRead]: { page: { id: page, space_id: space, title, updated_at: when, revision: ref.revision, lessons,
    markdown: 'Leave the blue cart by the west window.' } },
  [pageRead + '/mentions']: { mentions: [] },
  [pageRead + '/checkpoints']: { checkpoints: [] },
  [pageRead + '/comments']: { comments: [] },
};

const bundle = await build({
  absWorkingDir: web, bundle: true, write: false, outdir: 'offline', jsx: 'automatic',
  loader: { '.woff2': 'dataurl', '.png': 'empty', '.svg': 'empty' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  stdin: { resolveDir: web, loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client';
    import { createMemoryRouter, RouterProvider } from 'react-router-dom';
    import { useApp } from './src/stores/app';
    import MyLearningView from './src/views/MyLearningView';
    import PageView from './src/views/PageView';
    import WorkView from './src/views/WorkView';
    import './src/index.css';
    const { space, user, pages, base } = window.fixture;
    useApp.setState({ currentSpaceId: space, user: { id: user, name: 'Alex' },
      spaces: [{ id: space, name: 'Library', role: 'viewer', permissions: [] }],
      surfaces: { paths: true }, pages, pagesReady: true });
    const router = createMemoryRouter([
      { path: '/app/space/:spaceId/learning', element: <MyLearningView/> },
      { path: '/app/space/:spaceId/page/:pageId', element: <PageView/> },
      { path: '/app/space/:spaceId/work/:issueId?', element: <WorkView/> },
    ], { initialEntries: [base + '/learning'] });
    window.currentRoute = () => router.state.location;
    createRoot(document.getElementById('root')).render(<RouterProvider router={router}/>);
  ` },
  plugins: [{ name: 'offline', setup(api) {
    api.onResolve({ filter: /^@copilotkit\// }, () => ({ path: 'provider', namespace: 'offline' }));
    api.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
      contents: 'export function useAgentContext() {} export const CopilotKit=null, useCopilotKit=()=>null, useAgent=()=>null',
    }));
  } }],
});
const output = ext => bundle.outputFiles.find(file => file.path.endsWith(ext)).text;
const { css } = await postcss([tailwind({ ...config, content: [web + '/src/**/*.{ts,tsx}'] })])
  .process(output('.css'), { from: undefined });

const browser = await chromium.launch({ executablePath: process.env.SET_BROWSER_EXECUTABLE });
try {
  const tab = await browser.newPage({ offline: true, serviceWorkers: 'block', reducedMotion: 'reduce',
    timezoneId: 'UTC', locale: 'en-US', viewport: { width: 1280, height: 900 } });
  tab.setDefaultTimeout(5000);
  const errors = [];
  tab.on('pageerror', error => errors.push(error.message));
  tab.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await tab.context().route('**/*', route => { errors.push(route.request().url()); return route.abort(); });
  await tab.setContent('<div class="app-shell"><main data-scroll-root id="root" style="height:100vh;overflow:auto"></main></div>');
  await tab.clock.setFixedTime(new Date('2026-03-07T12:00:00Z'));
  await tab.addStyleTag({ content: css });
  await tab.evaluate(data => {
    window.fixture = data;
    window.reads = [];
    window.unexpected = [];
    for (const name of ['localStorage', 'sessionStorage']) {
      const write = () => unexpected.push(name);
      Object.defineProperty(window, name, { value: { getItem: () => null, setItem: write, removeItem: write, clear: write } });
    }
    window.fetch = async (url, options = {}) => {
      reads.push(url);
      const get = options.method === 'GET' && !options.body && Object.hasOwn(data.routes, url);
      const list = options.method === 'POST' && url === data.tools + 'list_issues';
      const read = options.method === 'POST' && url === data.tools + 'read_issue' &&
        JSON.parse(options.body).arguments.issueId === data.issue;
      if (!get && !list && !read) {
        unexpected.push(options.method + ' ' + url);
        throw new Error('Unexpected request');
      }
      if (url === data.offline) throw new TypeError('Offline');
      if (url === data.denied) return Response.json({}, { status: 403 });
      if (get) return Response.json(data.routes[url]);
      return Response.json({ result: list ? { issues: [], nextOffset: null } : data.detail });
    };
  }, { space, user, base, pages: [page, other].map(id => ({ id, title })), tools, issue, detail, routes });
  await tab.addScriptTag({ content: output('.js') });

  const role = (kind, name) => tab.getByRole(kind, { name, exact: true });
  const visible = el => el.waitFor({ state: 'visible' });
  const focused = async el => {
    await visible(el);
    assert.ok(await el.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return node === document.activeElement && rect.bottom > 0 && rect.top < innerHeight;
    }), 'Expected visible focus on ' + el);
  };
  const tabTo = async (el, key = 'Tab') => {
    await visible(el);
    for (let i = 0; i < 10 && !await el.evaluate(node => node === document.activeElement); i++)
      await tab.keyboard.press(key);
    await focused(el);
  };
  const shot = async name => {
    assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll('main,.set-view,[data-reading-page],.issue-layout')]
      .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)), []);
    if (process.env.SET_DESIGN_SCREENSHOTS)
      await tab.screenshot({ path: process.env.SET_DESIGN_SCREENSHOTS + '/' + name + '.png' });
  };
  // Start with confirmed content. Fail its refresh, deny the next explicit
  // retry, then require a new successful read to restore the controls.
  const recheck = async (url, refresh, offline, denied, hidden, lastVersion = []) => {
    const retry = role('button', 'Retry');
    await tab.evaluate(({ url, refresh }) => {
      fixture.offline = url;
      window.dispatchEvent(new Event(refresh));
    }, { url, refresh });
    await visible(tab.getByText(offline));
    for (const el of hidden) assert.equal(await el.count(), 0, String(el));
    for (const el of lastVersion) await visible(el);
    await tab.evaluate(() => { fixture.denied = fixture.offline; fixture.offline = null; });
    await retry.press('Enter');
    await visible(tab.getByText(denied));
    for (const el of [...hidden, ...lastVersion]) assert.equal(await el.count(), 0, String(el));
    await tab.evaluate(() => { fixture.denied = null; });
    await retry.press('Enter');
  };
  const enter = () => tab.keyboard.press('Enter');
  const picker = role('combobox', 'Assignment');
  await visible(picker);
  assert.deepEqual(await tab.evaluate(() => reads.slice().sort()),
    ['/mytasks', '/procedure-tasks', '/mastery', '/learning-week?zone=UTC'].map(url => api + url).sort());
  await picker.selectOption({ label: assignment.title + ' · Live path' });
  await visible(role('button', 'Lesson 3 ' + title));
  await picker.focus();
  for (let i = 1; i <= 3; i++) {
    await tab.keyboard.press('Tab');
    await focused(role('button', 'Lesson ' + i + ' ' + title));
  }
  await enter();
  const work = role('link', linked.title + ' · v3');
  const lesson = role('link', 'Open lesson 3');
  await visible(work);
  await visible(tab.getByRole('status').filter({ hasText: 'Current Work source' }));
  assert.equal(await work.getAttribute('href'), base + '/work/' + issue);
  assert.deepEqual(await tab.evaluate(() => reads.slice(4)), [pathRead, links, tools + 'read_issue']);
  await shot('lesson-sources');
  await recheck(links, 'set:memory-updated', /You’re offline. Reconnect and try again/, /Page links unavailable/,
    [lesson, work]);
  await visible(work);
  await recheck(tools + 'read_issue', 'set:issue-updated', /You’re offline. Reconnect and try again/,
    /Work reference unavailable/, [work]);
  await visible(work);
  await role('button', 'Lesson 3 ' + title).focus();
  await tabTo(lesson);
  await enter();

  const checkLesson = async () => {
    await focused(role('region', 'Learning path'));
    assert.equal(await tab.evaluate(() => currentRoute().pathname + currentRoute().search), target);
    await visible(tab.getByText('Check the final location.'));
    await visible(tab.getByText('Leave the blue cart by the west window.'));
    await visible(tab.getByText('Step 3 of 3'));
    await visible(tab.getByText('2/3 complete'));
    await visible(role('button', 'Mark complete'));
  };
  await checkLesson();
  const open = tab.getByRole('link', { name: /Check the cart location.*Open issue/ });
  await tabTo(open);
  await enter();
  await focused(role('heading', linked.title));
  assert.equal(await tab.evaluate(() => currentRoute().pathname), base + '/work/' + issue);
  assert.deepEqual(await tab.evaluate(() => currentRoute().state), { fromSource: {
    space, user, pageId: page, lesson: { pathId: path, index: 2 },
  } });
  const receipt = role('button', 'View receipt');
  const entry = tab.locator('summary').filter({ hasText: 'Version 3 · Receipt' });
  const back = role('link', 'Back to lesson 3');
  await visible(receipt);
  await visible(back);
  assert.equal(await role('button', 'Accept result').count(), 0);
  await tab.setViewportSize({ width: 320, height: 740 });
  await recheck(tools + 'read_issue', 'set:issue-updated', /You’re offline. Showing the last version/,
    /This issue is unavailable to this account/, [receipt, back], [tab.getByText(linked.title), entry]);
  await focused(role('heading', linked.title));
  await visible(tab.getByText('In review', { exact: true }));
  await tab.keyboard.press('Tab');
  await focused(receipt);
  await enter();
  await focused(entry);
  const details = tab.locator('details[open]').filter({ has: entry });
  await visible(details.getByText('Event ' + event));
  await visible(details.getByText('Request ' + request));
  await shot('work-receipt');
  await tabTo(back, 'Shift+Tab');
  await enter();
  await checkLesson();
  await shot('lesson-return');
  assert.equal(await tab.evaluate(url => reads.filter(r => r === url).length, pageRead), 2);
  await recheck(pageRead, 'set:space-meta-changed', /You’re offline. Reconnect to check this page/,
    /This account can’t access the page/, [role('document', 'Page content'), open, role('button', 'Mark complete')]);
  await checkLesson();
  await visible(open);
  const log = await tab.evaluate(() => ({ reads, unexpected }));
  assert.equal(log.reads.filter(url => url === api + '/procedure-tasks').length, 1);
  assert.equal(log.reads.filter(url => url === api + '/mytasks').length, 1);
  assert.deepEqual(log.unexpected, []);
  assert.deepEqual(errors, []);
  console.log('PASS · My learning → live step 3 → Work v3 receipt → same page and step · offline, 403, retry, no API or Web Storage writes');
} finally {
  await browser.close();
}
