import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AudioLines, CheckCircle2, Mic, Square, Upload, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { uuid } from '../lib/utils';
import { memoAccept, memoOrigin, memoResults, memoSelection, openMemo, reviewTasks, type MemoOrigin, type MemoPreview, type MemoReceipt, type MemoTask } from '../lib/voiceMemo';
import { useVoiceCapture } from './useVoiceCapture';
import { confirmDialog } from './Confirm';
import MemoTasks from './MemoTasks';

type Notebook = { id: string; title: string };
type Props = {
  spaceId: string;
  notebook?: Notebook;
  catalog?: { notebooks: Notebook[]; currentId?: string; loading: boolean; failed: boolean; reload: () => void };
  sourceOnly?: boolean;
  file?: File;
  onClose: () => void;
  onSaved: (id: string) => void;
};

function AudioPreview({ audio, remove }: { audio: File; remove: () => void }) {
  const player = useRef<HTMLAudioElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const url = URL.createObjectURL(audio);
    player.current!.src = url;
    return () => URL.revokeObjectURL(url);
  }, [audio]);
  return <div className="rounded-xl border border-set-border px-3 pb-3">
    <div className="flex items-center justify-between gap-2">
      <p className="break-all font-medium">{audio.name}</p>
      <button type="button" className="min-h-11 text-set-accent hover:underline" onClick={remove}>Remove</button>
    </div>
    <audio ref={player} hidden={failed} onError={() => setFailed(true)} className="w-full" controls preload="metadata" aria-label="Recording preview" />
    {failed && <p role="status" className="text-set-dim">This browser can’t play the clip. You can still try transcription or paste the text.</p>}
  </div>;
}

export default function RecorderModal({ spaceId, notebook, catalog, sourceOnly, file, onClose, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController>();
  const [created, setCreated] = useState<Notebook>();
  const [book, setBook] = useState(catalog?.currentId ?? catalog?.notebooks[0]?.id);
  // A catalog refresh must not silently change the destination during a recording.
  useEffect(() => {
    if (!book && catalog?.notebooks.length) setBook(catalog.notebooks[0].id);
  }, [catalog?.notebooks, book]);
  const nbId = notebook?.id ?? created?.id ?? (catalog?.notebooks.some(n => n.id === book) ? book! : '');
  const speech = useApiResource<{ available: boolean }>('/transcribe/available');
  const [origin, setOrigin] = useState<MemoOrigin>('transcript');
  const [title, setTitle] = useState('');
  const [fallback] = useState(() => 'Voice memo · ' + new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }));
  const [audio, setAudio] = useState<File>();
  const [transcript, setTranscript] = useState('');
  const [tags, setTags] = useState('');
  const [tasks, setTasks] = useState<MemoTask[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [correctionLine, setCorrectionLine] = useState<number>();
  const [checked, setChecked] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [previewed, setPreviewed] = useState('');
  const [receipt, setReceipt] = useState<MemoReceipt>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [requestId] = useState(uuid);
  const capture = useVoiceCapture(recording => {
    setAudio(recording);
    setOrigin('audio');
  }, setError);
  const recording = capture.phase !== 'idle';
  const tool = '/v1/spaces/' + spaceId + '/tools/';
  const source = '/notebooks/' + nbId;
  const { tasks: selected, actions, titles } = memoSelection(tasks);
  const dirty = !receipt && !!(transcript || audio || recording || title);
  const name = title.trim() || fallback;

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => { modal.close(); request.current?.abort(); };
  }, []);
  useLayoutEffect(() => {
    heading.current?.focus();
    dialog.current?.scrollTo(0, 0);
  }, [reviewing, receipt]);
  useLayoutEffect(() => {
    if (!error || busy) return;
    alert.current?.focus({ preventScroll: true });
    alert.current?.scrollIntoView({ block: 'nearest' });
  }, [error, busy]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function close() {
    if (busy === 'Saving…') return;
    if (dirty && !await confirmDialog({ title: 'Discard this memo?', body: 'The recording and edits in this window won’t be saved.',
      confirmLabel: 'Discard memo', cancelLabel: 'Keep editing', danger: true })) return;
    onClose();
  }

  async function choose(input: File) {
    setError('');
    setBusy('Reading file…');
    try {
      const result = await openMemo(input);
      setAudio(result.audio);
      setTranscript(result.transcript);
      setTitle(result.title);
      setOrigin(result.origin);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t read this file.');
    } finally { setBusy(''); }
  }
  useEffect(() => { if (file) void choose(file); }, [file]);

  async function createNotebook() {
    setError('');
    setBusy('Creating notebook…');
    try {
      const data = await api.post<{ notebook: Notebook }>('/spaces/' + spaceId + '/notebooks', { title: 'My Notebook' });
      setCreated(data.notebook);
      catalog?.reload();
    } catch { setError('Couldn’t create a notebook. Check your access and try again.'); }
    finally { setBusy(''); }
  }

  async function transcribe() {
    if (!audio || busy || !nbId) return;
    setError('');
    setBusy('Transcribing…');
    const controller = request.current = new AbortController();
    try {
      const data = await api.upload<{ transcript: string }>(source + '/transcribe/preview', [audio], undefined, controller.signal);
      if (!controller.signal.aborted) setTranscript(data.transcript);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof ApiError && error.status === 422
        ? 'No speech detected. Check the recording or paste a transcript.'
        : error instanceof ApiError && error.status === 403 ? 'You need permission to add notebook sources.'
        : error instanceof ApiError && error.status === 413 ? 'The recording is too large. Choose a shorter clip.'
        : 'Couldn’t transcribe this recording. Try again or paste the transcript.');
    } finally { if (!controller.signal.aborted) setBusy(''); }
  }

  async function preview() {
    if (!transcript.trim() || busy) return;
    setError('');
    setChecked('');
    if (transcript.trim().length > 300000) return setError('Shorten the transcript to 300,000 characters.');
    if (!title.trim()) setTitle(fallback);
    if (sourceOnly || previewed === transcript) return setReviewing(true);
    setBusy('Finding tasks…');
    try {
      const { result } = await api.post<{ result: MemoPreview }>(tool + 'preview_voice_memo', { arguments: { transcript } });
      setTasks(reviewTasks(result));
      setCorrectionLine(result.correctionLine);
      setSkipped(result.skipped);
      setPreviewed(transcript);
      setReviewing(true);
    } catch (error) {
      setError(error instanceof ApiError && error.status === 403 ? 'You need editor access to create tasks.'
        : 'Couldn’t check the transcript. Your edits are here. Try again.');
    } finally { setBusy(''); }
  }

  async function recheck() {
    if (busy) return;
    setBusy('Checking edits…');
    setError('');
    try {
      const edited = tasks.filter(t => t.edited && t.selected && t.text.trim());
      const { result } = await api.post<{ result: MemoPreview }>(tool + 'preview_voice_memo', {
        arguments: { transcript: edited.map(t => t.text.trim()).join('\n') },
      });
      let found = 0;
      const next = tasks.map(t => {
        if (!edited.includes(t)) return t;
        const action = result.tasks.find(row => row.text === t.text.trim())?.action;
        if (action?.available) found++;
        return { ...t, action, run: false, edited: false };
      });
      setTasks(next);
      setChecked(found ? 'Choose an action under each edited request.' : 'No matching actions. Your edits will be saved as tasks.');
    } catch { setError('Couldn’t check your edits. Try again or save them as tasks.'); }
    finally { setBusy(''); }
  }

  async function save() {
    if (!nbId || busy) return;
    const labels = tags.split(',').map(tag => tag.trim().replace(/^#+/, '').trim()).filter(Boolean);
    if (labels.length > 12 || labels.some(tag => tag.length > 48 || tag.includes('#')))
      return setError('Use up to 12 comma-separated tags, each up to 48 characters.');
    if (selected.some(text => !text)) return setError('Enter a task or clear its checkbox.');
    if (actions.length > 10) return setError('Choose up to 10 actions. Set the rest to “Task only”.');
    setBusy('Saving…');
    setError('');
    try {
      if (sourceOnly) {
        // Members with a custom source grant keep the ordinary source route.
        await api.post(source + '/sources', { name, text: transcript.trim(), kind: 'transcript' });
        onSaved(nbId);
        onClose();
      } else {
        const args = { notebookId: nbId, requestId, origin, title: name, transcript, tags: labels, tasks: selected,
          ...(actions.length && { actions }) };
        const { result } = await api.post<{ result: MemoReceipt }>(tool + 'import_voice_memo', { arguments: args });
        setReceipt(result);
        onSaved(nbId);
      }
    } catch (error) {
      setError(error instanceof ApiError && [400, 409].includes(error.status) ? error.message
        : error instanceof ApiError && error.status === 403 && actions.length ? 'Check your access or choose “Task only” and try again.'
        : error instanceof ApiError && [403, 404].includes(error.status) ? 'Check your access to this notebook.'
        : sourceOnly ? 'Couldn’t confirm the save. Check the notebook before trying again.'
        : 'Couldn’t confirm the save. You can retry without duplicating tasks.');
    } finally { setBusy(''); }
  }

  const hasText = !!transcript.trim();
  const canTranscribe = !!speech.data?.available && !!nbId;
  const audioStep = audio && !hasText;
  const taskCount = selected.length;
  const openCount = receipt ? receipt.taskCount - (receipt.receipts?.filter(r => r.status === 'created').length ?? 0) : 0;
  const submit = reviewing ? save : audioStep ? transcribe : preview;
  const ready = !!nbId && (reviewing || (audioStep ? canTranscribe : hasText));
  const workspace = '/app/space/' + spaceId;
  return <dialog ref={dialog} aria-labelledby="memo-heading"
    className="set-card fixed inset-x-0 bottom-[calc(var(--set-safe-bottom)+0.625rem)] top-auto mx-auto my-0 max-h-[calc(100dvh-var(--set-safe-bottom)-1.25rem)] w-[calc(100%-1.25rem)] max-w-[34rem] overflow-y-auto overscroll-contain p-0 text-sm text-set-text shadow-pop backdrop:bg-black/50 sm:inset-y-0 sm:my-auto"
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); void close(); }}
    onClick={event => { if (event.target === event.currentTarget && !dirty && !busy) onClose(); }}>
    <div className="px-4 py-4 sm:px-6 sm:py-5">
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="memo-heading" ref={heading} tabIndex={-1} className="flex items-center gap-2 text-xl font-bold tracking-tight outline-none">
            {receipt ? <CheckCircle2 className="shrink-0 text-set-ok" size={20} aria-hidden/> : <AudioLines className="shrink-0 text-set-accent" size={20} aria-hidden/>}
            {receipt ? receipt.repeated ? 'Already saved' : 'Memo saved' : reviewing ? 'Review memo' : 'Voice memo'}
          </h2>
          {(notebook || created) && <p className="mt-1 text-set-dim">{notebook?.title ?? created?.title}</p>}
        </div>
        <button type="button" className="set-btn-ghost -mr-2 -mt-2 grid size-11 shrink-0 place-items-center p-0" aria-label="Close"
          disabled={busy === 'Saving…'} onClick={close}><X size={19} aria-hidden/></button>
      </header>
      {receipt ? <>
        <p role="status" className="mb-4 leading-relaxed"><strong>{name}</strong> {receipt.repeated ? 'was already in this notebook.' : 'is in the notebook.'}
          {receipt.repeated ? ' Nothing was added.' : !!openCount && ' ' + openCount + (openCount === 1 ? ' task was added' : ' tasks were added') + ' to My Tasks.'}</p>
        {!!receipt.receipts?.length && <ul className="mb-4 divide-y divide-set-border border-y border-set-border">
          {receipt.receipts.map(r => <li key={r.taskIndex}>
            <Link onClick={onClose} to={r.url} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 hover:underline">
              <span className="min-w-0 break-words font-medium">{titles[r.taskIndex]}</span>
              <span className="text-set-accent">{memoResults[r.kind]} <span aria-hidden>→</span></span>
            </Link>
          </li>)}
        </ul>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Link className="set-btn inline-flex min-h-11 items-center" onClick={onClose}
            to={workspace + '/notebook/' + receipt.notebookId + '?source=' + receipt.sourceId}>Read transcript</Link>
          {receipt.pageId && <Link className="set-btn-primary inline-flex min-h-11 items-center" onClick={onClose}
            to={workspace + '/page/' + receipt.pageId}>Open tasks</Link>}
        </div>
      </> : <>
        <fieldset disabled={!!busy} className="min-w-0 space-y-4">
          {catalog && !created && (catalog.notebooks.length ? <div>
            <label htmlFor="memo-notebook" className="font-medium">Notebook</label>
            <select id="memo-notebook" className="set-input mt-1 min-h-11 max-md:text-base" value={nbId} disabled={recording || reviewing}
              onChange={e => setBook(e.target.value)}>
              {!nbId && <option value="" disabled>Choose a notebook</option>}
              {catalog.notebooks.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
            </select>
          </div> : catalog.loading ? <p role="status">Loading notebooks…</p> : catalog.failed
            ? <p role="alert">Couldn’t load notebooks. <button type="button" className="min-h-11 underline" onClick={catalog.reload}>Retry</button></p>
            : <button type="button" className="set-btn min-h-11" onClick={createNotebook}>Create “My Notebook”</button>)}
          {reviewing ? <>
            <label className="block font-medium">Title
              <input className="set-input mt-1 min-h-11 max-md:text-base" value={title} placeholder={fallback} maxLength={180}
                onChange={e => { setTitle(e.target.value); setError(''); }} />
            </label>
            {!sourceOnly && <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-[minmax(0,0.95fr)_minmax(0,1fr)]">
              <div>
                <label htmlFor="memo-source" className="font-medium">Source</label>
                <select id="memo-source" className="set-input mt-1 min-h-11 max-md:text-base" value={origin} onChange={e => setOrigin(e.target.value as MemoOrigin)}>
                  {Object.entries(memoOrigin).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </div>
              <label className="min-w-0 font-medium">Tags
                <input className="set-input mt-1 min-h-11 max-md:text-base" value={tags} placeholder="Desk, opening" maxLength={600}
                  onChange={e => { setTags(e.target.value); setError(''); }} />
              </label>
            </div>}
            {!sourceOnly && <MemoTasks tasks={tasks} change={next => { setTasks(next); setChecked(''); setError(''); }}
              transcript={transcript} skipped={skipped} correctionLine={correctionLine} recheck={recheck} />}
            {checked && <p role="status" className="text-set-dim">{checked}</p>}
            <p className="border-t border-set-border pt-3 text-xs leading-relaxed text-set-dim">
              {taskCount ? 'Everyone in this workspace can read the transcript and tasks.' : 'Everyone in this workspace can read the transcript.'}
              {' '}If configured, the indexing service receives the text.
            </p>
          </> : <>
            {recording ? <div className="space-y-3">
              {capture.phase === 'asking' ? <p role="status">Waiting for microphone access…</p> : <>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-semibold tabular-nums"><span aria-hidden className="size-2.5 rounded-full bg-set-err" />Recording {capture.time}</span>
                  <button type="button" className="set-btn-primary flex min-h-11 items-center gap-2" onClick={capture.stop}>
                    <Square size={14} fill="currentColor" aria-hidden/>Stop recording
                  </button>
                </div>
                <p className="text-set-dim">Switching apps or locking the screen ends the recording. You can review the clip here.</p>
              </>}
            </div> : <>
              {audio ? <AudioPreview audio={audio} remove={async () => {
                if (!await confirmDialog({ title: 'Remove recording?', body: 'Any transcript edits will stay in this window.', confirmLabel: 'Remove', danger: true })) return;
                setAudio(undefined);
                setError('');
              }} /> : <div>
                <input type="file" hidden ref={picker} accept={memoAccept} onChange={e => {
                  const selected = e.target.files?.[0];
                  e.target.value = '';
                  if (selected) void choose(selected);
                }} />
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="set-btn inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap"
                    onClick={async () => {
                      if (hasText && !await confirmDialog({ title: 'Replace the transcript?', body: 'Choosing a new file will replace your current text and task edits.', confirmLabel: 'Choose file' })) return;
                      picker.current?.click();
                    }}><Upload size={16} aria-hidden/>Choose file</button>
                  {capture.supported && speech.data?.available && <button type="button" className="set-btn inline-flex min-h-11 flex-1 items-center justify-center gap-2"
                    disabled={!nbId || hasText} onClick={capture.start}><Mic size={16} aria-hidden/>Record</button>}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-set-dim">PLAUD, Voice Memos or another recorder. Audio, TXT, Markdown, SRT or VTT.</p>
              </div>}
              {!hasText && (speech.error ? <p role="alert" className="text-set-err">Couldn’t check transcription. <button type="button" className="underline" onClick={speech.reload}>Retry</button></p>
                : speech.data?.available === false ? <p role="status" className="text-set-dim">Audio transcription is off. Choose a text file or paste the transcript.</p>
                : audio && <p className="text-set-dim">Your speech service receives the audio. You can edit the transcript before saving it.</p>)}
              <div>
                <label htmlFor="memo-transcript" className="font-medium">Transcript</label>
                <textarea id="memo-transcript" rows={audioStep ? 3 : 6} className="set-input mt-1 block resize-y leading-relaxed max-md:text-base"
                  placeholder="Paste a transcript here" value={transcript} onChange={e => { setTranscript(e.target.value); setError(''); }}/>
              </div>
              {previewed && transcript !== previewed && <p className="text-xs text-set-dim">Reviewing the new transcript will replace your task edits.</p>}
            </>}
          </>}
        </fieldset>
        {error && <p role="alert" ref={alert} tabIndex={-1} className="mt-3 scroll-my-4 text-set-err">{error}</p>}
        {!recording && <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {reviewing && <button type="button" className="set-btn-ghost mr-auto min-h-11" disabled={!!busy}
            onClick={() => { setError(''); setReviewing(false); }}>Back</button>}
          {busy === 'Transcribing…' && <button type="button" className="set-btn-ghost min-h-11"
            onClick={() => { request.current?.abort(); setBusy(''); }}>Cancel</button>}
          <button type="button" className="set-btn-primary min-h-11 max-[360px]:px-2" disabled={!!busy || !ready}
            onClick={() => { if (!busy && ready && !recording) void submit(); }}>
            <span aria-live="polite">{busy || (reviewing ? actions.length ? 'Save & run ' + actions.length + (actions.length === 1 ? ' action' : ' actions')
              : taskCount ? 'Save & create ' + taskCount + (taskCount === 1 ? ' task' : ' tasks') : 'Save transcript'
              : audioStep ? 'Transcribe audio' : 'Review memo')}</span>
          </button>
        </div>}
      </>}
    </div>
  </dialog>;
}
