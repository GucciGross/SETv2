// Compile only. No calls or credentials.
import type { contentClient } from '../../examples/content/set.mjs';
import { resumeIssues } from '../../examples/content/connected.mjs';
declare const client: ReturnType<typeof contentClient>;
const note = await client.tool('read_private_note', { noteId: 'id' });
await client.tool('edit_private_note', {
  noteId: note.id,
  baseId: note.baseId,
  markdown: note.markdown,
  requestId: 'id',
});
await client.tool('create_private_note', { requestId: 'id', title: 'Survey', markdown: 'Frost on Monday' });
await client.tool('preview_canvas_patch', {
  version: 0,
  patch: { frames: [{ id: 'id', x: 0, y: 0, width: 800, title: 'Intake', notes: '' }] },
});
await resumeIssues(client, undefined, async (events) => {
  for (const e of events) e.eventId.toUpperCase();
});
const observation = await client.tool('recall_observations', { sourceKind: 'page', scope: 'workspace' });
observation.observations[0].data?.releaseId?.toUpperCase();
await client.tool('get_agent_permissions');
await client.tool('custom_legacy_tool', { extension: true });
// @ts-expect-error Revisions are mandatory.
await client.tool('edit_private_note', { noteId: 'id', markdown: 'Edit', requestId: 'id' });
// @ts-expect-error Incomplete frame.
await client.tool('preview_canvas_patch', { version: 0, patch: { frames: [{ id: 'id', title: 'Frame' }] } });
// @ts-expect-error Status and priority are different fields.
await client.tool('update_issue', { version: 1, issueId: 'id', requestId: 'id', changes: { state: 'urgent' } });
// @ts-expect-error An agent cannot invent a scope.
await client.tool('recall_observations', { scope: 'everyone' });
// @ts-expect-error Do not assume authority for the source text.
note.approved;
