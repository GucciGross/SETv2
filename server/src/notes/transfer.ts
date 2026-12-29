import type { PoolClient } from 'pg';
import { one, q } from '../db.js';
import { stageAttachment } from '../files/attachments.js';
import { digest, type Location } from '../files/storage.js';
import { conflict, writeTransaction } from '../pages/history.js';
import { requestHash, setWriter } from '../pages/writer.js';
import { assetType, assetUrl, maxFile, reviewArchive, safeName, type Imported } from './archive.js';
import { normalized, notePath } from './model.js';
import { insertNote, library, noteJoin, occupiedPaths, ownerWhere, params, type Owner } from './service.js';

type Staged = Awaited<ReturnType<typeof stageAttachment>>;
type Stored = Location & { name: string; mime: string; size: number };
const assetFields = `f.id,f.space_id AS "spaceId",f.name,f.mime,f.size_bytes AS size,f.path,f.object_store AS "objectStore",f.sha256`;

export async function privateAsset(userId: string, id: string) {
  return one<Stored>(
    `SELECT ${assetFields} FROM files f JOIN memory_links l ON l.id=f.private_notes AND l.space_id=f.space_id
    WHERE f.id=$1 AND l.user_id=$2 AND l.mode='notes'`,
    [id, userId],
  );
}
async function bind(db: PoolClient, owner: Owner, link: string, staged: Staged[]) {
  if (!staged.length) return;
  const result = await db.query(
    `UPDATE files SET private_notes=$1,pending_until='infinity'
    WHERE space_id=$2 AND id=ANY($3::uuid[]) AND private_notes IS NULL AND pending_until>now() AND upload_user IS NULL`,
    [link, owner.spaceId, staged.map((s) => s.file.id)],
  );
  if (result.rowCount !== staged.length) conflict('The upload expired. Choose the files again.');
}

// Keep media in the personal library even when the workspace uses a shared
// object store. A retry after a dropped upload receipt binds just one file.
export async function attachFile(
  owner: Owner,
  name: string,
  data: Buffer,
  kind: 'image' | 'attachment',
  requestId?: string,
) {
  const mime = assetType(name);
  if (!data.length || data.length > maxFile || !mime || (kind === 'image') !== mime.startsWith('image/'))
    conflict(
      kind === 'image'
        ? 'Choose a PNG, JPEG, WebP, AVIF or GIF up to 8 MiB.'
        : 'Choose a PDF, MP3, WAV, MP4 or WebM up to 8 MiB.',
      422,
    );
  const key = requestHash({ kind, name, file: digest(data) });
  async function check(db: PoolClient) {
    const link = await library(db, owner, true);
    const prior =
      requestId &&
      (
        await db.query('SELECT digest,receipt FROM note_imports WHERE link_id=$1 AND request_id=$2', [
          link,
          requestId,
        ])
      ).rows[0];
    if (prior && prior.digest !== key) conflict('This request already attached a different file.');
    return { link, receipt: prior?.receipt as { url: string } | undefined };
  }
  if (requestId) {
    const { receipt } = await writeTransaction(check);
    if (receipt) return receipt;
  }
  const item = await stageAttachment(owner.spaceId, safeName(name), mime, data);
  let linked = false;
  try {
    const saved = await writeTransaction(async (db) => {
      const { link, receipt } = await check(db);
      if (receipt) return receipt;
      await bind(db, owner, link, [item]);
      const result = { url: assetUrl + item.file.id };
      if (requestId)
        await db.query('INSERT INTO note_imports(link_id,request_id,digest,receipt) VALUES($1,$2,$3,$4)', [
          link,
          requestId,
          key,
          result,
        ]);
      return result;
    });
    linked = saved.url === assetUrl + item.file.id;
    return saved;
  } finally {
    if (!linked) await item.discard().catch(() => {});
  }
}

function summary(batch: Imported) {
  const { collisions, warnings, skipped } = batch;
  return {
    titles: batch.notes.map(notePath),
    attachments: batch.assets.length,
    collisions,
    ...(batch.copies.length && { copies:batch.copies }),
    warnings,
    skipped,
    ...(batch.tables.length && { tables: batch.tables }),
  };
}
function convert(name: string, data: Buffer, folder: string, paths: Set<string>, keepBoth: boolean) {
  const batch = reviewArchive(name, data, folder, paths, keepBoth);
  const review = summary(batch);
  return { batch, review, digest: requestHash({ name, folder, file: digest(data), review }) };
}
export async function preview(owner: Owner, name: string, data: Buffer, folder: string, keepBoth = false) {
  const existing = await q(
    `SELECT title,n.note_details->>'folder' AS folder FROM ${noteJoin}
    WHERE ${ownerWhere} AND NOT (n.note_details->>'archived')::boolean`,
    params(owner),
  );
  const { review, digest } = convert(name, data, folder, new Set(existing.map((n) => normalized(notePath(n)))),keepBoth);
  return { review, digest };
}

export async function importNotes(
  owner: Owner,
  name: string,
  data: Buffer,
  folder: string,
  requestId: string,
  expected: string,
  allowFiles: boolean,
  keepBoth = false,
) {
  const key = requestHash({ name, folder, expected, file: digest(data) });
  async function check(db: PoolClient) {
    const link = await library(db, owner, true);
    const prior = (
      await db.query('SELECT digest,receipt FROM note_imports WHERE link_id=$1 AND request_id=$2', [
        link,
        requestId,
      ])
    ).rows[0];
    if (prior && prior.digest !== key) conflict('This request already imported a different ZIP.');
    if (prior) return { link, receipt: prior.receipt };
    const plan = convert(name, data, folder, await occupiedPaths(link, db),keepBoth);
    if (plan.digest !== expected) conflict('The import changed. Review the files again.');
    if (!plan.batch.notes.length) conflict('No new notes to import.', 422);
    if (plan.batch.assets.length && !allowFiles)
      conflict('You need file upload permission to import attachments.', 403);
    return { link, batch: plan.batch };
  }
  // Verify the reviewed names before staging and again while committing.
  // Concurrent retries may stage two sets of bytes, but only one can bind.
  const first = await writeTransaction(check);
  if (!first.batch) return first.receipt;
  const staged: Staged[] = [];
  try {
    for (const a of first.batch.assets)
      staged.push(await stageAttachment(owner.spaceId, safeName(a.name), a.mime, a.data));
    return await writeTransaction(async (db) => {
      const { link, receipt, batch } = await check(db);
      if (!batch) return receipt;
      await bind(db, owner, link, staged);
      await setWriter(db, { user: owner.userId, key: requestId, hash: key });
      const ids: string[] = [];
      for (const note of batch.notes) {
        note.markdown = note.markdown.replace(/\/api\/files\/notes\/pending-(\d+)/g, (match, index) =>
          staged[Number(index)] ? assetUrl + staged[Number(index)].file.id : match,
        );
        if (note.markdown.length > 200000) conflict('One note is too long after linking attachments.', 422);
        ids.push((await insertNote(db, link, note)).id);
      }
      const saved = { ids, attachments: staged.length };
      await db.query('INSERT INTO note_imports(link_id,request_id,digest,receipt) VALUES($1,$2,$3,$4)', [
        link,
        requestId,
        key,
        saved,
      ]);
      return saved;
    });
  } finally {
    // A dropped COMMIT reply is ambiguous. Only remove still-unbound reservations.
    for (const item of staged) {
      const unused = await one(
        'SELECT 1 FROM files WHERE id=$1 AND private_notes IS NULL AND pending_until IS NOT NULL',
        [item.file.id],
      ).catch(() => null);
      if (unused) await item.discard().catch(() => {});
    }
  }
}
