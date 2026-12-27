import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { confirmDialog } from '../components/Confirm';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';
import { notebookAccess } from '../lib/notebookAccess';
import DemonstrationRecorder from '../components/DemonstrationRecorder';
import DemonstrationReview from '../components/DemonstrationReview';

type Notebook = { id: string; title: string };
type Source = { id: string; name: string; kind: string; status: string };
type Summary = { id: string; name: string; status: string; parent_id?: string; demonstration_id?: string };
type DraftList = { drafts: Summary[]; canEdit: boolean; canDemonstrate: boolean };
type Plan = { description: string; prerequisites: string[]; outputs: string[]; checks: string[]; pitfalls: string[]; gaps: string[];
  steps: { title: string; action: string; expected: string; verify: string; evidence: { sourceId: string; quote: string }[] }[] };
type Draft = { id: string; input: { name: string; goal: string }; plan: Plan; evidence: { id: string; name: string; digest: string }[];
  content_hash: string; status: string; reviewed_at: string | null; parent_id?: string; demonstration_id?: string };
const ROBOT_GOAL = 'Use the demonstrated workflow to create a robotic part in Blender and import it into an Unreal Engine simulation. Produce the editable Blender project, exported asset and an imported Unreal asset. Verify scale, axes, pivots, hierarchy, materials and collision against the evidence; mark every unsupported step as a gap. Do not operate physical hardware.';

export default function SkillLabView() {
  const { spaceId } = useParams();
  const [search] = useSearchParams();
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [notebookId, setNotebookId] = useState('');
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const access = notebookAccess(space);
  const sourceList = useApiResource<{ sources: Source[] }>(notebookId ? '/notebooks/' + notebookId : null);
  const sources = sourceList.data?.sources ?? [];
  const checking = sources.some(s => ['pending', 'chunking', 'embedding'].includes(s.status));
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Summary[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [servers, setServers] = useState<{ server: string; purpose: string }[]>([]);
  const aliasPanel = useRef<HTMLDetailsElement>(null);
  const [notes, setNotes] = useState('');
  const [noteName, setNoteName] = useState('Teaching notes');
  const [planJson, setPlanJson] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [canRecord, allowRecording] = useState(false);
  const [recording, record] = useState(false);
  const [reviewedFrames, setReviewedFrames] = useState<string[]>([]);
  const [editing, edit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [feedbackAt, setFeedbackAt] = useState<'top' | 'source' | 'form' | 'draft'>('top');
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const live = useRef(true), inFlight = useRef(false);
  const base = `/spaces/${spaceId}/skill-drafts`;
  const linkedDraft = search.get('draft');

  const showDraft = (value: Draft) => {
    if (!live.current) return;
    setDraft(value); setPlanJson(JSON.stringify(value.plan, null, 2)); setAcknowledged(false);
    setReviewedFrames([]); edit(false);
  };
  const refreshDrafts = async () => {
    const result = await api.get<DraftList>(base);
    if (live.current) { setDrafts(result.drafts); setCanEdit(result.canEdit); allowRecording(result.canDemonstrate); }
  };
  const { reload: refreshSources } = sourceList;
  useEffect(() => {
    if (!checking || sourceList.loading || sourceList.error) return;
    const timer = window.setTimeout(refreshSources, 3000);
    return () => window.clearTimeout(timer);
  }, [checking, sourceList.loading, sourceList.error, refreshSources]);
  useEffect(() => {
    if (!draft?.id) return;
    const article = document.getElementById('skill-preview');
    article?.focus({ preventScroll: true });
    article?.scrollIntoView({ block: 'start' });
  }, [draft?.id, loading]);
  useEffect(() => {
    if (error || notice) feedbackRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error, notice]);

  const run = async (label: string, action: () => Promise<void>, at: typeof feedbackAt = 'draft') => {
    if (inFlight.current) return;
    setFeedbackAt(at);
    inFlight.current = true; setBusy(label); setError(''); setNotice('');
    try { await action(); }
    catch (e) { if (live.current) setError(e instanceof Error ? e.message : 'Request failed'); }
    finally { inFlight.current = false; if (live.current) setBusy(''); }
  };
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setLoadError(false); setError('');
    record(false); setDraft(null); setNotebookId(''); allowRecording(false);
    Promise.all([api.get<{ notebooks: Notebook[] }>(`/spaces/${spaceId}/notebooks`), api.get<DraftList>(base)])
      .then(([n, d]) => { if (!cancelled) { setNotebooks(n.notebooks); setDrafts(d.drafts); setCanEdit(d.canEdit); allowRecording(d.canDemonstrate);
        if (d.canEdit && n.notebooks.length === 1) setNotebookId(n.notebooks[0].id); } })
      .catch(() => { if (!cancelled) setLoadError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [spaceId, attempt]);
  useEffect(() => {
    if (!linkedDraft) return;
    let cancelled = false;
    api.get<{ draft: Draft }>(`${base}/${encodeURIComponent(linkedDraft)}`).then(r => { if (!cancelled) showDraft(r.draft); })
      .catch(e => { if (!cancelled) { setFeedbackAt('top'); setError(e.message || 'Could not open skill'); } });
    return () => { cancelled = true; };
  }, [linkedDraft, spaceId, attempt]);

  const selected = sourceIds.filter(id => sources.some(s => s.id === id && s.status === 'ready'));
  const skillName = name.trim().toLowerCase().replace(/\s+/g, '-');
  const validName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skillName);
  const requirements = servers.map(s => ({ server: s.server.trim(), purpose: s.purpose.trim() }))
    .filter(s => s.server || s.purpose);
  const invalidServer = requirements.some(s => !/^[a-zA-Z0-9_-]+$/.test(s.server) || !s.purpose);

  const download = async () => {
    if (!draft) return;
    const res = await api.raw(`${base}/${draft.id}/export.zip`);
    if (!res.ok) { const body = await res.json().catch(() => ({})); throw new Error(body.error || 'Export failed'); }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = `${draft.input.name}.zip`;
    document.body.appendChild(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (live.current) setNotice('Download started. Review the files before placing the skill folder in .agents/skills.');
  };
  const bullets = (items: string[]) => items.length ? <ul className="list-disc pl-5 space-y-1">{items.map((item, i) => <li key={i}>{item}</li>)}</ul> : <p className="text-set-dim">None documented.</p>;

  const area = feedbackAt === 'draft' && !draft ? 'top' : feedbackAt;
  const feedback = (error || busy || notice) && <p ref={feedbackRef} role={error ? 'alert' : 'status'}
    className={'scroll-my-4 text-sm ' + (error ? 'text-set-err' : 'text-set-dim')}>{error || busy || notice}</p>;

  return <div className="set-view !max-w-6xl space-y-5 [overflow-wrap:anywhere]">
    <header className="flex flex-wrap justify-between items-center gap-3">
      <h1 className="set-display text-4xl text-set-text">Teach AI</h1>
      <Link className="set-btn inline-flex min-h-11 items-center" to={`/app/space/${spaceId}/notebooks`}>Notebooks</Link>
    </header>
    {area === 'top' && feedback}
    {loading ? <p role="status">Loading skills…</p> : loadError ? <p role="alert">
      Couldn’t load skills and notebooks. <button className="set-btn min-h-11" onClick={() => setAttempt(n => n + 1)}>Try again</button>
    </p> : <>
      {canRecord && notebooks.length > 0 && <section className="flex flex-wrap items-center gap-3 justify-between text-sm">
        <p className="min-w-[12rem] flex-1 text-set-dim">Build a skill from notebook sources or selected stills of one window.</p>
        <button className="set-btn min-h-11" disabled={!!busy} onClick={() => { setNotice(''); setError(''); record(true); }}>Record a demonstration</button>
        {recording && <DemonstrationRecorder<Draft> key={spaceId} base={base} notebooks={notebooks} notebook={notebookId}
          close={() => record(false)} saved={value => {
            record(false); showDraft(value);
            void run('Refreshing drafts…', async () => {
              await refreshDrafts();
              setNotice('Draft saved. Review each frame before approval.');
            });
          }} />}
      </section>}
      {!canEdit && <p className="text-sm text-set-dim">You can read skills and export approved versions. Ask the owner for permission to edit or approve them.</p>}
      <div className={canEdit ? 'grid lg:grid-cols-2 gap-5 items-start' : 'max-w-3xl'}>
        {canEdit && <section className="set-card min-w-0 p-4 md:p-5 space-y-4" aria-labelledby="teaching-material">
          <h2 id="teaching-material" className="font-semibold">Notebook sources</h2>
          {!notebooks.length ? access.notebooks ?
            <Link className="set-btn-primary inline-flex min-h-11 items-center" to={`/app/space/${spaceId}/notebooks`}>Create a notebook</Link>
            : <p className="text-sm text-set-dim">Ask an editor to create a notebook for your sources.</p>
            : <label className="block text-sm">Notebook
              <select className="set-input mt-1 min-h-11" value={notebookId} disabled={!!busy}
                onChange={e => { setSourceIds([]); setNotebookId(e.target.value); setNotice(''); setError(''); }}>
                <option value="">Choose a notebook</option>{notebooks.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
              </select>
            </label>}
          {notebookId && <>
            {sourceList.error ? <p role="alert" className="text-sm">
              Couldn’t load sources. <button className="set-btn min-h-11" onClick={refreshSources}>Try again</button>
            </p> : !sourceList.data ? <p role="status" className="text-sm">Loading sources…</p> : <>
              <div className="flex items-center justify-between gap-2 text-sm">
                <span role="status" className="text-set-dim">{selected.length} selected · 12 max{checking ? ' · Indexing…' : ''}</span>
                <button className="set-btn min-h-11" disabled={!!busy || sourceList.loading} onClick={refreshSources}>Refresh</button>
              </div>
              {!sources.length ? <p className="text-sm text-set-dim">No sources in this notebook.</p> : <>
                <div className="max-h-64 overflow-auto divide-y divide-set-border">
                  {sources.map(s => <label key={s.id} className="flex min-h-11 gap-3 items-center py-2 text-sm">
                    <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={selected.includes(s.id)}
                      disabled={!!busy || s.status !== 'ready' || (!selected.includes(s.id) && selected.length >= 12)}
                      onChange={e => setSourceIds(e.target.checked ? [...selected, s.id] : selected.filter(id => id !== s.id))} />
                    <span className="min-w-0 flex-1">{s.name}</span>
                    <span className="text-xs text-set-dim">{s.status === 'ready' ? s.kind.toUpperCase()
                      : s.status === 'error' ? 'Indexing failed' : 'Indexing…'}</span>
                  </label>)}
                </div>
                <p className="text-xs text-set-dim">Select up to 60,000 characters across ready sources.</p>
              </>}
            </>}
            {access.sources && <details className="border-t border-set-border">
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Add notes or upload files</summary>
              <fieldset disabled={!!busy} className="min-w-0 space-y-3 text-sm">
                <label className="block">Source name<input className="set-input mt-1 min-h-11" maxLength={200} value={noteName} onChange={e => setNoteName(e.target.value)} /></label>
                <label className="block">Notes or transcript<textarea className="set-input mt-1 min-h-28" maxLength={60000} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Include the steps, results and checks." /></label>
                <button className="set-btn min-h-11" disabled={!notes.trim() || !noteName.trim()} onClick={() => void run('Saving source…', async () => {
                  await api.post(`/notebooks/${notebookId}/sources`, { name: noteName.trim(), text: notes, kind: 'txt' });
                  if (live.current) { setNotes(''); setNotice('Source saved to the notebook.'); refreshSources(); }
                }, 'source')}>Save source</button>
                <label className="block">Upload files
                  <input className="block w-full min-h-11 mt-2" type="file" multiple accept=".pdf,.md,.markdown,.txt,.srt,.vtt,.csv,.json" onChange={e => {
                    const files = Array.from(e.target.files ?? []); e.target.value = '';
                    if (!files.length) return;
                    if (files.length > 12 || files.some(f => f.size > 20 * 1024 * 1024 || !/\.(pdf|md|markdown|txt|srt|vtt|csv|json)$/i.test(f.name))) { setFeedbackAt('source'); setNotice(''); setError('Choose up to 12 PDFs or text files, each 20 MB or smaller.'); return; }
                    void run('Uploading…', async () => {
                      await api.upload(`/notebooks/${notebookId}/sources`, files);
                      if (live.current) { refreshSources(); setNotice('Files uploaded to the notebook.'); }
                    }, 'source');
                  }} />
                </label>
                {area === 'source' && feedback}
                <p className="text-xs text-set-dim">Up to 12 PDFs or text files, 20 MB each. For video, upload a transcript with timestamps and observations.</p>
              </fieldset>
            </details>}
          </>}
          {notebookId && <fieldset disabled={!!busy} className="min-w-0 border-t border-set-border pt-4 space-y-3 text-sm">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h3 className="font-semibold">Skill details</h3>
            </div>
            <label className="block">Skill name
              <input className="set-input mt-1 min-h-11" maxLength={60} value={name} aria-describedby="skill-name-hint"
                aria-invalid={!!name.trim() && !validName} onChange={e => setName(e.target.value)} placeholder="Shift handover" />
            </label>
            <p id="skill-name-hint" className="text-set-dim empty:hidden">{name.trim() && (validName
              ? <code>{skillName}/SKILL.md</code> : 'Use letters a–z, numbers and single spaces or hyphens between words.')}</p>
            <label className="block">Goal and success criteria
              <textarea className="set-input mt-1 min-h-24" maxLength={2000} value={goal}
                placeholder="What should the agent do, and how will you check the result?"
                aria-describedby="skill-goal-hint" onChange={e => setGoal(e.target.value)} />
            </label>
            <p id="skill-goal-hint" className="text-set-dim empty:hidden">
              {goal.trim() && goal.trim().length < 10 && 'Use at least 10 characters.'}
            </p>
            <details ref={aliasPanel}>
              <summary className="cursor-pointer py-3 font-medium">MCP requirements {requirements.length ? '(' + requirements.length + ')' : '(optional)'}</summary>
              <button className="set-btn-ghost min-h-11 text-sm" onClick={async () => {
                if ((name || goal || requirements.length) && !await confirmDialog({
                  title: 'Use the robotics example?', body: 'This replaces the name, goal and MCP requirements. Your selected sources stay the same.',
                  confirmLabel: 'Use example',
                })) return;
                setName('robotic-part-blender-to-unreal'); setGoal(ROBOT_GOAL);
                setServers([
                  { server: 'blender', purpose: 'Inspect and author the demonstrated robotic part, then export the agreed asset format' },
                  { server: 'unreal', purpose: 'Import and inspect the asset in a disposable Unreal simulation project' },
                ]);
                if (aliasPanel.current) aliasPanel.current.open = true;
              }}>Use robotics example</button>
              <p className="text-set-dim">List the servers the skill needs. This won’t install, connect or authorize them.</p>
              {servers.map((s, i) => <div key={i} className="my-3 space-y-2 rounded-lg border border-set-border p-3">
                <label className="block">Server name
                  <input className="set-input mt-1 min-h-11" maxLength={64} value={s.server} autoCapitalize="none"
                    onChange={e => setServers(servers.map((item, index) => index === i ? { ...item, server: e.target.value } : item))} />
                </label>
                <label className="block">Purpose
                  <textarea className="set-input mt-1 min-h-16" maxLength={400} value={s.purpose}
                    onChange={e => setServers(servers.map((item, index) => index === i ? { ...item, purpose: e.target.value } : item))} />
                </label>
                <button className="set-btn-ghost min-h-11 text-sm" onClick={() => setServers(servers.filter((_, index) => i !== index))}
                  aria-label={`Remove server ${s.server || i + 1}`}>Remove server</button>
              </div>)}
              {servers.length < 8 && <button className="set-btn mt-2 min-h-11" onClick={() => setServers([...servers, { server: '', purpose: '' }])}>Add server</button>}
            </details>
            {invalidServer && <p role="alert">Enter a server name and purpose for each requirement. Names can contain letters, numbers, hyphens and underscores.</p>}
            <p className="text-set-dim">Creating a draft sends selected sources to your configured AI provider. Review the instructions before exporting.</p>
            <button className="set-btn-primary w-full min-h-11"
              disabled={!selected.length || !!sourceList.error || !validName || goal.trim().length < 10 || invalidServer}
              onClick={() => void run('Creating skill draft…', async () => {
                const result = await api.post<{ draft: Draft }>(base, {
                  notebookId, sourceIds: selected, name: skillName, goal: goal.trim(), mcpRequirements: requirements,
                });
                showDraft(result.draft); await refreshDrafts();
              }, 'form')}>Create skill draft</button>
            {area === 'form' && feedback}
          </fieldset>}
        </section>}
        <section className="min-w-0 space-y-4" aria-labelledby="reviewed-skills">
          <div className="set-card p-4 md:p-5 space-y-3"><h2 id="reviewed-skills" className="font-semibold text-set-text">Skill drafts{drafts.length === 50 && <span className="text-xs font-normal text-set-dim"> · Latest 50</span>}</h2>
            {!drafts.length ? <p className="text-sm text-set-dim">No skill drafts yet.</p> :
              <div className="max-h-48 overflow-auto space-y-2">{drafts.map(d => <button key={d.id} className={`set-card p-3 w-full flex justify-between gap-3 text-left text-sm ${draft?.id === d.id ? 'border-set-accent/60' : ''}`}
                disabled={!!busy} onClick={() => void run('Opening skill draft…', async () => showDraft((await api.get<{ draft: Draft }>(`${base}/${d.id}`)).draft))}>
                <span className="break-all">{d.name}{d.parent_id ? ' · revision' : ''}{d.demonstration_id ? ' · demonstration' : ''}</span><span className="text-xs text-set-dim shrink-0">{d.status}</span></button>)}</div>}
          </div>
          {draft && <article id="skill-preview" tabIndex={-1} aria-labelledby="skill-title" className="set-card scroll-mt-4 p-4 md:p-5 space-y-4 text-sm break-words">
            <header><p className="text-xs font-medium text-set-dim"><span className="capitalize">{draft.status}</span> · Execution untested</p>
              <h2 id="skill-title" className="text-lg font-semibold mt-1">{draft.input.name}</h2><p className="text-set-dim mt-2">{draft.plan.description}</p></header>
            {area === 'draft' && notice && feedback}
            {!!draft.plan.prerequisites.length && <div><h3 className="font-semibold mb-2">Prerequisites</h3>{bullets(draft.plan.prerequisites)}</div>}
            {draft.demonstration_id ? <DemonstrationReview key={draft.id} path={base + '/' + draft.id}
              steps={draft.plan.steps} editable={canRecord} busy={!!busy} reviewed={reviewedFrames}
              review={value => { setReviewedFrames(value); setAcknowledged(false); }} editing={edit}
              save={steps => void run('Saving a new candidate…', async () => {
                const plan = { ...draft.plan, steps, outputs: [steps.at(-1)!.expected] };
                const result = await api.post<{ draft: Draft }>(base + '/' + draft.id + '/revisions', { expectedHash:draft.content_hash, plan });
                showDraft(result.draft); await refreshDrafts();
                setNotice('Correction saved. Review each frame again before approving this revision.');
              })} /> : draft.plan.steps.map((step, i) => <section key={i} className="border-t border-set-border pt-3 space-y-2">
              <h3 className="font-semibold">{i + 1}. {step.title}</h3><p className="whitespace-pre-wrap">{step.action}</p>
              <div><h4 className="font-medium">Expected result</h4><p>{step.expected}</p></div>
              <div><h4 className="font-medium">How to check</h4><p>{step.verify}</p></div>
              <details><summary className="cursor-pointer text-set-dim">Inspect source evidence</summary>{step.evidence.map((e, j) => <blockquote key={j} className="border-l-2 border-set-border pl-3 my-3">
                <p className="text-xs text-set-dim mb-1">{draft.evidence.find(s => s.id === e.sourceId)?.name || e.sourceId}</p><p className="whitespace-pre-wrap">{e.quote}</p>
              </blockquote>)}</details>
            </section>)}
            <div><h3 className="font-semibold mb-2">Required artifacts</h3>{bullets(draft.plan.outputs)}</div>
            <div><h3 className="font-semibold mb-2">Acceptance checks — not run</h3>{bullets(draft.plan.checks)}</div>
            {!!draft.plan.pitfalls.length && <div><h3 className="font-semibold mb-2">Pitfalls and recovery</h3>{bullets(draft.plan.pitfalls)}</div>}
            <div><h3 className="font-semibold mb-2">Evidence gaps</h3>{bullets(draft.plan.gaps)}</div>
            {canEdit && !draft.demonstration_id && <details className="border-t border-set-border pt-3"><summary className="cursor-pointer">Edit procedure as a new revision</summary>
              <label className="block mt-3 text-xs">Structured procedure JSON<textarea className="set-input w-full min-h-64 mt-2 font-mono text-xs" aria-label="Structured procedure JSON" maxLength={90000} value={planJson} disabled={!!busy} onChange={e => setPlanJson(e.target.value)} /></label>
              <button className="set-btn mt-2" disabled={!!busy} onClick={() => void run('Saving an unapproved revision…', async () => {
                let plan: unknown; try { plan = JSON.parse(planJson); } catch { throw new Error('The procedure editor requires valid JSON.'); }
                const result = await api.post<{ draft: Draft }>(`${base}/${draft.id}/revisions`, { expectedHash: draft.content_hash, plan });
                showDraft(result.draft); await refreshDrafts();
              })}>Save as new draft</button>
            </details>}
            {area === 'draft' && !notice && feedback}
            {canEdit && !editing && draft.status === 'draft' && <div className="border-t border-set-border pt-4 space-y-3">
              {draft.demonstration_id && <p className="text-set-dim">{reviewedFrames.length} of {draft.plan.steps.length} frames reviewed</p>}
              <label className="flex gap-3 items-start"><input type="checkbox" className="mt-1" disabled={!!busy || (!!draft.demonstration_id && reviewedFrames.length !== draft.plan.steps.length)} checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} />
                <span>I reviewed the instructions, source quotes, usage rights and private content. Approval does not verify app execution or hardware safety.</span></label>
              <button className="set-btn-primary w-full" disabled={!!busy || !acknowledged} onClick={() => void run('Approving this exact revision…', async () => {
                showDraft((await api.post<{ draft: Draft }>(`${base}/${draft.id}/review`, {
                  expectedHash: draft.content_hash, acknowledgeUnverified: true,
                  ...(draft.demonstration_id ? { reviewedFrames: draft.plan.steps.map(s => s.evidence[0].sourceId).filter(id => reviewedFrames.includes(id)) } : {}),
                })).draft); await refreshDrafts();
              })}>Approve instructions</button>
            </div>}
            <div className="flex flex-wrap gap-2">
              {!editing && draft.status === 'approved' && <button className="set-btn-primary" disabled={!!busy} onClick={() => void run('Checking sources and exporting skill…', download)}>Download Codex skill ZIP</button>}
              {canEdit && draft.status !== 'revoked' && <button className="set-btn min-h-11" disabled={!!busy} onClick={() => void run('Revoking future exports…', async () => {
                showDraft((await api.post<{ draft: Draft }>(`${base}/${draft.id}/revoke`)).draft); await refreshDrafts();
              })}>Revoke</button>}
              {canEdit && <button className="set-btn min-h-11" disabled={!!busy} onClick={async () => {
                if (!await confirmDialog({ title: 'Delete this draft?', body: 'Downloaded copies cannot be recalled.', confirmLabel: 'Delete draft', danger: true })) return;
                void run('Deleting draft…', async () => { await api.del(`${base}/${draft.id}`); if (live.current) setDraft(null); await refreshDrafts(); });
              }}>Delete draft</button>}
            </div>
            <p className="text-xs text-set-dim">SET exports instructions, citations, source hashes and checks without running the skill or training a model. Source changes block export. Revoking access can’t recall downloaded copies.</p>
          </article>}
        </section>
      </div>
    </>}
  </div>;
}
