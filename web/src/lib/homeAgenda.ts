import { assignmentUrl, checkLabels, dueInfo, editionUrl, lessonUrl, localTime, pathUrl,
  type Assignment, type ProcedureTask, type TaskList } from './learningCalendar';

export type AgendaItem = {
  id: string; title: string; kind: string; detail: string; action: string; url: string;
  destination?: { title: string; verb: 'Start' | 'Resume' | 'Open' };
  brief?: true; when?: string; timeLabel?: string; late?: boolean; blocked?: boolean; progress?: [number, number];
};

export function lessonAction(path: Assignment): Pick<AgendaItem, 'action' | 'destination'> {
  const verb = path.done ? 'Resume' : 'Start';
  const title = path.nextPageTitle;
  return title && title !== path.title
    ? { action: verb + ' ' + title, destination: { verb, title } }
    : { action: verb + ' lesson' };
}

function byTime(a: AgendaItem, b: AgendaItem) {
  if (!!a.blocked !== !!b.blocked) return a.blocked ? 1 : -1;
  // A date-only path stays due through the end of the learner's local day.
  const time = (value: string) => Date.parse(value.length === 10 ? value + 'T23:59:59.999' : value);
  if (!a.when || !b.when) return Number(!a.when) - Number(!b.when);
  return time(a.when) - time(b.when);
}

export function homeAgenda(space: string, list?: TaskList, procedures: ProcedureTask[] = [], now = new Date()) {
  const required: AgendaItem[] = [], upcoming: AgendaItem[] = [], missed: AgendaItem[] = [];
  let finished = 0;
  for (const t of procedures) {
    if (!t.active || !t.releaseId) continue;
    const entry = { id: t.releaseId, title: t.title, url: assignmentUrl(space, t) };
    const open = t.checks.find(c => c.state === 'open');
    const next = t.checks.find(c => c.state === 'upcoming');
    const closed = t.checks.filter(c => c.state === 'missed');
    if (!t.acknowledgedAt || open) {
      const stage = open && checkLabels[open.stage];
      const total = t.lessonCount ?? 1, done = t.lessonsDone ?? 0;
      const reading = total > 1 && !t.acknowledgedAt;
      required.push({ ...entry, kind: stage || 'Procedure update',
        action: reading ? (done ? 'Resume lesson ' + (done + 1) : 'Start lesson 1')
          : !t.acknowledgedAt ? 'Read and acknowledge' : open?.stage === 'practice' ? 'Start practice' : 'Start check',
        progress: reading ? [done,total] : undefined,
        detail: reading ? done + ' of ' + total + ' lessons acknowledged' + (stage ? ' · ' + stage + ' follows' : '')
          : !t.acknowledgedAt
          ? (stage ? 'Acknowledge the procedure to start ' + stage.toLowerCase() + '.' : 'Read the approved version and confirm you’ve seen it.')
          : open?.stage === 'delayed' ? 'Show what you remember from this version.'
          : open?.stage === 'practice' ? 'Revisit the decisions from your first check.' : 'Choose what you would do in each situation.',
        when: open?.closesAt, timeLabel: open && 'Closes ' + localTime(open.closesAt),
      });
    } else if (!next && !closed.length) finished++;
    if (next) upcoming.push({ ...entry, kind: checkLabels[next.stage], when: next.opensAt,
      timeLabel: 'Opens ' + localTime(next.opensAt), detail: 'Closes ' + localTime(next.closesAt), action: 'View schedule' });
    for (const c of closed) missed.push({ ...entry, kind: 'Missed', when: c.closesAt,
      timeLabel: 'Closed ' + localTime(c.closesAt), detail: checkLabels[c.stage], action: 'Review assignment' });
  }
  for (const cycle of list?.training ?? []) {
    const read = cycle.lessonsDone < cycle.lessonCount;
    const exam = !read && cycle.quiz && !cycle.passed;
    const late = Date.parse(cycle.due) < now.getTime();
    required.push({ id: cycle.rule, title: cycle.title, kind: exam ? 'Assigned exam' : 'Required course',
      when: cycle.due, timeLabel: (late ? 'Overdue since ' : 'Due ') + localTime(cycle.due), late,
      detail: exam ? 'Pass at ' + cycle.pass + '%' + (cycle.score == null ? '' : ' · Best score ' + cycle.score + '%')
        : cycle.lessonsDone + ' of ' + cycle.lessonCount + ' lessons acknowledged' + (cycle.quiz && !cycle.passed ? ' · Exam follows' : ''),
      action: exam ? 'Open exam' : cycle.lessonsDone ? 'Resume course' : 'Start course',
      url: exam ? '/app/space/' + space + '/notebook/none/deck/' + cycle.quiz : editionUrl(space,cycle.pathId,cycle.editionId),
      progress: read ? [cycle.lessonsDone, cycle.lessonCount] : undefined,
    });
  }
  for (const p of list?.paths ?? []) {
    if (p.total > 0 && p.done >= p.total) { finished++; continue; }
    const next = p.nextPageId && p.nextIndex != null;
    const date = p.due_date ? dueInfo(p.due_date, true, now) : undefined;
    required.push({ id: p.id, title: p.title, kind: 'Learning path', brief: next ? true : undefined, when: p.due_date ?? undefined, blocked: !next,
      timeLabel: date?.label, late: date?.overdue,
      detail: next ? p.total === 1 ? '1 lesson' : p.done + ' of ' + p.total + ' lessons complete'
        : 'No available lesson. Check the path for updates.',
      ...(next ? lessonAction(p) : { action: 'View path' }),
      url: next ? lessonUrl(space,p.id,p.nextPageId!,p.nextIndex!) : pathUrl(space,p.id),
      progress: next ? [p.done,p.total] : undefined,
    });
  }
  for (const e of list?.editionAssignments ?? []) {
    if (e.done >= e.total) { finished++; continue; }
    if (list?.training?.some(t => t.editionId === e.editionId)) continue;
    required.push({ id: e.editionId, title: e.title, kind: 'Assigned edition ' + e.number, brief: true,
      detail: e.done + ' of ' + e.total + ' lessons acknowledged', progress: [e.done,e.total],
      action: e.done ? 'Resume edition' : 'Read edition', url: editionUrl(space,e.pathId,e.editionId) });
  }
  const total = finished + new Set([...required,...upcoming,...missed].map(item => item.id)).size;
  return { required: required.sort(byTime), upcoming: upcoming.sort(byTime), missed: missed.sort(byTime).reverse(), finished, total };
}
