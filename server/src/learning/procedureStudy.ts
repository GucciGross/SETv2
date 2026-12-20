import type { PoolClient } from 'pg';
import { z } from 'zod';
import { DocumentError } from './documents.js';
import { narration, lessonText } from './lessonText.js';
import type { snapshotSchema } from './editions.js';
import { currentDeck } from './procedureScope.js';

const formats = ['studyguide', 'audio', 'flashcards', 'quiz'] as const;
export const studyFormats = z
  .array(z.enum(formats))
  .max(4)
  .refine((v) => new Set(v).size === v.length);
type Format = (typeof formats)[number];
type Snapshot = z.infer<typeof snapshotSchema>;
const labels = {
  studyguide: 'Study guide',
  audio: 'Audio overview',
  flashcards: 'Flashcards',
  quiz: 'Practice quiz',
};

function quiz(lessons: Snapshot['lessons']) {
  const prompts = lessons.flatMap((l) => (l.recall ? [l.recall] : []));
  const key = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/[.!?]$/, '');
  if (
    prompts.length < 2 ||
    prompts.some((p) => p.answer.length > 500) ||
    new Set(prompts.map((p) => key(p.question))).size !== prompts.length ||
    new Set(prompts.map((p) => key(p.answer))).size !== prompts.length
  )
    throw new DocumentError(
      'For a quiz, add at least two distinct practice questions with different answers of up to 500 characters.',
    );
  return {
    items: prompts.map(({ question, answer }, i) => {
      const options = [...prompts.slice(i + 1), ...prompts.slice(0, i)].slice(0, 3).map((p) => p.answer);
      const answerIndex = (i + 1) % (options.length + 1);
      options.splice(answerIndex, 0, answer);
      return { question, options, answerIndex };
    }),
  };
}

// No provider call and no access to the private decision forms. Publication
// uses exactly the same deterministic content shown in the owner's preview.
export function studyMaterials(snapshot: Snapshot, selected: Format[] = []) {
  const { lessons } = snapshot;
  return formats
    .filter((kind) => selected.includes(kind))
    .map((kind) => {
      const title = labels[kind] + ' — ' + snapshot.title;
      if (kind === 'studyguide')
        return {
          kind,
          title,
          items: {
            markdown: lessons
              .map((l, i) => '## ' + (i + 1) + '. ' + l.title + '\n\n' + lessonText(l.markdown))
              .join('\n\n'),
          },
        };
      if (kind === 'audio')
        return {
          kind,
          title,
          items: {
            segments: lessons.map((l, i) => {
              const text = narration(l.markdown);
              if (!text)
                throw new DocumentError(
                  'Add a description or transcript to lesson ' + (i + 1) + ' for narration.',
                );
              return { speaker: 'Expert', text: i + 1 + '. ' + l.title + '.\n' + text };
            }),
          },
        };
      if (kind === 'flashcards')
        return {
          kind,
          title,
          items: {
            cards: lessons.map((l, i) => {
              const back = l.recall?.answer ?? narration(l.markdown);
              if (!back || back.length > 4000)
                throw new DocumentError(
                  'Add a short practice answer to lesson ' + (i + 1) + ' for its flashcard.',
                );
              return { front: l.recall?.question ?? 'What should you remember from “' + l.title + '”?', back };
            }),
          },
        };
      return { kind, title, items: quiz(lessons) };
    });
}

export async function publishStudy(
  db: PoolClient,
  space: string,
  page: string,
  release: string,
  materials: ReturnType<typeof studyMaterials>,
) {
  if (!materials.length) return;
  await db.query(
    `WITH created AS (
    INSERT INTO decks(space_id,page_id,kind,title,items)
    SELECT $1,$2,kind,title,items FROM jsonb_to_recordset($3::jsonb) d(kind text,title text,items jsonb)
    RETURNING id,kind
  ) INSERT INTO procedure_study_decks(release_id,kind,deck_id)
    SELECT $4,kind,id FROM created`,
    [space, page, JSON.stringify(materials), release],
  );
}

// The release alias is the outer procedure_heads or enrollments row.
export const studyLinks = (alias: 'h' | 'e') => `(
  SELECT jsonb_agg(jsonb_build_object('id',d.id,'kind',d.kind) ORDER BY d.kind)
  FROM procedure_study_decks m JOIN decks d ON d.id=m.deck_id
  WHERE m.release_id=${alias}.release_id AND d.space_id=${alias === 'h' ? 'h' : 'r'}.space_id AND ${currentDeck('d')}
)`;
