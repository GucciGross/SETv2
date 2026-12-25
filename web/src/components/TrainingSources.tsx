import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, Download, Upload, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { lessonLimit, sourceError, sourceFormats, sourceTypes, textLimit, type PracticeSummary, type TrainingDraft, type TrainingPreview } from '../lib/trainingImport';
import { previewSources, trainingSheetCsv, type SourceResult } from '../lib/trainingSources';

interface Preview {
  draft: TrainingDraft;
  warnings: string[];
}
interface Props {
  onPractice?: (file:File,summary:PracticeSummary,preview:Preview)=>void;
  endpoint: string;
  existing?: Preview;
  onChange: (dirty: boolean) => void;
  onReady: (preview: Preview, sources: SourceResult[]) => void;
  onCancel: () => void;
}

const control = 'set-btn-ghost grid size-11 shrink-0 place-items-center disabled:opacity-40';
const templateUrl = 'data:text/csv;charset=utf-8,' + encodeURIComponent('\ufeff' + trainingSheetCsv);

const example = `# Library desk handover

## Open the desk

1. Count the loan kits on the shelf.
2. Compare the count with the previous handover.
3. Record any difference in the shift log.

## Check returned kits

Each kit needs a numbered case, a reading light and a charging cable.

Q: A kit comes back without its cable. What should you do?
A: Put the kit on the incomplete shelf and note the missing cable in the shift log.`;

export default function TrainingSources({ endpoint, existing, onChange, onReady, onCancel, onPractice }: Props) {
  const formatId = useId();
  const [showFormat, setShowFormat] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState('');
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<{ message: string; picker?: boolean }>();
  const pickerIssue = useRef<HTMLParagraphElement>(null);
  const [progress, setProgress] = useState<{ ready: SourceResult[]; failed: boolean }>();
  const request = useRef<AbortController>();
  const input = useRef<HTMLInputElement>(null);
  const paste = useRef<HTMLTextAreaElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const focus = useRef<number | 'submit'>();
  const remaining = lessonLimit - (existing?.draft.lessons.length ?? 0);
  const busy = !!progress && !progress.failed;
  const current = progress?.ready.length ?? 0;
  const dirty = !!files.length || !!text;

  useLayoutEffect(() => { onChange(dirty); }, [dirty, onChange]);
  useEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    if (error?.picker) pickerIssue.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  useLayoutEffect(() => {
    if (focus.current == null) return;
    const target = focus.current === 'submit' ? submit.current : list.current?.children[focus.current] as HTMLElement | undefined;
    (target ?? choose.current)?.focus();
    focus.current = undefined;
  }, [files, progress]);
  // Keep the active row in the list viewport without moving the page or
  // taking keyboard focus from the stop button.
  useLayoutEffect(() => {
    const el = list.current;
    const row = el?.children[current] as HTMLElement | undefined;
    if (!progress || !el || !row) return;
    if (row.offsetTop < el.scrollTop) el.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight) {
      el.scrollTop = row.offsetTop + row.offsetHeight - el.clientHeight;
    }
  }, [progress, current]);

  function add(incoming: FileList | null) {
    if (!incoming?.length || busy) return;
    if (text.trim()) { setError({ picker: true, message: 'Preview or clear the pasted text first.' }); return; }
    const next = [...files, ...Array.from(incoming)];
    if (next.length > remaining) {
      setError({ picker: true, message: 'Choose up to ' + remaining + (remaining === 1 ? ' more file.' : ' more files.') });
      return;
    }
    for (const file of next) {
      const issue = sourceError(file);
      if (issue) { setError({ picker: true, message: file.name + ' — ' + issue }); return; }
    }
    setError(undefined);
    setProgress(undefined);
    setFiles(next);
  }

  function arrange(index: number, offset: -1 | 0 | 1) {
    const next = [...files];
    const [file] = next.splice(index, 1);
    if (offset) next.splice(index + offset, 0, file);
    focus.current = Math.min(index + offset, next.length - 1);
    setProgress(undefined);
    setFiles(next);
    setError(undefined);
  }

  function stop() {
    request.current?.abort();
    request.current = undefined;
    focus.current = 'submit';
    setProgress(undefined);
  }

  async function preview() {
    if (request.current || (!files.length && !text.trim())) return;
    if (text.length > textLimit) { setError({ message: 'Shorten the pasted text to 200,000 characters.' }); return; }
    const controller = new AbortController();
    request.current = controller;
    setError(undefined);
    const batch = files.length ? files : [new File([text], 'Training.md', { type: 'text/markdown' })];
    const ready: SourceResult[] = [];
    setProgress({ ready: [], failed: false });
    try {
      const result = await previewSources(batch, existing, async file => {
        controller.signal.throwIfAborted();
        try {
          return await api.upload<TrainingPreview>(endpoint + '/preview', [file], undefined, controller.signal);
        } catch (e) {
          if (e instanceof ApiError && e.status < 500) throw e;
          throw new Error('Could not read this document. Try again or paste its text.');
        }
      }, source => {
        controller.signal.throwIfAborted();
        ready.push(files.length ? source : { ...source, name: 'Pasted text' });
        if (ready.length < batch.length) setProgress({ ready: [...ready], failed: false });
      });
      if (controller.signal.aborted) return;
      if (result.practice) {
        if (!onPractice) throw Error('Open Import training to review this author package with its exercises.');
        onPractice(batch[0],result.practice,result);
      } else onReady(result, ready);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError({ message: e instanceof Error ? e.message : 'Could not read this document.' });
      request.current = undefined;
      focus.current = 'submit';
      setProgress({ ready, failed: true });
    }
  }

  return <div className="mt-4 space-y-3 sm:mt-6 sm:space-y-5">
    <fieldset disabled={busy} className="min-w-0 space-y-2 sm:space-y-4">
      <div>
        <input ref={input} type="file" multiple hidden aria-label="Training document" accept={sourceTypes}
          onChange={event => { add(event.target.files); event.target.value = ''; }} />
        <div className={'flex flex-col gap-2 rounded-xl border border-dashed p-3 sm:flex-row sm:items-center sm:gap-4 sm:p-6 motion-safe:transition-colors ' +
            (dragging ? 'bg-set-accent/10 border-set-accent' : 'bg-set-panel border-set-border')}
          onDragOver={e => { e.preventDefault(); if (!busy) setDragging(true); }}
          onDragLeave={e => {
            if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDragging(false);
          }}
          onDrop={e => { e.preventDefault(); setDragging(false); add(e.dataTransfer.files); }}>
          <div className="min-w-0 sm:flex-1">
            <p className="hidden text-base font-semibold sm:block">Drop documents or SET courses here</p>
            <div id={formatId + '-types'} className="text-[0.8125rem] leading-5 text-set-dim sm:mt-1 sm:text-sm">
              <p>{sourceFormats} · 10 MiB<span className="sr-only"> per file</span></p>
              <p>SET course · ZIP 36 MiB, JSON 10 MiB</p>
            </div>
          </div>
          <button ref={choose} autoFocus type="button" aria-describedby={formatId + '-types' + (error?.picker ? ' ' + formatId + '-error' : '')}
            className="set-btn inline-flex min-h-11 items-center justify-center gap-2 max-sm:w-full" onClick={() => input.current?.click()}>
            <Upload size={16} strokeWidth={1.8} aria-hidden />
            {files.length ? 'Add files' : 'Choose files'}
          </button>
        </div>
        {error?.picker && <p ref={pickerIssue} id={formatId + '-error'} role="alert"
          className="mt-2 scroll-my-20 break-words text-set-err">{error.message}</p>}
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2">
          <button type="button" aria-expanded={showFormat} aria-controls={formatId}
            className="group inline-flex min-h-11 items-center gap-1 rounded text-set-dim hover:text-set-text"
            onClick={() => setShowFormat(!showFormat)}>
            CSV and TSV format
            <ChevronDown size={15} aria-hidden className="group-aria-expanded:rotate-180 motion-safe:group-hover:transition-transform" />
          </button>
          <a href={templateUrl} download="Library desk handover.csv"
            className="inline-flex min-h-11 items-center gap-1.5 rounded font-medium underline underline-offset-4 motion-safe:active:scale-[.97]">
            <Download size={15} aria-hidden /><span><span className="sr-only">Download </span>CSV template</span>
          </a>
        </div>
        <p id={formatId} hidden={!showFormat} className="border-l-2 border-set-accent pl-4 leading-relaxed text-set-dim">
          Use one row per lesson with <strong className="text-set-text">Lesson title</strong> and{' '}
          <strong className="text-set-text">Lesson text</strong>. <strong className="text-set-text">Lesson note</strong> is optional.
          For practice, include both <strong className="text-set-text">Question</strong> and{' '}
          <strong className="text-set-text">Answer</strong>. Save as UTF-8 CSV or TSV.
        </p>
      </div>
      {files.length ? <>
        <p className="text-set-dim" role="status">
          {files.length === 1 ? '1 file selected.' : files.length + ' files selected. Lessons follow this order.'}
        </p>
        {files.some(file => /\.(zip|json)$/i.test(file.name)) && <p className="text-set-dim">
          Import the SET course ZIP directly to keep its media. Assignments and progress stay in the original workspace.
        </p>}
        {files.some(file => /\.(docx|pptx)$/i.test(file.name)) && <p className="text-set-dim">
          Check formatting, reading order and embedded images in the preview.
          {files.some(file => /\.pptx$/i.test(file.name)) && ' Hidden slides and speaker notes are skipped.'}
        </p>}
        {files.some(file => /\.pdf$/i.test(file.name)) && <p className="text-set-dim">
          PDFs import as text. Use DOCX to keep formatting and embedded images.
        </p>}
        <ol ref={list} aria-label="Training documents" className="relative max-h-64 overflow-y-auto overscroll-contain border-y border-set-border">
          {files.map((file, i) => {
            const count = progress?.ready[i]?.count;
            const active = !!progress && current === i;
            const failed = active && progress.failed;
            return <li key={i} tabIndex={-1} aria-current={active ? 'step' : undefined}
              className="relative flex min-h-16 items-center gap-1 pl-1 focus-visible:outline-offset-[-2px]">
              {i < files.length - 1 && <span aria-hidden className="absolute left-[11px] top-1/2 h-full w-px bg-set-border">
                <span className={`block h-full bg-set-accent motion-safe:transition-[clip-path] ease-out ${count
                  ? '[clip-path:inset(0)]' : '[clip-path:inset(0_0_100%_0)]'}`} />
              </span>}
              <span aria-hidden className={`relative mr-1 grid size-4 shrink-0 place-items-center rounded-full border ${count
                ? 'border-set-accent bg-set-accent set-ink-accent' : failed ? 'border-set-err bg-set-bg text-set-err'
                : active ? 'border-set-accent bg-set-bg' : 'border-set-border bg-set-panel'}`}>
                {count ? <Check size={11} strokeWidth={3} /> : failed ? <X size={11} /> : active &&
                  <span className="size-2 rounded-full bg-set-accent" />}
              </span>
              <div className="min-w-0 flex-1 break-words py-2">
                <p className="font-medium">{i + 1}. {file.name}</p>
                <p className={`text-xs tabular-nums ${failed ? 'text-set-err' : active ? 'text-set-accent' : 'text-set-dim'}`}>
                  {count ? `Ready · ${count} ${count === 1 ? 'lesson' : 'lessons'}`
                    : failed ? 'Failed' : active ? 'Reading…' : progress?.failed ? 'Not read' : 'Queued'}
                </p>
              </div>
              {files.length > 1 && <>
                <button type="button" aria-label={'Move ' + file.name + ' up'} className={control} disabled={!i}
                  onClick={() => arrange(i, -1)}><ArrowUp size={15} aria-hidden /></button>
                <button type="button" aria-label={'Move ' + file.name + ' down'} className={control} disabled={i === files.length - 1}
                  onClick={() => arrange(i, 1)}><ArrowDown size={15} aria-hidden /></button>
              </>}
              <button type="button" aria-label={'Remove ' + file.name} className={control}
                onClick={() => arrange(i, 0)}><X size={16} aria-hidden /></button>
            </li>;
          })}
        </ol>
      </> : <>
        <div>
          <div className="flex min-h-11 items-center justify-between gap-2">
            <label htmlFor="training-text" className="text-base font-semibold">Paste text</label>
            {!existing && (!text || text === example) && (
              <button type="button" className="min-h-11 font-medium underline decoration-set-dim/60 underline-offset-4" onClick={() => {
                setText(text ? '' : example);
                setError(undefined);
                paste.current?.focus();
              }}>{text ? 'Clear example' : 'Try an example'}</button>
            )}
          </div>
          <textarea id="training-text" ref={paste} value={text} rows={3} className="set-input mt-1 block resize-y px-3 py-2 text-base leading-6 sm:min-h-36"
            placeholder={existing ? 'Lesson text or Markdown' : 'Text or Markdown'} aria-describedby="import-format"
            onChange={e => { setText(e.target.value); setError(undefined); }} />
        </div>
        <p id="import-format" className="!mt-1.5 text-sm text-set-dim">
          {existing ? 'Start each lesson with ## or split it in preview.' : 'Use # for the title and ## for each lesson.'}
        </p>
      </>}
    </fieldset>
    {error && !error.picker && <p role="alert" className="break-words text-set-err">{error.message}
      {progress?.failed && files.length > 1 && <span className="mt-1 block text-set-dim">No lessons added. Preview again to retry all files.</span>}
    </p>}
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-set-border pt-3 sm:pt-4">
      {busy ? <>
        <p role="status" className="text-set-dim tabular-nums">
          {files.length > 1 ? `Reading document ${current + 1} of ${files.length}…` : 'Reading document…'}
        </p>
        <button type="button" className="set-btn min-h-11" onClick={stop}>Stop preview</button>
      </> : <>
        <button type="button" className="set-btn-ghost min-h-11" onClick={onCancel}>
          {existing ? 'Back to lessons' : 'Cancel'}
        </button>
        <button ref={submit} type="button" className="set-btn-primary min-h-11" disabled={!files.length && !text.trim()}
          onClick={preview}>Preview lessons</button>
      </>}
    </div>
  </div>;
}
