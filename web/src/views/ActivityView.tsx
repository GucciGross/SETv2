import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import MergeReview from '../components/MergeReview';
import { AgentReview } from '../components/RevisionComparison';
import { api } from '../lib/api';
import {
  Activity as ActivityIcon, FileText, MessageSquare, Users, BookOpen, Boxes, GraduationCap, UserPlus,
  Share2, Ban, Scissors, Download, ClipboardList, RotateCcw, Shield, Copy, Coins,
} from 'lucide-react';

const ICONS: Record<string, any> = {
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

function describe(a: any): string {
  const p = a.payload ?? {};
  switch (a.type) {
    case 'training_imported': return `imported a learning path with ${p.lessons} ${p.lessons === 1 ? 'lesson' : 'lessons'}`;
    case 'page_created': return `created the page "${p.title}"`;
    case 'page_merge': return `${p.state} a merge of ${p.count} pages into “${p.title}”${p.proposedBy ? ' proposed by ' + p.proposedBy : ''}`;
    case 'agent_edit':
    case 'page_updated': return `updated "${p.title}"`;
    case 'page_restored': return `restored an older version of "${p.title ?? 'a page'}"`;
    case 'comment': return `commented on "${p.pageTitle}"`;
    case 'assigned': return `assigned ${p.assignees} member(s) to "${p.title}"${p.dueDate ? ` (due ${String(p.dueDate).slice(0, 10)})` : ''}`;
    case 'source_added': return `added ${p.count} source(s) to a notebook${p.names?.length ? `: ${p.names.join(', ')}` : ''}`;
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
    default: return a.type;
  }
}

/** Per-space activity feed + audit trail: who did what, when — filterable, exportable. */
export default function ActivityView() {
  const { spaceId } = useParams();
  const [items, setItems] = useState<any[] | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [type, setType] = useState('');

  useEffect(() => {
    if (!spaceId) return;
    setItems(null);
    api.get(`/spaces/${spaceId}/activity?limit=100${type ? `&type=${type}` : ''}`)
      .then((r) => setItems(r.activities))
      .catch(() => setItems([]));
  }, [spaceId, type, refresh]);

  const exportCsv = async () => {
    if (!spaceId) return;
    const res = await api.raw(`/spaces/${spaceId}/activity.csv`);
    if (!res.ok) return alert('Export failed');
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'activity.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="set-view !max-w-[64rem]">
      <h1 className="set-display text-4xl sm:text-[2.625rem] mb-3">Activity</h1>
      <p className="text-set-dim text-sm mb-4">Review changes by teammates and agents, or export the activity log.</p>
      {spaceId && <MergeReview key={spaceId} spaceId={spaceId} onChange={() => setRefresh(v=>v+1)} />}
      <div className="flex flex-wrap items-center gap-2 mb-6 border-y border-set-border py-3">
        <select aria-label="Filter activity" className="set-input text-sm flex-1 min-w-36" value={type} onChange={(e) => setType(e.target.value)}>
          {FILTERS.map(([id, label]) => (
            <option key={id} value={id}>{label}</option>
          ))}
        </select>
        <button className="set-btn text-sm flex items-center gap-1.5" onClick={exportCsv}>
          <Download size={13} /> CSV
        </button>
      </div>
      {!items && <p className="text-set-dim text-sm">Loading…</p>}
      {items?.length === 0 && <p className="text-set-dim text-sm set-card p-4">No activity yet — start writing, commenting or assigning.</p>}
      <div className="space-y-2">
        {items?.map((a) => {
          const Icon = ICONS[a.type] ?? ActivityIcon;
          return (
            <div key={a.id} className="set-card p-3 flex items-start gap-3">
              <span className="w-7 h-7 rounded-full bg-set-panel2 border border-set-border flex items-center justify-center text-set-dim shrink-0">
                <Icon size={13} />
              </span>
              <div className="flex-1 min-w-0">
                <div className="text-sm">
                  <span className="text-set-text font-medium">{a.payload?.agentName ? `${a.payload.agentName} (via ${a.actor_name})` : a.actor_name}</span> <span className="text-set-dim">{describe(a)}</span>
                </div>
                <div className="text-[11px] text-set-dim mt-0.5">{new Date(a.created_at).toLocaleString()}</div>
                {a.type === 'agent_edit' && <AgentReview pageId={a.payload.pageId} versionId={a.payload.versionId} />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
