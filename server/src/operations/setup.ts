import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { savePrivateDraft, saveSchema } from '../learning/drafts.js';
import { prepare, trainingSchema } from '../learning/import.js';
import { bus } from '../lib/events.js';
import { mdToDoc } from '../lib/markdown.js';
import { linkNewPages } from '../pages/routes.js';
import { tagList } from '../spaces/tags.js';
import { getSurfaces } from '../surfaces.js';
import { recordActivity } from '../team/activity.js';
import { actor, fail, hash, id, operation, tx } from './core.js';

const title = z.string().trim().min(1).max(160).regex(/^[^\u0000-\u001f\u007f\uD800-\uDFFF]+$/u);
const text = (limit: number) => z.string().max(limit).regex(/^[^\u0000\uD800-\uDFFF]*$/u);
const input = {
  requestId: id.describe('Use the same UUID for preview, creation and all retries.'),
  pages: z.array(z.object({ title, markdown: text(200_000), tags: tagList.default([]) }).strict()).max(20).default([]),
  notebooks: z.array(z.object({ title, description: text(2000).default('') }).strict()).max(10).default([]),
  course: trainingSchema.omit({ requestId: true, draftVersion: true }).optional(),
  apply: z.boolean().default(false).describe('Omit for a preview. Set true only for the requested setup.'),
};

export function setupWrites(args: unknown) {
  const { pages, notebooks, course } = (args ?? {}) as Record<string, unknown>;
  const grants: string[] = [];
  if (Array.isArray(pages) && pages.length) {
    grants.push('create_page');
    if (pages.some(page => page?.tags?.length)) grants.push('set_knowledge_tags');
  }
  if (Array.isArray(notebooks) && notebooks.length) grants.push('create_notebook');
  if (course) grants.push('prepare_course_draft');
  return grants;
}

type Receipt = { pages: string[]; notebooks: string[]; draft_id: string | null };

export const setupWorkspace = operation('setup_workspace', 'Set up pages, notebooks and a course draft', 'write', input,
  async ({ requestId, pages, notebooks, course, apply }, c) => {
    if (!pages.length && !notebooks.length && !course) fail('Include pages, notebooks or a course.', 400);
    const total = pages.reduce((sum, page) => sum + page.markdown.length, 0);
    if (total > 200_000) fail('Shorten the combined page text to 200,000 characters.', 400);
    const draft = course && saveSchema.safeParse({ ...course, warnings: [], revision: false });
    if (course) {
      if (!draft?.success) fail('Check the lesson text and keep it under 200,000 characters in total.', 400);
      try { prepare(course.lessons); } catch { fail('Check the Markdown in the lessons.', 400); }
    }
    const base = '/app/space/' + c.spaceId;
    if (!apply) {
      const ready = !course || (await getSurfaces(c.spaceId)).paths;
      return { requestId, applied: false, ready, spaceId: c.spaceId,
        pages: pages.map(({ title, tags }) => ({ title, tags })), notebooks: notebooks.map(n => n.title),
        course: course ? { title: course.title, lessons: course.lessons.length, visibility: 'private' } : null,
        ...(!ready && { next: 'Enable Learning Paths in workspace settings or omit the course.' }) };
    }

    const agent = actor(c)?.id ?? null;
    const fingerprint = hash([agent, pages, notebooks, course]);
    const saved = await tx(async db => {
      const key = [c.spaceId, c.userId, requestId];
      const { rows: [receipt] } = await db.query<Receipt>(
        `INSERT INTO workspace_setups(space_id,author,request_id,agent_id,fingerprint,pages,notebooks,draft_id)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING pages,notebooks,draft_id`,
        [...key, agent, fingerprint, pages.map(() => randomUUID()), notebooks.map(() => randomUUID()), course ? randomUUID() : null]);
      if (!receipt) {
        const { rows: [prior] } = await db.query<Receipt>(
          `SELECT pages,notebooks,draft_id FROM workspace_setups
           WHERE space_id=$1 AND author=$2 AND request_id=$3 AND fingerprint=$4`, [...key, fingerprint]);
        if (!prior) fail('This setup request ID is already in use. Check the original request.');
        return { ...prior, repeated: true };
      }
      if (receipt.draft_id && draft?.success) {
        if (!(await db.query(
          `SELECT 1 FROM settings WHERE space_id=$1 AND data @> '{"surfaces":{"paths":true}}' FOR SHARE`,
          [c.spaceId])).rowCount) fail('Enable Learning Paths in workspace settings or omit the course.', 403);
        if (!await savePrivateDraft(c.spaceId, c.userId, receipt.draft_id, draft.data, db))
          fail('Could not create the private draft. Try again.');
      }
      for (const [i, page] of pages.entries()) {
        await db.query(`INSERT INTO pages(id,space_id,created_by,title,markdown,content,tags) VALUES($1,$2,$3,$4,$5,$6,$7)`,
          [receipt.pages[i], c.spaceId, c.userId, page.title, page.markdown, JSON.stringify(mdToDoc(page.markdown)), page.tags]);
      }
      await linkNewPages(db, c.spaceId, receipt.pages);
      for (const [i, notebook] of notebooks.entries())
        await db.query('INSERT INTO notebooks(id,space_id,title,description) VALUES($1,$2,$3,$4)',
          [receipt.notebooks[i], c.spaceId, notebook.title, notebook.description]);
      return { ...receipt, repeated: false };
    });
    if (!saved.repeated) {
      for (const [i, pageId] of saved.pages.entries()) {
        void recordActivity(c.spaceId, c.userId, 'page_created', { pageId, title: pages[i].title });
        bus.publish({ spaceId: c.spaceId, type: 'page_created', payload: { pageId } });
      }
      for (const notebookId of saved.notebooks)
        bus.publish({ spaceId: c.spaceId, type: 'notebook_created', payload: { notebookId } });
    }
    return { requestId, applied: true, repeated: saved.repeated, spaceId: c.spaceId,
      pages: saved.pages.map(id => ({ id, url: base + '/page/' + id })),
      notebooks: saved.notebooks.map(id => ({ id, url: base + '/notebook/' + id })),
      course: saved.draft_id ? { requestId: saved.draft_id, reviewUrl: base + '/paths?draft=' + saved.draft_id } : null };
  }, 'Preview by default. Set apply=true to add shared pages and notebooks plus an optional private course draft to this workspace. Requires corresponding create_page, set_knowledge_tags, create_notebook and prepare_course_draft grants. Reuse requestId for the same input. No changes to existing items, access, settings, publication or assignments.');
