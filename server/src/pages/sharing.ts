import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { one, q } from '../db.js';
import { ContentError } from '../learning/editions.js';
import { recordActivity } from '../team/activity.js';

export const linkRequest = z.object({ requestId: z.string().uuid().optional() }).strict();

type Link = { id: string; token: string; created_at: Date };
export const pageLinks = (spaceId: string, page: string) => q<Link & {
  revoked_at: Date | null; view_count: number; last_viewed_at: Date | null;
}>(
  `SELECT id, token, created_at, revoked_at, view_count, last_viewed_at
     FROM share_links WHERE space_id=$1 AND page_id=$2 ORDER BY created_at DESC, id`, [spaceId, page]);

// Authorization belongs to the caller on every attempt, including replays.
// Bind a request to one page across the personal app and agent transports.
export async function createPageLink(space: string, user: string, page: string, requestId?: string, via?: 'mcp') {
  const link = await one<Link>(
    `INSERT INTO share_links (space_id, page_id, token, created_by, request_id)
     SELECT space_id, id, $3, $4, $5 FROM pages WHERE id=$2 AND space_id=$1 AND deleted_at IS NULL
     ON CONFLICT (space_id,created_by,request_id) WHERE request_id IS NOT NULL DO NOTHING
     RETURNING id, token, created_at`, [space, page, randomBytes(18).toString('base64url'), user, requestId ?? null]);
  if (!link) {
    if (requestId) {
      const prior = await one<Link & { page_id: string; revoked_at: Date | null; deleted_at: Date | null }>(
        `SELECT s.id, s.page_id, s.token, s.created_at, s.revoked_at, p.deleted_at
           FROM share_links s JOIN pages p ON p.id=s.page_id AND p.space_id=s.space_id
          WHERE s.space_id=$1 AND s.created_by=$2 AND s.request_id=$3`, [space, user, requestId]);
      if (prior && prior.page_id !== page) throw new ContentError(409, 'This sharing request belongs to another page.');
      if (prior?.revoked_at) throw new ContentError(409, 'This link was revoked. Create a new link to share again.');
      if (prior && !prior.deleted_at) return { id: prior.id, token: prior.token, created_at: prior.created_at };
    }
    throw new ContentError(404, 'Page unavailable.');
  }
  const source = await one<{ title: string }>('SELECT title FROM pages WHERE id=$1 AND space_id=$2', [page, space]);
  void recordActivity(space, user, 'share_created', { pageId: page, title: source?.title ?? '', ...(via && { via }) });
  return link;
}
