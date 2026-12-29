import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ChainedCommands, Editor } from '@tiptap/react';
import {
  Braces, Code, FileText, Heading1, Heading2, Heading3, ImagePlus, Link2, Paperclip,
  List, ListOrdered, ListTodo, Minus, Quote, Table as TableIcon, type LucideIcon,
} from 'lucide-react';
import { useApp } from '../stores/app';

type Trigger = { kind: 'blocks' | 'wiki'; query: string; from: number; to: number };
type Choice = { label: string; description?: string; icon: LucideIcon; apply: (chain: ChainedCommands) => void };

function readTrigger(editor: Editor): Trigger | null {
  const { $from, from, empty } = editor.state.selection;
  if (!empty || $from.parent.type.spec.code || editor.isActive('code')) return null;
  const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 256), $from.parentOffset, undefined, '\uFFFC');
  const wiki = before.match(/\[\[([^[\]\n\uFFFC]*)$/);
  if (wiki) return { kind: 'wiki', query: wiki[1], from: from - wiki[0].length, to: from };
  const slash = before.match(/(?:^|\s)\/([a-zA-Z]*)$/);
  if (slash) return { kind: 'blocks', query: slash[1], from: from - 1 - slash[1].length, to: from };
  return null;
}

function blocks(pickImage: () => void, privateNote:boolean, pickAttachment?: () => void): Choice[] {
  return [
    { label: 'Heading 1', description: 'Big section heading', icon: Heading1, apply: c => c.setHeading({ level: 1 }).run() },
    { label: 'Heading 2', description: 'Medium heading', icon: Heading2, apply: c => c.setHeading({ level: 2 }).run() },
    { label: 'Heading 3', description: 'Small heading', icon: Heading3, apply: c => c.setHeading({ level: 3 }).run() },
    { label: 'Bullet list', description: 'Simple bulleted list', icon: List, apply: c => c.toggleBulletList().run() },
    { label: 'Numbered list', description: 'Ordered list', icon: ListOrdered, apply: c => c.toggleOrderedList().run() },
    { label: 'Task list', description: 'Track to-dos', icon: ListTodo, apply: c => c.toggleTaskList().run() },
    { label: 'Table', description: '3×3 Markdown table', icon: TableIcon, apply: c => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    { label: 'Code block', description: 'Fenced code', icon: Braces, apply: c => c.setCodeBlock().run() },
    { label: 'Quote', description: 'Capture a quote', icon: Quote, apply: c => c.toggleBlockquote().run() },
    { label: 'Divider', description: 'Horizontal rule', icon: Minus, apply: c => c.setHorizontalRule().run() },
    { label: 'Image', description: 'Upload an image file', icon: ImagePlus, apply: c => { c.run(); pickImage(); } },
    ...(pickAttachment ? [{ label: 'Attach file', description: 'PDF, audio or video up to 8 MiB', icon: Paperclip,
      apply: (c: ChainedCommands) => { c.run(); pickAttachment(); } }] : []),
    { label: 'Block reference', description: 'Embed a block by its ID', icon: Code, apply: c => {
      const blockId = prompt('Block ID to embed (get one via "Copy block id" in the toolbar):');
      if (blockId) c.insertContent({ type: 'blockRef', attrs: { blockId } }).run();
    } },
    { label: 'Wiki link', description: privateNote?'Link to a private note':'Link to a page', icon: Link2, apply: c => c.insertContent('[[').run() },
  ];
}

function wikiLinks(query: string, pages: { title: string }[], short = false): Choice[] {
  const title = query.trim();
  const term = title.toLowerCase();
  const matches = pages.map(page => page.title).filter(t => t.trim() && t.toLowerCase().includes(term));
  const exact = matches.find(t => t.toLowerCase() === term);
  const link = (target: string, existing: boolean): Choice => ({
    label: existing ? target : 'Link to “' + target + '”',
    description: !existing&&short ? 'Open the link to create this note later.' : undefined,
    icon: existing ? FileText : Link2,
    apply: c => c.insertContent([
      { type: 'text', text: short ? target.split('/').at(-1) || target : target, marks: [{ type: 'wikiLink', attrs: { target } }] },
      { type: 'text', text: ' ' },
    ]).run(),
  });
  const options = Array.from(new Set(exact ? [exact, ...matches] : matches)).slice(0, 8).map(t => link(t, true));
  if (title && !exact) options.push(link(title, false));
  return options;
}

export default function EditorSuggestions({ editor, pickImage, pickAttachment, targets, images = true }: {
  editor: Editor; pickImage: () => void; pickAttachment?: () => void; targets?: { title: string }[]; images?: boolean;
}) {
  const pages = useApp(s => s.pages);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    const update = () => {
      setTrigger(editor.isFocused ? readTrigger(editor) : null);
      setIndex(0);
    };
    const close = () => setTrigger(null);
    // TipTap emits selectionUpdate before update for changes to the document.
    // Moving the caret alone should only dismiss the previous suggestion.
    editor.on('update', update).on('selectionUpdate', close).on('blur', close);
    return () => { editor.off('update', update).off('selectionUpdate', close).off('blur', close); };
  }, [editor]);

  const options = !trigger ? [] : trigger.kind === 'blocks'
    ? blocks(pickImage,!!targets,pickAttachment).filter(item => !(targets && item.label === 'Block reference') &&
        !(!images && item.label === 'Image') && item.label.toLowerCase().includes(trigger.query.toLowerCase()))
    : wikiLinks(trigger.query, targets ?? pages, !!targets);
  const selected = Math.min(index, options.length - 1);

  function choose(option: Choice) {
    if (!trigger) return;
    setTrigger(null);
    const current = readTrigger(editor);
    if (!current || current.from !== trigger.from || current.to !== trigger.to ||
        current.kind !== trigger.kind || current.query !== trigger.query) return;
    // Use the same transaction for the trigger and the replacement, including undo.
    option.apply(editor.chain().focus().deleteRange({ from: trigger.from, to: trigger.to }));
  }

  useLayoutEffect(() => {
    if (!list.current) return;
    const content = editor.view.dom;
    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.key === 'Escape') setTrigger(null);
      else if (selected < 0) return;
      else if (event.key === 'ArrowDown') setIndex((selected + 1) % options.length);
      else if (event.key === 'ArrowUp') setIndex((selected + options.length - 1) % options.length);
      else if (event.key === 'Enter' || event.key === 'Tab') choose(options[selected]);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    content.addEventListener('keydown', keydown, true);
    content.setAttribute('aria-controls', id);
    if (selected >= 0) {
      content.setAttribute('aria-activedescendant', id + '-' + selected);
      list.current.children[selected]?.scrollIntoView({ block: 'nearest' });
    }
    return () => {
      content.removeEventListener('keydown', keydown, true);
      content.removeAttribute('aria-controls');
      content.removeAttribute('aria-activedescendant');
    };
  });

  const visible = trigger && (trigger.kind === 'wiki' || options.length > 0);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !trigger) return;
    const viewport = window.visualViewport;
    const place = (event?: Event) => {
      if (event?.target === el || editor.isDestroyed) return;
      const rect = editor.view.coordsAtPos(trigger.to);
      const top = viewport?.offsetTop ?? 0;
      const left = viewport?.offsetLeft ?? 0;
      const width = viewport?.width ?? innerWidth;
      const bottom = top + (viewport?.height ?? innerHeight);
      const below = bottom - rect.bottom - 14;
      const above = rect.top - top - 14;
      const flip = below < 240 && above > below;
      el.style.width = Math.min(288, width - 16) + 'px';
      el.style.maxHeight = Math.max(0, Math.min(288, flip ? above : below)) + 'px';
      const x = Math.max(left + 8, Math.min(left + width - el.offsetWidth - 8, rect.left));
      el.style.left = x + 'px';
      el.style.top = (flip ? rect.top - el.offsetHeight - 6 : rect.bottom + 6) + 'px';
      el.style.transformOrigin = (rect.left - x) + 'px ' + (flip ? 'bottom' : 'top');
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
    };
  }, [editor, trigger, options.length]);

  if (!visible) return null;
  return createPortal(
    <div ref={list} id={id} role="listbox" aria-label={trigger.kind === 'wiki' ? (targets ? 'Link to note' : 'Link to page') : 'Blocks'}
      className="fixed z-50 set-card p-1 overflow-y-auto overscroll-contain shadow-pop"
      onMouseDown={event => event.preventDefault()}>
      {options.map(({ icon: Icon, label, description }, i) => (
        <button type="button" tabIndex={-1} role="option" key={i} id={id + '-' + i}
          aria-selected={i === selected} aria-label={label}
          className="w-full min-h-11 flex items-center gap-3 rounded-md px-3 py-1.5 text-left aria-selected:bg-set-accent/20"
          onPointerMove={event => { if (event.pointerType === 'mouse' && i !== selected) setIndex(i); }}
          onClick={() => choose(options[i])}>
          <Icon size={16} aria-hidden="true" className="shrink-0 text-set-dim" />
          <span className="min-w-0 break-words text-sm">
            {label}
            {description && <span className="block text-xs text-set-dim">{description}</span>}
          </span>
        </button>
      ))}
      {options.length === 0 && <p className="px-3 py-2 text-sm text-set-dim">{targets?'Type a note title…':'Type a page title…'}</p>}
    </div>, document.body);
}
