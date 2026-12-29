import React from 'react';
import './lib/theme';
import ReactDOM from 'react-dom/client';
import { createBrowserRouter, RouterProvider, Navigate, useRouteError } from 'react-router-dom';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/newsreader';
import './index.css';

// iPhones in Safari's "Request Desktop Website" mode render at ~980px layout
// width — fixed overlays anchored right (copilot launcher + popup) end up
// off-screen and the page pans sideways. Force the mobile overlay layout in
// that case. Standalone PWA launches get the real viewport and are unaffected.
function syncForceMobile() {
  const iOS = /iPhone|iPod|iPad/.test(navigator.userAgent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches;
  document.documentElement.classList.toggle('set-force-mobile', iOS && !standalone && window.innerWidth >= 768);
}
syncForceMobile();
window.addEventListener('resize', syncForceMobile);

import App from './App';
import Login from './views/Login';
import { MemoryReturn } from './components/MemoryCloud';
import SelfHost from './views/SelfHost';
import ErrorBoundary from './components/ErrorBoundary';
import Consent from './views/Consent';
import Reset from './views/Reset';
import Join from './views/Join';
import { Compass, RefreshCw } from 'lucide-react';

// Defer each screen until it actually renders. App checks the session before
// rendering its outlet, including on signed-out visits to shared workspace links.
// Keep navigation available if a deployment replaces a chunk.
function optionalView(label: string, load: () => Promise<{ default: React.ComponentType }>) {
  const View = React.lazy(load);
  return (
    <ErrorBoundary key={label} fallback={
      <div className="p-6">
        <p role="alert" className="text-sm text-set-text">Could not open the {label}. Check your connection and try again.</p>
        {/* A fresh tab also clears failed module loads retained across reloads in WebKit. */}
        <a className="set-btn inline-flex items-center min-h-11 mt-3" href="" target="_blank" rel="noopener noreferrer">Open in new tab</a>
      </div>
    }>
      <React.Suspense fallback={<p role="status" className="p-6 text-sm text-set-dim">Loading {label}…</p>}>
        <View />
      </React.Suspense>
    </ErrorBoundary>
  );
}

const router = createBrowserRouter([
  { path: '/login', element: <Login /> },
  { path: '/private/login', element: <Login /> },
  { path: '/self-host', element: <SelfHost /> },
  { path: '/docs', element: optionalView('documentation', async () => {
    const { default: Docs } = await import('./views/DocsView');
    return { default: () => <Docs standalone /> };
  }) },
  { path: '/reset', element: <Reset /> },
  { path: '/share/:token', element: optionalView('shared page', () => import('./views/ShareView')) },
  { path: '/join', element: <Join /> },
  { path: '/oauth/consent', element: <Consent /> },
  { path: '/memory/return/:provider', element: <MemoryReturn /> },
  { path: '/agents', element: optionalView('agent guide', () => import('./views/AgentsLanding')) },
  { path: '/', element: optionalView('home page', () => import('./views/PublicHome')) },
  {
    path: '/',
    element: <App />,
    children: [
      { path: '/enterprise', element: optionalView('enterprise accounts', () => import('./views/EnterpriseAccounts')) },
      {
        path: '/app',
        element: optionalView('workspace', () => import('./Workspace')),
        errorElement: <RouteError />,
        children: [
          { index: true, element: <Home /> },
          { path: 'space/:spaceId', element: optionalView('workspace home', () => import('./views/DashboardView')) },
          { path: 'space/:spaceId/pages', element: optionalView('pages', async () => ({ default: (await import('./views/ListsView')).PagesList })) },
          { path: 'space/:spaceId/databases', element: optionalView('databases', async () => ({ default: (await import('./views/ListsView')).DatabasesList })) },
          { path: 'space/:spaceId/page/:pageId', element: optionalView('page', () => import('./views/PageView')) },
          { path: 'space/:spaceId/graph', element: optionalView('graph', () => import('./views/GraphView')) },
          { path: 'space/:spaceId/db/:dbId', element: optionalView('database', () => import('./views/DatabaseView')) },
          { path: 'space/:spaceId/notebooks', element: optionalView('notebooks', () => import('./views/NotebookList')) },
          { path: 'space/:spaceId/research', element: optionalView('research', async () => ({ default: (await import('./views/ResearchView')).ResearchList })) },
          { path: 'space/:spaceId/research/:runId', element: optionalView('research run', async () => ({ default: (await import('./views/ResearchView')).ResearchRun })) },
          { path: 'space/:spaceId/research/:runId/paper', element: optionalView('paper', () => import('./views/PaperView')) },
          { path: 'space/:spaceId/notebook/:nbId', element: optionalView('notebook', () => import('./views/NotebookView')) },
          { path: 'space/:spaceId/notebook/:nbId/deck/:deckId', element: optionalView('study deck', () => import('./views/StudyView')) },
          { path: 'space/:spaceId/models', element: optionalView('models', () => import('./views/ModelsView')) },
          { path: 'space/:spaceId/model/:modelId', element: optionalView('3D viewer', () => import('./views/ModelView')) },
          { path: 'space/:spaceId/h5p', element: optionalView('H5P Studio', () => import('./views/H5PStudioView')) },
          { path: 'space/:spaceId/h5p/:activityId', element: optionalView('H5P Studio', () => import('./views/H5PStudioView')) },
          { path: 'space/:spaceId/paths', element: optionalView('learning paths', () => import('./views/PathsView')) },
          { path: 'space/:spaceId/library', element: optionalView('library', () => import('./views/LibraryView')) },
          { path: 'space/:spaceId/coding', element: optionalView('code editor', () => import('./views/CodingView')) },
          { path: 'space/:spaceId/terminal', element: optionalView('terminal', () => import('./views/TerminalView')) },
          { path: 'space/:spaceId/docs', element: optionalView('documentation', () => import('./views/DocsView')) },
          { path: 'space/:spaceId/tasks', element: optionalView('tasks', () => import('./views/MyTasksView')) },
          { path: 'space/:spaceId/learning', element: optionalView('my learning', () => import('./views/MyLearningView')) },
          { path: 'space/:spaceId/inbox', element: optionalView('inbox', () => import('./views/InboxView')) },
          { path: 'space/:spaceId/workflows', element: optionalView('workflows', () => import('./views/WorkflowsView')) },
          { path: 'space/:spaceId/knowledge-health', element: optionalView('knowledge health', () => import('./views/KnowledgeHealthView')) },
          { path: 'space/:spaceId/practice', element: optionalView('practice', () => import('./views/PracticeView')) },
          { path: 'space/:spaceId/activity', element: optionalView('activity', () => import('./views/ActivityView')) },
          { path: 'space/:spaceId/captures', element: optionalView('captures', () => import('./views/CapturesView')) },
          { path: 'space/:spaceId/memory', element: optionalView('memory', () => import('./views/MemoryView')) },
          { path: 'space/:spaceId/notes/:noteId?', element: optionalView('notes', () => import('./views/NotesView')) },
          { path: 'space/:spaceId/work/:issueId?', element: optionalView('work', () => import('./views/WorkView')) },
          { path: 'space/:spaceId/canvas', element: optionalView('canvas', () => import('./views/CanvasView')) },
          { path: 'space/:spaceId/settings', element: optionalView('settings', () => import('./views/SettingsView')) },
        ],
      },
      // catch-all: unmatched URLs (including agent-driven navigations) render
      // this instead of the router's raw "Unexpected Application Error! 404"
      { path: '*', element: <NotFound /> },
    ],
  },
]);

function NotFound() {
  return (
    <div className="h-screen flex flex-col items-center justify-center gap-3 text-center p-6">
      <Compass size={40} className="text-set-accent" strokeWidth={1.5} />
      <h1 className="text-lg font-bold text-white">That page doesn't exist</h1>
      <p className="text-sm text-set-dim max-w-xs">
        The link or navigation went somewhere unknown. Nothing is broken — head back and keep going.
      </p>
      <a href="/app" className="set-btn-primary text-sm mt-1">Back to workspace</a>
    </div>
  );
}

/** Route-level crash page: a render error in any view degrades to this
 *  instead of React Router's raw error dump. The rest of the app stays
 *  reachable; reload usually clears transient bad state. */
function RouteError() {
  const err = useRouteError() as any;
  return (
    <div className="h-screen flex flex-col items-center justify-center gap-3 text-center p-6">
      <RefreshCw size={36} className="text-amber-300" strokeWidth={1.5} />
      <h1 className="text-lg font-bold text-white">This page hit a bug</h1>
      <p className="text-sm text-set-dim max-w-sm">
        Something failed while rendering this view. Your workspace and data are fine —
        reload the page, or head back and retry.
      </p>
      {typeof err?.message === 'string' && (
        <code className="text-[11px] text-red-300/80 bg-set-panel2 border border-set-border rounded px-2 py-1 max-w-full truncate">
          {err.message}
        </code>
      )}
      <div className="flex gap-2 mt-1">
        <button className="set-btn text-sm" onClick={() => window.location.reload()}>Reload</button>
        <a href="/app" className="set-btn-primary text-sm">Back to workspace</a>
      </div>
    </div>
  );
}

function Home() {
  return (
    <div className="p-10 max-w-2xl mx-auto text-set-dim">
      <h1 className="text-2xl font-bold text-white mb-3">SET — Strategic Enablement Toolkit</h1>
      <p className="mb-4">
        Your knowledge + learning operating system. Pick a page from the sidebar, or explore:
      </p>
      <ul className="list-disc pl-6 space-y-1">
        <li>Pages — block editor with wiki links, tables, images and backlinks</li>
        <li>Graph — your knowledge graph</li>
        <li>Databases — table / board / calendar / gallery</li>
        <li>Notebooks — grounded research chat with citations</li>
        <li>Copilot — AI agent with tools and generative UI (right panel)</li>
        <li>Optional work surfaces: Coding, Terminal, 3D &amp; CAD, Library, Learning Paths, Canvas — toggle them in Settings</li>
      </ul>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>
);
