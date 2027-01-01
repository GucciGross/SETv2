// Node 22, web dependencies and local Playwright. No app server, login or persistent profile.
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
const [space, user, path, edition, release, page, other, live, issue, text, fixed] =
  Array.from({ length: 11 }, (_, i) => id(i + 1));
const base = '/app/space/' + space;
const api = '/spaces/' + space;
const approved = base + '/paths?path=' + path + '&edition=' + edition;
const editionRead = '/v1' + api + '/courses/' + path + '/editions/' + edition;
const assignedAt = '2026-03-04T12:00:00Z';
const title = 'Returns desk handover';
const task = { pathId: path, editionId: edition, releaseId: release, title: 'Closing both branches',
  active: true, lessonCount: 3, lessonsDone: 2, assignedAt, checks: [] };
const lessons = [page, id(18), page].map(pageId => ({ pageId, title, markdown: 'Check the cart location.' }));
const assignment = { id: live, title: 'Morning shift', total: 3, done: 1, nextPageId: other,
  nextIndex: 2, nextPageTitle: title, due_date: null };
const links = { trail: { editionUrl: approved, workingCopy: false, superseded: false, lessons: [] },
  connections: { more: false, references: [{ kind: 'issue', id: issue, version: 3, title: 'Check the cart',
    sourceKind: 'page', sourceId: page, assigned: null, assignee: null }] } };
const detail = { issue: { id: issue, title: 'Check the cart', version: 3 }, evidence: [], sources: [
  { ref: { kind: 'page', id: page, revision: 'a'.repeat(32), releaseId: release }, status: 'current', url: approved }] };
const routes = {
  [api + '/mytasks']: { tasks: [], completedToday: 0, paths: [assignment],
    started: [{ ...assignment, id: id(12), title: 'Voluntary course' }],
    editionAssignments: [{ pathId: text, editionId: fixed, title: 'Desk guide', number: 2, total: 2,
      done: 2, nextIndex: null, nextPageTitle: null, assignedAt }] },
  [api + '/procedure-tasks']: { tasks: [task, { ...task, releaseId: id(13), title: 'Closed release', active: false }] },
  [api + '/learning-week?zone=UTC']: { days: Array.from({ length: 7 }, (_, i) =>
    ({ day: '2026-03-0' + (i + 1), lessons: i === 3 ? 2 : 0, submissions: 0 })) },
  [api + '/mastery']: { mastery: { [page]: { source: 'procedure', state: 'learning',
    signals: { procedure: { assigned: true, releaseId: release, number: 4 } } } } },
  [editionRead]: { edition: { id: edition, number: 4, procedureState: 'current', assignment: null, receipts: [],
    snapshot: { title: task.title, lessons } }, currentAssignment: { releaseId: release, assignedAt } },
  ['/v1' + api + '/courses/' + text + '/editions/' + fixed]: { edition: { id: fixed, number: 2,
    assignment: { assignedAt }, receipts: [0, 1].map(index => ({ index, completedAt: assignedAt })),
    snapshot: { title: 'Desk guide', lessons: [{ pageId: id(14), title: 'Original desk location', markdown: 'Use the desk.' },
      { pageId: other, title: 'Earlier handover', markdown: 'Use the lower shelf.' }] } } },
  ['/paths/' + live]: { path: { id: live, space_id: space, title: assignment.title,
    assignees: [user], items: [{ pageId: other }, { pageId: id(15) }, { pageId: other }] }, progress: [{ item_index: 0, done: true }] },
  ['/pages/' + page + '/backlinks?references=1']: links,
  ['/pages/' + id(18) + '/backlinks?references=1']: { trail: links.trail, connections: { more: false, references: [] } },
  ['/pages/' + other + '/backlinks?references=1']: { trail: { editionUrl: null, superseded: false, workingCopy: false,
    lessons: [0, 2].map(index => ({ pathId: live, title: assignment.title, index, total: 3, assigned: true, done: index === 0 })) },
    connections: { more: false, references: [] } },
};
const bundle = await build({
  absWorkingDir: root, bundle: true, write: false, outdir: 'offline', jsx: 'automatic',
  loader: { '.woff2': 'dataurl', '.png': 'empty', '.svg': 'empty' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  stdin: { resolveDir: root, loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client';
    import { createMemoryRouter, RouterProvider } from 'react-router-dom';
    import { useApp } from './src/stores/app';
    import MyLearningView from './src/views/MyLearningView';
    import PathsView from './src/views/PathsView';
    import './src/index.css';
    const { space, user, pages, base } = window.fixture;
    window.app = useApp;
    useApp.setState({ currentSpaceId: space, user: { id: user, name: 'Alex' },
      spaces: [{ id: space, name: 'Library', role: 'viewer', permissions: [] }],
      surfaces: { paths: true }, pages, pagesReady: true });
    const router = window.router = createMemoryRouter([
      {path:'/app/space/:spaceId/learning', element:<MyLearningView/>},
      {path:'/app/space/:spaceId/paths', element:<PathsView/>},
    ], { initialEntries: [base + '/learning'] });
    createRoot(document.getElementById('root')).render(<RouterProvider router={router}/>);
  ` },
});
const output = ext => bundle.outputFiles.find(file => file.path.endsWith(ext)).text;
const { css } = await postcss([tailwind({ ...config, content: [
  root + 'src/views/{MyLearningView,PathsView}.tsx', root + 'src/components/{LearningReview,StudyWeek,PathEditions,BotCustomizer}.tsx',
] })]).process(output('.css'), { from: undefined });
const font = readFileSync(root + 'node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2', 'base64');
const browser = await chromium.launch({ executablePath: process.env.SET_BROWSER_EXECUTABLE });
const errors = [];
try {
  const tab = await browser.newPage({ offline: true, reducedMotion: 'reduce', timezoneId: 'UTC', locale: 'en-US',
    viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  tab.setDefaultTimeout(4000);
  tab.on('pageerror', error => errors.push(error.message));
  tab.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await tab.route('**/*', route => { errors.push(route.request().url()); return route.abort(); });
  await tab.setContent('<title>SET · Synthetic offline fixture</title><div class="app-shell">' +
    '<div style="text-align:center;font-size:12px;line-height:24px">Synthetic offline fixture</div>' +
    '<main data-scroll-root id="root" style="overflow:auto;height:calc(100% - 24px)"></main></div>');
  await tab.clock.setFixedTime(new Date('2026-03-07T12:00:00Z'));
  await tab.addStyleTag({ content: css + '\n@font-face{font-family:"DM Sans Variable";font-weight:100 900;src:url(data:font/woff2;base64,' + font + ')}' });
  await tab.evaluate(data => {
    window.fixture = data;
    window.unexpected = [];
    window.reads = [];
    for (const key of ['localStorage', 'sessionStorage']) Object.defineProperty(window, key, { value: {
      getItem: () => null, setItem: k => unexpected.push(k), removeItem: k => unexpected.push(k),
    } });
    window.fetch = async (url, options) => {
      const path = url.slice(4);
      reads.push(path);
      if (options.method === 'GET' && url.startsWith('/api/') && data.routes[path]) {
        if (path.endsWith('/backlinks?references=1') && data.linksDown) throw new TypeError('Offline');
        return Response.json(data.routes[path]);
      }
      if (options.method === 'POST' && url === '/api/v1' + data.api + '/tools/read_issue' &&
        JSON.parse(options.body).arguments.issueId === data.issue) {
        if (data.holdWork) await new Promise(resolve => { window.finishWork = resolve; });
        if (data.denied) return Response.json({}, { status: 403 });
        if (data.workDown) throw new TypeError('Offline');
        return Response.json({ result: data.detail });
      }
      unexpected.push(options.method + ' ' + url);
      throw new Error('Unexpected request');
    };
  }, { space, user, base, api, issue, routes, detail, pages: [page, id(18), other].map(id => ({ id, title })) });
  await tab.addScriptTag({ content: output('.js') });
  const shot = async name => {
    assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll('main,.set-view,section')]
      .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)), []);
    if (process.env.SET_DESIGN_SCREENSHOTS) await tab.screenshot({ path: process.env.SET_DESIGN_SCREENSHOTS + '/' + name + '.png' });
  };
  const review = tab.getByRole('region', { name: 'Lesson sources' });
  const picker = review.getByRole('combobox', { name: 'Assignment' });
  const choose = label => picker.selectOption({ label });
  const lesson = n => review.getByRole('button', { name: 'Lesson ' + n + ' ' + title });
  const link = name => review.getByRole('link', { name });
  const work = link(/Check the cart/);
  const visible = locator => locator.waitFor({ state: 'visible' });
  const noWork = async () => assert.equal(await review.locator('a[href*="/work/"]').count(), 0);
  const retry = review.getByRole('button', { name: 'Retry' });
  const procedure = task.title + ' · Approved procedure';
  await visible(picker);
  assert.deepEqual(await picker.locator('option').allTextContents(), [
    'Choose an assignment', procedure, 'Desk guide · Edition 2', 'Morning shift · Live path',
  ]);
  assert.equal(await tab.evaluate(() => reads.length), 4);
  await shot('learning');
  await choose(procedure);
  await visible(lesson(3));
  assert.deepEqual(await tab.evaluate(() => reads.slice(4)), [editionRead]);
  await picker.focus();
  for (let i = 1; i <= 3; i++) {
    await tab.keyboard.press('Tab');
    assert.ok(await lesson(i).evaluate(el => el === document.activeElement));
  }
  await tab.keyboard.press('Enter');
  await visible(work);
  assert.equal(await work.getAttribute('href'), base + '/work/' + issue);
  assert.equal(await link('Open lesson 3 · Edition 4').getAttribute('href'), approved);
  await shot('learning-review');
  await tab.keyboard.press('Tab');
  await tab.keyboard.press('Enter');
  await visible(tab.getByRole('heading', { name: 'Lesson 3 of 3 · ' + title }));
  assert.deepEqual(await tab.evaluate(() => router.state.location.state), { fromSource: {
    space, user, pageId: page, approved: { pathId: path, editionId: edition, releaseId: release, index: 2 },
  } });
  await tab.evaluate(() => router.navigate(-1));
  await choose(procedure);
  // A late reply for the first lesson must not attach to its same-titled neighbor.
  await tab.evaluate(() => { fixture.holdWork = true; });
  await lesson(1).press('Enter');
  await tab.waitForFunction(() => !!window.finishWork);
  await visible(review.getByText('Checking Work…'));
  await lesson(2).press('Enter');
  await visible(review.getByText('No linked Work issues.'));
  await tab.evaluate(async () => {
    fixture.holdWork = false;
    window.finishWork();
    await new Promise(requestAnimationFrame);
  });
  await noWork();
  await visible(link('Open lesson 2 · Edition 4'));
  await lesson(3).press('Enter');
  await visible(work);
  await tab.evaluate(() => { fixture.linksDown = true; window.dispatchEvent(new Event('set:memory-updated')); });
  await visible(retry);
  await noWork();
  assert.equal(await link('Open lesson 3').count(), 0);
  await tab.evaluate(() => { fixture.linksDown = false; });
  await retry.press('Enter');
  await visible(work);
  // A changed release, a same-titled page, another edition and a checkbox cannot stand in.
  await tab.evaluate(({ other, wrong }) => {
    const [s] = fixture.detail.sources;
    fixture.detail.sources = [{ ...s, ref: { ...s.ref, id: other } }, { ...s, ref: { ...s.ref, releaseId: wrong } },
      { ...s, url: s.url.replace(s.url.split('=').at(-1), wrong) }, { ...s, ref: { ...s.ref, task: 0 } }];
    window.dispatchEvent(new Event('set:issue-updated'));
  }, { other, wrong: id(16) });
  await visible(review.getByText('No matching Work reference.'));
  await noWork();
  await tab.evaluate(detail => {
    fixture.detail = detail;
    fixture.detail.sources[0].status = 'changed';
    window.dispatchEvent(new Event('set:issue-updated'));
  }, detail);
  await visible(review.getByText('Work reference changed.'));
  await noWork();
  await tab.evaluate(detail => {
    fixture.detail = { ...detail, sources: [], evidence: detail.sources };
    window.dispatchEvent(new Event('set:issue-updated'));
  }, detail);
  await visible(review.getByText(/Current Work evidence/));
  await visible(work);
  await tab.evaluate(() => { fixture.workDown = true; window.dispatchEvent(new Event('set:issue-updated')); });
  await visible(retry);
  await noWork();
  await tab.evaluate(() => { fixture.workDown = false; fixture.denied = true; });
  await retry.press('Enter');
  await visible(review.getByText(/Work reference unavailable/));
  await noWork();
  await tab.evaluate(() => { fixture.denied = false; });
  await retry.press('Enter');
  await visible(work);
  await tab.evaluate(({ page, next }) => {
    const links = fixture.routes['/pages/' + page + '/backlinks?references=1'];
    links.trail.workingCopy = true;
    links.connections.more = true;
    links.connections.references.push({ ...links.connections.references[0], id: next, title: 'Another issue' });
    window.dispatchEvent(new Event('set:issue-updated'));
  }, { page, next: id(19) });
  await visible(review.getByText('The working copy has changes.'));
  await visible(review.getByText('Work results may be incomplete.'));
  await noWork();
  await review.getByRole('combobox', { name: 'Work issue' }).selectOption({ label: 'Check the cart' });
  await visible(work);
  await tab.evaluate(({ editionRead, next }) => {
    fixture.routes[editionRead].currentAssignment.releaseId = next;
    window.dispatchEvent(new Event('set:training-changed'));
  }, { editionRead, next: id(17) });
  await visible(review.getByText(/This assignment changed/));
  assert.equal(await lesson(3).count(), 0);
  await noWork();

  await tab.setViewportSize({ width: 320, height: 740 });
  await tab.evaluate(() => {
    document.documentElement.classList.add('light');
    app.setState({ spaces: [{ id: fixture.space, role: 'editor' }] });
  });
  await choose('Morning shift · Live path');
  await visible(lesson(3));
  assert.ok(await review.getByRole('button', { name: 'Lesson 2 Page unavailable' }).isDisabled());
  await lesson(3).press('Enter');
  await visible(review.getByText('No linked Work issues.'));
  assert.equal(await link('Open lesson 3').getAttribute('href'), base + '/page/' + other + '?path=' + live + '&step=2');
  await review.scrollIntoViewIfNeeded();
  await shot('learning-live-narrow');
  await tab.evaluate(other => {
    fixture.routes['/pages/' + other + '/backlinks?references=1'].trail.lessons.pop();
    window.dispatchEvent(new Event('set:remote-page-update'));
  }, other);
  await visible(review.getByText(/no longer matches/));
  assert.equal(await link('Open lesson 3').count(), 0);
  await choose('Desk guide · Edition 2');
  await review.getByRole('button', { name: /Original desk location/ }).press('Enter');
  assert.equal(await link('Open edition 2').getAttribute('href'), base + '/paths?path=' + text + '&edition=' + fixed);
  await visible(review.getByText('Source page unavailable.'));
  await noWork();
  await tab.evaluate(({ other, detail, reference }) => {
    fixture.routes['/pages/' + other + '/backlinks?references=1'].connections.references = [{ ...reference, sourceId: other }];
    const [source] = detail.sources;
    source.url = fixture.base + '/page/' + other;
    source.ref.id = other;
    source.ref.releaseId = null;
    fixture.detail = detail;
  }, { other, detail, reference: links.connections.references[0] });
  await review.getByRole('button', { name: /Earlier handover/ }).press('Enter');
  await visible(review.getByText(/live page only/));
  await visible(work);
  await review.scrollIntoViewIfNeeded();
  await shot('learning-edition-narrow');
  await tab.evaluate(() => app.setState({ user: { id: 'another-member' } }));
  await visible(picker);
  assert.equal(await picker.inputValue(), '');
  await noWork();
  await tab.evaluate(() => app.setState({ spaces: [{ id: fixture.space, cloud: { active: true } }] }));
  await review.waitFor({ state: 'detached' });
  await tab.evaluate(() => app.setState({ surfaces: { paths: false } }));
  await visible(tab.getByText(/Learning Paths is off/));
  assert.equal(await review.count(), 0);
  assert.deepEqual(await tab.evaluate(() => unexpected), []);
  assert.deepEqual(errors, []);
  console.log('PASS · Offline My learning · assigned positions, editions, Work, changes, denial, retry and phone layout');
} catch (error) {
  const [tab] = browser.contexts()[0].pages();
  console.error(errors, await tab.evaluate(() => [window.unexpected, document.body.innerText.slice(0, 1200)]));
  throw error;
} finally {
  await browser.close();
}
