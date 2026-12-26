import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bold, Heading2, Italic, List, Quote, Trash2, Undo2 } from 'lucide-react';
import { formatDraft, type Format, type TextRange } from '../lib/draftFormatting';
import { draftLimit, reviewResult, type Review } from '../lib/draftReview';
import type { DraftContent } from '../lib/pageDrafts';
import { DraftSwitch } from './DraftSwitch';

const tools = [
  { type: 'heading', name: 'Heading', icon: Heading2 },
  { type: 'bold', name: 'Bold', icon: Bold },
  { type: 'italic', name: 'Italic', icon: Italic },
  { type: 'list', name: 'Bullet list', icon: List },
  { type: 'quote', name: 'Block quote', icon: Quote },
] as const;

function FormattingTools({ format }: { format: (type: Format) => void }) {
  const [tip, setTip] = useState<Format>();
  const timeout = useRef<ReturnType<typeof setTimeout>>();
  const instantUntil = useRef(0);
  useEffect(() => () => clearTimeout(timeout.current), []);
  function hide() {
    clearTimeout(timeout.current);
    if (tip) instantUntil.current = performance.now() + 350;
    setTip(undefined);
  }
  useEffect(() => {
    if (!tip) return;
    // A hover tooltip can be open while focus is still in the document.
    function dismiss(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      hide();
    }
    document.addEventListener('keydown', dismiss, true);
    return () => document.removeEventListener('keydown', dismiss, true);
  }, [tip]);
  function show(key: Format, keyboard = false) {
    clearTimeout(timeout.current);
    if (keyboard || performance.now() < instantUntil.current) setTip(key);
    else timeout.current = setTimeout(() => setTip(key), 400);
  }
  return <div className="draft-format" role="group" aria-label="Format Markdown">
    {tools.map(({ type, icon: Icon, name }) =>
      <button key={type} type="button" aria-label={name}
        aria-keyshortcuts={type === 'bold' ? 'Control+B Meta+B' : type === 'italic' ? 'Control+I Meta+I' : undefined}
        onPointerEnter={e => { if (e.pointerType === 'mouse') show(type); }}
        onFocus={e => { if (e.currentTarget.matches(':focus-visible')) show(type, true); }}
        onPointerLeave={hide} onBlur={hide} onMouseDown={e => e.preventDefault()}
        onClick={() => { hide(); format(type); }}>
        <Icon size={17} aria-hidden />
        {tip === type && <span className="draft-tip" role="tooltip">{name}</span>}
      </button>)}
  </div>;
}

type Props = {
  draft: DraftContent; review: Review | null; undo?: string;
  edit: (changes: Partial<DraftContent>) => void; discard: () => void;
  replaceText: (text: string) => void;
  select: (range: TextRange | null) => void;
};

export function DraftDocument({ draft, review, edit, select, discard, undo, replaceText }: Props) {
  const body = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<TextRange>();
  const [compare, setCompare] = useState<'original' | 'proposed'>('original');
  const proposed = review && compare === 'proposed';
  const text = proposed ? reviewResult(review, draft.text).text : draft.text;
  const tooLong = text.length > draftLimit;
  useLayoutEffect(() => {
    const range = pending.current;
    if (!range || !body.current) return;
    pending.current = undefined;
    body.current.focus({ preventScroll: true });
    body.current.setSelectionRange(range.from, range.to);
    select(range.from === range.to ? null : range);
  }, [text, select]);
  useEffect(() => { if (!review) setCompare('original'); }, [review]);

  function format(type: Format) {
    if (!body.current || review) return;
    const { selectionStart: from, selectionEnd: to } = body.current;
    const result = formatDraft(draft.text, { from, to }, type);
    pending.current = result.selection;
    replaceText(result.text);
  }

  return <>
    <div className="draft-document-bar">
      {review ? <DraftSwitch label="Review text" value={compare} onChange={setCompare}
        options={[{ id: 'original', label: 'Original' }, { id: 'proposed', label: 'Accepted edits' }]} />
        : <FormattingTools format={format} />}
      {undo !== undefined && !review ? <button className="set-btn-ghost" onClick={() => edit({ text: undo })}>
        <Undo2 size={15} aria-hidden />Undo</button>
        : <span className="draft-format-hint">{review ? 'Read only' : 'Markdown'}</span>}
    </div>
    <div className="draft-writing">
      <textarea rows={1} className="draft-title set-display" aria-label="Draft title" value={draft.title} readOnly={!!review}
        placeholder="Untitled" maxLength={160} onChange={e => edit({ title: e.target.value.replace(/[\r\n]+/g, ' ') })}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); body.current?.focus(); }
        }} />
      <textarea ref={body} aria-label={proposed ? 'Preview of accepted edits' : 'Draft text'} className="draft-body"
        value={text} readOnly={!!review} placeholder={proposed ? 'Accept a section or choose a conflict answer to preview it here.' : 'Start writing or add a source…'}
        onChange={e => edit({ text: e.target.value })}
        onKeyDown={e => {
          if (review || e.nativeEvent.isComposing || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
          const key = e.key.toLowerCase();
          if (key !== 'b' && key !== 'i') return;
          e.preventDefault();
          format(key === 'b' ? 'bold' : 'italic');
        }}
        onSelect={e => {
          if (review) return;
          const { selectionStart: from, selectionEnd: to } = e.currentTarget;
          select(from === to ? null : { from, to });
        }} />
      <div className="draft-document-stats">
        <span className={tooLong ? 'text-set-err' : ''}>
          {text.length.toLocaleString()} / {draftLimit.toLocaleString()} characters
        </span>
        {!review && <button className="set-btn-ghost" onClick={discard}><Trash2 size={14} aria-hidden />Discard draft</button>}
      </div>
    </div>
  </>;
}

// Preserve the exact text that will be sent, including Markdown markers.
// Highlight heading lines without parsing HTML, following links or fetching media.
export function ReviewedText({ draft }: { draft: DraftContent }) {
  const pieces = draft.text.split(/^(#{1,6} [^\n]+)$/gm);
  return <article className="draft-paper" aria-label="Reviewed text">
    <div className="draft-reading">
      <h3 className="set-display">{draft.title}</h3>
      <p>{pieces.map((piece, i) => i % 2 ? <strong key={i}>{piece}</strong> : piece)}</p>
    </div>
  </article>;
}
