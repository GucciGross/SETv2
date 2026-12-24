import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { ArrowDown, ArrowUp, CircleCheck, FilePlus2, Plus, Scissors, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { LearningPath } from '../lib/learningPaths';
import { draftSaveError, resumeDraft, saveDraftPayload, type SavedTrainingDraft } from '../lib/trainingDrafts';
import { uuid } from '../lib/utils';
import {
  editLessonText, editMarkdown, importPayload, lessonLimit, markdownChanges, splitLesson, startDraft, validateDraft,
  type Lesson, type TrainingDraft, type TrainingPreview,
} from '../lib/trainingImport';
import { confirmDialog } from './Confirm';
import LearnerPreview, { DraftLessonBody } from './TrainingPreview';
import TrainingSources from './TrainingSources';
import PracticeTransfer from './PracticeTransfer';
import type { PracticeSummary } from '../lib/trainingImport';
import SopChanges from './SopChanges';
import RecallFields from './RecallFields';
import RecallReview, { type Suggestion } from './RecallReview';
import { GamePicker, type GameChoice, type GameResult } from './h5p/TrainingGame';
import { suggestRecall } from '../lib/recallSuggestions';
import { appendSourceLabels } from '../lib/trainingSources';

interface Props {
  spaceId: string;
  revision?: TrainingPreview;
  compare?: { name: string; title: string };
  saved?: SavedTrainingDraft;
  onSaved: (requestId: string) => void;
  onCreated: (path: LearningPath, result: GameResult) => void;
  onCancel: () => void;
}

const field = 'set-input mt-1.5 block min-h-11 font-normal max-md:text-base';
const action = 'set-btn-ghost inline-flex min-h-11 items-center justify-center gap-1.5 disabled:opacity-40 disabled:pointer-events-none';
// Duplicate file labels have a local " (2)" suffix. Labels are discarded on save.
const courseSource = (source = '') => /\.(?:zip|json)(?: \(\d+\))?$/i.test(source);
function showFormatted(lesson: Lesson, source?: string) {
  return !!lesson.content || courseSource(source) || /\.(?:docx|pptx)(?: \(\d+\))?$/i.test(source ?? '')
    || /\]\(media\/[0-9a-f]{64}/.test(lesson.markdown);
}

const discard = (saved: boolean) => confirmDialog({
  title: saved ? 'Discard unsaved changes?' : 'Discard this import?',
  body: saved ? 'Your last saved draft will still be available.' : 'Your changes to this draft will be lost.',
  confirmLabel: saved ? 'Discard changes' : 'Discard import', cancelLabel: 'Keep editing', danger: true,
});

export default function TrainingImport({ spaceId, revision: source, compare, saved, onSaved, onCreated, onCancel }: Props) {
  const revision = (!!source && !compare) || !!saved?.revision;
  const [gameChoice, setGameChoice] = useState<GameChoice>('auto');
  const [transfer,setTransfer]=useState<{file:File;summary:PracticeSummary;draft:TrainingDraft;warnings:string[]}>();
  const [adding, setAdding] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [warnings, setWarnings] = useState<string[]>(saved?.warnings ?? (compare ? [] : source?.warnings) ?? []);
  const [initial] = useState(() => saved ? resumeDraft(saved) : source && !compare ? startDraft(source) : undefined);
  const [draft, setDraft] = useState<TrainingDraft | undefined>(initial);
  const [sources, setSources] = useState<(string | undefined)[]>(() => initial?.lessons.map(() => undefined) ?? []);
  const [highlight, setHighlight] = useState<string>();
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [notice, setNotice] = useState('');
  const [index, setIndex] = useState(0);
  const [originals, setOriginals] = useState<(Lesson | undefined)[]>([]);
  const [converting, setConverting] = useState(false);
  const original = originals[index];
  const [actionInFlight, setActionInFlight] = useState<'import' | 'save'>();
  const busy = !!actionInFlight;
  const [copyId, setCopyId] = useState<string>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const content = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);
  const dirty = draft !== initial || selecting || !!suggestions.length;
  const coverage = draft?.lessons.filter(l => l.recall?.question.trim() && l.recall.answer.trim()).length ?? 0;
  const lesson = draft?.lessons[index];
  const currentSource = sources[index];
  const formatted = !original && lesson && showFormatted(lesson, currentSource);
  const related = sources.filter(name => name === currentSource).length;
  const limit = draft?.lessons.length === lessonLimit;
  const endpoint = '/spaces/' + spaceId + '/training';

  const blocker = useBlocker(useCallback(() => dirty && !finished.current, [dirty]));
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (busy) { blocker.reset(); return; }
    void discard(!!saved).then(leave => leave ? blocker.proceed() : blocker.reset());
  }, [blocker, busy, saved]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (finished.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const [focusTarget, requestFocus] = useState<{ name: string }>();
  function focus(name: string) { requestFocus({ name }); }
  function setOriginal(item?: Lesson) {
    setOriginals(current => {
      const next = current.slice();
      next[index] = item;
      return next;
    });
    setConverting(false);
  }
  useLayoutEffect(() => {
    form.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest' });
  }, [index, suggestions, adding]);
  // An upload may finish between frames. Wait for the newly selected lesson
  // to mount before moving focus from the source picker into the editor.
  useLayoutEffect(() => {
    if (!focusTarget) return;
    const target = focusTarget.name === 'coverage' ? '#recall-coverage' : '[name="' + focusTarget.name + '"]';
    form.current?.querySelector<HTMLElement>(target)?.focus();
  }, [focusTarget]);

  function reviewQuestions() {
    if (!draft) return;
    const pending: Suggestion[] = [];
    draft.lessons.forEach((lesson, index) => {
      const value = suggestRecall(lesson);
      if (value) pending.push({ index, value });
    });
    setError('');
    setNotice(pending.length ? '' : 'No new questions found. Add a question by hand or use a short checklist, numbered procedure or question and answer pair.');
    setSuggestions(pending);
  }

  async function cancel() {
    if (dirty && !await discard(!!saved)) return;
    finished.current = true;
    onCancel();
  }

  function conflict() {
    setCopyId(uuid());
    setError('This draft changed, was discarded or has already been published. You can keep your edits in a separate draft.');
  }

  async function saveDraft() {
    if (!draft || busy || finished.current) return;
    const issue = draftSaveError(draft);
    if (issue) { setError(issue); return; }
    setActionInFlight('save');
    setError('');
    const id = copyId ?? draft.requestId;
    try {
      const body = saveDraftPayload(draft, warnings, revision, copyId ? undefined : saved?.version);
      await api.put(endpoint + '/drafts/' + id, body);
      finished.current = true;
      onSaved(id);
    } catch (reason) {
      setActionInFlight(undefined);
      if (reason instanceof ApiError && reason.status === 409) conflict();
      else setError(reason instanceof ApiError && reason.status < 500 ? reason.message
        : 'Could not confirm the save. Try saving again. Your changes are still here.');
    }
  }

  async function create() {
    if (!draft || busy || copyId || finished.current) return;
    const problem = validateDraft(draft);
    if (problem) {
      if ('index' in problem) {
        setIndex(problem.index);
        const target = draft.lessons[problem.index];
        const preview = problem.field === 'markdown' && !originals[problem.index] && showFormatted(target, sources[problem.index]);
        setConverting(!!preview);
        if (preview) {
          setError(problem.message);
          focus('keepFormatting');
          return;
        }
      }
      setError(problem.message);
      focus(problem.field);
      return;
    }
    setActionInFlight('import');
    setError('');
    try {
      const { path, game, gameError } = await api.post<{ path: LearningPath } & GameResult>(endpoint + '/import', {
        activity: gameChoice === 'none' ? undefined : gameChoice,
        ...importPayload(draft), draftVersion: saved?.version,
      });
      finished.current = true;
      onCreated(path, { game, gameError });
    } catch (reason) {
      setActionInFlight(undefined);
      if (reason instanceof ApiError && reason.status === 409 && saved) { conflict(); return; }
      setRetry(true);
      setError(reason instanceof ApiError && reason.status === 409
        ? 'This import was already saved. Check Learning Paths before importing again.'
        : reason instanceof ApiError && reason.status < 500 ? reason.message
        : 'Could not confirm the import. Retry here to avoid creating a second path.');
    }
  }

  function revise(lessons: Lesson[], selected: number, moveFocus = false) {
    if (!draft) return;
    setDraft({ ...draft, lessons });
    setNotice('');
    setIndex(selected);
    setError('');
    if (moveFocus) focus('lessonTitle');
  }

  function edit(change: Partial<Lesson>) {
    if (!draft) return;
    if (!original && change.markdown && lesson && showFormatted({ ...lesson, markdown: change.markdown })) setOriginal(lesson);
    const lessons = draft.lessons.map((item, i) => {
      if (i !== index) return item;
      if (change.markdown === undefined) return { ...item, ...change };
      // Reverting the text, including through keyboard undo, restores the
      // original document without rolling back note, title or recall edits.
      if (change.markdown === original?.markdown) return { ...item, markdown: change.markdown, content: original.content };
      return editMarkdown(item, change.markdown);
    });
    revise(lessons, index);
  }

  // Only structural edits move origins. Pair them with their lessons for
  // the operation, then keep the saveable draft free of document metadata.
  function changeOrder(change: (rows: { lesson: Lesson; source?: string; original?: Lesson }[]) => void, next: number, moveFocus = false) {
    if (!draft) return;
    const rows = draft.lessons.map((lesson, i) => ({ lesson, source: sources[i], original: originals[i] }));
    change(rows);
    setConverting(false);
    setOriginals(rows.map(row => row.original));
    setHighlight(undefined);
    setSources(rows.map(row => row.source));
    revise(rows.map(row => row.lesson), next, moveFocus);
  }

  function move(offset: -1 | 1) {
    if (!draft) return;
    const next = index + offset;
    changeOrder(rows => { [rows[next], rows[index]] = [rows[index], rows[next]]; }, next);
    // Moving to either end disables the button that had keyboard focus.
    if (next === 0) focus('moveDown');
    if (next === draft.lessons.length - 1) focus('moveUp');
  }

  function split() {
    if (!lesson || !draft || !content.current || limit) return;
    const parts = splitLesson(lesson, content.current.selectionStart);
    if (!parts) {
      setError('Place the cursor in the lesson text where the next lesson should begin.');
      content.current.focus();
      return;
    }
    changeOrder(rows => rows.splice(index, 1, ...parts.map(lesson => ({ lesson, source: currentSource }))), index + 1, true);
  }

  async function remove() {
    if (!draft || !lesson || draft.lessons.length < 2) return;
    if ((lesson.markdown || lesson.title || lesson.recall) && !await confirmDialog({
      title: 'Remove lesson ' + (index + 1) + '?', body: 'This removes the lesson and any recall question from the draft.',
      confirmLabel: 'Remove lesson', cancelLabel: 'Keep lesson', danger: true,
    })) return;
    changeOrder(rows => rows.splice(index, 1), Math.min(index, draft.lessons.length - 2), true);
  }

  function reviewUpload(next: TrainingDraft, warnings: string[], labels: (string | undefined)[], combined = false) {
    const first = draft?.lessons.length ?? 0;
    // Prepare new lessons only, after any comparison. Never add an old
    // answer to a changed procedure or restore a deliberately removed one.
    let prepared = 0;
    const lessons = next.lessons.map((row, i) => {
      // An exported course has already had its recall questions reviewed.
      const recall = i >= first && !courseSource(labels[i]) && suggestRecall(row);
      if (!recall) return row;
      prepared++;
      return { ...row, recall };
    });
    setDraft({ ...next, lessons });
    setSources(labels);
    setHighlight(undefined);
    setWarnings(warnings);
    setConverting(false);
    setIndex(first);
    setSelecting(false);
    setAdding(false);
    setError('');
    setNotice([combined && 'Using the first document’s title. You can change it here.',
      prepared > 0 && ('Prepared ' + prepared + (prepared === 1 ? ' recall question' : ' recall questions') + ' for daily practice. Review or remove them in each lesson.'),
    ].filter(Boolean).join(' '));
    focus(draft ? 'lessonTitle' : 'title');
  }

  if (transfer) {
    const {file,summary,draft:incoming,warnings:issues}=transfer;
    const confirm=async()=>{
      if (busy || finished.current) return;
      setActionInFlight('import');
      setError('');
      try {
        const query=new URLSearchParams({version:'2',review:summary.review,requestId:incoming.requestId});
        const response=await api.upload<{path:LearningPath}>(endpoint+'/import-package?'+query,[file]);
        finished.current=true;
        onCreated(response.path,{});
      } catch (e) {
        setActionInFlight(undefined);
        setError(e instanceof ApiError && e.status<500 ? e.message : 'Could not confirm the import. Retry here to avoid duplicating the path.');
      }
    };
    return <div className="mx-auto max-w-3xl text-sm">
      <p className="text-set-dim">Review author package</p>
      <h1 className="set-display mt-1 text-4xl">{incoming.title}</h1>
      <p className="my-2">{incoming.description}</p>
      {issues.map(issue=><p key={issue} className="text-set-warn">{issue}</p>)}
      {incoming.lessons.map((lesson,n)=><details key={n} className="border-b border-set-border py-3">
        <summary className="cursor-pointer font-semibold">Lesson {n+1} · {lesson.title}</summary>
        <div className="prose mt-3"><DraftLessonBody lesson={lesson} assets={incoming.assets}/></div>
      </details>)}
      <PracticeTransfer summary={summary} busy={busy} onConfirm={confirm}
        onCancel={()=>{setTransfer(undefined);setSelecting(false);setError('');}}/>
      {error && <p role="alert" className="text-set-err">{error}</p>}
    </div>;
  }

  if (compare && source && !draft) {
    return <SopChanges endpoint={endpoint} original={source} {...compare} onChange={setSelecting} onCancel={cancel}
      onReview={result => reviewUpload(result.draft, result.warnings, result.labels)} />;
  }

  if (draft && suggestions.length) {
    return <div className="text-sm text-set-text">
      <RecallReview lessons={draft.lessons} suggestions={suggestions}
        onKeep={(i, recall) => setDraft(current => current && ({
          ...current, lessons: current.lessons.map((item, at) => at === i ? { ...item, recall } : item),
        }))}
        onExit={i => {
          setConverting(false);
          setIndex(i);
          setSuggestions([]);
          focus('coverage');
        }} />
    </div>;
  }

  return (
    <form ref={form} aria-label={compare ? 'New refresher' : revision ? 'New revision' : 'Import training'} className={'text-sm text-set-text ' + (!draft || adding ? 'mx-auto max-w-3xl' : '')} onSubmit={event => event.preventDefault()}>
      <h1 className="set-display text-4xl sm:text-[2.625rem]">{adding ? 'Add documents' : saved ? 'Resume draft' : compare ? 'New refresher' : revision ? 'New revision' : 'Import training'}</h1>
      <p className="mt-2 max-w-prose text-[0.9375rem] leading-relaxed text-set-dim">{adding
        ? 'New lessons go after the current ones. Your edits and questions stay in the draft.'
        : compare
        ? 'Review the selected lessons and questions. This creates a separate path with new pages. The original assignments and progress stay unchanged.'
        : revision
        ? 'Create a separate path with new lesson pages. Check each copied question against your edits. The original path and progress stay unchanged.'
        : draft
        ? 'Review each lesson against its source. Links stay inactive during preview.'
        : 'Turn notes, slides or documents into a learning path, or restore a SET course. Review the lessons before sharing.'}</p>
      {!draft || !lesson || adding ? (
        <TrainingSources endpoint={endpoint} existing={draft && { draft, warnings }} onChange={setSelecting}
          onPractice={(file,summary,preview)=>setTransfer({file,summary,...preview})}
          onCancel={draft ? () => { setSelecting(false); setAdding(false); focus('addDocuments'); } : cancel}
          onReady={(result, added) => reviewUpload(result.draft, result.warnings, appendSourceLabels(sources, added), !draft && added.length > 1)} />
      ) : (
        <fieldset disabled={busy} className="mt-6 min-w-0 space-y-5 pb-3">
          {warnings.length > 0 && <ul className="list-disc space-y-1 break-words border-l-2 border-set-warn pl-6 text-set-warn">
            {warnings.map((warning, i) => <li key={i}>{warning}</li>)}
          </ul>}
          <div className="grid items-start gap-4 font-medium md:grid-cols-[minmax(13rem,1fr)_minmax(0,2fr)] md:gap-7">
            <label>Path title
              <input name="title" autoFocus={!!revision} required value={draft.title} maxLength={160} className={field}
                onChange={e => { setDraft({ ...draft, title: e.target.value }); setError(''); }} />
            </label>
            <label>Description
              <textarea name="description" rows={1} maxLength={2000} placeholder="Optional" className={field + ' max-h-40 resize-y [field-sizing:content]'}
                value={draft.description} onChange={e => { setDraft({ ...draft, description: e.target.value }); setError(''); }} />
            </label>
          </div>
          <div className="grid gap-5 border-y border-set-border py-4 md:grid-cols-[minmax(13rem,1fr)_minmax(0,2fr)] md:gap-7 md:py-5">
            <div className="min-w-0">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold tabular-nums">Lessons ({draft.lessons.length})</h3>
                <button type="button" className={action} disabled={limit}
                  onClick={() => changeOrder(rows => rows.push({ lesson: { title: '', markdown: '' } }), draft.lessons.length, true)}>
                  <Plus size={16} />Add lesson
                </button>
              </div>
              <ol aria-label="Lesson outline" className="my-1 max-h-44 space-y-1 overflow-auto overscroll-contain p-1 md:max-h-96">
                {draft.lessons.map((item, i) => <li key={i}>
                  <button type="button" aria-current={i === index ? 'step' : undefined}
                    aria-describedby={sources[i] ? 'lesson-source-' + i : undefined}
                    className="group relative flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-left hover:bg-set-panel2 aria-[current=step]:bg-set-accent/10 aria-[current=step]:font-medium"
                    onPointerEnter={event => { if (event.pointerType === 'mouse') setHighlight(sources[i]); }}
                    onPointerLeave={() => setHighlight(undefined)}
                    onFocus={() => setHighlight(sources[i])}
                    onBlur={() => setHighlight(undefined)}
                    onClick={event => {
                      setConverting(false);
                      setIndex(i);
                      setError('');
                      if (event.detail === 0) focus('lessonTitle');
                    }}>
                    <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 bg-set-accent [clip-path:inset(50%_0)] group-aria-[current=step]:[clip-path:inset(0)] motion-safe:group-hover:transition-[clip-path] ease-out" />
                    <span className="tabular-nums text-set-dim">{i + 1}.</span>
                    <span className="min-w-0 break-words">
                      {item.title.trim() || 'Untitled lesson'}
                      {sources[i] && <span id={'lesson-source-' + i} aria-hidden
                        className={`mt-0.5 block text-xs font-normal ${sources[i] === (highlight ?? currentSource) ? 'text-set-accent' : 'text-set-dim'}`}>
                        {sources[i]}
                      </span>}
                    </span>
                    {item.recall?.question.trim() && item.recall.answer.trim() && <>
                      <CircleCheck size={15} className="ml-auto shrink-0 text-set-accent" aria-hidden />
                      <span className="sr-only">Has recall question</span>
                    </>}
                  </button>
                </li>)}
              </ol>
              {limit ? <p className="text-set-dim">This path has the maximum of 40 lessons.</p>
                : <button type="button" className={action + ' mt-1'} name="addDocuments" onClick={() => setAdding(true)}>
                    <FilePlus2 size={16} aria-hidden />Add documents
                  </button>}
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-set-border pt-4">
                <span tabIndex={-1} id="recall-coverage" role="status" className="tabular-nums text-set-dim focus:outline-none">
                  {coverage} of {draft.lessons.length} {draft.lessons.length === 1 ? 'lesson has' : 'lessons have'} a recall question
                </span>
                {draft.lessons.some(item => !item.recall) && <button type="button" className="set-btn min-h-11" onClick={reviewQuestions}>
                  Suggest questions
                </button>}
                {notice && <p role="status" className="w-full text-set-dim">{notice}</p>}
              </div>
              <div className="mt-4 border-t border-set-border pt-4">
                <GamePicker spaceId={spaceId} choice={gameChoice} onChange={setGameChoice} optional />
              </div>
            </div>
            <div className="min-w-0 space-y-4 border-t border-set-border pt-3 md:border-l md:border-t-0 md:pl-7 md:pt-0">
              <div className="flex items-center">
                <div className="mr-auto min-w-0">
                  <h3 className="font-semibold tabular-nums" aria-live="polite">Lesson {index + 1} of {draft.lessons.length}</h3>
                  {currentSource && <p className="mt-1 break-words text-xs text-set-dim">
                    {currentSource} · {related} {related === 1 ? 'lesson' : 'lessons'}
                  </p>}
                </div>
                <button type="button" name="moveUp" aria-label="Move lesson up" title="Move lesson up" className={action + ' w-11'} disabled={!index} onClick={() => move(-1)}><ArrowUp size={16} /></button>
                <button type="button" name="moveDown" aria-label="Move lesson down" title="Move lesson down" className={action + ' w-11'} disabled={index === draft.lessons.length - 1} onClick={() => move(1)}><ArrowDown size={16} /></button>
                <button type="button" aria-label="Remove lesson" title="Remove lesson" className={action + ' w-11'} disabled={draft.lessons.length === 1} onClick={remove}><Trash2 size={16} /></button>
              </div>
              <label className="block font-medium">Lesson title
                <input name="lessonTitle" required className={field} value={lesson.title} maxLength={160} onChange={e => edit({ title: e.target.value })} />
              </label>
              {formatted ? <div>
                <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
                  <h4 className="font-medium">{converting ? 'Markdown preview' : 'Formatted lesson'}</h4>
                  {!converting && <button type="button" name="editMarkdown" className={action} onClick={() => {
                    setConverting(true);
                    focus('keepFormatting');
                  }}>Edit Markdown</button>}
                </div>
                {converting ? <div className="mb-2 border-l-2 border-set-warn pl-3 leading-relaxed" role="status">
                  <p>Changing or splitting the Markdown rebuilds this lesson. Review the result below.
                    {' '}You can restore the formatted version until you save, split or create the path.</p>
                  {lesson.content && <MarkdownLoss lesson={lesson} />}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" name="keepFormatting" className={action} onClick={() => {
                      setConverting(false);
                      focus('editMarkdown');
                    }}>Keep formatting</button>
                    <button type="button" className={action} onClick={() => {
                      setOriginal(lesson);
                      focus('markdown');
                    }}>Continue to Markdown</button>
                  </div>
                </div> : <p className="mb-2 text-set-dim">Select text to edit it in place. Press Enter to finish or Esc to cancel.</p>}
                <div tabIndex={0} role="region" aria-label={converting ? 'Markdown preview' : 'Formatted lesson'}
                  className="prose-set max-h-80 overflow-auto rounded-lg border border-set-border px-4 py-3 text-base leading-relaxed [overflow-wrap:anywhere]">
                  <DraftLessonBody key={index} lesson={converting ? { ...lesson, content: undefined } : lesson} assets={draft.assets}
                    onEdit={busy || converting ? undefined : (doc, run, text) => {
                      const next = { ...lesson, ...editLessonText(doc, run, text) };
                      revise(draft.lessons.map((item, i) => i === index ? next : item), index);
                    }} />
                </div>
              </div> : <div>
                {original && <div className="mb-2 border-l-2 border-set-warn pl-3">
                  <p className="leading-relaxed" id="format-warning">
                    {original.content && 'Restore this version before saving, splitting or creating the path to keep its original formatting. '}
                    {draft.assets?.length ? 'Keep media paths intact to retain images, audio and video.'
                      : 'Preview the lesson after editing to check its formatting.'}
                  </p>
                  <button type="button" className={action} onClick={() => {
                    if (original.markdown !== lesson.markdown) edit({ markdown: original.markdown });
                    setOriginal(undefined);
                    focus('editMarkdown');
                  }}>{lesson.markdown === original.markdown ? 'Back to formatted lesson' : 'Restore original text and formatting'}</button>
                </div>}
                <label className="block font-medium">Lesson text (Markdown)
                  <textarea key={index} ref={content} name="markdown" required aria-describedby={original ? 'format-warning' : undefined}
                    className={field + ' resize-y text-base leading-relaxed'} rows={7}
                    value={lesson.markdown} onChange={e => edit({ markdown: e.target.value })} />
                </label>
              </div>}
              <label className="block font-medium">Lesson note
                <textarea name="note" rows={2} maxLength={2000} className={field + ' min-h-16 max-h-52 resize-y [field-sizing:content]'}
                  placeholder="Optional tip or exercise for learners"
                  value={lesson.note ?? ''} onChange={e => edit({ note: e.target.value })} />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-x-2">
                {!formatted && <button type="button" className={action} disabled={limit} onClick={split}><Scissors size={15} />Split at cursor</button>}
                <RecallFields title={lesson.title} value={lesson.recall} onChange={recall => edit({ recall })} />
              </div>
            </div>
          </div>
          <p className="leading-relaxed text-set-dim">
            {draft.assets?.length ? <>This private draft includes {draft.assets.length} media {draft.assets.length === 1 ? 'file' : 'files'}. </> : null}
            Creating this path adds {draft.lessons.length} {draft.lessons.length === 1 ? 'page' : 'pages'}{draft.assets?.length ? ' and their media' : ''} visible to everyone in this workspace. Assign the path separately.
          </p>
          {error && <p role="alert" className="break-words text-set-err">{error}</p>}
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
            <button type="button" className={action + ' mr-auto'} onClick={cancel}>Cancel</button>
            <LearnerPreview draft={draft} index={index} />
            <button type="button" className="set-btn min-h-11" onClick={saveDraft}>
              {actionInFlight === 'save' ? 'Saving…' : copyId ? 'Save as new draft' : 'Save draft'}
            </button>
            <button type="button" aria-live="polite" className="set-btn-primary min-h-11" disabled={!!copyId} onClick={create}>
              {actionInFlight === 'import' ? (gameChoice === 'none' ? 'Creating path…' : 'Creating path and game…') : retry ? 'Retry import' : compare ? 'Create refresher' : revision ? 'Create revision' : 'Create path'}
            </button>
          </div>
        </fieldset>
      )}
    </form>
  );
}

function MarkdownLoss({ lesson }: { lesson: Lesson }) {
  const changes = markdownChanges(lesson);
  return changes.length ? <p className="mt-1 font-medium">Check for changes to {changes.join(', ')}.</p> : null;
}
