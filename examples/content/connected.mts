// Run from a trusted application backend with a scoped installation.
import type { contentClient, ToolInput, ToolResult } from './set.mjs';

type Client = ReturnType<typeof contentClient>;
type Patch = ToolInput<'preview_canvas_patch'>;
type Changes = ToolResult<'sync_surface_changes'>;

/** Return exact evidence only when the approved release is still current. */
export async function approvedEvidence(client: Client, pageId: string, releaseId: string, quote: string) {
  const source = await client.tool('observation_source', { sourceKind: 'page', sourceId: pageId });
  if (
    source.sourceKind !== 'page' ||
    source.sourceId !== pageId ||
    !source.releaseId ||
    source.releaseId !== releaseId ||
    !source.revision ||
    !quote.trim() ||
    !source.markdown.includes(quote)
  )
    throw Error('Open the current approved procedure and select a passage again.');
  return {
    sourceId: pageId,
    sourceKind: 'page' as const,
    revision: source.revision,
    releaseId,
    evidence: quote,
  };
}

/** Example proposal. Choose coordinates and a new ID once. Keep the returned proposal unchanged for review. */
export async function previewPageCard(client: Client, pageId: string, id: string, x: number, y: number) {
  const { version } = await client.tool('read_canvas');
  const proposal: Patch = {
    version,
    patch: { objects: [{ id, kind: 'page', pageId, x, y, width: 240, height: 104 }] },
  };
  const preview = await client.tool('preview_canvas_patch', proposal);
  return { proposal, preview };
}

/** Persist requestId with the proposal before calling. Retry that exact request on a lost response. */
export async function applyReviewedCard(
  client: Client,
  review: Awaited<ReturnType<typeof previewPageCard>>,
  requestId: string,
) {
  return client.tool('apply_canvas_patch', { ...review.proposal, preview: review.preview.preview, requestId });
}

/** Run on connection and on set://changes. The caller commits applied event IDs
 *  and cursor in a single transaction. If refresh is true, reload current source
 *  status even for an empty page. Scope state by server, workspace, installation
 *  and stream. On access loss discard that local view and reauthorize. */
export async function resumeIssues(
  client: Client,
  cursor: string | undefined,
  commit: (events: Changes['events'], cursor: string, refresh: boolean) => Promise<void>,
) {
  for (;;) {
    const page = await client.tool('sync_surface_changes', { stream: 'issues', cursor });
    await commit(page.events, page.cursor, page.refresh);
    if (!page.more) return page.cursor;
    cursor = page.cursor;
  }
}
