import { z } from 'zod';
import { findSources } from '../issues/sources.js';
import { actor, checkAgent, fail, id, operation, type Ctx } from '../operations/core.js';
import { resultContract } from '../operations/contract.js';
import { prepareWrite, writeTransaction } from '../pages/history.js';
import { create, noteDetails, title, validText } from './model.js';
import { addNote, library, notesChanged, readNote, updateNote } from './service.js';

export const workspaceItem = z.strictObject({ kind: z.enum(['page', 'canvas', 'activity', 'issue']), id });
const target = workspaceItem.extend({ kind: z.enum(['note', 'page', 'canvas', 'activity', 'issue']) });
const data = z.strictObject({ noteId: id, requestId: id, baseId: id });
const links = data.extend({ target, action: z.enum(['add', 'remove']) });
const capture = create
  .pick({ requestId: true, tags: true, folder: true })
  .extend({ title, markdown: validText(200000) });

export function linkReads(name: string, args: unknown) {
  const lookup = name === 'find_private_notes';
  if (!lookup && name !== 'link_private_note') return;
  const value = args as { target?: unknown; linkedTo?: unknown };
  if (lookup && !value?.linkedTo) return;
  const to = target.safeParse(lookup ? value?.linkedTo : value?.target);
  const extra = to.success
    ? {
        page: 'read_page',
        canvas: 'read_canvas',
        activity: 'h5p_list_activities',
        issue: 'read_issue',
        note: '',
      }[to.data.kind]
    : '';
  return ['read_private_note', ...(extra ? [extra] : [])];
}

async function writer(c: Ctx, deposit: boolean) {
  const a = actor(c);
  if (!a) {
    if (!c.personal) fail('Use a personal session or an authorized installation.', 403);
    return;
  }
  const connection = await checkAgent(c, a.id, a.tokenId, a.tool, false, a.apiId);
  // A general-purpose, pre-existing write grant is not permission to put
  // notes into the sponsor's private library.
  if (deposit && !(a.apiId ? connection.api_tools : connection.allowed_tools)?.includes('create_private_note'))
    fail('The sponsor must explicitly enable create_private_note on this connection.', 403);
  return a.id;
}

async function deposit(c: Ctx, args: z.output<typeof capture>) {
  await writer(c, true);
  const input = create.parse(args);
  return writeTransaction(async (db) => {
    const link = await library(db, c, true);
    const prior = await prepareWrite(db, c.spaceId, c.userId, 'memory', null, input);
    const note = prior ? { id: prior.resource_id, baseId: prior.id } : await addNote(db, link, input);
    // No dynamic fields on replay. Creation conveys no read grant or
    // information about title collisions in the sponsor's library.
    return { noteId: note.id, baseId: note.baseId, requestId: input.requestId };
  }).then((receipt) => {
    notesChanged(c, receipt.noteId, receipt.baseId);
    return receipt;
  });
}

async function connect(c: Ctx, args: z.output<typeof links>) {
  const agent = await writer(c, false);
  const { target, action, noteId, requestId } = args;
  return writeTransaction(async (db) => {
    const link = await library(db, c);
    const source = await readNote(c, noteId, agent, db, true);
    const prior = await prepareWrite(db, c.spaceId, c.userId, 'memory', noteId, args);
    if (prior) return { ...args, baseId: prior.id };
    if (source.archived || source.baseId !== args.baseId)
      fail('The note changed. Read it again before changing links.');
    if (source.content) fail('This note has rich formatting. Edit the link in SET.');
    const key = target.kind + ':' + target.id;
    let markdown = source.markdown;
    if (action === 'remove') {
      // Limit removal to a single standalone final link. Never strip a
      // passage, a code example, or a block with unrelated formatting.
      const last = markdown.trimEnd().split('\n').at(-1)!;
      if (
        !last.startsWith('[[' + key + '|') ||
        !source.targets.includes(key) ||
        !/^\[\[[^|\]\n]+\|[^\[\]\n]+\]\]$/.test(last)
      )
        fail('Only a standalone link at the end can be removed here. Edit the passage in SET.');
      markdown = markdown.trimEnd().slice(0, -last.length).replace(/\n\n$/, '');
    } else {
      if (source.targets.includes(key)) fail('This note already has that link.');
      let label: string | undefined;
      if (target.kind === 'note') {
        if (target.id === noteId) fail('Choose another note.', 422);
        const dest = await readNote(c, target.id, agent, db);
        if (!dest.archived) label = dest.title;
      } else if (target.kind === 'issue') {
        const {
          rows: [row],
        } = await db.query("SELECT data->>'title' AS title FROM workspace_issues WHERE space_id=$1 AND id=$2", [
          c.spaceId,
          target.id,
        ]);
        label = row?.title;
      } else {
        label = (await findSources(c, target.kind, '', 0, target.id, db)).sources[0]?.title;
      }
      if (!label) fail('This link target is unavailable.', 404);
      const display =
        label
          .replace(/[\[\]|\r\n]/g, ' ')
          .trim()
          .slice(0, 180) || target.kind;
      markdown += (markdown ? '\n\n' : '') + '[[' + key + '|' + display + ']]';
      if (
        !validText(200000).safeParse(markdown).success ||
        !noteDetails({ ...source, markdown }).targets.includes(key)
      )
        fail('This note cannot accept another link. Check the text length and formatting.', 422);
    }
    const saved = await updateNote(db, link, noteId, { ...source, markdown });
    return { ...args, baseId: saved.baseId };
  }).then((receipt) => {
    notesChanged(c, receipt.noteId, receipt.baseId);
    return receipt;
  });
}

export const captureTools = [
  resultContract(
    operation(
      'create_private_note',
      'Deliver a new private note',
      'write',
      capture.shape,
      (args, c) => deposit(c, args),
      'Create a Markdown note for the sponsor. Explicitly enable this tool. Reuse requestId on retry. The receipt contains only IDs. Reading or editing requires a separate per-note grant.',
    ),
    data,
  ),
  resultContract(
    operation(
      'link_private_note',
      'Manage a link in a private note',
      'write',
      links.shape,
      (args, c) => connect(c, args),
      'Append an authorized reference to a plain Markdown note or remove a final standalone reference. Requires edit_private_note and both read grants. The target title becomes part of the note.',
    ),
    links,
  ),
];
