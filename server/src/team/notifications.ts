import { q } from '../db.js';
import { livePath } from '../learning/procedureScope.js';
import { dueProcedure } from '../learning/followups.js';
import { activeSpaceSql } from '../lib/cloud-access.js';

interface Notice {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  read: boolean;
  created_at: Date;
  space_id: string;
  space_name: string;
}

interface Reminder {
  path_id: string;
  title: string;
  due_date: string;
  done: number;
  total: number;
  space_id: string;
  space_name: string;
}

type InboxPage = { before?: string; unread: boolean };

function storedNotices(userId: string, scope: 'all' | { spaceId: string }, page?: InboxPage) {
  const all = scope === 'all';
  const personal = all || !!page;
  const params = all ? [userId] : [userId, scope.spaceId];
  if (page?.before) params.push(page.before);
  return q<Notice>(
      `SELECT n.*, s.name AS space_name FROM notifications n
       JOIN spaces s ON s.id = n.space_id
       JOIN memberships m ON m.space_id = n.space_id AND m.user_id = n.user_id
       WHERE n.user_id = $1::uuid ${all ? '' : 'AND n.space_id = $2::uuid'}
         AND ${activeSpaceSql('s.id')}
         AND (NOT (n.payload ? 'releaseId') OR (${personal} AND EXISTS (
           SELECT 1 FROM procedure_heads current_release
           JOIN settings flags ON flags.space_id=current_release.space_id AND flags.data @> '{"surfaces":{"paths":true}}'
           WHERE current_release.space_id=n.space_id AND current_release.release_id::text=n.payload->>'releaseId')))
         AND (NOT (n.payload ? 'procedureStage') OR EXISTS (
           SELECT 1 FROM procedure_enrollments e ${dueProcedure}
             AND h.space_id=n.space_id AND e.user_id=n.user_id AND e.release_id::text=n.payload->>'releaseId'
             AND due.stage=n.payload->>'procedureStage'))
         AND (n.type <> 'procedure_review' OR (${personal ? "m.role='owner'" : 'false'} AND EXISTS (
           SELECT 1 FROM procedure_proposals p WHERE p.space_id=n.space_id AND p.id::text=n.payload->>'proposalId'
             AND p.decided_at IS NULL)))
         ${page?.unread ? 'AND NOT n.read' : ''}
         ${page?.before ? `AND (n.created_at,n.id) < (SELECT created_at,id FROM notifications
           WHERE user_id=$1 AND space_id=$2 AND id=$3)` : ''}
       ORDER BY n.created_at DESC, n.id DESC LIMIT ${page ? 51 : all ? 50 : 25}`, params);
}

function notice(n: Notice) {
  return {
    id: n.id, type: n.type, payload: { ...n.payload, spaceId: n.space_id },
    spaceName: n.space_name, read: n.read, createdAt: n.created_at, synthesized: false,
  };
}

// The signed-in inbox gets live deadlines from the same agenda as Home.
// Connected agents still get the smaller, restricted feed below.
export async function inboxPage(userId: string, spaceId: string, page: InboxPage) {
  const rows = await storedNotices(userId, { spaceId }, page);
  return { notifications: rows.slice(0, 50).map(notice), next: rows.length > 50 ? rows[49].id : null };
}

/** Only the personal bell requests all spaces. A connected workspace scopes both queries. */
export async function notificationFeed(userId: string, scope: 'all' | { spaceId: string }) {
  const all = scope === 'all';
  const params = all ? [userId] : [userId, scope.spaceId];
  const [stored, dueSoon] = await Promise.all([
    storedNotices(userId, scope),
    q<Reminder>(
      `SELECT lp.id AS path_id, lp.title, lp.due_date::text AS due_date, lp.space_id, s.name AS space_name,
         jsonb_array_length(lp.items) AS total,
         (SELECT count(*)::int FROM path_progress pp
          WHERE pp.path_id = lp.id AND pp.user_id = $1::uuid AND pp.done) AS done
       FROM learning_paths lp
       JOIN spaces s ON s.id = lp.space_id
       JOIN memberships m ON m.space_id = lp.space_id AND m.user_id = $1::uuid
       WHERE lp.assignees ? ($1::uuid::text) ${all ? '' : 'AND lp.space_id = $2::uuid'}
         AND ${activeSpaceSql('s.id')}
         AND ${livePath} AND lp.due_date BETWEEN current_date AND current_date + 7
       ORDER BY lp.due_date, lp.id`,
      params
    ),
  ]);
  return {
    notifications: [
      ...stored.map(notice),
      ...dueSoon.filter(d => d.done < d.total).map(d => ({
        id: `due-${d.path_id}`, type: 'due_soon',
        payload: { pathId: d.path_id, title: d.title, dueDate: d.due_date, done: d.done, total: d.total, spaceId: d.space_id },
        spaceName: d.space_name, read: true, createdAt: d.due_date, synthesized: true,
      })),
    ],
    unread: stored.filter(n => !n.read).length,
  };
}
