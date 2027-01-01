// Node 22, web dependencies and local Playwright. Run with node web/scripts/private-capture-offline.mjs.
// Only the capture and notes components run. No app boot, server, sign-in or persistent browser profile.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { build } = require('esbuild');
const { chromium } = require('playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  absWorkingDir: root, bundle: true, write: false, outdir: 'offline', jsx: 'automatic',
  loader: { '.png': 'empty' }, external: ['../components/MemoryLinks', './canvas/Illustration'],
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  stdin: { resolveDir: root, loader: 'tsx', contents: `
    import { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { createMemoryRouter, RouterProvider, Link, Outlet } from 'react-router-dom';
    import { useApp } from './src/stores/app';
    import { HomeCapture, useHomeCapture, useRecentWork } from './src/lib/useRecentWork';
    import { SidebarSlot } from './src/components/SurfaceSwitch';
    import RecentWork from './src/components/RecentWork';
    import QuickCapture from './src/notes/QuickCapture';
    import NotesView from './src/views/NotesView';

    const { user, space, base } = window.fixture;
    useApp.setState({ user: { id: user }, currentSpaceId: space, pagesReady: true,
      spaces: [{ id: space, name: 'Library', role: 'viewer', permissions: ['drafts'] }] });
    function Shell() {
      const [open, show] = useState(false);
      const capture = useHomeCapture(user, space);
      return <>
        <button onClick={() => show(true)}>Quick capture</button>
        <Link to={base}>Fixture home</Link>
        <Link to={base + '/notes'}>Notes</Link>
        <SidebarSlot.Provider value={document.getElementById('sidebar')}>
          <HomeCapture.Provider value={capture.shortcut}><Outlet /></HomeCapture.Provider>
        </SidebarSlot.Provider>
        {open && <QuickCapture user={user} space={space} name="Library" canShare={false}
          savedRequestId={capture.savedRequestId} onPrivateSave={capture.remember} close={() => show(false)} />}
      </>;
    }
    function Home() { return <RecentWork base={base} history={useRecentWork(user, space)} />; }
    const router = window.router = createMemoryRouter([{
      path: '/app/space/:spaceId', element: <Shell />, children: [
        { index: true, element: <Home /> }, { path: 'notes/:noteId?', element: <NotesView /> },
      ],
    }], { initialEntries: [base] });
    createRoot(document.getElementById('root')).render(<RouterProvider router={router} />);
  ` },
});
const output = ext => bundle.outputFiles.find(file => file.path.endsWith(ext)).text;
const user = '10000000-0000-4000-8000-000000000001';
const space = '10000000-0000-4000-8000-000000000002';
const base = '/app/space/' + space;
const saved = {
  id: '10000000-0000-4000-8000-000000000003', baseId: 'saved-version', title: 'Returns desk',
  markdown: 'Returns desk\nCheck the lower shelf.', archived: false, updatedAt: '2026-03-04T12:00:00Z',
  content: null, folder: '', aliases: [], targets: [], tags: [], template: false, frontmatter: '',
};

async function check(t, width, archived) {
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block', acceptDownloads: false,
    viewport: { width, height: 800 }, reducedMotion: 'reduce' });
  t.after(() => page.close());
  page.setDefaultTimeout(4000);
  const errors = [];
  t.after(() => assert.deepEqual(errors, []));
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.context().route('**/*', route => { errors.push('Unexpected network request'); return route.abort(); });
  await page.setContent('<aside id="sidebar"></aside><main id="root" data-scroll-root></main>');
  await page.evaluate(data => {
    window.fixture = data;
    const { user, space, saved } = data;
    const key = 'set_capture:' + user + ':' + space;
    const root = '/api/spaces/' + space + '/notes';
    const unexpected = () => { data.unexpected++; throw Error('Unexpected request or storage write'); };
    Object.defineProperty(window, 'localStorage', { value: {
      getItem: () => null, removeItem: unexpected,
      // The editor echoes its two default preferences on mount.
      setItem: (k, v) => {
        if (!['set_editor_focus', 'set_editor_typewriter'].includes(k) || v !== '0') unexpected();
      },
    } });
    Object.defineProperty(window, 'sessionStorage', { value: {
      getItem: k => k === key ? data.draft : null,
      setItem: (k, v) => { if (k !== key) unexpected(); data.draft = v; },
      removeItem: k => { if (k !== key) unexpected(); data.draft = null; data.removals++; },
    } });
    window.fetch = async (url, { method, body }) => {
      if (method === 'POST' && url === root && !data.sent) {
        data.sent = JSON.parse(body);
        return Response.json({ note: saved });
      }
      if (method === 'POST' && url === root + '/search') {
        const { markdown, archived, ...entry } = data.current;
        const match = (JSON.parse(body).trashed === '1') === archived;
        return Response.json({ notes: match ? [{ ...entry, preview: markdown.slice(0, 10) }] : [], nextOffset: null });
      }
      if (method === 'GET' && url === root + '/' + saved.id && !data.reply) {
        return new Promise(resolve => {
          data.reply = note => {
            delete data.reply;
            resolve(note ? Response.json({ note }) : Response.json({}, { status: 503 }));
          };
        });
      }
      unexpected();
    };
  }, { user, space, base, saved, draft: null, unexpected: 0, removals: 0 });
  await page.addStyleTag({ content: '* {box-sizing:border-box}\n' + output('.css') });
  await page.addScriptTag({ content: output('.js') });
  const button = name => page.getByRole('button', { name, exact: true });
  const link = name => page.getByRole('link', { name, exact: true });
  const enter = control => control.press('Enter');
  const draft = () => page.evaluate(() => JSON.parse(fixture.draft));
  const opening = async () => {
    await page.waitForFunction(() => !!fixture.reply);
    await page.getByText('Opening note…').waitFor();
    assert.equal(await page.evaluate(() => router.state.location.pathname + router.state.location.search +
      router.state.location.hash), base + '/notes/' + saved.id);
  };
  const reply = note => page.evaluate(note => fixture.reply(note), note);
  const writer = page.getByRole('article');
  const failure = page.getByRole('alert').filter({ hasText: 'Couldn’t open the saved version' });

  await enter(button('Quick capture'));
  await page.getByLabel('Capture text').fill(saved.markdown);
  await enter(button('Save note'));
  await button('Open captured note').waitFor();
  const sent = await draft();
  const requestId = await page.evaluate(() => fixture.sent.requestId);
  assert.deepEqual(sent, { text: saved.markdown, attempt: { requestId } });
  assert.ok(requestId);
  await enter(button('On this device'));
  await button('Remove captured note shortcut').waitFor();
  const home = await page.locator('body').innerHTML();
  for (const value of [saved.title, saved.id, saved.baseId, requestId]) assert.ok(!home.includes(value));
  await enter(button('Done'));

  // A second device changed the note before the first open. Only the detail has the full body.
  const current = { ...saved, baseId: 'new-version', title: 'Evening returns', markdown: 'Use the top shelf.', archived };
  await page.evaluate(note => { fixture.current = note; }, current);
  await enter(link('Notes'));
  await enter(button(archived ? 'Trash' : 'All notes'));
  await enter(page.getByRole('button', { name: /Evening returns/ }));
  await opening();
  await reply(current);
  await writer.or(failure).waitFor();
  assert.ok(await writer.isVisible(), (archived ? 'Trash' : 'All notes') + ' should open the current note');
  await writer.getByText(current.markdown).waitFor();
  if (archived) await button('Restore note').waitFor();
  else assert.equal(await page.getByLabel('Note title').inputValue(), current.title);
  await enter(link('Fixture home'));
  await button('Open captured note').waitFor();
  assert.deepEqual(await draft(), sent);

  // The explicit shortcut still requires the original active revision, even on retry.
  await enter(button('Open captured note'));
  await opening();
  await reply(archived ? { ...saved, archived: true } : current);
  await failure.waitFor();
  assert.equal(await writer.count(), 0);
  await enter(link('Home'));
  await button('Retry opening note').waitFor();
  assert.deepEqual(await draft(), sent);

  // Back revisits the marked history entry. Even an exact ordinary read must leave recovery alone.
  await page.evaluate(() => router.navigate(-1));
  await opening();
  await reply(saved);
  await writer.waitFor();
  await enter(link('Fixture home'));
  await button('Retry opening note').waitFor();
  assert.deepEqual(await draft(), sent);

  await enter(button('Retry opening note'));
  await opening();
  await reply(null);
  await failure.waitFor();
  await enter(button('Retry'));
  await opening();
  await reply({ ...saved, id: '10000000-0000-4000-8000-000000000004' });
  await failure.waitFor();
  await enter(button('Retry'));
  await opening();
  assert.deepEqual(await draft(), sent);
  if (archived) {
    await enter(button('Quick capture'));
    await page.getByLabel('Capture text').fill('Next draft');
    await page.keyboard.press('Escape');
  }
  await reply(saved);
  await writer.waitFor();
  assert.equal(await page.getByLabel('Note title').inputValue(), saved.title);
  await enter(link('Fixture home'));
  await page.waitForFunction(() => router.state.location.pathname === fixture.base);
  assert.equal(await page.getByRole('button', { name: /Open captured note|Retry opening note/ }).count(), 0);
  assert.deepEqual(await draft(), archived ? { text: 'Next draft' } : null);
  assert.equal(await page.evaluate(() => fixture.removals), archived ? 0 : 1);
  assert.equal(await page.evaluate(() => fixture.unexpected), 0);
}

const browser = await chromium.launch({ executablePath: process.env.SET_BROWSER_EXECUTABLE,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  for (const width of [1280, 320]) {
    await test('All notes opens an edit, then shortcut retry clears the matching draft at ' + width,
      t => check(t, width, false));
    await test('Trash opens an archive, then shortcut retry keeps a newer draft at ' + width,
      t => check(t, width, true));
  }
} finally {
  await browser.close();
}
