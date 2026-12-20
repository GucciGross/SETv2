import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { ContentError, digestSchema } from './editions.js';
import { dependenciesFor, type ApprovedProcedure } from './procedureRules.js';

const uuid = z.string().uuid().toLowerCase();
export const targetSchema = z.object({
  spaceId: uuid,
  releaseId: uuid,
  kind: z.enum(['page', 'path', 'quiz', 'flashcards', 'studyguide', 'audio', 'activity', 'rule']),
  id: uuid,
});
type Target = z.infer<typeof targetSchema>;
const quiz = z
  .array(
    z
      .object({
        question: z.string().trim().min(1).max(2000),
        options: z.array(z.string().trim().min(1).max(500)).min(2).max(8),
        answerIndex: z.number().int().nonnegative(),
      })
      .strict()
      .refine(
        (i) =>
          i.answerIndex < i.options.length &&
          new Set(i.options.map((o) => o.toLowerCase())).size === i.options.length,
      ),
  )
  .min(1)
  .max(100);
const text = z.string().trim().min(1).max(4000);
const study = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('flashcards'), cards: z.array(
    z.object({ front: text, back: text }).strict()).min(1).max(40) }).strict(),
  z.object({ kind: z.literal('studyguide'), markdown: z.string().trim().min(1).max(100000) }).strict(),
  z.object({ kind: z.literal('audio'), segments: z.array(
    z.object({ speaker: z.enum(['Host', 'Expert']), text }).strict()).min(1).max(40) }).strict(),
]);
const confirmation = z
  .object({
    digest: digestSchema,
    action: z.enum(['restore', 'retire']),
    quiz: quiz.optional(),
    study: study.optional(),
  })
  .strict();
type Step = { pageId: string; note?: string; recall?: { question: string; answer: string } };
type Review = {
  action: 'restore' | 'retire' | null;
  material: string;
  instruction: string;
  quiz?: z.infer<typeof quiz>;
  study?: z.infer<typeof study>;
};
type Details = {
  review: Review;
  version: unknown;
  revision?: string;
  path?: { before: Step[]; after: Step[]; editions: string[] };
  deck?: { title: string; settings: unknown; page_id: string };
};
const hash = (obj: unknown) => createHash('sha256').update(JSON.stringify(obj)).digest('hex');
const stale = () =>
  new ContentError(409, 'This review has changed or was already resolved. Refresh alignment.');
const unavailable = (): Details => ({
  version: null,
  review: {
    action: 'retire',
    material: 'Unavailable material',
    instruction: 'Close this review. No missing or archived content will be restored.',
  },
});

async function pathReview(db: PoolClient, t: Target, write: boolean): Promise<Details> {
  const {
    rows: [path],
  } = await db.query(
    `SELECT title,description,items,assignees FROM learning_paths WHERE space_id=$1 AND id=$2
      ${write ? 'FOR UPDATE' : ''}`,
    [t.spaceId, t.id],
  );
  if (!path) return unavailable();
  const steps: Step[] = path.items;
  const { rows } = await db.query(
    `SELECT p.id,p.title,p.markdown,p.working_copy,p.superseded,
       p.release_id=$3 OR EXISTS(SELECT 1 FROM procedure_materials m
         WHERE m.release_id=$3 AND m.kind='page' AND m.target_id=p.id AND NOT m.excluded) affected
     FROM guidance_pages p
     WHERE p.space_id=$1 AND p.id::text=ANY($2::text[]) AND NOT p.is_template ORDER BY p.id`,
    [t.spaceId, steps.map((i) => i.pageId.toLowerCase()), t.releaseId],
  );
  const pages = new Map(rows.map((p) => [p.id, p]));
  const { rows: editions } = await db.query('SELECT id FROM path_editions WHERE path_id=$1 ORDER BY id', [
    t.id,
  ]);
  const after = steps.map((i) => (pages.get(i.pageId.toLowerCase())?.affected ? { pageId: i.pageId } : i));
  const blocked =
    !steps.length ||
    steps.some((i) => {
      const p = pages.get(i.pageId.toLowerCase());
      return !p || p.working_copy || p.superseded;
    });
  const material = [
    path.title,
    path.description,
    ...steps.map((i, n) => {
      const p = pages.get(i.pageId.toLowerCase());
      return [
        `${n + 1}. ${p?.title ?? 'Unavailable lesson'}`,
        p?.markdown,
        i.note && (p?.affected ? 'Remove note · ' : 'Note · ') + i.note,
        i.recall &&
          (p?.affected ? 'Remove practice · ' : 'Practice · ') + i.recall.question + ' / ' + i.recall.answer,
      ]
        .filter(Boolean)
        .join('\n');
    }),
  ]
    .filter(Boolean)
    .join('\n\n');
  return {
    version: [path, rows, editions],
    path: { before: steps, after, editions: editions.map((e) => e.id) },
    review: {
      material,
      action: blocked ? null : 'restore',
      instruction: blocked
        ? 'Resolve unavailable lessons, working copies and withheld pages before restoring this path.'
        : 'Reopen the live path for its existing roster. Remove notes and recall prompts on affected steps. Prior editions remain historical.',
    },
  };
}

async function inspect(
  db: PoolClient,
  t: Target,
  hold: ApprovedProcedure & { revision: string },
  write: boolean,
): Promise<Details> {
  const args = [t.spaceId, t.id];
  const lock = write ? 'FOR UPDATE' : '';
  if (t.kind === 'page') {
    const {
      rows: [page],
    } = await db.query(
      `SELECT title,markdown,md5(jsonb_build_array(title,markdown)::text) revision
       FROM pages WHERE space_id=$1 AND id=$2 AND deleted_at IS NULL AND NOT is_template ${lock}`,
      args,
    );
    if (!page) return unavailable();
    const decision = await db.query(
      `SELECT 1 FROM intelligence_decisions WHERE space_id=$1 AND kind='page' AND id=$2 AND revision=$3
       AND decision='superseded'`,
      [...args, page.revision],
    );
    const { rows: lessons } = await db.query<ApprovedProcedure>(
      `SELECT page_id AS "pageId", path_id AS "pathId", title,markdown,
        release_id AS "releaseId",edition_id AS "editionId" FROM procedure_guidance
        WHERE space_id=$1 AND release_id=$2 ORDER BY page_id`,[t.spaceId,t.releaseId]);
    const conflict = dependenciesFor(
      { id: t.id, title: page.title, before: '', after: page.markdown },
      lessons,
      true,
    ).find((d) => d.conflict);
    const blocked = page.revision === hold.revision || !page.markdown.trim() || !!decision.rowCount;
    return {
      version: page,
      revision: page.revision,
      review: {
        material: page.title + '\n\n' + page.markdown,
        action: blocked || conflict ? null : 'restore',
        instruction: blocked
          ? 'Correct and save this page, then review the new wording here.'
          : conflict?.reason ??
            'Check this wording against the approved procedure. Restore only this revision. Any other holds still apply.',
      },
    };
  }
  if (t.kind === 'path') return pathReview(db, t, write);
  if (t.kind === 'quiz' || t.kind === 'flashcards' || t.kind === 'studyguide' || t.kind === 'audio') {
    const {
      rows: [deck],
    } = await db.query(
      `SELECT title,items,settings,page_id FROM decks WHERE space_id=$1 AND id=$2 AND kind=$3 ${lock}`,
      [...args, t.kind],
    );
    if (!deck) return unavailable();
    const {
      rows: [source],
    } = await db.query(
      `SELECT title,markdown,release_id,superseded FROM guidance_pages WHERE space_id=$1 AND id=$2 AND NOT is_template`,
      [t.spaceId, deck.page_id],
    );
    const other = await db.query(
      `SELECT 1 FROM procedure_repair_queue WHERE space_id=$1 AND target_id=$2 AND kind=$4 AND release_id<>$3`,
      [...args, t.releaseId, t.kind],
    );
    const ready = source && !source.superseded;
    const version = [deck, source, !!other.rowCount];
    if (t.kind !== 'quiz') {
      const parsed = study.safeParse({ ...deck.items, kind: t.kind });
      const replace = parsed.success && ready && !other.rowCount;
      const review: Review = {
        material: [deck.title, source?.markdown].filter(Boolean).join('\n\n'),
        action: !ready ? null : replace ? 'restore' : 'retire',
        instruction: !ready
          ? 'Restore the source page before reviewing this material.'
          : other.rowCount
            ? 'Close this hold. Another procedure still requires review.'
            : !parsed.success
              ? 'Keep this format retired. Generate a new copy from the approved lesson.'
              : 'Check each line against the approved lesson. Save a new copy or retire this material. Prior reviews stay with the original.',
      };
      if (replace && parsed.success) review.study = parsed.data;
      return { version, review, deck };
    }
    const raw = Array.isArray(deck.items) ? deck.items : deck.items?.items;
    const parsed = quiz.safeParse(
      Array.isArray(raw) &&
        raw.map((i) =>
          i && i.type !== 'open'
            ? { question: i.question, options: i.options, answerIndex: i.answerIndex }
            : null,
        ),
    );
    const replace = parsed.success && ready && !other.rowCount;
    const review: Review = {
      material: [deck.title, source?.markdown].filter(Boolean).join('\n\n'),
      action: !ready ? null : replace ? 'restore' : 'retire',
      instruction: !ready
        ? 'Restore the source page before reviewing this quiz.'
        : other.rowCount
          ? 'Close this hold. Another procedure still requires review of this quiz.'
          : !parsed.success
            ? 'Keep this quiz retired. Create a new assessment for this item format.'
            : 'Correct the questions and answer keys. Save a separate quiz without the previous explanations. Original scores and enrollment rules remain separate.',
    };
    if (replace && parsed.success) review.quiz = parsed.data;
    return { version, review, deck };
  }
  const {
    rows: [row],
  } = await db.query(
    t.kind === 'activity'
      ? `SELECT title,draft_revision,published_revision,archived FROM h5p_activities WHERE space_id=$1 AND id=$2 ${lock}`
      : `SELECT e.snapshot->>'title' title, e.number, r.enabled,r.edition FROM training_rules r
       JOIN path_editions e ON e.id=r.edition WHERE r.space_id=$1 AND r.id=$2 ${write ? 'FOR UPDATE OF r' : ''}`,
    args,
  );
  if (!row) return unavailable();
  if (row.enabled || row.published_revision) throw stale();
  return {
    version: row,
    review: {
      action: 'retire',
      material:
        t.kind === 'activity'
          ? row.title + ' · Draft ' + row.draft_revision
          : row.title + ' · Edition ' + row.number,
      instruction:
        t.kind === 'activity'
          ? 'Close this review and leave the game unpublished. To reuse it, save and publish a corrected revision in Studio.'
          : 'Close this review and keep this rule disabled. Manage the new audience through the approved procedure.',
    },
  };
}

export async function repair(db: PoolClient, t: Target, user: string, write: boolean, body: unknown) {
  const args = [t.spaceId, t.releaseId, t.kind, t.id];
  const input = write ? confirmation.parse(body) : null;
  const fingerprint = hash(input);
  if (input) {
    const {
      rows: [prior],
    } = await db.query(
      `SELECT reviewed_by,fingerprint,replacement_id FROM procedure_repairs
        WHERE space_id=$1 AND release_id=$2 AND kind=$3 AND target_id=$4 AND digest=$5`,
      [...args, input.digest],
    );
    if (prior) {
      if (prior.reviewed_by !== user || prior.fingerprint !== fingerprint) throw stale();
      return { ok: true, replacementId: prior.replacement_id ?? undefined };
    }
  }
  const {
    rows: [hold],
  } = await db.query(
    `SELECT q.revision,g.title,g.markdown,g.path_id AS "pathId",g.page_id AS "pageId",
       g.id AS "releaseId",g.edition_id AS "editionId" FROM procedure_repair_queue q
     JOIN procedure_releases g ON g.id=q.release_id AND g.space_id=q.space_id
     JOIN procedure_heads h ON h.release_id=q.release_id
     WHERE q.space_id=$1 AND q.release_id=$2 AND q.kind=$3 AND q.target_id=$4
     ${write ? 'FOR SHARE OF h' : ''}`,
    args,
  );
  if (!hold) {
    if (write) throw stale();
    throw new ContentError(404, 'Review unavailable.');
  }
  const { version, review, revision, path, deck } = await inspect(db, t, hold, write);
  const digest = hash([args, hold, version, review]);
  if (!input) return { ...review, approved: hold.title + '\n\n' + hold.markdown, digest };
  const retireOnly = input.action === 'retire' && (review.quiz || review.study) && !input.quiz && !input.study;
  if (input.digest !== digest || (!retireOnly && (input.action !== review.action ||
      !!input.quiz !== !!review.quiz || input.study?.kind !== review.study?.kind)))
    throw stale();
  let restored = revision,
    replacementId: string | undefined;
  if (path) {
    const {
      rows: [updated],
    } = await db.query(
      `UPDATE learning_paths SET items=$3 WHERE space_id=$1 AND id=$2
       RETURNING md5(jsonb_build_array(title,description,items)::text) revision`,
      [t.spaceId, t.id, JSON.stringify(path.after)],
    );
    restored = updated.revision;
  }
  if (deck && (input.quiz || input.study)) {
    if (input.quiz && (input.quiz.length !== review.quiz?.length || hash(input.quiz) === hash(review.quiz)))
      throw new ContentError(400, 'Correct the quiz before approving a replacement.');
    if (input.study && hash(input.study) === hash(review.study))
      throw new ContentError(400, 'Correct the study material before approving a replacement.');
    const items = input.quiz ? input.quiz.map((i) => ({ ...i, type: 'mcq' })) :
      input.study?.kind === 'flashcards' ? { cards: input.study.cards } :
      input.study?.kind === 'audio' ? { segments: input.study.segments } : { markdown: input.study?.markdown };
    const {
      rows: [created],
    } = await db.query(
      `INSERT INTO decks(space_id,kind,title,items,page_id,settings)
       VALUES ($1,$6,$2,$3,$4,$5) RETURNING id`,
      [
        t.spaceId,
        deck.title,
        JSON.stringify(items),
        deck.page_id,
        deck.settings,
        t.kind,
      ],
    );
    replacementId = created.id;
  }
  await db.query(
    `INSERT INTO procedure_repairs(space_id,release_id,kind,target_id,digest,fingerprint,action,reviewed_by,
       restored_revision,replacement_id,previous_steps,historical_editions)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      ...args,
      digest,
      fingerprint,
      replacementId ? 'replace' : input.action,
      user,
      restored,
      replacementId,
      path && JSON.stringify(path.before),
      path?.editions ?? [],
    ],
  );
  return { ok: true, replacementId };
}
