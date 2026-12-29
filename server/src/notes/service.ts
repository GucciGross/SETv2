import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool, q } from '../db.js';
import { bus } from '../lib/events.js';
import { conflict, prepareWrite, writeTransaction } from '../pages/history.js';
import { digest } from '../spaces/memorySync.js';
import { create, noteDetails, notePath, normalized, reconcileNote, type Change, type Note } from './model.js';

export type Owner = { spaceId: string; userId: string };
// Publish only after COMMIT. No title, content, search or source metadata
// travels on the socket. The owner still has to reauthorize the read.
export function notesChanged(owner: Owner, noteId?: string, baseId?: string) {
  bus.publish({
    spaceId: owner.spaceId,
    recipient: owner.userId,
    type: 'private_notes_changed',
    payload: noteId && baseId ? { noteId, baseId } : {},
  });
}

function notify(owner: Owner) {
  return (note: Saved) => {
    notesChanged(owner, note.id, note.baseId);
    return note;
  };
}
export const params = (o: Owner) => [o.spaceId, o.userId];
export const ownerWhere = "l.space_id=$1 AND l.user_id=$2 AND l.mode='notes'";
export const noteJoin = 'memory_links l JOIN memory_link_pages n ON l.id=n.link_id';

// The library row serializes imports, moves and permission changes. No network
// calls inside this lock. Read-only visits to Notes leave no data behind.
export async function library(db: PoolClient, owner: Owner, init = false) {
  const args = params(owner);
  if (init)
    await db.query(
      `INSERT INTO memory_links(space_id,user_id,session_version,name,provider,mode,key_hash)
    SELECT $1,u.id,u.session_version,'Private notes','set','notes',$3 FROM users u
    JOIN memberships m ON m.user_id=u.id WHERE m.space_id=$1 AND m.user_id=$2
    ON CONFLICT (space_id,user_id) WHERE mode='notes' DO NOTHING`,
      [...args, digest(randomUUID())],
    );
  const {
    rows: [row],
  } = await db.query(
    `SELECT l.id FROM memory_links l JOIN memberships m USING(space_id,user_id)
    WHERE ${ownerWhere} FOR UPDATE OF l`,
    args,
  );
  if (!row) conflict('Notebook unavailable.', 404);
  return row.id as string;
}

export type Saved = Note & { id: string; baseId: string; updatedAt: Date; targets: string[] };
const columns = `n.page_id AS id,n.history_id AS "baseId",n.title,n.markdown,n.note_details AS details,n.updated_at AS "updatedAt"`;
function unpack({ details, ...row }: any): Saved {
  return { ...row, ...details };
}
const notFound = () => conflict('Note unavailable. Check your access or reopen Notes.', 404);
export const agentWhere = `($4::uuid IS NULL OR (
  NOT (n.note_details->>'archived')::boolean AND EXISTS (
    SELECT 1 FROM note_access g JOIN workspace_agents a ON a.id=g.agent_id
    WHERE g.link_id=l.id AND g.source_key=n.source_key AND g.agent_id=$4
      AND a.space_id=l.space_id AND a.user_id=l.user_id AND a.revoked_at IS NULL AND a.policy<>'paused'
      AND (NOT $5 OR g.can_edit))))`;
export async function readNote(
  owner: Owner,
  id: string,
  agent?: string,
  db: Pick<PoolClient, 'query'> = pool,
  lock = false,
) {
  const {
    rows: [note],
  } = await db.query(
    `SELECT ${columns} FROM ${noteJoin}
    WHERE ${ownerWhere} AND n.page_id=$3 AND ${agentWhere} ${lock ? 'FOR UPDATE OF n' : ''}`,
    [...params(owner), id, agent, lock],
  );
  if (!note) notFound();
  return unpack(note);
}

export async function listNotes(owner: Owner, query: string, offset: number, archived: boolean, limit = 100) {
  const rows = await q(
    `SELECT n.page_id AS id,n.title,n.history_id AS "baseId",n.updated_at AS "updatedAt",
    n.note_details->'folder' AS folder,n.note_details->'tags' AS tags,n.note_details->'template' AS template,
    n.note_details->'aliases' AS aliases,n.note_details->'targets' AS targets,
    left(n.markdown,180) AS preview,
    EXISTS(SELECT 1 FROM note_access a WHERE a.link_id=n.link_id AND a.source_key=n.source_key) AS delegated
    FROM ${noteJoin} WHERE ${ownerWhere} AND (n.note_details->>'archived')::boolean=$3
      AND ($4='' OR strpos(lower(n.title||' '||(n.note_details->>'folder')||' '||(n.note_details->>'tags')||' '||n.markdown),lower($4))>0)
    ORDER BY (lower(n.title)=lower($4)) DESC, (strpos(lower(n.title),lower($4))>0) DESC, n.updated_at DESC,n.page_id
    LIMIT $5 OFFSET $6`,
    [...params(owner), archived, query, limit + 1, offset],
  );
  return { notes: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null };
}

export async function occupiedPaths(link: string, db: Pick<PoolClient, 'query'>, except?: string) {
  const { rows } = await db.query(
    `SELECT title,note_details->>'folder' AS folder FROM memory_link_pages
    WHERE link_id=$1 AND page_id IS DISTINCT FROM $2 AND NOT (note_details->>'archived')::boolean`,
    [link, except],
  );
  return new Set(rows.map((row) => normalized(notePath(row))));
}

export async function insertNote(db: PoolClient, link: string, input: Note) {
  const id = randomUUID(),
    revision = digest(input.markdown);
  const {
    rows: [note],
  } = await db.query(
    `INSERT INTO memory_link_pages AS n
    (link_id,source_key,page_id,base_hash,title,markdown,revision,note_details)
    VALUES ($1,$2,$3,$4,$5,$6,$4,$7) RETURNING ${columns}`,
    [link, id, id, revision, input.title, input.markdown, noteDetails(input)],
  );
  return unpack(note);
}

export async function newNote(owner: Owner, input: z.infer<typeof create>) {
  return writeTransaction(async (db) => {
    const link = await library(db, owner, true);
    const prior = await prepareWrite(db, owner.spaceId, owner.userId, 'memory', null, input);
    if (prior) return readNote(owner, prior.resource_id, undefined, db);
    return addNote(db, link, input);
  }).then(notify(owner));
}

export async function addNote(db: PoolClient, link: string, input: z.infer<typeof create>) {
  const paths = await occupiedPaths(link, db);
  const base = input.title ?? 'Untitled';
  let title = base,
    count = 1;
  while (paths.has(normalized(notePath({ title, folder: input.folder })))) {
    title = base.slice(0, 170) + ' ' + ++count;
  }
  return insertNote(db, link, {
    title,
    folder: input.folder,
    markdown: input.markdown,
    tags: input.tags,
    template: input.template,
    archived: false,
    aliases: [],
    frontmatter: '',
    content: input.content,
  });
}

export async function noteHistory(owner: Owner, id: string, version?: string, offset = 0) {
  await readNote(owner, id);
  const versions = await q(
    `SELECT v.id,v.created_at AS "createdAt",v.agent_name AS agent,v.id=n.history_id AS current,
    v.result_snapshot->>'title' AS title,CASE WHEN $4::uuid IS NOT NULL THEN v.result_snapshot END AS snapshot
    FROM ${noteJoin} JOIN knowledge_revisions v ON v.kind='memory' AND v.space_id=l.space_id AND v.resource_id=n.page_id
      AND v.result_snapshot->>'link_id'=l.id::text
    WHERE ${ownerWhere} AND n.page_id=$3 AND ($4::uuid IS NULL OR v.id=$4)
    ORDER BY v.seq DESC LIMIT 51 OFFSET $5`,
    [...params(owner), id, version, offset],
  );
  if (version && !versions.length) notFound();
  return {
    versions: versions.slice(0, 50).map(({ snapshot, ...v }) => ({
      ...v,
      ...(snapshot && {
        note: { title: snapshot.title, markdown: snapshot.markdown, ...snapshot.details },
      }),
    })),
    nextOffset: versions.length > 50 ? offset + 50 : null,
  };
}

export function saveNote(owner: Owner, id: string, input: Change, agent?: string) {
  return writeTransaction(async (db) => {
    const link = await library(db, owner);
    const current = await readNote(owner, id, agent, db, true);
    const prior = await prepareWrite(db, owner.spaceId, owner.userId, 'memory', id, input);
    if (prior?.id === current.baseId) return current;
    if (prior) conflict('The edit was saved, then the note changed again. Check its history.');
    if (agent && current.content && input.changes.markdown !== undefined)
      conflict('This note contains rich formatting. Ask the author to edit the text in SET.');
    let base: Note = current;
    if (current.baseId !== input.baseId) {
      const {
        rows: [v],
      } = await db.query(
        `SELECT result_snapshot AS data FROM knowledge_revisions
        WHERE space_id=$1 AND resource_id=$2 AND kind='memory' AND id=$3 AND result_snapshot->>'link_id'=$4`,
        [owner.spaceId, id, input.baseId, link],
      );
      if (!v) conflict('The source revision is unavailable. Reopen the note.');
      base = { title: v.data.title, markdown: v.data.markdown, ...v.data.details };
    }
    const next = reconcileNote(base, current, input.changes);
    if (
      !next.archived &&
      (current.archived || notePath(current) !== notePath(next)) &&
      (await occupiedPaths(link, db, id)).has(normalized(notePath(next)))
    )
      conflict('A note with that name already exists here. Change the name or folder.');
    if (next.archived) await db.query('DELETE FROM note_access WHERE link_id=$1 AND source_key=$2', [link, id]);
    return updateNote(db, link, id, next);
  }).then(notify(owner));
}

export async function updateNote(db: PoolClient, link: string, id: string, next: Note) {
  const {
    rows: [note],
  } = await db.query(
    `UPDATE memory_link_pages AS n
      SET title=$3, markdown=$4, revision=$5, note_details=$6, updated_at=clock_timestamp()
      WHERE link_id=$1 AND page_id=$2 RETURNING ${columns}`,
    [
      link,
      id,
      next.title,
      next.markdown,
      digest(next.markdown),
      noteDetails({
        title: next.title,
        markdown: next.markdown,
        folder: next.folder,
        tags: next.tags,
        template: next.template,
        archived: next.archived,
        content: next.content,
        aliases: next.aliases,
        frontmatter: next.frontmatter,
      }),
    ],
  );
  return unpack(note);
}

export async function agentAccess(owner: Owner, id: string) {
  const note = await readNote(owner, id);
  if (note.archived) notFound();
  const agents = await q(
    `SELECT a.id,coalesce(a.label,c.client_name,'Content API') AS name,
    CASE WHEN g.can_edit THEN 'edit' WHEN g.agent_id IS NOT NULL THEN 'read' ELSE 'none' END AS permission,
    a.policy='paused' AS paused
    FROM workspace_agents a LEFT JOIN mcp_clients c ON c.client_id=a.client_id
    JOIN memory_links l ON a.space_id=l.space_id AND a.user_id=l.user_id
    LEFT JOIN note_access g ON g.link_id=l.id AND g.source_key=$3 AND g.agent_id=a.id
    WHERE ${ownerWhere} AND a.revoked_at IS NULL ORDER BY name,a.id`,
    [...params(owner), id],
  );
  return { agents };
}
export const grant = z.enum(['read', 'edit', 'none']);
export function changeAccess(
  owner: Owner,
  id: string,
  agent: string,
  expected: z.infer<typeof grant>,
  permission: z.infer<typeof grant>,
) {
  return writeTransaction(async (db) => {
    const link = await library(db, owner);
    const note = await readNote(owner, id, undefined, db, true);
    if (note.archived) notFound();
    const {
      rows: [row],
    } = await db.query(
      `SELECT g.can_edit FROM workspace_agents a
      LEFT JOIN note_access g ON g.link_id=$4 AND g.source_key=$5 AND g.agent_id=a.id
      WHERE a.space_id=$1 AND a.user_id=$2 AND a.id=$3 AND a.revoked_at IS NULL
        AND (a.policy<>'paused' OR $6='none') FOR UPDATE OF a`,
      [...params(owner), agent, link, id, permission],
    );
    if (!row) conflict('This connection is unavailable. Check My access.', 404);
    const current = row.can_edit === null ? 'none' : row.can_edit ? 'edit' : 'read';
    if (current === permission) return { permission };
    if (current !== expected) conflict('Access changed. Review the latest settings.');
    if (permission === 'none')
      await db.query('DELETE FROM note_access WHERE link_id=$1 AND source_key=$2 AND agent_id=$3', [
        link,
        id,
        agent,
      ]);
    else
      await db.query(
        `INSERT INTO note_access VALUES($1,$2,$3,$4)
      ON CONFLICT(link_id,source_key,agent_id) DO UPDATE SET can_edit=excluded.can_edit`,
        [link, id, agent, permission === 'edit'],
      );
    return { permission };
  });
}
