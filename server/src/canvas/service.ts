import { hasGrant } from '../spaces/permissions.js';
import { one } from '../db.js';
import { bus } from '../lib/events.js';
import { getRole } from '../lib/http.js';
import { getSurfaces } from '../surfaces.js';
import { recordActivity } from '../team/activity.js';
import { canvasWrite, references, type Canvas } from './model.js';

type Actor = { spaceId: string; userId: string; interactive?: boolean };
export class CanvasError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// Re-check current membership for both HTTP sessions and delegated grants.
async function authorize({ userId, spaceId, interactive }: Actor, write: boolean) {
  const role = await getRole(userId, spaceId);
  if (!role) throw new CanvasError(404, 'Workspace not found.');
  if (write && role !== 'owner' && role !== 'editor' && !(interactive && await hasGrant(spaceId, userId, 'canvas'))) throw new CanvasError(403, 'Canvas requires editor access.');
  if ((await getSurfaces(spaceId)).canvas !== true)
    throw new CanvasError(403, 'An owner can enable Canvas in Settings under Work surfaces.');
}

export async function readCanvas(actor: Actor): Promise<Canvas> {
  await authorize(actor, false);
  return await one<Canvas>('SELECT version, board FROM workspace_canvases WHERE space_id=$1', [actor.spaceId])
    ?? { version: 0, board: { format: 1, objects: [], links: [], frames: [] } };
}

export async function saveCanvas(actor: Actor, input: unknown) {
  await authorize(actor, true);
  const parsed = canvasWrite.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new CanvasError(422, issue.code === 'custom' && !issue.path.length
      ? issue.message : 'Check the canvas field ' + (issue.path.join('.') || 'board') + '.');
  }
  const { board, version } = parsed.data;
  const { spaceId, userId } = actor;
  const json = JSON.stringify(board);
  if (Buffer.byteLength(json) > 1024 * 1024) throw new CanvasError(413, 'Canvas data exceeds 1 MiB.');

  const { pages, images, activities } = references(board);
  const valid = await one(`SELECT
    (SELECT count(*) FROM pages WHERE space_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL AND NOT is_template) = cardinality($2)
    AND (SELECT count(*) FROM files WHERE space_id=$1 AND id=ANY($3::uuid[]) AND pending_until IS NULL AND mime IN
      ('image/png','image/jpeg','image/webp','image/gif','image/avif')) = cardinality($3)
    AND (SELECT count(*) FROM h5p_activities WHERE space_id=$1 AND id=ANY($4::uuid[])
      AND published_revision IS NOT NULL AND NOT archived) = cardinality($4) AS ok`, [spaceId, pages, images, activities]);
  if (!valid?.ok) throw new CanvasError(422, 'Use available pages, images and published activities in this workspace.');

  // Insert and update are separate so a nonzero version can never recreate a
  // missing board. One writer wins. An exact retry has no additional effects.
  const saved = version === 0
    ? await one(`INSERT INTO workspace_canvases (space_id, board, updated_by, version)
        VALUES ($1, $2, $3, 1) ON CONFLICT DO NOTHING RETURNING version`, [spaceId, json, userId])
    : await one(`UPDATE workspace_canvases SET board=$2, updated_by=$3, version=version+1, updated_at=now()
        WHERE space_id=$1 AND version=$4 RETURNING version`, [spaceId, json, userId, version]);
  if (!saved) {
    const replay = await one(`SELECT version FROM workspace_canvases
      WHERE space_id=$1 AND version=$2 AND board=$3::jsonb AND updated_by=$4`, [spaceId, version + 1, json, userId]);
    if (replay) return { version: replay.version };
    throw new CanvasError(409, 'The workspace canvas changed. Review the latest version before saving.');
  }
  const receipt = { version: saved.version };
  bus.publish({ spaceId, type: 'canvas_updated', payload: receipt });
  void recordActivity(spaceId, userId, 'canvas_updated', receipt);
  return receipt;
}
