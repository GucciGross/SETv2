import { useApp } from '../stores/app';
import { studioPath } from '../components/h5p/api';
import { useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { lessonBody, ReviewedLesson } from '../components/TrainingPreview';
import { editionUrl } from '../lib/learningPaths';
import { useCurrentDeck } from '../lib/useCurrentDeck';
import { api, ApiError } from '../lib/api';
import { InlineFlashcards } from '../components/A2UI';
import AudioPlayer from '../components/AudioPlayer';
import QuizPanel from '../components/QuizPanel';
import type { Question } from '../lib/quiz';
import { ArrowLeft, Package } from 'lucide-react';

export default function StudyView() {
  const { deckId, spaceId } = useParams();
  const navigate = useNavigate();
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  const editor = space?.role === 'owner' || space?.role === 'editor';
  const [h5pError, setH5pError] = useState('');
  const [pending, setPending] = useState<'copy' | 'export' | null>(null);
  const { deck, attempts, error, reload } = useCurrentDeck(deckId);
  const root = '/app/space/' + spaceId;

  if ((error && (deck?.kind !== 'quiz' || deck.procedure)) || (deck?.space_id && deck.space_id !== spaceId)) return <p role="alert" className="p-8">
    This deck could not be opened. <Link className="underline" to={root + '/tasks'}>Check My Tasks for your current assignment.</Link>
    <button type="button" className="set-btn ml-3 min-h-11" onClick={reload}>Retry</button>
  </p>;
  if (!deck) return <div role="status" className="p-8 text-set-dim">Loading deck…</div>;
  const items = deck.items ?? {};
  const questions = Array.isArray(items) ? items : items.items;
  const convertible = deck.kind !== 'quiz' || !questions?.some((q: Question) => q.type === 'open');
  const back = deck.notebook_id ? '/notebook/' + deck.notebook_id + '?tab=study' : deck.page_id ? '/page/' + deck.page_id : '/tasks';

  const h5p = async (action: 'copy' | 'export') => {
    if (pending) return;
    setPending(action);
    setH5pError('');
    const url = '/decks/' + deck.id + '/h5p';
    try {
      if (action === 'copy') {
        const result = await api.post<{ activity: { id: string } }>(url + '/activity');
        navigate(studioPath(spaceId!, result.activity.id));
        return;
      }
      const res = await api.raw(url);
      if (!res.ok) {
        const reason = await res.json().catch(() => null);
        setH5pError(reason?.error || 'Couldn’t export this deck. Please try again.');
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await res.blob());
      a.download = (deck.title.replace(/[^\w.-]+/g, '_').slice(0, 60) || 'deck') + '.h5p';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (reason) {
      setH5pError(reason instanceof ApiError ? reason.message : 'Couldn’t reach H5P Studio. Check your connection and try again.');
    } finally { setPending(null); }
  };

  return (
    <div className="set-view !max-w-[54rem] [overflow-wrap:anywhere]">
      <Link to={root + back} className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-set-dim hover:text-set-text">
        <ArrowLeft size={15} aria-hidden/>{deck.notebook_id ? 'Notebook study' : deck.page_id ? 'Source page' : 'My Tasks'}
      </Link>
      <h1 className="set-display mb-5 text-3xl sm:text-4xl">{deck.title}</h1>
      {error && <p role="alert" className="mb-3 text-sm text-set-err">
        Couldn’t refresh this quiz. <button type="button" className="min-h-11 underline" onClick={reload}>Retry</button>
      </p>}
      {convertible && (editor || space?.permissions?.includes('h5p')) &&
        <div className="mb-5 flex flex-wrap gap-2" aria-busy={!!pending}>
          <button className="set-btn min-h-11 text-sm" disabled={!!pending} onClick={() => h5p('copy')}>
            {pending === 'copy' ? 'Creating practice copy…' : 'Open copy in H5P Studio'}
          </button>
          {editor && <button className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5 text-sm" disabled={!!pending} onClick={() => h5p('export')}>
            <Package size={15} aria-hidden/>{pending === 'export' ? 'Exporting…' : 'Export H5P'}
          </button>}
        </div>}
      {h5pError && <p role="alert" className="text-sm text-set-err mb-3">{h5pError}</p>}
      {deck.procedure && <p className="mb-5 text-sm text-set-dim">
        Approved source · <Link className="underline underline-offset-4"
          to={editionUrl(deck.space_id,deck.procedure.pathId,deck.procedure.editionId)}>
          {deck.procedure.title} · Edition {deck.procedure.number}
        </Link>
      </p>}
      {deck.kind === 'flashcards' && <InlineFlashcards standalone key={deck.id} lessons={deck.procedure?.lessons} props={{ deckId: deck.id, title: deck.title, cards: items.cards ?? items }} />}
      {deck.kind === 'quiz' && <QuizPanel key={deck.id} deck={deck} attempts={attempts} refresh={reload} />}
      {deck.kind === 'studyguide' && (
        <div className="set-card p-6">
          {deck.procedure?.lessons ? deck.procedure.lessons.map((l,i)=><section key={i}
            className="max-w-prose border-b border-set-border py-4 last:border-none [overflow-wrap:anywhere]">
            <h2 className="text-lg font-semibold">{i+1}. {l.title}</h2>
            <div className="prose-set text-base">{lessonBody(l.markdown,l.content)}</div>
          </section>) : <div className="prose-set max-w-none">{lessonBody(items.markdown ?? '')}</div>}
        </div>
      )}
      {deck.kind === 'audio' && (
        <div className="space-y-2">
          <AudioPlayer key={deck.id} segments={items.segments ?? []} lessons={deck.procedure?.lessons} />
          {(items.segments ?? []).map((seg: any, i: number) => (
            <div key={i} className={`set-card p-3 text-sm ${seg.speaker === 'Host' ? 'border-blue-500/30' : 'border-violet-500/30'}`}>
              <span className={`text-xs font-semibold ${seg.speaker === 'Host' ? 'text-set-accent' : 'text-set-accent2'}`}>{seg.speaker}</span>
              <p className="mt-0.5 whitespace-pre-line [overflow-wrap:anywhere]">{seg.text}</p>
              <ReviewedLesson lesson={deck.procedure?.lessons?.[i]}/>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
