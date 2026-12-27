import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, AtSign, Bell, Bot, BookOpen, CalendarClock, CheckCheck, FileText, Mail, MailOpen,
  MessageSquare, RefreshCw, Send, ShieldQuestion, Workflow, type LucideIcon,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp, type Space } from '../stores/app';
import { useApiResource } from '../lib/useApiResource';
import { inboxAgent } from '../lib/workspaceLink';
import { useInboxRefresh } from '../lib/useInboxRefresh';
import { useProcedureSchedule, useScheduleRefresh } from '../lib/procedureSchedule';
import { type TaskList } from '../lib/learningCalendar';
import { type AgendaItem } from '../lib/homeAgenda';
import { LessonAction } from '../components/AssignmentLink';
import { inboxChanged, notificationLabel, notificationTarget, type Notification } from '../lib/notifications';
import { agentTaskPath, groupInbox, hasAgentWork, inboxLearning, needsAttention, receiptText, type ActionReceipt } from '../lib/inbox';
import { openSetCopilot } from '../lib/copilotLauncher';
import { labels, useLiveApproval } from '../components/copilot/ApprovalWatcher';
import AgentWizard from '../components/connections/AgentWizard';
import { useConnections } from '../components/connections/MyAccess';
import AssignmentDetails from '../components/connections/AssignmentDetails';
import CancelAssignment from '../components/connections/CancelAssignment';
import WorkState from '../components/connections/WorkState';
import { AgentDesk } from '../components/scenery/AgentDesk';
import { AgentMark, agentLabel } from '../components/connections/AgentMark';
import { active, runningInSet, type AssignmentFilter, type WorkList } from '../components/connections/useAssignments';
import AgentInboxTools, { assignmentFilter, noAssignments } from '../components/connections/AgentInboxTools';
import { SaveAssignment } from '../components/connections/WorkMarks';
import WatchList from '../components/connections/WatchList';

type Feed = { notifications: Notification[]; next: string | null };
type Filter = 'All' | 'Unread' | 'Learning' | 'Approvals' | 'Agent work';
const button = 'set-btn-ghost inline-flex min-h-11 items-center justify-center gap-2 text-sm';
const link = 'inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-set-accent hover:underline';
const icons: Record<string, LucideIcon> = { mention: AtSign, comment: MessageSquare, assigned: BookOpen, procedure_review: ShieldQuestion };
const time = (value: string | number) => new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function AssignmentTime({ value }: { value: string }) {
  const date = new Date(value);
  const label = date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return <time dateTime={value} title={time(value)} className="whitespace-nowrap text-xs" aria-label={time(value)}>{label}</time>;
}

function Retry({ label, reload }: { label: string; reload: () => void }) {
  return <p role="alert" className="flex flex-wrap items-center gap-x-3 text-sm">
    Couldn’t check {label}. <button type="button" className={link} onClick={reload}>Retry</button>
  </p>;
}

function Group({ title, children, more }: { title: string; children: ReactNode; more?: ReactNode }) {
  return <section aria-label={title} className="mt-6">
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 border-b border-set-border">
      <h2 className="text-lg font-semibold">{title}</h2>{more}
    </div>
    <ul className="divide-y divide-set-border">{children}</ul>
  </section>;
}

function ReadButton({ notice }: { notice: Notification }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const action = notice.read ? 'Mark unread' : 'Mark read';
  async function change() {
    setBusy(true);
    setFailed(false);
    try {
      const result = await api.put<{ read: boolean }>('/spaces/' + notice.payload.spaceId + '/inbox/' + notice.id, { read: !notice.read });
      if (result.read !== !notice.read) throw Error('Save unconfirmed');
      window.dispatchEvent(new Event(inboxChanged));
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <div className="flex shrink-0 flex-col items-end">
    <button type="button" title={action} aria-label={action} disabled={busy} onClick={change}
      className={button + ' w-11 px-0 ' + (notice.read ? 'text-set-dim' : 'text-set-accent')}>
      {busy ? <RefreshCw className="motion-safe:animate-spin" size={18}/> : notice.read ? <Mail size={18}/> : <MailOpen size={18}/>}
    </button>
    {failed && <span role="alert" className="max-w-20 text-right text-xs text-set-err">Save failed. Try again.</span>}
  </div>;
}

function Row({ icon: Icon, look, title, detail, url, notice, children, unread = notice && !notice.read, action }: {
  icon: LucideIcon; look?: import('../lib/botLooks').BotLook | null; title: string; detail: ReactNode; url?: string; notice?: Notification; children?: ReactNode;
  unread?: boolean; action?: ReactNode;
}) {
  const content = <>
    <AgentMark look={look} fallback={<span className={'mt-1 shrink-0 ' + (Icon === Bot ? 'hidden sm:block ' : '') + (unread ? 'text-set-accent' : 'text-set-dim')}>
      <Icon size={18} aria-hidden/>
    </span>}/>
    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
      <span className={'block ' + (unread ? 'font-semibold' : 'font-medium') + (url ? ' group-hover:underline underline-offset-4' : '')}>
        {unread && <span className="mr-2 inline-block size-2 rounded-full bg-set-accent align-middle"><span className="sr-only">Unread </span></span>}
        {title}
      </span>
      <span className="mt-1 block text-sm leading-relaxed text-set-dim">{detail}</span>
      {children}
    </span>
  </>;
  const row = 'flex min-w-0 flex-1 items-start gap-3 py-4';
  return <li className="flex items-center gap-1 sm:gap-3">
    {url ? <Link to={url} className={row + ' group'}>{content}</Link> : <div className={row}>{content}</div>}
    {notice && <ReadButton notice={notice}/>}
    {action}
  </li>;
}

function Lesson({ item, notice }: { item: AgendaItem; notice?: Notification }) {
  return <Row icon={item.when ? CalendarClock : BookOpen} title={item.title} url={item.url} notice={notice}
    detail={<>{item.kind}{item.timeLabel && <> · <span className={item.late ? 'font-medium text-set-err' : ''}>{item.timeLabel}</span></>}
      {' · '}{item.detail}{notice?.payload.fromName && <> · Assigned by {notice.payload.fromName}</>}</>}>
    <span className="mt-2 inline-flex max-w-full items-center gap-2 text-sm">
      <LessonAction action={item.action} destination={item.destination} />
    </span>
  </Row>;
}

export default function InboxView() {
  const { spaceId } = useParams();
  const userId = useApp(s => s.user?.id);
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  return space && userId ? <Inbox key={userId + space.id} space={space}/> : null;
}

function Inbox({ space }: { space: Space }) {
  const id = space.id;
  const base = '/app/space/' + id;
  const paths = useApp(s => !!s.surfaces.paths);
  const capture = useApp(s => s.pages.find(p => p.title.toLowerCase() === 'inbox'));
  const approvals = space.role === 'owner' || !!space.permissions?.includes('aiUse') && !!space.permissions?.includes('approvals');
  const tabs: Filter[] = ['All', 'Unread'];
  if (paths) tabs.push('Learning');
  if (approvals) tabs.push('Approvals');
  const agents = hasAgentWork(space);
  if (agents) tabs.push('Agent work');
  const [params, navigate] = useSearchParams();
  const view = params.get('view');
  const filter = tabs.find(t => (t === 'Agent work' ? 'agents' : t.toLowerCase()) === view) ?? 'All';
  const showFeed = filter === 'All' || filter === 'Unread';
  const before = showFeed ? params.get('before') : null;
  const agentTab = filter === 'Agent work';
  const requestId = agentTab ? params.get('requestId') : null;
  const composing = agentTab && !requestId && params.get('new') === '1';
  const mine = useConnections(composing ? id : null);
  const listing = agentTab && !requestId && !composing;
  const forAgent = agentTab && !composing ? inboxAgent(params) : null;
  const scope = forAgent === null ? '' : '&forAgent=' + forAgent;
  const workFilter = assignmentFilter(agentTab ? params.get('filter') : filter === 'Unread' ? 'unread' : null);
  const offset = agentTab && /^\d{1,6}$/.test(params.get('offset') ?? '') ? Number(params.get('offset')) : 0;
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    if (!agentTab || composing) { setText(''); setTerm(''); return; }
    if (text.trim() === term) return;
    const timer = window.setTimeout(() => setTerm(text.trim()), 240);
    return () => window.clearTimeout(timer);
  }, [text, term, agentTab, composing]);
  const searching = listing && text.trim() !== term;
  const query = listing ? term : '';
  function showList(value: AssignmentFilter, start = 0, replace = false) {
    const next = new URLSearchParams({ view: 'agents' });
    if (value !== 'all') next.set('filter', value);
    if (forAgent !== null) next.set('forAgent', forAgent);
    if (start) next.set('offset', String(start));
    navigate(next, { replace });
    if (!replace) document.querySelector('[data-scroll-root]')?.scrollTo({ top: 0 });
  }
  function search(value: string) {
    setText(value);
    if (!value.trim()) setTerm('');
    if (offset) showList(workFilter, 0, true);
  }
  const page = new URLSearchParams();
  if (filter === 'Unread') page.set('unread', '1');
  if (before) page.set('before', before);
  const showLearning = paths && !before && (filter === 'All' || filter === 'Learning');
  const showActions = approvals && !before && (filter === 'All' || filter === 'Approvals');
  const root = '/spaces/' + id;
  const feed = useApiResource<Feed>(showFeed ? root + '/inbox' + (page.size ? '?' + page : '') : null);
  const tasks = useApiResource<TaskList>(showLearning ? root + '/mytasks' : null);
  const checks = useProcedureSchedule(showLearning ? id : null);
  const actions = useApiResource<{ receipts: ActionReceipt[] }>(showActions ? root + '/agent/receipts' : null);
  const workUrl = root + '/mcp/mine/handoffs';
  const workQuery = (workFilter === 'all' ? '' : '&filter=' + workFilter) + scope;
  const work = useApiResource<WorkList>(listing ? workUrl + (query ? '/search' : '') + '?offset=' + offset + workQuery
    : requestId ? workUrl + '?requestId=' + encodeURIComponent(requestId) + scope
    : agents && showFeed && !before ? workUrl + '?preview=1' + workQuery : null, query ? { query } : undefined);
  const assignments = work.error || searching ? [] : work.data?.items ?? [];
  const scoped = !work.error && forAgent && work.data?.agent?.id === forAgent ? work.data.agent : undefined;
  const unavailable = !!scope && (forAgent === '' || work.error instanceof ApiError && [403, 404].includes(work.error.status));
  const counts = work.error || searching ? undefined : work.data?.counts;
  const showTools = listing && !unavailable && !(work.error instanceof ApiError && [401, 403, 404].includes(work.error.status)) &&
    (!!scope || !!text || workFilter !== 'all' || !!offset || !!counts?.all || !!assignments.length || !!work.error || !work.data && work.loading);
  const selected = requestId && assignments.find(a => a.requestId === requestId);
  const awaiting = agentTab && (counts?.active ?? assignments.some(a => active(a) && !a.attention));
  const live = useLiveApproval(id);
  const receipts = actions.error ? [] : actions.data?.receipts ?? [];
  const pending = receipts.some(r => r.status === 'pending');
  const decisions = filter === 'Approvals' ? receipts : receipts.filter(needsAttention);
  useScheduleRefresh(tasks.reload);
  useScheduleRefresh(feed.reload);
  useEffect(() => {
    window.addEventListener(inboxChanged, feed.reload);
    const refresh = () => { if (!document.hidden) { feed.reload(); tasks.reload(); } };
    const timer = window.setInterval(refresh, 30000);
    return () => { window.clearInterval(timer); window.removeEventListener(inboxChanged, feed.reload); };
  }, [feed.reload, tasks.reload]);
  useInboxRefresh(showActions, pending ? 4000 : 30000, actions.reload);
  useInboxRefresh(!composing && (agentTab || (agents && showFeed && !before)), selected && 'instructions' in selected && runningInSet(selected) ? 1800 : awaiting ? 8000 : 30000, work.reload);

  const parts = [feed, tasks, checks, actions, work];
  const loading = searching || parts.some(r => r.loading);
  const learning = inboxLearning(id, tasks.error ? undefined : tasks.data, checks.error ? undefined : checks.data?.tasks);
  const { linked, updates } = groupInbox(learning.current, feed.error ? [] : feed.data?.notifications ?? [], tasks.data);
  const schedule = filter === 'Learning' ? [...learning.upcoming, ...learning.missed] : [];
  const empty = !composing && !loading && !parts.some(r => r.error) && !decisions.length && !assignments.length && !learning.current.length && !updates.length && !schedule.length;
  function switchView(value: Filter, cursor?: string) {
    const query = new URLSearchParams();
    if (value === 'Agent work') { setText(''); setTerm(''); }
    if (value !== 'All') query.set('view', value === 'Agent work' ? 'agents' : value.toLowerCase());
    if (cursor) query.set(value === 'Agent work' ? 'offset' : 'before', cursor);
    navigate(query);
    document.querySelector('[data-scroll-root]')?.scrollTo({ top: 0 });
  }

  return <div className="set-view">
    <header className="mb-2 flex flex-wrap items-center justify-between gap-x-2 sm:mb-4">
      <h1 className="set-display text-4xl sm:text-[2.625rem]">Inbox</h1>
      <nav aria-label="Inbox shortcuts" className="order-last flex w-full flex-wrap gap-1 sm:order-none sm:ml-auto sm:w-auto">
        {agents && (composing
          ? <button type="button" className={button} onClick={() => switchView('Agent work')}>All agent work</button>
          : <Link className={button} to={base + agentTaskPath + (forAgent ? '&connection=' + forAgent : '')}><Send size={16} aria-hidden/>Assign to agent</Link>)}
        <Link className={button} to={base + '/workflows'}><Workflow size={16} aria-hidden/>Workflows</Link>
        {capture && <Link className={button} to={base + '/page/' + capture.id}><FileText size={16} aria-hidden/>Quick captures</Link>}
      </nav>
      {!composing && <button className={button} type="button" disabled={loading} onClick={() => parts.forEach(r => r.reload())}>
        <RefreshCw className={loading ? 'motion-safe:animate-spin' : ''} size={15} aria-hidden/>Refresh
      </button>}
    </header>
    <div role="group" aria-label="Filter inbox" className="flex flex-wrap gap-x-3 border-b border-set-border text-sm sm:gap-x-5">
      {tabs.map(t => <button key={t} type="button" className={'-mb-px min-h-11 border-b-2 font-medium ' +
        (filter === t ? 'border-set-accent text-set-accent' : 'border-transparent text-set-dim hover:text-set-text')}
        aria-pressed={filter === t} onClick={() => switchView(t)}
        aria-description={t === 'Agent work' && counts?.unread && !text ? counts.unread + ' unread' : undefined}>{t}
        {t === 'Agent work' && !!counts?.unread && !text && <span className="ml-1.5 tabular-nums text-set-accent" aria-hidden>{counts.unread}</span>}
      </button>)}
    </div>
    {listing && scope && <div className="flex min-h-11 flex-wrap items-center gap-x-3 text-sm">
      {scoped && <code className="select-text text-xs text-set-dim" title={scoped.id}>ID {scoped.id.slice(0, 8)}</code>}
      {!scoped && !work.error && <span role="status" className="text-set-dim">Loading agent…</span>}
      <Link className={link + ' ml-auto'} to={base + '/inbox?view=agents' + (workFilter === 'all' ? '' : '&filter=' + workFilter)}>All agents</Link>
    </div>}
    {showTools && <AgentInboxTools agent={scoped} filter={workFilter} choose={showList} text={text} search={search} counts={counts}/>}
    {before && <button type="button" className={link} onClick={() => switchView(filter)}>Back to latest updates</button>}
    {loading && (searching || !parts.some(r => r.data)) && <p role="status" className="mt-6 text-sm text-set-dim">{searching || query ? 'Searching assignments…' : 'Checking your inbox…'}</p>}
    {actions.error && <Retry label="Copilot actions" reload={actions.reload}/>}
    {decisions.length > 0 && <Group title={filter === 'Approvals' ? 'Recent Copilot actions' : 'Needs attention'}>
      {decisions.map(r => <Row key={r.runId + r.callId} icon={ShieldQuestion} title={labels[r.tool] ?? r.tool.replaceAll('_', ' ')}
        detail={<>{time(r.requestedAt)} · {receiptText(r)}</>}>
        {r.status === 'pending' && (live(r)
          ? <button type="button" className={link} onClick={() => openSetCopilot()}>Review in Copilot <ArrowRight size={14}/></button>
          : <span className="mt-1 block text-sm">Return to the tab or device where you made this request.</span>)}
      </Row>)}
    </Group>}
    {tasks.error && <Retry label="assignments" reload={tasks.reload}/>}
    {checks.error && <Retry label="procedure checks" reload={checks.reload}/>}
    {learning.current.length > 0 && <Group title="Learning" more={<Link className={link} to={base + '/tasks'}>My Tasks <ArrowRight size={15}/></Link>}>
      {learning.current.map(item => <Lesson key={item.id} item={item} notice={linked.get(item)}/>)}
    </Group>}
    {schedule.length > 0 && <Group title="Scheduled and missed checks">
      {schedule.map(item => <Lesson key={[item.id, item.when, item.detail].join('/')} item={item}/>)}
    </Group>}
    {composing && <section className="mt-5 max-w-3xl" aria-label="New agent assignment">
      {mine.data?.mcpEnabled === false
        ? <p role="status">MCP is off. Ask the server operator to enable it before assigning work.</p>
        : <AgentWizard spaceId={id} workspace={space.name} canEdit list={mine} startAssignment/>}
    </section>}
    {unavailable ? <p role="alert" className="mt-4 text-sm">This connection is unavailable.{' '}
      {requestId && <button className={link} type="button" onClick={() => switchView('Agent work')}>All agent work</button>}
    </p> : !!work.error && (work.error instanceof ApiError && [403, 404].includes(work.error.status)
      ? <p role="alert" className="mt-4 text-sm">Agent work is unavailable. Check your workspace access.</p>
      : <Retry label="agent work" reload={work.reload}/>)}
    {selected && 'instructions' in selected && <article className="mt-6 max-w-prose [overflow-wrap:anywhere]">
      <AgentDesk look={selected.agentLook} signal={selected.attention || selected.pickup === 'interrupted' ? 'issue' : selected.watching ? 'watching' : selected.state}>
        <p className="text-base font-semibold">{agentLabel(selected.agentName, selected.agentLook)}</p>
        <p role="status" className="mt-1 text-sm">
          <WorkState state={selected.state} pickup={selected.pickup} backgroundRun={selected.backgroundRun} overdue={selected.overdue}
            watching={selected.watching} watchStopped={selected.watchStopped} watchUpdate={selected.watchUpdate}/>
          {selected.pickup === 'picked' && !selected.watchUpdate && !selected.watching && !selected.watchStopped && <span className="block text-set-dim">
            {selected.backgroundRun ? 'Picked up by SET' : 'Picked up automatically'}
          </span>}
          <time dateTime={selected.updatedAt} className="mt-1 block text-set-dim">{time(selected.updatedAt)}</time>
        </p>
      </AgentDesk>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4">
        <h2 className="min-w-0 flex-1 text-xl font-semibold leading-snug tracking-tight">{selected.summary}</h2>
        <SaveAssignment key={selected.id} spaceId={id} item={selected} refresh={work.reload}/>
      </div>
      <AssignmentDetails item={selected} canPrompt={!!selected.canAssign} agent={selected.agentId} spaceId={id} refresh={work.reload}/>
      <div className="flex flex-wrap items-center gap-x-5">
        {active(selected) && <p className="text-sm text-set-dim">Due {time(selected.dueAt)}</p>}
        <CancelAssignment key={selected.id} item={selected} spaceId={id} refresh={work.reload}/>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-5">
        <button type="button" className={link} onClick={() => showList(workFilter, offset)}>
          {text || scope || workFilter !== 'all' ? 'Back to results' : 'All agent work'}
        </button>
        <Link className={link} to={base + '/settings?tab=mcp&connect=agents&assigned=' + selected.agentId}
          state={selected.watchStopped && !selected.watch ? { reviewPickup: true } : undefined}>
          {selected.watchStopped && !selected.watch ? 'Review pickup and access' : selected.canAssign ? 'Manage assignments' : 'Review access'} <ArrowRight size={15} aria-hidden/>
        </Link>
      </div>
    </article>}
    {listing && workFilter === 'watching' && !work.error &&
      <WatchList key={JSON.stringify([query, offset, scope])} scope={scope} items={assignments} spaceId={id} offset={offset} refresh={work.reload}/>}
    {assignments.length > 0 && !requestId && workFilter !== 'watching' && <section aria-label={agentTab ? 'Recent assignments' : 'Agent work'}
      className={agentTab ? '' : 'mt-6'}>
      {!agentTab && <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 border-b border-set-border">
        <h2 className="text-lg font-semibold">Agent work</h2>
        <button className={link} type="button" onClick={() => showList(workFilter)}>
          {workFilter === 'unread' ? 'Unread assignments' : 'All agent work'} <ArrowRight size={15} aria-hidden/>
        </button>
      </div>}
      <ul className="divide-y divide-set-border">
        {assignments.map(item => <Row key={item.id} title={item.summary} unread={item.unread}
          detail={<span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {!scope && <span>{agentLabel(item.agentName, item.agentLook)}</span>}
            {workFilter !== 'stopped' && <WorkState state={item.state} backgroundRun={item.backgroundRun} overdue={item.overdue}
              watching={item.watching} watchStopped={item.watchStopped} watchUpdate={item.watchUpdate}/>}
            <AssignmentTime value={item.updatedAt}/>
          </span>} icon={Bot} look={scope ? undefined : item.agentLook}
          url={base + '/inbox?view=agents&requestId=' + item.requestId + workQuery + (offset ? '&offset=' + offset : '')}
          action={agentTab && <SaveAssignment compact spaceId={id} item={item} refresh={work.reload}/>}/>)}
      </ul>
    </section>}
    {listing && !work.error && <div className="flex flex-wrap gap-x-4">
      {offset > 0 && <button type="button" className={link} onClick={() => showList(workFilter, Math.max(0, offset - 10))}>Newer assignments</button>}
      {work.data?.more && <button type="button" className={link} onClick={() => showList(workFilter, offset + 10)}>Older assignments</button>}
    </div>}
    {feed.error && <Retry label="updates" reload={feed.reload}/>}
    {updates.length > 0 && <Group title={filter === 'Unread' ? 'Unread updates' : 'Updates'}>
      {updates.map(n => <Row key={n.id} icon={icons[n.type] ?? Bell} title={notificationLabel(n)} url={notificationTarget(n, id)}
        notice={n} detail={n.createdAt ? time(n.createdAt) : null} />)}
    </Group>}
    {feed.data?.next && !feed.error && <button type="button" className={link + ' mt-3'}
      onClick={() => switchView(filter, feed.data?.next ?? undefined)}>Older updates <ArrowRight size={15}/></button>}
    {empty && !unavailable && <div role="status" className="mt-12 flex flex-col items-center gap-3 text-center">
      <CheckCheck size={26} className="text-set-accent" aria-hidden/>
      <p className="text-lg font-semibold">{agentTab ? (requestId ? 'Assignment unavailable' : offset ? 'No older assignments' : noAssignments(workFilter, query))
        : before ? 'No older updates' : filter === 'Unread' ? 'No unread updates'
        : filter === 'Approvals' ? 'No recent Copilot actions' : filter === 'Learning' ? 'No assignments or checks' : 'You’re caught up'}</p>
      {agentTab ? requestId ? <button className={link} type="button" onClick={() => switchView('Agent work')}>All agent work</button>
        : workFilter !== 'all' || query || offset ? <button type="button" className={link} onClick={() => switchView('Agent work')}>All agent work</button>
        : <Link className={link} to={base + '/settings?tab=mcp&connect=agents'}>Agent connections <ArrowRight size={15}/></Link>
        : <Link className={link} to={base + '/tasks'}>View My Tasks <ArrowRight size={15}/></Link>}
    </div>}
  </div>;
}
