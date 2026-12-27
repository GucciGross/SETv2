import { Fragment, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import MergeReview from '../components/MergeReview';
import { AgentReview } from '../components/RevisionComparison';
import { useApiResource } from '../lib/useApiResource';
import { api } from '../lib/api';
import {
  Activity as ActivityIcon, FileText, MessageSquare, BookOpen, Boxes, GraduationCap, UserPlus,
  Share2, Ban, Scissors, Download, ClipboardList, RotateCcw, Shield, Copy, Coins,
} from 'lucide-react';

type ActivityItem = {
  id: string; type: string; created_at: string; actor_name: string; payload: Record<string, any>;
};

const ICONS: Record<string, typeof ActivityIcon> = {
  page_created: FileText,
  page_updated: FileText,
  agent_edit: FileText,
  page_restored: RotateCcw,
  comment: MessageSquare,
  mention: MessageSquare,
  assigned: GraduationCap,
  source_added: BookOpen,
  member_joined: UserPlus,
  member_suspended: Shield, member_restored: Shield, member_removed: Shield, ownership_transferred: Shield,
  member_role_changed: Shield,
  workspace_access_changed: Shield,
  member_reset_sent: Shield,
  comment_moderated: MessageSquare,
  surfaces_changed: Boxes,
  model_added: Boxes,
  share_created: Share2,
  share_revoked: Ban,
  web_clipped: Scissors,
  gradebook_exported: ClipboardList,
  path_cloned: Copy,
  roster_imported: UserPlus,
  credits_purchased: Coins,
  credits_granted: Coins,
};

const FILTERS: [string, string][] = [
  ['' , 'All events'],
  ['agent_edit', 'Agent edits'],
  ['page_created', 'Pages created'],
  ['page_restored', 'Restores'],
  ['comment', 'Comments'],
  ['assigned', 'Assignments'],
  ['source_added', 'Sources'],
  ['web_clipped', 'Web clips'],
  ['member_joined', 'Members invited'],
  ['member_role_changed', 'Base role changes'],
  ['workspace_access_changed', 'Workspace access'],
  ['member_reset_sent', 'Reset emails'],
  ['comment_moderated', 'Comment moderation'],
  ['surfaces_changed', 'Learning tools'],
  ['share_created', 'Links published'],
  ['share_revoked', 'Links revoked'],
  ['gradebook_exported', 'Gradebook exports'],
];

function describe(a: ActivityItem): string {
  const p = a.payload ?? {};
  switch (a.type) {
    case 'training_imported': return `imported a learning path with ${p.lessons} ${p.lessons === 1 ? 'lesson' : 'lessons'}`;
    case 'page_created': return `created the page "${p.title}"`;
    case 'page_merge': return `${p.state} a merge of ${p.count} pages into “${p.title}”${p.proposedBy ? ' proposed by ' + p.proposedBy : ''}`;
    case 'agent_edit':
    case 'page_updated': return `updated "${p.title}"`;
    case 'page_restored': return `restored an older version of "${p.title ?? 'a page'}"`;
    case 'comment': return `commented on "${p.pageTitle}"`;
    case 'assigned': return `assigned ${p.assignees} member${p.assignees === 1 ? '' : 's'} to "${p.title}"${p.dueDate ? ` (due ${String(p.dueDate).slice(0, 10)})` : ''}`;
    case 'source_added': return `added ${p.count} source${p.count === 1 ? '' : 's'} to a notebook${p.names?.length ? `: ${p.names.join(', ')}` : ''}`;
    case 'member_joined': return `invited ${p.email} as ${p.role}`;
    case 'member_suspended': return 'suspended ' + (p.email ?? p.userId);
    case 'member_restored': return 'restored access for ' + (p.email ?? p.userId);
    case 'member_removed': return 'removed ' + (p.email ?? p.userId);
    case 'ownership_transferred': return 'transferred ownership to ' + (p.email ?? p.userId);
    case 'workspace_access_changed': return p.membersChanged
      ? `updated workspace access and changed ${p.membersChanged} member assignment${p.membersChanged === 1 ? '' : 's'}`
      : 'updated workspace roles or defaults';
    case 'member_reset_sent': return 'sent a password reset email to a workspace member';
    case 'comment_moderated': return 'removed a comment';
    case 'surfaces_changed': return 'changed which learning tools are available';
    case 'member_role_changed': return `changed ${p.email}'s role to ${p.role}`;
    case 'model_added': return `added a 3D model "${p.name}"`;
    case 'share_created': return `published "${p.title}" to a public link`;
    case 'share_revoked': return `revoked the public link for "${p.title}"`;
    case 'web_clipped': return `clipped "${p.title}" from the web`;
    case 'gradebook_exported': return `exported the gradebook (${p.members} members, ${p.decks} quizzes, ${p.paths} paths)`;
    case 'path_cloned': return `cloned the learning path "${p.title}"`;
    case 'roster_imported': return `imported a roster (${p.added} added, ${p.invited} invited, ${p.already ?? 0} already members)`;
    case 'credits_purchased': return `bought $${(p.amountCents / 100).toFixed(0)} of SET Cloud credit`;
    case 'credits_granted': return `granted $${(p.amountCents / 100).toFixed(2)} of SET Cloud credit`;
    default: return a.type.replaceAll('_', ' ');
  }
}

export default function ActivityView() {
  const { spaceId } = useParams();
  return spaceId ? <Activity key={spaceId} spaceId={spaceId} /> : null;
}

function Activity({ spaceId }: { spaceId: string }) {
  const [params, setParams] = useSearchParams();
  const type = FILTERS.find(([id]) => id === params.get('type'))?.[0] ?? '';
  const [downloading, setDownloading] = useState(false);
  const [failed, setFailed] = useState(false);
  const path = '/spaces/' + spaceId + '/activity';
  const { data, error, reload } = useApiResource<{ activities: ActivityItem[] }>(path + '?limit=100' + (type ? '&type=' + type : ''));
  const items = data?.activities;
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
  const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

  async function exportCsv() {
    if (downloading) return;
    setDownloading(true);
    setFailed(false);
    try {
      const res = await api.raw(path + '.csv' + (type ? '?type=' + type : ''));
      if (!res.ok) throw Error();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await res.blob());
      a.download = type ? 'activity-' + type + '.csv' : 'activity.csv';
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch { setFailed(true); }
    finally { setDownloading(false); }
  }

  return <div className="set-view !max-w-[64rem]">
    <h1 className="set-display mb-5 text-4xl sm:text-[2.625rem]">Activity</h1>
    <MergeReview spaceId={spaceId} onChange={reload} />
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <select aria-label="Filter activity" className="set-input min-h-11 min-w-0 flex-1 text-sm sm:max-w-xs"
        disabled={downloading} value={type} onChange={e => {
          const next = new URLSearchParams(params);
          if (e.target.value) next.set('type', e.target.value); else next.delete('type');
          setFailed(false);
          setParams(next, { replace: true });
        }}>
        {FILTERS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
      <button className="set-btn ml-auto inline-flex min-h-11 items-center gap-1.5 text-sm"
        onClick={exportCsv} disabled={downloading} aria-label="Export CSV">
        <Download size={15} aria-hidden />
        {downloading ? 'Exporting…' : <span><span className="max-sm:sr-only">Export </span>CSV</span>}
      </button>
    </div>
    {failed && <p className="mb-2 text-sm text-set-err" role="alert">Couldn’t download the CSV. Try exporting again.</p>}
    {error && <p className="text-sm text-set-err" role="alert">Couldn’t load activity.{' '}
      <button className="min-h-11 underline" onClick={reload}>Retry</button></p>}
    {!items && !error && <p className="py-4 text-sm text-set-dim" role="status">Loading activity…</p>}
    {items?.length === 0 && !error && <p className="border-t border-set-border py-6 text-sm text-set-dim" role="status">
      {type ? 'No events match this filter.' : 'No activity yet.'}
    </p>}
    {items?.map((item, index) => {
      const Icon = ICONS[item.type] ?? ActivityIcon;
      const when = new Date(item.created_at);
      const day = date.format(when);
      const agent = item.payload?.agentName;
      return <Fragment key={item.id}>
        {(!index || day !== date.format(new Date(items[index - 1].created_at))) &&
          <h2 className="mt-6 border-b border-set-border pb-2 text-sm font-semibold">{day}</h2>}
        <article className="flex items-start gap-3 border-b border-set-border/70 py-3 text-sm">
          <Icon size={16} aria-hidden className="mt-0.5 shrink-0 text-set-dim" />
          <div className="min-w-0 flex-1 break-words">
            <p className="text-set-dim"><span className="font-medium text-set-text">{agent ? agent + ' (via ' + item.actor_name + ')' : item.actor_name}</span> {describe(item)}</p>
            {item.type === 'agent_edit' && <AgentReview pageId={item.payload.pageId} versionId={item.payload.versionId} />}
          </div>
          <time dateTime={item.created_at} title={when.toLocaleString()} className="mt-0.5 shrink-0 text-xs tabular-nums text-set-dim">{time.format(when)}</time>
        </article>
      </Fragment>;
    })}
    {items?.length === 100 && <p className="py-4 text-sm text-set-dim">Showing the latest 100 events. Export up to 5,000 matching events as CSV.</p>}
  </div>;
}
