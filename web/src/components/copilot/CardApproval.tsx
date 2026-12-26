import { z } from 'zod';
import { useApiResource } from '../../lib/useApiResource';
import { useApp } from '../../stores/app';
import type { H5PActivity } from '../h5p/api';
import type { Card } from '../h5p/RecallDeck';

const ref = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('page'), id: z.uuid() }).strict(),
  z.object({ kind: z.literal('notebook'), id: z.uuid(), sourceId: z.uuid(), chunkId: z.uuid().optional() }).strict(),
]);

// Read the name and cards from Studio in the member's session. A proposed
// activity title comes from the model and may not identify the actual source.
export default function CardApproval({ spaceId, args }: { spaceId: string; args: Record<string, unknown> }) {
  const current = useApp(s => s.currentSpaceId);
  const source = ref.safeParse(args.source).data;
  const url = source && current === spaceId && z.uuid().safeParse(spaceId).success
    ? '/spaces/' + spaceId + '/h5p/card-source?' + new URLSearchParams(Object.entries(source)) : null;
  const { data, loading, error, reload } = useApiResource<{
    origin: NonNullable<H5PActivity['cardSource']>; cards: Card[];
  }>(url);
  if (loading) return <p className="my-2 text-xs text-set-dim" aria-live="polite">Checking the source…</p>;
  if (error || !source || !data || data.origin?.kind !== source.kind || data.origin.id !== source.id ||
      data.origin.sourceId !== ('sourceId' in source ? source.sourceId : undefined) ||
      data.origin.chunkId !== ('chunkId' in source ? source.chunkId : undefined)) {
    return <p className="my-2 text-xs text-set-warn">Couldn’t verify the source. {error &&
      <button type="button" className="min-h-11 underline" onClick={reload}>Retry preview</button>}</p>;
  }
  const changed = args.revision !== undefined && data.origin.revision !== args.revision;
  const cards = data.cards;
  return <div className="mt-2 border-l-2 border-set-accent pl-2 text-xs [overflow-wrap:anywhere]">
    <p className="font-medium">{source.kind === 'page' ? 'Page' : source.chunkId ? 'Indexed passage' : 'Notebook source'} · {data.origin.title}</p>
    {changed ? <p className="text-set-warn">Source changed. Deny this request and ask for a new preview.</p>
      : !cards.length || cards.some(card => !card.answer.trim() || !card.question.trim())
        ? <p className="text-set-warn">No complete cards. Choose another source or write cards in Studio.</p> : <>
          {!args.revision && <p className="mt-1 text-set-dim">Uses the latest saved text when you approve.</p>}
          <details>
            <summary className="w-fit cursor-pointer py-3.5 font-semibold text-set-accent">
              Preview {cards.length === 1 ? '1 card' : cards.length + ' cards'}
            </summary>
            <ol className="mb-2 max-h-40 list-decimal overflow-auto whitespace-pre-wrap pl-5" tabIndex={0} aria-label="Proposed recall cards">
              {cards.map((card, i) => <li className="mb-2" key={i}>{card.question}
                <p className="mt-1 text-set-dim">{card.answer}</p>
              </li>)}
            </ol>
          </details>
        </>}
  </div>;
}
