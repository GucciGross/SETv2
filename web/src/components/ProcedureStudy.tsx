import { BookOpen, Copy, Headphones, ListChecks } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { StudyKind, StudyLink } from '../lib/learningPaths';
import type { ImpactPreview, UpdatePlan } from '../lib/procedureUpdate';

const formats = {
  studyguide: {
    name: 'Study guide',
    Icon: BookOpen,
    details: 'All lessons with their reviewed formatting and media.',
  },
  audio: {
    name: 'Audio overview',
    Icon: Headphones,
    details: 'Read the lesson text and descriptions aloud with browser speech.',
  },
  flashcards: {
    name: 'Flashcards',
    Icon: Copy,
    details: 'One card per lesson, using its practice answer or the lesson text.',
  },
  quiz: {
    name: 'Practice quiz',
    Icon: ListChecks,
    details: 'Use at least two practice questions with distinct short answers.',
  },
};
const kinds = Object.keys(formats) as StudyKind[];

export function StudyLinks({ spaceId, study }: { spaceId: string; study?: StudyLink[] }) {
  if (!study?.length) return null;
  return (
    <nav className="my-2 flex flex-wrap gap-x-5 text-sm" aria-label="Study this procedure">
      {kinds.map((kind) => {
        const match = study.find((s) => s.kind === kind);
        if (!match) return null;
        const { name, Icon } = formats[kind];
        return (
          <Link
            key={kind}
            className="inline-flex min-h-11 items-center gap-1.5 font-medium hover:underline underline-offset-4"
            to={`/app/space/${spaceId}/notebook/none/deck/${match.id}`}
          >
            <Icon size={16} aria-hidden />
            {name}
          </Link>
        );
      })}
    </nav>
  );
}

export function StudyChoices({
  plan,
  change,
  count,
}: {
  plan: UpdatePlan;
  change: (p: UpdatePlan) => void;
  count: number;
}) {
  const selected = plan.formats ?? [];
  const choices = kinds.filter((k) => k !== 'quiz' || count > 1 || selected.includes(k));
  return (
    <details className="border-y border-set-border">
      <summary className="min-h-11 cursor-pointer py-3 text-base font-semibold">
        Publish study materials{' '}
        <span className="text-sm font-normal text-set-dim">({selected.length || 'optional'})</span>
      </summary>
      <p className="max-w-prose text-set-dim">
        Create these materials locally from the approved lessons. They’ll be available to the workspace. Only the
        day seven check can demonstrate retention.
      </p>
      <div className="my-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {choices.map((kind) => {
          const { name, details, Icon } = formats[kind];
          return (
            <label key={kind} className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
              <input
                className="mt-1 size-4 shrink-0 accent-set-accent"
                type="checkbox"
                aria-label={'Publish ' + name}
                checked={selected.includes(kind)}
                onChange={(e) =>
                  change({
                    ...plan,
                    formats: e.target.checked ? [...selected, kind] : selected.filter((k) => k !== kind),
                  })
                }
              />
              <span>
                <span className="flex items-center gap-1.5 font-medium">
                  <Icon size={15} aria-hidden />
                  {name}
                </span>
                <span className="block text-set-dim">{details}</span>
              </span>
            </label>
          );
        })}
      </div>
    </details>
  );
}

export function StudyPreview({ study }: { study: ImpactPreview['study'] }) {
  if (!study?.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">New study materials</h2>
      <p className="max-w-prose text-set-dim">
        Check the content before approval. Quiz choices come from other lessons. Make sure only one answer fits
        each question.
      </p>
      <div className="divide-y divide-set-border border-y border-set-border">
        {study.map(({ kind, items }) => (
          <details key={kind}>
            <summary className="min-h-11 cursor-pointer py-2.5 font-medium">{formats[kind].name}</summary>
            <div className="max-h-80 space-y-3 overflow-auto pb-4">
              {items.markdown && (
                <p className="whitespace-pre-wrap">
                  The guide uses the learner preview for each lesson. Text version below.{'\n\n'}
                  {items.markdown}
                </p>
              )}
              {items.segments?.map((s, i) => (
                <p key={i} className="whitespace-pre-line">
                  {s.text}
                </p>
              ))}
              {items.cards?.map((c, i) => (
                <div key={i}>
                  <h3 className="font-medium">{c.front}</h3>
                  <p className="whitespace-pre-line">{c.back}</p>
                </div>
              ))}
              {items.items?.map((q, i) => (
                <div key={i}>
                  <h3 className="font-medium">{q.question}</h3>
                  <ol className="list-decimal pl-5">
                    {q.options.map((o, j) => (
                      <li key={j}>
                        {o}
                        {q.answerIndex === j && <b className="text-set-ok"> · Correct</b>}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
