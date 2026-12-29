import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { memoKind } from './memoActions.js';
import { canvasWrite, revision } from '../canvas/model.js';
import { activityList } from '../h5p/domain.js';

// Describe the JSON sent to clients. In particular, timestamps have already
// been serialized and a setup preview contains no newly allocated IDs.
const id = z.string().uuid(), text = z.string(), flag = z.boolean(), count = z.number().int().nonnegative();
const nextOffset = count.nullable(), tags = z.array(text), kind = z.enum(['page', 'source']);
const resource = z.object({ id, url: text });
const setup = { requestId: id, spaceId: id };

// Browser sessions, scoped keys and MCP connections report different grants.
// MCP can also offer task shortcuts specific to the current installation.
const installation = { id, policy: text, allowed_tools: z.array(text).nullable(), review_tools: z.array(text) };
const lookup = z.object({ tool: z.literal('get_agent_inbox'), arguments: z.object({
  view: text, installationId: id.optional(), includeHistory: flag.optional(),
}) });
const permissions = z.union([
  z.object({ role: text, transport: z.literal('rest'), personal: flag }),
  z.object({ ...installation, workspaceId: id, scopes: z.array(text), tools: z.array(text).nullable() }),
  z.object({ ...installation, scope: text, workspaceId: id, canReceiveHandoffs: flag, canEditPages: flag,
    pickupMode: text.nullable(), pickupEnabled: flag, nextAssignment: lookup.optional(),
    assignmentUrl: text.optional(), pickupSetupUrl: text.optional(), autoPickup: lookup.optional(),
    tasks: z.array(z.object({ name: text, tool: text, title: text })),
    runInSet: z.object({ requiresMemberAction: flag, watchUpdates: lookup, watchHistory: lookup,
      tasks: z.array(z.object({ id: text, title: text, watchable: flag }).passthrough()) }).optional(),
  }),
]);

const timestamp = text.datetime({ offset: true });
const receipt = z.object({ id, version: z.number().int().positive(), state: text });
const work = receipt.extend({
  kind: z.enum(['handoff', 'approval']), summary: text, due_at: timestamp.nullable(), updated_at: timestamp,
  sponsor: id, recipient: id, creator: id.nullable(), agent: id.nullable(),
});
const documents = z.array(z.object({ documentId: id, revision: text }));
const connection = { workspaceId: id, installationId: id };
const changes = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('lesson'), step: z.enum(['next', 'details', 'none']) }),
  z.object({ kind: z.literal('passages'), added: count, updated: count, gone: count }),
  z.object({ kind: z.literal('sources'), changed: count }),
  z.object({ kind: z.literal('priorities'), changed: count, references: count, fewer: count }),
]);
const watch = z.object({
  tool: text, checkedAt: timestamp.nullable(), deliveredAt: timestamp, latestReplyUrl: text.optional(),
  changes: changes.optional(), history: z.object({
    updates: z.array(z.object({ deliveredAt: timestamp, changes })), more: flag,
  }).optional(),
});

// The inbox also serves direct assignments, listener polls and watch updates.
// Keep empty replies distinct from the ordinary {items: []} response.
const inbox = z.union([
  z.object({ items: z.array(work.extend({ overdue: flag.nullable() })) }).strict(),
  z.object({ ...connection, items: z.array(receipt.extend({
    summary: text, due_at: timestamp.nullable(), overdue: flag.nullable(),
  })), next: z.object({ tool: z.literal('get_handoff_history'), arguments: z.object({ id }) }).nullable() }).strict(),
  z.object({ ...connection, enabled: flag, resultLinks: flag.optional(),
    items: z.array(receipt.pick({ id: true, version: true })) }).strict(),
  z.object({ ...connection, enabled: flag, items: z.array(watch), manageWatchesUrl: text.optional() }).strict(),
]);

export const knowledgeResults: Record<string, z.ZodTypeAny> = {
  h5p_list_activities: activityList,
  read_canvas: canvasWrite,
  save_canvas: z.object({version:revision}),
  get_agent_permissions: permissions,
  read_page: z.object({ id, title: text, markdown: text, tags, superseded: z.literal(true).optional(),
    releaseId: id.optional(), url: text.nullable().optional() }),
  create_page: z.object({ pageId: id, title: text }),
  create_notebook: z.object({ notebookId: id, title: text }),
  add_notebook_source: z.object({ sourceId: id, status: z.literal('indexing') }),
  prepare_course_draft: z.object({ requestId: id, version: z.number().int().positive(),
    status: z.literal('needs_review'), reviewUrl: text }),
  setup_workspace: z.discriminatedUnion('applied', [
    z.object({ ...setup, applied: z.literal(false), ready: flag, next: text.optional(),
      pages: z.array(z.object({ title: text, tags })), notebooks: z.array(text),
      course: z.object({ title: text, lessons: count, visibility: z.literal('private') }).nullable() }),
    z.object({ ...setup, applied: z.literal(true), repeated: flag, pages: z.array(resource), notebooks: z.array(resource),
      course: z.object({ requestId: id, reviewUrl: text }).nullable() }),
  ]),
  list_workspace_agents: z.object({ agents: z.array(z.object({
    id, name: text, sponsor: id, current: flag, policy: z.literal('granted'), channels: z.array(z.enum(['api', 'mcp'])),
  })) }),
  create_handoff: receipt.extend({ due_at: timestamp.nullable() }),
  accept_handoff: receipt, update_handoff: receipt, complete_handoff: receipt,
  decline_handoff: receipt, cancel_handoff: receipt,
  get_agent_inbox: inbox,
  get_handoff_history: z.object({
    work: work.extend({ created_at: timestamp, pickedAt: timestamp.nullable(), sourcesCurrent: flag.optional(),
      detail: z.object({ instructions: text.optional(), sources: documents.optional(),
          issue: z.object({ id, version: z.number().int().positive() }).optional(),
        deliverables: documents.optional() }).passthrough() }),
    events: z.array(z.object({ id: text, user_id: id, agent: id.nullable(), action: text,
      note: text.nullable(), created_at: timestamp })),
  }),
  find_tagged_knowledge: z.union([
    z.object({ tags: z.array(z.object({ tag: text, count })), nextOffset }),
    z.object({ tag: text, nextOffset, items: z.array(z.object({
      kind, id, title: text, tags, excerpt: text, updatedAt: text.datetime(),
      status: z.enum(['page', 'verified', 'approved', 'reference']), url: text.nullable(),
      pathId: id.nullable(), editionId: id.nullable(), releaseId: id.nullable(), workingCopy: flag,
      notebookId: id.nullable(), notebookTitle: text.nullable(),
    })) }),
  ]),
  set_knowledge_tags: z.object({ id, kind, tags, changed: flag }),
  list_sops: z.object({ nextOffset, lessons: z.array(z.object({
    pageId: id, releaseId: id, pathId: id, title: text, url: text, workingCopy: flag, approvedAt: text.datetime(), tags,
  })) }),
  prepare_sop_update: z.object({ suggestionId: id, pathId: id, pageId: id,
    status: z.literal('needs_review'), repeated: flag, reviewUrl: text }),
  preview_voice_memo: z.object({
    skipped: count, correctionLine: z.number().int().positive().optional().describe('Stop for review before importing.'),
    tasks: z.array(z.object({ text, line: z.number().int().positive(),
      action: z.object({ kind: memoKind, title: text, wording: text.optional(), available: flag,
        reviewOnly: z.literal(true).optional().describe('Requires a human choice.') }).optional() })),
  }),
  import_voice_memo: z.object({ sourceId: id, notebookId: id, pageId: id.nullable(), repeated: flag,
    taskCount: count, skipped: count, receipts: z.array(resource.extend({
      kind: memoKind, taskIndex: count, status: z.enum(['created', 'needs_review']),
    })) }),
};

// MCP requires an object at the root, including when the result has two shapes.
export const outputSchemas = new Map(Object.entries(knowledgeResults).map(([name, schema]) => [
  name, { ...zodToJsonSchema(schema, { $refStrategy: 'none' }), type: 'object' },
]));
