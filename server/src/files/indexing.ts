import { hasGrant } from '../spaces/permissions.js';
import { allowEdit } from '../spaces/resource-rules.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db.js';
import { requireSpace, getRole } from '../lib/http.js';
import { fromUpload } from '../drafts/content.js';
import { readAttachment, digest, type Location } from './storage.js';

const segments = z
  .array(
    z.object({
      kind: z.enum(['document', 'ocr', 'frame', 'speech']),
      text: z.string().max(120000),
      seconds: z.number().nonnegative().optional(),
      page: z.number().int().positive().optional(),
    }),
  )
  .min(1)
  .max(1000);

export async function extract(data: Buffer, name: string, mime: string) {
  if (/\.(docx|pptx|md|markdown|txt|pdf)$/i.test(name)) {
    try {
      const doc = await fromUpload({ filename: name, data });
      if (doc.text.trim()) return [{ kind: 'document', text: doc.text }];
    } catch {}
  }
  const type = mime.startsWith('image/')
    ? 'image'
    : mime.startsWith('audio/')
      ? 'audio'
      : mime.startsWith('video/')
        ? 'video'
        : mime === 'application/pdf'
          ? 'scan'
          : null;
  if (!type || process.env.SET_LOCAL_INDEXER !== '1') return null;
  const res = await fetch('http://media-indexer:8091/' + type, {
    method: 'POST',
    redirect: 'error',
    body: new Uint8Array(data),
    signal: AbortSignal.timeout(300000),
  });
  if (!res.ok) return null;
  return segments.parse(await res.json());
}

export function indexRoutes(app: FastifyInstance) {
  const path = '/spaces/:spaceId/media';
  app.post(path + '/:id', async (req, reply) => {
    const { spaceId, id } = req.params as { spaceId: string; id: string };
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'indexFiles'))) return;
    if(!await allowEdit(spaceId,req.user!.id,'files',z.string().uuid().parse(id)))return reply.code(403).send({error:'Collection edit permission required.'});
    const file = await one<Location & { size: number; name: string; mime: string }>(
      `SELECT id,space_id AS "spaceId",path,object_store AS "objectStore",size_bytes AS size,name,mime,sha256
   FROM files WHERE id=$1 AND space_id=$2 AND pending_until IS NULL`,
      [z.string().uuid().parse(id), spaceId],
    );
    if (!file) return reply.code(404).send({ error: 'File not found.' });
    if (file.size <= 0 || file.size > 104857600)
      return reply.code(413).send({ error: 'Choose a file up to 100 MiB.' });
    const data = Buffer.alloc(file.size);
    let pos = 0;
    for await (const chunk of await readAttachment(file)) {
      if (pos + chunk.length > data.length) return reply.code(409).send({ error: 'File changed.' });
      data.set(chunk, pos);
      pos += chunk.length;
    }
    const hash = digest(data);
    if (pos !== file.size || (file.sha256 && hash !== file.sha256))
      return reply.code(409).send({ error: 'File changed.' });
    const parts = await extract(data, file.name, file.mime || '');
    if (!parts)
      return reply
        .code(422)
        .send({ error: 'No text extracted. Check file format, local indexer and speech model.' });
    const role = await getRole(req.user!.id, spaceId);
    if (!role || (role === 'viewer' && !await hasGrant(spaceId, req.user!.id, 'indexFiles'))) return reply.code(403).send({ error: 'Editor access required.' });
    await q(
      `INSERT INTO media_index(file_id,space_id,sha256,segments) VALUES($1,$2,$3,$4)
    ON CONFLICT(file_id) DO UPDATE SET segments=$4,sha256=$3,indexed_at=now()`,
      [id, spaceId, hash, JSON.stringify(parts)],
    );
    return { indexed: parts.length, kinds: [...new Set(parts.map((p) => p.kind))] };
  });
  app.get(path, async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    if (!(await requireSpace(req, reply, spaceId))) return;
    const { search, offset } = z
      .object({
        search: z.string().trim().max(200).default(''),
        offset: z.coerce.number().int().min(0).default(0),
      })
      .parse(req.query);
    const matches = await q(
      `SELECT f.id,f.name,m.indexed_at,s.part->>'kind' AS kind,s.part->'seconds' AS seconds,s.part->'page' AS page,
    substring(s.part->>'text' FROM greatest(1,strpos(lower(s.part->>'text'),lower($2))-140) FOR 600) AS excerpt
    FROM media_index m JOIN files f ON f.id=m.file_id AND f.space_id=m.space_id
    JOIN file_heads h ON h.current_id=f.id AND h.space_id=f.space_id
    CROSS JOIN LATERAL jsonb_array_elements(m.segments) WITH ORDINALITY AS s(part,idx)
    WHERE m.space_id=$1 AND f.pending_until IS NULL AND (f.sha256 IS NULL OR f.sha256=m.sha256)
    AND (strpos(lower(f.name),lower($2))>0 OR strpos(lower(s.part->>'text'),lower($2))>0)
    ORDER BY m.indexed_at DESC,f.id,s.idx LIMIT 30 OFFSET $3`,
      [spaceId, search, offset],
    );
    return { matches };
  });
}
