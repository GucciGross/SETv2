import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { ToolCtx } from '../mcp/tools.js';
import { getSurfaces } from '../surfaces.js';
import { savePrivateDraft } from './drafts.js';
import { prepare, trainingSchema } from './import.js';
import { reviewCourse } from './editions.js';
import { sourceImpact } from './impact.js';

const input = trainingSchema.omit({ draftVersion: true });
const path = z.object({ pathId: z.string().uuid() }).strict();
const page = z.object({ pageId: z.string().uuid() }).strict();

async function requireAuthor(ctx: ToolCtx) {
  if (ctx.role !== 'owner' && ctx.role !== 'editor') throw new Error('Requires editor access.');
  if (!(await getSurfaces(ctx.spaceId)).paths) throw new Error('Learning Paths is disabled in this workspace.');
}

export const LEARNING_TOOLS = [
  {
    name: 'inspect_training_impact', title: 'Inspect training dependencies', scope: 'mcp:read' as const,
    description: 'For editors, compare live page text to the latest edition on directly linked courses. Returns up to 100 courses and 100 H5P activities. Check truncated. For procedure dependencies and conflicts, use review_workspace_action with procedure_update.',
    inputSchema: zodToJsonSchema(page),
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(args: unknown, ctx: ToolCtx) {
      await requireAuthor(ctx);
      const parsed = page.safeParse(args);
      if (!parsed.success) throw new Error('Supply one page UUID.');
      return sourceImpact(ctx, parsed.data.pageId);
    },
  },
  {
    name: 'prepare_course_draft', title: 'Prepare a private course draft', scope: 'mcp:write' as const,
    description: 'Create a private text draft for the connected editor to review. Reuse the UUID on retry. Never publishes, assigns or changes an existing draft.',
    inputSchema: zodToJsonSchema(input, { $refStrategy: 'none' }),
    annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false, openWorldHint: false },
    async run(args: unknown, ctx: ToolCtx) {
      await requireAuthor(ctx);
      const parsed = input.safeParse(args);
      if (!parsed.success || /\\u(?:0000|[dD][89a-fA-F][0-9a-fA-F]{2})/.test(JSON.stringify(args))) {
        throw new Error('Supply a request UUID, title and 1–40 text lessons. Review and publish separately.');
      }
      const { requestId, ...course } = parsed.data;
      prepare(course.lessons);
      const draft = await savePrivateDraft(ctx.spaceId, ctx.userId, requestId, { ...course, warnings: [], revision: false });
      if (!draft) throw new Error('Draft ID already used. Review your saved drafts.');
      return { requestId, version: draft.version, status: 'needs_review',
        reviewUrl: `/app/space/${ctx.spaceId}/paths?draft=${requestId}` };
    },
  },
  {
    name: 'review_course_changes', title: 'Review changes since publication', scope: 'mcp:read' as const,
    description: 'For editors, inspect the live draft, changed zero-based positions since the latest text edition and attached H5P activities. Use read_page to verify approved instructions. This preview does not publish or approve.',
    inputSchema: zodToJsonSchema(path),
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(args: unknown, ctx: ToolCtx) {
      await requireAuthor(ctx);
      const parsed = path.safeParse(args);
      if (!parsed.success) throw new Error('Supply one learning path UUID.');
      return reviewCourse(ctx, parsed.data.pathId);
    },
  },
];
