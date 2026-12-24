import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pool } from '../db.js';
import { setWriter, requestHash } from '../pages/writer.js';
import { activeSpaceSql } from '../lib/cloud-access.js';

export const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const name = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\u0000-\u001f]+$/);
export const body = z
  .string()
  .min(1)
  .max(200000)
  .refine((text) => !!text.trim() && !text.includes('\0'));
export const command = z.discriminatedUnion('op', [
  z.object({ op: z.literal('list') }).strict(),
  z
    .object({ op: z.literal('put'), key: hash, title: name, markdown: body, expected: hash.nullable(), requestId: z.string().uuid().optional() })
    .strict(),
  z.object({ op: z.literal('get'), key: hash, expected: hash }).strict(),
  z.object({ op: z.literal('ack'), key: hash, expected: hash }).strict(),
  z
    .object({
      op: z.literal('report'),
      issues: z
        .array(
          z
            .object({
              key: hash,
              reason: z.enum(['conflict', 'missing', 'error']),
            })
            .strict(),
        )
        .max(5000),
    })
    .strict(),
]);

export type Source =
  | { id: string; user: string; space: string; mode: 'browser' | 'notion' }
  | { id: string; user: string; space: string; mode: 'relay' | 'dropbox'; generation: string }
  | { mode: 'paired'; tokenHash: string };
export type Entry = { key: string; current: string; base: string; remote?: string; title?: string };
// Only the server adapters can assert a provider identity across a rename.
type Rename = {op:'rename';key:string;to:string;title:string;expected:string};
export class SyncError extends Error {
  constructor(readonly status: number) {
    super('Check the connection or refresh both copies.');
  }
}

// Serialize only database operations. No transactions span a network or disk call.
export async function exchange(source: Source, root: string, cmd: z.infer<typeof command> | Rename) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const paired = source.mode === 'paired';
    const cloud = 'generation' in source;
    const {
      rows: [link],
    } = await client.query(
      `SELECT l.id,l.source_hash,l.space_id,l.user_id,l.provider FROM memory_links l
      JOIN memberships m USING (space_id,user_id)
      JOIN users u ON u.id=m.user_id AND u.session_version=l.session_version
      WHERE m.role IN ('owner','editor') AND ${activeSpaceSql('m.space_id')}
        AND ${paired ? "l.mode IN ('windows','obsidian','extension') AND l.key_hash=$1" : 'l.mode=$1 AND l.id=$2 AND l.user_id=$3 AND l.space_id=$4'}
        ${cloud ? 'AND l.key_hash=$5' : ''}
      FOR UPDATE OF l FOR SHARE OF m`,
      paired
        ? [source.tokenHash]
        : [source.mode, source.id, source.user, source.space, ...(cloud ? [source.generation] : [])],
    );
    if (!link) throw new SyncError(403);
    const { id } = link;
    if (link.source_hash !== root) {
      if (link.source_hash || cmd.op !== 'list') throw new SyncError(409);
      await client.query('UPDATE memory_links SET source_hash=$2 WHERE id=$1', [id, root]);
    }

    const entries: Entry[] = [];
    let markdown: string | undefined;
    if (cmd.op === 'list') {
      const result = await client.query<Entry>(
        `SELECT source_key AS key,base_hash AS base,revision AS current ${cloud ? ',remote_revision AS remote' : ''}
        ${cloud || source.mode==='notion' ? ',title' : ''}
        FROM memory_link_pages WHERE link_id=$1`,
        [id],
      );
      await client.query('COMMIT');
      return { entries: result.rows, markdown };
    }
    if (cmd.op === 'report') {
      await client.query(`UPDATE memory_links SET checked_at=now(),issues=$2,failed=false,
        synced_at=CASE WHEN $2::jsonb='[]' THEN now() ELSE synced_at END WHERE id=$1`, [
        id,
        JSON.stringify(cmd.issues),
      ]);
    } else if (cmd.op === 'rename') {
      if (!cloud && source.mode!=='notion') throw new SyncError(403);
      await setWriter(client,{user:link.user_id,source:'sync',tool:link.provider});
      const moved = await client.query(`UPDATE memory_link_pages SET source_key=$3,title=$4,updated_at=now(),remote_revision=NULL
        WHERE link_id=$1 AND source_key=$2 AND revision=$5 AND ($2=$3 OR NOT EXISTS (
          SELECT 1 FROM memory_link_pages WHERE link_id=$1 AND source_key=$3))`,
        [id,cmd.key,cmd.to,name.parse(cmd.title),cmd.expected]);
      if (!moved.rowCount) throw new SyncError(409);
    } else if (cmd.op === 'put') {
      const hash = requestHash({ ...cmd, link: id });
      if (cmd.requestId) {
        const prior = await client.query(`SELECT request_hash FROM knowledge_revisions
          WHERE space_id=$1 AND kind='memory' AND sponsor_id=$2 AND retry_key=$3 LIMIT 1`,
          [link.space_id,link.user_id,cmd.requestId]);
        if (prior.rowCount) {
          if (prior.rows[0].request_hash !== hash) throw new SyncError(409);
          await client.query('COMMIT');
          return { entries, markdown };
        }
      }
      await setWriter(client, { user: link.user_id, source: 'sync', tool: link.provider,
        ...(cmd.requestId && { key: cmd.requestId }), hash });
      const text = cmd.markdown.replace(/\r\n/g, '\n');
      const revision = digest(text);
      if (cmd.expected === null) {
        // A dropped first response must never create a second note.
        const inserted = await client.query(
          `INSERT INTO memory_link_pages(link_id,source_key,page_id,title,markdown,base_hash,revision)
          VALUES($1,$2,gen_random_uuid(),$3,$4,$5,$5) ON CONFLICT(link_id,source_key) DO NOTHING`,
          [id, cmd.key, cmd.title, text, revision],
        );
        if (!inserted.rowCount && !(await client.query(
          'SELECT 1 FROM memory_link_pages WHERE link_id=$1 AND source_key=$2 AND revision=$3 AND base_hash=$3 AND title=$4',
          [id,cmd.key,revision,cmd.title])).rowCount) throw new SyncError(409);
      } else {
        const result = await client.query(
          `UPDATE memory_link_pages SET markdown=$3,revision=$4,base_hash=$4,remote_revision=NULL,updated_at=now()
          WHERE link_id=$1 AND source_key=$2 AND revision=$5 AND base_hash=$5`,
          [id, cmd.key, text, revision, cmd.expected],
        );
        if (!result.rowCount && !(await client.query(
          'SELECT 1 FROM memory_link_pages WHERE link_id=$1 AND source_key=$2 AND revision=$3 AND base_hash=$3',
          [id, cmd.key, revision])).rowCount) throw new SyncError(409);
      }
    } else {
      const result = await client.query(
        cmd.op === 'get'
          ? 'SELECT markdown FROM memory_link_pages WHERE link_id=$1 AND source_key=$2 AND revision=$3'
          : 'UPDATE memory_link_pages SET base_hash=revision,remote_revision=NULL WHERE link_id=$1 AND source_key=$2 AND revision=$3',
        [id, cmd.key, cmd.expected],
      );
      if (!result.rowCount) throw new SyncError(409);
      if (cmd.op === 'get') markdown = result.rows[0].markdown;
    }
    await client.query('COMMIT');
    return { entries, markdown };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
