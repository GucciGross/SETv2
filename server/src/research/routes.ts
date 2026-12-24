import { assertEdit } from '../spaces/resource-rules.js';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { randomUUID } from 'node:crypto';
import { accessible } from '../spaces/collections.js';
import { pageActor } from '../mcp/actor.js';
import { delegatedUser, pairedBrowser } from '../lib/delegation.js';
import { evidenceChanged, review } from './evidence.js';
import { z } from 'zod';
import { createReadStream } from 'node:fs';
import { join, normalize } from 'node:path';
import { one, q } from '../db.js';
import { requireSpace, rid } from '../lib/http.js';
import { getProvider, chatCompletion } from '../llm/router.js';
import { advance, authorized, cancelResearch, requestedDeck, resumeResearch, transaction, withRun } from './jobs.js';
import { hasGrant } from '../spaces/permissions.js';
import { mdToDoc } from '../lib/markdown.js';
import { syncLinks } from '../pages/routes.js';
import { config } from '../config.js';

/**
 * Deep research routes (PLAN.md Phase 1). The CrewAI worker (compose service
 * `research`) executes runs and writes progress + raw sources into Postgres;
 * this layer creates runs, forwards provider config, and — once the worker
 * finishes — ingests the sources (chunk+embed via the normal pipeline) and
 * creates the cited report page. Ingestion stays in TypeScript; the Python
 * side never embeds.
 */

type Scope = { audience:string; user_id:string; collection_id?:string; source_agent?:string };
async function visibleRuns(req:FastifyRequest, space:string) {
  const user=req.user!.id, agent=pageActor(space,user)?.id;
  const direct=!delegatedUser(req) || pairedBrowser(req);
  const permitted=direct || agent ? await accessible(space,user,agent) : [];
  const research=await hasGrant(space,user,'research');
  const canRead=(r:Scope) => r.audience==='workspace' || (r.audience==='private'
    ? research && r.user_id===user && (direct || (!!agent && r.source_agent===agent))
    : permitted.some(c=>c.id===r.collection_id));
  return {canRead,research,agent,direct,permitted};
}

async function runSpace(req:FastifyRequest, reply:FastifyReply, runId:string, manage=false) {
  const owner=rid(runId) && await one<{space_id:string}>('SELECT space_id FROM research_runs WHERE id=$1',[runId]);
  if (!owner) {reply.code(404).send({error:'Run not found'});return;}
  if (!(await requireSpace(req,reply,owner.space_id,manage?'editor':'viewer',manage?'research':undefined))) return;
  const access=await visibleRuns(req,owner.space_id);
  const row=await one<Scope>('SELECT user_id,audience,collection_id,source_agent FROM research_runs WHERE id=$1 AND space_id=$2',[runId,owner.space_id]);
  if (!row || !access.canRead(row)) {reply.code(404).send({error:'Run not found'});return;}
  reply.header('Cache-Control','private, no-store');
  return { ...access, space:owner.space_id, audience:row.audience };
}

const origins = `(SELECT json_agg(json_build_object('id',o.source_id,'ordinal',o.ordinal,'name',o.title,'uri',o.uri,
  'retrievedAt',o.retrieved_at,'status','ready') ORDER BY o.ordinal)
  FROM research_origins o WHERE o.run_id=r.id)`;

export async function researchRoutes(app: FastifyInstance) {
  const hosts = (process.env.SET_CRAWL_HOSTS ?? '').toLowerCase().split(',').map(h => h.trim()).filter(Boolean);
  app.get('/spaces/:spaceId/research/crawl-hosts', async (req, reply) => {
    if (!await requireSpace(req, reply, (req.params as any).spaceId, 'editor', 'research')) return;
    return { hosts };
  });
  app.post('/spaces/:spaceId/research', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'research'))) return;
    const body = z
      .object({
        question: z.string().min(8).max(2000),
        crawlUrl: z.string().max(2048).url().optional(),
        saveToNotebook: z.boolean().default(false),
        notebookId: z.string().uuid().optional(),
        maxPages: z.number().int().min(1).max(120).optional(),
        maxMinutes: z.number().int().min(5).max(4320).optional(), // 5 min … 72 h
        style: z.string().max(120).optional(), // enum or 'tpl:<templateId>'
      })
      .parse(req.body);

    if (body.crawlUrl) {
      const seed = new URL(body.crawlUrl);
      if (seed.protocol !== 'https:' || !hosts.includes(seed.hostname) || seed.username || seed.password ||
          seed.port || seed.search || seed.hash || body.crawlUrl !== seed.href && body.crawlUrl + '/' !== seed.href) {
        return reply.code(400).send({ error: 'Choose an approved HTTPS documentation URL without credentials, query or fragment.' });
      }
    }
    const spaceRow = await one<{ name: string }>(`SELECT name FROM spaces WHERE id = $1`, [spaceId]);

    const actor = pageActor(spaceId, req.user!.id)?.id;
    if (delegatedUser(req) && !pairedBrowser(req) && !actor) return reply.code(403).send({error:'Installation required.'});
    if (!body.saveToNotebook && body.notebookId) return reply.code(400).send({error:'Confirm saving to the workspace notebook.'});
    // Private drafts never enter workspace pages, decks, search or embedding jobs.
    let notebookId = body.notebookId ?? null;
    if (body.saveToNotebook && !notebookId) {
      const nb = await one<any>(
        `INSERT INTO notebooks (space_id, title, description) VALUES ($1, $2, $3) RETURNING id`,
        [spaceId, `Research: ${body.question.slice(0, 80)}`, 'Deep research run']
      );
      notebookId = nb!.id;
    } else if (notebookId) {
      const owns = await one<any>(`SELECT id FROM notebooks WHERE id = $1 AND space_id = $2`, [notebookId, spaceId]);
      if (!owns) return reply.code(404).send({ error: 'Notebook not found in this space' });
    }

    const settings = await one<{ data: any }>(`SELECT data FROM settings WHERE space_id = $1`, [spaceId]);
    const researchCfg = settings?.data?.research ?? {}
    // resolve workspace report templates (Settings → Deep Research → Templates)
    const templates: any[] = researchCfg.templates ?? [];
    const tpl = body.style?.startsWith('tpl:') ? templates.find((t) => `tpl:${t.id}` === body.style) : undefined;
    const styleValue = tpl ? `tpl:${tpl.id}` : (body.style && ['ste', 'professional', 'executive', 'study'].includes(body.style) ? body.style : (researchCfg.style ?? 'ste'));

    const pages = Math.min(body.maxPages ?? 40,z.number().int().min(1).max(120).catch(120).parse(researchCfg.maxPages));
    const minutes = Math.min(body.maxMinutes ?? 25,z.number().int().min(5).max(4320).catch(4320).parse(researchCfg.maxMinutes));
    const instructions = (tpl?.instructions ?? '').replaceAll('{{date}}', new Date().toISOString().slice(0, 10))
      .replaceAll('{{workspace}}', String(spaceRow?.name ?? '')).replaceAll('{{question}}', body.question.slice(0, 300));
    const run = await one<any>(
      `WITH run AS (
         INSERT INTO research_runs(space_id,user_id,notebook_id,question,progress,style,audience,source_agent)
         VALUES($1,$2,$3,$4,$5,$6,$11,$12) RETURNING *
       ), job AS (
         INSERT INTO research_jobs(run_id,page_limit,deadline,seed_url,instructions)
         SELECT id,$7,created_at+make_interval(mins=>$8),$9,$10 FROM run
       ) SELECT * FROM run`,
      [spaceId, req.user!.id, notebookId, body.question, { pages_budget: pages }, styleValue,
        pages, minutes, body.crawlUrl ?? null, instructions || null,body.saveToNotebook?'workspace':'private',actor ?? null]);
    await dispatch(run.id);
    return { run };
  });

  app.get('/spaces/:spaceId/research', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    reply.header('Cache-Control','private, no-store');
    const access=await visibleRuns(req,spaceId);
    const rows=await q(`SELECT r.id,r.question,r.status,r.created_at,r.finished_at,r.audience,r.notebook_id,
        n.title AS notebook_title, r.report_page_id,
        (SELECT count(*) FROM research_origins o WHERE o.run_id=r.id) AS source_count
       FROM research_runs r LEFT JOIN notebooks n ON n.id=r.notebook_id
       WHERE r.space_id=$1 AND (r.audience='workspace' OR
         (r.audience='private' AND r.user_id=$2 AND $3 AND ($4 OR r.source_agent=$5)) OR
         (r.audience='collection' AND r.collection_id=ANY($6::uuid[])))
       ORDER BY r.created_at DESC LIMIT 50`,
      [spaceId,req.user!.id,access.research,access.direct,access.agent ?? null,access.permitted.map(c=>c.id)]);
    return {runs:rows};
  });

  app.get('/research/:id', async (req, reply) => {
    const id=(req.params as any).id;
    if (!await runSpace(req,reply,id)) return;
    await advance(id);
    // The worker or a grant may have changed while indexing.
    const access=await runSpace(req,reply,id);
    if (!access) return;
    const row=await one<any>(`SELECT r.*,n.title AS notebook_title, v.revision,
        (${evidenceChanged}) AS changed,
        EXISTS(SELECT 1 FROM research_jobs j WHERE j.run_id=r.id AND (j.draft IS NOT NULL OR j.deadline>now())
          AND (r.status='error' OR r.created_at<now()-interval '30 seconds')) AS resumable,
        ${origins} AS sources
        FROM research_runs r LEFT JOIN notebooks n ON n.id=r.notebook_id
        LEFT JOIN research_reviews v ON v.run_id=r.id WHERE r.id=$1`,[id]);
    if (!row || !access.canRead(row)) return reply.code(404).send({error:'Run not found'});
    if (row.changed) return {run:{id,question:row.question,status:row.status,changed:true,created_at:row.created_at,
      audience:row.audience,canManage:false,source_count:0,sources:[],log:[],progress:{}}};
    const {source_agent,user_id,...run}=row;
    return {run:{...run,source_count:row.sources?.length ?? 0,canManage:access.research && row.audience!=='collection'}};
  });

  app.get('/research/:id/citations',async (req,reply) => {
    const id=(req.params as any).id;
    const access=await runSpace(req,reply,id);
    if (!access) return;
    const row=await one<any>(`SELECT r.user_id,r.source_agent,r.collection_id,r.audience,v.claims,v.revision,
      ${origins} AS sources, (${evidenceChanged}) AS changed FROM research_runs r
      JOIN research_reviews v ON v.run_id=r.id WHERE r.id=$1 AND r.status='finished'`,[id]);
    if (!row || !access.canRead(row)) return reply.code(404).send({error:'Evidence unavailable'});
    if (row.changed) return reply.code(409).send({error:'A source changed or was removed. Run the research again.'});
    return {revision:row.revision,claims:row.claims,sources:row.sources ?? []};
  });

  app.post('/research/:id/collection',async (req,reply) => {
    const id=(req.params as any).id;
    const access=await runSpace(req,reply,id,true);
    if (!access) return;
    const {collectionId,revision}=z.object({collectionId:z.string().uuid(),revision:z.string().length(64)}).strict().parse(req.body);
    const user=req.user!.id;
    if (!access.direct && !access.agent) return reply.code(403).send({error:'Installation required.'});
    const note=await withRun(id,db=>transaction(db,async ()=>{
      const {rows:[run]}=await db.query(`SELECT r.*,v.revision FROM research_runs r JOIN research_reviews v ON v.run_id=r.id
        WHERE r.id=$1 AND r.user_id=$2 AND r.status='finished' FOR UPDATE OF r`,[id,user]);
      if (!run || !access.canRead(run) || run.revision!==revision) return;
      const target=(await accessible(access.space,user,access.agent,db)).find(c=>c.id===collectionId);
      if (!target?.can_create) return;
      if (run.audience==='collection' && run.collection_id===collectionId && run.note_id) return run.note_id;
      if (run.audience!=='private' || run.report_md.length>120000) return;
      await authorized(db,run,user);
      const noteId=randomUUID();
      await db.query(`INSERT INTO collection_notes(id,collection_id,title,markdown,author,agent_id)
        VALUES($1,$2,$3,$4,$5,$6)`,[noteId,collectionId,run.question.slice(0,90),run.report_md,user,access.agent ?? null]);
      await db.query("UPDATE research_runs SET audience='collection',collection_id=$2,note_id=$3 WHERE id=$1",[id,collectionId,noteId]);
      return noteId;
    }));
    if (!note) return reply.code(409).send({error:'Check the reviewed version and collection permission, then retry.'});
    return {noteId:note,collectionId};
  });

  /**
   * Rewrite an existing report in Simplified Technical English (short active
   * sentences, plain words, concrete facts; citations preserved). Plain,
   * direct writing also reads like a competent human wrote it — not like
   * generic AI filler.
   */
  app.post('/research/:id/simplify', async (req, reply) => {
    const id = (req.params as any).id;
    if (!(await runSpace(req, reply, id, true))) return;
    const run = await one<any>(`SELECT * FROM research_runs r WHERE r.id=$1
      AND r.audience='workspace' AND NOT (${evidenceChanged})`, [id]);
    if (run?.status !== 'finished' || !run.report_md) return reply.code(400).send({ error: 'No finished report to simplify' });
    if (run.report_page_id) await assertEdit(run.space_id,req.user!.id,'pages',run.report_page_id);
    const provider = await getProvider(run.space_id);
    if (!provider) return reply.code(400).send({ error: 'No LLM provider configured' });

    const STE_RULES = `Rewrite the report in Simplified Technical English (ASD-STE100 style):
- Short sentences. One idea per sentence. Aim for 15 words or fewer.
- Active voice only. Subject, verb, object.
- Use everyday words. No jargon unless you define it on first use.
- Delete all filler and marketing language ("cutting-edge", "it is worth noting that", "in today's world").
- Keep every concrete fact: numbers, names, dates, comparisons.
- Keep every [S#] citation attached to the fact it supports. Add nothing the sources do not say.
- Keep the markdown structure: same headings order, TL;DR first, "Gaps & open questions" last.
Output only the rewritten markdown.`;

    const result = await chatCompletion(provider, null, {
      messages: [
        { role: 'system', content: STE_RULES },
        { role: 'user', content: run.report_md.slice(0, 60000) },
      ],
      temperature: 0.2,
    });
    const next = (result.content ?? '').trim();
    if (!next || next.length < 200) return reply.code(502).send({ error: 'Rewrite came back empty' });

    if (!await runSpace(req,reply,id,true)) return;
    const saved=await withRun(id,db=>transaction(db,async ()=>{
      const {rows:[current]}=await db.query(`SELECT * FROM research_runs WHERE id=$1 FOR UPDATE`,[id]);
      if (current?.report_md!==run.report_md || current.audience!=='workspace') return;
      await authorized(db,current,req.user!.id);
      if (current.report_page_id) {
        await assertEdit(current.space_id,req.user!.id,'pages',current.report_page_id);
        const title=(next.match(/^#\s+(.+)$/m)?.[1] ?? current.question).slice(0,120);
        const result=await db.query(`UPDATE pages SET title=$2,markdown=$3,content=$4,updated_at=now()
          WHERE id=$1 AND space_id=$5 AND markdown=$6 AND deleted_at IS NULL`,
          [current.report_page_id,title,next,JSON.stringify(mdToDoc(next)),current.space_id,run.report_md]);
        if (!result.rowCount) return;
        await syncLinks(current.report_page_id,current.space_id,next,async (sql,args)=>(await db.query(sql,args)).rows);
      }
      const {rows}=await db.query(`SELECT o.source_id AS id,o.ordinal,o.uri,o.title,o.retrieved_at,s.text_content AS body
        FROM research_origins o JOIN sources s ON s.id=o.source_id WHERE o.run_id=$1 ORDER BY o.ordinal`,[id]);
      await review(db,id,next,rows);
      await db.query(`UPDATE research_runs SET report_md=$2,log=log||$3::jsonb WHERE id=$1`,
        [id,next,JSON.stringify([{t:new Date().toISOString(),type:'simplify',message:'Report rewritten and checked.'}])]);
      return true;
    }));
    if (!saved) return reply.code(409).send({error:'The report changed. Review the latest version before retrying.'});
    return {ok:true};
  });

  // report visuals (charts/pictures) written by the worker under
  // DATA_DIR/research-assets/<runId>/. Read through the authenticated client.
  app.get('/research/:id/assets/:file', async (req, reply) => {
    const id = (req.params as any).id as string;
    const file = (req.params as any).file as string;
    if (!/^[\w-]+\.(?:png|jpeg|jpg)$/.test(file) || !rid(id)) return reply.code(400).send({ error: 'bad path' });
    if (!await runSpace(req,reply,id)) return;
    if (!await one(`SELECT 1 FROM research_runs r WHERE id=$1 AND status='finished' AND NOT (${evidenceChanged})`,[id]))
      return reply.code(404).send({error:'Image unavailable'});
    const path = normalize(join(config.dataDir, 'research-assets', id, file));
    if (!path.startsWith(join(config.dataDir, 'research-assets'))) return reply.code(400).send({ error: 'bad path' });
    const stream = createReadStream(path);
    stream.on('error', () => reply.code(404).send({ error: 'not found' }));
    reply.header('content-type', file.endsWith('.png') ? 'image/png' : file.endsWith('.jpg') || file.endsWith('.jpeg') ? 'image/jpeg' : 'application/octet-stream');
    return stream;
  });

  /** One-click study deck from a finished run's ingested notebook sources. */
  app.post('/research/:id/deck', async (req, reply) => {
    const id = (req.params as any).id;
    if (!await runSpace(req, reply, id, true)) return;
    const { kind } = z.object({ kind: z.enum(['flashcards','quiz','studyguide']).default('flashcards') }).parse(req.body ?? {});
    try {
      const deck = await requestedDeck(id, req.user!.id, kind);
      if (deck) return deck;
      return reply.code(409).send({ error: 'Check the finished run, available sources and provider before retrying.' });
    } catch {
      return reply.code(502).send({ error: 'Could not generate the deck. Check permissions and provider availability.' });
    }
  });

  app.post('/research/:id/cancel', async (req, reply) => {
    const id = (req.params as any).id;
    if (!await runSpace(req, reply, id, true)) return;
    if (!await cancelResearch(id)) return reply.code(409).send({ error: 'The run has already finished.' });
    return { ok: true };
  });

  app.post('/research/:id/resume', async (req, reply) => {
    const id = (req.params as any).id;
    if (!await runSpace(req, reply, id, true)) return;
    const work = await resumeResearch(id).catch(() => 'closed');
    if (!work) return reply.code(409).send({ error: 'The worker is still active. Refresh to see its progress.' });
    if (work === 'closed') return reply.code(409).send({ error: 'This run cannot resume. Check the deadline and original author permissions.' });
    if (work === 'ingest') await advance(id);
    else await dispatch(id);
    return { ok: true };
  });
}

// Re-resolve provider credentials on every attempt. Never checkpoint them.
async function dispatch(runId: string) {
  const run = await one<any>(`SELECT r.id,r.space_id,r.question,r.notebook_id,r.style,j.attempt,j.seed_url,
    j.instructions,j.page_limit,s.data->'research' AS settings
    FROM research_runs r JOIN research_jobs j ON j.run_id=r.id LEFT JOIN settings s ON s.space_id=r.space_id
    WHERE r.id=$1 AND r.status='pending'`, [runId]);
  if (!run) return;
  const provider = await getProvider(run.space_id);
  const settings = run.settings ?? {};
  const payload = {
    run_id: run.id, attempt: run.attempt, question: run.question, notebook_id: run.notebook_id,
    style: run.style, style_instructions: run.instructions, crawl_url: run.seed_url, max_pages: run.page_limit,
    llm_config: provider ? {
      base_url: provider.base_url, api_key: provider.api_key, chat_model: settings.chatModel || provider.chat_model,
      ...(settings.visionModel && { vision_model: settings.visionModel }),
    } : {},
    firecrawl_key: settings.firecrawlKey || null, firecrawl_url: settings.firecrawlUrl || null,
  };
  void fetch(config.researchServiceUrl + '/runs', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(10000),
  }).then(async response => {
    if (!response.ok || !(await response.json() as { ok: boolean }).ok) throw Error('Dispatch failed');
  }).catch(async () => {
    await q(`UPDATE research_runs r SET status='error',error='Worker unavailable. Resume when it is online.',
      finished_at=now() FROM research_jobs j WHERE r.id=$1 AND j.run_id=r.id AND j.attempt=$2 AND r.status='pending'`,
      [runId, run.attempt]);
  }).catch(() => { /* A pending run stays recoverable if the database is offline. */ });
}
