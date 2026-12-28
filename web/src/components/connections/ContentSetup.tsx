import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Copy, KeyRound, Play } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { checkGrant, example, type Grant, readRequest, resources, type Resource, type Syntax, writeKeys } from '../../lib/contentSetup';
import { useApiResource } from '../../lib/useApiResource';
import type { LearningStep } from '../../lib/learningStep';
import type { TaskBrief } from '../../lib/taskBrief';
import TaskBriefPreview from './TaskBriefPreview';
import LearningStepLink from '../LearningStepLink';
import { useApp } from '../../stores/app';
import { confirmDialog } from '../Confirm';
import Snippet from './Snippet';
import MemoScript from './MemoScript';

type Phase = 'idle' | 'issuing' | 'issued' | 'checking' | 'verified' | 'revoking' | 'revoked' | 'expired';

export default function ContentSetup({ spaceId, workspace, allowed, canEdit }: {
  spaceId: string; workspace: string; allowed: boolean; canEdit: boolean;
}) {
  const pages = useApp(s => s.pages);
  const pathsEnabled = useApp(s => s.surfaces.paths);
  const [params] = useSearchParams();
  const [kind, setKind] = useState<Resource>(canEdit && params.get('import') === 'plaud' ? 'memos' : 'permissions');
  const [preview, setPreview] = useState<LearningStep | TaskBrief>();
  const [id, setId] = useState('');
  const [syntax, setSyntax] = useState<Syntax>('PowerShell');
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const current = useRef<Grant>();
  const [expires, setExpires] = useState('');
  const checking = useRef<AbortController>();
  const courses = useApiResource<{ paths: { id: string; title: string }[] }>(
    allowed && kind === 'course' && pathsEnabled ? '/spaces/' + spaceId + '/paths' : null);
  const options = kind === 'course' ? courses.data?.paths ?? [] : pages.filter(p => !p.is_template);
  const request = readRequest(spaceId, kind, id);
  const write = writeKeys[kind];
  const memo = kind === 'memos' || kind === 'actions';
  const ready = write ? canEdit : kind === 'permissions' || kind === 'brief' ||
    (kind === 'learning' ? pathsEnabled : options.some(item => item.id === id));
  const busy = phase === 'issuing' || phase === 'checking' || phase === 'revoking';
  const issued = !!expires && phase !== 'expired';
  const secure = window.isSecureContext;
  const access = <Link className="font-medium text-set-accent hover:underline" to="?tab=mcp&connect=access">My access</Link>;

  useEffect(() => () => {
    current.current = undefined;
    checking.current?.abort();
  }, []);
  useEffect(() => {
    if (!expires) return;
    const timer = setTimeout(expire, Math.max(0, Date.parse(expires) - Date.now()));
    return () => clearTimeout(timer);
  }, [expires]);

  function expire() {
    setPreview(undefined);
    current.current = undefined;
    checking.current?.abort();
    setPhase('expired');
    setError('');
    setCopied(false);
  }
  function choose(resource: Resource, value = '') {
    setPreview(undefined);
    setKind(resource);
    setId(resource === 'setup' ? crypto.randomUUID() : value);
    setPhase('idle');
    setCopied(false);
    setExpires('');
    setError('');
  }
  async function issue() {
    if (busy || !allowed || !secure || !ready || issued) return;
    setPhase('issuing');
    setError('');
    setCopied(false);
    try {
      const grant = await api.post<Grant>('/v1/spaces/' + spaceId + '/grants', request.grant);
      if (!grant.token || !grant.installationId || !Number.isFinite(Date.parse(grant.expiresAt))) throw new Error();
      current.current = grant;
      setExpires(grant.expiresAt);
      setPhase('issued');
    } catch (e) {
      setPhase('idle');
      setError(e instanceof ApiError && [403,404].includes(e.status)
        ? 'You don’t have access to create this key. Check your workspace and role.'
        : 'Couldn’t confirm key creation. Check My access for an issued key before trying again.');
    }
  }
  function usable() {
    const grant = current.current;
    if (grant && Date.parse(grant.expiresAt) > Date.now()) return grant;
    expire();
  }
  async function copyKey() {
    const grant = usable();
    if (!grant) return;
    setError('');
    try {
      await navigator.clipboard.writeText(grant.token);
      setCopied(true);
    } catch {
      setCopied(false);
      setError('Clipboard access is blocked. Allow copying in this browser and try again.');
    }
  }
  async function revoke() {
    const grant = usable();
    if (!grant || busy || !(await confirmDialog({
      title: 'Revoke this API key?', danger: true, confirmLabel: 'Revoke key',
      body: 'Scripts using this key will lose access to ' + workspace + '. Other installations will keep working.',
    }))) return;
    if (current.current !== grant) return;
    setPhase('revoking');
    setError('');
    try {
      await api.post('/spaces/' + spaceId + '/mcp/mine/' + grant.installationId + '/revoke', {});
      if (current.current !== grant) return;
      current.current = undefined;
      setExpires('');
      setCopied(false);
      setPhase('revoked');
      setPreview(undefined);
    } catch {
      if (current.current !== grant) return;
      setPhase('issued');
      setError('Couldn’t confirm revocation. Try again or check My access.');
    }
  }
  async function test() {
    const grant = usable();
    if (!grant || busy) return;
    const controller = new AbortController();
    checking.current = controller;
    const timer = setTimeout(() => controller.abort(), 12000);
    setPreview(undefined);
    setPhase('checking');
    setError('');
    try {
      const result = await checkGrant(request, grant, controller.signal, data => {
        if (current.current === grant) setPreview(data);
      });
      if (current.current !== grant) return;
      if (result === 'expired') return expire();
      setPhase(result === 'verified' ? 'verified' : 'issued');
      if (result === 'denied') setError('Access denied. Check the selected resource and your current permissions.');
    } catch {
      if (current.current !== grant) return;
      setPhase('issued');
      setError('Couldn’t verify the key. Check your connection and test it again.');
    } finally { clearTimeout(timer); }
  }

  return <section aria-labelledby="content-setup" className="set-card min-w-0 p-4 text-sm leading-relaxed sm:p-6 [overflow-wrap:anywhere]">
    <h3 id="content-setup" className="text-xl font-semibold">Connect a script</h3>
    <p className="mt-1 text-set-dim">{write ? 'Write access to ' : 'Read-only access to '}<strong className="text-set-text">{workspace}</strong>. For ongoing agent access, use <Link className="text-set-accent underline" to="?tab=mcp">MCP</Link>.</p>
    <details className="mt-1">
      <summary className="cursor-pointer py-2.5 font-medium text-set-accent">Workspace URL and ID</summary>
      <Snippet value={window.location.origin + '/api/v1/spaces/' + spaceId} label="Copy workspace URL"/>
      <Snippet value={spaceId} label="Copy workspace ID"/>
    </details>
    {!allowed ? <p className="my-4">Ask the workspace owner for the “Use content API tokens” permission.</p> :
      !secure ? <p className="my-4">Open SET on HTTPS or localhost to create and copy a private key.</p> : <>
        <fieldset className="my-3 grid min-w-0 gap-3 sm:grid-cols-2" disabled={busy || issued}>
          <label className="min-w-0 font-semibold">Key access
            <select className="set-input mt-1 block min-h-11 w-full font-normal" value={kind}
              onChange={e => choose(e.target.value as Resource)}>
              {Object.entries(resources).filter(([key]) => (pathsEnabled || (key !== 'course' && key !== 'learning')) &&
                  (canEdit || !writeKeys[key as Resource]))
                .map(([key, title]) => <option key={key} value={key}>{title}</option>)}
            </select>
          </label>
          {(kind === 'page' || kind === 'course') && <label className="min-w-0 font-semibold">
            {kind === 'course' ? 'Course' : 'Page'}
            <select className="set-input mt-1 block min-h-11 w-full font-normal" value={id} onChange={e => choose(kind, e.target.value)}>
              <option value="">{courses.loading ? 'Loading…' : options.length ? 'Choose one' : 'None available'}</option>
              {options.map(o => <option key={o.id} value={o.id}>{o.title || 'Untitled'}</option>)}
            </select>
          </label>}
        </fieldset>
        {courses.error && <p role="alert">Couldn’t load courses. <button className="set-btn" onClick={courses.reload}>Retry</button></p>}
        <p className="text-set-dim">{kind === 'permissions' ? 'Checks permissions without reading pages or courses.'
          : write ? <>{write.description}
              {!pathsEnabled && (kind === 'setup' || kind === 'actions') && ' Courses and SOPs need Learning Paths.'}</>
          : kind === 'brief' ? <>This key can list your tasks, read pages and search the workspace and notebooks.
            {' '}Separate notebook searches can use a configured search provider.</>
          : kind === 'learning' ? 'Reads your next lesson, progress or practice count until expiry. Procedure checks stay in My Tasks.'
          : kind === 'page' ? 'Reads the selected page’s live text, which can differ from approved guidance.'
          : 'Reads this course’s editions and approved procedures.'}</p>
        {(kind === 'brief' || write) && <details>
          <summary className="min-h-11 cursor-pointer py-2.5 font-medium">{request.grant.toolNames?.length} allowed tools</summary>
          <ul className="my-2 flex flex-wrap gap-1.5">
            {request.grant.toolNames?.map(name => <li key={name} className="rounded-lg bg-set-panel2 px-2 py-1 text-xs"><code>{name}</code></li>)}
          </ul>
          <p className="text-set-dim">The test runs only <code>{write ? 'get_agent_permissions' : 'prepare_my_tasks'}</code> in SET.</p>
        </details>}
        <div className="mt-5 border-t border-set-border pt-4">
          {!issued ? <>
            <p className="mt-1 text-set-dim">Keys expire within 15 minutes. Revoke early in {access}.</p>
            {phase === 'expired' && <p role="status" className="mt-2">This key expired or was revoked.</p>}
            {phase === 'revoked' && <p role="status" className="mt-2">Key revoked.</p>}
            <button type="button" className="set-btn-primary mt-3 inline-flex min-h-11 items-center gap-2"
              onClick={issue} disabled={!ready || busy}>
              <KeyRound size={16} aria-hidden/>{busy ? 'Creating…' : write?.button ?? 'Create read-only key'}
            </button>
          </> : <>
            <p className="mt-1 text-set-dim">Expires at {new Date(expires).toLocaleTimeString()}. Copy it before leaving this tab.
              Keep the key out of chat, code and logs. Revoke it in {access}.</p>
            <div className="my-3 flex flex-wrap gap-2">
              <button className="set-btn-primary inline-flex min-h-11 items-center gap-2" type="button" disabled={busy} onClick={test}>
                <Play size={15} aria-hidden/>{phase === 'checking' ? 'Testing…' : 'Test key'}
              </button>
              <button type="button" disabled={busy} className="set-btn inline-flex min-h-11 items-center gap-2" onClick={copyKey}>
                <Copy size={15} aria-hidden/>{copied ? 'Key copied' : 'Copy key'}
              </button>
              <button type="button" disabled={busy} className="set-btn min-h-11" onClick={revoke}>
                {phase === 'revoking' ? 'Revoking…' : 'Revoke key'}
              </button>
            </div>
            <div role="status">{phase === 'verified' && <p className="flex items-center gap-2 font-medium text-set-ok">
              <CheckCircle2 size={16} aria-hidden/>Key verified for {workspace}
            </p>}</div>
            {phase === 'verified' && preview && ('priorities' in preview ? <TaskBriefPreview data={preview}/> :
              <div className="mt-3 border-y border-set-border py-2">
                <LearningStepLink result={preview} spaceId={spaceId}/>
              </div>)}
          </>}
          {error && <p role="alert" className="mt-2 text-set-err">{error}</p>}
        </div>
        {ready && memo && <MemoScript spaceId={spaceId} actions={kind === 'actions'}/>}
        {ready && !memo && <div className="mt-5 border-t border-set-border pt-4">
          <details>
            <summary className="w-fit cursor-pointer py-3 font-semibold">{kind === 'setup' ? 'Preview a workspace setup'
              : kind === 'handoffs' ? 'List available agents' : 'Example request'}</summary>
            <label className="flex flex-wrap items-center justify-between gap-2">Example language
              <select className="set-input min-h-11 !w-auto"
                value={syntax} onChange={e => setSyntax(e.target.value as Syntax)}>
                {['PowerShell','curl','JavaScript','Python'].map(s => <option key={s}>{s}</option>)}
              </select>
            </label>
            <p className="mt-2 text-set-dim">Set <code>SET_API_KEY</code> privately. Keep it out of chat, source code and logs.</p>
            <Snippet label="Copy example" value={example(window.location.origin, request, syntax, id, pathsEnabled)}/>
            {kind === 'setup' && <p className="mt-2 text-set-dim">Edit the example and check the preview. Add <code>"apply": true</code> to the arguments to create the items. Reuse the request ID on retry.</p>}
            {kind === 'handoffs' && <p className="mt-2 text-set-dim">Choose a connection with <code>current: false</code>.
              {' '}In <code>create_handoff</code>, use its <code>id</code> as <code>agentId</code> and <code>sponsor</code> as <code>recipientId</code>.
              {' '}The receiving agent checks <code>get_agent_inbox</code>.</p>}
          </details>
        </div>}
      </>}
    <div className="mt-4 flex flex-wrap gap-x-5 border-t border-set-border pt-1">
      {[['OpenAPI schema', '/api/v1/openapi.json'], ['Tool catalog', '/api/v1/tools'], ['API discovery', '/api/v1/']].map(([title,url]) =>
        <a key={url} href={url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-medium text-set-accent hover:underline">{title}</a>)}
    </div>
  </section>;
}
