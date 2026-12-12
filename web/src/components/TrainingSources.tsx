import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Upload, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { lessonLimit, sourceError, sourceTypes, textLimit, type TrainingDraft, type TrainingPreview } from '../lib/trainingImport';
import { previewSources } from '../lib/trainingSources';

interface Preview {
  draft: TrainingDraft;
  warnings: string[];
}
interface Props {
  endpoint: string;
  existing?: Preview;
  onChange: (dirty: boolean) => void;
  onReady: (preview: Preview, count: number) => void;
  onCancel: () => void;
}

const control = 'set-btn-ghost grid size-11 shrink-0 place-items-center disabled:opacity-40';

const example = `# Library desk handover

## Open the desk

1. Count the loan kits on the shelf.
2. Compare the count with the previous handover.
3. Record any difference in the shift log.

## Check returned kits

Each kit needs a numbered case, a reading light and a charging cable.

Q: A kit comes back without its cable. What should you do?
A: Put the kit on the incomplete shelf and note the missing cable in the shift log.`;

export default function TrainingSources({ endpoint, existing, onChange, onReady, onCancel }: Props) {
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState('');
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const request = useRef<AbortController>();
  const input = useRef<HTMLInputElement>(null);
  const paste = useRef<HTMLTextAreaElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const focus = useRef<number>();
  const remaining = lessonLimit - (existing?.draft.lessons.length ?? 0);
  const busy = !!progress;
  const dirty = !!files.length || !!text;

  useLayoutEffect(() => { onChange(dirty); }, [dirty, onChange]);
  useEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    if (focus.current == null) return;
    const row = list.current?.children[focus.current] as HTMLElement | undefined;
    (row ?? choose.current)?.focus();
    focus.current = undefined;
  }, [files]);

  function add(incoming: FileList | null) {
    if (!incoming?.length || busy) return;
    if (text.trim()) { setError('Preview or clear your pasted text before adding files.'); return; }
    const next = [...files, ...Array.from(incoming)];
    if (next.length > remaining) {
      setError('There is room for ' + remaining + (remaining === 1 ? ' more lesson.' : ' more lessons.') + ' Choose fewer documents.');
      return;
    }
    for (const file of next) {
      const issue = sourceError(file);
      if (issue) { setError(file.name + ' — ' + issue); return; }
    }
    setError('');
    setFiles(next);
  }

  function arrange(index: number, offset: -1 | 0 | 1) {
    const next = [...files];
    const [file] = next.splice(index, 1);
    if (offset) next.splice(index + offset, 0, file);
    focus.current = Math.min(index + offset, next.length - 1);
    setFiles(next);
    setError('');
  }

  function stop() {
    request.current?.abort();
    request.current = undefined;
    setProgress('');
    requestAnimationFrame(() => submit.current?.focus());
  }

  async function preview() {
    if (request.current || (!files.length && !text.trim())) return;
    if (text.length > textLimit) { setError('Shorten the pasted text to 200,000 characters.'); return; }
    const controller = new AbortController();
    request.current = controller;
    setError('');
    const batch = files.length ? files : [new File([text], 'Training.md', { type: 'text/markdown' })];
    try {
      const result = await previewSources(batch, existing, async (file, index) => {
        controller.signal.throwIfAborted();
        setProgress(batch.length > 1 ? 'Reading document ' + (index + 1) + ' of ' + batch.length + '…' : 'Reading document…');
        try {
          return await api.upload<TrainingPreview>(endpoint + '/preview', [file], undefined, controller.signal);
        } catch (e) {
          if (e instanceof ApiError && e.status < 500) throw e;
          throw new Error('Could not read this document. Try again or paste its text.');
        }
      });
      if (!controller.signal.aborted) onReady(result, batch.length);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : 'Could not read this document.');
      stop();
    }
  }

  return <div className="mt-5 space-y-4">
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className="contents">
        <input ref={input} type="file" multiple hidden aria-label="Training document" accept={sourceTypes}
          onChange={event => { add(event.target.files); event.target.value = ''; }} />
        <div className={'flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-4 sm:p-6 ' +
            (dragging ? 'bg-set-accent/10 border-set-accent' : 'bg-set-panel border-set-border')}
          onDragOver={e => { e.preventDefault(); if (!busy) setDragging(true); }}
          onDragLeave={e => {
            if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDragging(false);
          }}
          onDrop={e => { e.preventDefault(); setDragging(false); add(e.dataTransfer.files); }}>
          <Upload size={21} aria-hidden />
          <div className="min-w-0 flex-1 basis-44">
            <p className="font-medium">Drop documents here</p>
            <p className="mt-1 text-set-dim">DOCX, text-based PDF, Markdown or TXT · 10 MiB each</p>
          </div>
          <button ref={choose} autoFocus type="button" className="set-btn min-h-11" onClick={() => input.current?.click()}>
            {files.length ? 'Add files' : 'Choose files'}
          </button>
        </div>
      </div>
      {files.length ? <>
        <p className="text-set-dim" role="status">
          {files.length === 1 ? '1 file selected.' : files.length + ' files selected. Lessons will appear in this order.'}
        </p>
        <ol ref={list} className="max-h-64 divide-y divide-set-border overflow-y-auto overscroll-contain">
          {files.map((file, i) => <li key={i} tabIndex={-1} className="flex items-center gap-1 px-1 py-1 focus-visible:outline-offset-[-2px]">
            <span className="min-w-0 flex-1 break-words">{i + 1}. {file.name}</span>
            {files.length > 1 && <>
              <button type="button" aria-label={'Move ' + file.name + ' up'} className={control} disabled={!i}
                onClick={() => arrange(i, -1)}><ArrowUp size={15} aria-hidden /></button>
              <button type="button" aria-label={'Move ' + file.name + ' down'} className={control} disabled={i === files.length - 1}
                onClick={() => arrange(i, 1)}><ArrowDown size={15} aria-hidden /></button>
            </>}
            <button type="button" aria-label={'Remove ' + file.name} className={control}
              onClick={() => arrange(i, 0)}><X size={16} aria-hidden /></button>
          </li>)}
        </ol>
      </> : <>
        <div>
          <div className="flex min-h-11 items-center justify-between gap-2">
            <label htmlFor="training-text">Paste text</label>
            {!existing && (!text || text === example) && (
              <button type="button" className="min-h-11 font-medium underline underline-offset-4" onClick={() => {
                setText(text ? '' : example);
                setError('');
                paste.current?.focus();
              }}>{text ? 'Clear example' : 'Try an example'}</button>
            )}
          </div>
          <textarea id="training-text" ref={paste} value={text} rows={7} className="set-input block max-md:text-base"
            placeholder="Paste a procedure or Markdown here" aria-describedby="import-format"
            onChange={e => { setText(e.target.value); setError(''); }} />
        </div>
        <p id="import-format" className="text-set-dim">
          {text === example ? 'Preview both lessons, then choose Suggest questions to review two practice questions.'
            : existing ? 'Use ## for each lesson. You can split the text in the preview.'
            : 'Use # for the path title and ## for each lesson. You can split the text in the preview.'}
        </p>
      </>}
    </fieldset>
    {error && <p role="alert" className="break-words text-set-err">{error}</p>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      {busy ? <>
        <p role="status" className="text-set-dim tabular-nums">{progress}</p>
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
