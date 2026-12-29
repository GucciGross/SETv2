import type { PoolClient } from 'pg';
import { z } from 'zod';
import { q } from '../db.js';
import { conflict, writeTransaction } from '../pages/history.js';
import { requestHash, setWriter } from '../pages/writer.js';
import { normalized, notePath, uuid } from './model.js';
import { library, ownerWhere, params, type Owner } from './service.js';

export const undoRequest = z.strictObject({ requestId: uuid, digest: z.string().regex(/^[0-9a-f]{64}$/) });

// Match the first inserted note to its original import, including batches
// created before undo existed. File-only upload receipts have no note IDs.
export async function imports(owner: Owner, offset: number) {
  const batches = await q(
    `SELECT b.request_id AS "batchId",v.created_at AS "createdAt", v.result_snapshot->>'title' AS title,
       v.result_snapshot#>>'{details,folder}' AS folder,jsonb_array_length(b.receipt->'ids') AS count,
       b.undo IS NOT NULL AS undone
     FROM memory_links l JOIN note_imports b ON b.link_id=l.id
     JOIN knowledge_revisions v ON v.space_id=l.space_id AND v.kind='memory'
       AND v.retry_key=b.request_id AND v.resource_id=(b.receipt#>>'{ids,0}')::uuid
       AND v.request_hash=b.digest AND v.base_id IS NULL AND v.result_snapshot->>'link_id'=l.id::text
     WHERE ${ownerWhere} AND b.receipt ? 'ids'
     ORDER BY v.seq DESC LIMIT 11 OFFSET $3`,
    [...params(owner), offset],
  );
  return { batches: batches.slice(0, 10), nextOffset: batches.length > 10 ? offset + 10 : null };
}

type Row = {
  id: string;
  title: string;
  folder: string;
  aliases: string[];
  targets: string[];
  original: boolean;
  inUse: boolean;
  archived: boolean;
  baseId: string;
};

// Keep every possible dependency of a surviving note, including ambiguous
// names and links through an old alias. A cycle wholly inside the batch can
// go to Trash as a unit. No Markdown or attachment bytes are read here.
async function candidates(
  db: PoolClient,
  owner: Owner,
  link: string,
  batch: string,
  ids: string[],
  digest: string,
) {
  const { rows } = await db.query<Row>(
    `SELECT n.page_id AS id,n.title,n.history_id AS "baseId",n.note_details->>'folder' AS folder,
        n.note_details->'aliases' AS aliases,n.note_details->'targets' AS targets,
        (n.note_details->>'archived')::boolean AS archived,
        v.retry_key=$3 AND v.request_hash=$4 AND v.base_id IS NULL AS original,
        EXISTS(SELECT 1 FROM note_access g WHERE g.link_id=n.link_id AND g.source_key=n.source_key)
        OR EXISTS(SELECT 1 FROM private_note_excerpts x WHERE x.link_id=n.link_id AND x.note_id=n.page_id)
        OR EXISTS(SELECT 1 FROM observations o WHERE o.space_id=$5 AND o.custodian=$6 AND o.source_kind='note'
          AND o.source_id=n.page_id AND o.removed_at IS NULL) AS "inUse"
     FROM memory_link_pages n JOIN knowledge_revisions v
       ON v.id=n.history_id AND v.space_id=$5 AND v.resource_id=n.page_id AND v.kind='memory'
     WHERE n.link_id=$1 AND n.page_id=ANY($2::uuid[]) ORDER BY n.page_id`,
    [link, ids, batch, digest, owner.spaceId, owner.userId],
  );
  if (rows.length !== ids.length) conflict('Some notes are unavailable. Check the batch in Notes.');
  const eligible = new Map<string, Row>();
  const names = new Map<string, Row[]>();
  for (const n of rows) {
    if (n.archived || n.inUse || !n.original) continue;
    eligible.set(n.id, n);
    for (const key of [
      'note:' + n.id,
      n.title,
      notePath(n),
      ...n.aliases,
      ...n.aliases.map((a) => a.split('/').at(-1)!),
    ]) {
      const name = normalized(key);
      if (!names.has(name)) names.set(name, []);
      names.get(name)!.push(n);
    }
  }
  const refs = await db.query<{ target: string }>(
    `SELECT DISTINCT t.target FROM memory_link_pages n
     CROSS JOIN LATERAL jsonb_array_elements_text(n.note_details->'targets') t(target)
     WHERE n.link_id=$1 AND NOT (n.note_details->>'archived')::boolean
       AND NOT n.page_id=ANY($2::uuid[]) AND t.target=ANY($3::text[])`,
    [link, [...eligible.keys()], [...names.keys()]],
  );
  const queue = new Set(refs.rows.map((r) => r.target));
  for (const target of queue) {
    for (const note of names.get(target) ?? [])
      if (eligible.delete(note.id)) for (const key of note.targets) queue.add(key);
  }
  const notes = rows.map((n) => ({
    id: n.id,
    name: notePath(n),
    status: eligible.has(n.id) ? 'ready' : n.archived ? 'trashed' : !n.original ? 'edited' : 'in_use',
  }));
  return { notes, digest: requestHash({ batch, notes, versions: rows.map((n) => n.baseId) }) };
}

export function reviewImport(owner: Owner, batch: string, command?: z.output<typeof undoRequest>) {
  return writeTransaction(async (db) => {
    if (command)
      await db.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('memory:'||$1||':'||$2,0))",
        params(owner),
      );
    const link = await library(db, owner);
    const {
      rows: [record],
    } = await db.query(
      `SELECT receipt->'ids' AS ids,undo,digest FROM note_imports
       WHERE link_id=$1 AND request_id=$2 AND receipt ? 'ids'`,
      [link, batch],
    );
    if (!record) conflict('This import is unavailable.', 404);
    if (record.undo) {
      if (command && command.requestId === record.undo.requestId && command.digest === record.undo.digest)
        return record.undo;
      conflict('This import was already undone. Check Trash for the notes.');
    }
    const review = await candidates(db, owner, link, batch, record.ids, record.digest);
    if (!command) return review;
    if (review.digest !== command.digest) conflict('The notes changed. Review the import again.');
    const ids = review.notes.filter((n) => n.status === 'ready').map((n) => n.id);
    if (!ids.length) conflict('No unchanged notes remain in this import.');
    if (
      (
        await db.query(
          "SELECT 1 FROM note_imports WHERE link_id=$1 AND (request_id=$2 OR undo->>'requestId'=$2::uuid::text)",
          [link, command.requestId],
        )
      ).rowCount
    )
      conflict('Use another request ID for this undo.');
    await setWriter(db, {
      user: owner.userId,
      operation: 'undo',
      key: command.requestId,
      hash: requestHash({ batch, ...command }),
    });
    const updated = await db.query(
      `UPDATE memory_link_pages SET note_details=jsonb_set(note_details,'{archived}','true'),updated_at=clock_timestamp()
       WHERE link_id=$1 AND page_id=ANY($2::uuid[])`,
      [link, ids],
    );
    if (updated.rowCount !== ids.length) conflict('The notes changed. Review the import again.');
    const receipt = { batchId: batch, ids, ...command };
    await db.query('UPDATE note_imports SET undo=$3 WHERE link_id=$1 AND request_id=$2', [
      link,
      batch,
      receipt,
    ]);
    return receipt;
  });
}
