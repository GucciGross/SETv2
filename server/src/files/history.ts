import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db.js';
import { requireSpace } from '../lib/http.js';
import { allowEdit } from '../spaces/resource-rules.js';
import { conflict, prepareWrite, writeTransaction } from '../pages/history.js';
import { stageAttachment } from './attachments.js';
import { digest } from './storage.js';

const uuid = z.string().uuid().toLowerCase();
const check = z.object({ baseId: uuid, requestId: uuid }).strict();
type Params = { spaceId: string; id: string };
type Upload = { data: Buffer; name: string; mime: string };
type Change = z.infer<typeof check> & { versionId?: string };

export async function uploadOnce(spaceId: string, user: string, requestId: string, upload: Upload,
  illustration?: {version:number;frameId?:string}) {
  const input = { requestId, name: upload.name, mime: upload.mime, sha256: digest(upload.data),
    ...(illustration && { illustration }) };
  const known = await one('SELECT 1 FROM knowledge_revisions WHERE space_id=$1 AND retry_key=$2 AND sponsor_id=$3',
    [spaceId,requestId,user]);
  const staged = known ? null : await stageAttachment(spaceId,upload.name,upload.mime,upload.data);
  let activated = false;
  try {
    return await writeTransaction(async db => {
      const prior = await prepareWrite(db,spaceId,user,'file',null,input);
      if (!prior) {
        if (!staged) conflict();
        const saved = await db.query('UPDATE files SET pending_until=NULL WHERE id=$1 AND space_id=$2 AND pending_until>now()',
          [staged.file.id,spaceId]);
        if (!saved.rowCount) conflict('The upload expired. Try again.');
        if (illustration) {
          const link = await db.query(`INSERT INTO canvas_illustrations (file_id,space_id,version,frame_id)
            SELECT $1,v.space_id,v.version,$4::uuid FROM canvas_versions v JOIN settings s USING(space_id)
            WHERE v.space_id=$2 AND v.version=$3 AND s.data @> '{"surfaces":{"canvas":true}}'
              AND ($4::uuid IS NULL OR v.board->'frames' @> jsonb_build_array(jsonb_build_object('id',$4::uuid)))`,
            [staged.file.id,spaceId,illustration.version,illustration.frameId??null]);
          if (!link.rowCount) conflict('The selected canvas or frame is unavailable. Choose a saved version.');
        }
        activated = true;
      }
      const { rows: [head] } = await db.query('SELECT details,history_id FROM file_heads WHERE id=$1 AND space_id=$2',
        [prior?.resource_id ?? staged!.file.id,spaceId]);
      if (!head || (prior && prior.id !== head.history_id)) conflict();
      return { ...head.details, series_id: head.details.id, history_id: head.history_id };
    });
  } finally {
    if (!activated && staged) await staged.discard().catch(() => {});
  }
}

async function change({ spaceId, id }: Params, user: string, check: Change, upload?: Upload) {
  if (!await allowEdit(spaceId,user,'files',id)) conflict('Collection edit permission required.',403);
  const input = upload ? { ...check, name: upload.name, mime: upload.mime, sha256: digest(upload.data) } : check;
  const known = await one('SELECT 1 FROM knowledge_revisions WHERE space_id=$1 AND retry_key=$2 AND sponsor_id=$3',
    [spaceId, check.requestId, user]);
  // A retry after a lost response must work even if the first upload filled
  // the quota. Never call a storage provider inside a database transaction.
  const staged = upload && !known ? await stageAttachment(spaceId,upload.name,upload.mime,upload.data) : undefined;
  let activated = false;
  try {
    return await writeTransaction(async db => {
      const prior = await prepareWrite(db,spaceId,user,'file',id,input,upload ? 'replace' : 'restore');
      const { rows: [head] } = await db.query('SELECT * FROM file_heads WHERE id=$1 AND space_id=$2 FOR UPDATE', [id,spaceId]);
      if (!head) conflict('File unavailable.',404);
      if (!await allowEdit(spaceId,user,'files',id,false,db)) conflict('Collection edit permission required.',403);
      if (prior && head.history_id === prior.id) return { ...head.details, series_id: id, history_id: prior.id };
      if (prior || head.history_id !== check.baseId) conflict();
      if (staged) {
        const result = await db.query(`UPDATE files SET series_id=$2,pending_until=NULL
          WHERE id=$1 AND space_id=$3 AND pending_until>now()`, [staged.file.id,id,spaceId]);
        if (!result.rowCount) conflict('The upload expired. Try again.');
        activated = true;
      } else if (check.versionId) {
        const result = await db.query(`UPDATE file_heads h SET current_id=f.id,details=file_details(f)
          FROM knowledge_revisions v JOIN files f ON f.id=(v.result_snapshot->>'id')::uuid AND f.space_id=v.space_id
          WHERE h.id=$1 AND h.space_id=$2 AND v.id=$3 AND v.space_id=h.space_id AND v.kind='file'
          AND v.resource_id=h.id AND f.pending_until IS NULL AND file_details(f)=v.result_snapshot
          AND h.current_id<>f.id`, [id,spaceId,check.versionId]);
        if (!result.rowCount) conflict('Choose an earlier available version of this file.');
      } else conflict();
      const { rows: [next] } = await db.query('SELECT details,history_id FROM file_heads WHERE id=$1', [id]);
      return { ...next.details, series_id: id, history_id: next.history_id };
    });
  } finally {
    // If commit was uncertain, retain the object for the reservation cleanup.
    if (!activated && staged) await staged.discard().catch(() => {});
  }
}

export function fileHistoryRoutes(app: FastifyInstance) {
  const path = '/spaces/:spaceId/files/:id';
  app.get<{ Params: Params }>(path + '/revisions', async (req,reply) => {
    const { spaceId,id } = req.params;
    if (!await requireSpace(req,reply,spaceId,'editor','files')) return;
    if (!uuid.safeParse(id).success || !await allowEdit(spaceId,req.user!.id,'files',id))
      return reply.code(404).send({ error: 'File unavailable.' });
    const offset = z.coerce.number().int().min(0).max(10000000).catch(0).parse((req.query as any).offset);
    const versions = await q(`SELECT v.id,v.created_at,v.operation,v.source,v.agent_name,u.name AS author,
      v.result_snapshot AS file,v.id=h.history_id AS current
      FROM knowledge_revisions v JOIN file_heads h ON h.space_id=v.space_id AND h.id=v.resource_id
      LEFT JOIN users u ON u.id=v.sponsor_id
      WHERE v.space_id=$1 AND v.kind='file' AND v.resource_id=$2 AND v.result_snapshot IS NOT NULL
      ORDER BY v.seq DESC LIMIT 50 OFFSET $3`, [spaceId,id,offset]);
    return { versions };
  });
  app.post<{ Params: Params }>(path + '/replace', async (req,reply) => {
    if (!await requireSpace(req,reply,req.params.spaceId,'editor','files')) return;
    const parsed = check.safeParse(req.query);
    if (!parsed.success || !uuid.safeParse(req.params.id).success)
      return reply.code(400).send({ error: 'Choose the file and current revision.' });
    let upload: Upload | undefined;
    for await (const part of req.files()) {
      if (upload || !part.filename.trim() || part.filename.length>255 || /[\x00-\x1f\x7f]/.test(part.filename))
        return reply.code(400).send({ error: 'Choose one named file.' });
      upload = { data: await part.toBuffer(), name: part.filename.trim(), mime: part.mimetype };
      if (part.file.truncated) return reply.code(413).send({ error: 'Attachment too large.' });
    }
    if (!upload?.data.length) return reply.code(400).send({ error: 'Choose a non-empty file.' });
    return { file: await change(req.params,req.user!.id,parsed.data,upload) };
  });
  app.post<{ Params: Params }>(path + '/restore', async (req,reply) => {
    if (!await requireSpace(req,reply,req.params.spaceId,'editor','files')) return;
    const parsed = check.extend({ versionId: uuid }).safeParse(req.body);
    if (!parsed.success || !uuid.safeParse(req.params.id).success)
      return reply.code(400).send({ error: 'Choose a file revision to restore.' });
    return { file: await change(req.params,req.user!.id,parsed.data) };
  });
}
