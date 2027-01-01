const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { calendar, load, offlineClient } = require('./harness.cjs');

// Render the notebook with inert controls and the real note client and draft
// store. A hidden editor keeps its hooks and effects but can't receive taps.
function notebook(workspace, request, create = false, storage = offlineClient({ request })) {
  const { offline, sql } = storage;
  const hooks = new Map(), listeners = new Set();
  let slots, cursor, mounted, effects, nodes;
  function slot() { return slots[cursor++] ??= {}; }
  function memo(make, deps) {
    const cell = slot();
    if (!deps || !cell.deps || deps.some((d, i) => d !== cell.deps[i])) {
      cell.deps = deps;
      cell.value = make();
    }
    return cell.value;
  }
  function effect(run, deps) {
    const cell = slot();
    memo(() => effects.push(() => { cell.cleanup?.(); cell.cleanup = run(); }), deps);
  }
  const jsx = (type, props, key) => ({ type, ...props, key });
  const imports = {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    react: {
      useState(initial) {
        const cell = slot();
        if (!('value' in cell)) cell.value = typeof initial === 'function' ? initial() : initial;
        return [cell.value, next => { cell.value = typeof next === 'function' ? next(cell.value) : next; }];
      },
      memo: fn => fn, useCallback: (fn, deps) => memo(() => fn, deps),
      useMemo: memo, useRef: current => memo(() => ({ current }), []),
      useEffect: effect, useLayoutEffect: effect,
    },
    'react-native': {
      AppState: { addEventListener(_, fn) { listeners.add(fn); return { remove: () => listeners.delete(fn) }; } },
      Platform: { OS: 'android' }, Keyboard: { dismiss() {} },
      View: 'View', Text: 'Text', TextInput: 'TextInput', FlatList: 'FlatList', Modal: 'Modal', Pressable: 'Pressable',
    },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    'expo-router': {},
    'expo-crypto': { randomUUID },
    './session': { request, useWorkspace: () => workspace, useTheme: () => ({ note: {}, row: {}, screen: {} }) },
    './ui': { Action: 'Action', TextAction: 'Button', IconButton: 'Button', Notice: 'Notice', Header: 'Header',
      Wrap: 'Wrap', WritingScroll: 'WritingScroll', confirmAction: assert.fail, usePalette: () => ({ accent: 'highlight' }) },
    './offline': offline,
    '../web/src/lib/learningCalendar': calendar, './attachments': {}, './demo': {}, './PageLearning': {},
    './LessonReview': {}, './sourceLearning': {},
  };
  imports['./reading'] = load('../reading.ts', imports, assert.fail);
  imports['./PageBody'] = load('../PageBody.tsx', imports, assert.fail);
  imports['./work'] = load('../work.ts', imports, assert.fail);
  imports['./PageReader'] = load('../PageReader.tsx', imports, assert.fail);
  imports['./lessonWork'] = load('../lessonWork.ts', imports, assert.fail);
  imports['./WorkHome'] = load('../WorkHome.tsx', { ...imports, './learning': {} }, assert.fail);
  imports['./savedLessons'] = load('../savedLessons.ts', imports, assert.fail);
  imports['./NoteLessons'] = load('../NoteLessons.tsx', imports, assert.fail);
  imports['./notes'] = load('../notes.ts', imports, assert.fail);
  imports['./noteLinks'] = load('../noteLinks.ts', imports, assert.fail);
  imports['./LinkedNotes'] = load('../LinkedNotes.tsx', imports, assert.fail);
  const { PrivateNotes } = load('../PrivateNotes.tsx', imports, assert.fail);

  function visit(node, path, hidden = false, layer = nodes) {
    if (Array.isArray(node)) return node.forEach((item, i) => visit(item, path + '/' + (item?.key ?? i), hidden, layer));
    if (!node || typeof node !== 'object') return;
    const { type, children } = node;
    if (typeof type === 'function') {
      const id = path + '/' + type.name + '/' + (node.key ?? '');
      mounted.add(id);
      if (!hooks.has(id)) hooks.set(id, []);
      slots = hooks.get(id);
      cursor = 0;
      const { type: component, key, ...props } = node;
      return visit(component(props), id, hidden, layer);
    }
    hidden ||= [node.style].flat().some(s => s?.display === 'none');
    if (type === 'Modal') layer = nodes = [];
    if (!hidden) layer.push(node);
    if (type === 'FlatList') {
      visit(node.ListHeaderComponent, path + '/header', hidden, layer);
      node.data.forEach((item, index) => visit(node.renderItem({ item, index }), path + '/' + item.id, hidden, layer));
      visit(node.ListFooterComponent, path + '/footer', hidden, layer);
    } else visit(children, path, hidden, layer);
  }
  function render() {
    nodes = [];
    effects = [];
    mounted = new Set();
    visit(jsx(PrivateNotes, { create }), '');
    for (const [id, cells] of hooks) {
      if (mounted.has(id)) continue;
      cells.forEach(cell => cell.cleanup?.());
      hooks.delete(id);
    }
    effects.forEach(run => run());
  }
  const find = label => nodes.find(n => n.accessibilityLabel === label || n.label === label ||
    (n.type === 'Pressable' && [n.children].flat()[0]?.children === label));
  render();
  return {
    offline, sql, render, find, nodes: () => nodes,
    text: () => nodes.flatMap(n => [n.workspace, n.title, n.label, n.value,
      [n.children].flat().filter(c => typeof c === 'string' || typeof c === 'number').join(''),
    ]).filter(Boolean).join('\n'),
    press(label) {
      const node = find(label);
      assert.ok(node?.onPress && !node.disabled, 'Expected enabled button: ' + label);
      const result = node.onPress();
      render();
      return result;
    },
    hardwareBack() { nodes.find(n => n.type === 'Modal').onRequestClose(); render(); },
    appState(phase) { for (const fn of listeners) fn(phase); },
    async settle() {
      await new Promise(resolve => setImmediate(resolve));
      render();
      await new Promise(resolve => setTimeout(resolve, 0));
      render();
    },
  };
}

module.exports = { notebook };
