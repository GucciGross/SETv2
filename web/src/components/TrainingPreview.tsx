import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Eye, X } from 'lucide-react';
import { mdToDoc, type TNode } from '../lib/markdown';
import { referencedAssets, type Lesson, type TrainingAsset, type TrainingDraft } from '../lib/trainingImport';
import type { Recall } from '../lib/learningPaths';
import type { ProcedureLesson } from '../lib/procedureUpdate';

function externalAddress(value: string) {
  if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return url;
  } catch { /* Keep an invalid link inert. */ }
}

function LessonMedia({node}: {node: TNode}) {
  const [failed, setFailed] = useState(false);
  const src = String(node.attrs?.src ?? '');
  const kind = node.type === 'youtube' ? 'video' : node.type;
  const alt = String(node.attrs?.alt || node.attrs?.title || '');
  const url = externalAddress(src);
  if (url) return <a href={url.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
    className="inline-flex min-h-11 items-center gap-2 underline underline-offset-4">
    Open {alt || kind} on {url.hostname} ↗
  </a>;
  if (!/^\/api\/files\/[0-9a-f-]{36}$/i.test(src)) return <span>{alt || 'Media unavailable'}</span>;
  if (failed) return <span className="text-set-warn" role="status">{alt || kind} unavailable.{' '}
    <a className="underline" href={src} target="_blank" rel="noopener noreferrer">Open file</a></span>;
  const onError = () => setFailed(true);
  if (kind === 'image') return <a href={src} target="_blank" rel="noopener noreferrer" title="Open full image">
    <img alt={alt || 'Lesson image'} src={src} onError={onError} loading="lazy" decoding="async" className="object-contain" />
  </a>;
  const props = {src, controls:true,preload:'none',onError, 'aria-label':alt || 'Lesson '+kind,
    className:'my-3 block w-full max-w-full rounded-lg'};
  return kind === 'audio' ? <audio {...props} /> : <video {...props} playsInline />;
}

type LocalMedia = Map<string, { url: string; kind: string }>;
const safeMedia = /^(?:image\/(?:png|jpeg|gif|webp|avif)|audio\/(?:mpeg|wav|x-wav|ogg|mp4|webm)|video\/(?:mp4|webm|ogg))$/;

type TextEdit = (doc: TNode, run: TNode, value: string) => void;

export function DraftLessonBody({ lesson: { content, markdown }, assets, onEdit }: {
  lesson: Lesson; assets?: TrainingAsset[]; onEdit?: TextEdit;
}) {
  const [media, setMedia] = useState<LocalMedia>();
  const document = useMemo(() => {
    try { return content ?? mdToDoc(markdown); }
    catch { /* Show the source while a Markdown edit is incomplete. */ }
  }, [content, markdown]);

  // Decode each distinct file once for this lesson. No import-supplied URL
  // reaches an element, even when someone edits the Markdown in the draft.
  const ids = document ? referencedAssets([{ content: document, markdown }], assets).map(file => file.id).join(',') : '';
  useEffect(() => {
    if (!ids || !assets?.length) { setMedia(undefined); return; }
    const urls: LocalMedia = new Map();
    const referenced = new Set(ids.split(','));
    for (const { id, data, mime } of assets) {
      if (!referenced.has(id)) continue;
      if (!safeMedia.test(mime) || !/^[a-f0-9]{64}$/.test(id)) continue;
      try {
        const bytes = atob(data);
        const buffer = new Uint8Array(bytes.length);
        for (let i = 0; i < bytes.length; i++) buffer[i] = bytes.charCodeAt(i);
        const url = URL.createObjectURL(new Blob([buffer], { type: mime }));
        urls.set('media/' + id, { url, kind: mime.split('/')[0] });
      } catch { /* Leave undecodable media inert. */ }
    }
    setMedia(urls);
    return () => urls.forEach(({ url }) => URL.revokeObjectURL(url));
  }, [ids, assets]);

  if (!document) return <p className="whitespace-pre-wrap">{markdown}</p>;
  if (!markdown.trim() && !content) return <p className="text-set-dim">No lesson text yet.</p>;
  return <>{renderNode(document, media, onEdit && ((run, value) => onEdit(document, run, value)))}</>;
}

type RunEdit = (run: TNode, value: string) => void;

// The browser owns the caret and undo history until blur. Only plain text
// leaves the span. Never persist or reinsert user-supplied HTML.
function EditableRun({ node, change }: { node: TNode; change: RunEdit }) {
  const span = useRef<HTMLSpanElement>(null);
  const value = node.text ?? '';
  useLayoutEffect(() => {
    if (span.current && span.current.textContent !== value) span.current.textContent = value;
  }, [value]);
  return <span ref={span} role="textbox" aria-label={'Edit text ' + value.slice(0, 64)}
    className="cursor-text rounded-sm hover:bg-set-accent/10 focus:outline focus:outline-2 focus:outline-set-accent"
    contentEditable="plaintext-only" onDrop={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || !['Escape', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') event.currentTarget.textContent = value;
      event.currentTarget.blur();
    }}
    onBlur={event => {
      const text = event.currentTarget.textContent ?? '';
      if (text !== value) change(node, text);
    }} />;
}

// Only a server-reviewed snapshot may activate workspace files and links.
// Drafts can render bundled bytes only. No editor plugin or frame is mounted.
function renderNode(node: TNode, source?: 'reviewed' | 'shared' | LocalMedia, edit?: RunEdit): ReactNode {
  const links = source === 'reviewed' || source === 'shared';
  const children = node.content?.map((child, i) => <Fragment key={i}>{renderNode(child, source, edit)}</Fragment>);
  switch (node.type) {
    case 'text': {
      let text: ReactNode = edit ? <EditableRun node={node} change={edit} /> : node.text;
      for (const mark of node.marks ?? []) {
        if (mark.type === 'bold') text = <strong>{text}</strong>;
        if (mark.type === 'italic') text = <em>{text}</em>;
        if (mark.type === 'strike') text = <s>{text}</s>;
        if (mark.type === 'underline') text = <u>{text}</u>;
        if (mark.type === 'subscript') text = <sub>{text}</sub>;
        if (mark.type === 'superscript') text = <sup>{text}</sup>;
        if (mark.type === 'highlight') text = <mark>{text}</mark>;
        if (mark.type === 'code') text = <code>{text}</code>;
        if (!links && mark.type === 'link') text = <span className="underline decoration-dotted underline-offset-4">{text}</span>;
        if (links && mark.type === 'link') {
          const href = String(mark.attrs?.href ?? '');
          if (externalAddress(href) || (/^(?:mailto:|tel:|#|\/(?!\/)|\.{1,2}\/)/i.test(href) && !/[\x00-\x1f\\]/.test(href)))
            text = <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{text}</a>;
        }
        if (links && mark.type === 'wikiLink') text = <span className="font-medium" title={mark.attrs?.target}>{text}</span>;
      }
      return text;
    }
    case 'heading': return node.attrs?.level === 1 || (source === 'shared' && node.attrs?.level === 2) ? <h2>{children}</h2> : <h3>{children}</h3>;
    case 'paragraph': return <p className="whitespace-pre-wrap">{children}</p>;
    case 'blockquote': return <blockquote>{children}</blockquote>;
    case 'horizontalRule': return <hr />;
    case 'codeBlock': return <pre><code>{children}</code></pre>;
    case 'bulletList': return <ul>{children}</ul>;
    case 'hardBreak': case 'hard_break': return <br />;
    case 'orderedList': return <ol start={node.attrs?.start}>{children}</ol>;
    case 'listItem': return <li>{children}</li>;
    case 'taskList': return <ul data-type="taskList">{children}</ul>;
    case 'taskItem': return <li>
      <label><input type="checkbox" disabled checked={!!node.attrs?.checked}
        aria-label={node.content?.[0]?.content?.map(item => item.text).join('') || 'Task'} /></label>
      <div>{children}</div>
    </li>;
    case 'table': return <div className="overflow-x-auto"><table><tbody>{children}</tbody></table></div>;
    case 'tableRow': return <tr>{children}</tr>;
    case 'tableHeader': case 'tableCell': {
      const Cell = node.type === 'tableHeader' ? 'th' : 'td';
      return <Cell colSpan={node.attrs?.colspan} rowSpan={node.attrs?.rowspan}
        style={{textAlign:node.attrs?.alignment ?? undefined}}>{children}</Cell>;
    }
    case 'blockRef': return <p className="text-set-dim">{source === 'shared'
      ? 'The referenced text isn’t part of this shared page.' : 'Referenced content is hidden in preview.'}</p>;
    case 'image': case 'youtube': case 'audio': case 'video': {
      if (source === 'shared' && !externalAddress(String(node.attrs?.src ?? '')))
        return <span className="text-set-dim">{node.attrs?.alt || 'Workspace attachment'} (private)</span>;
      if (links) return <LessonMedia key={node.attrs?.src} node={node} />;
      const asset = source?.get(node.attrs?.src);
      const label = String(node.attrs?.alt || node.attrs?.title || 'Lesson ' + node.type);
      if (!asset || asset.kind !== node.type) return <span className="text-set-dim">[{label} unavailable]</span>;
      if (node.type === 'image') return <img alt={label} src={asset.url} decoding="async" className="object-contain" />;
      const props = { src: asset.url, controls: true, preload: 'none', 'aria-label': label, className: 'my-3 block w-full rounded-lg' };
      return node.type === 'audio' ? <audio {...props} /> : <video {...props} playsInline />;
    }
    default: return children;
  }
}

/** Public links contain Markdown only. Never load the workspace document or its attachments. */
export function sharedPageBody(markdown: string) {
  if (!markdown.trim()) return <p className="text-set-dim">This page is empty.</p>;
  try {
    return renderNode(mdToDoc(markdown), 'shared');
  } catch {
    return <p className="whitespace-pre-wrap">{markdown}</p>;
  }
}

export function lessonBody(markdown: string, content?: TNode) {
  if (content?.type === 'doc') return renderNode(content, 'reviewed');
  if (!markdown.trim()) return <p className="text-set-dim">No lesson text yet.</p>;
  try {
    return renderNode(mdToDoc(markdown));
  } catch {
    // A draft may contain unfinished Markdown. Keep the original readable.
    return <p className="whitespace-pre-wrap">{markdown}</p>;
  }
}

export function ReviewedLesson({lesson}:{lesson?:ProcedureLesson}) {
  const [open,setOpen]=useState(false);
  if (!lesson) return null;
  return <details className="mt-2 border-t border-set-border text-sm [overflow-wrap:anywhere]"
    onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer py-3 font-medium">Review lesson · {lesson.title}</summary>
    {open && <div className="prose-set pb-3 text-base leading-relaxed">{lessonBody(lesson.markdown,lesson.content)}</div>}
  </details>;
}

function RecallPreview({ recall, read }: { recall: Recall; read: () => void }) {
  const [shown, setShown] = useState(false);
  const answer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (shown) answer.current?.focus();
  }, [shown]);

  return <>
    <label className="mt-4 block">Your answer <span className="text-set-dim">(optional)</span>
      <textarea className="set-input mt-2 block resize-y text-base leading-relaxed" rows={3} maxLength={4000} autoComplete="off"
        placeholder="Try answering from memory." />
    </label>
    <div className="mt-4 flex flex-wrap items-center gap-x-5">
      <button type="button" aria-expanded={shown} className="set-btn min-h-11"
        onClick={() => setShown(!shown)}>{shown ? 'Hide answer' : 'Show answer'}</button>
      <button type="button" className="min-h-11 font-medium underline underline-offset-4"
        onClick={() => { setShown(false); read(); }}>Read lesson</button>
    </div>
    {shown && <div ref={answer} tabIndex={-1} className="mt-4 border-l-2 border-set-accent pl-4 focus:outline-none">
      <h4 className="set-kicker">Lesson answer</h4>
      <p className="mt-1 whitespace-pre-wrap text-base leading-relaxed">{recall.answer.trim()}</p>
    </div>}
  </>;
}

interface Props {
  draft: TrainingDraft;
  index: number;
}

export default function TrainingPreview({ draft, index }: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" aria-haspopup="dialog" className="set-btn-ghost inline-flex min-h-11 items-center gap-2"
      onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        setOpen(true);
      }}>
      <Eye size={16} aria-hidden />Preview as learner
    </button>
    {open && <PreviewDialog draft={draft} index={index} close={() => setOpen(false)} />}
  </>;
}

function PreviewDialog({ draft, index, close }: Props & { close: () => void }) {
  const [step, setStep] = useState(index);
  const [practicing, setPracticing] = useState(false);
  const [pointerTurn, setPointerTurn] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const lesson = draft.lessons[step];
  const title = lesson.title.trim() || 'Untitled lesson';
  const recall = lesson.recall?.question.trim() && lesson.recall.answer.trim() ? lesson.recall : undefined;
  const last = step === draft.lessons.length - 1;
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useLayoutEffect(() => {
    body.current!.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
    if (!pointerTurn || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animation = body.current!.animate([
      { opacity: 0.6, transform: `translateX(${pointerTurn * 6}px)` },
      { opacity: 1, transform: 'translateX(0)' },
    ], { duration: 150, easing: 'cubic-bezier(.23, 1, .32, 1)' });
    return () => animation.cancel();
  }, [step, pointerTurn, practicing]);

  function turn(direction: -1 | 1, detail: number) {
    setPracticing(false);
    setPointerTurn(detail ? direction : 0);
    setStep(step + direction);
  }

  return <dialog ref={dialog} aria-label="Learner preview" onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); close(); }}
    className="fixed inset-x-0 mx-auto my-auto w-full max-w-3xl max-h-none overflow-hidden bg-set-panel p-0 text-sm text-set-text shadow-pop backdrop:bg-black/60 open:flex flex-col md:rounded-xl md:border md:border-set-border md:max-h-[min(52rem,calc(var(--set-viewport-height,100dvh)-2rem))]"
    style={{ top: 'var(--set-viewport-top, 0px)', height: 'var(--set-viewport-height, 100dvh)' }}>
    <header className="flex shrink-0 items-center gap-2 border-b border-set-border pl-4 pr-1 pt-[var(--set-safe-top)] sm:py-1 sm:pl-7 sm:pr-3">
      <span className="mr-auto inline-flex items-center gap-2 font-semibold"><Eye size={16} aria-hidden className="hidden text-set-dim sm:block" />Learner preview</span>
      <span id="preview-step" className="tabular-nums text-set-dim">Step {step + 1} of {draft.lessons.length}</span>
      <button type="button" aria-label="Close preview" className="set-btn-ghost grid size-11 place-items-center"
        onClick={close}><X size={18} aria-hidden /></button>
    </header>
    <div className="h-0.5 shrink-0 bg-set-border" aria-hidden>
      <div className={`h-full origin-left bg-set-accent ${pointerTurn ? 'motion-safe:transition-transform ease-out' : ''}`}
        style={{ transform: `scaleX(${(step + 1) / draft.lessons.length})` }} />
    </div>
    <article ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6 [overflow-wrap:anywhere] sm:px-12 sm:py-9">
      <p className="set-kicker">{practicing ? title : draft.title.trim() || 'Untitled path'}</p>
      <h2 ref={heading} aria-describedby="preview-step" tabIndex={-1} className="set-display mt-2 whitespace-pre-wrap text-3xl focus:outline-none sm:text-4xl">
        {practicing && recall ? recall.question.trim() : title}
      </h2>
      {!practicing && <>
        {lesson.note?.trim() && <p className="mt-5 whitespace-pre-wrap border-l-2 border-set-accent pl-4 leading-relaxed">{lesson.note.trim()}</p>}
        <div className="prose-set mt-5 text-base leading-relaxed">
          <DraftLessonBody key={step} lesson={lesson} assets={draft.assets} />
        </div>
        {recall ? <button type="button" className="set-btn mt-6 inline-flex min-h-11 items-center gap-2"
          onClick={() => { setPointerTurn(0); setPracticing(true); }}>Try question <ArrowRight size={15} aria-hidden /></button>
          : lesson.recall && <p className="mt-6 text-set-dim">Finish the question and answer in your draft to try them here.</p>}
      </>}
      {/* Keep the local response when rereading, then clear it on the next lesson. */}
      {recall && <div key={step} hidden={!practicing}>
        <RecallPreview recall={recall} read={() => setPracticing(false)} />
      </div>}
    </article>
    <footer className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-t border-set-border px-3 pt-2 sm:px-6 pb-[max(0.5rem,var(--set-safe-bottom))]">
      {step > 0 && <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5"
        onClick={event => turn(-1, event.detail)}><ArrowLeft size={16} aria-hidden />Previous</button>}
      <button type="button" className="set-btn-primary ml-auto inline-flex min-h-11 items-center gap-1.5 motion-reduce:!transition-none motion-reduce:active:!transform-none"
        onClick={event => last ? close() : turn(1, event.detail)}>
        {last ? 'Back to draft' : 'Next lesson'}{!last && <ArrowRight size={16} aria-hidden />}
      </button>
    </footer>
  </dialog>;
}
