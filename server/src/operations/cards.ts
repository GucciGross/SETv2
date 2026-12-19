import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { operation, fail, id, type Ctx } from './core.js';
import { report } from './training.js';
import { readWork } from './work.js';
import { getSurfaces } from '../surfaces.js';

const text = z.string().trim().min(1).max(1800);
const short = text.max(130);
export const card = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('work'), id }).strict(),
  z
    .object({ kind: z.literal('training_report'), ruleId: id.optional(), department: short.optional() })
    .strict(),
  z
    .object({
      kind: z.literal('resource'),
      type: z.enum(['page', 'source', 'row', 'database', 'notebook', 'training', 'file', 'media']),
      id,
    })
    .strict(),
  z
    .object({
      kind: z.literal('summary'),
      title: short,
      body: text,
      fields: z
        .array(z.object({ label: short, value: text.max(300) }).strict())
        .max(8)
        .default([]),
      pageId: id.optional(),
    })
    .strict(),
]);
export type Card = z.infer<typeof card>;
export type View = {
  title: string;
  body: string;
  fields: string[];
  path: string;
  work?: { id: string; version: number; buttons: string[] };
};
const cut = (s: string, n: number) =>
  s.length > n
    ? Array.from(s.slice(0, n - 1))
        .join('')
        .replace(/[\uD800-\uDBFF]$/, '') + '…'
    : s;
const clean = (s: string) => s.replace(/[\x00-\x08\x0b-\x1f\u202a-\u202e\u2066-\u2069]/g, ' ');
const verbs: Record<string, string> = {
  approve: 'Approve',
  reject: 'Reject',
  accept: 'Accept',
  decline: 'Decline',
  complete: 'Complete',
};
const literal = (s: string) => ({ type: 'plain_text', text: clean(s) || '—', emoji: false });
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export function formatCard(v: View, remote?: string) {
  const title = cut(clean(v.title), 140),
    body = cut(clean(v.body), 2800),
    fields = v.fields.slice(0, 10).map((f) => cut(clean(f), 450));
  const url = remote ? remote + '/#' + (v.work ? 'work/'+v.work.id : v.path.split('/').slice(4).join('/')) :
    config.appUrl?.startsWith('https://') ? new URL(config.appUrl).origin + v.path : undefined;
  const plain = [title, body, ...fields].join('\n');
  const blocks: unknown[] = [
    { type: 'header', text: literal(title) },
    { type: 'section', text: literal(body) },
  ];
  if (fields.length) blocks.push({ type: 'section', fields: fields.map(literal) });
  const elements: any[] = [];
  if (url) elements.push({ type: 'button', text: literal('Open in SET'), action_id: 'set_open', url });
  for (const verb of v.work?.buttons ?? []) {
    elements.push({
      type: 'button',
      action_id: 'set_' + verb,
      text: literal(verbs[verb]),
      value: v.work!.id + ':' + v.work!.version,
      ...(['approve', 'reject', 'complete'].includes(verb)
        ? {
            confirm: {
              title: literal(verbs[verb] + ' this request?'),
              text: literal(cut(body, 280)),
              confirm: literal(verbs[verb]),
              deny: literal('Cancel'),
            },
          }
        : {}),
    });
  }
  if (elements.length) blocks.push({ type: 'actions', elements });
  return {
    title,
    body,
    fields,
    path: v.path,
    url,
    slack: {
      text: escape(cut(plain, 3500)),
      mrkdwn: false,
      unfurl_links: false,
      unfurl_media: false,
      blocks,
    },
    ios: { title, body, fields, path: v.path },
    html:
      '<article><h2>' +
      escape(title) +
      '</h2><pre>' +
      escape([body, ...fields].join('\n')) +
      '</pre></article>',
    teams: {
      type: 'AdaptiveCard',
      version: '1.4',
      body: [title, body, ...fields].map((text) => ({ type: 'TextBlock', text: escape(text), wrap: true })),
    },
    discord: { content: cut(plain, 1900), allowed_mentions: { parse: [] } },
  };
}
export async function view(c: Ctx, d: Card): Promise<View> {
  const base = '/app/space/' + c.spaceId;
  if (d.kind === 'work') {
    const w = await readWork(c, d.id);
    const mine = w.recipient === c.userId && !w.agent;
    const pending = w.state === 'pending' && mine;
    const approval = w.kind === 'approval';
    const a = w.detail.arguments;
    const action = approval ? w.detail.tool.replaceAll('_', ' ') : 'Handoff';
    const fields = ['Version ' + w.version, 'Due ' + w.due_at.toISOString()];
    let detail: string = w.detail.instructions ?? '';
    if (approval) {
      if (a.documentId) {
        const p = await one('SELECT title FROM pages WHERE space_id=$1 AND id=$2 AND deleted_at IS NULL', [
          c.spaceId,
          a.documentId,
        ]);
        fields.push('Page · ' + (p?.title ?? 'Unavailable'), 'Document ID · ' + a.documentId);
        detail = a.versionId
          ? 'Restore the Markdown before edit ' + a.versionId + ' at revision ' + a.revision
          : 'Replace the full text at revision ' +
            a.body.revision +
            ' with\n' +
            (a.body.markdown || '[empty document]');
      } else if (a.pathId) {
        const p = await one('SELECT title FROM learning_paths WHERE space_id=$1 AND id=$2', [
          c.spaceId,
          a.pathId,
        ]);
        fields.push('Course · ' + (p?.title ?? 'Unavailable'), 'Path ID · ' + a.pathId);
        if (a.editionId) {
          const users = await q(
            'SELECT u.name,u.id FROM users u JOIN memberships m ON m.user_id=u.id WHERE m.space_id=$1 AND u.id=ANY($2::uuid[])',
            [c.spaceId, a.body.assignees],
          );
          detail =
            'Assign edition ' +
            a.editionId +
            ' to\n' +
            a.body.assignees
              .map((uid: string) => (users.find((u) => u.id === uid)?.name || 'Unavailable') + ' · ' + uid)
              .join('\n');
        } else detail = 'Publish the reviewed lesson snapshot with digest ' + a.body.digest;
      } else if (a.edits)
        detail = a.edits
          .map(
            (x: any) =>
              'Replace ' +
              x.documentId +
              ' at revision ' +
              x.revision +
              ' with\n' +
              (x.markdown || '[empty document]'),
          )
          .join('\n\n');
      else detail = 'Remind incomplete learners enrolled under rule ' + a.ruleId + '.';
    }
    if (w.creator) {
      const source = await one(
        "SELECT coalesce(a.label,cl.client_name,'Agent') label FROM workspace_agents a LEFT JOIN mcp_clients cl USING(client_id) WHERE a.id=$1 AND a.space_id=$2",
        [w.creator, c.spaceId],
      );
      fields.push('Requested by · ' + (source?.label || 'Agent'));
    }
    // Never approve an edit from an incomplete preview.
    const buttons = approval
      ? pending && +w.due_at > Date.now()
        ? detail.length <= 1550
          ? ['approve', 'reject']
          : ['reject']
        : []
      : pending
        ? ['accept', 'decline']
        : mine && ['accepted', 'running'].includes(w.state)
          ? ['complete']
          : [];
    return {
      title: w.summary,
      body:
        action +
        ' · ' +
        w.state +
        '\n' +
        cut(detail, 1550) +
        (detail.length > 1550 ? '\nOpen SET to review the full request.' : ''),
      fields,
      path: base + '/settings?tab=mcp',
      work: { id: w.id, version: w.version, buttons },
    };
  }
  if (d.kind === 'training_report') {
    const r = await report(c, { ...d, offset: 0 });
    return trainingCard(r, base);
  }
  if (d.kind === 'summary') {
    if (
      d.pageId &&
      !(await one('SELECT id FROM pages WHERE id=$1 AND space_id=$2 AND deleted_at IS NULL', [
        d.pageId,
        c.spaceId,
      ]))
    )
      fail('Source unavailable.', 404);
    return {
      title: d.title,
      body: d.body,
      fields: ['Agent summary', ...d.fields.map((x) => x.label + '\n' + x.value)],
      path: base + (d.pageId ? '/page/' + d.pageId : ''),
    };
  }
  if (d.type === 'training' && !(await getSurfaces(c.spaceId)).paths) fail('Learning Paths disabled.', 403);
  const row = await one(
    'SELECT title,left(body,1800) body,locator,revision,parent_id FROM intelligence_documents WHERE space_id=$1 AND kind=$2 AND id=$3',
    [c.spaceId, d.type, d.id],
  );
  if (!row) fail('Resource unavailable.', 404);
  const path =
    d.type === 'page'
      ? '/page/' + d.id
      : d.type === 'training'
        ? '/paths'
        : d.type === 'notebook' || d.type === 'source'
          ? '/notebooks'
          : '';
  return {
    title: row.title || 'Untitled',
    body: row.body || row.locator || d.type,
    fields: [d.type, 'Revision ' + row.revision],
    path: base + path,
  };
}
export const presentation = operation(
  'render_workspace_card',
  'Render a SET resource, report, handoff or agent summary without sending it',
  'read',
  { card },
  async (a, c) => formatCard(await view(c, a.card)),
  'Returns ready-to-send Slack blocks, Teams, Discord, iOS, printable HTML and JSON. Use share_to_slack for verified interactions.',
);

export function trainingCard(r: Awaited<ReturnType<typeof report>>, base: string, offset = 0): View {
  return {
    title: 'Training progress',
    body:
      r.completed +
      ' of ' +
      r.total +
      ' complete · ' +
      r.overdue +
      ' overdue' +
      (r.total > 10
        ? ' · Showing ' + (offset + 1) + '–' + (offset + Math.min(r.assignments.length, 10))
        : ''),
    fields: r.assignments
      .slice(0, 10)
      .map(
        (x) =>
          x.name +
          ' · ' +
          x.title +
          '\n' +
          (x.completed ? 'Completed' : x.overdue ? 'Overdue' : 'Assigned') +
          (x.score !== null ? ' · ' + x.score + '%' : ''),
      ),
    path: base + '/paths',
  };
}
