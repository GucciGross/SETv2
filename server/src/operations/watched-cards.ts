import { q } from '../db.js';
import { StudioError } from '../h5p/domain.js';
import { readCardSource, type SourceCards } from '../h5p/sourceCards.js';
import { questionLinks } from '../mcp/question-sources.js';
import { fail } from './core.js';
import { watchedSource } from './watched-page-change.js';

type Ref = SourceCards['source'];
type Draft = {
  id: string; title: string; published: boolean;
  origin: Ref & { revision: string };
  checked: string | null; pending: boolean;
};

// Only the member who opens the update gets Studio links. Do not include
// activity metadata in the watch, its stored diff, the agent or the mailbox.
export async function watchedCards(space: string, user: string, work: string, version: number, index: number, offset = 0) {
  const { ref, revisions } = await watchedSource(space, user, work, version, index);
  if (!revisions[1]) fail('Source unavailable.', 404);
  const [link] = await questionLinks(space, [ref], null);
  if (!link || 'unavailable' in link) fail('Refresh the update and check the current source.', 409);

  const size = 6;
  const candidates = await q<Draft>(
    `SELECT a.id,a.title,a.card_source AS origin,a.published_revision IS NOT NULL AS published,
       CASE WHEN a.published_revision IS NOT NULL THEN a.published_source_revision END AS checked,
       a.published_revision IS DISTINCT FROM a.draft_revision AS pending
     FROM h5p_activities a JOIN memberships m ON m.space_id=a.space_id AND m.user_id=$2
     WHERE a.space_id=$1 AND m.role IN ('editor','owner') AND NOT a.archived AND a.draft_revision>0
       AND a.card_source->>'kind'=$3 AND lower(a.card_source->>'id')=$4
     ORDER BY a.updated_at DESC,a.id LIMIT $5 OFFSET $6`,
    [space, user, ref.kind, ref.id.toLowerCase(), size + 1, offset]);
  // A file, its individual passages and a page are independent sources.
  // Reuse a single read for activities made from the same one.
  const checked = new Map<string, string | null>();
  const items = [];
  for (const { origin, checked: published, pending, ...activity } of candidates.slice(0, size)) {
    const { kind, id } = origin;
    const source: Ref = kind === 'page' ? { kind, id } :
      { kind, id, sourceId: origin.sourceId, chunkId: origin.chunkId };
    const key = JSON.stringify(source);
    if (!checked.has(key)) {
      try {
        const snapshot = await readCardSource(space, user, source);
        checked.set(key, snapshot.origin.revision);
      } catch (error) {
        if (!(error instanceof StudioError)) throw error;
        if (error.statusCode === 403) fail('Check your access to the source.', 403);
        if (error.statusCode !== 404 && error.statusCode !== 422) throw error;
        checked.set(key, null);
      }
    }
    const revision = checked.get(key);
    // A publication only covers that saved revision. A newly edited draft
    // still needs a check if its source differs from the original.
    if (revision !== (published ?? origin.revision) || (pending && revision !== origin.revision))
      items.push({ ...activity, unavailable: !revision });
  }
  return { items, more: candidates.length > size };
}
