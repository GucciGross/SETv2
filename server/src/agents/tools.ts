import { assertEdit } from '../spaces/resource-rules.js';
import { hasGrant } from '../spaces/permissions.js';
import { H5P_TOOLS } from '../h5p/tools.js';
import { z } from 'zod';
import { one, q } from '../db.js';
import { mdToDoc } from '../lib/markdown.js';
import { bus } from '../lib/events.js';
import { syncLinks } from '../pages/routes.js';
import { retrieve } from '../rag/provider.js';
import { generateDeck, createDeckRecord, studySource } from '../study/generate.js';
import type { Provider } from '../llm/router.js';
import type { ToolDef } from '../llm/router.js';
import { providerAcceptsScreenshots, MAX_INLINE_SCREENSHOT_BYTES } from './visionRouting.js';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../config.js';
import { searchWorkspace } from '../spaces/search.js';
import { intelligence, intelligenceTool } from '../intelligence/engine.js';
import { readGuidance } from '../intelligence/guidance.js';
import { readPageDescription, taskDescription } from './procedures.js';
import { memoryTool, recallMemory } from '../spaces/memory.js';
import { listMyTasks } from '../team/tasks.js';
import { nextLearningStep, stepDescription, stepInput, stepToolName } from '../team/next-learning.js';

/** Default capture retention (days). 0 = keep forever; overridable per space
 *  in Settings → Companion (settings.captures.retentionDays). */
const CAPTURE_RETENTION_DAYS = 30;

/** Persist a capture PNG and return its API url. Keeps ~1MB data URLs out of
 *  the event stream (inline payloads stall the CopilotKit transport) and
 *  records a history row so the gallery can replay the session afterwards. */
async function saveCapturePng(pngB64: string, meta: {
  spaceId: string; userId: string; action: string; windowTitle?: string;
  windowId?: string; width?: number; height?: number;
}): Promise<string | null> {
  try {
    const dir = join(config.dataDir, 'captures');
    await mkdir(dir, { recursive: true });
    const file = `${randomUUID()}.png`;
    await writeFile(join(dir, file), Buffer.from(pngB64, 'base64'));
    await q(
      `INSERT INTO captures (space_id, user_id, file, action, window_title, window_id, width, height)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [meta.spaceId, meta.userId, file, meta.action, meta.windowTitle ?? null,
       meta.windowId ?? null, meta.width ?? null, meta.height ?? null]
    );
    // trust surface housekeeping: expire old captures per the space's
    // retention setting while we're already on this code path
    try {
      const s = await one<{ data: any }>(`SELECT data FROM settings WHERE space_id = $1`, [meta.spaceId]);
      const days = Number(s?.data?.captures?.retentionDays ?? CAPTURE_RETENTION_DAYS);
      if (days > 0) {
        const expired = await q(
          `DELETE FROM captures WHERE space_id = $1 AND created_at < now() - make_interval(days => $2::int) RETURNING file`,
          [meta.spaceId, days]
        );
        for (const r of expired as any[]) await unlink(join(dir, r.file)).catch(() => {});
      }
    } catch {
      // retention is best-effort; never block the capture itself
    }
    return `/api/captures/${file}`;
  } catch {
    return null;
  }
}

export interface ToolContext {
  spaceId: string;
  userId: string;
  provider: Provider | null;
}

export interface ToolResult {
  ok: boolean;
  result: any;
  a2ui?: A2UIComponent[];
}

export interface A2UIComponent {
  type: 'card' | 'kv' | 'table' | 'quiz' | 'flashcards' | 'viewer3d' | 'form' | 'list' | 'image';
  props: Record<string, any>;
}

interface ToolDef2 {
  name: string;
  description: string;
  parameters: any;
  write: boolean;
  run: (args: any, ctx: ToolContext) => Promise<ToolResult>;
}

async function findPageByTitleOrId(ctx: ToolContext, ref: string): Promise<{ id: string; title: string; markdown: string } | null> {
  const byId = await one<any>(`SELECT id, title, markdown FROM pages WHERE id::text = $1 AND space_id = $2 AND deleted_at IS NULL`, [ref, ctx.spaceId]);
  if (byId) return byId;
  const byTitle = await one<any>(
    `SELECT id, title, markdown FROM pages WHERE space_id = $1 AND lower(title) = lower($2) AND deleted_at IS NULL LIMIT 1`,
    [ctx.spaceId, ref]
  );
  return byTitle ?? null;
}

// Tool arguments are generated after request validation. A notebook ID in
// those arguments must belong to the workspace that authorized the run.
async function notebookInSpace(spaceId: string, id: unknown) {
  return z.string().uuid().safeParse(id).success &&
    !!(await one('SELECT id FROM notebooks WHERE id = $1 AND space_id = $2', [id, spaceId]));
}

/** AG-UI clips JSON at 4,000 characters after the engine adds hasScreenshot. */
function taskPreview({ paths, started, tasks, practice, editionAssignments }: Awaited<ReturnType<typeof listMyTasks>>) {
  const fits = (result: object) => JSON.stringify({ ...result, hasScreenshot: false }).length <= 4000;
  const review = practice ? { practice } : {};
  const full = { paths, ...(editionAssignments?.length ? { editionAssignments } : {}), ...(started?.length ? { started } : {}), tasks, ...review };
  if (fits(full)) return full;

  // Leave room for one row of each kind even if JSON escapes every character.
  const labelLimit = started?.length && paths.length && tasks.length ? 64 : 96;
  const label = (text: string) => text.length > labelLimit ? text.slice(0, labelLimit - 1) + '…' : text;
  const courses = (rows: typeof paths) => rows.slice(0, 8).map(p => ({
    ...p, title: label(p.title), nextPageTitle: p.nextPageTitle && label(p.nextPageTitle),
  }));
  const preview = {
    ...review, truncated: true, totalPaths: paths.length, totalTasks: tasks.length, route: '/app/tasks',
    paths: courses(paths),
    ...(editionAssignments?.length ? {
      totalEditionAssignments: editionAssignments.length,
      editionAssignments: editionAssignments.slice(0, 8).map(e => ({
        ...e, title: label(e.title), nextPageTitle: e.nextPageTitle && label(e.nextPageTitle),
      })),
    } : {}),
    ...(started?.length ? { started: courses(started), totalStarted: started.length } : {}),
    tasks: tasks.slice(0, 8).map(t => ({ ...t, pageTitle: label(t.pageTitle) })),
  };
  // Trim tails from the largest group first. Assignments win ties.
  const groups = [preview.tasks, preview.started ?? [], preview.paths, preview.editionAssignments ?? []];
  while (!fits(preview)) {
    const largest = groups.reduce((a, b) => a.length >= b.length ? a : b);
    largest.pop();
  }
  return preview;
}

/**
 * Agent computer use (Phase 4) — queues kind='cua' teach tasks that the
 * user's companion executes against cua-driver, then polls for the result.
 * Capture format (numbered element index + bounds) adapted from
 * hermes-agent's tools/computer_use/tool.py (MIT, Nous Research).
 */
async function runCuaOp(ctx: ToolContext, op: Record<string, any>, timeoutMs = 120_000): Promise<ToolResult> {
  if (!(await hasGrant(ctx.spaceId, ctx.userId, 'teach')))
    return { ok: false, result: { error: 'Teaching access is required.' } };
  const task = await one<any>(
    `INSERT INTO teach_tasks (space_id, user_id, title, kind, op) VALUES ($1, $2, $3, 'cua', $4) RETURNING id`,
    [ctx.spaceId, ctx.userId, `cua:${op.action}`, JSON.stringify(op)]
  );
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
    const row = await one<any>(`SELECT status, result, result_data FROM teach_tasks WHERE id = $1`, [task!.id]);
    if (row?.status === 'done' || row?.status === 'error') {
      const data = row.result_data ?? {};
      if (row.status === 'error') return { ok: false, result: { error: data.error ?? row.result ?? 'companion error' } };
      // The human sees the capture through the registered frontend tool
      // renderer (screen_capture/screen_act in ToolRenderers) using the
      // served URL; the model additionally gets the inline data-URL
      // screenshot in the thread message only when vision routing allows.
      // Keep screenshotUrl early in the object: the emitted tool result is
      // sliced to 4000 chars and the summary can exceed that.
      const png: string | undefined = data.png_b64;
      // screen_act results nest the follow-up capture under `after`
      const cap = data.after ?? data;
      const screenshotUrl = png
        ? await saveCapturePng(png, {
            spaceId: ctx.spaceId,
            userId: ctx.userId,
            action: op.action === 'capture' || !op.action ? 'capture' : `act:${op.action}`,
            windowTitle: cap.window_title,
            windowId: cap.window_id,
            width: data.width,
            height: data.height,
          })
        : null;
      if (png && providerAcceptsScreenshots(ctx.provider) && png.length * 0.75 < MAX_INLINE_SCREENSHOT_BYTES) {
        const visionSummary = data.summary ?? (data.after ? `${data.action_result ?? 'ok'}\n${data.after.summary}` : undefined) ?? row.result;
        return {
          ok: true,
          result: { screenshotUrl, windowId: data.window_id, summary: visionSummary, screenshot: `data:image/png;base64,${png}` },
        };
      }
      const summary = data.summary
        ?? (data.after ? `${data.action_result ?? 'ok'}\n${data.after.summary}` : undefined)
        ?? JSON.stringify(data).slice(0, 4000);
      const note = png && !providerAcceptsScreenshots(ctx.provider) ? '\n(screenshot omitted — active model is not vision-capable; ground on the element index)' : '';
      return { ok: true, result: { screenshotUrl, windowId: data.window_id, summary: summary + note } };
    }
  }
  await q(`UPDATE teach_tasks SET status='error', result='Screen request expired', finished_at=now()
    WHERE id=$1 AND status IN ('queued','running')`, [task!.id]);
  return { ok: false, result: { error: 'companion did not answer in time — is it connected? (Settings → Companion)' } };
}

const CUA_TARGET_PROPS = {
  app: { type: 'string', description: 'App or title to match. Ask the user to select an exact window if ambiguous.' },
  window_id: { type: 'string', description: 'Exact window id from a previous capture (most precise)' },
  pid: { type: 'number', description: 'Target process id (optional)' },
};

// Native H5P semantics can exceed both the 4k AG-UI event and the model's
// 12k tool result. Return addressable field names instead of sliced JSON.
function h5pCatalog(result: any, field?: string) {
  const fits = (value: object) => JSON.stringify({ ...value, hasScreenshot: false }).length <= 4000;
  if (fits(result)) return result;
  if (!result.library) {
    const names = result.libraries.map((l: any) => `${l.machineName} ${l.majorVersion}.${l.minorVersion}`);
    return { installed: names, hint: 'Use search for a specific library and its version fields.' };
  }
  const { machineName, majorVersion, minorVersion } = result.library;
  const library = { machineName, majorVersion, minorVersion };
  const compact = { library, semantics: result.semantics };
  if (fits(compact)) return compact;
  const root = result.semantics.length === 1 && result.semantics[0];
  const children = root?.fields ?? root?.field?.fields;
  const prefix = children ? (field || root.name) + '.' : '';
  const fields = (children ?? result.semantics).map((f: any) => prefix + f.name);
  return { library, fields, hint: 'Call h5p_content_types again with this library and one field name from fields.' };
}

export const TOOLS: ToolDef2[] = [
  ...H5P_TOOLS.map((tool): ToolDef2 => ({ ...tool, async run(args, ctx) {
    try {
      const result = await tool.run(args, ctx);
      return { ok: true, result: tool.name === 'h5p_content_types' ? h5pCatalog(result, args.field) : result };
    }
    catch (error: any) { return { ok: false, result: { error: error.message } }; }
  } })),
  {
    name: 'map_overview',
    description:
      'Summarize the workspace knowledge graph: page and link counts, the named page communities (neighborhoods) with how fresh or quiet each one is, the most-connected hub pages, and loose pages nothing links to. Use this whenever the user asks about the map, the graph, how the workspace is organized, neighborhoods, or what has gone quiet.',
    parameters: { type: 'object', properties: {} },
    write: false,
    async run(_args, ctx) {
      const nodes = await q<any>(
        `SELECT id, title, updated_at, created_at FROM pages WHERE space_id = $1 AND deleted_at IS NULL AND is_template = false`,
        [ctx.spaceId]
      );
      const edges = await q<any>(
        `SELECT l.source_id AS source, l.target_id AS target FROM links l
         JOIN pages s ON s.id = l.source_id
         JOIN pages t ON t.id = l.target_id
         WHERE l.space_id = $1
           AND s.deleted_at IS NULL AND s.is_template = false
           AND t.deleted_at IS NULL AND t.is_template = false`,
        [ctx.spaceId]
      );
      const g = {
        nodes: nodes.map((n: any) => ({ id: String(n.id) })),
        edges: edges.map((e: any) => ({ source: String(e.source), target: String(e.target) })),
      };
      const { detectCliques } = await import('./cliques.js');
      const { cliques, strays } = detectCliques(g);
      const titles = new Map<string, string>(nodes.map((n: any) => [String(n.id), n.title]));
      const updated = new Map<string, number>(nodes.map((n: any) => [String(n.id), n.updated_at ? new Date(n.updated_at).getTime() : 0]));
      const created = new Map<string, number>(nodes.map((n: any) => [String(n.id), n.created_at ? new Date(n.created_at).getTime() : 0]));
      const now = Date.now();
      const day = 86_400_000;

      // freshness of a neighborhood = the NEWEST edit among its members
      const neighborhoods = cliques.slice(0, 8).map((c) => {
        const lastTouch = Math.max(...c.memberIds.map((id) => updated.get(id) ?? 0));
        return {
          name: c.name,
          pages: c.memberIds.length,
          hub: titles.get(c.hubId) ?? '?',
          sample: c.memberIds.slice(0, 5).map((id) => titles.get(id) ?? '?'),
          lastTouchDaysAgo: Number.isFinite(lastTouch) && lastTouch > 0 ? Math.round((now - lastTouch) / day) : null,
        };
      });

      // the neighborhood whose OLDEST member is the youngest — the map's latest arrival
      let newest: { c: (typeof cliques)[number]; born: number } | null = null;
      for (const c of cliques) {
        const born = Math.max(...c.memberIds.map((id) => created.get(id) ?? 0));
        if (!born) continue;
        if (!newest || born > newest.born) newest = { c, born };
      }
      const newestNeighborhood = newest
        ? {
            name: newest.c.name,
            hub: titles.get(newest.c.hubId) ?? '?',
            pages: newest.c.memberIds.length,
            bornDaysAgo: Math.round((now - newest.born) / day),
          }
        : null;

      const deg = new Map<string, number>();
      for (const e of g.edges) {
        deg.set(e.source, (deg.get(e.source) ?? 0) + 1);
        deg.set(e.target, (deg.get(e.target) ?? 0) + 1);
      }
      const hubs = [...deg.entries()]
        .sort((x, y) => y[1] - x[1])
        .slice(0, 3)
        .map(([id, d]) => ({ title: titles.get(id) ?? '?', links: d }));

      const looseIds = [...strays].filter((id) => (deg.get(id) ?? 0) === 0);
      // oldest loose pages first — the ones that have been drifting the longest
      const looseSorted = [...looseIds].sort((x, y) => (created.get(x) ?? 0) - (created.get(y) ?? 0));
      return {
        ok: true,
        result: {
          pages: nodes.length,
          links: edges.length,
          neighborhoods,
          newestNeighborhood,
          hubs,
          loosePages: {
            count: looseIds.length,
            sample: looseSorted.slice(0, 10).map((id) => ({
              title: titles.get(id) ?? '?',
              daysOld: created.get(id) ? Math.round((now - (created.get(id) ?? 0)) / day) : null,
            })),
          },
        },
      };
    },
  },
  {
    ...intelligenceTool, write:false,
    async run(args,ctx){
      const result=await intelligence(args,ctx,'copilot');
      return {ok:true,result:{evidence:result.evidence,hits:result.hits.slice(0,8).map(h=>({
        marker:h.marker,title:h.title.slice(0,160),kind:h.kind,id:h.id,revision:h.revision,releaseId:h.releaseId,
        locator:h.locator.slice(0,160),url:h.url,excerpt:h.excerpt.slice(0,600),reasons:h.reasons
      }))}}
    }
  },
  {
    ...memoryTool,
    write: false,
    async run(args, ctx) {
      return { ok: true, result: await recallMemory(args, ctx) };
    },
  },
  {
    name: 'search_workspace',
    description: 'Search the workspace pages, databases and notebooks by keyword. Use this before reading or creating pages.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'Search keywords' } }, required: ['query'] },
    write: false,
    async run(args, ctx) {
      const result = await searchWorkspace(ctx.spaceId, args.query, { source: 'agent' });
      const items = [
        ...result.pages.map(({ id, title, icon }) => ({ id, title, icon: icon ?? '', kind: 'page' })),
        ...result.notebooks.map(({ id, title }) => ({ id, title, kind: 'notebook' })),
        ...result.databases.map(({ id, name }) => ({ id, title: name, kind: 'database' })),
      ];
      return {
        ok: true,
        result,
        a2ui: items.length
          ? [{ type: 'list', props: { title: `Workspace results — "${args.query}"`, items } }]
          : undefined,
      };
    },
  },
  {
    name: stepToolName,
    description: stepDescription,
    parameters: stepInput,
    write: false,
    async run(args, ctx) {
      return { ok: true, result: await nextLearningStep(args, ctx) };
    },
  },
  {
    name: 'list_my_tasks',
    description: taskDescription + ' Large lists return a preview with counts and a route to My Tasks.',
    parameters: { type: 'object', properties: {} },
    write: false,
    async run(_args, ctx) {
      return { ok: true, result: taskPreview(await listMyTasks(ctx.spaceId, ctx.userId)) };
    },
  },
  {
    name: 'read_page',
    description: readPageDescription + ' Returns the first 8,000 characters. Check the original for omitted details.',
    parameters: { type: 'object', properties: { ref: { type: 'string', description: 'Page id or title' } }, required: ['ref'] },
    write: false,
    async run(args, ctx) {
      const page = await readGuidance(ctx.spaceId, args.ref);
      return page
        ? { ok: true, result: { ...page, spaceId: ctx.spaceId, markdown: page.markdown.slice(0, 8000) } }
        : { ok: false, result: { error: 'Page not found' } };
    },
  },
  {
    name: 'create_page',
    description: 'Create a new page in the workspace with markdown content. Wiki links like [[Other Page]] are supported.',
    parameters: {
      type: 'object',
      properties: { title: { type: 'string' }, markdown: { type: 'string' }, parentId: { type: 'string', description: 'Optional parent page id' } },
      required: ['title'],
    },
    write: true,
    async run(args, ctx) {
      const page = await one<any>(
        `INSERT INTO pages (space_id, parent_id, title, markdown, content, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, title`,
        [ctx.spaceId, args.parentId ?? null, args.title, args.markdown ?? '', JSON.stringify(mdToDoc(args.markdown ?? '')), ctx.userId]
      );
      await syncLinks(page!.id, ctx.spaceId, args.markdown ?? '');
      bus.publish({ spaceId: ctx.spaceId, type: 'page_created', payload: { pageId: page!.id } });
      const { telemetry } = await import('../telemetry/index.js');
      telemetry.track('page_created');
      return {
        ok: true,
        result: { pageId: page!.id, title: page!.title },
        a2ui: [{ type: 'card', props: { title: page!.title, icon: '', pageId: page!.id, body: (args.markdown ?? '').slice(0, 500), action: 'open_page' } }],
      };
    },
  },
  {
    name: 'create_notebook',
    description:
      'Create a new research notebook. Notebooks are containers for indexed sources (documents) that can be searched with citations and turned into study material. Use this when the user asks for a new notebook.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Notebook title' },
        description: { type: 'string', description: 'Optional short description of what the notebook collects' },
      },
      required: ['title'],
    },
    write: true,
    async run(args, ctx) {
      const nb = await one<any>(
        `INSERT INTO notebooks (space_id, title, description) VALUES ($1, $2, $3) RETURNING id, title`,
        [ctx.spaceId, args.title, args.description ?? '']
      );
      bus.publish({ spaceId: ctx.spaceId, type: 'notebook_created', payload: { notebookId: nb!.id } });
      return {
        ok: true,
        result: { notebookId: nb!.id, title: nb!.title },
        a2ui: [{ type: 'card', props: { title: nb!.title, icon: '', notebookId: nb!.id, body: args.description ?? 'New research notebook', action: 'open_notebook' } }],
      };
    },
  },
  {
    name: 'append_to_page',
    description: 'Append markdown content to an existing page (found by id or title).',
    parameters: {
      type: 'object',
      properties: { ref: { type: 'string' }, markdown: { type: 'string' } },
      required: ['ref', 'markdown'],
    },
    write: true,
    async run(args, ctx) {
      const page = await findPageByTitleOrId(ctx, args.ref);
      if (!page) return { ok: false, result: { error: 'Page not found' } };
      const next = (page.markdown ? page.markdown + '\n\n' : '') + args.markdown;
      await assertEdit(ctx.spaceId,ctx.userId,'pages',page.id);
      await q(`UPDATE pages SET markdown = $2, content = $3, updated_at = now() WHERE id = $1`, [page.id, next, JSON.stringify(mdToDoc(next))]);
      await syncLinks(page.id, ctx.spaceId, next);
      bus.publish({ spaceId: ctx.spaceId, type: 'page_updated', payload: { pageId: page.id } });
      return { ok: true, result: { pageId: page.id, title: page.title } };
    },
  },
  {
    name: 'search_knowledge',
    description: 'Semantic + keyword search over a research notebook\'s indexed sources. Returns grounded excerpts with citations.',
    parameters: {
      type: 'object',
      properties: { notebookId: { type: 'string' }, query: { type: 'string' } },
      required: ['query'],
    },
    write: false,
    async run(args, ctx) {
      let notebookId = args.notebookId;
      if (notebookId == null) {
        const nb = await one<any>(`SELECT id FROM notebooks WHERE space_id = $1 ORDER BY created_at LIMIT 1`, [ctx.spaceId]);
        notebookId = nb?.id;
      } else if (!(await notebookInSpace(ctx.spaceId, notebookId))) {
        return { ok: false, result: { error: 'Notebook not found' } };
      }
      if (!notebookId) return { ok: false, result: { error: 'No notebook available' } };
      const hits = await retrieve(notebookId, args.query, 6,ctx);
      return { ok: true, result: {
        spaceId: ctx.spaceId, notebookId,
        ...(hits[0]?.evidence ? { evidence: hits[0].evidence } : {}),
        hits: hits.map(h => ({
          sourceId: h.sourceId, source: h.sourceName, page: h.pageLabel, heading: h.heading,
          excerpt: h.content.slice(0, 600), score: Math.round(h.score * 1000) / 1000,
        })),
      } };
    },
  },
  {
    name: 'generate_study_material',
    description: 'Generate study material (flashcards, quiz, study guide or audio overview script) from a notebook — or from a specific page with pageRef. Page-scoped decks feed the mastery map.',
    parameters: {
      type: 'object',
      properties: {
        notebookId: { type: 'string' },
        pageRef: { type: 'string', description: 'Page id or title to generate from (page markdown is the grounding source)' },
        kind: { type: 'string', enum: ['flashcards', 'quiz', 'studyguide', 'audio'] },
        topic: { type: 'string' },
        count: { type: 'number' },
      },
      required: ['kind'],
    },
    write: true,
    async run(args, ctx) {
      let pageId: string | null = null;
      if (args.notebookId != null && !(await notebookInSpace(ctx.spaceId, args.notebookId))) {
        return { ok: false, result: { error: 'Notebook not found' } };
      }
      if (args.pageRef) {
        const page = await findPageByTitleOrId(ctx, args.pageRef);
        if (!page) return { ok: false, result: { error: `Page not found: ${args.pageRef}` } };
        pageId = page.id;
      }
      const source = pageId ? await studySource(ctx.spaceId, pageId) : undefined;
      const result = await generateDeck(ctx.spaceId, args.notebookId ?? null, args.kind, args.topic, args.count ?? 10, 0, source);
      const deck = await createDeckRecord(ctx.spaceId, args.notebookId ?? null, args.kind, `${args.kind}${args.topic ? ' — ' + args.topic : ''}`, result, source);
      let a2ui: A2UIComponent | undefined;
      if (args.kind === 'flashcards') a2ui = { type: 'flashcards', props: { deckId: deck.id, title: deck.title, cards: (result as any).cards } };
      if (args.kind === 'quiz') a2ui = { type: 'quiz', props: { deckId: deck.id, title: deck.title, items: (result as any).items } };
      if (args.kind === 'studyguide') a2ui = { type: 'card', props: { title: deck.title, icon: '', body: (result as any).markdown.slice(0, 900), kind: 'studyguide', deckId: deck.id } };
      if (args.kind === 'audio') a2ui = { type: 'card', props: { title: deck.title, icon: '', body: (result as any).segments.map((s: any) => `${s.speaker}: ${s.text}`).join('\n').slice(0, 900), kind: 'audio', deckId: deck.id } };
      bus.publish({ spaceId: ctx.spaceId, type: 'deck_created', payload: { deckId: deck.id } });
      return { ok: true, result: { deckId: deck.id, kind: args.kind }, a2ui: a2ui ? [a2ui] : undefined };
    },
  },
  {
    name: 'open_3d_model',
    description: 'Open an interactive 3D model in the workspace (3D viewer component). Optionally list models first.',
    parameters: { type: 'object', properties: { modelId: { type: 'string' } }, required: [] },
    write: false,
    async run(args, ctx) {
      const { getSurfaces } = await import('../surfaces.js');
      const surfaces = await getSurfaces(ctx.spaceId);
      if (!surfaces.threeD) {
        return { ok: false, result: { error: 'The 3D & CAD work surface is disabled for this space. The user can enable it in Settings  Work surfaces.' } };
      }
      const models = await q(`SELECT id, name, kind FROM models3d WHERE space_id = $1 ORDER BY created_at`, [ctx.spaceId]);
      if (args.modelId) {
        const model = models.find((m: any) => m.id === args.modelId);
        return model
          ? { ok: true, result: { model }, a2ui: [{ type: 'viewer3d', props: { modelId: model.id, name: model.name } }] }
          : { ok: false, result: { error: 'Model not found', models } };
      }
      return {
        ok: true,
        result: { models, note: 'Specify modelId to open one.' },
        a2ui: models.length ? [{ type: 'list', props: { title: '3D models', items: models.map((m: any) => ({ id: m.id, icon: '3D', title: m.name, kind: 'model' })) } }] : undefined,
      };
    },
  },
  {
    name: 'browse_library',
    description: 'Browse the open-dataset library: the curated catalog, or files inside a HuggingFace dataset (pass datasetId and optional path).',
    parameters: {
      type: 'object',
      properties: {
        datasetId: { type: 'string', description: 'e.g. markov-ai/cad-1000-hours — omit to get the catalog' },
        path: { type: 'string', description: 'Subfolder path inside the dataset' },
      },
      required: [],
    },
    write: false,
    async run(args, ctx) {
      const { getSurfaces } = await import('../surfaces.js');
      const surfaces = await getSurfaces(ctx.spaceId);
      if (!surfaces.library) {
        return { ok: false, result: { error: 'The Library work surface is disabled. The user can enable it in Settings  Work surfaces.' } };
      }
      const { CATALOG } = await import('../library/catalog.js');
      if (!args.datasetId) {
        return {
          ok: true,
          result: { catalog: CATALOG.map((c: any) => ({ id: c.id, name: c.name, category: c.category })) },
          a2ui: [{ type: 'list', props: { title: 'Open dataset library', items: CATALOG.map((c: any) => ({ id: c.id, icon: 'data', title: `${c.name} — ${c.category}`, kind: 'dataset' })) } }],
        };
      }
      const res = await fetch(
        `https://huggingface.co/api/datasets/${args.datasetId}/tree/main${args.path ? '/' + args.path : ''}?recursive=false`,
        { headers: { 'user-agent': 'SET/2.0' }, signal: AbortSignal.timeout(20000) }
      );
      if (!res.ok) return { ok: false, result: { error: `Hub returned ${res.status}` } };
      const entries: any[] = await res.json();
      return { ok: true, result: { entries: entries.slice(0, 80).map((e) => ({ type: e.type, path: e.path, size: e.size })) } };
    },
  },
  {
    name: 'import_from_dataset',
    description:
      'Import a file from a HuggingFace dataset into the workspace. 3D files (.glb/.stl/.obj/.urdf/.step) become models; documents (.md/.txt/.json/.pdf/.parquet) become notebook sources.',
    parameters: {
      type: 'object',
      properties: {
        datasetId: { type: 'string' },
        path: { type: 'string', description: 'File path inside the dataset' },
        notebookId: { type: 'string', description: 'Optional target notebook for documents' },
      },
      required: ['datasetId', 'path'],
    },
    write: true,
    async run(args, ctx) {
      const { getSurfaces } = await import('../surfaces.js');
      const surfaces = await getSurfaces(ctx.spaceId);
      if (!surfaces.library) {
        return { ok: false, result: { error: 'The Library work surface is disabled. The user can enable it in Settings  Work surfaces.' } };
      }
      const { importFromDataset } = await import('../library/import.js');
      return importFromDataset(ctx.spaceId, ctx.userId, args.datasetId, args.path, args.notebookId);
    },
  },
  {
    name: 'demo_on_screen',
    description:
      'Queue a live, on-screen demonstration for the user: their local teaching companion opens the page in their own browser and highlights the element while showing a caption. Use when the user asks to be SHOWN something ("show me how…", "where is…"). Only visible actions — never clicks or edits.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short demo title' },
        url: { type: 'string', description: 'SET path to open, e.g. "/app/space/<id>/graph" (omit for current page)' },
        selector: { type: 'string', description: 'Optional CSS selector or [data-tour=name] to highlight' },
        message: { type: 'string', description: 'One-sentence caption shown next to the highlight' },
      },
      required: ['title'],
    },
    write: true,
    async run(args, ctx) {
      const task = await one<any>(
        `INSERT INTO teach_tasks (space_id, user_id, title, url, selector, message) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, title`,
        [ctx.spaceId, ctx.userId, args.title, args.url ?? null, args.selector ?? null, args.message ?? null]
      );
      return {
        ok: true,
        result: { queued: true, taskId: task!.id, note: 'The demo will appear on the user\'s screen when their companion is connected.' },
      };
    },
  },
  {
    name: 'demo_native_app',
    description:
      'Queue a live, on-screen demonstration in a NATIVE desktop app on the user\'s machine: the teaching companion launches the app and points at an element with a visible animated cursor plus a caption. Use when the user asks to be shown a desktop application (calculator, editor, file manager…). Visible actions only — never clicks or edits.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short demo title' },
        app: { type: 'string', description: 'App to launch: name or command, e.g. "calculator", "xed", "nemo"' },
        element: { type: 'string', description: 'What to point at, e.g. "push button:7" or "text:Location" — role and/or visible name substring' },
        message: { type: 'string', description: 'One-sentence caption shown as a desktop notification' },
      },
      required: ['title', 'app', 'element'],
    },
    write: true,
    async run(args, ctx) {
      const task = await one<any>(
        `INSERT INTO teach_tasks (space_id, user_id, title, kind, app, element, message) VALUES ($1, $2, $3, 'native', $4, $5, $6) RETURNING id`,
        [ctx.spaceId, ctx.userId, args.title, args.app, args.element, args.message ?? null]
      );
      return {
        ok: true,
        result: { queued: true, taskId: task!.id, note: 'Requires the user\'s companion with cua-driver connected.' },
      };
    },
  },
  {
    name: 'screen_capture',
    description:
      'Capture only the window the user confirms and focuses locally. Specify a unique app or window_id. If the target is missing or ambiguous, ask the user to select a window. Never guess or retry a denied request. Returns a numbered element index and optional screenshot.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['capture', 'launch_app', 'list_windows', 'list_apps'], description: 'What to do; default capture' },
        detail: { type: 'boolean', description: 'capture: return the full element index instead of the first 120 addressable lines' },
        app: { type: 'string', description: 'capture: window title/app substring to target; launch_app: app name or command, e.g. "calculator"' },
        window_id: CUA_TARGET_PROPS.window_id,
        pid: CUA_TARGET_PROPS.pid,
      },
    },
    write: false,
    async run(args, ctx) {
      const action = args.action ?? 'capture';
      if (!['capture', 'list_windows', 'list_apps', 'launch_app'].includes(action))
        return { ok: false, result: { error: 'Unsupported observation.' } };
      return runCuaOp(ctx, { ...args, action });
    },
  },
  {
    name: 'screen_act',
    description:
      'Act on a native desktop app on the user\'s machine: click, type, press keys, or scroll. ALWAYS screen_capture first and address elements by element_index (or pixel x,y). Every action returns a fresh capture of the result. Requires the user\'s companion to run with SET_ALLOW_INPUT=1 and may ask the user for approval.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['click', 'type', 'key', 'scroll', 'set_value'] },
        element_index: { type: 'number', description: 'Element from the last capture (preferred)' },
        x: { type: 'number', description: 'Pixel x (alternative to element_index)' },
        y: { type: 'number', description: 'Pixel y' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'click only' },
        count: { type: 'number', description: 'click count (2 = double-click)' },
        text: { type: 'string', description: 'type: text to enter' },
        keys: { type: 'string', description: 'key: combo like "ctrl+s"' },
        direction: { type: 'string', enum: ['up', 'down'], description: 'scroll only' },
        amount: { type: 'number', description: 'scroll steps' },
        value: { type: 'string', description: 'set_value: new value for the element' },
        app: CUA_TARGET_PROPS.app,
        window_id: CUA_TARGET_PROPS.window_id,
      },
      required: ['action', 'window_id'],
    },
    write: true,
    async run(args, ctx) {
      if (!args.window_id || !['click', 'type', 'key', 'scroll', 'set_value'].includes(args.action))
        return { ok: false, result: { error: 'Choose the exact window_id from a confirmed capture first.' } };
      return runCuaOp(ctx, args);
    },
  },
  {
    name: 'render_ui',
    description: 'Render a rich UI component for the user: card, table or form. Use for structured answers instead of plain text.',
    parameters: {
      type: 'object',
      properties: {
        component: { type: 'string', enum: ['card', 'table', 'form'] },
        props: { type: 'object', description: 'card: {title,icon,body}; table: {title,columns,rows}; form: {title,fields:[{name,label,type}],submitLabel}' },
      },
      required: ['component', 'props'],
    },
    write: false,
    async run(args) {
      return { ok: true, result: { rendered: true }, a2ui: [{ type: args.component, props: args.props }] };
    },
  },
  {
    name: 'daily_brief',
    description: 'Get the workspace daily brief: SM-2 reviews due now, pages going amber on the mastery map, ranked next steps (due-soon path items, decaying pages, backlog projects near fresh work), recent WandGx builds, and stale pages linked from recent work.',
    parameters: { type: 'object', properties: {} },
    write: false,
    async run(_args, ctx) {
      const { computeBrief } = await import('../study/brief.js');
      const brief = await computeBrief(ctx.spaceId, ctx.userId);
      const summary = [
        brief.reviews.dueNow > 0 ? `${brief.reviews.dueNow} cards due${brief.reviews.decks[0] ? ` (worst: ${brief.reviews.decks[0].title})` : ''}` : 'no reviews due',
        brief.decaying.length ? `${brief.decaying.length} page(s) going amber` : null,
        brief.next.length ? `next: ${brief.next.slice(0, 3).map((n) => `${n.title} (${n.reason})`).join('; ')}` : null,
        brief.builds.length ? `${brief.builds.length} build(s) in the last 48h` : null,
      ].filter(Boolean).join(' · ');
      return {
        ok: true,
        result: { ...brief, summary },
        a2ui: [{ type: 'card', props: { title: 'Today’s brief', icon: '🌤', body: summary.slice(0, 900) } }],
      };
    },
  },
  {
    name: 'wandgx_build',
    description:
      'Start a WandGx app build from a prompt. WandGx generates a real app (GitHub repo, Docker setup, live URL); progress and result links are appended to the linked page\'s Build log. Great for project-based learning: generate a starter or a variant of the tutorial the user is working through.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'What to build — the richer the spec (stack, features, constraints), the better the result' },
        title: { type: 'string', description: 'Short build name (defaults to the first line of the prompt)' },
        pageRef: { type: 'string', description: 'Optional page id or title whose Build log should track this build' },
      },
      required: ['prompt'],
    },
    write: true,
    async run(args, ctx) {
      const { getSurfaces } = await import('../surfaces.js');
      if (!(await getSurfaces(ctx.spaceId)).wandgx) {
        return { ok: false, result: { error: 'The WandGx Builder surface is disabled for this space. Enable it in Settings → Work surfaces.' } };
      }
      let pageId: string | undefined;
      if (args.pageRef) {
        const page = await findPageByTitleOrId(ctx, args.pageRef);
        if (!page) return { ok: false, result: { error: `Page not found: ${args.pageRef}` } };
        pageId = page.id;
      }
      const { startWandgxBuild } = await import('../wandgx/client.js');
      try {
        const r = await startWandgxBuild({ spaceId: ctx.spaceId, userId: ctx.userId, prompt: args.prompt, title: args.title, pageId });
        if (r.error) return { ok: false, result: { error: r.error } };
        return {
          ok: true,
          result: { buildId: r.build.id, wandgxBuildId: r.remote?.buildId ?? null, status: r.build.status, title: r.build.title, note: 'Result links will appear in the page Build log when the build finishes' },
          a2ui: [{ type: 'card', props: { title: r.build.title, icon: '🚀', body: args.prompt.slice(0, 500), action: 'open_page', pageId: r.build.page_id } }],
        };
      } catch (err: any) {
        return { ok: false, result: { error: err?.message ?? 'WandGx build failed' } };
      }
    },
  },
];

export const TOOL_DEFS: ToolDef[] = TOOLS.map((t) => ({
  type: 'function' as const,
  function: { name: t.name, description: t.description, parameters: t.parameters },
}));

export function getTool(name: string): ToolDef2 | undefined {
  return TOOLS.find((t) => t.name === name);
}
