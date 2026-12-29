import { Ban, CircleCheck, CircleDashed, CircleDot, CircleEllipsis } from 'lucide-react';

export const states = {
  backlog: { label: 'Backlog', icon: CircleDashed },
  active: { label: 'In progress', icon: CircleDot },
  blocked: { label: 'Blocked', icon: Ban },
  review: { label: 'In review', icon: CircleEllipsis },
  done: { label: 'Done', icon: CircleCheck },
};
export const priority = { urgent: 'Urgent', high: 'High', normal: 'Normal', low: 'Low', none: 'None' };
export type State = keyof typeof states;
export type Priority = keyof typeof priority;
export const lanes = Object.keys(states) as State[];
export const priorities = Object.keys(priority) as Priority[];
export type Person = { id: string; name: string };
export type Assignees = { people: Person[]; agents: (Person & { sponsor: string })[] };
export type Ref = {
  kind: 'page' | 'canvas' | 'activity';
  id: string;
  revision: string;
  releaseId: string | null;
  task?: number;
};
export type Source = {
  ref: Ref;
  title?: string;
  url?: string;
  status?: 'current' | 'changed' | 'unavailable';
  latest?: Ref;
};
export type SourceList = { sources: Source[]; nextOffset: number | null };
export interface Fields {
  title: string;
  description: string;
  state: State;
  priority: Priority;
  due: string | null;
  labels: string[];
  assignee: { kind: 'person' | 'agent'; id: string } | null;
  project: string | null;
  milestone: string | null;
  blockers: string[];
  sources: Ref[];
}
export type Outcome = {
  summary: string;
  userId: string;
  agentId: string | null;
  decision: 'accepted' | 'rejected' | null;
  reason: string | null;
  evidence: Ref[];
};
export interface Card extends Omit<Fields, 'description'> {
  id: string;
  version: number;
  updatedAt: string;
  blockedBy: string[];
  assigneeName: string | null;
  handoffState: string | null;
  decision: Outcome['decision'];
}
export type Issue = Card & {
  description: string;
  outcome: Outcome | null;
  createdBy: string;
  createdAt: string;
  handoffId: string | null;
};
export interface Receipt {
  issueId: string;
  version: number;
  requestId: string;
  eventId: string;
  userId: string;
  agentId: string | null;
  createdAt: string;
  action: 'created' | 'edited' | 'commented' | 'submitted' | 'accepted' | 'rejected';
  changes: Partial<Fields> & { outcome?: Outcome | null };
  message: string;
}
export type Detail = {
  issue: Issue;
  sources: Source[];
  evidence: Source[];
  history: Receipt[];
  nextOffset: number | null;
};
export const blank = (): Fields => ({
  title: '',
  description: '',
  state: 'backlog',
  priority: 'normal',
  due: null,
  labels: [],
  project: null,
  milestone: null,
  blockers: [],
  assignee: null,
  sources: [],
});
export function editFields(item: Fields): Fields {
  const { title, description, state, priority, due, labels, project, milestone, blockers, assignee, sources } =
    item;
  return { title, description, state, priority, due, labels, project, milestone, blockers, assignee, sources };
}
export function diff(from: Fields, to: Fields) {
  const keys = Object.keys(blank()) as (keyof Fields)[];
  return Object.fromEntries(
    keys.filter((k) => JSON.stringify(from[k]) !== JSON.stringify(to[k])).map((k) => [k, to[k]]),
  );
}

export type Filters = {
  query: string;
  project: string;
  scope: 'all' | 'mine' | 'blocked' | 'unassigned';
  state: State | '';
  label: string;
  priority: Priority | '';
  assignee: string;
  milestone: string;
  due: '' | 'late' | 'today' | 'none';
};
export const all = (): Filters => ({
  query: '',
  project: '',
  scope: 'all',
  state: '',
  label: '',
  priority: '',
  assignee: '',
  milestone: '',
  due: '',
});
export function filterIssues(items: Card[], f: Filters, user: string, today: string) {
  const term = f.query.trim().toLowerCase();
  return items.filter(
    (i) =>
      (!f.project || f.project === i.project) &&
      (!f.priority || f.priority === i.priority) &&
      (!f.state || f.state === i.state) &&
      (!f.label || i.labels.includes(f.label)) &&
      (!f.assignee || f.assignee === i.assignee?.id) &&
      (!f.milestone || f.milestone === i.milestone) &&
      (!f.due ||
        (i.state !== 'done' &&
          (f.due === 'none' ? !i.due : f.due === 'today' ? i.due === today : !!i.due && i.due < today))) &&
      (f.scope === 'all' ||
        (f.scope === 'mine' && i.assignee?.kind === 'person' && i.assignee.id === user) ||
        (f.scope === 'blocked' && (i.state === 'blocked' || !!i.blockedBy.length)) ||
        (f.scope === 'unassigned' && !i.assignee)) &&
      (!term ||
        [i.title, i.project, i.milestone, i.assigneeName, ...i.labels].join(' ').toLowerCase().includes(term)),
  );
}
export const unique = (values: (string | null)[]) =>
  [...new Set(values.filter((s): s is string => !!s))].sort((a, b) => a.localeCompare(b));
export const labelOf = (s: Source) =>
  s.title ||
  (s.status === 'unavailable'
    ? 'Source unavailable'
    : s.ref.task !== undefined
      ? 'Page task'
      : s.ref.kind === 'canvas'
        ? 'Canvas object'
        : s.ref.kind === 'activity'
          ? 'Activity'
          : 'Page');
export const sourceKey = (r: Ref) => [r.kind, r.id, r.task].join('/');
export function allowedMoves(item: Card): State[] {
  if (item.state === 'review') return [];
  if (item.state === 'done') return ['active'];
  return lanes.filter(
    (s) =>
      s !== item.state &&
      s !== 'review' &&
      !(s === 'done' && (item.blockedBy.length || item.assignee?.kind === 'agent')),
  );
}
