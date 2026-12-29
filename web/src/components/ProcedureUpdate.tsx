import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { RelatedItems } from './Connections';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { materialLabels as kinds } from '../lib/alignment';
import { editionUrl, pathUrl, type PathSummary } from '../lib/learningPaths';
import { checkPlan, startPlan, type DraftLesson, type ImpactPreview, type Procedure, type UpdatePlan } from '../lib/procedureUpdate';
import { useApiResource } from '../lib/useApiResource';
import { uuid } from '../lib/utils';
import { ProcedureLessons, LessonComparison } from './ProcedureLessons';
import { lessonBody } from './TrainingPreview';
import { StudyChoices, StudyPreview } from './ProcedureStudy';
import { ProcedureReport } from './ProcedureTasks';
import SopSuggestions from './SopSuggestions';
import ProcedureEvidence from './ProcedureEvidence';
import ProcedureScenarios from './ProcedureScenarios';

const action = 'set-btn min-h-11';
const primary = 'set-btn-primary min-h-11';
const heading = 'text-base font-semibold';
const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id];

export default function ProcedureUpdate({ path, onActivated }: { path: PathSummary; onActivated: () => void }) {
  const endpoint = '/paths/' + path.id + '/procedure';
  const { data, loading, error, reload } = useApiResource<Procedure>(endpoint);
  return <div className="set-view">
    <div className="mx-auto max-w-3xl space-y-4 text-sm leading-relaxed [overflow-wrap:anywhere]">
      <Link className="inline-flex min-h-11 items-center gap-2 underline underline-offset-4" to={pathUrl(path.space_id, path.id)}>
        <ArrowLeft size={16} aria-hidden />Back to {path.title}
      </Link>
      {loading ? <p role="status">Loading procedure…</p> : error || !data ? <div role="alert">
        {error instanceof ApiError && error.status === 409
          ? error.message
          : 'Could not open this procedure. Check your access and try again.'}
        <button className="ml-2 min-h-11 underline" onClick={reload}>Retry</button>
      </div> : <Prepare data={data} endpoint={endpoint} spaceId={path.space_id} reload={reload} onActivated={onActivated} />}
    </div>
  </div>;
}

type Action = 'activate' | 'submit' | 'reject';
type Request = { action: Action; body: object };

function Prepare({ data, endpoint, spaceId, reload, onActivated }: {
  data: Procedure; endpoint: string; spaceId: string; reload: () => void; onActivated: () => void;
}) {
  const { pending, active, canApprove, eligible, source } = data;
  const [plan, setPlan] = useState(() => startPlan(data));
  const [added,setAdded] = useState<Record<string,DraftLesson>>({});
  const savedDraft = useRef<Pick<UpdatePlan,'lessons'|'markdown'|'append'|'suggestionId'>>({});
  const lessonCount = plan.restoreEditionId
    ? data.editions?.find(e=>e.id===plan.restoreEditionId)?.lessonCount
    : plan.lessons?.length;
  function selectSource(editionId:string) {
    const {lessons,markdown,append,suggestionId,...rest} = plan;
    if (!plan.restoreEditionId) savedDraft.current = {lessons,markdown,append,suggestionId};
    setPlan({...rest,excludeIds:[],restoreEditionId:editionId || undefined,...(!editionId && savedDraft.current)});
  }
  const savedForms = useRef(plan.forms);
  const [preview, setPreview] = useState(pending?.preview);
  const [dirty, setDirty] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [stale, setStale] = useState(false);
  const [retry, setRetry] = useState<Request>();
  const [result, setResult] = useState<Action>();
  const title = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  const count = plan.assignees.length;
  const dependencies = preview?.dependencies ?? [];
  const blocked = dependencies.some(d => d.conflict) || !!preview?.conflicts?.length ||
    !!preview?.withdrawsEvidence || (!!preview?.evidence && preview.evidence.status !== 'current');
  const selected = new Map(eligible.map(m => [m.id, m.name]));
  const learners = plan.assignees.map(id => selected.get(id) ?? 'Member unavailable');
  const matches = eligible.filter(m => m.name.toLowerCase().includes(query.trim().toLowerCase()));

  useLayoutEffect(() => { title.current?.focus(); }, [preview, result]);
  useLayoutEffect(() => { if (problem) alert.current?.focus(); }, [problem]);

  async function inspect() {
    const invalid = checkPlan(plan, eligible);
    if (invalid) return setProblem(invalid);
    setBusy(true);
    setProblem('');
    try {
      const next = await api.post<ImpactPreview>(endpoint + '/preview', plan);
      setPreview(next);
      setDirty(false);
    } catch (e) {
      setProblem(e instanceof ApiError && e.status < 500 ? e.message : 'Could not preview this update. Try again.');
    } finally { setBusy(false); }
  }

  async function send(request: Request) {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      await api.post(endpoint + '/' + request.action, request.body);
      setResult(request.action);
      if (request.action === 'activate') onActivated();
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) {
        setRetry(undefined);
        setStale(e.status === 409);
        setProblem(e.message);
      } else {
        // A lost response may follow a successful commit. Freeze every field,
        // including the original request ID and the precise proposal decision.
        setRetry(request);
        setProblem('Could not confirm this decision. Retry the same request or reload to check its status.');
      }
    } finally { setBusy(false); }
  }

  const label = result === 'activate' ? 'Update approved' : result === 'reject' ? 'Update rejected'
    : result === 'submit' ? 'Sent for owner review' : pending ? 'Pending owner review'
    : preview ? 'Review update' : 'Prepare update';
  return <>
    <header>
      <h1 ref={title} tabIndex={-1} className="set-display scroll-mt-12 text-4xl focus:outline-none">{label}</h1>
      <p className="mt-1 text-base font-medium">{source.title}</p>
      {!result && pending && <p className="mt-1 text-set-dim">Submitted by {pending.author}. Only an owner can approve or reject this update.</p>}
    </header>
    {result ? <div role="status" className="space-y-4">
      <p>{result === 'activate' ? (count ? `The approved procedure was assigned to ${count} ${count === 1 ? 'learner' : 'learners'}.` :
        plan.onboardViewers ? 'The approved procedure will be assigned to new viewers when they join.' :
        'The approved procedure is available. No learners were assigned.') : result === 'submit' ?
        'An owner can review this proposal by opening Prepare update on this path. No lessons have changed.' :
        'The proposal was closed. No lessons have changed.'}</p>
      <button className={action} onClick={reload}>{result === 'activate' ? 'View current update and report' : 'Return to procedure'}</button>
    </div> : <>
      {!preview && active && <section className="border-y border-set-border py-3">
        <h2 className={heading}>Approved edition {active.number}</h2>
        <p className="text-set-dim">{new Date(active.approvedAt).toLocaleString()}</p>
        {active.evidence && <ProcedureEvidence evidence={active.evidence} space={spaceId}/>}
        {(active.workingCopy ?? source.markdown !== active.markdown) && <p className="mt-2 text-set-warn">Saved content differs from the approved edition. Review both versions before publishing.</p>}
        <details><summary className="min-h-11 cursor-pointer py-2 font-medium">View approved lessons</summary>
          {active.lessons?.map((l,i)=><section key={i} className="my-3">
            <h3 className="font-semibold">{i+1}. {l.title}</h3>
            <div className="prose-set text-base">{lessonBody(l.markdown,l.content)}</div>
          </section>) ?? <p className="whitespace-pre-wrap">{active.markdown}</p>}
        </details>
        <ProcedureReport key={active.id} spaceId={spaceId} releaseId={active.id} />
      </section>}
      <fieldset disabled={busy || !!retry} className="min-w-0 space-y-5">
        {!preview ? <>
          <SopSuggestions data={data} plan={plan} endpoint={endpoint} spaceId={spaceId} change={setPlan} />
          <ProcedureLessons key={plan.suggestionId} data={data} spaceId={spaceId} plan={plan} change={setPlan} selectSource={selectSource}
            endpoint={endpoint} added={added} remember={lesson=>setAdded(prev=>({...prev,[lesson.pageId]:lesson}))}/>
          <StudyChoices plan={plan} change={setPlan} count={lessonCount ?? source.lessons?.length ?? 1}/>
          <fieldset className="min-w-0">
            <legend className={heading}>Assign to learners ({count})</legend>
            <p className="my-1 max-w-prose text-set-dim">Check the suggested list. You can keep the current learners and add up to 100 more. Leave it empty to skip current members.</p>
            {eligible.length > 8 && <input type="search" className="set-input my-2 max-md:text-base" placeholder="Find a learner"
              aria-label="Find a learner" value={query} onChange={e => setQuery(e.target.value)} />}
            <div className="max-h-56 divide-y divide-set-border overflow-y-auto border-y border-set-border">
              {matches.map(m => <label key={m.id} className="flex min-h-11 items-center gap-3 py-1">
                <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={plan.assignees.includes(m.id)}
                  onChange={() => setPlan({ ...plan, assignees: toggle(plan.assignees, m.id) })} />
                {m.name}
              </label>)}
              {!matches.length && <p className="py-3 text-set-dim">No learners found.</p>}
            </div>
            {!!count && <button className="min-h-11 underline underline-offset-4"
              onClick={() => setPlan({ ...plan, assignees: [] })}>Clear selection</button>}
          </fieldset>
          <div>
            <label className="flex min-h-11 items-center gap-2 font-medium">
              <input type="checkbox" className="size-4 accent-set-accent" checked={!!plan.onboardViewers}
                onChange={e => setPlan({ ...plan, onboardViewers: e.target.checked })} />
              Assign to new viewers who join later
            </label>
            <p className="max-w-prose text-set-dim">While this release is current, each new viewer gets their own assignment and assessment dates. Choose existing members above.</p>
          </div>
          <ProcedureScenarios forms={plan.forms} onChange={forms => {
            if (!forms) savedForms.current = plan.forms;
            setPlan({ ...plan, forms: forms && !plan.forms ? savedForms.current ?? forms : forms });
          }} />
        </> : <>
          {preview.evidence && <ProcedureEvidence evidence={preview.evidence} space={spaceId}/>}
          <LessonComparison preview={preview} plan={plan} source={source} />
          <StudyPreview study={preview.study}/>
          <section>
            <h2 className={heading}>Affected materials</h2>
            {preview.withdrawsEvidence && <p role="alert" className="my-2 text-set-warn">
              This would withdraw the cited page. Exclude it if it still applies, or choose other evidence.
            </p>}
            <p className="my-1 max-w-prose text-set-dim">Approval pauses linked study material, practice, games and enrollment rules. Related pages are withheld from current agent guidance. Review paused items in Alignment. Exclude unrelated matches.</p>
            <ul className="divide-y divide-set-border border-y border-set-border">
              {preview.materials.map(m => {
                const excluded = plan.excludeIds.includes(m.id);
                return <li key={m.kind + m.id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-2">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="font-medium">{m.title}</p>
                    <p className="text-set-dim">{kinds[m.kind]} · {m.reason}</p>
                  </div>
                  {pending || m.required ? <span>{excluded ? 'Excluded' : m.required ? 'Required' : 'Included'}</span> :
                    <label className="flex min-h-11 items-center gap-2">
                      <input type="checkbox" aria-label={`Exclude ${m.title}`} className="size-4 accent-set-accent"
                        checked={excluded} onChange={() => {
                          setPlan({ ...plan, excludeIds: toggle(plan.excludeIds, m.id) });
                          setDirty(true);
                        }} />Exclude
                    </label>}
                </li>;
              })}
            </ul>
            {preview.truncated && <p role="alert" className="mt-2 text-set-warn">The materials list is incomplete. Resolve the outstanding matches before approval.</p>}
          </section>
          {preview.connections && <RelatedItems space={spaceId} data={preview.connections}
            names={new Map([...(preview.lessons ?? []).map(l => [l.pageId, l.title] as const),
              ...preview.materials.map(m => [m.id, m.title] as const)])} />}
          {!!dependencies.length && <section aria-label="Related approved procedures">
            <h2 className={heading}>Related approved procedures</h2>
            {blocked && <p role="alert" className="my-2 text-set-err">Resolve conflicting instructions before submitting this update. Edit the proposal or review the other procedure.</p>}
            <ul className="divide-y divide-set-border">
              {dependencies.map(d => <li key={d.pageId} className="py-3">
                <Link className="font-medium underline underline-offset-4" target="_blank" rel="noopener noreferrer"
                  to={editionUrl(spaceId,d.pathId,d.editionId)}>{d.title} (opens in a new tab)</Link>
                <p className={d.conflict ? 'text-set-err' : 'text-set-dim'}>{d.reason}</p>
                <p className="mt-1 whitespace-pre-wrap">{d.excerpt}</p>
              </li>)}
            </ul>
          </section>}
          <section>
            <h2 className={heading}>Learners to notify ({count})</h2>
            <p>{learners.join(', ') || 'No learners selected.'}</p>
            <p className="mt-1 font-medium">{plan.onboardViewers ? 'New viewers will also receive this procedure when they join.' : 'New viewers will not be enrolled automatically.'}</p>
          </section>
          <ProcedureScenarios forms={plan.forms} />
          <p className="max-w-prose border-l-2 border-set-accent pl-3">{plan.restoreEditionId
            ? 'Approval reissues the selected edition. The current page drafts stay in place.'
            : 'Approval saves the reviewed edits and publishes all lessons together.'} Previous acknowledgements stay on record.</p>
        </>}
      </fieldset>
      {problem && <div ref={alert} tabIndex={-1} role="alert" className="text-set-err focus:outline-none">{problem}</div>}
      {stale && pending && <p>Reject an outdated proposal before asking the editor to submit a new one.</p>}
      {stale && !pending && <p>Copy any edits you need before reloading. Your local draft will be discarded.</p>}
      <div className="flex flex-wrap items-center gap-3 border-t border-set-border pt-4">
        {pending && canApprove && !retry && <button className={action} disabled={busy}
          onClick={() => void send({ action: 'reject', body: { proposalId: pending.id } })}>Reject update</button>}
        {retry || stale ? <>
          <button className={action} disabled={busy} onClick={reload}>Reload saved procedure</button>
          {retry && <button className={primary} disabled={busy} onClick={() => void send(retry)}>Retry request</button>}
        </> : <>
          {preview && !pending && <button className={action} disabled={busy}
            onClick={() => { setPreview(undefined); setProblem(''); }}>Edit update</button>}
          {!preview || dirty ? <button className={primary} disabled={busy} onClick={() => void inspect()}>
            {busy ? 'Checking…' : dirty ? 'Refresh preview' : 'Preview update'}
          </button> : <>
            {(!pending || canApprove) && <button className={primary} disabled={busy || preview.truncated || blocked}
              onClick={() => void send({ action: canApprove ? 'activate' : 'submit',
                body: { plan, digest: preview.digest, requestId: uuid(), proposalId: pending?.id } })}>
              {busy ? 'Saving…' : !canApprove ? 'Send for owner review' : count || plan.onboardViewers ? 'Approve and assign' : 'Approve and publish'}
            </button>}
          </>}
        </>}
      </div>
    </>}
  </>;
}
