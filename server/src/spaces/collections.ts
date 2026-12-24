import { z } from 'zod';
import type { PoolClient } from 'pg';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { one, q } from '../db.js';
import { delegatedUser } from '../lib/delegation.js';
import { requireSpace } from '../lib/http.js';
import { pageActor } from '../mcp/actor.js';

const uuid = z.string().uuid();
const name = z.string().trim().min(1).max(90);
export const noteInput = z
  .object({ id: uuid, title: name, markdown: z.string().max(120000), revision: z.number().int().min(0) })
  .strict();

export async function accessible(space: string, user: string, agent?: string, client?: PoolClient) {
  type Entry = { id: string; name: string; can_create: boolean; can_edit: boolean };
  const list = (sql:string,args:unknown[]) => client
    ? client.query<Entry>(sql,args).then(r=>r.rows) : q<Entry>(sql,args);
  return list(
    `
 SELECT c.id,c.name,
   m.role IN ('editor','owner') AND (m.role='owner' OR COALESCE(r.can_create,false))
     AND ($3::uuid IS NULL OR COALESCE(ar.can_create,false)) AS can_create,
   m.role IN ('editor','owner') AND (m.role='owner' OR COALESCE(r.can_edit,false))
     AND ($3::uuid IS NULL OR COALESCE(ar.can_edit,false)) AS can_edit
 FROM knowledge_collections c JOIN memberships m ON m.space_id=c.space_id AND m.user_id=$2
 LEFT JOIN collection_grants g ON g.collection_id=c.id AND g.kind='user' AND g.principal=$2
 LEFT JOIN collection_roles r ON r.id=g.role_id
 LEFT JOIN collection_grants ag ON ag.collection_id=c.id AND ag.kind='agent' AND ag.principal=$3
 LEFT JOIN collection_roles ar ON ar.id=ag.role_id
 WHERE c.space_id=$1 AND (m.role='owner' OR r.id IS NOT NULL)
 AND ($3::uuid IS NULL OR (ar.id IS NOT NULL AND EXISTS
 (SELECT 1 FROM workspace_agents a WHERE a.id=$3 AND a.space_id=$1 AND a.user_id=$2 AND a.policy<>'paused')))
 ORDER BY c.name`,
    [space, user, agent ?? null],
  );
}
export async function collectionRoutes(app: FastifyInstance) {
  const base = '/spaces/:spaceId/collections';
  async function auth(req: FastifyRequest, reply: FastifyReply, admin = false) {
    const { spaceId, id } = req.params as { spaceId: string; id?: string };
    if (!(await requireSpace(req, reply, spaceId, admin ? 'owner' : 'viewer'))) return;
    const user = req.user!.id,
      agent = pageActor(spaceId, user)?.id;
    if (delegatedUser(req) && !agent) {
      reply.code(403).send({ error: 'A collection agent identity is required.' });
      return;
    }
    if (admin && agent) {
      reply.code(403).send({ error: 'Owner session required' });
      return;
    }
    const collections = await accessible(spaceId, user, agent);
    const collection = collections.find((c) => c.id === id);
    if (id && !collection) {
      reply.code(404).send({ error: 'Collection unavailable' });
      return;
    }
    reply.header('Cache-Control', 'no-store');
    return { spaceId, user, agent, collection, collections };
  }
  app.get(base, async (req, reply) => {
    const a = await auth(req, reply);
    if (a) return { collections: a.collections };
  });
  app.post(base, async (req, reply) => {
    const a = await auth(req, reply, true);
    if (!a) return;
    const body = z.object({ name }).parse(req.body);
    return one(
      `INSERT INTO knowledge_collections(space_id,name) VALUES($1,$2)
    ON CONFLICT(space_id,name) DO UPDATE SET name=excluded.name RETURNING id`,
      [a.spaceId, body.name],
    );
  });
  const kinds = z.enum(['pages', 'databases', 'learning_paths', 'files']);
  const sources = {
    pages: 'SELECT id,title AS label FROM pages WHERE space_id=$1 AND deleted_at IS NULL',
    databases: 'SELECT id,name AS label FROM databases WHERE space_id=$1',
    learning_paths: 'SELECT id,title AS label FROM learning_paths WHERE space_id=$1',
    files: "SELECT id,details->>'name' AS label FROM file_heads WHERE space_id=$1",
  };
  app.get(base + '/:id/resources', async (req, reply) => {
    const a = await auth(req, reply, true);
    if (!a) return;
    const { kind, search, offset } = z
      .object({
        kind: kinds,
        search: z.string().max(200).default(''),
        offset: z.coerce.number().int().min(0).default(0),
      })
      .parse(req.query);
    return {
      resources: await q(
        `SELECT s.id,s.label,b.collection_id,c.name AS governed_by FROM (${sources[kind]}) s
      LEFT JOIN resource_rules b ON b.kind=$2 AND b.resource_id=s.id
      LEFT JOIN knowledge_collections c ON c.id=b.collection_id AND c.space_id=$1
      WHERE strpos(lower(s.label),lower($3))>0 ORDER BY (b.collection_id=$4) DESC NULLS LAST,s.label,s.id LIMIT 30 OFFSET $5`,
        [a.spaceId, kind, search, a.collection!.id, offset],
      ),
    };
  });
  app.post(base + '/:id/resources', async (req, reply) => {
    const a = await auth(req, reply, true);
    if (!a) return;
    const parsed = z
      .object({ kind: kinds, id: uuid, protect: z.boolean() })
      .strict()
      .safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'Provide a resource kind, a valid resource ID and a boolean protect flag.' });
    const { kind, id, protect } = parsed.data;
    const params = [a.spaceId, kind, id, a.collection!.id];
    if (!protect) {
      await q(
        `DELETE FROM resource_rules WHERE kind=$2 AND resource_id=$3 AND collection_id=$4
        AND EXISTS(SELECT 1 FROM knowledge_collections WHERE id=$4 AND space_id=$1)`,
        params,
      );
      return { ok: true };
    }
    const saved = await one(
      `INSERT INTO resource_rules(kind,resource_id,collection_id)
      SELECT $2,s.id,$4 FROM (${sources[kind]}) s WHERE s.id=$3
      ON CONFLICT(kind,resource_id) DO UPDATE SET collection_id=excluded.collection_id
      WHERE resource_rules.collection_id=excluded.collection_id RETURNING resource_id`,
      params,
    );
    return (
      saved ??
      reply.code(409).send({ error: 'Resource unavailable or already governed by another collection.' })
    );
  });
  app.get(base + '/:id/access', async (req, reply) => {
    const a = await auth(req, reply, true);
    if (!a) return;
    const args = [a.collection!.id];
    return {
      roles: await q('SELECT * FROM collection_roles WHERE collection_id=$1 ORDER BY name', args),
      grants: await q('SELECT * FROM collection_grants WHERE collection_id=$1', args),
    };
  });
  app.post(base + '/:id/roles', async (req, reply) => {
    const a = await auth(req, reply, true);
    if (!a) return;
    const b = z.object({ name, create: z.boolean(), edit: z.boolean() }).parse(req.body);
    return one(
      `INSERT INTO collection_roles(collection_id,name,can_create,can_edit) VALUES($1,$2,$3,$4)
    ON CONFLICT(collection_id,name) DO UPDATE SET can_create=$3,can_edit=$4 RETURNING id`,
      [a.collection!.id, b.name, b.create, b.edit],
    );
  });
  app.post(base + '/:id/grants', async (req, reply) => {
    const a = await auth(req, reply, true);
    if (!a) return;
    const b = z
      .object({ kind: z.enum(['user', 'agent']), principal: uuid, roleId: uuid.nullable() })
      .parse(req.body);
    const params = [a.collection!.id, b.kind, b.principal];
    if (!b.roleId) {
      await q('DELETE FROM collection_grants WHERE collection_id=$1 AND kind=$2 AND principal=$3', params);
      return { ok: true };
    }
    const saved = await one(
      `INSERT INTO collection_grants(collection_id,kind,principal,role_id)
    SELECT r.collection_id,$2,$3,r.id FROM collection_roles r WHERE r.collection_id=$1 AND r.id=$4 AND
    (($2='agent' AND EXISTS(SELECT 1 FROM workspace_agents WHERE space_id=$5 AND id=$3 AND revoked_at IS NULL))
    OR ($2='user' AND EXISTS(SELECT 1 FROM memberships WHERE space_id=$5 AND user_id=$3)))
    ON CONFLICT(collection_id,kind,principal) DO UPDATE SET role_id=excluded.role_id RETURNING role_id`,
      [...params, b.roleId, a.spaceId],
    );
    if (!saved) return reply.code(400).send({ error: 'Choose a member and a role from this collection.' });
    return { ok: true };
  });
  app.get(base + '/:id/notes', async (req, reply) => {
    const a = await auth(req, reply);
    if (!a) return;
    const { search, offset } = z
      .object({ search: z.string().max(200).default(''), offset: z.coerce.number().int().min(0).default(0) })
      .parse(req.query);
    return {
      notes: await q(
        `SELECT id,title,revision,updated_at FROM collection_notes WHERE collection_id=$1
   AND strpos(lower(title||' '||markdown),lower($2))>0 ORDER BY updated_at DESC,id LIMIT 100 OFFSET $3`,
        [a.collection!.id, search, offset],
      ),
    };
  });
  app.get(base + '/:id/notes/:noteId', async (req, reply) => {
    const a = await auth(req, reply);
    if (!a) return;
    const rev = z.coerce
      .number()
      .int()
      .positive()
      .optional()
      .parse((req.query as any).revision);
    const row = await one(
      `SELECT v.snapshot AS note FROM collection_notes n JOIN collection_revisions v ON v.note_id=n.id
   WHERE n.collection_id=$1 AND n.id=$2 AND v.revision=COALESCE($3::integer,n.revision)`,
      [a.collection!.id, uuid.parse((req.params as any).noteId), rev ?? null],
    );
    return row ?? reply.code(404).send({ error: 'Note unavailable' });
  });
  app.post(base + '/:id/notes', async (req, reply) => {
    const a = await auth(req, reply);
    if (!a) return;
    const b = noteInput.parse(req.body),
      c = a.collection!;
    if (!(b.revision ? c.can_edit : c.can_create))
      return reply.code(403).send({ error: 'Role does not permit this action.' });
    const args = [b.id, c.id, b.title, b.markdown, a.user, a.agent ?? null];
    const row = b.revision
      ? await one(
          `UPDATE collection_notes SET title=$3,markdown=$4,author=$5,agent_id=$6,
    revision=revision+1,updated_at=now() WHERE id=$1 AND collection_id=$2 AND revision=$7 RETURNING id,revision`,
          [...args, b.revision],
        )
      : await one(
          `INSERT INTO collection_notes(id,collection_id,title,markdown,author,agent_id)
     VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING RETURNING id,revision`,
          args,
        );
    if (row) return row;
    const retry = await one(
      `SELECT id,revision FROM collection_notes WHERE id=$1 AND collection_id=$2 AND title=$3 AND markdown=$4
    AND author=$5 AND agent_id IS NOT DISTINCT FROM $6::uuid AND revision=$7`,
      [...args, b.revision + 1],
    );
    return retry ?? reply.code(409).send({ error: 'Note changed. Read the latest revision first.' });
  });
}
