import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { ArrowRight, BookOpen, Camera, FileText, Search, Sparkles, Wrench } from 'lucide-react';
import { useRenderTool, useDefaultRenderTool, useAgent } from '@copilotkit/react-core/v2';
import { A2UIRenderer, type A2UIComponent } from '../A2UI';
import { getToken } from '../../lib/api';
import { askAgent, GUIDE_AGENT } from '../../lib/copilot';
import { closeSetCopilot } from '../../lib/copilotLauncher';
import { notebookEvidence, pageEvidence } from '../../lib/copilotEvidence';
import { workspaceLink } from '../../lib/workspaceLink';
import { useApp } from '../../stores/app';
import { parseToolResult, toolFailure } from '../../lib/approvals';
import { workspaceItemPath, workspaceResults } from '../../lib/workspaceSearch';
import { ResultLabel } from '../WorkspaceSearch';
import AssignmentLink from '../AssignmentLink';
import LearningStepLink from '../LearningStepLink';
import { practiceUrl, reviewPlanUrl, type Assignment } from '../../lib/learningPaths';

/**
 * CopilotKit tool-call rendering for the SET agent: rich A2UI cards inline in
 * chat instead of raw JSON tool output. The default renderer keeps other tools
 * as a compact status line.
 */

const parseResult = parseToolResult;

const assignment = z.object({
  id: z.uuid(), title: z.string(), due_date: z.iso.date().nullable(),
  done: z.int().nonnegative(), total: z.int().nonnegative(),
  nextPageId: z.uuid().nullable(), nextPageTitle: z.string().nullable(), nextIndex: z.int().nonnegative().nullable(),
}) satisfies z.ZodType<Assignment>;
const taskPreview = z.object({
  paths: z.array(assignment),
  started: z.array(assignment).optional(),
  totalStarted: z.int().nonnegative().optional(),
  tasks: z.array(z.object({ pageId: z.uuid(), pageTitle: z.string(), index: z.int().nonnegative(), text: z.string() })),
  practice: z.object({ due: z.int().nonnegative(), upcoming: z.int().nonnegative().optional() }).optional(),
  totalPaths: z.int().nonnegative().optional(),
  totalTasks: z.int().nonnegative().optional(),
});

function MyTasksPreview({ spaceId, result }: { spaceId: string | null; result: unknown }) {
  const preview = taskPreview.safeParse(parseResult(result)).data;
  if (!spaceId) return null;
  const paths = preview?.totalPaths ?? preview?.paths.length;
  const tasks = preview?.totalTasks ?? preview?.tasks.length;
  const practice = preview?.practice;
  return (
    <section aria-label="My Tasks" className="px-3 py-2">
      {preview ? <>
        <p className="text-xs text-set-dim tabular-nums">
          {paths} {paths === 1 ? 'assignment' : 'assignments'} · {tasks} open {tasks === 1 ? 'task' : 'tasks'}
        </p>
        <div className="divide-y divide-set-border">
          {practice && (practice.due > 0 || !!practice.upcoming) && <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm font-medium">
            <Link to={practiceUrl(spaceId)} className="inline-flex min-h-11 items-center hover:underline underline-offset-4">
              {practice.due ? `Practice ${practice.due} ${practice.due === 1 ? 'question' : 'questions'}` : 'Next practice'}
            </Link>
            <Link to={reviewPlanUrl(spaceId)} className="inline-flex min-h-11 items-center hover:underline underline-offset-4">
              Review plan
            </Link>
          </div>}
          {preview.paths.slice(0, 2).map(path => <AssignmentLink key={path.id} spaceId={spaceId} path={path} />)}
          {!!preview.started?.length && <div className="pt-3">
            <h4 className="text-xs text-set-dim">Continue learning · {preview.totalStarted ?? preview.started.length}</h4>
            <AssignmentLink spaceId={spaceId} path={preview.started[0]} />
          </div>}
          {preview.tasks.slice(0, 3).map(task => (
            <Link key={`${task.pageId}-${task.index}`} to={`/app/space/${spaceId}/page/${task.pageId}`}
              className="block py-2 text-sm break-words hover:underline underline-offset-4">
              <span className="block line-clamp-2">{task.text}</span>
              <span className="block text-xs text-set-dim truncate">{task.pageTitle || 'Untitled'}</span>
            </Link>
          ))}
        </div>
      </> : <p role="status" className="text-xs text-set-dim">Could not display this preview.</p>}
      <Link className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium hover:underline underline-offset-4"
        to={`/app/space/${spaceId}/tasks`}>Open My Tasks <ArrowRight size={14} aria-hidden="true" /></Link>
    </section>
  );
}

/** Never show success copy while the tool is pending, failed, or was not approved. */
function RunState({ result, children }: { result?: unknown; children: React.ReactNode }) {
  const busy = result === undefined || result === null;
  const failure = toolFailure(result);
  return <div className="fadein my-1.5 min-w-0 border border-set-border rounded-lg overflow-hidden bg-set-panel2 text-set-text"
    onClick={event => {
      // Keep the conversation when opening a second tab or using a desktop
      // panel. On phones the sheet would cover the destination completely.
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
          !matchMedia('(max-width: 767px)').matches) return;
      const link = (event.target as Element).closest('a[href]');
      if (link instanceof HTMLAnchorElement && (!link.target || link.target === '_self') &&
          link.origin === location.origin && link.pathname.startsWith('/app/space/')) closeSetCopilot();
    }}>
    {busy ? <div role="status" className="p-2.5 text-xs text-set-dim">Working…</div>
      : failure ? <div role="status" className="p-2.5 text-xs text-set-err break-words">{failure}</div>
        : children}
  </div>;
}

export function SetToolRenderers() {
  const navigate = useNavigate();
  const spaceId = useApp((s) => s.currentSpaceId);
  const { agent } = useAgent({ agentId: GUIDE_AGENT });

  // render_ui → the agent explicitly asked for an A2UI component
  useRenderTool({
    name: 'render_ui',
    parameters: z.object({ component: z.string(), props: z.record(z.string(), z.any()) }),
    render: ({ parameters, result }) => (
      <RunState result={result}>
        <A2UIRenderer
          component={{ type: parameters.component, props: parameters.props } as A2UIComponent}
          onFormSubmit={(values) => askAgent(agent, `Form submitted: ${JSON.stringify(values)}`)}
        />
      </RunState>
    ),
  });

  // create_page → success card with an open action
  useRenderTool({
    name: 'create_page',
    parameters: z.object({ title: z.string(), markdown: z.string().optional(), parentId: z.string().optional() }),
    render: ({ parameters, result }) => {
      const res = parseResult(result);
      return (
      <RunState result={result}>
        <div className="p-2.5 flex items-center gap-2 text-sm">
          <FileText size={14} className="text-green-400 shrink-0" />
          <span className="truncate flex-1">
            Created <span className="font-medium">{parameters?.title}</span>
          </span>
          {res?.pageId && (
            <button
              className="set-btn-ghost text-xs flex items-center gap-1 shrink-0"
              onClick={() => spaceId && navigate(`/app/space/${spaceId}/page/${res.pageId}`)}
            >
              open <ArrowRight size={11} />
            </button>
          )}
        </div>
      </RunState>
      );
    },
  });

  // create_notebook → success card with an open action
  useRenderTool({
    name: 'create_notebook',
    parameters: z.object({ title: z.string(), description: z.string().optional() }),
    render: ({ parameters, result }) => {
      const res = parseResult(result);
      return (
        <RunState result={result}>
          <div className="p-2.5 flex items-center gap-2 text-sm">
            <BookOpen size={14} className="text-green-400 shrink-0" />
            <span className="truncate flex-1">
              Created notebook <span className="font-medium">{parameters?.title}</span>
            </span>
            {res?.notebookId && (
              <button
                className="set-btn-ghost text-xs flex items-center gap-1 shrink-0"
                onClick={() => spaceId && navigate(`/app/space/${spaceId}/notebook/${res.notebookId}`)}
              >
                open <ArrowRight size={11} />
              </button>
            )}
          </div>
        </RunState>
      );
    },
  });

  // search_workspace → results list
  useRenderTool({
    name: 'search_workspace',
    parameters: z.object({ query: z.string() }),
    render: ({ parameters, result }) => {
      const matches = workspaceResults.safeParse(parseResult(result)).data;
      return (
        <RunState result={result}>
          <div className="px-2.5 py-2">
            <div className="flex items-center gap-1.5 text-xs text-set-dim mb-1.5">
              <Search size={13} aria-hidden="true" /> Results for <span className="truncate">{parameters?.query}</span>
            </div>
            <div className="max-h-64 overflow-y-auto overscroll-contain">
              {matches?.map(item => (
                <button type="button" key={`${item.kind}-${item.id}`} disabled={!spaceId}
                  className="flex w-full min-h-10 items-center gap-2 px-1.5 rounded hover:bg-set-panel text-left text-sm"
                  onClick={() => spaceId && navigate(workspaceItemPath(spaceId, item.kind, item.id))}>
                  <ResultLabel item={item} />
                </button>
              ))}
              {!matches?.length && <div role="status" className="text-xs text-set-dim px-1.5">
                {matches ? 'No matches' : 'Could not display these results. Try a more specific search.'}
              </div>}
            </div>
          </div>
        </RunState>
      );
    },
  });

  useRenderTool({
    name: 'get_next_learning_step',
    parameters: z.object({}),
    render: ({ result }) => <RunState result={result}>
      {spaceId && <section aria-label="Next learning step" className="px-3 py-2">
        <LearningStepLink result={parseResult(result)} spaceId={spaceId}/>
        <p className="mt-2 text-sm text-set-dim">Check <Link className="underline" to={'/app/space/' + spaceId + '/tasks'}>My Tasks</Link> for procedure checks and recurring training.</p>
      </section>}
    </RunState>,
  });

  useRenderTool({
    name: 'list_my_tasks',
    parameters: z.object({}),
    render: ({ result }) => (
      <RunState result={result}>
        <MyTasksPreview spaceId={spaceId} result={result} />
      </RunState>
    ),
  });

  useRenderTool({
    name: 'read_page',
    parameters: z.object({ ref: z.string() }),
    render: ({ result }) => {
      const page = pageEvidence(spaceId, parseResult(result));
      return <RunState result={result}>
        <div className="px-3 py-2 text-sm [overflow-wrap:anywhere]">
          {!page ? 'Page details unavailable here.' : <>
            <div className="flex items-center gap-1.5 text-xs text-set-dim">
              <FileText size={14} aria-hidden/>{page.label}
            </div>
            {page.url ? <Link className="flex min-h-11 items-center justify-between gap-2 font-medium hover:underline"
              to={page.url === location.pathname ? workspaceLink(page.url + location.search) ?? page.url : page.url}>
              {page.title || 'Untitled'} <ArrowRight size={15} className="shrink-0" aria-hidden/>
            </Link> : <p>{page.title || 'Untitled'}</p>}
          </>}
        </div>
      </RunState>;
    },
  });


  useRenderTool({
    name: 'search_knowledge',
    parameters: z.object({ query: z.string(), notebookId: z.string().optional() }),
    render: ({ result }) => {
      const hits = notebookEvidence(spaceId, parseResult(result));
      return <RunState result={result}>
        <div className="divide-y divide-set-border px-3 py-1 text-sm [overflow-wrap:anywhere]">
          {!hits?.length && <p className="py-2">{hits ? 'No matching passages.' : 'Notebook details unavailable here.'}</p>}
          {hits?.map((hit, i) => <div key={i} className="pb-2">
            {hit.url ? <Link className="flex min-h-11 items-center gap-2 font-semibold hover:underline"
              aria-label={'Read original source ' + hit.source} to={hit.url}>
              <BookOpen size={15} className="shrink-0 text-set-accent" aria-hidden/>{hit.source}
              <ArrowRight size={15} className="ml-auto shrink-0" aria-hidden/>
            </Link> : <p className="pt-2 font-semibold">{hit.source}</p>}
            {hit.passages.map((passage, j) => <div key={j} className="mt-2 first-of-type:mt-0">
              {passage.location && <p className="mb-1 text-xs text-set-dim">{passage.location}</p>}
              <p className="line-clamp-4">{passage.excerpt}</p>
            </div>)}
          </div>)}
        </div>
      </RunState>;
    },
  });

  // generate_study_material → deck card
  useRenderTool({
    name: 'generate_study_material',
    parameters: z.object({ topic: z.string().optional(), kind: z.string().optional(), source: z.string().optional() }),
    render: ({ parameters, result }) => {
      const res = parseResult(result);
      return (
      <RunState result={result}>
        <div className="p-2.5 flex items-center gap-2 text-sm">
          <Sparkles size={14} className="text-amber-300 shrink-0" />
          <span className="flex-1 truncate">
            Study {parameters?.kind} ready{res?.deckId ? '' : '…'}
          </span>
          {res?.deckId && res?.notebookId && (
            <button
              className="set-btn-ghost text-xs flex items-center gap-1 shrink-0"
              onClick={() => spaceId && navigate(`/app/space/${spaceId}/notebook/${res.notebookId}/deck/${res.deckId}`)}
            >
              study <ArrowRight size={11} />
            </button>
          )}
        </div>
      </RunState>
      );
    },
  });

  // screen_capture / screen_act → capture screenshot + element summary
  const captureRender = ({ parameters, result }: { parameters: any; result?: any }) => {
    const res = parseResult(result);
    const src = res?.screenshotUrl;
    return (
      <RunState result={result}>
        <div className="px-2.5 py-2">
          {src && (
            <img
              src={`${src}${src.includes('?') ? '&' : '?'}token=${encodeURIComponent(getToken())}`}
              alt={res?.summary?.slice(0, 120) ?? 'capture'}
              className="rounded-lg border border-set-border max-h-72 w-auto mb-1.5"
            />
          )}
          <div className="flex items-center gap-2">
            {res?.summary && (
              <details className="text-[11px] text-set-dim flex-1 min-w-0">
                <summary className="cursor-pointer hover:text-set-text">element index</summary>
                <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap">{res.summary.slice(0, 3000)}</pre>
              </details>
            )}
            {spaceId && (
              <button
                className="set-btn-ghost text-[11px] flex items-center gap-1 shrink-0"
                title="All captures from computer-use sessions"
                onClick={() => navigate(`/app/space/${spaceId}/captures`)}
              >
                <Camera size={11} /> history
              </button>
            )}
          </div>
        </div>
      </RunState>
    );
  };
  useRenderTool({
    name: 'screen_capture',
    parameters: z.object({ action: z.string().optional(), app: z.string().optional(), detail: z.boolean().optional() }),
    render: captureRender,
  });
  useRenderTool({
    name: 'screen_act',
    parameters: z.object({ action: z.string(), element_index: z.number().optional(), x: z.number().optional(), y: z.number().optional(), text: z.string().optional() }),
    render: captureRender,
  });

  const h5pRender = ({ result }: { result?: unknown }) => {
    const res = parseResult(result);
    const activity = res?.activity;
    const ready = Number(activity?.draftRevision) > 0;
    const published = activity?.publishedRevision === activity?.draftRevision && ready;
    const canOpen = activity?.spaceId === spaceId && typeof activity?.id === 'string' && /^[0-9a-f-]{36}$/i.test(activity.id);
    return <RunState result={result}>
      <div className="p-3 min-w-0">
        <div className="text-[11px] text-set-dim">H5P Studio · {published ? 'Published' : ready ? 'Draft saved' : 'Draft created'}</div>
        <div className="mt-1 text-sm font-medium break-words">{activity?.title ?? 'Learning activity'}</div>
        {!published && <p className="mt-1 text-xs text-set-dim">{ready ? 'Visible to workspace editors.' : 'Empty draft. Add content in Studio.'}</p>}
        {canOpen && <button className="set-btn mt-2 min-h-[44px] text-xs inline-flex items-center gap-2"
          onClick={() => navigate(`/app/space/${spaceId}/h5p/${activity.id}${ready && !published && (res?.pathId || activity.cardSource) ? '?preview=1' : ''}`)}>Open in H5P Studio <ArrowRight size={14} aria-hidden /></button>}
      </div>
    </RunState>;
  };
  useRenderTool({ name: 'h5p_create_from_source', parameters: z.record(z.string(), z.unknown()), render: h5pRender });
  useRenderTool({ name: 'h5p_create_from_training', parameters: z.record(z.string(), z.unknown()), render: h5pRender });
  useRenderTool({ name: 'h5p_create_draft', parameters: z.record(z.string(), z.unknown()), render: h5pRender });
  useRenderTool({ name: 'h5p_save_draft', parameters: z.record(z.string(), z.unknown()), render: h5pRender });
  useRenderTool({ name: 'h5p_publish_activity', parameters: z.record(z.string(), z.unknown()), render: h5pRender });

  // everything else → transparent activity line: what the agent ran, with
  // what inputs, and what came back (details expandable)
  useDefaultRenderTool({
    render: ({ name, parameters, result, status }) => {
      const args = summarizeArgs(parameters);
      const res = parseResult(result);
      return (
        <ToolActivity name={name} args={args} result={res} busy={status !== 'complete' && result === undefined} />
      );
    },
  });

  return null;
}

/** One-line "title — value" summary of tool arguments, e.g. `ref: Green Bay`. */
function summarizeArgs(parameters: unknown): string {
  if (!parameters || typeof parameters !== 'object') return '';
  const entries = Object.entries(parameters as Record<string, unknown>)
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
    .filter(([k, v]) => String(v).length > 0 && k !== 'notebookId' && k !== 'parentId' && k !== 'pageId')
    .slice(0, 3)
    .map(([k, v]) => `${k}: ${String(v).length > 60 ? String(v).slice(0, 57) + '…' : String(v)}`);
  return entries.join(' · ');
}

/**
 * Generic tool activity card — keeps the agent transparent: shows the tool
 * name, its inputs, and (expandable) the raw result so users can see HOW
 * something was done, not just that it happened.
 */
function ToolActivity({ name, args, result, busy }: { name: string; args: string; result: any; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const failure = toolFailure(result);
  return (
    <div className={`fadein my-1 border rounded-md text-[11px] ${busy ? 'border-set-border bg-set-panel2/60' : 'border-set-border/60 bg-set-panel2/40'}`}>
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <Wrench size={10} className="text-set-dim shrink-0" />
        <span className="font-mono text-set-text/90 break-all">{name}</span>
        {args && <span className="text-set-dim truncate flex-1">{args}</span>}
        {busy ? (
          <span className="text-violet-200 shrink-0 ml-auto flex items-center gap-1.5">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-violet-300 animate-pulse" /> running…
          </span>
        ) : (
          <button
            className="text-set-dim hover:text-set-text ml-auto shrink-0 underline underline-offset-2"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? 'hide result' : 'result'}
          </button>
        )}
      </div>
      {failure && <p role="status" className="px-2 pb-2 text-xs text-red-300 break-words">{failure}</p>}
      {open && result !== undefined && (
        <pre className="max-h-40 overflow-auto border-t border-set-border/60 px-2 py-1.5 text-[10px] text-set-dim whitespace-pre-wrap break-all">
          {typeof result === 'string' ? result : JSON.stringify(result, null, 2)}
        </pre>
      )}
    </div>
  );
}
