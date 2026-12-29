import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { asInstallation, authorize } from './access.js';
import { taskBriefReads } from '../operations/priorities.js';
import { sourceCardReads } from '../h5p/sourceCards.js';
import { StudioError } from '../h5p/domain.js';
import { ContentError } from '../learning/editions.js';
import { DraftAIError } from '../drafts/ai.js';
import { DraftError } from '../drafts/content.js';
import { isDraftTool } from '../drafts/tools.js';
import { TOOLS, toolList, relatedTools } from '../mcp/tools.js';

const request = z.object({ arguments: z.record(z.unknown()) }).strict();
const params = z.object({ spaceId: z.string().uuid(), toolName: z.string().regex(/^[a-z0-9_]{1,64}$/) });
type Actor = Awaited<ReturnType<typeof authorize>>;

export function validateToolGrant(actor: Actor, names?: string[]) {
  for (const name of names ?? []) {
    const tool = TOOLS.find(t => t.name === name);
    if (!tool || (actor.role === 'viewer' && (tool.scope === 'mcp:write' || isDraftTool(name)))) {
      throw new ContentError(403, 'Cannot grant this workspace action.');
    }
  }
}

// The REST catalog always follows the MCP registry. A short-lived grant
// names exact operations. New tools never expand an existing grant.
export function workspaceToolRoutes(app: FastifyInstance, paths: Record<string, Record<string, unknown>>) {
  const tools = toolList();
  const response = (result: object = {}) => ({ '200': { description: 'Tool result', content: { 'application/json': {
    schema: { type: 'object', required: ['result'], properties: { result } },
  } } }, default: { description: 'Invalid, unavailable or unauthorized action' } });
  // Like /openapi.json, public discovery sits outside authenticated operations.
  app.get('/tools', async () => ({ tools }));
  for (const tool of tools) {
    paths['/spaces/{spaceId}/tools/' + tool.name] = { post: {
      operationId: 'tool_' + tool.name, summary: tool.title, description: tool.description,
      'x-set-scope': 'tools:call', 'x-set-tool': tool.name, security: [{ bearer: [] }],
      parameters: [{ in: 'path', name: 'spaceId', required: true, schema: { type: 'string', format: 'uuid' } }],
      requestBody: { required: true, content: { 'application/json': { schema: {
        type: 'object', additionalProperties: false, required: ['arguments'], properties: { arguments: tool.inputSchema },
      } } } }, responses: response(tool.outputSchema),
    } };
  }
  app.post('/spaces/:spaceId/tools/:toolName', { bodyLimit: 15 * 1024 * 1024 }, async req => {
    const parsed = params.safeParse(req.params);
    if (!parsed.success) throw new ContentError(400, 'Invalid workspace or tool name.');
    const { spaceId, toolName } = parsed.data;
    const tool = TOOLS.find(t => t.name === toolName);
    const actor = await authorize(req, spaceId, 'tools:call', toolName,
      {name:toolName, read:tool?.scope==='mcp:read' && tool.annotations?.readOnlyHint!==false});
    if (!tool) throw new ContentError(404, 'Tool unavailable.');
    validateToolGrant(actor, [toolName]);
    const input = request.safeParse(req.body);
    if (!input.success) throw new ContentError(400, 'Supply the tool arguments object.');
    const sourceReads = sourceCardReads(toolName, input.data.arguments);
    if (!actor.session) {
      const { writes, reads } = relatedTools(toolName, input.data.arguments);
      for (const name of writes)
        await authorize(req, spaceId, 'tools:call', name, { name, read: false });
      for (const name of reads)
        await authorize(req, spaceId, 'tools:call', name, { name, read: true });
      for (const name of toolName === 'prepare_my_tasks' ? taskBriefReads : sourceReads)
        await authorize(req, spaceId, 'tools:call', name, { name, read: true });
    }
    if(toolName==='request_approval'&&!actor.session){
      const target=(input.data.arguments.action as {tool?:string})?.tool;
      if(!target)throw new ContentError(400,'Specify the action.');
      await authorize(req,spaceId,'tools:call',target,{name:target,read:false,requestApproval:true});
    }
    try {
      const result = await asInstallation(actor, () => tool.run(input.data.arguments, {
        spaceId, userId: actor.userId, role: actor.role, server: req.server, personal: !!actor.session,
        ...((toolName === 'review_workspace_action' || toolName === 'review_issue') && { request: req }),
      }));
      return { result };
    } catch (error) {
      if (error instanceof DraftError || error instanceof DraftAIError) throw new ContentError(error.statusCode, error.message);
      if (error instanceof ContentError) throw error;
      if (sourceReads.length && error instanceof StudioError && error.statusCode < 500)
        throw new ContentError(error.statusCode, error.message);
      // Third-party errors can include source content or credentials.
      throw new ContentError(400, 'Check the tool arguments, permissions and current resource version.');
    }
  });
}
