const test = require('node:test');
const assert = require('node:assert/strict');
const { load, offlineClient } = require('./harness.cjs');
const reading = load('../reading.ts', {});
const desk = { id: 'desk', name: 'Print desk', role: 'editor' };
const bindery = { id: 'bindery', name: 'Bindery', role: 'owner' };
const blank = { title: '', body: '', files: [] };
const attachment = { name: 'Cover.pdf', type: 'application/pdf', requestId: 'selection' };
const file = { name: 'Proof.pdf', id: 'proof' };

test('Home previews only meaningful writing in the active editable workspace', () => {
  const notes = new Map([[bindery.id, { ...blank, title: 'Other workspace' }]]);
  const preview = (space = desk) => reading.writingPreview(space, notes);
  assert.equal(preview(), undefined);
  assert.equal(preview(bindery).title, 'Other workspace');
  notes.set(desk.id, { ...blank, title: ' \t', body: '\n  ' });
  assert.equal(preview(), undefined);
  notes.set(desk.id, { ...blank, title: '  Ink  ' });
  assert.deepEqual(preview(), { title: 'Ink', details: '' });
  assert.equal(preview({ ...desk, role: 'viewer' }), undefined);
  assert.equal(preview({ ...desk, cloud: { active: false } }), undefined);
  notes.set(desk.id, { ...blank, body: '  First line\nMore notes' });
  assert.equal(preview().title, 'First line');
  notes.set(desk.id, { ...blank, body: 'https://desk.example.test/map?copy=two\nNotes' });
  assert.equal(preview().title, 'desk.example.test/map');
  notes.set(desk.id, { ...blank, body: 'a'.repeat(79) + '𐐷more' });
  assert.equal(preview().title, 'a'.repeat(79) + '𐐷');
});

test('a file alone can resume a page, with selected, missing and uploaded files distinguished', () => {
  const preview = fields => reading.writingPreview(desk, new Map([[desk.id, { ...blank, ...fields }]]));
  assert.deepEqual(preview({ attachment }), { title: 'Cover.pdf', details: 'File selected' });
  assert.deepEqual(preview({ files: [file] }), { title: 'Proof.pdf', details: '1 file already uploaded' });
  assert.deepEqual(preview({ attachment: { ...attachment, missing: true }, files: [file, { ...file, id: 'two' }] }),
    { title: 'Cover.pdf', details: 'File missing · 2 files already uploaded' });
});

// Run the tab components as plain JSX with inert native controls. Keep the two
// normal Home reads pending so neither can cause a draft to appear or refresh.
function screens(workspace, offline, go = false) {
  const events = [], focus = [], listeners = new Set();
  const states = new Map();
  let state, cursor;
  const pending = name => { events.push(name); return new Promise(() => {}); };
  const jsx = (type, props) => typeof type === 'function' ? type(props) : { type, ...props };
  const imports = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    react: {
      // Keep each tab's hook values between explicit renders.
      useState(initial) {
        const values = state, i = cursor++;
        if (!(i in values)) values[i] = typeof initial === 'function' ? initial() : initial;
        return [values[i], next => { values[i] = typeof next === 'function' ? next(values[i]) : next; }];
      },
      useCallback: f => f, useMemo: f => f(), useEffect: f => f(), useRef: current => ({ current }),
      useReducer: () => [0, () => events.push('refresh')],
    },
    'react-native': {
      AppState: {
        currentState: 'active',
        addEventListener(_, fn) { listeners.add(fn); return { remove: () => listeners.delete(fn) }; },
      },
      Keyboard: { dismiss: () => events.push('dismiss') },
      Platform: { OS: 'ios' }, Pressable: 'Pressable', TextInput: 'TextInput', Text: 'Text',
    },
    'react-native-safe-area-context': {},
    'expo-router': { useFocusEffect: f => focus.push(f), router: { navigate: (...args) => events.push(args) } },
    'expo-crypto': { randomUUID: () => 'fixture' }, 'expo-document-picker': {}, 'expo-sharing': {},
    './session': { useWorkspace: () => workspace, useTheme: () => ({ note: {}, row: {} }), request: (_, path) => pending(path) },
    './ui': { usePalette: () => ({}), Action: 'Action', Notice: 'Notice' },
    './reading': reading, './learning': { loadHome: () => pending('assignments') }, './sourceLearning': {},
    './work': {}, './WorkHome': {}, './LessonReview': {}, './NoteLessons': {},
    './offline': { ...offline, cached: (_, path) => pending(path) },
    './demo': { go, demoOrigin: 'demo://local' }, './DecisionCheck': {}, './PageBody': {}, './IntelligenceSheet': {}, './connect': {},
    './PageReader': {}, './PrivateNotes': {}, './device': {}, './Workspaces': {}, './incoming': {}, './servers': {},
  };
  imports['./LearningHome'] = load('../LearningHome.tsx', imports, assert.fail);
  imports['../screens'] = load('../screens.tsx', imports, assert.fail);
  imports['../Create'] = load('../Create.tsx', imports, assert.fail);
  const Home = load('../app/index.tsx', imports, assert.fail).default;
  const Create = load('../app/create.tsx', imports, assert.fail).default;
  function render(node) {
    if (Array.isArray(node)) return node.flatMap(render);
    if (!node || typeof node !== 'object') return [];
    return [node, ...render(node.children), ...render(node.ListHeaderComponent), ...render(node.ListFooterComponent)];
  }
  function screen(component) {
    focus.length = cursor = 0;
    if (!states.has(component)) states.set(component, []);
    state = states.get(component);
    return render(component({}));
  }
  return {
    events,
    home: () => screen(Home),
    create: () => screen(Create),
    appState(value) {
      imports['react-native'].AppState.currentState = value;
      for (const listener of listeners) listener(value);
    },
    shortcut(home = true) {
      return screen(home ? Home : imports['../screens'].Library)
        .find(n => n.type === 'Pressable' && n.accessibilityLabel?.startsWith('Continue writing'));
    },
    focus() {
      const cleanups = focus.map(f => f());
      return () => cleanups.forEach(cleanup => cleanup?.());
    },
    inputs: () => screen(Create).filter(n => n.type === 'TextInput'),
  };
}

test('Home opens the restored Create draft without saving, passing content in the route or changing the queue', async () => {
  const calls = [];
  const { offline, sql } = offlineClient({ request: (_, path) => calls.push(path) });
  const session = { userId: 'writer', origin: 'https://desk.example.test' };
  const note = { title: 'Ink test', body: 'Check the rollers.', attachment, files: [file] };
  const restore = () => offline.restoreWriting(session, [desk, bindery]);
  await offline.enqueue(session, desk.id, 'Earlier page', 'Waiting for sync');
  await offline.queueEdit(session, desk.id, 'page', 'Edit', 'Pending', { revision: '1', baseId: 'base', expectedReleaseId: null });
  assert.equal(screens({ session, space: desk, writing: await restore() }, offline).shortcut(), undefined);
  await offline.rememberWriting(session, desk.id, '', note);
  await offline.rememberWriting(session, bindery.id, '', { ...blank, title: 'Other workspace' });
  const writing = await restore();
  const before = await offline.drafts(session, desk.id);
  assert.equal(before.length, 2);
  const changes = () => sql.prepare('SELECT total_changes() AS count').get().count;
  const writes = changes();
  const workspace = { session, space: desk, writing };
  const view = screens(workspace, offline);
  assert.equal(view.shortcut(false), undefined);
  const button = view.shortcut();
  const blur = view.focus();
  assert.equal(button.accessibilityRole, 'button');
  assert.equal(button.accessibilityLabel,
    'Continue writing, Ink test, Print desk, Page draft on this device only, File selected · 1 file already uploaded');
  button.onPress();
  blur();
  assert.deepEqual(view.inputs().map(input => input.value), [note.title, note.body]);
  const leaveCreate = view.focus();
  leaveCreate();
  assert.deepEqual(view.events, ['/spaces/desk/pages', 'assignments', 'refresh', 'dismiss', ['/create']]);
  workspace.space = bindery;
  const other = view.shortcut();
  assert.match(other.accessibilityLabel, /Other workspace, Bindery/);
  assert.doesNotMatch(other.accessibilityLabel, /Ink test|Cover.pdf|Print desk/);
  workspace.space = { ...desk, role: 'viewer' };
  assert.equal(view.shortcut(), undefined);
  assert.deepEqual(writing, await restore());
  assert.deepEqual(writing.notes.get(desk.id), note);
  assert.equal(writing.restored.has(desk.id), true);
  assert.deepEqual(await offline.drafts(session, desk.id), before);
  assert.equal(changes(), writes);
  assert.deepEqual(calls, []);
});

test('Home refreshes on focus and late draft changes without refreshing pages or assignments', () => {
  const { offline } = offlineClient({ request: assert.fail });
  const writing = offline.emptyWriting();
  const workspace = { session: {}, space: desk, writing };
  const view = screens(workspace, offline);
  writing.edits.set('desk/page', { text: 'Unsubmitted edit' });
  const [, body] = view.inputs();
  assert.equal(view.shortcut(), undefined);
  const blur = view.focus();
  blur();
  view.events.length = 0;
  body.onChangeText('Fresh text');
  assert.deepEqual(view.events, []);
  const leave = view.focus();
  assert.match(view.shortcut().accessibilityLabel, /Fresh text/);
  offline.setComposerDraft(writing, desk.id, { ...blank, attachment });
  assert.match(view.shortcut().accessibilityLabel, /Cover.pdf/);
  offline.setComposerDraft(writing, desk.id);
  assert.equal(view.shortcut(), undefined);
  leave();
  assert.equal(writing.noteListeners.size, 0);
  assert.deepEqual(view.events, ['/spaces/desk/pages', 'assignments', 'refresh', 'refresh', 'refresh']);
});

const writer = { origin: 'https://desk.example.test', userId: 'writer' };
const settle = () => new Promise(resolve => setImmediate(resolve));
const text = tree => tree.filter(n => n.type === 'Text' || n.type === 'Notice').map(n => n.children).join('\n');
const review = tree => tree.find(n => n.type === 'Pressable' && n.accessibilityLabel?.endsWith('in Connect'));

test('Home shows a saved offline Create note until sync succeeds, without retrying it or opening the draft', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  let online = false;
  const { offline, sql } = offlineClient({ request: async (_, path) => {
    calls.push(path);
    if (!online) throw new TypeError('Offline');
    return { spaces: [desk] };
  } });
  await offline.rememberWriting(writer, desk.id, '', { ...blank, title: 'Hidden title', body: 'Hidden body' });
  const writing = await offline.restoreWriting(writer, [desk]);
  const view = screens({ session: writer, space: desk, writing }, offline);
  assert.ok(view.shortcut());
  await view.create().find(n => n.label === 'Save page').onPress();
  assert.match(text(view.create()), /Saved on this device. Check sync in Connect/);
  assert.equal(view.shortcut(), undefined);
  const before = await offline.drafts(writer, desk.id);
  assert.equal(before.length, 1);
  const changes = () => sql.prepare('SELECT total_changes() AS count').get().count;
  const writes = changes();
  const blur = view.focus();
  t.after(blur);
  await settle();
  const tree = view.home();
  assert.match(text(tree), /Saved on this device\n1 note waiting to sync\nReview in Connect/);
  assert.doesNotMatch(JSON.stringify(tree), /Hidden title|Hidden body|Continue writing/);
  const button = review(tree);
  assert.equal(button.accessibilityRole, 'button');
  assert.equal(button.accessibilityLabel, 'Print desk, Saved on this device, 1 note waiting to sync, Review in Connect');
  button.onPress();
  assert.deepEqual(view.events, ['dismiss', '/spaces/desk/pages', 'assignments', 'refresh', 'dismiss', ['/connect']]);
  assert.deepEqual(await offline.drafts(writer, desk.id), before);
  assert.equal(changes(), writes);
  assert.deepEqual(calls, ['/spaces']); // Only Create tried to sync.

  // Simulate completion by the existing sync worker while Home stays focused.
  online = true;
  assert.equal(await offline.flush(writer, desk.id), 0);
  t.mock.timers.tick(5000);
  await settle();
  assert.match(text(view.home()), /No changes queued/);
  assert.equal(review(view.home()), undefined);
  assert.deepEqual(calls, ['/spaces', '/spaces', '/spaces/desk/capture']);
});

test('Home separates blocked and waiting notes and edits from other scopes and unsubmitted work', async t => {
  const calls = [];
  const { offline, sql } = offlineClient({ request: (_, path) => calls.push(path) });
  const note = (s, id) => offline.enqueue(s, id, 'Secret title', 'Secret body');
  const edit = id => offline.queueEdit(writer, desk.id, id, 'Secret edit', 'Secret text',
    { revision: 'Secret revision', baseId: 'Secret base', expectedReleaseId: null });
  await note(writer, bindery.id);
  await note({ ...writer, userId: 'another' }, desk.id);
  await note({ ...writer, origin: 'https://other.example.test' }, desk.id);
  const denied = await note(writer, desk.id);
  sql.prepare('UPDATE pending SET blocked=2 WHERE id=?').run(denied);
  for (const code of [1, 3]) {
    const id = await edit('Secret page ' + code);
    sql.prepare('UPDATE edits SET blocked=? WHERE id=?').run(code, id);
  }
  await note(writer, desk.id);
  await note(writer, desk.id);
  await edit('Secret page 4');
  await offline.keepPrivateDraft(writer, desk.id, 'private', {
    localId: 'private', space: desk.id, user: writer.userId, origin: writer.origin, title: 'Secret private draft',
  });
  const writing = offline.emptyWriting();
  writing.edits.set('desk/local', { text: 'Secret unsaved edit' });
  offline.setComposerDraft(writing, desk.id, { ...blank, title: 'Next page' });
  const workspace = { session: writer, space: desk, writing };
  const view = screens(workspace, offline);
  view.home();
  const blur = view.focus();
  t.after(blur);
  await settle();
  const tree = view.home();
  assert.match(text(tree), /Continue writing\nNext page\nPage draft on this device only/);
  const counts = 'Sync blocked for 1 note and 2 edits\n2 notes and 1 edit waiting to sync';
  assert.ok(text(tree).includes(counts));
  assert.equal(review(tree).accessibilityLabel, 'Print desk, Saved on this device, ' + counts + ', Review in Connect');
  assert.doesNotMatch(JSON.stringify(tree), /Secret|Bindery|Sync changes now|Discard/);
  workspace.space = { ...desk, role: 'viewer' };
  assert.equal(view.shortcut(), undefined);
  assert.ok(review(view.home()).accessibilityLabel.includes(counts));
  assert.deepEqual(calls, []);
});

test('Home distinguishes checking, unavailable and empty queues and rechecks only in the foreground', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { offline } = offlineClient({ request: assert.fail });
  const first = Promise.withResolvers();
  let reads = 0;
  const view = screens({ session: writer, space: desk, writing: offline.emptyWriting() }, {
    drafts: async () => ++reads === 1 ? first.promise : [],
  });
  assert.match(text(view.home()), /Checking for saved changes/);
  const blur = view.focus();
  assert.doesNotMatch(text(view.home()), /No changes queued/);
  first.reject(Error('Secret storage details'));
  await settle();
  const failure = view.home();
  assert.match(text(failure), /Could not check saved changes on this device/);
  assert.doesNotMatch(JSON.stringify(failure), /No changes queued|Secret/);
  review(failure).onPress();
  assert.deepEqual(view.events.at(-1), ['/connect']);
  view.appState('background');
  t.mock.timers.tick(15000);
  assert.equal(reads, 1);
  view.appState('active');
  assert.match(text(view.home()), /Checking for saved changes/);
  await settle();
  assert.match(text(view.home()), /No changes queued for this workspace/);
  assert.equal(review(view.home()), undefined);
  blur();
  view.appState('active');
  t.mock.timers.tick(15000);
  assert.equal(reads, 2);
});

test('Home drops previous counts and late reads across accounts, workspaces and focus changes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { offline } = offlineClient({ request: assert.fail });
  const workspace = { session: writer, space: desk, writing: offline.emptyWriting() };
  const late = Promise.withResolvers();
  const reads = [];
  const view = screens(workspace, { drafts: async (session, space) => {
    reads.push([session.userId, space]);
    if (reads.length === 2) return late.promise;
    return session === writer ? [{ blocked: 2, page: null }] : [{ blocked: 0, page: 'example' }];
  } });
  view.home();
  const blur = view.focus();
  await settle();
  assert.match(text(view.home()), /Sync blocked for 1 note/);
  t.mock.timers.tick(5000);
  blur();
  workspace.space = bindery;
  assert.equal(review(view.home()), undefined);
  workspace.space = desk;
  workspace.session = { ...writer, userId: 'next' };
  assert.equal(review(view.home()), undefined);
  const leave = view.focus();
  await settle();
  assert.match(text(view.home()), /1 edit waiting to sync/);
  late.resolve([]);
  await settle();
  assert.match(text(view.home()), /1 edit waiting to sync/);
  leave();
  t.mock.timers.tick(15000);
  assert.deepEqual(reads, [['writer', 'desk'], ['writer', 'desk'], ['next', 'desk']]);
});

test('Home skips the device queue in previews and without an active account and workspace', () => {
  const { offline } = offlineClient({ request: assert.fail });
  let reads = 0;
  for (const [session, space, go] of [
    [writer, desk, true], [{ ...writer, origin: 'demo://local' }, desk], [{ origin: writer.origin }, desk],
    [writer, { ...desk, cloud: { active: false } }],
  ]) {
    const view = screens({ session, space, writing: offline.emptyWriting() }, {
      drafts: async () => { reads++; return []; },
    }, go);
    assert.doesNotMatch(text(view.home()), /saved changes|changes queued/);
    const blur = view.focus();
    blur();
  }
  assert.equal(reads, 0);
});
