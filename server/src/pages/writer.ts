import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID, createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { mcpActor } from '../mcp/actor.js';

type Writer = {
  user?: string; source?: 'api' | 'web' | 'mcp' | 'sync' | 'system';
  agent?: string; name?: string; tool?: string;
  operation?: 'restore' | 'replace' | 'merge' | 'undo';
  key?: string; hash?: string;
};
type Scope = { request: FastifyRequest; key: string; user?: string; source?: Writer['source'] };
const scope = new AsyncLocalStorage<Scope>();

export function installWriter(app: FastifyInstance) {
  app.addHook('onRequest', (request, _reply, done) => {
    scope.run({ request, key: randomUUID() }, done);
  });
}

// Called only after grant and membership checks. Do not take a principal,
// tool or channel from the request body or an untrusted client header.
export function apiWriter(user: string) {
  const context = scope.getStore();
  if (context) Object.assign(context, { user, source: 'api' });
}

export function writerIdentity(extra: Writer = {}): Writer {
  const context = scope.getStore();
  const actor = mcpActor.getStore();
  return {
    key: context?.key ?? randomUUID(),
    user: context?.user ?? context?.request.user?.id,
    source: context?.source ?? (context ? 'web' : 'system'),
    ...extra,
    ...(actor && actor.userId === (extra.user ?? actor.userId) && {
      source: actor.apiId ? 'api' : 'mcp', user: actor.userId, agent: actor.id, name: actor.name, tool: actor.tool,
    }),
  };
}

export function requestHash(body: unknown) {
  const canonical = JSON.stringify(body, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value);
  return createHash('sha256').update(canonical).digest('hex');
}

// Transaction-local settings disappear on both commit and rollback. Only
// attribution belongs here. Permission checks still run at the write boundary.
export async function setWriter(db: Pick<PoolClient, 'query'>, extra?: Writer) {
  if (!scope.getStore() && !extra) return;
  await db.query("SELECT set_config('set.writer',$1,true)", [JSON.stringify(writerIdentity(extra))]);
}

export function attributedStatement(sql: string) {
  return scope.getStore() && /\b(?:insert\s+into|update|delete\s+from)\s+(?:pages|files|memory_link_pages|file_heads)\b/i.test(sql);
}
