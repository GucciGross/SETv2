import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one } from '../db.js';
import { requireSpace } from '../lib/http.js';
import {
  authorization,
  callback,
  grant,
  metadataPath,
  provider,
  random,
  settings,
  type Access,
  type Folder,
} from './memoryProviders.js';
import { openSecret, sealSecret } from './memorySecrets.js';
import { digest, name } from './memorySync.js';

const mode = z.enum(['relay', 'dropbox']);
const state = z.string().regex(/^[\w-]{43}$/);
const input = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('start'), mode, origin: z.string(), link: z.string().uuid().optional() })
    .strict(),
  z.object({ action: z.literal('return'), mode, state, code: z.string().min(1).max(4096) }).strict(),
  z.object({ action: z.literal('pick'), mode, state, index: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal('cancel'), mode, state }).strict(),
]);
type Target = { id: string; generation: string; name: string; managed: boolean } | null;
type Challenge = { verifier: string; client: string; target: Target };
type Choice = { access: Access; folders: Folder[]; target: Target };

export function cloudOptions() {
  const { origin, relay, dropbox } = settings();
  return { origin, relay: !!relay, dropbox: !!dropbox };
}

export async function memoryConnectRoutes(app: FastifyInstance) {
  app.get(metadataPath, async (_, reply) => {
    const client = settings().relay;
    if (!client) return reply.code(404).send({ error: 'Unavailable' });
    return {
      client_id: client,
      client_name: 'SET Memory',
      client_uri: settings().origin,
      redirect_uris: [callback('relay')],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      scope: 'search offline_access',
    };
  });
  app.post<{ Params: { spaceId: string } }>('/spaces/:spaceId/memory-connect', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const { spaceId } = req.params;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'memoryLinks'))) return;
    const parsed = input.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Check the connection details.' });
    const data = parsed.data;
    const user = req.user!.id;
    const mode = data.mode;
    const client = settings()[mode];
    const expired = () =>
      reply.code(409).send({ error: 'Connection expired or access changed. Connect again from SET.' });
    if (!client) return reply.code(503).send({ error: 'This provider is unavailable on this SET server.' });

    const save = async (hash: string, stage: string, value: Challenge | Choice, version: number | null) =>
      one(
        `INSERT INTO memory_authorizations(state_hash,user_id,space_id,mode,session_version,stage,secret)
         SELECT $1,u.id,$3,$4,u.session_version,$5,$6 FROM users u JOIN memberships m ON m.user_id=u.id
         WHERE u.id=$2 AND m.space_id=$3 AND (m.role IN ('owner','editor') OR (m.access_rules->>'memoryLinks')::boolean)
           AND ($7::int IS NULL OR u.session_version=$7) RETURNING state_hash`,
        [hash, user, spaceId, mode, stage, sealSecret('memory-pending', hash, value), version],
      );

    if (data.action === 'start') {
      if (settings().origin !== data.origin)
        return reply.code(400).send({ error: 'Open this workspace at the configured SET address.' });
      const target = data.link
        ? await one<NonNullable<Target>>(
            "SELECT id,key_hash AS generation,name,managed FROM memory_links WHERE id=$1 AND user_id=$2 AND space_id=$3 AND mode NOT IN ('legacy','notion','notes')",
            [data.link, user, spaceId],
          )
        : null;
      if (data.link && !target) return expired();
      const state = random(),
        verifier = random();
      if (!(await save(digest(state), 'authorize', { verifier, client, target }, null))) return expired();
      return { state, url: authorization(mode, state, verifier) };
    }
    // Only the originating account/session/workspace can redeem a step, exactly once.
    const hash = digest(data.state);
    const pending = await one<{ secret: string; version: number }>(
      `DELETE FROM memory_authorizations a USING users u
       WHERE a.state_hash=$1 AND a.user_id=$2 AND a.space_id=$3 AND a.mode=$4 AND ($5::text IS NULL OR a.stage=$5)
         AND a.expires_at>now() AND u.id=a.user_id AND u.session_version=a.session_version
       RETURNING a.secret,a.session_version AS version`,
      [
        hash,
        user,
        spaceId,
        mode,
        data.action === 'cancel' ? null : data.action === 'return' ? 'authorize' : 'choose',
      ],
    );
    if (data.action === 'cancel') return { ok: true };
    if (!pending) return expired();
    if (data.action === 'return') {
      try {
        const auth = openSecret('memory-pending', hash, pending.secret) as Challenge;
        if (auth.client !== client) return expired();
        const access = await grant(mode, { code: data.code, verifier: auth.verifier });
        const folders = await provider(mode, access.token).folders();
        if (!folders.length)
          return reply
            .code(422)
            .send({
              error:
                mode === 'relay'
                  ? 'Share a folder with this connection in Miyo, enable writes and try again.'
                  : 'No folders found. Check which folders this Dropbox app can access.',
            });
        const choice = random();
        if (
          !(await save(digest(choice), 'choose', { access, folders, target: auth.target }, pending.version))
        )
          return expired();
        return {
          choice,
          folders: folders.map((f) => ({ name: f.name, writable: f.writable })),
          target: auth.target && { name: auth.target.name, managed: auth.target.managed },
        };
      } catch {
        return reply
          .code(502)
          .send({
            error:
              mode === 'relay'
                ? 'Could not reach your folders. Check that Miyo is online, Relay is enabled and SET has access.'
                : 'Could not open Dropbox. Check the app permissions and try connecting again.',
          });
      }
    }
    const { access, folders, target } = openSecret('memory-pending', hash, pending.secret) as Choice;
    const folder = folders[data.index];
    if (
      client !== access.client ||
      !folder?.writable ||
      folders.filter((f) => f.id === folder.id).length !== 1
    )
      return expired();
    const id = target?.id ?? randomUUID();
    const root = digest(JSON.stringify([mode, access.account, folder.id]));
    const values = [
      id,
      user,
      spaceId,
      mode,
      digest(random()),
      root,
      sealSecret('memory-cloud', id, { folder, access }),
      pending.version,
    ];
    const eligible = `SELECT 1 FROM users u JOIN memberships m ON m.user_id=u.id
      WHERE u.id=$2 AND m.space_id=$3 AND u.session_version=$8 AND (m.role IN ('editor','owner') OR (m.access_rules->>'memoryLinks')::boolean)`;
    try {
      const result = target
        ? await one(
            `UPDATE memory_links SET mode=$4,key_hash=$5,source_hash=$6,secret=$7,session_version=$8,
           next_check=now(),failed=false,issues='[]',checked_at=NULL,synced_at=NULL
         WHERE id=$1 AND user_id=$2 AND space_id=$3 AND key_hash=$9 AND managed=$10
           AND EXISTS(${eligible}) RETURNING id`,
            [...values, target.generation, target.managed],
          )
        : await one(
            `INSERT INTO memory_links(id,user_id,space_id,mode,key_hash,source_hash,secret,session_version,name,provider)
           SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10 WHERE EXISTS(${eligible}) RETURNING id`,
            [...values, name.parse(folder.name.slice(0, 160)), mode === 'relay' ? 'miyo' : 'markdown'],
          );
      return result ?? expired();
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        return reply.code(409).send({ error: 'This folder is already connected. Open Memory to manage it.' });
      throw e;
    }
  });
}
