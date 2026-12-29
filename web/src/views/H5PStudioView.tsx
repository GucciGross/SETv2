import { useEffect, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Archive, Copy, Download, History, Monitor, Play, Smartphone } from 'lucide-react';
import { api } from '../lib/api';
import { LinkedNotes } from '../notes/LinkedNotes';
import { useApp } from '../stores/app';
import PlacementPicker from '../components/h5p/PlacementPicker';
import { useAgentContext } from '@copilotkit/react-core/v2';
import '../components/h5p/activityTabs.css';
import H5PFrame from '../components/h5p/H5PFrame';
import AuthorReview from '../components/h5p/AuthorReview';
import CardSourceReview, { useCardReview } from '../components/h5p/CardSourceReview';
import { SourceCards } from '../components/h5p/SourceCards';
import H5PNativeEditor from '../components/h5p/H5PNativeEditor';
import ReplyCards from '../components/h5p/ReplyCards';
import StudioLibrary, { LoadError } from '../components/h5p/StudioLibrary';
import { useApiResource } from '../lib/useApiResource';
import { activityApi, downloadActivity, studioPath, type H5PActivity } from '../components/h5p/api';

export default function H5PStudioView() {
  const { spaceId, activityId } = useParams();
  const [params] = useSearchParams();
  const request = params.get('fromReply');
  if (!activityId && spaceId && request !== null)
    return <ReplyCards key={spaceId + request} spaceId={spaceId} request={request}/>;
  return spaceId ? activityId ? <ActivityWorkspace key={spaceId + activityId} spaceId={spaceId} id={activityId} /> : <StudioLibrary key={spaceId} spaceId={spaceId} /> : null;
}
function ActivityWorkspace({ spaceId, id }: { spaceId: string; id: string }) {
  const [params] = useSearchParams();
  const preview = params.get('preview') === '1';
  const navigate = useNavigate();
  const [activity, setActivity] = useState<H5PActivity | null>(null), [tab, setTab] = useState<'edit' | 'preview' | 'play' | 'history' | 'results'>('edit');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false), [width, setWidth] = useState('full');
  const pathsEnabled = useApp(s => s.currentSpaceId === spaceId && s.surfaces.paths);
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState('');
  const initial = useApiResource<{ activity: H5PActivity }>(activityApi(id));
  const revisions = useApiResource<{ revisions: Array<{ revision: number; title: string; created_at: string; published_at: string | null; author: string | null }> }>(
    tab === 'history' && activity?.canEdit && !activity.archived ? activityApi(id, '/revisions') : null);
  const scores = useApiResource<{ results: Array<{ revision: number; learner: string; score: number; max_score: number; updated_at: string }> }>(
    tab === 'results' && activity && !activity.archived ? activityApi(id, '/results') : null);
  const source = useCardReview(activity?.spaceId === spaceId ? activity : null);
  const [remake, setRemake] = useState(false);
  const leaveWarning = useRef('');
  const remakeTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (remake) remakeTitle.current?.focus(); }, [remake]);
  const blocker = useBlocker(() => dirty || !!leaveWarning.current);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (confirm(leaveWarning.current || 'Leave the editor and discard unsaved changes?')) {
      setDirty(false);
      blocker.proceed();
    } else blocker.reset();
  }, [blocker]);
  useEffect(() => { const warn = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ''; } }; window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn); }, [dirty]);
  useEffect(() => {
    const loaded = initial.data?.activity;
    if (!loaded) return;
    setActivity(loaded);
    setTab(!loaded.canEdit ? 'play' : preview && loaded.draftRevision ? 'preview' : 'edit');
  }, [initial.data, preview]);
  useAgentContext({ description: 'H5P Studio activity. Drafts require explicit publication; client practice results do not change assessed grades.', value: activity ? JSON.stringify(activity) : initial.error ? 'H5P activity unavailable' : 'Loading H5P activity' });
  const switchTab = (next: typeof tab) => {
    if (next === tab || (dirty && !confirm('Discard unsaved editor changes?'))) return;
    setDirty(false); setError(''); setNotice(''); setTab(next);
  };
  const act = async (operation: () => Promise<void>) => { setBusy(true); setError(''); setNotice(''); try { await operation(); } catch (reason: any) { setError(reason.message); } finally { setBusy(false); } };
  if (!activity) return <div className="p-6">{initial.error ? <LoadError label="this activity" retry={initial.reload} /> : <p role="status">Loading activity…</p>}<Link className="set-btn inline-block mt-3" to={studioPath(spaceId)}>Back to Studio</Link></div>;
  if (remake && source.origin) return <section className="mx-auto max-w-5xl px-4 py-5 md:p-8" aria-labelledby="new-cards">
    <h1 id="new-cards" className="set-display mb-1 break-words text-3xl" tabIndex={-1} ref={remakeTitle}>New cards from {source.latest?.origin.title ?? source.origin.title}</h1>
    <p className="mb-5 break-words text-sm text-set-dim">Saving creates a separate draft. “{activity.title}” stays unchanged.</p>
    <SourceCards spaceId={spaceId} choices={[source.origin]} mode="remake" leaveWarning={leaveWarning} onCancel={() => setRemake(false)}/>
  </section>;
  const canPlace = pathsEnabled && activity.spaceId === spaceId && activity.canEdit && !activity.archived &&
    !!activity.publishedRevision && !activity.hasUnpublishedChanges;
  const reviewPublication = () => {
    setPicking(false);
    void act(async () => {
      const { activity: latest } = await api.get<{ activity: H5PActivity }>(activityApi(id));
      setActivity(latest);
      setTab(latest.publishedRevision ? 'play' : 'edit');
    });
  };
  const publish = (value: boolean) => void act(async () => {
    try {
      const result = await api.post(activityApi(id, value ? '/publish' : '/unpublish'), {
        expectedRevision: activity.draftRevision, expectedSource: value ? source.expectedSource : undefined,
      });
      setActivity(result.activity);
      setNotice(value ? 'Published. Learners can now open this revision.' : 'Unpublished. Previous launches have been revoked.');
    } catch (reason) {
      if (value && source.origin) source.reload();
      throw reason;
    }
  });
  return <section aria-labelledby="studio-activity" className="h-full overflow-y-auto p-4 md:p-6 min-w-0">
    <div className="max-w-6xl mx-auto">
      <Link className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-set-dim hover:text-set-text" to={studioPath(spaceId)}><ArrowLeft size={13} />H5P Studio</Link>
      <header className="flex justify-between gap-4 flex-wrap mb-4">
        <div className="min-w-0">
          <h1 id="studio-activity" className="set-display text-[1.875rem] sm:text-4xl break-words">{activity.title}</h1>
          {!!activity.publishedRevision && !activity.archived && !dirty &&
            <LinkedNotes space={spaceId} kind="activity" id={id} title={activity.title}/>}
          {activity.canEdit && <p className="text-xs text-set-dim mt-1">
            {activity.library && <span title={activity.library}>{activity.library === 'H5P.Dialogcards 1.9' ? 'Dialog Cards' : activity.library} · </span>}
            {activity.archived ? 'Archived' : activity.publishedRevision ? `Published revision ${activity.publishedRevision}` : 'Unpublished'}
            {dirty ? ' · Unsaved changes' : activity.hasUnpublishedChanges && !!activity.draftRevision && ` · Draft ${activity.draftRevision}`}
          </p>}
        </div>
        {activity.canEdit && <div className="flex gap-2 flex-wrap items-start">
          {canPlace ? <button type="button" className="set-btn-primary min-h-11 text-sm"
            aria-haspopup="dialog" disabled={busy || dirty}
            onClick={e => { e.currentTarget.focus({ preventScroll: true }); setPicking(true); }}>Add to learning path</button>
            : !activity.archived && !!activity.draftRevision && <button className="set-btn-primary min-h-11 text-sm"
              disabled={busy || dirty || !activity.draftRevision || !activity.hasUnpublishedChanges || source.loading}
              aria-haspopup={source.needsReview ? 'dialog' : undefined}
              title={dirty ? 'Save the editor before publishing' : 'Make the saved draft available to learners'}
              onClick={e => {
                if (source.needsReview) { e.currentTarget.focus(); source.open('publish'); }
                else publish(true);
              }}>Publish saved draft</button>}
          {!!activity.publishedRevision && !activity.archived && <button className="set-btn text-sm" disabled={busy || dirty} onClick={() => { if (confirm('Unpublish this activity everywhere in this workspace?')) publish(false); }}>Unpublish</button>}
          {!!activity.draftRevision && <button className="set-btn" aria-label="Export H5P package" title="Export .h5p" disabled={busy || activity.archived} onClick={() => void act(() => downloadActivity(activity))}><Download size={16} /></button>}
          {!!activity.draftRevision && <button className="set-btn" aria-label="Duplicate activity" title="Duplicate" disabled={busy || dirty} onClick={() => void act(async () => { const result = await api.post(activityApi(id, '/duplicate')); navigate(studioPath(spaceId, result.activity.id)); })}><Copy size={16} /></button>}
          <button className="set-btn flex gap-1 items-center text-xs" disabled={busy || dirty} onClick={() => void act(async () => { if (!activity.archived && !confirm('Archive this activity everywhere? Learner access will stop. You can restore it later.')) return; const result = await api.patch(activityApi(id), { archived: !activity.archived }); setActivity(result.activity); })}><Archive size={14} />{activity.archived ? 'Restore activity' : 'Archive'}</button>
        </div>}
      </header>
      {canPlace && picking && <PlacementPicker activity={activity} close={() => setPicking(false)} review={reviewPublication}/>}
      {source.origin ? <CardSourceReview activity={activity} review={source} busy={busy} dirty={dirty}
        publish={() => publish(true)} remake={() => setRemake(true)}/>
        : activity.canEdit && (tab === 'preview' || tab === 'edit') && <AuthorReview activity={activity} />}
      {error && <p role="alert" className="set-card p-3 border-red-500/40 text-sm mb-4">{error}</p>}
      {(notice || busy) && <p role="status" className="text-sm text-set-dim mb-3">{busy ? 'Applying changes…' : notice}</p>}
      {!activity.archived ? <>
        {(!activity.canEdit || !!activity.draftRevision) && <div className="flex flex-wrap justify-between items-end gap-x-3 gap-y-1 mb-3 border-b border-set-border">
          <nav className="set-activity-tabs flex flex-wrap gap-x-4 sm:gap-x-6" aria-label="Activity workspace sections">
            {activity.canEdit && <><button aria-pressed={tab === 'edit'} onClick={() => switchTab('edit')}>Edit</button><button aria-pressed={tab === 'preview'} disabled={!activity.draftRevision} onClick={() => switchTab('preview')}>Preview draft</button></>}
            {!!activity.publishedRevision && <button aria-pressed={tab === 'play'} onClick={() => switchTab('play')}>Published activity</button>}
            {activity.canEdit && <button aria-pressed={tab === 'history'} onClick={() => switchTab('history')}>Revisions</button>}
            <button aria-pressed={tab === 'results'} onClick={() => switchTab('results')}>Practice results</button>
          </nav>
          {activity.canEdit && (tab === 'preview' || tab === 'play') && <div className="flex gap-1 items-center mb-1" aria-label="Preview width"><button className="set-btn" aria-pressed={width === 'full'} aria-label="Full-width preview" onClick={() => setWidth('full')}><Monitor size={15} /></button><button className="set-btn" aria-pressed={width === '375'} aria-label="Phone-width preview" onClick={() => setWidth('375')}><Smartphone size={15} /></button></div>}
        </div>}
        {(['edit', 'preview', 'play'] as string[]).includes(tab) && <div className="mx-auto min-w-0" style={{ maxWidth: tab === 'edit' || width === 'full' ? '100%' : 375 }}>
          {tab === 'edit' ? <H5PNativeEditor activity={activity} onDirty={value => { setDirty(value); if (value) setNotice(''); }} onSaved={(saved) => { setActivity(saved); setDirty(false); if (source.origin) source.reload(); setNotice('Draft saved.'); }} /> : <H5PFrame activity={activity} mode={tab as 'preview' | 'play'} />}
          {tab !== 'edit' && <p className="mt-3 text-xs text-set-dim">{tab === 'preview' ? 'Preview doesn’t save scores or progress.' : 'Practice scores are separate from your grades and lesson progress.'}</p>}
        </div>}
        {tab === 'history' && <section aria-label="Revision history">
          {revisions.error ? <LoadError label="revisions" retry={revisions.reload} />
            : revisions.loading ? <p role="status">Loading revisions…</p>
            : revisions.data?.revisions.length ? <>
              <p className="mb-4 text-sm text-set-dim">Restoring creates a draft and keeps the published version intact.</p>
              <div className="space-y-2">{revisions.data.revisions.map(revision => (
                <div key={revision.revision} className="set-card flex flex-wrap justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <h2 className="break-words text-sm font-medium">Revision {revision.revision} · {revision.title}</h2>
                    <p className="mt-1 text-xs text-set-dim">{revision.author ?? 'Former member'} · {new Date(revision.created_at).toLocaleString()}
                      {revision.published_at && (activity.publishedRevision === revision.revision ? ' · Published' : ' · Previously published')}</p>
                  </div>
                  <button className="set-btn min-h-11 text-sm" disabled={busy || revision.revision === activity.draftRevision}
                    onClick={() => void act(async () => {
                      const result = await api.post(activityApi(id, '/restore'), { revision: revision.revision, expectedRevision: activity.draftRevision });
                      setActivity(result.activity);
                      setTab('edit');
                      setNotice('Revision ' + revision.revision + ' restored as a draft.');
                    })}>Restore as draft</button>
                </div>
              ))}</div>
            </> : <p className="text-sm text-set-dim">Save a draft to create the first revision.</p>}
        </section>}
        {tab === 'results' && <section aria-label="Practice results">
          <h2 className="mb-2 text-sm font-semibold">{activity.canEdit ? 'Latest scores by learner and revision' : 'Your latest scores'}</h2>
          <p className="mb-4 text-sm text-set-dim">Browsers report these scores for practice only. They don’t affect grades or lesson progress.</p>
          {scores.error ? <LoadError label="practice results" retry={scores.reload} />
            : scores.loading ? <p role="status">Loading scores…</p>
            : scores.data?.results.length ? <div className="space-y-2">{scores.data.results.map((result, index) => (
              <div key={index} className="set-card flex flex-wrap justify-between gap-3 p-4 text-sm">
                <span>{activity.canEdit && result.learner + ' · '}Revision {result.revision}</span>
                <strong>{result.score} / {result.max_score}</strong>
                <span className="text-xs text-set-dim">{new Date(result.updated_at).toLocaleString()}</span>
              </div>
            ))}</div> : <div className="set-card p-5 text-sm text-set-dim">No scores yet. Some activities don’t report scores.</div>}
          {!scores.error && <button className="set-btn mt-3 min-h-11 text-sm" disabled={scores.loading} onClick={scores.reload}>Refresh results</button>}
        </section>}
      </> : <div className="set-card p-6 text-sm text-set-dim">This activity is archived. Restore it to edit, export or resume learner access.</div>}
    </div>
  </section>;
}
