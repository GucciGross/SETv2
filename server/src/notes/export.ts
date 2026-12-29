import { Readable } from 'node:stream';
import { ZipFile } from 'yazl';
import { q } from '../db.js';
import { readAttachment, digest } from '../files/storage.js';
import { conflict } from '../pages/history.js';
import { maxFile, safeName } from './archive.js';
import { portablePaths, relative, type Portable } from './portable.js';
import { privateAsset } from './transfer.js';
import { noteJoin, ownerWhere, params, type Owner } from './service.js';

type Header = Omit<Portable, 'frontmatter' | 'body'> & { history_id: string };
type Body = Pick<Portable, 'page_id' | 'frontmatter' | 'body'> & { history_id: string };
type Scope = { id?: string; folder?: string };
const active = new Set<string>();
const local = /\/api\/files\/notes\/([a-f0-9-]{36})/g;
const batchSize = 32;

async function catalog(owner: Owner, scope: Scope) {
  // Pin names, identity and revisions in one statement. Read each batch later
  // without leaving a connection or a transaction open behind a slow download.
  const rows = await q<Header>(
    `WITH names AS (
      SELECT n.page_id,n.history_id,n.title,n.note_details->>'folder' AS folder,
        n.note_details->'tags' AS tags,n.note_details->'template' AS template,n.note_details->'aliases' AS aliases
      FROM ${noteJoin} WHERE ${ownerWhere} AND NOT (n.note_details->>'archived')::boolean
      AND ($3::uuid IS NULL OR n.page_id=$3)
      AND ($4='' OR n.note_details->>'folder'=$4 OR starts_with(n.note_details->>'folder',$4||'/'))
      ORDER BY n.page_id LIMIT 20001
    ), sized AS (SELECT *,sum(octet_length(aliases::text)+octet_length(tags::text)) OVER () AS bytes FROM names)
    SELECT page_id,history_id,title,folder,template,tags,CASE WHEN bytes<=16777216 THEN aliases END AS aliases
      FROM sized ORDER BY page_id`,
    [...params(owner), scope.id, scope.folder ?? ''],
  );
  if (!rows.length) conflict('No notes to download.', 404);
  if (rows.length > 20000 || !rows[0].aliases)
    conflict('This library is too large for one ZIP. Select a folder and export it separately.', 413);
  return rows;
}

async function media(owner: Owner, id: string, expected: string) {
  const row = await privateAsset(owner.userId, id);
  if (!row || row.spaceId !== owner.spaceId || row.size < 1 || row.size > maxFile || row.sha256 !== expected)
    throw Error('Attachment unavailable');
  const bytes = Buffer.alloc(row.size);
  let size = 0;
  for await (const chunk of await readAttachment(row)) {
    if (size + chunk.length > bytes.length) throw Error('Attachment length changed');
    bytes.set(chunk, size);
    size += chunk.length;
  }
  if (size !== row.size || digest(bytes) !== expected) throw Error('Attachment changed');
  return bytes;
}

export async function exportNotes(owner: Owner, scope: Scope, permitted: () => Promise<boolean>) {
  if (active.has(owner.userId) || active.size >= 4) conflict('Note exports are busy. Try again shortly.', 429);
  active.add(owner.userId);
  const release = () => active.delete(owner.userId);
  try {
    const notes = await catalog(owner, scope);
    const paths = portablePaths(notes);
    const files = new Map<string, string>();
    const manifest: object[] = [];
    const zip = new ZipFile();
    const stream = zip.outputStream;
    stream.once('close', release);
    zip.on('error', () => stream.destroy(Error('Note export interrupted')));
    const authorize = async () => {
      if (stream.destroyed || !(await permitted())) throw Error('Export access changed');
    };
    // Each producer runs only when its entry reaches the front of the ZIP.
    // A failed read must end the stream before a valid central directory is sent.
    const enqueue = (file: string, compress: boolean, load: () => Promise<Buffer>) => {
      zip.addReadStreamLazy(file, { compress }, (ready) => {
        if (stream.destroyed) return;
        void load().then(
          (bytes) => {
            if (!stream.destroyed) ready(null, Readable.from([bytes], { objectMode: false }));
          },
          () => ready(Error('Entry unavailable')),
        );
      });
    };
    async function include(key: string) {
      if (files.has(key)) return;
      const asset = await privateAsset(owner.userId, key);
      if (!asset || asset.spaceId !== owner.spaceId || !asset.sha256) throw Error('File unavailable');
      const name = 'attachments/' + (files.size + 1) + '-' + safeName(asset.name);
      const expected = asset.sha256;
      files.set(key, name);
      enqueue(name, false, async () => {
        await authorize();
        return media(owner, key, expected);
      });
    }

    let bodies = new Map<string, Body>();
    notes.forEach((note, index) => {
      const file = paths.files.get(note.page_id)!;
      const { title, tags, template, aliases } = note;
      manifest.push({ file, title, tags, template, aliases });
      enqueue(file, true, async () => {
        if (index % batchSize === 0) {
          await authorize();
          const rows = await q<Body>(
            `SELECT n.page_id,n.history_id,n.note_details->>'frontmatter' AS frontmatter,n.markdown AS body
             FROM ${noteJoin} WHERE ${ownerWhere} AND n.page_id=ANY($3::uuid[])
             AND NOT (n.note_details->>'archived')::boolean`,
            [...params(owner), notes.slice(index, index + batchSize).map((n) => n.page_id)],
          );
          bodies = new Map(rows.map((n) => [n.page_id, n]));
        }
        const found = bodies.get(note.page_id);
        if (!found || found.history_id !== note.history_id) throw Error('Note changed during export');
        const body = paths.body({ ...note, ...found });
        for (const match of body.matchAll(local)) await include(match[1]);
        if (index === notes.length - 1) {
          enqueue('set-notes.json', true, async () => {
            await authorize();
            return Buffer.from(JSON.stringify({ format: 'set-notes/1', notes: manifest }, null, 2));
          });
          zip.end();
        }
        return Buffer.from(
          found.frontmatter + body.replace(local, (_, key) => relative(note.folder, files.get(key)!)),
        );
      });
    });
    return stream;
  } catch (e) {
    release();
    throw e;
  }
}
