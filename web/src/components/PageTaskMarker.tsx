import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { renderedTask } from '../lib/pageTask';

// Decorations belong to the current view. They aren't saved, selected,
// copied, or retained when a local or remote edit replaces the document.
export default function PageTaskMarker({ editor, markdown, index }: {
  editor: Editor; markdown: string; index: number;
}) {
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (editor.isDestroyed) return;
    const doc = editor.state.doc;
    const match = renderedTask(markdown, index, doc.toJSON());
    let ordinal = 0, pos = -1;
    if (match != null) doc.descendants((node, offset) => {
      if (node.type.name === 'taskItem' && ordinal++ === match) pos = offset;
    });
    if (pos < 0) {
      setMissing(true);
      return;
    }
    setMissing(false);
    const key = new PluginKey('openTask');
    const mark = Decoration.node(pos, pos + doc.nodeAt(pos)!.nodeSize, {
      class: 'set-open-task', tabindex: '-1', 'aria-current': 'true',
    });
    const marks = DecorationSet.create(doc, [mark]);
    editor.registerPlugin(new Plugin({ key, props: {
      decorations: state => state.doc === doc ? marks : DecorationSet.empty,
    } }));
    const frame = requestAnimationFrame(() => {
      if (editor.isDestroyed || editor.state.doc !== doc) return;
      const item = editor.view.nodeDOM(pos);
      if (!(item instanceof HTMLElement)) return setMissing(true);
      item.focus({ preventScroll: true });
      item.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (!editor.isDestroyed) editor.unregisterPlugin(key);
    };
  }, [editor, markdown, index]);
  return missing ? <p role="status" className="my-3 text-sm text-set-dim">Couldn’t locate this checkbox on the page.</p> : null;
}
