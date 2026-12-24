import { setWriter } from '../pages/writer.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { PoolClient } from 'pg';
import { pool, one } from '../db.js';
import { getRole } from '../lib/http.js';
import { sessionActive } from '../auth/session.js';
import { ContentError } from '../learning/editions.js';
import { pageActor } from '../mcp/actor.js';
import type { ToolCtx } from '../mcp/workspace-tools.js';
export type Ctx = ToolCtx;
export const id = z.string().uuid().toLowerCase();
export const version = z.number().int().positive().max(2147483646);
export const offset = z.number().int().min(0).max(1000000).default(0);
export const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
export const actor = (c: Ctx) => pageActor(c.spaceId, c.userId);
export function fail(message: string, status = 409): never {
  throw new ContentError(status, message);
}
export async function tx<T>(fn: (db: PoolClient) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await setWriter(db);
    const out = await fn(db);
    await db.query('COMMIT');
    return out;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}
export async function audit(
  db: Pick<PoolClient, 'query'>,
  c: Ctx,
  action: string,
  work?: string,
  note?: string,
) {
  await db.query(
    'INSERT INTO agent_events(space_id,user_id,agent,action,work_id,note) VALUES($1,$2,$3,$4,$5,$6)',
    [c.spaceId, c.userId, actor(c)?.id, action, work, note],
  );
}
export function operation<S extends z.ZodRawShape>(
  name: string,
  title: string,
  access: 'read' | 'write' | 'owner' | 'editor',
  shape: S,
  fn: (a: z.output<z.ZodObject<S>>, ctx: Ctx) => Promise<unknown>,
  description = title,
) {
  const schema = z.object(shape).strict(),
    write = access === 'write' || access === 'owner';
  return {
    name,
    title,
    description,
    inputSchema: zodToJsonSchema(schema, { $refStrategy: 'none' }),
    scope: write ? ('mcp:write' as const) : ('mcp:read' as const),
    annotations: {
      readOnlyHint: !write,
      destructiveHint: write,
      idempotentHint: !write,
      openWorldHint: ['share_to_slack', 'update_slack_block', 'send_training_reminders'].includes(name),
    },
    async run(raw: unknown, c: Ctx) {
      const args = schema.safeParse(raw);
      if (!args.success)
        fail('Invalid ' + name + ' arguments. Check ' + args.error.issues[0]?.path.join('.'), 400);
      const role = await getRole(c.userId, c.spaceId);
      if (
        !role ||
        role !== c.role ||
        (access !== 'read' && role === 'viewer') ||
        (access === 'owner' && role !== 'owner')
      )
        fail('Insufficient workspace permission.', 403);
      const out = await fn(args.data, c);
      if (write && !['decide_approval', 'handle_slack_action'].includes(name)) await audit(pool, c, name);
      return out;
    },
  };
}
export const reviewable = [
  'update_document',
  'restore_document_revision',
  'bulk_update_documents',
  'publish_course_edition',
  'assign_course_edition',
  'send_training_reminders',
];
type Policy = { policy: string; allowed_tools?: string[] | null; review_tools?: string[] };
export function allowed(p: Policy, name: string, read: boolean, approved = false) {
  if (p.policy === 'paused' || (p.allowed_tools && !p.allowed_tools.includes(name))) return false;
  if (!approved && p.review_tools?.includes(name)) return false;
  return (
    p.policy === 'granted' ||
    (p.policy === 'observe' && read) ||
    (p.policy === 'pages' &&
      (read ||
        [
          'create_page',
          'append_to_page',
          'replace_page_markdown',
          'propose_page_merge',
          'save_collection_note',
        ].includes(name)))
  );
}
export async function checkAgent(
  c: Ctx,
  agent: string,
  token: string | undefined,
  name: string,
  approved = false,
  apiId?: string,
) {
  if (apiId) {
    const a = await one(`SELECT a.*,coalesce(a.label,cl.client_name,'Content API') AS name
      FROM workspace_agents a LEFT JOIN mcp_clients cl USING(client_id)
      WHERE a.id=$1 AND a.user_id=$2 AND a.space_id=$3 AND a.api_id=$4 AND a.revoked_at IS NULL
        AND a.api_expires_at>now() AND 'tools:call'=ANY(a.api_scopes) AND $5=ANY(a.api_tools)`,
      [agent,c.userId,c.spaceId,apiId,name]);
    if (!a || !allowed(a,name,false,approved) || !await getRole(c.userId,c.spaceId,'contentApi') ||
      !await sessionActive({userId:c.userId,version:a.api_session_version,sessionId:a.api_session,
        expires:+a.api_expires_at/1000})) fail('Content API grant no longer available.',403);
    return a;
  }
  const a = await one(
    `SELECT a.*,coalesce(a.label,cl.client_name,'MCP agent') as name
 FROM workspace_agents a LEFT JOIN mcp_clients cl USING(client_id)
 WHERE a.id=$1 AND a.user_id=$2 AND a.space_id=$3 AND a.revoked_at IS NULL AND EXISTS(
 SELECT 1 FROM mcp_tokens t WHERE t.agent_id=a.id
 AND ($4::uuid IS NULL OR t.id=$4) AND t.status='active' AND 'mcp:write'=ANY(string_to_array(t.scope,' ')))`,
    [agent, c.userId, c.spaceId, token ?? null],
  );
  if (!a || !allowed(a, name, false, approved) || !await getRole(c.userId,c.spaceId,'mcpUse'))
    fail('Agent no longer has permission for this operation.', 403);
  return a;
}
