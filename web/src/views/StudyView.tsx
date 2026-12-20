import { useApp } from '../stores/app';
import { studioPath } from '../components/h5p/api';
import { useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { lessonBody, ReviewedLesson } from '../components/TrainingPreview';
import { editionUrl } from '../lib/learningPaths';
import { useCurrentDeck } from '../lib/useCurrentDeck';
import { api } from '../lib/api';
import { InlineFlashcards } from '../components/A2UI';
import AudioPlayer from '../components/AudioPlayer';
import QuizPanel from '../components/QuizPanel';
import { Package } from 'lucide-react';

export default function StudyView() {
  const { deckId, spaceId } = useParams();
  const navigate = useNavigate();
  const granted = useApp(s => s.spaces.find(item => item.id === spaceId)?.permissions?.includes('h5p'));
  const role = useApp((state) => state.spaces.find((space) => space.id === spaceId)?.role);
  const canEdit = role === 'owner' || role === 'editor' || !!granted;
  const [h5pError, setH5pError] = useState('');
  const [converting, setConverting] = useState(false);
  const { deck, error, reload } = useCurrentDeck(deckId);

  if (error || (deck?.space_id && deck.space_id !== spaceId)) return <p role="alert" className="p-8">
    <button type="button" className="set-btn mr-3 min-h-11" onClick={reload}>Retry</button>
    This deck could not be opened. <Link className="underline" to={`/app/space/${spaceId}/tasks`}>Check My Tasks for your current assignment.</Link>
  </p>;
  if (!deck) return <div className="p-8 text-set-dim">Loading deck…</div>;
  const items = deck.items ?? {};

  const exportH5P = async () => {
    const res = await fetch(`/api/decks/${deckId}/h5p`, { headers: { authorization: `Bearer ${localStorage.getItem('set_token')}` } });
    if (!res.ok) {
      setH5pError((await res.json()).error ?? 'H5P export failed.');
      return;
    }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(deck.title || 'deck').replace(/[^\w.-]+/g, '_').slice(0, 60)}.h5p`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="set-view !max-w-[54rem]">
      <div className="flex flex-wrap items-center gap-2 mb-6">
        <h1 className="set-display text-3xl sm:text-4xl min-w-0 flex-1 basis-64">{deck.title}</h1>
        {canEdit && <><button className="set-btn-primary text-xs" disabled={converting} onClick={async () => {
          setConverting(true); setH5pError('');
          try { const result = await api.post(`/decks/${deckId}/h5p/activity`); navigate(studioPath(spaceId!, result.activity.id)); }
          catch (error: any) { setH5pError(error.message); } finally { setConverting(false); }
        }}>{converting ? 'Creating practice copy…' : 'Open copy in H5P Studio'}</button>
        <button className="set-btn text-xs flex items-center gap-1.5" onClick={() => void exportH5P().catch((error) => setH5pError(error.message))}>
          <Package size={12} /> Export H5P
        </button></>}
      </div>
      {h5pError && <p role="alert" className="text-sm text-set-err mb-3">{h5pError}</p>}
      {deck.procedure && <p className="mb-5 text-sm text-set-dim">
        Approved source · <Link className="underline underline-offset-4"
          to={editionUrl(deck.space_id,deck.procedure.pathId,deck.procedure.editionId)}>
          {deck.procedure.title} · Edition {deck.procedure.number}
        </Link>
      </p>}
      {deck.kind === 'flashcards' && <InlineFlashcards key={deck.id} lessons={deck.procedure?.lessons} props={{ deckId: deck.id, title: deck.title, cards: items.cards ?? items }} />}
      {deck.kind === 'quiz' && <QuizPanel key={deck.id} deckId={deck.id} />}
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
