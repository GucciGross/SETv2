import { setWriter } from '../pages/writer.js';
import type { PoolClient } from 'pg';
import { pool, q } from '../db.js';
import { mdToDoc } from '../lib/markdown.js';
import { getProvider, embedTexts } from '../llm/router.js';
import { fingerprint } from '../intelligence/models.js';
import { chunkText } from '../rag/chunker.js';
import { syncLinks } from '../pages/routes.js';
import { generateFromText } from '../study/generate.js';
import { effectivePermissions } from '../spaces/permissions.js';
import { evidenceChanged, review, type Capture } from './evidence.js';

export type DeckKind = 'flashcards' | 'quiz' | 'studyguide';
type Research = {
  id: string; space_id: string; user_id: string; status: string; style: string; question: string;
  audience: 'workspace' | 'private' | 'collection';
  notebook_id: string; report_page_id?: string; draft: string;
  progress: { auto_deck_id?: string; decks?: Partial<Record<DeckKind, string>> };
};
export const event = (type: string, message: string) => JSON.stringify([{ t: new Date().toISOString(), type, message }]);

// The Python worker takes the same connection-scoped lock. A crash releases
// it immediately. Cancellation only locks the run row, so it never waits on
// a provider. No database transaction spans an embedding or model call.
export async function withRun<T>(id: string, fn: (db: PoolClient) => Promise<T>): Promise<T | undefined> {
  const db = await pool.connect();
  const key = ['research:' + id.toLowerCase()];
  let locked = false;
  try {
    locked = (await db.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok', key)).rows[0].ok;
    if (locked) return await fn(db);
  } finally {
    // Discard the connection if the unlock itself fails.
    let discard = false;
    if (locked) {
      try { await db.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', key); }
      catch { discard = true; }
    }
    db.release(discard);
  }
}

export async function transaction<T>(db: PoolClient, work: () => Promise<T>) {
  await db.query('BEGIN');
  try {
    const result = await work();
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

export async function cancelResearch(id: string) {
  const db = await pool.connect();
  try {
    return await transaction(db, async () => {
      const row = (await db.query('SELECT status FROM research_runs WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!row || row.status === 'finished') return false;
      if (row.status === 'cancelled') return true;
      await db.query(`UPDATE research_runs SET status='cancelled',finished_at=now(),error=NULL,report_md=NULL,
        log=log||$2::jsonb WHERE id=$1`, [id, event('cancel', 'Research cancelled.')]);
      await db.query('DELETE FROM research_jobs WHERE run_id=$1', [id]);
      return true;
    });
  } finally { db.release(); }
}

export async function authorized(db: PoolClient, run: Research, user = run.user_id) {
  const { rows: [member] } = await db.query(
    `SELECT m.role,m.custom_roles,m.overrides,a.roles,a.defaults
       FROM memberships m
       LEFT JOIN workspace_access a ON a.space_id=m.space_id
       WHERE m.space_id=$1 AND m.user_id=$2 AND ($4::text='private'
         OR ($4='workspace' AND EXISTS (SELECT 1 FROM notebooks n WHERE n.space_id=m.space_id AND n.id=$3)))
       FOR SHARE OF m`,
    [run.space_id, user, run.notebook_id, run.audience]);
  if (!member || !effectivePermissions(member).includes('research')) throw Error('Research permission changed');
  if (run.status==='finished' && run.audience==='workspace' && !(await db.query(`SELECT 1 FROM research_runs r WHERE r.id=$1
    AND r.status='finished' AND r.audience='workspace' AND NOT (${evidenceChanged})`,[run.id])).rowCount)
    throw Error('Research evidence changed');
}

export async function resumeResearch(id: string) {
  return withRun(id, db => transaction(db, async () => {
    const { rows: [run] } = await db.query(
      `SELECT r.*,j.draft,j.deadline>clock_timestamp() AS remaining
       FROM research_runs r JOIN research_jobs j ON j.run_id=r.id
       WHERE r.id=$1 AND r.status NOT IN ('cancelled','finished') FOR UPDATE OF r`, [id]);
    if (!run || (!run.draft && !run.remaining)) return 'closed';
    await authorized(db, run);
    // An interrupted ingestion has a durable handoff. Never rerun collection.
    await db.query('UPDATE research_jobs SET attempt=gen_random_uuid() WHERE run_id=$1', [id]);
    await db.query(`UPDATE research_runs SET status=$2,error=NULL,finished_at=NULL,log=log||$3::jsonb WHERE id=$1`,
      [id, run.draft ? 'synthesized' : 'pending', event('resume', 'Resuming from the saved checkpoint.')]);
    return run.draft ? 'ingest' : 'collect';
  }));
}

function context(sources: Pick<Capture, 'title'|'body'>[]) {
  return sources.map(s => '[' + s.title + ']\n' + s.body).join('\n\n').slice(0, 24000);
}

async function storeDeck(db: PoolClient, run: Research, kind: DeckKind, items: unknown) {
  const { rows: [deck] } = await db.query(
    `INSERT INTO decks(space_id,notebook_id,kind,title,items) VALUES($1,$2,$3,$4,$5) RETURNING id`,
    [run.space_id, run.notebook_id, kind, kind + ' — ' + run.question.slice(0, 60), JSON.stringify(items)]);
  const progress = { decks: { ...run.progress.decks, [kind]: deck.id },
    ...(kind === 'flashcards' && { auto_deck_id: deck.id }) };
  await db.query(`UPDATE research_runs SET progress=progress||$2::jsonb,log=log||$3::jsonb WHERE id=$1`,
    [run.id, JSON.stringify(progress), event('deck', 'Created ' + kind + ' from this run.')]);
  return deck.id as string;
}

export async function requestedDeck(id: string, user: string, kind: DeckKind) {
  return withRun(id, async db => {
    const { rows: [run] } = await db.query<Research>("SELECT * FROM research_runs WHERE id=$1 AND status='finished'", [id]);
    if (!run || run.audience!=='workspace') return;
    await authorized(db, run, user);
    const previous = run.progress.decks?.[kind] ?? (kind === 'flashcards' ? run.progress.auto_deck_id : undefined);
    const response = (deckId: string) => ({ deckId, notebookId: run.notebook_id, kind });
    if (previous) return response(previous);
    const { rows } = await db.query(
      `SELECT o.title,s.text_content AS body FROM research_origins o JOIN sources s ON s.id=o.source_id
       WHERE s.notebook_id=$1 AND o.run_id=$2 AND s.status='ready' ORDER BY o.ordinal`, [run.notebook_id, id]);
    if (!rows.length) return;
    const provider = await getProvider(run.space_id);
    if (!provider) return;
    const items = await generateFromText(provider, context(rows), kind, run.question.slice(0, 120));
    return transaction(db, async () => {
      await authorized(db, run, user);
      return response(await storeDeck(db, run, kind, items));
    });
  });
}

async function publish(db: PoolClient, run: Research, deck: unknown) {
  return transaction(db, async () => {
    const live = await db.query("SELECT 1 FROM research_runs WHERE id=$1 AND status='ingesting' FOR UPDATE", [run.id]);
    if (!live.rowCount) return;
    await setWriter(db, { user: run.user_id, source: 'system', tool: 'research' });
    await authorized(db, run);
    // Existing sources can be present on an upgrade from the old worker.
    // Never let a legacy source ID overwrite a different notebook.
    const { rows: sources } = await db.query(`SELECT id,uri,title,body,retrieved_at,ordinal,prepared
      FROM research_captures WHERE run_id=$1 ORDER BY ordinal`, [run.id]);
    await db.query(`INSERT INTO research_origins(run_id,ordinal,source_id,uri,title,retrieved_at,digest)
      SELECT run_id,ordinal,id,uri,title,retrieved_at,sha256(convert_to(body,'UTF8'))
      FROM research_captures WHERE run_id=$1`,[run.id]);
    await review(db,run.id,run.draft,sources);
    if (run.audience==='private') {
      await db.query(`UPDATE research_runs SET status='finished',report_md=$2,error=NULL,finished_at=now(),
        log=log||$3::jsonb WHERE id=$1`,[run.id,run.draft,event('finished','Report ready for private review.')]);
      await db.query('DELETE FROM research_jobs WHERE run_id=$1',[run.id]);
      return;
    }
    for (const item of sources) {
      const meta = { research_run_id: run.id, url: item.uri, title: item.title, captured_at: item.retrieved_at,
        source_index: item.ordinal };
      const saved = await db.query(`INSERT INTO sources(id,notebook_id,kind,name,uri,mime,size_bytes,text_content,meta,status)
        VALUES ($1,$2,'web',$3,$4,'text/markdown',$5,$6,$7,'ready')
        ON CONFLICT(id) DO UPDATE SET status='ready',error=NULL,meta=sources.meta||excluded.meta
        WHERE sources.notebook_id=excluded.notebook_id AND sources.text_content=excluded.text_content
          AND sources.meta->>'research_run_id'=excluded.meta->>'research_run_id'`,
        [item.id, run.notebook_id, (item.title || item.uri).slice(0,280), item.uri,
          Buffer.byteLength(item.body), item.body, meta]);
      if (!saved.rowCount) throw Error('Source changed');
      await db.query('DELETE FROM chunks WHERE source_id=$1', [item.id]);
      await db.query(`INSERT INTO chunks(source_id,notebook_id,idx,heading,content,page_label,embedding,meta)
        SELECT $1,$2,idx,heading,content,"pageLabel",embedding,meta FROM jsonb_to_recordset($3)
        AS parts(idx int, heading text, content text, "pageLabel" text, embedding jsonb, meta jsonb)`,
        [item.id, run.notebook_id, JSON.stringify(item.prepared.chunks)]);
    }
    const dim = sources[0]?.prepared.dim;
    if (dim) await db.query('UPDATE notebooks SET embedding_dim=$2 WHERE id=$1', [run.notebook_id, dim]);
    const title = (run.draft.match(/^#\s+(.+)$/m)?.[1] ?? run.question).slice(0, 120);
    let page = run.report_page_id;
    if (!page) {
      page = (await db.query(`INSERT INTO pages(space_id,title,markdown,content,created_by)
        VALUES ($1,$2,$3,$4,$5) RETURNING id`, [run.space_id, title, run.draft, JSON.stringify(mdToDoc(run.draft)), run.user_id])).rows[0].id;
      await syncLinks(page!, run.space_id, run.draft, async (sql, args) => (await db.query(sql,args)).rows);
    }
    if (deck) await storeDeck(db, run, 'flashcards', deck);
    await db.query(`UPDATE research_runs SET status='finished',report_page_id=$2,report_md=$3,
      error=NULL,finished_at=now(),log=log||$4::jsonb WHERE id=$1`,
      [run.id, page, run.draft, event('finished', 'Published the report and indexed sources.')]);
    await db.query('DELETE FROM research_jobs WHERE run_id=$1', [run.id]);
  });
}

export async function advance(id: string) {
  const [candidate] = await q(`SELECT space_id FROM research_runs WHERE id=$1 AND status IN ('synthesized','ingesting')`, [id]);
  if (!candidate) return;
  const provider = await getProvider(candidate.space_id);
  return withRun(id, async db => {
    const { rows: [run] } = await db.query<Research>(
      `UPDATE research_runs r SET status='ingesting',log=CASE WHEN r.status='synthesized' THEN r.log||$2::jsonb ELSE r.log END
       FROM research_jobs j WHERE r.id=$1 AND r.status IN ('synthesized','ingesting') AND j.run_id=r.id AND j.draft IS NOT NULL
       RETURNING r.*,j.draft`, [id, event('ingest', 'Indexing saved sources.')]);
    if (!run) return;
    const live = async () => !!(await db.query("SELECT 1 FROM research_runs WHERE id=$1 AND status='ingesting'", [id])).rowCount;
    try {
      await authorized(db, run);
      if (run.audience==='private') return await publish(db,run,null);
      const shared = await db.query('SELECT 1 FROM intelligence_settings WHERE space_id=$1', [run.space_id]);
      const model = shared.rowCount ? null : provider;
      const identity = model?.embed_model ? fingerprint(model) : 'hash';
      const { rows: captures } = await db.query<Capture & { model?: string }>(
        `SELECT id,uri,title,body,ordinal,prepared->>'model' AS model FROM research_captures
         WHERE run_id=$1 ORDER BY ordinal`, [id]);
      for (const source of captures) {
        if (source.model === identity) continue;
        if (!await live()) return;
        const raw = chunkText(source.body);
        if (!raw.length) throw Error('Empty source');
        const embedded = await embedTexts(model, raw.map(c => (c.heading ? c.heading + '\n' : '') + c.content));
        const chunks = raw.map((chunk, i) => ({ ...chunk, embedding: embedded.vectors[i], meta: { embedding: identity } }));
        // A process restart reuses finished chunks with the same model.
        const saved = await db.query('UPDATE research_captures SET prepared=$2 WHERE id=$1',
          [source.id, { model: identity, dim: model?.embed_model ? embedded.dim : null, chunks }]);
        if (!saved.rowCount) return;
      }
      let deck;
      if (run.style === 'study' && !run.progress.auto_deck_id && captures.length) {
        if (!await live()) return;
        await authorized(db, run);
        if (!provider) throw Error('Study provider unavailable');
        deck = await generateFromText(provider, context(captures), 'flashcards', run.question.slice(0,120));
      }
      await publish(db, run, deck);
    } catch {
      await db.query(`UPDATE research_runs SET status='error',finished_at=now(),
        error='Indexing stopped. Check the notebook, provider and permissions, then resume.', log=log||$2::jsonb
        WHERE id=$1 AND status='ingesting'`, [id, event('error', 'The checkpoint was kept for a retry.')]);
    }
  });
}
