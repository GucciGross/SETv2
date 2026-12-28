import { noteInput } from '../spaces/collections.js';
import { readGuidance } from '../intelligence/guidance.js';
import { z } from 'zod';
import type { Action } from './actions.js';

const config = z.record(z.unknown()).optional();
const column = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['text', 'number', 'select', 'multiSelect', 'date', 'checkbox', 'person', 'url']),
  config,
}).strict();
const subject = z.object({
  title: z.string().min(1).max(120),
  color: z.string().max(32).optional(),
}).strict();

// A source URL can include a signed query. Ingestion errors and metadata can
// also contain provider details. Return just the fields needed for reading.
function sourceSummary(s: Record<string, unknown>) {
  const memo = (s.meta as { memo?: { origin: string; pageId: string | null; taskCount: number } })?.memo;
  return {
    id: s.id, name: s.name, kind: s.kind, status: s.status, mime: s.mime,
    ...(Array.isArray(s.tags) && { tags: s.tags }),
    ...(memo && { memo: { origin: memo.origin, pageId: memo.pageId, taskCount: memo.taskCount } }),
    size_bytes: s.size_bytes, created_at: s.created_at, chunk_count: s.chunk_count,
    ...(typeof s.retryable === 'boolean' && { retryable: s.retryable }),
  };
}

export const knowledgeActions: Action[] = [
  {name:'review_knowledge',title:'Find duplicate pages, possible versions and stale or missing content',method:'GET',path:'/spaces/:spaceId/intelligence/maintenance',
   query:z.object({offset:z.number().int().min(0).optional()}).strict().optional()},
  {name:'search_indexed_files',title:'Search indexed files and timestamped transcripts',method:'GET',path:'/spaces/:spaceId/media',
   query:z.object({search:z.string().max(200),offset:z.number().int().min(0).optional()}).strict()},
  {name:'index_workspace_file',title:'Index a shared attachment locally',method:'POST',path:'/spaces/:spaceId/media/:id',write:true},
  {name:'list_collections',title:'List authorized collections',method:'GET',path:'/spaces/:spaceId/collections'},
  {name:'search_collection',title:'Find notes in a collection',method:'GET',path:'/spaces/:spaceId/collections/:id/notes',
   query:z.object({search:z.string().max(200).optional(),offset:z.number().int().min(0).optional()}).strict().optional()},
  {name:'read_collection_note',title:'Read a collection note',method:'GET',path:'/spaces/:spaceId/collections/:id/notes/:noteId',
   query:z.object({revision:z.number().int().positive().optional()}).strict().optional()},
  {name:'save_collection_note',title:'Save a collection note',method:'POST',path:'/spaces/:spaceId/collections/:id/notes',
   description:'Use a new note UUID and revision 0 to create, or the current revision to edit. Retry unchanged.',input:noteInput,write:true},
  {
    name: 'get_page_details', title: 'Read page content and revision', method: 'GET', path: '/pages/:id',
    description: 'Read live authoring content, revision and lesson positions by ID. For current guidance use read_page.',
    project: async ({ page }) => {
      const approved = await readGuidance(page.space_id, page.id);
      return {
        purpose: 'authoring',
        page: {
          ...(approved?.superseded && { superseded: true }),
          ...(!approved || approved.title !== page.title || approved.markdown !== page.markdown ? { workingCopy: true } : {}),
          ...page,
        },
      };
    },
  },
  {
    name: 'replace_page_markdown', title: 'Replace page Markdown', method: 'PATCH', path: '/pages/:id',
    write: true, destructive: true,
    description: 'Replace plain Markdown using revision and history_id as baseId from get_page_details. Use the same requestId UUID on retry. Review conflicts and rich content in SET.',
    input: z.object({ revision: z.string().regex(/^[0-9a-f]{32}$/), markdown: z.string(), baseId: z.string().uuid().optional(), requestId: z.string().uuid().optional() }).strict(),
  },
  {
    name: 'trash_page', title: 'Move a page to trash', method: 'DELETE', path: '/pages/:id',
    write: true, destructive: true,
  },
  { name: 'list_trashed_pages', title: 'List pages in trash', method: 'GET', path: '/spaces/:spaceId/trash' },
  {
    name: 'restore_trashed_page', title: 'Restore a page from trash', method: 'POST', path: '/pages/:id/restore',
    input: z.object({ keepParent: z.boolean().optional() }).strict().optional(),
    write: true, description: 'Use an ID from list_trashed_pages. Restores to the top level by default. Set body.keepParent to true to keep the original parent.',
  },
  {
    name: 'get_daily_note', title: 'Open or create the daily note', method: 'POST', path: '/spaces/:spaceId/daily',
    write: true, description: 'Open the note for today in UTC. Create it from the workspace daily template if absent.',
  },
  { name: 'get_page_graph', title: 'Read the workspace page graph', method: 'GET', path: '/spaces/:spaceId/graph' },
  { name: 'get_page_block', title: 'Read a referenced page block', method: 'GET', path: '/spaces/:spaceId/blocks/:blockId' },
  { name: 'list_page_mentions', title: 'Find unlinked mentions of a page', method: 'GET', path: '/pages/:id/mentions' },
  { name: 'list_link_suggestions', title: 'Find suggested page links', method: 'GET', path: '/spaces/:spaceId/link-suggestions' },
  { name: 'list_page_comments', title: 'Read comments on a page', method: 'GET', path: '/pages/:id/comments' },
  {
    name: 'delete_comment', title: 'Delete your own comment', method: 'DELETE', path: '/comments/:id',
    write: true, destructive: true,
  },
  { name: 'list_page_templates', title: 'List page templates with Markdown', method: 'GET', path: '/spaces/:spaceId/templates' },

  {
    name: 'create_database', title: 'Create a database', method: 'POST', path: '/databases',
    write: true, spaceInBody: true,
    input: z.object({ name: z.string().min(1), icon: z.string().optional(), columns: z.array(column).optional() }).strict(),
  },
  {
    name: 'get_database_details', title: 'Read database views, columns and rows', method: 'GET', path: '/databases/:id',
    description: 'Get the database schema, view IDs and configurations, and all rows with linked page IDs.',
  },
  {
    name: 'update_database', title: 'Update a database', method: 'PATCH', path: '/databases/:id',
    write: true, destructive: true,
    description: 'Rename a database, change its icon or replace its entire column schema. Preserve column IDs to keep existing cells visible.',
    input: z.object({ name: z.string().optional(), icon: z.string().optional(), schema: z.array(column).optional() }).strict(),
  },
  {
    name: 'delete_database', title: 'Delete a database, its views and rows', method: 'DELETE', path: '/databases/:id',
    write: true, destructive: true,
  },
  {
    name: 'create_database_view', title: 'Create a database view', method: 'POST', path: '/databases/:id/views',
    write: true,
    input: z.object({ name: z.string(), type: z.enum(['table', 'kanban', 'calendar', 'gallery']), config }).strict(),
  },
  {
    name: 'update_database_view', title: 'Rename a view or replace its configuration', method: 'PATCH', path: '/views/:viewId',
    write: true, input: z.object({ name: z.string().optional(), config }).strict(),
  },
  {
    name: 'delete_database_view', title: 'Delete a database view', method: 'DELETE', path: '/views/:viewId',
    write: true, destructive: true,
  },
  {
    name: 'create_unlinked_database_row', title: 'Add a row without a linked page', method: 'POST', path: '/databases/:id/rows',
    write: true, description: 'Add a row without creating a page. Supply cells keyed by column ID from get_database_details.',
    input: z.object({ createPage: z.literal(false), cells: z.record(z.unknown()) }).strict(),
  },
  {
    name: 'organize_database_row', title: 'Reorder a row or rename its linked page', method: 'PATCH', path: '/rows/:rowId',
    write: true, input: z.object({ sortOrder: z.number().optional(), title: z.string().optional() }).strict(),
  },
  {
    name: 'delete_database_row', title: 'Delete a row and trash its linked page', method: 'DELETE', path: '/rows/:rowId',
    write: true, destructive: true,
  },
  {
    name: 'autofill_database', title: 'Generate and insert database rows with AI', method: 'POST', path: '/databases/:id/autofill',
    write: true, external: true,
    description: 'Send the database name, columns, samples from up to six recent rows and the hint to the workspace AI provider. Inserts generated rows and linked pages immediately.',
    input: z.object({ count: z.number().int().min(1).max(25).optional(), hint: z.string().max(500).optional() }).strict(),
  },

  {
    name: 'get_notebook_details', title: 'Read notebook details and source metadata', method: 'GET', path: '/notebooks/:id',
    project: ({ notebook, sources }) => ({ notebook, sources: sources.map(sourceSummary) }),
  },
  {
    name: 'get_notebook_views', title: 'Read the notebook outline, timeline and index', method: 'GET', path: '/notebooks/:id/views',
  },
  {
    name: 'update_notebook', title: 'Edit a notebook or change its subject', method: 'PATCH', path: '/notebooks/:id',
    write: true, description: 'Update title, description or subject. Set subjectId to null to remove the notebook from its subject.',
    input: z.object({
      title: z.string().min(1).optional(), description: z.string().optional(), subjectId: z.string().uuid().nullable().optional(),
    }).strict(),
  },
  {
    name: 'delete_notebook', title: 'Delete a notebook and all its sources', method: 'DELETE', path: '/notebooks/:id',
    write: true, destructive: true,
  },
  {
    name: 'get_source', title: 'Read notebook source text and metadata', method: 'GET', path: '/sources/:id',
    project: ({ source }) => ({ source: { ...sourceSummary(source), notebook_id: source.notebook_id, text_content: source.text_content } }),
  },
  {
    name: 'delete_source', title: 'Delete a notebook source and its chunks', method: 'DELETE', path: '/sources/:id',
    write: true, destructive: true,
  },
  {
    name: 'retry_source_index', title: 'Retry indexing a failed notebook source', method: 'POST', path: '/sources/:id/retry',
    write: true, external: true,
    description: 'Use only for a failed source marked retryable in get_notebook_details. Sends saved text to the configured embedding provider if present. Check the source status before reporting success or retrying.',
  },
  { name: 'list_source_chunks', title: 'Read indexed chunks of a source', method: 'GET', path: '/sources/:id/chunks' },
  {
    name: 'update_source_chunk', title: 'Correct an indexed chunk', method: 'PATCH', path: '/chunks/:chunkId',
    write: true, destructive: true,
    description: 'Replace a chunk heading or text in the search index. Editing text clears its embedding. Original source text is unchanged.',
    input: z.object({ content: z.string().optional(), heading: z.string().optional() }).strict(),
  },
  {
    name: 'reembed_source_chunk', title: 'Rebuild the search embedding for a chunk', method: 'POST', path: '/chunks/:chunkId/reembed',
    write: true, external: true, description: 'Uses the workspace embedding provider when configured, sending it the heading and chunk text.',
  },
  { name: 'list_subjects', title: 'List notebook subjects', method: 'GET', path: '/spaces/:spaceId/subjects' },
  {
    name: 'create_subject', title: 'Create a notebook subject', method: 'POST', path: '/spaces/:spaceId/subjects',
    write: true, input: subject,
  },
  {
    name: 'update_subject', title: 'Rename or recolor a notebook subject', method: 'PATCH', path: '/subjects/:id',
    write: true, input: subject.partial(),
  },
  {
    name: 'delete_subject', title: 'Delete a subject and keep its notebooks', method: 'DELETE', path: '/subjects/:id',
    write: true, destructive: true,
  },
];
