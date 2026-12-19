import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { one } from '../db.js';
import { runDelegated } from '../lib/delegation.js';
import { getRole } from '../lib/http.js';
import type { JwtUser } from '../lib/tokens.js';
import { collectionEditDenied } from '../spaces/resource-rules.js';
import type { ToolCtx } from './workspace-tools.js';

// Only reviewed JSON routes belong here. There is no generic HTTP tool.
// The caller cannot set a path, workspace, headers, token or credential.
export interface Action {
  name: string;
  title: string;
  path: string;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  input?: z.ZodTypeAny;
  query?: z.ZodTypeAny;
  description?: string;
  write?: boolean;
  destructive?: boolean;
  external?: boolean;
  spaceInBody?: boolean;
  project?: (value: any) => unknown;
}

const failure = (status: number) => {
  if (status === 403 || status === 402) return 'Insufficient access or disabled workspace feature.';
  if (status === 404) return 'Resource not available in this workspace.';
  if (status === 409) return 'Conflict. Read the current version before trying again.';
  if (status >= 500) return 'SET could not complete this action. Check its status before retrying.';
  return 'Check the fields and content limits for this action.';
};

export function actionTool(action: Action) {
  const { method, path, name, title } = action;
  const write = action.write ?? method !== 'GET';
  const shape: z.ZodRawShape = {};
  for (const [, key] of path.matchAll(/:(\w+)/g)) {
    if (key !== 'spaceId') shape[key] = z.string().uuid().toLowerCase();
  }
  if (action.input) shape.body = action.input;
  if (action.query) shape.query = action.query;
  const schema = z.object(shape).strict();
  const inputSchema = zodToJsonSchema(schema, { $refStrategy: 'none' });
  return {
    name, title, description: (action.description ?? title + '.') + ' Uses the connected workspace.',
    inputSchema, scope: write ? 'mcp:write' as const : 'mcp:read' as const,
    annotations: { readOnlyHint: !write, destructiveHint: action.destructive ?? method === 'DELETE',
      openWorldHint: !!action.external, idempotentHint: !write },
    async run(raw: unknown, ctx: ToolCtx) {
      const parsed = schema.safeParse(raw);
      if (!parsed.success) throw new Error('Check the action arguments. Use the schema in the SET tool catalog.');
      const args = parsed.data;
      const server = ctx.server;
      if (!server || !z.string().uuid().safeParse(ctx.spaceId).success) throw new Error('Workspace action unavailable.');
      const role = await getRole(ctx.userId, ctx.spaceId);
      if (!role || role !== ctx.role || (write && role === 'viewer')) throw new Error('Insufficient workspace access.');
      const user = await one<JwtUser>('SELECT id, email, name FROM users WHERE id=$1', [ctx.userId]);
      if (!user) throw new Error('Account unavailable.');
      const route = '/api' + path;
      const url = route.replace(/:(\w+)/g, (_, k) => k === 'spaceId' ? ctx.spaceId : args[k]);
      const query = new URLSearchParams();
      for (const [k, v] of Object.entries(args.query ?? {})) {
        if (v !== undefined) query.append(k, String(v));
      }
      const payload = action.spaceInBody ? { ...args.body, spaceId: ctx.spaceId } : args.body;
      // Preserve Fastify hooks, per-resource membership checks, validation,
      // version locks, surface settings and events from the original API.
      const response = await runDelegated({ user, spaceId: ctx.spaceId, method, route }, async () =>
        server.inject({ method, url: url + (query.size ? '?' + query : ''), payload }));
      const json = String(response.headers['content-type']).includes('application/json');
      if (response.statusCode >= 300 || !json) {
        // Only expose this known denial. Other API errors may contain private details.
        if (name === 'update_document' && response.statusCode === 403 && json &&
            response.json()?.error === collectionEditDenied) throw new Error(collectionEditDenied);
        throw new Error(failure(response.statusCode));
      }
      if (response.rawPayload.length > 2 * 1024 * 1024) throw new Error('Result is too large. Narrow the request or open SET.');
      const data = response.json();
      return action.project ? action.project(data) : data;
    },
  };
}
