// Synthetic offline fixture. Run with Node 22, the web dependencies and
// Playwright for Node (set SET_BROWSER_EXECUTABLE for a local Chromium).
// No server, URL, account, persistent browser profile or database.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import config from '../tailwind.config.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
const id = n => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [space, pageId, path, issue, edition, release, parent, event, request, member] =
  Array.from({ length: 10 }, (_, i) => id(i + 1));
const base = '/app/space/' + space;
const source = base + '/page/' + pageId;
const reviewPath = id(16);
const course = base + '/paths?path=' + reviewPath + '&edition=' + edition;
const approvedPath = id(17), approvedEdition = id(18), approvedRelease = id(19);
const approved = base + '/paths?path=' + approvedPath + '&edition=' + approvedEdition;
const editionRead = '/v1/spaces/' + space + '/courses/' + approvedPath + '/editions/' + approvedEdition;
const when = '2026-03-04T12:00:00Z';
const title = 'Returns desk handover';
const lesson = { pathId: path, title: 'Closing the library', total: 3, assigned: true, done: false };
const page = {
  id: pageId, space_id: space, title, parent_id: parent, updated_at: when, revision: 'a'.repeat(32),
  markdown: '## Before closing\n\nMove the **blue** cart to the returns desk.\n\n' +
    'Keep the aisle clear. Use the lower shelf for oversized books and the top shelf for new returns.\n\n' +
    '## Check each return\n\n' +
    'Scan the barcode inside the cover. Wait for the title to appear before you put the book on the cart.\n\n' +
    'If the cover has no barcode, set the book aside for the morning team. Leave a slip with the shelf number.\n\n' +
    '### Books on hold\n\n' +
    'Keep reserved books separate from the shelving queue. Print the hold slip and tuck it inside the front cover.\n\n' +
    '### Interlibrary loans\n\n' +
    'Match each title to the packing list. Put loans in the courier bin with their return labels facing up.\n\n' +
    '## Record the handover\n\n' +
    'Check the book drop once more. Count unprocessed returns and leave the total in the desk log.\n\n' +
    'Note any missing labels and list the items that still need a manual check.\n\n' +
    '## Last check\n\nLeave the blue cart by the window.',
  activeReleaseId: approvedRelease,
};
const ref = { id: pageId, kind: 'page', revision: 'b'.repeat(32), releaseId: approvedRelease };
const linked = { kind: 'issue', sourceKind: 'page', sourceId: pageId, id: issue, title: 'Check the cart location',
  version: 3, assigned: 'person', assignee: 'Sam' };
const links = {
  backlinks: [], outgoing: [],
  connections: { references: [linked, { ...linked, id: id(12), sourceId: parent, title: 'Unrelated issue' }], more: false },
  trail: { research: null, superseded: false, workingCopy: false, editionUrl: approved,
    uses: { more: false, releases: [{ pathId: reviewPath, editionId: edition, releaseId: release,
      title: 'Evening returns', current: true, changed: false, number: 2, observationVersion: 4 }] } },
};
const detail = {
  issue: { id: issue, version: 3, title: linked.title, state: 'review', description: 'Confirm the new position.',
    sources: [ref], labels: [], blockedBy: [], blockers: [], priority: 'normal', assigneeName: 'Sam',
    outcome: { userId: id(11), agentId: null, summary: 'Moved the cart to the window.', decision: null, evidence: [] } },
  sources: [{ ref, title, status: 'current', url: approved }], evidence: [],
  history: [{ issueId: issue, eventId: event, requestId: request, version: 3, createdAt: when, action: 'submitted',
    changes: { state: 'review' }, userId: id(11), message: '' }], nextOffset: null,
};
const routes = {
  ['/spaces/' + space + '/collections']: { collections: [] },
  ['/pages/' + pageId]: { page },
  ['/pages/' + pageId + '/backlinks?references=1']: links,
  ['/pages/' + pageId + '/checkpoints']: { checkpoints: [] },
  ['/pages/' + pageId + '/mentions']: { mentions: [] },
  ['/pages/' + pageId + '/comments']: { comments: [] },
  ['/paths/' + path]: { path: { id: path, space_id: space, title: lesson.title,
    items: [{ pageId }, { pageId: parent }, { pageId, note: 'Check the final location.' }] }, progress: [] },
  ['/v1/spaces/' + space + '/courses/' + reviewPath + '/editions/' + edition]: {
    edition: { id: edition, number: 2, procedureState: 'current', receipts: [],
      snapshot: { title: 'Evening returns', lessons: [{ pageId: parent, title, markdown: 'Follow the closing checklist.' }] } } },
  [editionRead]: { edition: { id: approvedEdition, number: 4, procedureState: 'current', assignment: null, receipts: [],
    snapshot: { title: 'Closing both branches', description: '', lessons: [
      { pageId, title, markdown: page.markdown },
      { pageId: id(13), title, markdown: 'At East branch, use the green cart.' },
      { pageId, title, markdown: page.markdown },
    ] } } },
};
const fixture = {
  routes, detail, space, member, pageId, issue, base,
  pages: [{ id: parent, title: 'West branch' }, { id: pageId, title, parent_id: parent, updated_at: when },
    { id: id(13), title, parent_id: id(14) }, { id: id(14), title: 'East branch' }],
};

// Render only the existing views used here. No app boot, login, socket or provider.
const entry = `
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { useApp } from './src/stores/app';
import { PagesList } from './src/views/ListsView';
import PageView from './src/views/PageView';
import WorkView from './src/views/WorkView';
import PathsView from './src/views/PathsView';
import './src/index.css';
const { space, base, member, pages } = window.fixture;
window.app = useApp;
useApp.setState({ currentSpaceId: space, user: { id: member, name: 'Alex' },
  spaces: [{ id: space, name: 'Library', role: 'viewer', permissions: [] }],
  surfaces: { paths: true }, pages, pagesReady: true });
const router = window.router = createMemoryRouter([
  {path:'/app/space/:spaceId/pages', element:<PagesList/>},
  {path:'/app/space/:spaceId/page/:pageId', element:<PageView/>},
  {path:'/app/space/:spaceId/work/:issueId?', element:<WorkView/>},
  {path:'/app/space/:spaceId/paths', element:<PathsView/>},
], { initialEntries: [base+'/pages'] });
createRoot(document.getElementById('root')).render(<RouterProvider router={router}/>);
`;
const output = await build({
  absWorkingDir: root, bundle: true, write: false, outdir: 'offline', jsx: 'automatic',
  loader: { '.woff2': 'dataurl', '.png': 'empty', '.svg': 'empty' },
  stdin: { contents: entry, resolveDir: root, loader: 'tsx' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  plugins: [{ name: 'no-provider', setup(api) {
    api.onResolve({ filter: /\/(MemoryLinks|H5PCollection)$/ }, () => ({ path: 'optional', namespace: 'offline' }));
    api.onResolve({ filter: /^@copilotkit\// }, () => ({ path: 'provider', namespace: 'offline' }));
    api.onLoad({ filter: /.*/, namespace: 'offline' }, ({path}) => ({
      contents: path === 'optional' ? 'export default () => null' : 'export function useAgentContext() {} export const CopilotKit=null, useCopilotKit=()=>null, useAgent=()=>null',
    }));
  } }],
});
const get = ext => output.outputFiles.find(file => file.path.endsWith(ext)).text;
const { css } = await postcss([tailwind({ ...config, content: [
  root + 'src/views/{PageView,ListsView,WorkView,PathsView}.tsx', root + 'src/components/{Page*,ProcedureUses,Path*,ListFilter,ReadingPreferences,LessonMeter,TrainingPreview,KnowledgeTags,Editor*}.tsx', root + 'src/work/*.tsx',
] })]).process(get('.css'), { from: undefined });
const font = readFileSync(root + 'node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2', 'base64');
const browser = await chromium.launch({ executablePath: process.env.SET_BROWSER_EXECUTABLE });
const errors = [];
try {
  const tab = await browser.newPage({ offline: true, reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'UTC',
    viewport: { width: 1320, height: 820 }, serviceWorkers: 'block' });
  tab.setDefaultTimeout(4000);
  tab.on('pageerror', error => errors.push(error.message));
  tab.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await tab.route('**/*', route => { errors.push(route.request().url()); return route.abort(); });
  await tab.setContent('<title>SET · Synthetic offline fixture</title><div class="app-shell">' +
    '<div style="font-size:12px;text-align:center;line-height:24px">Synthetic offline fixture</div>' +
    '<main data-scroll-root id="root" style="overflow:auto;height:calc(100% - 24px)"></main></div>');
  await tab.clock.setFixedTime(new Date('2026-03-05T12:00:00Z'));
  await tab.addStyleTag({ content: css + '\n@font-face{font-family:"DM Sans Variable";font-weight:100 900;src:url(data:font/woff2;base64,' + font + ')}' });
  await tab.evaluate(data => {
    const { space, issue, member } = data;
    window.fixture = data;
    window.unexpected = [];
    for (const key of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, key, { value: {
        getItem: k => k.startsWith('set_recent:') ? 'paused' : null,
        setItem: k => unexpected.push(k), removeItem: k => unexpected.push(k),
      } });
    }
    window.fetch = async (url, options) => {
      const path = url.slice(4);
      if (options.method === 'GET' && url.startsWith('/api/')) {
        if (path === '/pages/' + data.pageId && data.pageDown) throw new TypeError('Offline');
        if (path === '/pages/' + data.pageId && data.access) return Response.json({}, { status: data.access });
        if (path.endsWith('backlinks?references=1') && data.linksDown) throw new TypeError('Offline');
        if (path.includes('/editions/') && data.editionDown) throw new TypeError('Offline');
        if (path.startsWith('/spaces/' + space + '/h5p/activities?')) return Response.json({ activities: [], total: 0 });
        if (data.routes[path]) return Response.json(data.routes[path]);
      }
      if (options.method === 'POST' && path.startsWith('/v1/spaces/' + space + '/tools/')) {
        const op = path.split('/').at(-1);
        if (op === 'list_issues') return Response.json({ result: { issues: [], nextOffset: null } });
        if (op === 'issue_assignees') return Response.json({ result: { people: [{ id: member }], agents: [] } });
        if (op === 'read_issue' && JSON.parse(options.body).arguments.issueId === issue) {
          if (data.workDown) throw new TypeError('Offline');
          if (data.denied) return Response.json({}, { status: 403 });
          return Response.json({ result: data.detail });
        }
      }
      unexpected.push(options.method + ' ' + path);
      throw new Error('Unexpected request');
    };
  }, fixture);
  await tab.addScriptTag({ content: get('.js') });
  const role = (kind, name) => tab.getByRole(kind, { name, exact: typeof name === 'string' });
  const visible = element => element.waitFor({ state: 'visible' });
  const enter = element => element.press('Enter');
  const link = name => role('link', name);
  const button = name => role('button', name);
  const summary = text => tab.locator('summary').filter({ hasText: text });
  const press = key => tab.keyboard.press(key);
  const focused = async element => {
    await visible(element);
    assert.ok(await element.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return el === document.activeElement && rect.bottom > 24 && rect.top < innerHeight;
    }), 'Expected visible focus on ' + element);
  };
  const tabTo = async (element, key = 'Tab') => {
    await visible(element);
    for (let i = 0; i < 10 && !await element.evaluate(el => el === document.activeElement); i++) await press(key);
    await focused(element);
  };
  const checkWidth = async () => assert.deepEqual(await tab.evaluate(() =>
    [...document.querySelectorAll('main,.set-view,[data-reading-page],.issue-layout,nav')]
      .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)), []);
  const shot = async name => {
    await checkWidth();
    if (process.env.SET_DESIGN_SCREENSHOTS) await tab.screenshot({ path: process.env.SET_DESIGN_SCREENSHOTS + '/' + name + '.png' });
  };
  const filter = role('searchbox', 'Filter pages');
  await filter.fill('West archives');
  await visible(tab.getByText('No matching pages.'));
  await filter.fill('West returns');
  await role('combobox', 'Sort pages').selectOption('title');
  assert.equal(await link(title).count(), 1);
  await shot('pages');
  await tabTo(link(title));
  await press('Enter');
  await focused(role('heading', title));
  assert.equal(await tab.evaluate(() => router.state.location.pathname), source);
  await visible(role('document', 'Page content'));
  await visible(link(/Open issue/));
  assert.equal(await tab.getByText('Unrelated issue').count(), 0);
  await shot('source');
  await tabTo(button('Find in page'), 'Shift+Tab');
  await press('Enter');
  const find = role('searchbox', 'Find in page');
  await find.fill('blue cart');
  await visible(tab.getByText('1 of 2', { exact: true }));
  await enter(find);
  await visible(tab.getByText('2 of 2', { exact: true }));
  assert.ok(await tab.locator('[data-reading-page]').evaluate(el => el.scrollTop > 100));
  assert.equal(await tab.evaluate(() => [...CSS.highlights.get('set-page-match')][0].toString()), 'blue cart');
  await shot('find');
  await find.press('Escape');
  await tab.waitForFunction(() => document.activeElement.textContent.includes('Find in page') && document.activeElement.tagName === 'BUTTON');
  await tabTo(button('Back to top'), 'Shift+Tab');
  await press('Enter');
  // The first visit starts on a managed page. No live step or citation
  // identifies the position. Use real keyboard focus through the return.
  const openApproved = link('Open approved edition');
  await tabTo(openApproved);
  assert.equal(await openApproved.getAttribute('href'), approved);
  await press('Enter');
  const choose = role('navigation', 'Lessons from this page');
  await focused(choose);
  await visible(tab.getByText('Edition 4 · Current procedure.'));
  assert.equal(await link('Open issue in Work').count(), 0);
  await press('Tab');
  await focused(link('Lesson 1 of 3'));
  await press('Tab');
  await focused(link('Lesson 3 of 3'));
  assert.equal(await link('Lesson 2 of 3').count(), 0);
  await shot('choose');
  await press('Enter');
  const third = role('heading', 'Lesson 3 of 3 · ' + title);
  await focused(third);
  await press('Shift+Tab');
  await focused(link('Lesson 3 of 3'));
  await press('Enter');
  await focused(third);
  const work = link('Open issue in Work');
  await tabTo(work);
  assert.equal(await work.getAttribute('href'), base + '/work/' + issue);
  assert.equal(await button(/Acknowledge|Mark complete/).count(), 0);
  await shot('approved');
  await press('Enter');
  await focused(role('heading', linked.title));
  await visible(tab.getByText('Approved release · Current'));
  assert.deepEqual(await tab.evaluate(() => router.state.location.state), { fromSource: {
    space, user: member, pageId, approved: { pathId: approvedPath, editionId: approvedEdition,
      releaseId: approvedRelease, issueId: issue, index: 2 },
  } });
  assert.equal(await button(/Accept result|Request changes/).count(), 0);
  await press('Tab');
  await focused(button('View receipt'));
  await press('Enter');
  await focused(summary('Version 3'));
  await visible(tab.getByText('Event ' + event));
  await shot('receipt');
  const backToLesson = link('Back to lesson 3');
  await tabTo(backToLesson, 'Shift+Tab');
  assert.equal(await backToLesson.getAttribute('href'), approved);
  await press('Enter');
  await focused(third);
  const backToSource = link('Back to source');
  await tabTo(backToSource, 'Shift+Tab');
  assert.equal(await backToSource.getAttribute('href'), source);
  await press('Enter');
  await focused(role('heading', title));
  assert.equal(await tab.evaluate(() => router.state.location.pathname), source);

  // Stale history must not pick a different occurrence or survive a change
  // of member. Replacing the release must also remove the Work shortcut.
  await enter(openApproved);
  await enter(link('Lesson 3 of 3'));
  await focused(third);
  const origin = await tab.evaluate(() => router.state.location.state.fromSource);
  const revisit = fromSource => tab.evaluate(({ approved, fromSource }) => {
    router.navigate(approved, { state: { fromSource } });
  }, { approved, fromSource });
  await revisit({ ...origin, approved: { ...origin.approved, index: 1 } });
  await visible(tab.getByText('This lesson no longer matches the source page.'));
  assert.equal(await work.count(), 0);
  await revisit({ ...origin, user: id(20) });
  await visible(link('Back to My Tasks'));
  assert.equal(await backToSource.count(), 0);
  assert.equal(await work.count(), 0);
  await revisit(origin);
  await visible(work);
  await tab.evaluate(({ editionRead, pathId }) => {
    fixture.routes[editionRead].edition.procedureState = 'superseded';
    window.dispatchEvent(new CustomEvent('set:remote-page-update', { detail: { pathId } }));
  }, { editionRead, pathId: approvedPath });
  await visible(tab.getByText(/This edition is no longer current/));
  assert.equal(await work.count(), 0);
  assert.equal(await role('article').count(), 0);
  await enter(backToSource);

  // A citation opens the cited edition only. Reuse the page as a live
  // lesson for the separate progress and stale-step checks.
  await visible(link(/Cited by Evening returns.*Current procedure · Edition 2/));
  assert.equal(await link(/Evening returns/).getAttribute('href'), course);
  await enter(link(/Evening returns/));
  await visible(tab.getByText('Follow the closing checklist.'));
  assert.equal(await work.count(), 0);
  assert.equal(await button(/Acknowledge/).count(), 0);
  await tab.evaluate(({ source, lesson }) => {
    const page = fixture.routes['/pages/' + fixture.pageId].page;
    page.activeReleaseId = null;
    page.lessons = [{ ...lesson, index: 0 }, { ...lesson, index: 2 }];
    fixture.routes['/pages/' + fixture.pageId + '/backlinks?references=1'].trail.editionUrl = null;
    fixture.detail.sources[0].ref.releaseId = null;
    fixture.detail.sources[0].url = source;
  }, { source, lesson });
  await enter(link('Back to source'));
  await enter(summary('Choose a lesson'));
  const step = link(/Step 3 of 3/);
  const target = source + '?path=' + path + '&step=2';
  assert.equal(await step.getAttribute('href'), target);
  await enter(step);
  await visible(button('Mark complete'));
  await visible(tab.getByText('Check the final location.'));
  await shot('lesson');
  await enter(link(/Open issue/));
  await visible(button('View receipt'));
  assert.equal(await button('Accept result').count(), 0);
  assert.equal(await link('Back to lesson 3').getAttribute('href'), target);
  await shot('work');
  await enter(button('View receipt'));
  await visible(tab.getByText('Event ' + event));
  assert.ok(await summary('Version 3').evaluate(el => el === document.activeElement));
  await enter(link('Back to lesson 3'));
  await visible(button('Mark complete'));
  await tab.evaluate(({ path, parent }) => {
    fixture.routes['/paths/' + path].path.items[2].pageId = parent;
    window.dispatchEvent(new Event('set:training-changed'));
  }, { path, parent });
  await visible(tab.getByText(/This step no longer matches/));
  assert.equal(await button('Mark complete').count(), 0);
  await tab.evaluate(path => {
    fixture.routes['/paths/' + path].path.items[2].pageId = fixture.pageId;
    window.dispatchEvent(new Event('set:training-changed'));
  }, path);
  await visible(button('Mark complete'));
  await enter(link('Back to page'));
  await visible(step);
  assert.ok(await step.evaluate(el => el === document.activeElement));
  await enter(link('Back to Pages'));
  await visible(filter);
  assert.equal(await filter.inputValue(), 'West returns');
  assert.equal(await role('combobox', 'Sort pages').inputValue(), 'title');
  assert.ok(await link(title).evaluate(el => el === document.activeElement));

  await tab.setViewportSize({ width: 320, height: 740 });
  // Narrow viewport. With one matching position there is no chooser.
  await tab.evaluate(({ approved, approvedRelease, editionRead, parent }) => {
    document.documentElement.classList.add('light');
    fixture.linksDown = true;
    const page = fixture.routes['/pages/' + fixture.pageId].page;
    delete page.lessons;
    page.activeReleaseId = approvedRelease;
    fixture.routes['/pages/' + fixture.pageId + '/backlinks?references=1'].trail.editionUrl = approved;
    const edition = fixture.routes[editionRead].edition;
    edition.procedureState = 'current';
    edition.snapshot.lessons[0].pageId = parent;
    fixture.detail.sources[0].ref.releaseId = approvedRelease;
    fixture.detail.sources[0].url = approved;
  }, { approved, approvedRelease, editionRead, parent });
  await enter(link(title));
  await visible(button('Retry links'));
  await visible(tab.getByText(/You’re offline. Reconnect to check page links/));
  assert.equal(await link(/Open issue/).count(), 0);
  await tab.evaluate(() => { fixture.linksDown = false; });
  await enter(button('Retry links'));
  await visible(link(/Open issue/));
  await shot('narrow');
  await enter(button('Find in page'));
  await find.fill('[missing]');
  await visible(tab.getByText('No matches', { exact: true }));
  await checkWidth();
  await find.press('Escape');
  await tab.evaluate(() => { fixture.editionDown = true; });
  await enter(openApproved);
  await visible(tab.getByText(/You’re offline. Reconnect to check this edition/));
  await focused(role('alert'));
  assert.equal(await work.count(), 0);
  assert.equal(await tab.getByText(/Current procedure/).count(), 0);
  await shot('edition-offline');
  await tab.evaluate(() => { fixture.editionDown = false; });
  await press('Tab');
  await focused(button('Retry'));
  await press('Enter');
  await focused(third);
  assert.equal(await choose.count(), 0);
  await shot('approved-narrow');
  await press('Tab');
  await focused(work);
  // A reissue can reuse the edition. Neither that release nor another
  // page with the same title can stand in for this page's source.
  await tab.evaluate(({ release, otherPage }) => {
    const [source] = fixture.detail.sources;
    fixture.detail.sources = [
      { ...source, ref: { ...source.ref, releaseId: release } },
      { ...source, ref: { ...source.ref, id: otherPage } },
    ];
  }, { release: id(21), otherPage: id(13) });
  await press('Enter');
  await focused(role('heading', linked.title));
  assert.equal(await backToLesson.count(), 0);
  await tab.evaluate(({ approvedRelease }) => {
    const [source] = fixture.detail.sources;
    fixture.detail.sources = [{ ...source, ref: { ...source.ref, releaseId: approvedRelease } }];
    window.dispatchEvent(new Event('set:issue-updated'));
  }, { approvedRelease });
  await visible(backToLesson);
  await checkWidth();
  await enter(link(title));
  await focused(third);
  await enter(work);
  await visible(backToLesson);
  await tab.evaluate(() => app.setState({ spaces: [{ id: fixture.space, role: 'editor' }] }));
  await visible(button('Accept result'));
  await shot('review');
  await enter(button('Accept result'));
  const review = role('dialog', 'Accept result');
  await review.locator('textarea').fill('Checked the original instructions.');
  await tab.evaluate(({ course, current }) => {
    const item = fixture.detail.sources[0];
    Object.assign(item, { status: 'changed', latest: { ...item.ref, releaseId: current }, url: course });
    window.dispatchEvent(new Event('set:issue-updated'));
  }, { course, current: release });
  await visible(review.getByText(/Acceptance requires/));
  assert.ok(await review.locator('button.set-btn-primary').isDisabled());
  await tab.keyboard.press('Escape');
  await visible(tab.getByText(/Release replaced/));
  assert.equal(await link(/Open current version/).getAttribute('href'), course);
  assert.equal(await link(/Back to source|Back to lesson/).count(), 0);
  await shot('replaced');
  assert.ok(await button('Accept result').isDisabled());
  assert.ok(await button('Request changes').isEnabled());
  await tab.evaluate(() => {
    const item = fixture.detail.sources[0];
    fixture.detail.sources = [{ ref: item.ref, status: 'unavailable' }];
    fixture.detail.history[0].issueId = fixture.pageId;
    fixture.detail.issue.outcome.userId = fixture.member;
    window.dispatchEvent(new Event('set:issue-updated'));
  });
  await visible(tab.getByText('Source unavailable', { exact: true }));
  assert.equal(await link(/Open current version/).count(), 0);
  assert.equal(await button('View receipt').count(), 0);
  assert.equal(await button('Accept result').count(), 0);
  await tab.evaluate(() => { fixture.workDown = true; window.dispatchEvent(new Event('set:issue-updated')); });
  await visible(button('Retry'));
  await visible(tab.getByText(/You’re offline. Showing the last version/));
  assert.equal(await button('View receipt').count(), 0);
  await tab.evaluate(() => { fixture.workDown = false; fixture.denied = true; });
  await enter(button('Retry'));
  await visible(tab.getByText(/unavailable to this account/));
  assert.equal(await tab.getByText(linked.title).count(), 0);
  await tab.evaluate(() => {
    app.setState({ spaces: [{ id: fixture.space, role: 'viewer' }] });
    router.navigate(fixture.base + '/page/' + fixture.pageId);
  });
  await visible(role('document', 'Page content'));
  await tab.evaluate(() => {
    const links = fixture.routes['/pages/' + fixture.pageId + '/backlinks?references=1'];
    links.connections.references = [];
    links.trail.uses.releases[0].current = false;
    window.dispatchEvent(new Event('set:memory-updated'));
  });
  await visible(link(/Superseded edition 2/));
  assert.equal(await link(/Open issue/).count(), 0);
  await tab.evaluate(() => {
    fixture.pageDown = true;
    window.dispatchEvent(new Event('set:space-meta-changed'));
  });
  await visible(tab.getByText(/You’re offline. Reconnect to check this page/));
  assert.equal(await role('document', 'Page content').count(), 0);
  await tab.evaluate(() => { fixture.pageDown = false; });
  await enter(button('Retry'));
  await visible(role('document', 'Page content'));
  await tab.evaluate(() => {
    fixture.access = 403;
    window.dispatchEvent(new CustomEvent('set:remote-page-update', { detail: { pageId: fixture.pageId } }));
  });
  await visible(button('Retry'));
  assert.equal(await role('document', 'Page content').count(), 0);
  assert.equal(await link(/Open issue/).count(), 0);
  await tab.evaluate(() => { fixture.access = 0; fixture.routes['/pages/' + fixture.pageId].page.superseded = true; });
  await enter(button('Retry'));
  await visible(tab.getByText(/This page is superseded/));
  assert.equal(await summary('Choose a lesson').count(), 0);
  await tab.evaluate(url => {
    fixture.routes['/pages/' + fixture.pageId].page.superseded = false;
    app.setState({ surfaces: { paths: false } });
    router.navigate(url);
    window.dispatchEvent(new Event('set:training-changed'));
  }, target);
  await tab.getByText(/This page is superseded/).waitFor({ state: 'hidden' });
  assert.equal(await button('Mark complete').count(), 0);
  assert.equal(await link(/Superseded edition/).count(), 0);
  assert.deepEqual(await tab.evaluate(() => unexpected), []);
  assert.deepEqual(errors, []);
  console.log('PASS · Synthetic offline fixture · Pages → approved lesson 3 of 3 → Work v3 receipt → lesson 3 → source · keyboard, live steps, changes, offline retry and denial');
} catch (error) {
  const [tab] = browser.contexts()[0].pages();
  console.error(errors, await tab.evaluate(() => [window.unexpected, document.body.innerText.slice(0, 1000)]));
  throw error;
} finally {
  await browser.close();
}
