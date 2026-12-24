import type { PoolClient } from 'pg';
import { z } from 'zod';
import { ContentError } from './editions.js';

const uuid = z.string().uuid().toLowerCase();
const entry = z.object({
  userId: uuid, version: uuid, learner: z.boolean(), report: z.boolean(), assign: z.boolean(),
}).strict().refine(m => m.learner || m.report || m.assign);
const update = z.union([
  z.object({ id: uuid, revision: uuid, remove: z.literal(true) }).strict(),
  z.object({
    id: uuid, revision: uuid.optional(), name: z.string().trim().min(1).max(80),
    members: z.array(entry).refine(rows => new Set(rows.map(m => m.userId)).size === rows.length),
  }).strict(),
]);

// Owners select live memberships, never an email address or an old identity.
// A role change or suspension invalidates the old grant until it is granted again.
export async function groupDirectory(db: PoolClient, space: string) {
  const { rows: members } = await db.query(
    `SELECT m.user_id AS "userId", m.membership_version AS version, m.role, u.name
       FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.space_id=$1
       ORDER BY lower(u.name),m.user_id`, [space]);
  const { rows: groups } = await db.query(
    `SELECT g.id,g.name,g.revision,COALESCE((SELECT jsonb_agg(jsonb_build_object(
       'userId',a.user_id,'learner',a.learner,'report',a.report,'assign',a.assign) ORDER BY a.user_id)
       FROM procedure_group_members a JOIN memberships m USING(space_id,user_id,membership_version)
       WHERE a.space_id=g.space_id AND a.group_id=g.id),'[]') AS members
     FROM procedure_groups g WHERE g.space_id=$1 ORDER BY lower(g.name),g.id`, [space]);
  return { members, groups };
}

export async function saveGroup(db: PoolClient, space: string, actor: string, input: unknown) {
  const body = update.parse(input);
  const key = [space, body.id];
  const { rows: [old] } = await db.query(
    'SELECT revision FROM procedure_groups WHERE space_id=$1 AND id=$2 FOR UPDATE', key);
  if (old?.revision !== body.revision)
    throw new ContentError(409, 'This group changed. Refresh the group list before saving.');
  if ('remove' in body) {
    await db.query('DELETE FROM procedure_groups WHERE space_id=$1 AND id=$2', key);
  } else {
    const { rows } = await db.query(
      `SELECT user_id,role,membership_version FROM memberships WHERE space_id=$1
       AND user_id=ANY($2::uuid[]) ORDER BY user_id FOR SHARE`, [space, body.members.map(m => m.userId)]);
    const active = new Map(rows.map(m => [m.user_id, m]));
    for (const member of body.members) {
      const current = active.get(member.userId);
      if (!current || current.membership_version !== member.version)
        throw new ContentError(409, 'Membership changed. Refresh before choosing members.');
      if ((member.report || member.assign) && current.role !== 'viewer')
        throw new ContentError(400, 'Choose a viewer for group management. Editors already have workspace reports.');
    }
    if (old) {
      await db.query('UPDATE procedure_groups SET name=$3,revision=gen_random_uuid() WHERE space_id=$1 AND id=$2',
        [...key, body.name]);
      await db.query('DELETE FROM procedure_group_members WHERE space_id=$1 AND group_id=$2', key);
    } else {
      await db.query('INSERT INTO procedure_groups(space_id,id,name) VALUES($1,$2,$3)', [...key, body.name]);
    }
    await db.query(
      `INSERT INTO procedure_group_members(space_id,group_id,user_id,membership_version,learner,report,assign)
       SELECT $1,$2,"userId",version,learner,report,assign FROM jsonb_to_recordset($3::jsonb)
       AS m("userId" uuid,version uuid,learner boolean,report boolean,assign boolean)`,
      [...key, JSON.stringify(body.members)]);
  }
  await db.query("INSERT INTO activities(space_id,user_id,type,payload) VALUES($1,$2,'procedure_group_changed',$3)",
    [space, actor, { groupId: body.id, removed: 'remove' in body }]);
  return { id: body.id };
}

type Group = { id: string; name: string; report: boolean; assign: boolean };
export interface GroupScope {
  groups: Group[];
  report: Map<string, string[]>;
  assign: Map<string, string[]>;
}

// Only grants issued to the current membership count. Lock group definitions
// on writes so a concurrent owner change cannot escape the assignment check.
export async function groupScope(db: PoolClient, space: string, user: string, owner: boolean, write: boolean) {
  const { rows } = await db.query<Group & { ids: string[] }>(
    `SELECT g.id,g.name,$3 OR a.report AS report,$3 OR a.assign AS assign,
       ARRAY(SELECT x.user_id FROM procedure_group_members x
         JOIN memberships m USING(space_id,user_id,membership_version)
         WHERE x.space_id=g.space_id AND x.group_id=g.id AND x.learner) AS ids
     FROM procedure_groups g LEFT JOIN (
       SELECT p.* FROM procedure_group_members p JOIN memberships m USING(space_id,user_id,membership_version)
       WHERE p.space_id=$1 AND p.user_id=$2 AND m.role='viewer' AND (p.report OR p.assign)
     ) a ON a.space_id=g.space_id AND a.group_id=g.id
     WHERE g.space_id=$1 AND ($3 OR a.user_id IS NOT NULL)
     ORDER BY lower(g.name),g.id ${write ? 'FOR SHARE OF g' : ''}`, [space, user, owner]);
  if (!owner && !rows.length) throw new ContentError(403, 'Group follow-up access required.');
  const scope: GroupScope = { groups: [], report: new Map(), assign: new Map() };
  for (const { ids, ...group } of rows) {
    scope.groups.push(group);
    for (const kind of ['report', 'assign'] as const) {
      if (!group[kind]) continue;
      const assignments = scope[kind];
      for (const id of ids) {
        if (!assignments.has(id)) assignments.set(id, []);
        assignments.get(id)!.push(group.id);
      }
    }
  }
  return scope;
}
