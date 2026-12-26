import { z } from 'zod';
import { selectionPath, type QuestionSource } from './sourceQuestion';

const origin = z.object({
  kind: z.enum(['page', 'notebook']), id: z.uuid(), title: z.string(),
  sourceId: z.uuid().nullish(), chunkId: z.uuid().nullish(), source: z.string().nullish(), locator: z.string().nullish(),
  edition: z.string().nullish(),
});
const cards = z.array(z.object({
  source: origin, before: z.string().max(220), after: z.string().max(220),
  word: z.string().min(4).max(24).regex(/^[\p{L}\p{M}]+$/u),
})).max(5);

export type PracticeCard = { before: string; after: string; word: string; label: string; to: string };

// Never open an address from a question or an agent's free-form reply.
// A notebook card always opens the specific indexed source.
export function practiceCards(spaceId: string, value: unknown, refs: (Pick<QuestionSource, 'kind' | 'id'> & {
  sourceId?: string; chunkId?: string;
})[]) {
  const parsed = cards.safeParse(value).data;
  if (!parsed) return;
  const round: PracticeCard[] = [];
  for (const { source, before, after, word } of parsed) {
    if (!refs.some(r => r.kind === source.kind && r.id === source.id &&
      (!r.sourceId || r.sourceId === source.sourceId) && (!r.chunkId || r.chunkId === source.chunkId))) return;
    if (source.kind === 'notebook' && (!source.sourceId || source.edition) ||
        source.kind === 'page' && (source.sourceId || source.chunkId)) return;
    const to = selectionPath(spaceId, { ...source, sourceId: source.sourceId ?? undefined });
    if (!to) return;
    const label = [source.source || source.title || 'Untitled', source.locator].filter(Boolean).join(' · ');
    round.push({ before, word, after, to: source.chunkId ? to + '&chunk=' + source.chunkId : to, label });
  }
  return round;
}

export type RoundTarget =
  | { revision: number; remaining: number[] }
  | { roundKey: string; from:
        { sources: Pick<QuestionSource, 'kind' | 'id'>[]; topic?: string }
        | { workId: string; version: number } | { brief: true } };

export const practiceSummary = z.object({
  revision: z.int().nonnegative(), left: z.int().min(0).max(5), brief: z.literal(true).optional(),
});
export type PracticeSummary = z.infer<typeof practiceSummary>;

const resumeData = z.object({
  cards,
  sources: z.array(origin.pick({ kind: true, id: true })).min(1).max(5),
  remaining: z.array(z.int().nonnegative()).min(1).max(5),
});

export function resumedPractice(space: string, raw: unknown) {
  const value = resumeData.safeParse(raw).data;
  if (!value) return;
  const deck = practiceCards(space, value.cards, value.sources);
  const { remaining } = value;
  if (!deck || remaining.some(i => !deck[i]) || new Set(remaining).size !== remaining.length) return;
  return { cards: deck, remaining };
}

export function practicePath(space: string) {
  return '/spaces/' + space + '/mcp/practice';
}
