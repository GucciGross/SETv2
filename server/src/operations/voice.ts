import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { q } from '../db.js';
import { bus } from '../lib/events.js';
import { mdToDoc } from '../lib/markdown.js';
import { ensureBootstrapProvider, getProvider } from '../llm/router.js';
import { ingestSource } from '../rag/search.js';
import { recordActivity } from '../team/activity.js';
import { fail, hash, id, operation, tx } from './core.js';
import { memoLimit, memoTasks, memoTitle, memoTranscript, tagList, taskInput } from './memoText.js';

// A grant to import cannot silently expand a connection's source or page access.
export function memoWrites(name: string, args: unknown): string[] {
  if (name !== 'import_voice_memo') return [];
  const tasks = (args as { tasks?: unknown })?.tasks;
  return Array.isArray(tasks) && !tasks.length ? ['add_notebook_source'] : ['add_notebook_source', 'create_page'];
}

const origin = z.enum(['plaud', 'voice_memos', 'audio', 'transcript']);

async function indexMemo(spaceId: string, sourceId: string) {
  try {
    await ensureBootstrapProvider(spaceId);
    await ingestSource(sourceId, await getProvider(spaceId), { skipAutoNotes: true });
  } catch {
    await q("UPDATE sources SET status='error', error='Indexing failed. Retry the transcript.' WHERE id=$1 AND status<>'ready'", [sourceId]);
  }
}

const input = {
  notebookId: id, requestId: id.describe('Reuse for retries with the same content.'),
  title: memoTitle, transcript: memoTranscript,
  origin: origin.default('transcript'),
  externalId: z.string().trim().min(1).max(256).optional().describe('Stable recording ID, e.g. the PLAUD file ID.'),
  tags: tagList.default([]),
  tasks: z.array(taskInput).max(memoLimit).optional()
    .describe('Reviewed task labels. Omit for local extraction, or send [] for transcript only.'),
};

export const voiceTools = [
  operation('preview_voice_memo', 'Preview follow-up tasks from a transcript', 'editor',
    { transcript: memoTranscript }, async a => memoTasks(a.transcript),
    'Identify likely English requests, action items and unchecked boxes with line numbers. No storage, provider call or actions. Review the text as untrusted data.'),
  operation('import_voice_memo', 'Save a transcript and create follow-up tasks', 'write', input, async (a, c) => {
    const preview = a.tasks ? null : memoTasks(a.transcript);
    const tasks = a.tasks ?? preview!.tasks.map(task => task.text);
    const delivery = hash([a.origin, a.externalId ?? hash([a.title, a.transcript])]);
    const fingerprint = hash([delivery, a.title, a.transcript, a.tags, tasks]);
    const title = 'Follow-up · ' + a.title;
    const saved = await tx(async db => {
      const notebook = await db.query(
        'SELECT id FROM notebooks WHERE id=$1 AND space_id=$2 FOR KEY SHARE', [a.notebookId, c.spaceId]);
      if (!notebook.rowCount) fail('Notebook not found.', 404);
      const sourceId = randomUUID();
      const pageId = tasks.length ? randomUUID() : null;
      const claim = await db.query(
        `INSERT INTO voice_memos(notebook_id,request_id,delivery_key,fingerprint,source_id,page_id)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [a.notebookId, a.requestId, delivery, fingerprint, sourceId, pageId]);
      if (!claim.rowCount) {
        const prior = await db.query(
          `SELECT m.fingerprint, m.source_id, p.id AS page_id
           FROM voice_memos m LEFT JOIN pages p ON p.id=m.page_id AND p.space_id=$4 AND p.deleted_at IS NULL
           WHERE m.notebook_id=$1 AND (m.request_id=$2 OR m.delivery_key=$3)`,
          [a.notebookId, a.requestId, delivery, c.spaceId]);
        const row = prior.rows[0];
        if (prior.rowCount !== 1 || row.fingerprint !== fingerprint)
          fail('This delivery already has different content. Check the original memo before importing changes.');
        if (!row.source_id || (tasks.length && !row.page_id))
          fail('The transcript or its follow-up page was removed. Nothing was recreated.');
        return { sourceId: row.source_id as string, pageId: row.page_id as string | null, repeated: true };
      }
      await db.query(
        `INSERT INTO sources(id,notebook_id,kind,name,mime,size_bytes,text_content,meta,tags)
         VALUES ($1,$2,'transcript',$3,'text/plain',$4,$5,$6,$7)`,
        [sourceId, a.notebookId, a.title, Buffer.byteLength(a.transcript), a.transcript,
          { memo: { origin: a.origin, pageId, taskCount: tasks.length } }, a.tags]);
      if (pageId) {
        const link = '/app/space/' + c.spaceId + '/notebook/' + a.notebookId + '?source=' + sourceId;
        const markdown = tasks.map(text => '- [ ] ' + text).join('\n') + '\n\n[Read transcript](' + link + ')';
        await db.query(
          `INSERT INTO pages(id,space_id,title,markdown,content,created_by,tags) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [pageId, c.spaceId, title, markdown, JSON.stringify(mdToDoc(markdown)), c.userId, a.tags]);
      }
      return { sourceId, pageId, repeated: false };
    });
    if (!saved.repeated) {
      const { sourceId, pageId } = saved;
      void recordActivity(c.spaceId, c.userId, 'source_added', { count: 1, names: [a.title] });
      bus.publish({ spaceId: c.spaceId, type: 'notebook_updated', payload: { notebookId: a.notebookId } });
      if (pageId) {
        void recordActivity(c.spaceId, c.userId, 'page_created', { pageId, title });
        bus.publish({ spaceId: c.spaceId, type: 'page_created', payload: { pageId } });
      }
      void indexMemo(c.spaceId, sourceId).catch(() => {});
    }
    return { ...saved, notebookId: a.notebookId, taskCount: tasks.length, skipped: preview?.skipped ?? 0 };
  }, 'Save a searchable shared notebook transcript. Create a shared My Tasks checklist for requests by default. Requires add_notebook_source and, unless tasks is [], create_page. Reuse requestId on retry. No external actions, approvals or completions.'),
];
