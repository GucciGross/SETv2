import type { IContentMetadata } from '@lumieducation/h5p-server';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { one, pool, q } from '../db.js';
import { localBuilder } from '../llm/gameBuilder.js';
import { gameModels, gameOllama } from '../llm/gameOllama.js';
import type { JwtUser } from '../lib/tokens.js';
import { recordActivity } from '../team/activity.js';
import { placementTargets, StudioError } from './domain.js';
import { previewCards, readCardSource, type AutomaticCards, type SourceCards } from './sourceCards.js';
import { deckParameters } from './from-deck.js';
import { requireUsableLibrary } from './libraries.js';
import { forkContent, removeContent, runtime } from './runtime.js';
import { activityFor, assertPlacement, spaceRole, summary } from './service.js';
import { buildTrainingActivity, trainingActivityTypes, type TrainingLesson } from './trainingGames.js';
import { coachGame, type GamePlan } from './gameCoach.js';
import { reviewGame, type GameReview } from './gameReview.js';
import { getSurfaces } from '../surfaces.js';

export { trainingActivityTypes };
export const trainingActivitySchema = z.object({
  requestId: z.string().uuid(),
  pathId: z.string().uuid(),
  type: z.enum(trainingActivityTypes),
  title: z.string().trim().min(1).max(160).regex(/^[^\x00-\x1f]+$/).optional(),
}).strict();

type Source = TrainingLesson & { path: string };
const sourceSql = `SELECT left(lp.title,160) AS path, left(g.title,160) AS title,
          left(g.markdown,20001) AS markdown, CASE WHEN g.release_id IS NULL THEN step.item->'recall'
          ELSE (SELECT e.snapshot->'lessons'->((step.position-1)::int)->'recall' FROM procedure_releases r
            JOIN path_editions e ON e.id=r.edition_id WHERE r.id=g.release_id AND r.path_id=lp.id) END AS recall,
          g.release_id
   FROM learning_paths lp
   JOIN memberships m ON m.space_id=lp.space_id AND m.user_id=$3 AND m.role IN ('owner','editor')
   CROSS JOIN LATERAL jsonb_array_elements(lp.items) WITH ORDINALITY AS step(item,position)
   JOIN pages p ON p.space_id=lp.space_id AND p.id::text=lower(step.item->>'pageId')
   JOIN guidance_pages g ON g.space_id=p.space_id AND g.id=p.id
   WHERE lp.space_id=$1 AND lp.id=$2 AND NOT g.superseded AND NOT g.is_template
     AND NOT EXISTS (SELECT 1 FROM procedure_retired t WHERE t.kind='path' AND t.target_id=lp.id)
     -- Never turn an incomplete procedure into an apparently current game.
     AND NOT EXISTS (
       SELECT 1 FROM procedure_sources s
       LEFT JOIN guidance_pages required ON required.id=s.page_id AND required.space_id=lp.space_id
       WHERE s.path_id=lp.id AND (required.id IS NULL OR required.is_template OR required.superseded)
     )
   ORDER BY step.position LIMIT 40`;
const fingerprint = (rows: (Source & { release_id?: string | null })[]) => createHash('sha256')
  .update(JSON.stringify(rows.map(({ release_id, ...row }) => release_id ? { ...row, release_id } : row))).digest('hex');
type Suggestion = { model: string; plan?: GamePlan; source?: string; review?: GameReview };
const pending = new Map<string, Promise<Suggestion | undefined>>();

// Only called for a first revision visible to an editor. Compare the same
// bounded training inputs used for generation, without returning their text.
export async function trainingProvenance(spaceId: string, activityId: string, userId: string) {
  const row = await one<{
    builder_model: string | null; builder_assisted: boolean; review: GameReview | null;
    source_path_id: string | null; source_hash: string | null;
  }>(`SELECT builder_model,builder_assisted,review,source_hash,
       (SELECT path_id FROM h5p_placements hp WHERE hp.space_id=t.space_id
         AND hp.activity_id=t.activity_id AND hp.path_id=t.source_path_id LIMIT 1) AS source_path_id
     FROM training_activities t WHERE t.activity_id=$1 AND t.space_id=$2`, [activityId, spaceId]);
  if (!row) return {};
  const name = gameModels.find(m => m.id === row.builder_model)?.name;
  const builder = name ? { name, assisted: row.builder_assisted, review: row.review ?? undefined } : undefined;
  if (!row.source_hash || !row.source_path_id || !(await getSurfaces(spaceId)).paths) return { builder };
  const rows = await q<Source>(sourceSql, [spaceId, row.source_path_id, userId]);
  return { builder, sourcePath: { id: row.source_path_id, changed: row.source_hash !== fingerprint(rows) } };
}

// Never hold a database connection or page lock while waiting on a GPU.
// A retry can join the same inference, but the durable receipt decides who saves.
async function suggest(key: string[], input: z.infer<typeof trainingActivitySchema>, hash: string) {
  const [spaceId, userId] = key;
  const builder = await localBuilder(spaceId);
  if (!builder) return;
  const { model, host } = builder;
  const id = JSON.stringify([...key, hash, host, model]);
  const existing = pending.get(id);
  if (existing) return existing;
  if (pending.size >= 3) return { model };
  async function draft(): Promise<Suggestion | undefined> {
    if (await one('SELECT 1 FROM training_activities WHERE space_id=$1 AND created_by=$2 AND request_id=$3', key)) return;
    const rows = await q<Source>(sourceSql, [spaceId, input.pathId, userId]);
    if (!rows.length) return;
    const signal = AbortSignal.timeout(90_000);
    const runner = gameOllama(host);
    const ask = (system: string, source: string, schema: Record<string, unknown>) =>
      runner.ask(model, signal, system, source, schema);
    const plan = await coachGame(rows, input.type, ask);
    if (!plan) return { model, review: { status: 'discarded' } };
    // Recheck access between passes so edits, role revocations or a model
    // change during generation never initiate a review of stale content.
    const selection = await localBuilder(spaceId);
    const source = fingerprint(rows);
    if (selection?.model !== model || selection.host !== host ||
        !(await getSurfaces(spaceId)).paths ||
        source !== fingerprint(await q<Source>(sourceSql, [spaceId, input.pathId, userId]))) {
      return { model, review: { status: 'discarded' } };
    }
    const review = await reviewGame(rows, input.type, plan, ask);
    return { model, review, plan: review.status === 'checked' ? plan : undefined, source };
  }
  const task = draft().catch(() => ({ model })).finally(() => pending.delete(id));
  pending.set(id, task);
  return task;
}

// A lost response can be retried by the import form, Copilot or MCP. Never
// republish, overwrite a subsequent edit, or reattach a detached game on replay.
export async function createTrainingActivity(spaceId: string, user: JwtUser, input: z.infer<typeof trainingActivitySchema> | SourceCards | AutomaticCards) {
  const role = await spaceRole(spaceId, user.id, 'editor');
  const placement = 'source' in input ? input.source : { kind: 'path' as const, id: input.pathId };
  const pathId = placement.kind === 'path' ? placement.id : undefined;
  await assertPlacement(spaceId, placement);
  const key = [spaceId, user.id, input.requestId];
  const hash = createHash('sha256').update(JSON.stringify('source' in input ? input : [pathId, input.type, input.title])).digest('hex');
  const suggestion: Suggestion | undefined = 'source' in input ? undefined : await suggest(key, input, hash);
  if (suggestion) await assertPlacement(spaceId, placement);
  let model = suggestion?.model, assisted = false, review = suggestion?.review;
  const client = await pool.connect();
  let target: string | undefined, committing = false;
  let id: string, type: string;
  try {
    await client.query('BEGIN');
    const claimed = await client.query(
      `INSERT INTO training_activities (space_id,created_by,request_id,body_hash)
       VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [...key, hash]);
    if (!claimed.rowCount) {
      const { rows: [receipt] } = await client.query(
        `SELECT activity_id,format,builder_model,builder_assisted,review FROM training_activities
         WHERE space_id=$1 AND created_by=$2 AND request_id=$3 AND body_hash=$4`, [...key, hash]);
      if (!receipt?.activity_id) throw new StudioError(409, 'This game request was already used. Check H5P Studio before creating another.');
      id = receipt.activity_id;
      type = receipt.format;
      model = receipt.builder_model;
      assisted = receipt.builder_assisted;
      review = receipt.review;
    } else {
      target = await forkContent(spaceId);
      const rt = await runtime({ spaceId, user, role, mode: 'edit', readable: [target], writable: [target], allocate: target });
      let content, origin, sourceHash: string;
      if ('source' in input) {
        const library = await requireUsableLibrary(rt.libraryStorage, { machineName: 'H5P.Dialogcards', majorVersion: 1, minorVersion: 9 });
        const material = await readCardSource(spaceId, user.id, input.source, client);
        origin = material.origin;
        if (input.revision && origin.revision !== input.revision)
          throw new StudioError(409, 'The source changed. Refresh the excerpt and check your cards before saving.');
        const deck = 'cards' in input ? input : previewCards(material);
        type = 'cards';
        sourceHash = origin.revision;
        content = deckParameters({ kind: 'flashcards', title: input.title ?? deck.title,
          items: { cards: deck.cards.map(({ question, answer }) => ({ front: question, back: answer })) } }, [library]);
      } else {
        const { rows } = await client.query<Source>(sourceSql + ' FOR SHARE OF m,lp,p', [spaceId, pathId, user.id]);
        if (!rows.length) throw new StudioError(422, 'Check the path and restore any missing or withheld lessons before building a game.');
        sourceHash = fingerprint(rows);
        const build = (plan?: GamePlan) => buildTrainingActivity(rows, input.type, input.title, rows[0].path, rt.libraryStorage, plan);
        // Ignore stale wording if the source was edited or the owner turned AI off.
        const current = suggestion?.plan && suggestion.source === sourceHash &&
          (await client.query('SELECT 1 FROM local_game_builders WHERE space_id=$1 AND active_model=$2 FOR SHARE',
            [spaceId, model])).rowCount;
        const coached = current ? await build(suggestion?.plan).catch(() => undefined) : undefined;
        const game = coached ?? await build();
        assisted = !!coached;
        if (!assisted && review?.status === 'checked') review = { status: 'discarded' };
        type = game.type;
        content = game.content;
      }
      const { params, library } = content;
      const saved = await rt.editor.saveOrUpdateContent(undefined!, params.params, params.metadata as unknown as IContentMetadata, library, rt.user);
      if (saved !== target) throw new StudioError(500, 'The game could not be saved.');
      const created = await client.query<{ id: string }>(
        'INSERT INTO h5p_activities (space_id,title,created_by,draft_revision,card_source) VALUES ($1,$2,$3,1,$4) RETURNING id',
        [spaceId, params.metadata.title, user.id, origin ?? null]);
      id = created.rows[0].id;
      await client.query('INSERT INTO h5p_revisions (activity_id,revision,content_id,title,library,created_by) VALUES ($1,1,$2,$3,$4,$5)',
        [id, target, params.metadata.title, library, user.id]);
      await client.query(`INSERT INTO h5p_placements (activity_id,space_id,${placementTargets[placement.kind].column}) VALUES ($1,$2,$3)`, [id, spaceId, placement.id]);
      await client.query(`UPDATE training_activities SET activity_id=$4,format=$5,builder_model=$6,builder_assisted=$7,
          review=$8,source_path_id=$9,source_hash=$10 WHERE space_id=$1 AND created_by=$2 AND request_id=$3`,
        [...key, id, type, model ?? null, assisted, review ?? null, pathId, sourceHash]);
    }
    committing = true;
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    // A lost COMMIT response does not prove a rollback. Keep referenced files intact.
    if (target && !committing) await removeContent(spaceId, target).catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  if (target) void recordActivity(spaceId, user.id, 'h5p_saved', { activityId: id, revision: 1 });
  const activity = summary(await activityFor(id, user.id));
  const name = gameModels.find(m => m.id === model)?.name;
  return { activity, type, pathId, reused: !target, studioUrl: `/app/space/${spaceId}/h5p/${id}?preview=1`,
    ...(name ? { builder: { model, name, assisted, review: review ?? undefined } } : {}) };
}
