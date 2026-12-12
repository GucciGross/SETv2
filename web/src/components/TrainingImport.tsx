import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { ArrowDown, ArrowUp, CircleCheck, FilePlus2, Plus, Scissors, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { LearningPath } from '../lib/learningPaths';
import { draftSaveError, resumeDraft, saveDraftPayload, type SavedTrainingDraft } from '../lib/trainingDrafts';
import { uuid } from '../lib/utils';
import {
  importPayload, lessonLimit, splitLesson, startDraft, validateDraft,
  type Lesson, type TrainingDraft, type TrainingPreview,
} from '../lib/trainingImport';
import { confirmDialog } from './Confirm';
import TrainingSources from './TrainingSources';
import RecallFields from './RecallFields';
import RecallReview, { type Suggestion } from './RecallReview';
import { suggestRecall } from '../lib/recallSuggestions';

interface Props {
  spaceId: string;
  revision?: TrainingPreview;
  saved?: SavedTrainingDraft;
  onSaved: (requestId: string) => void;
  onCreated: (path: LearningPath) => void;
  onCancel: () => void;
}

const field = 'set-input block mt-1 max-md:text-base';
const action = 'set-btn-ghost inline-flex min-h-11 items-center justify-center gap-1.5 disabled:opacity-40 disabled:pointer-events-none';
const discard = (saved: boolean) => confirmDialog({
  title: saved ? 'Discard unsaved changes?' : 'Discard this import?',
  body: saved ? 'Your last saved draft will still be available.' : 'Your changes to this draft will be lost.',
  confirmLabel: saved ? 'Discard changes' : 'Discard import', cancelLabel: 'Keep editing', danger: true,
});

export default function TrainingImport({ spaceId, revision: source, saved, onSaved, onCreated, onCancel }: Props) {
  const revision = !!source || !!saved?.revision;
  const [adding, setAdding] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [warnings, setWarnings] = useState<string[]>(saved?.warnings ?? source?.warnings ?? []);
  const [initial] = useState(() => saved ? resumeDraft(saved) : source && startDraft(source));
  const [draft, setDraft] = useState<TrainingDraft | undefined>(initial);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [notice, setNotice] = useState('');
  const [index, setIndex] = useState(0);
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
      if ('index' in problem) setIndex(problem.index);
      setError(problem.message);
      focus(problem.field);
      return;
    }
    setActionInFlight('import');
    setError('');
    try {
      const { path } = await api.post<{ path: LearningPath }>(endpoint + '/import', {
        ...importPayload(draft), draftVersion: saved?.version,
      });
      finished.current = true;
      onCreated(path);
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
    if (draft) revise(draft.lessons.map((item, i) => i === index ? { ...item, ...change } : item), index);
  }

  function move(offset: -1 | 1) {
    if (!draft) return;
    const lessons = [...draft.lessons];
    const next = index + offset;
    [lessons[next], lessons[index]] = [lessons[index], lessons[next]];
    revise(lessons, next);
    // Moving to either end disables the button that had keyboard focus.
    if (next === 0) focus('moveDown');
    if (next === lessons.length - 1) focus('moveUp');
  }

  function split() {
    if (!lesson || !draft || !content.current || limit) return;
    const parts = splitLesson(lesson, content.current.selectionStart);
    if (!parts) {
      setError('Place the cursor in the lesson text where the next lesson should begin.');
      content.current.focus();
      return;
    }
    const lessons = [...draft.lessons];
    lessons.splice(index, 1, ...parts);
    revise(lessons, index + 1, true);
  }

  async function remove() {
    if (!draft || !lesson || draft.lessons.length < 2) return;
    if ((lesson.markdown || lesson.title || lesson.recall) && !await confirmDialog({
      title: 'Remove lesson ' + (index + 1) + '?', body: 'This removes the lesson and any recall question from the draft.',
      confirmLabel: 'Remove lesson', cancelLabel: 'Keep lesson', danger: true,
    })) return;
    const lessons = draft.lessons.filter((_, i) => i !== index);
    revise(lessons, Math.min(index, lessons.length - 1), true);
  }

  if (draft && suggestions.length) {
    return <div className="text-sm text-set-text">
      <RecallReview lessons={draft.lessons} suggestions={suggestions}
        onKeep={(i, recall) => setDraft(current => current && ({
          ...current, lessons: current.lessons.map((item, at) => at === i ? { ...item, recall } : item),
        }))}
        onExit={i => {
          setIndex(i);
          setSuggestions([]);
          focus('coverage');
        }} />
    </div>;
  }

  return (
    <form ref={form} aria-label={revision ? 'New revision' : 'Import training'} className="text-sm text-set-text" onSubmit={event => event.preventDefault()}>
      <h1 className="text-2xl font-bold">{adding ? 'Add documents' : saved ? 'Resume draft' : revision ? 'New revision' : 'Import training'}</h1>
      <p className="mt-1 text-set-dim">{adding
        ? 'New lessons go after the current ones. Your edits and questions stay in the draft.'
        : revision
        ? 'Create a separate path with new lesson pages. Check each copied question against your edits. The original path and progress stay unchanged.'
        : draft
        ? 'Review the lessons and check the text against the source.'
        : 'Turn procedures or guides into one learning path. You can edit the lessons before sharing.'}</p>
      {!draft || !lesson || adding ? (
        <TrainingSources endpoint={endpoint} existing={draft && { draft, warnings }} onChange={setSelecting}
          onCancel={draft ? () => { setSelecting(false); setAdding(false); focus('addDocuments'); } : cancel}
          onReady={(result, count) => {
            const first = draft?.lessons.length ?? 0;
            setDraft(result.draft);
            setWarnings(result.warnings);
            setIndex(first);
            setSelecting(false);
            setAdding(false);
            setError('');
            setNotice(!draft && count > 1 ? 'Using the first document’s title. You can change it here.' : '');
            focus(draft ? 'lessonTitle' : 'title');
          }} />
      ) : (
        <fieldset disabled={busy} className="mt-5 min-w-0 space-y-4 pb-3">
          {warnings.length > 0 && <ul className="list-disc pl-5 text-set-warn break-words">
            {warnings.map((warning, i) => <li key={i}>{warning}</li>)}
          </ul>}
          <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <label>Path title
              <input name="title" autoFocus={!!revision} required value={draft.title} maxLength={160} className={field}
                onChange={e => { setDraft({ ...draft, title: e.target.value }); setError(''); }} />
            </label>
            <label>Description
              <textarea name="description" rows={2} maxLength={2000} placeholder="Optional" className={field}
                value={draft.description} onChange={e => { setDraft({ ...draft, description: e.target.value }); setError(''); }} />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <span tabIndex={-1} id="recall-coverage" role="status" className="tabular-nums text-set-dim focus:outline-none">
              {coverage} of {draft.lessons.length} {draft.lessons.length === 1 ? 'lesson has' : 'lessons have'} a recall question
            </span>
            {draft.lessons.some(item => !item.recall) && <button type="button" className="set-btn min-h-11" onClick={reviewQuestions}>
              Suggest questions
            </button>}
          </div>
          {notice && <p role="status" className="text-set-dim">{notice}</p>}
          <div className="grid gap-4 border-y border-set-border py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div className="min-w-0">
              <div className="flex items-center justify-between">
                <h3 className="font-medium tabular-nums">Lessons ({draft.lessons.length})</h3>
                <button type="button" className={action} disabled={limit}
                  onClick={() => revise([...draft.lessons, { title: '', markdown: '' }], draft.lessons.length, true)}>
                  <Plus size={16} />Add lesson
                </button>
              </div>
              <ol className="max-h-32 overflow-auto overscroll-contain p-1 md:max-h-96">
                {draft.lessons.map((item, i) => <li key={i}>
                  <button type="button" aria-current={i === index ? 'step' : undefined}
                    className="group relative flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-set-panel2 aria-[current=step]:bg-set-accent/10"
                    onClick={event => {
                      setIndex(i);
                      setError('');
                      if (event.detail === 0) focus('lessonTitle');
                    }}>
                    <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 bg-set-accent [clip-path:inset(50%_0)] group-aria-[current=step]:[clip-path:inset(0)] motion-safe:group-hover:transition-[clip-path] duration-150 ease-out" />
                    <span className="tabular-nums text-set-dim">{i + 1}.</span>
                    <span className="min-w-0 break-words">{item.title.trim() || 'Untitled lesson'}</span>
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
            </div>
            <div className="min-w-0 space-y-3">
              <div className="flex items-center">
                <h3 className="mr-auto tabular-nums font-medium" aria-live="polite">Lesson {index + 1} of {draft.lessons.length}</h3>
                <button type="button" name="moveUp" aria-label="Move lesson up" title="Move lesson up" className={action + ' w-11'} disabled={!index} onClick={() => move(-1)}><ArrowUp size={16} /></button>
                <button type="button" name="moveDown" aria-label="Move lesson down" title="Move lesson down" className={action + ' w-11'} disabled={index === draft.lessons.length - 1} onClick={() => move(1)}><ArrowDown size={16} /></button>
                <button type="button" aria-label="Remove lesson" title="Remove lesson" className={action + ' w-11'} disabled={draft.lessons.length === 1} onClick={remove}><Trash2 size={16} /></button>
              </div>
              <label className="block">Lesson title
                <input name="lessonTitle" required className={field} value={lesson.title} maxLength={160} onChange={e => edit({ title: e.target.value })} />
              </label>
              <label className="block">Lesson text (Markdown)
                <textarea key={index} ref={content} name="markdown" required className={field + ' leading-relaxed'} rows={6}
                  value={lesson.markdown} onChange={e => edit({ markdown: e.target.value })} />
              </label>
              <label className="block">Lesson note
                <textarea name="note" rows={2} maxLength={2000} className={field + ' min-h-16 max-h-52 resize-y [field-sizing:content]'}
                  placeholder="Optional tip or exercise for learners"
                  value={lesson.note ?? ''} onChange={e => edit({ note: e.target.value })} />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-x-2">
                <button type="button" className={action} disabled={limit} onClick={split}><Scissors size={15} />Split at cursor</button>
                <RecallFields title={lesson.title} value={lesson.recall} onChange={recall => edit({ recall })} />
              </div>
            </div>
          </div>
          <p className="text-set-dim">Creating this path adds {draft.lessons.length} {draft.lessons.length === 1 ? 'page' : 'pages'} visible to everyone in this workspace. Assign the path separately.</p>
          {error && <p role="alert" className="break-words text-set-err">{error}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" className={action + ' mr-auto'} onClick={cancel}>Cancel</button>
            <button type="button" className="set-btn min-h-11" onClick={saveDraft}>
              {actionInFlight === 'save' ? 'Saving…' : copyId ? 'Save as new draft' : 'Save draft'}
            </button>
            <button type="button" aria-live="polite" className="set-btn-primary min-h-11" disabled={!!copyId} onClick={create}>
              {actionInFlight === 'import' ? 'Creating path…' : retry ? 'Retry import' : revision ? 'Create revision' : 'Create path'}
            </button>
          </div>
        </fieldset>
      )}
    </form>
  );
}
