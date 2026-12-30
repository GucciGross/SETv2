// Portable notes profile for a trusted backend. No storage, model or OAuth client.
import { connect } from './agent-workflow.mts';
import type { ToolInput, WorkspaceTools } from './set.mjs';

type Connection = Parameters<typeof connect>[0];
export const profile = {
  version: 'set.private-notes/1',
  discovery: '/api/v1/',
  tools: {
    deposit: ['get_agent_permissions', 'create_private_note'],
    search: ['get_agent_permissions', 'find_private_notes', 'read_private_note'],
    append: ['get_agent_permissions', 'read_private_note', 'edit_private_note'],
  },
} as const satisfies { version: string; discovery: string; tools: Record<string, readonly (keyof WorkspaceTools)[]> };

export class NoteScopeError extends Error {}

export type Append = Readonly<{
  version: typeof profile.version;
  origin: string;
  workspaceId: string;
  installationId: string;
  edit: Readonly<ToolInput<'edit_private_note'>>;
}>;

const uuid = (value: unknown) => typeof value === 'string' &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);

// The mode restricts this helper. Only SET's grant and per-note rules grant authority.
export async function privateNotes(connection: Connection, operation: keyof typeof profile.tools) {
  const origin = new URL(connection.origin).origin;
  const { workspaceId, installationId } = connection;
  if (!uuid(workspaceId) || !uuid(installationId) || !Object.hasOwn(profile.tools, operation))
    throw Error('Select a workspace, installation and supported note operation.');
  const client = await connect(connection, profile.tools[operation]);
  const response = await fetch(origin + profile.discovery, { redirect: 'error', credentials: 'omit', cache: 'no-store' });
  const api = response.ok && await response.json();
  if (!/^1\.(?:[2-9]|[1-9]\d+)\.\d+$/.test(api?.version) || api.tools !== '/api/v1/tools')
    throw Error('Expected SET Content API 1.2 or later in major version 1.');
  const scope = { version: profile.version, origin, workspaceId, installationId } as const;
  function requireMode(mode: typeof operation) {
    if (mode !== operation) throw Error('Open the required note operation first.');
  }
  return {
    async deposit(input: ToolInput<'create_private_note'>) {
      requireMode('deposit');
      const result = await client.tool('create_private_note', input);
      if (!uuid(result.noteId) || !uuid(result.baseId) || result.requestId !== input.requestId)
        throw Error('Unconfirmed deposit. Check the original request before retrying.');
      return { ...scope, noteId: result.noteId, baseId: result.baseId, requestId: result.requestId };
    },
    async search(query: string, offset = 0) {
      requireMode('search');
      if (!query.trim()) throw Error('Enter a search term.');
      return client.tool('find_private_notes', { query, offset });
    },
    async read(noteId: string) {
      if (operation === 'deposit') throw Error('A deposit does not authorize a read.');
      const note = await client.tool('read_private_note', { noteId });
      if (note.id !== noteId || !uuid(note.baseId) || typeof note.markdown !== 'string')
        throw Error('Unexpected note or missing revision.');
      return note;
    },
    // Save this exact command privately before dispatch. Do not prepare again on retry.
    async prepare(noteId: string, baseId: string, requestId: string, addition: string): Promise<Append> {
      requireMode('append');
      if (!uuid(requestId) || !addition.trim()) throw Error('Supply a new request UUID and nonempty text.');
      const note = await client.tool('read_private_note', { noteId });
      if (note.id !== noteId || !uuid(baseId) || note.baseId !== baseId || note.rich !== false ||
          typeof note.markdown !== 'string') throw Error('Review the current plain Markdown revision in SET.');
      const markdown = note.markdown + (note.markdown ? '\n\n' : '') + addition;
      if (markdown.length > 200000) throw Error('The resulting note exceeds 200000 characters.');
      return Object.freeze({ ...scope, edit: Object.freeze({ noteId, baseId, requestId, markdown }) });
    },
    async send(command: Append) {
      requireMode('append');
      if (command.version !== scope.version || command.origin !== origin ||
          command.workspaceId !== workspaceId || command.installationId !== installationId)
        throw new NoteScopeError('The saved edit belongs to a different SET connection or profile.');
      const { noteId, baseId, requestId, markdown } = command.edit;
      if (!uuid(noteId) || !uuid(baseId) || !uuid(requestId) || typeof markdown !== 'string' ||
          !markdown.trim() || markdown.length > 200000) throw Error('Invalid saved note command.');
      const saved = await client.tool('edit_private_note', { noteId, baseId, requestId, markdown });
      if (saved.id !== noteId || saved.requestId !== requestId || !uuid(saved.baseId) ||
          typeof saved.markdown !== 'string') throw Error('Unconfirmed edit. Reconcile the original request in SET.');
      return { ...scope, noteId, requestId, previousBaseId: baseId, baseId: saved.baseId,
        matchesProposal: saved.markdown === markdown };
    },
  };
}
