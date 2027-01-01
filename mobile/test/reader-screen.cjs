// Render the real mobile readers with inert controls. Tests drive every tap,
// app foreground event and render explicitly.
const assert = require('node:assert/strict');
const { load, calendar, agenda } = require('./harness.cjs');
const reading = load('../reading.ts', {});

function readerScreen({ workspace, request, offline, calls, openURL }, screen) {
  const jumps = [], focus = [];
  const hooks = new Map();
  let slots, cursor, nodes, effects, instances, mounted;
  function slot() { return slots[cursor++] ??= {}; }
  function memo(factory, deps) {
    const cell = slot();
    if (!deps || !cell.deps || deps.some((d, i) => d !== cell.deps[i])) {
      cell.deps = deps;
      cell.value = factory();
    }
    return cell.value;
  }
  function effect(run, deps) {
    const cell = slot();
    memo(() => effects.push(() => { cell.cleanup?.(); cell.cleanup = run(); }), deps);
  }
  function jsx(type, props, key) {
    if (typeof type === 'function') {
      const parent = slots, previous = cursor;
      // A nested checkbox reader must not inherit the keyed lesson's hooks.
      const name = key == null ? type.name : type.name + '/' + key;
      const id = name + '/' + (instances[name] = (instances[name] ?? 0) + 1);
      mounted.add(id);
      if (!hooks.has(id)) hooks.set(id, []);
      slots = hooks.get(id);
      cursor = 0;
      const result = type(props);
      slots = parent;
      cursor = previous;
      return result;
    }
    const node = { type, ...props };
    if (props.ref) props.ref.current = {
      scrollTo: options => jumps.push(options),
      measureLayout: (parent, done) => { assert.ok(parent); done(0, 75); },
    };
    nodes.push(node);
    return node;
  }
  const unexpected = () => calls.push('unexpected side effect');
  const imports = {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    react: {
      Fragment: 'Fragment', memo: f => f, useMemo: memo, useCallback: (fn, deps) => memo(() => fn, deps),
      useEffect: effect, useLayoutEffect: effect, useRef: initial => memo(() => ({ current: initial }), []),
      useState(initial) {
        const cell = slot();
        if (!('value' in cell)) cell.value = typeof initial === 'function' ? initial() : initial;
        return [cell.value, value => { cell.value = typeof value === 'function' ? value(cell.value) : value; }];
      },
    },
    'react-native': {
      Text: 'Text', TextInput: 'TextInput', View: 'View', Modal: 'Modal', ScrollView: 'ScrollView',
      useWindowDimensions: () => ({ width: 320, fontScale: 1.4 }), Platform: { OS: 'android' },
      Keyboard: { dismiss() {} }, Linking: { openURL: openURL ?? unexpected }, Share: { share: unexpected },
      AccessibilityInfo: { announceForAccessibility: label => focus.push(label),
        sendAccessibilityEvent: (_, event) => focus.push(event) },
    },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    './session': { useWorkspace: () => workspace, request,
      useTheme: () => ({ screen: {}, note: {}, row: {}, body: {}, subject: {} }) },
    './demo': { go: false }, './reading': reading, './offline': offline,
    '../web/src/lib/learningCalendar': calendar, '../web/src/lib/homeAgenda': agenda,
    './attachments': { canShareFiles: () => true, shareAttachment: unexpected },
    './ui': { Action: 'Action', TextAction: 'Button', Notice: 'Notice', WritingScroll: 'WritingScroll',
      Icon: 'Icon', IconButton: 'Button', usePalette: () => ({ accent: 'highlight' }) },
  };
  imports['./work'] = load('../work.ts', imports, unexpected);
  imports['./learning'] = load('../learning.ts', imports, unexpected);
  imports['./sourceLearning'] = load('../sourceLearning.ts', imports, unexpected);
  imports['./PageBody'] = load('../PageBody.tsx', imports, unexpected);
  imports['./lessonWork'] = load('../lessonWork.ts', imports, unexpected);
  imports['./WorkHome'] = load('../WorkHome.tsx', imports, unexpected);
  imports['./LessonReview'] = load('../LessonReview.tsx', imports, unexpected);
  const [Component, props] = screen(imports, unexpected);
  function render(unmount = false) {
    nodes = [];
    effects = [];
    instances = {};
    mounted = new Set();
    if (!unmount) jsx(Component, props);
    for (const [id, cells] of hooks) {
      if (mounted.has(id)) continue;
      cells.forEach(cell => cell.cleanup?.());
      hooks.delete(id);
    }
    effects.forEach(run => run());
  }
  const find = label => nodes.find(n => n.accessibilityLabel === label || n.label === label);
  function press(label) {
    const node = find(label);
    assert.ok(node?.onPress && !node.disabled, 'Expected enabled button: ' + label);
    const result = node.onPress();
    render();
    return result;
  }
  const search = value => { find('Find in page').onChangeText(value); render(); };
  const status = () => nodes.find(n => n.accessibilityLiveRegion === 'polite');
  const text = () => nodes.map(n => [n.children].flat()
    .filter(c => typeof c === 'string' || typeof c === 'number').join('')).filter(Boolean).join('\n');
  const highlighted = () => nodes.filter(n => n.style?.backgroundColor === 'highlight').map(n => n.children).join('');
  function layout(lines) {
    nodes.find(n => n.onLayout).onLayout({ nativeEvent: { layout: { y: 210 } } });
    nodes.find(n => n.onTextLayout).onTextLayout({ nativeEvent: { lines } });
    render();
  }
  async function settle() {
    await new Promise(resolve => setImmediate(resolve));
    render();
  }
  function actions(node = nodes.find(n => n.type === 'Modal')) {
    if (Array.isArray(node)) return node.flatMap(child => child ? actions(child) : []);
    if (node?.onPress) return [node.label ?? node.accessibilityLabel];
    return node?.children ? actions(node.children) : [];
  }
  render();
  return { find, press, search, status, text, highlighted, layout, render, jumps, focus, settle, actions,
    unmount() { render(true); },
    hardwareBack() { nodes.find(n => n.type === 'Modal').onRequestClose(); render(); } };
}

function homeReader(options, FlatList) {
  const listeners = new Set();
  const AppState = { currentState: 'active', addEventListener(_, fn) {
    listeners.add(fn);
    return { remove: () => listeners.delete(fn) };
  } };
  const screen = readerScreen(options, (imports, unexpected) => {
    Object.assign(imports['react-native'], {
      Pressable: 'Pressable', FlatList, AppState,
    });
    imports.react.useReducer = () => [0, () => {}];
    imports['expo-router'] = { useFocusEffect: f => imports.react.useEffect(f, [f]) };
    imports['./DecisionCheck'] = {};
    imports['./icon.png'] = 'icon';
    imports['./PageLearning'] = load('../PageLearning.tsx', imports, unexpected);
    imports['./PageReader'] = load('../PageReader.tsx', imports, unexpected);
    imports['./savedLessons'] = load('../savedLessons.ts', imports, unexpected);
    imports['./NoteLessons'] = load('../NoteLessons.tsx', imports, unexpected);
    imports['./LearningHome'] = load('../LearningHome.tsx', imports, unexpected);
    if (!options.pages) return [imports['./LearningHome'].LearningHome, { pageOpen: false }];
    imports['expo-crypto'] = { randomUUID: require('node:crypto').randomUUID };
    imports['./notes'] = load('../notes.ts', imports, unexpected);
    imports['./noteLinks'] = load('../noteLinks.ts', imports, unexpected);
    imports['./LinkedNotes'] = load('../LinkedNotes.tsx', imports, unexpected);
    imports['./PrivateNotes'] = load('../PrivateNotes.tsx', imports, unexpected);
    imports['../screens'] = load('../screens.tsx', {
      ...imports, './IntelligenceSheet': { default: 'Intelligence' }, './connect': {},
      './device': {}, './Workspaces': {},
    }, unexpected);
    return [load('../app/index.tsx', imports, unexpected).default, {}];
  });
  return { ...screen, foreground() { for (const listener of listeners) listener('active'); } };
}

module.exports = { readerScreen, homeReader };
