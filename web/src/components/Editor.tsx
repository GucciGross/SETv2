import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  useEditor, EditorContent, Mark, markInputRule, mergeAttributes, Node, NodeViewWrapper,
  ReactNodeViewRenderer, Extension, type Extension as Ext,
} from '@tiptap/react';
import { Plugin, Selection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import Underline from '@tiptap/extension-underline';
import HighlightExt from '@tiptap/extension-highlight';
import ImageExt from '@tiptap/extension-image';
import Youtube from '@tiptap/extension-youtube';
import { Youtube as YoutubeIcon } from 'lucide-react';
import { mdToDoc, docToMd, safeLinkAddress, type TNode } from '../lib/markdown';
import EditorLink, { selectedLink } from './EditorLink';
import { uuid } from '../lib/utils';
import { api, ApiError } from '../lib/api';
import EditorSuggestions from './EditorSuggestions';
import { TableActions } from './TableActions';
import PageTaskMarker from './PageTaskMarker';
import EditorToolbar, { ToolbarButton as Btn } from './EditorToolbar';
import {
  Bold, Italic, Code, Heading1, Heading2, Heading3, List, ListOrdered, ListTodo,
  Quote, Minus, Undo2, Redo2, Table as TableIcon, ImagePlus, Highlighter, Shapes, Paperclip,
  Strikethrough, Underline as UnderlineIcon, Link2, Copy, Braces, Focus, TextCursorInput,
} from 'lucide-react';

/* ------------------------- custom extensions ------------------------- */

export const WikiLink = Mark.create({
  name: 'wikiLink',
  addAttributes() {
    return { target: { default: null } };
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-wikilink]',
        getAttrs: (el) => ({ target: (el as HTMLElement).getAttribute('data-target') }),
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(
        { 'data-wikilink': '', 'data-target': HTMLAttributes.target ?? '', class: 'wikilink' },
        this.options.readOnly ? { role: 'link', tabindex: '0' } : {},
      ),
      0,
    ];
  },
  addInputRules() {
    return [
      markInputRule({
        find: /\[\[([^[\]\n]+)\]\]$/,
        type: this.type,
        getAttributes: (m) => ({ target: (m[1] ?? '').trim() }),
      }),
    ];
  },
});

/** Tags the top-level block holding the cursor with `active-block` — the hook
 * focus mode's CSS dims everything else against. Cheap: one node decoration. */
const ActiveBlock = Extension.create({
  name: 'activeBlock',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          decorations(state) {
            const { $from, $to } = state.selection;
            if ($from.depth < 1 || $from.depth !== $to.depth) return DecorationSet.empty;
            return DecorationSet.create(state.doc, [
              Decoration.node($from.before(1), $from.after(1), { class: 'active-block' }),
            ]);
          },
        },
      }),
    ];
  },
});

/** Persistent block IDs on paragraphs/headings (block-level references). */
const BlockIdAttr = Extension.create({  name: 'blockIdAttr',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          blockId: {
            default: null,
            parseHTML: (el) => el.getAttribute('data-block-id') || null,
            renderHTML: (attrs) => (attrs.blockId ? { 'data-block-id': attrs.blockId } : {}),
          },
        },
      },
    ];
  },
});

/** ((blockId)) embed — renders the referenced block's text. */
const BlockRef = Node.create({
  name: 'blockRef',
  group: 'block',
  atom: true,
  addAttributes() {
    return { blockId: { default: null } };
  },
  parseHTML() {
    return [{ tag: 'div[data-block-ref]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-block-ref': '', 'data-block-id': HTMLAttributes.blockId ?? '' })];
  },
  addNodeView() {
    return ReactNodeViewRenderer(BlockRefView);
  },
});

function BlockRefView({ node, editor }: any) {
  const [data, setData] = useState<{ pageId: string; pageTitle: string; text: string } | null>(null);
  const blockId = node.attrs.blockId;
  useEffect(() => {
    const spaceId = (editor.storage?.set?.spaceId as string) ?? new URLSearchParams(location.search).get('space');
    if (!blockId) return;
    const path = window.location.pathname.match(/space\/([0-9a-f-]{36})/);
    const sid = path?.[1];
    if (!sid) return;
    api.get(`/spaces/${sid}/blocks/${blockId}`).then((r) => setData(r)).catch(() => setData(null));
  }, [blockId, editor]);
  return (
    <NodeViewWrapper>
      <div
        className="border-l-2 border-violet-400/60 bg-violet-400/5 rounded-r-lg px-3 py-2 my-2 text-sm cursor-pointer hover:bg-violet-400/10"
        data-block-ref
        data-block-id={blockId}
        title={data ? `From: ${data.pageTitle}` : 'Block reference'}
        onClick={() => {
          if (data) {
            const path = window.location.pathname.match(/space\/([0-9a-f-]{36})/);
            if (path) window.location.hash = '';
            if (data && path) {
              window.history.pushState({}, '', `/app/space/${path[1]}/page/${data.pageId}`);
              window.dispatchEvent(new PopStateEvent('popstate'));
            }
          }
        }}
      >
        {data ? (
          <>
            <div className="text-[10px] text-violet-300 mb-0.5"> {data.pageTitle}</div>
            <div className="text-set-text/90 line-clamp-3">{data.text}</div>
          </>
        ) : (
          <span className="text-set-dim text-xs">block reference ({blockId?.slice(0, 8)}…)</span>
        )}
      </div>
    </NodeViewWrapper>
  );
}

/* ------------------------- editor ------------------------- */

export interface EditorHandle {
  getMarkdown: () => string;
}

const Illustration=lazy(()=>import('./canvas/Illustration'));

interface EditorProps {
  canvasSpace?: string;
  taskIndex?: number;
  privateNote?: { targets: { title: string }[]; upload?: (file: File, kind: 'image' | 'attachment') => Promise<string>; toolbar: boolean };
  markdown: string;
  content?: TNode;
  readOnly?: boolean;
  onSave: (md: string, content?: TNode) => void;
  onTyping?: (flush: () => void) => void;
  onWikiClick?: (target: string) => void;
  debounceMs?: number;
  /** Called with the live TipTap instance (used by the guide agent's editor bridge). */
  onReady?: (editor: any | null) => void;
}

// The standard node view accepts a click and immediately reverts it in a
// read-only editor. Readers need the checked state without an active control.
const ReaderTaskItem = TaskItem.extend({
  addNodeView: null,
  renderHTML({ node, HTMLAttributes }) {
    return ['li', HTMLAttributes,
      ['label', ['input', { type: 'checkbox', disabled: '', checked: node.attrs.checked ? '' : null,
        'aria-label': node.firstChild?.textContent || 'Task' }]],
      ['div', 0]];
  },
});

function localPlayer(name: 'audio' | 'video') {
  return Node.create({
    name, group: 'block', atom: true,
    addAttributes: () => ({ src: { default: null }, alt: { default: '' } }),
    renderHTML({ node }) {
      const { src, alt } = node.attrs;
      if (!/^\/api\/files\/[0-9a-f-]{36}$/i.test(src)) return ['p', {}, 'Choose a workspace media file.'];
      return [name, { src, controls: '', preload: 'none', class: 'max-w-full', 'aria-label': alt || name }];
    },
  });
}

const privateImageUrl = /^\/api\/files\/notes\/[a-f0-9-]{36}$/;
const NoteImage = ImageExt.extend({
  parseHTML() {
    return [{ tag: 'img[src]', getAttrs: el => privateImageUrl.test(el.getAttribute('src') ?? '') ? {} : false }];
  },
  renderHTML({ node }) {
    const { src, alt } = node.attrs;
    return privateImageUrl.test(src) ? ['img', { src, alt: alt ?? '' }] : ['span', {}, alt || 'Image'];
  },
});

function pageExtensions(readOnly: boolean, privateNote = false) {
  return [
    StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
    Link.configure({ openOnClick: false }),
    TaskList,
    (readOnly ? ReaderTaskItem : TaskItem).configure({ nested: true }),
    ...(readOnly ? [WikiLink.configure({ readOnly })] : [
      Placeholder.configure({ placeholder: 'Start writing or type / for blocks' }),
      WikiLink,
      ActiveBlock,
    ]),
    BlockIdAttr,
    ...(!privateNote ? [BlockRef] : []),
    Table.configure({ resizable: false, renderWrapper: true }),
    TableRow,
    TableHeader,
    TableCell,
    Underline,
    HighlightExt,
    ...(privateNote ? [NoteImage.configure({ inline: true, allowBase64: false })] : [
    ImageExt.configure({ inline: true, allowBase64: false }),
    localPlayer('audio'),
    localPlayer('video'),
    Youtube.configure({ controls: true, nocookie: true, width: 640, height: 360 }),
    ]),
  ] as Ext[];
}

// Keep writer shortcuts, uploads, autosave and the editable agent bridge unmounted for readers.
function noteBlock(block: TNode): TNode {
  if (['video','audio','youtube','blockRef'].includes(block.type)) {
    return { type: 'paragraph', content: [{ type: 'text', text: docToMd({ type: 'doc', content: [block] }) || ' ' }] };
  }
  if (block.type === 'image' && !privateImageUrl.test(block.attrs?.src)) {
    return { type: 'text', text: `![${block.attrs?.alt ?? ''}](${block.attrs?.src ?? ''})` };
  }
  const marks = block.marks?.filter(mark=>mark.type!=='link'||safeLinkAddress(mark.attrs?.href));
  return { ...block, ...(marks && {marks}), ...(block.content && {content:block.content.map(noteBlock)}) };
}

function pageDocument(markdown: string, rich?: TNode, privateNote = false) {
  // A blank record has no blocks. ProseMirror needs a text block for a caret.
  const doc = rich?.type === 'doc' && rich.content?.length ? rich : mdToDoc(markdown);
  return doc.content?.length ? (privateNote ? noteBlock(doc) : doc) : { type: 'doc', content: [{ type: 'paragraph' }] };
}

function PageReader({ markdown, content: rich, onWikiClick, taskIndex, privateNote }: Pick<EditorProps, 'privateNote' | 'markdown' | 'content' | 'onWikiClick' | 'taskIndex'>) {
  const content = useMemo(() => pageDocument(markdown, rich, !!privateNote), [markdown, rich, !!privateNote]);
  const editor = useEditor({
    editable: false,
    shouldRerenderOnTransaction: false,
    extensions: pageExtensions(true, !!privateNote),
    content,
    editorProps: { attributes: { role: 'document', 'aria-label': 'Page content', tabindex: '0' } },
  }, [content]);

  const followWikiLink = (event: React.MouseEvent | React.KeyboardEvent) => {
    const link = (event.target as Element).closest<HTMLElement>('[data-wikilink]');
    if (!link) return;
    event.preventDefault();
    onWikiClick?.(link.dataset.target ?? '');
  };
  return (
    <>
      {editor && taskIndex != null && <PageTaskMarker editor={editor} markdown={markdown} index={taskIndex}/>}
      <EditorContent editor={editor} className="prose-set max-w-none pt-2"
        onClick={followWikiLink} onKeyDown={event => { if (event.key === 'Enter') followWikiLink(event); }} />
    </>
  );
}

export default function Editor({ readOnly = false, ...props }: EditorProps) {
  return readOnly ? <PageReader privateNote={props.privateNote} taskIndex={props.taskIndex} markdown={props.markdown} content={props.content} onWikiClick={props.onWikiClick} /> : <PageEditor {...props} />;
}

function PageEditor({ markdown, content, canvasSpace, taskIndex, privateNote, onSave, onTyping, onWikiClick, onReady, debounceMs = 700 }: EditorProps) {
  const lastSavedRef = useRef({ markdown, content });
  function save(doc: import('@tiptap/pm/model').Node) {
    const json = doc.toJSON() as TNode;
    const md = docToMd(json);
    // Compare through the same schema so default node attributes do not
    // turn ordinary Markdown into an unreproducible rich document.
    let rich: TNode | undefined = json;
    try {
      if (doc.eq(doc.type.schema.nodeFromJSON(pageDocument(md)))) rich = undefined;
    } catch { /* A block outside the Markdown subset needs its full JSON. */ }
    lastSavedRef.current = { markdown: md, content: rich };
    onSave(md, rich);
  }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const clickRef = useRef(onWikiClick);
  clickRef.current = onWikiClick;
  const editorSelf = useRef<any>(null);
  // focus mode + typewriter scrolling — writer comforts, remembered per browser
  const [focusMode, setFocusMode] = useState(() => localStorage.getItem('set_editor_focus') === '1');
  const [typewriter, setTypewriter] = useState(() => localStorage.getItem('set_editor_typewriter') === '1');
  useEffect(() => {
    localStorage.setItem('set_editor_focus', focusMode ? '1' : '0');
  }, [focusMode]);
  useEffect(() => {
    localStorage.setItem('set_editor_typewriter', typewriter ? '1' : '0');
  }, [typewriter]);

  const [drawing,showDrawing]=useState(false);
  const [link,showLink]=useState<ReturnType<typeof selectedLink>>();
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState<{ file: File; message: string; page: string } | null>(null);
  const media = (file: File) => !!privateNote && /\.(?:pdf|mp3|wav|mp4|webm)$/i.test(file.name);

  const uploadFile = async (file: File): Promise<string | null> => {
    const page = window.location.pathname;
    const path = page.match(/space\/([0-9a-f-]{36})/);
    if (!path) return null;
    setUploading(count => count + 1);
    setUploadError(null);
    try {
      if (privateNote) {
        if (!privateNote.upload) throw new Error('Upload permission required');
        const instance = editorSelf.current;
        const src = await privateNote.upload(file, media(file) ? 'attachment' : 'image');
        // The first save can replace /new with a stable ID during upload.
        return instance && instance === editorSelf.current && !instance.isDestroyed ? src : null;
      }
      const r = await api.upload(`/spaces/${path[1]}/files`, [file]);
      if (window.location.pathname !== page || editorSelf.current?.isDestroyed) return null;
      return `/api/files/${r.files[0].id}`;
    } catch (error) {
      const message = privateNote ? (error instanceof ApiError && [403,409,413,422].includes(error.status)
        ? error.message : 'Upload failed. Check the connection and try again.') :
        error instanceof ApiError && error.status === 413
        ? 'Image exceeds the upload limit or available storage.'
        : 'Image upload failed. Check the connection and try again.';
      setUploadError({ file, message, page });
      return null;
    } finally { setUploading(count => count - 1); }
  };

  async function insertFile(file: File, at?: number) {
    const instance = editorSelf.current as import('@tiptap/core').Editor | null;
    if (!instance || instance.isDestroyed) return;
    let pos = at ?? instance.state.selection.from;
    let moved = false;
    const track = ({ transaction }: { transaction: Transaction }) => {
      pos = transaction.mapping.map(pos);
      moved ||= transaction.selectionSet || transaction.docChanged;
    };
    instance.on('transaction', track);
    const src = await uploadFile(file);
    instance.off('transaction', track);
    if (!src || instance.isDestroyed || instance !== editorSelf.current) return;
    const label = file.name.replace(/[\x00-\x1f\x7f[\]\\]/g, '_').slice(0,180);
    const nodes: TNode[] = [];
    if (media(file)) {
      const { nodeBefore, nodeAfter } = instance.state.doc.resolve(pos);
      if (nodeBefore?.text && /\S$/.test(nodeBefore.text)) nodes.push({ type:'text', text:' ' });
      nodes.push({ type:'text', text:label, marks:[{ type:'link', attrs:{ href:src } }] });
      if (nodeAfter?.text && /^\S/.test(nodeAfter.text)) nodes.push({ type:'text', text:' ' });
    } else nodes.push({ type:'image', attrs:{ src } });
    if (!moved && at === undefined) instance.commands.focus();
    instance.commands.insertContentAt(pos, nodes, { updateSelection: !moved });
  }

  // TipTap rerenders the toolbar on transactions. Parse the starting document
  // once per editor. The revision effect below handles later remote changes.
  const [initialDocument] = useState(() => pageDocument(markdown, content, !!privateNote));
  const editor = useEditor({
    extensions: pageExtensions(false, !!privateNote),
    content: initialDocument,
    editorProps: {
      attributes: { role: 'textbox', 'aria-label': privateNote ? 'Note content' : 'Page content', 'aria-multiline': 'true', 'aria-autocomplete': 'list',
        'aria-placeholder': 'Start writing or type / for blocks' },
      handleKeyDown: (view,event) => {
        // Commit the move before ProseMirror's deferred focus check can restore
        // the clicked position while WebKit is still reporting the native move.
        if (event.key === 'Home' && event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && !event.isComposing) {
          const start = Selection.atStart(view.state.doc);
          if (start.empty && !start.eq(view.state.selection)) {
            view.dispatch(view.state.tr.setSelection(start).scrollIntoView());
            return true;
          }
        }
        if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k'
          && !view.state.selection.empty && editorSelf.current) {
          event.preventDefault();
          event.stopPropagation();
          showLink(selectedLink(editorSelf.current));
          return true;
        }
        return false;
      },
      handleClick: (_view, pos, event) => {
        const target = (event.target as HTMLElement).closest('.wikilink');
        if (target) {
          clickRef.current?.(target.getAttribute('data-target') ?? '');
          return true;
        }
        if ((event.target as HTMLElement).closest('a[href]') && editorSelf.current && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
          showLink(selectedLink(editorSelf.current,pos));
          return true;
        }
        return false;
      },
      handlePaste: (view, event) => {
        const image = Array.from(event.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/') || media(f));
        if (image) {
          event.preventDefault();
          const pos = view.state.selection.from;
          void insertFile(image, pos);
          return true;
        }
        return false;
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false;
        const image = Array.from(event.dataTransfer?.files ?? []).find((f) => f.type.startsWith('image/') || media(f));
        if (image) {
          event.preventDefault();
          const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.from;
          void insertFile(image, pos);
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor }) => {
      if (timer.current) clearTimeout(timer.current);
      const doc = editor.state.doc;
      const flush = () => {
        if (!timer.current) return;
        clearTimeout(timer.current);
        timer.current = null;
        save(doc);
      };
      timer.current = setTimeout(flush, debounceMs);
      onTyping?.(flush);
    },
  });

  // remote updates (collab refresh) — but never clobber with our own save echo
  useEffect(() => {
    if (!editor) return;
    if (markdown === lastSavedRef.current.markdown && content === lastSavedRef.current.content) return;
    lastSavedRef.current = { markdown, content };
    if (timer.current) return;
    const next = pageDocument(markdown, content, !!privateNote);
    // JSON from a save receipt has a new identity. Replacing an equivalent
    // document would collapse selections and push a spurious undo step.
    try {
      if (editor.state.doc.eq(editor.schema.nodeFromJSON(next))) return;
    } catch { /* setContent handles older blocks outside the current schema. */ }
    const sel = editor.state.selection;
    editor.commands.setContent(next, false);
    editor.commands.setTextSelection(Math.min(sel.from, editor.state.doc.content.size));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markdown, content]);

  // expose the live editor to the guide agent bridge
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  useEffect(() => {
    if (editor && readyRef.current) readyRef.current(editor);
    return () => {
      if (readyRef.current) readyRef.current(null);
    };
  }, [editor]);

  // typewriter scrolling — every cursor move or keystroke re-pins the writing
  // line a bit above the vertical middle of the scroll view
  const typewriterRef = useRef(typewriter);
  typewriterRef.current = typewriter;
  useEffect(() => {
    if (!editor) return;
    let queued = false;
    const follow = () => {
      queued = false;
      if (!typewriterRef.current) return;
      try {
        const scroller = editor.view.dom.closest('.overflow-y-auto') as HTMLElement | null;
        if (!scroller) return;
        const cursor = editor.view.coordsAtPos(editor.state.selection.head);
        const rect = scroller.getBoundingClientRect();
        const delta = cursor.top - (rect.top + rect.height * 0.42);
        if (Math.abs(delta) > 8) scroller.scrollBy({ top: delta, behavior: 'auto' });
      } catch { /* coords can throw across a fresh setContent */ }
    };
    const queue = () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(follow);
      }
    };
    editor.on('transaction', queue);
    return () => {
      editor.off('transaction', queue);
    };
  }, [editor]);

  // focus mode: Esc steps back out (menus get first claim), Ctrl/Cmd+Shift+F toggles
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFocusMode((v) => !v);
        return;
      }
      if (e.key === 'Escape' && focusMode) {
        setFocusMode(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusMode]);


  if (!editor) return null;
  editorSelf.current = editor;

  const pickFile = (accept: string) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) void insertFile(file);
    };
    input.click();
  };

  const pickImage = () => pickFile('image/*');
  const pickAttachment = privateNote?.upload ? () => pickFile('.pdf,.mp3,.wav,.mp4,.webm') : undefined;

  const copyBlockId = async () => {
    // assign (or reuse) a permanent id on the current block and copy it
    const { from, to } = editor.state.selection;
    let nodePos = editor.state.doc.resolve(from);
    while (nodePos.depth > 0 && !['paragraph', 'heading'].includes(nodePos.parent.type.name)) {
      nodePos = editor.state.doc.resolve(nodePos.before());
    }
    const target = nodePos.parent;
    if (!['paragraph', 'heading'].includes(target.type.name)) {
      alert('Place the cursor inside a paragraph or heading first.');
      return;
    }
    let blockId = target.attrs.blockId;
    if (!blockId) {
      blockId = uuid();
      editor.chain().focus().updateAttributes(target.type.name, { blockId }).setTextSelection({ from, to }).run();
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      save(editor.state.doc);
    }
    await navigator.clipboard.writeText(blockId);
    editor.chain().focus().setTextSelection({ from, to }).run();
    alert(`Block ID copied: ${blockId}\n\nEmbed it anywhere with ((${blockId})) or the /Block reference menu.`);
  };

  const linkSelection = () => showLink(selectedLink(editor));

  return (
    <div>
      {(!privateNote || privateNote.toolbar) && <EditorToolbar>
        <Btn icon={Bold} title="Bold" active={editor.isActive('bold')} action={() => editor.chain().focus().toggleBold().run()} />
        <Btn icon={Italic} title="Italic" active={editor.isActive('italic')} action={() => editor.chain().focus().toggleItalic().run()} />
        <Btn icon={UnderlineIcon} title="Underline" active={editor.isActive('underline')} action={() => editor.chain().focus().toggleUnderline().run()} />
        <Btn icon={Strikethrough} title="Strikethrough" active={editor.isActive('strike')} action={() => editor.chain().focus().toggleStrike().run()} />
        <Btn icon={Highlighter} title="Highlight" active={editor.isActive('highlight')} action={() => editor.chain().focus().toggleHighlight().run()} />
        <Btn icon={Code} title="Inline code" active={editor.isActive('code')} action={() => editor.chain().focus().toggleCode().run()} />
        <Btn icon={Link2} title="Link" active={editor.isActive('link')} action={linkSelection} />
        <span className="w-px h-4 bg-set-border mx-1" />
        <Btn icon={Heading1} title="Heading 1" active={editor.isActive('heading', { level: 1 })} action={() => editor.chain().focus().toggleHeading({ level: 1 }).run()} />
        <Btn icon={Heading2} title="Heading 2" active={editor.isActive('heading', { level: 2 })} action={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} />
        <Btn icon={Heading3} title="Heading 3" active={editor.isActive('heading', { level: 3 })} action={() => editor.chain().focus().toggleHeading({ level: 3 }).run()} />
        <span className="w-px h-4 bg-set-border mx-1" />
        <Btn icon={List} title="Bullet list" active={editor.isActive('bulletList')} action={() => editor.chain().focus().toggleBulletList().run()} />
        <Btn icon={ListOrdered} title="Numbered list" active={editor.isActive('orderedList')} action={() => editor.chain().focus().toggleOrderedList().run()} />
        <Btn icon={ListTodo} title="Task list" active={editor.isActive('taskList')} action={() => editor.chain().focus().toggleTaskList().run()} />
        <Btn icon={Quote} title="Quote" active={editor.isActive('blockquote')} action={() => editor.chain().focus().toggleBlockquote().run()} />
        <Btn icon={TableIcon} title="Insert table" action={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} />
        {(!privateNote || privateNote.upload) && <Btn icon={ImagePlus} title="Insert image" action={pickImage} />}
        {pickAttachment && <Btn icon={Paperclip} title="Attach PDF, audio or video" action={pickAttachment} />}
        {!privateNote&&canvasSpace&&<Btn icon={Shapes} title="Insert from Canvas" action={()=>showDrawing(true)} />}
        {!privateNote && <Btn icon={YoutubeIcon} title="Embed YouTube video" active={editor.isActive('youtube')} action={() => {
          const url = prompt('YouTube video URL:');
          if (url) editor.chain().focus().setYoutubeVideo({ src: url }).run();
        }} />}
        <Btn icon={Braces} title="Code block" active={editor.isActive('codeBlock')} action={() => editor.chain().focus().toggleCodeBlock().run()} />
        <Btn icon={Minus} title="Divider" action={() => editor.chain().focus().setHorizontalRule().run()} />
        {!privateNote && <Btn icon={Copy} title="Copy block id (for block references)" action={copyBlockId} />}
        <span className="w-px h-4 bg-set-border mx-1" />
        <Btn icon={Focus} title="Focus mode (Ctrl/⌘+Shift+F, Esc exits) — dim everything but the current block" active={focusMode} action={() => setFocusMode((v) => !v)} />
        <Btn icon={TextCursorInput} title="Typewriter scrolling — keep the writing line in view" active={typewriter} action={() => setTypewriter((v) => !v)} />
        <span className="ml-auto flex gap-0.5">
          <Btn icon={Undo2} title="Undo" action={() => editor.chain().focus().undo().run()} />
          <Btn icon={Redo2} title="Redo" action={() => editor.chain().focus().redo().run()} />
        </span>
      </EditorToolbar>}
      {link&&<EditorLink editor={editor} link={link} close={()=>showLink(undefined)}/>}
      {drawing&&canvasSpace&&!privateNote&&<Suspense fallback={<p role="status">Loading canvas…</p>}>
        <Illustration space={canvasSpace} close={()=>showDrawing(false)} insert={image=>{
          if(!editor.isDestroyed) editor.chain().focus().setImage(image).run();
        }}/>
      </Suspense>}
      {uploading > 0 && <p role="status" className="py-2 text-sm text-set-dim">{privateNote ? 'Uploading file…' : 'Uploading image…'}</p>}
      {uploadError && (privateNote || uploadError.page === window.location.pathname) && (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 text-sm">
          <span className="text-set-err pt-1">{uploadError.message}</span>
          <span className="flex gap-3">
            <button type="button" className="min-h-11 min-w-11 underline" onClick={() => void insertFile(uploadError.file)}>Retry</button>
            <button type="button" className="min-h-11 underline" onClick={() => setUploadError(null)}>Dismiss</button>
          </span>
        </div>
      )}
      {taskIndex != null && <PageTaskMarker editor={editor} markdown={markdown} index={taskIndex}/>}
      <EditorContent editor={editor} className={`prose-set max-w-none pt-2 ${focusMode ? 'editor-focus' : ''}`} />

      {editor.isActive('table') && <TableActions editor={editor}/>}
      <EditorSuggestions editor={editor} pickImage={pickImage} pickAttachment={pickAttachment} targets={privateNote?.targets} images={!privateNote || !!privateNote.upload} />
    </div>
  );
}
