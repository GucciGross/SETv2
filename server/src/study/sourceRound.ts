import type { Passage } from '../operations/passages.js';
import { key, missingWord, plain, sourceLines } from '../h5p/lessonLines.js';

const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
type Cue = NonNullable<ReturnType<typeof missingWord>>;
type Card = Cue & { source: Omit<Extract<Passage, { id: string }>, 'excerpt'> };

// Take a complete sentence from the member's own selection. No decks,
// attempts, checkpoints, hypothetical distractors or generated answers.
export function sourceRound(hits: Passage[]) {
  const answers = new Map<string, string | null>();
  const groups: Card[][] = [];
  for (const hit of hits) {
    if ('unavailable' in hit) continue;
    const { kind, id, title, edition, source, sourceId, locator, chunkId, excerpt } = hit;
    const cards: Card[] = [];
    const origin = { kind, id, title, edition, source, sourceId, locator, ...(chunkId && { chunkId }) };
    for (const line of sourceLines(excerpt)) {
      if (/^\s*(?:#{1,6}\s|[QA]:|!\[|@\[|---|===|\[\[|::|\{)/i.test(line)) continue;
      const text = plain(line);
      if (!text || /https?:\/\/|www\.|[<>@{}|\u0000-\u0008\ufffd]/i.test(text)) continue;
      for (const { segment } of sentences.segment(text)) {
        const sentence = segment.trim();
        if (!/[.!。！]$/u.test(sentence) || /…|_{3}|\.\.\.|[?？]/u.test(sentence)) continue;
        const gap = missingWord(sentence);
        if (!gap || /^(?:without|unless|cannot|except|avoid|stop|none|don’t|don't)$/i.test(gap.word)) continue;
        const cue = key(gap.before + '_____' + gap.after);
        if (answers.has(cue)) {
          if (answers.get(cue) !== key(gap.word)) answers.set(cue, null);
          continue;
        }
        answers.set(cue, key(gap.word));
        cards.push({ ...gap, source: origin });
      }
    }
    groups.push(cards);
  }
  // Give each source a turn before taking a second card from any one.
  const round: Card[] = [];
  for (let i = 0; groups.some(group => group[i]); i++) {
    for (const group of groups) {
      const card = group[i];
      if (card && answers.get(key(card.before + '_____' + card.after))) round.push(card);
      if (round.length === 5) return round;
    }
  }
  return round;
}
