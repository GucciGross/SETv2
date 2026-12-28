import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { memoKind } from './memoActions.js';

// Describe the JSON sent to clients. In particular, timestamps have already
// been serialized and a setup preview contains no newly allocated IDs.
const id = z.string().uuid(), text = z.string(), flag = z.boolean(), count = z.number().int().nonnegative();
const nextOffset = count.nullable(), tags = z.array(text), kind = z.enum(['page', 'source']);
const resource = z.object({ id, url: text });
const setup = { requestId: id, spaceId: id };

export const knowledgeResults: Record<string, z.ZodTypeAny> = {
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
