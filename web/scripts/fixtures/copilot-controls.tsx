/** Browser-only fixtures: real SET shell and controls, synthetic agent and microphone. */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createMemoryRouter, createRoutesFromElements, Outlet, Route, useLocation } from 'react-router-dom';
import { CopilotKit } from '@copilotkit/react-core/v2';
import { AbstractAgent } from '@ag-ui/client';
import type { BaseEvent } from '@ag-ui/core';
import { Observable } from 'rxjs';
import { AppShellInner } from '../../src/components/AppShell';
import SettingsView from '../../src/views/SettingsView';
import DashboardView from '../../src/views/DashboardView';
import WorkflowsView from '../../src/views/WorkflowsView';
import PathsView from '../../src/views/PathsView';
import MyTasksView from '../../src/views/MyTasksView';
import { PagesList } from '../../src/views/ListsView';
import { CopilotCoreBridge } from '../../src/lib/copilot';
import { CopilotInteractionProvider } from '../../src/components/copilot/CopilotDock';
import { DEFAULT_MASCOT } from '../../src/components/Mascot';
import { useApp } from '../../src/stores/app';
import '../../src/index.css';
import styles from 'virtual:copilotkit-v2-styles';
const style = document.createElement('style'); style.textContent = styles; document.head.append(style);
const spaceId = '10000000-0000-4000-8000-000000000001';
const params = new URLSearchParams(location.search);
const training = params.has('paths') || params.has('tasks');
const startAt = params.has('workflows') ? '/workflows' : params.has('settings') ? '/settings' : params.has('paths') ? '/paths' : params.has('tasks') ? '/tasks' : '';
const fixture = (window as any).controlsFixture = { calls: [] as any[], nextRun: '' as string, stoppedTracks: 0, permissionRequests: 0, deferPermission: false, denyPermission: false, grant: () => {}, hideMascot: () => {}, studio: () => {} };
useApp.setState({ currentSpaceId: spaceId, user: { id: 'tester', name: 'Test author', email: 'tester@example.invalid', onboarding: { welcomed: true }, mascot: { ...DEFAULT_MASCOT, enabled: false } } as any, spaces: [{ id: spaceId, name: 'Robotics lab', kind: 'team', icon: '', role: params.has('viewer') ? 'viewer' : training ? 'editor' : 'owner' }], shellMode: 'simple' });
if (training || params.has('workflows') || params.has('dashboard')) void useApp.getState().loadPages(spaceId);
fixture.hideMascot = () => useApp.setState(s => ({ user: { ...s.user, mascot: { ...DEFAULT_MASCOT, enabled: false } } as any }));
fixture.studio = () => useApp.getState().setShellMode('studio');
class FixtureAgent extends AbstractAgent {
  run(input: any) {
    return new Observable<BaseEvent>(subscriber => {
      fixture.calls.push({ threadId: input.threadId, messages: structuredClone(input.messages), context: structuredClone(input.context) });
      const messageId = crypto.randomUUID();
      const send = (type: string, rest = {}) => subscriber.next({ type, ...rest } as BaseEvent);
      send('RUN_STARTED', { threadId: input.threadId, runId: input.runId });
      const scenario = fixture.nextRun; fixture.nextRun = '';
      if (scenario === 'transport-error') { subscriber.error(new Error('Network request failed: PRIVATE-UPSTREAM-DETAIL')); return; }
      if (scenario === 'server-error' || scenario === 'empty-error') {
        send('RUN_ERROR', { message: scenario === 'empty-error' ? 'The AI returned an empty response.' : 'Selected Codex account needs sign-in. PRIVATE-UPSTREAM-DETAIL' });
        subscriber.complete(); return;
      }
      send('TEXT_MESSAGE_START', { messageId, role: 'assistant' });
      if (scenario === 'one-step') {
        const toolCallId = crypto.randomUUID();
        const root = '/app/space/' + spaceId;
        const step = { kind: 'assigned_path', title: 'First week', lesson: 'Shift handover',
          done: 1, total: 4, dueDate: null,
          url: root + '/page/20000000-0000-4000-8000-000000000002?path=30000000-0000-4000-8000-000000000003&step=1' };
        send('TOOL_CALL_START', { toolCallId, toolCallName: 'get_next_learning_step' });
        send('TOOL_CALL_ARGS', { toolCallId, delta: '{}' });
        send('TOOL_CALL_END', { toolCallId });
        send('TOOL_CALL_RESULT', { messageId, role: 'tool', toolCallId, content: JSON.stringify({ myTasksUrl: root + '/tasks', step }) });
      }
      if (scenario === 'workspace-search' || scenario === 'my-tasks' || scenario === 'my-tasks-upcoming') {
        const toolCallId = crypto.randomUUID();
        const search = scenario === 'workspace-search';
        const pageId = '20000000-0000-4000-8000-000000000002';
        const results = search ? {
          pages: [], notebooks: [{ id: 'n1', title: 'Gear notes' }],
          databases: [{ id: 'd1', name: 'Gear inventory' }],
        } : {
          paths: [{ id: '30000000-0000-4000-8000-000000000003', title: 'First week', due_date: null,
            done: 1, total: 2, nextPageId: pageId, nextPageTitle: 'Lab notes', nextIndex: 1 }],
          started: [{ id: '47777777-7777-4777-8777-777777777777', title: 'Library skills', due_date: null,
            done: 2, total: 3, nextPageId: pageId, nextPageTitle: 'Catalog basics', nextIndex: 2 }],
          tasks: [{ pageId, pageTitle: 'Lab notes', text: 'Restock supplies', index: 1 }],
          practice: { due: scenario === 'my-tasks' ? 2 : 0, upcoming: 3, nextDueAt: '2099-01-12T12:00:00Z' },
          totalTasks: 38, totalPaths: 1, truncated: true, route: '/app/tasks',
        };
        send('TOOL_CALL_START', { toolCallId, toolCallName: search ? 'search_workspace' : 'list_my_tasks' });
        send('TOOL_CALL_ARGS', { toolCallId, delta: JSON.stringify(search ? { query: 'gear' } : {}) });
        send('TOOL_CALL_END', { toolCallId });
        send('TOOL_CALL_RESULT', { messageId, role: 'tool', toolCallId, content: JSON.stringify(results) });
      }
      send('TEXT_MESSAGE_CONTENT', { messageId, delta: `Received in the same Copilot conversation: ${input.messages.filter((m: any) => m.role === 'user').at(-1)?.content}` });
      send('TEXT_MESSAGE_END', { messageId });
      send('RUN_FINISHED', { threadId: input.threadId, runId: input.runId });
      subscriber.complete();
    });
  }
}
const audio = () => ({ getTracks: () => [{ stop: () => { fixture.stoppedTracks++; } }] });
// Some headless WebKit builds don't include the optional media APIs.
if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: {} });
// WebKit testers hit a false speech error every time Copilot cleans up a chat
// if the synthetic voice can speak but can't cancel.
Object.defineProperty(window, 'speechSynthesis', { value: { speak() {}, cancel() {} } });
Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => {
  fixture.permissionRequests++;
  if (fixture.denyPermission) throw new DOMException('Denied', 'NotAllowedError');
  if (fixture.deferPermission) return new Promise(resolve => { fixture.grant = () => resolve(audio()); });
  return audio();
} });
class Recorder {
  static isTypeSupported() { return true; }
  state = 'inactive'; mimeType = 'audio/webm'; onstop?: () => void; ondataavailable?: (e: any) => void;
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; queueMicrotask(() => { this.ondataavailable?.({ data: new Blob(['synthetic audio'], { type: 'audio/webm' }) }); this.onstop?.(); }); }
}
(window as any).MediaRecorder = Recorder;
function Surface() {
  const location = useLocation();
  return <div className="p-5 sm:p-10 max-w-4xl mx-auto">
    <div className="set-mono text-set-accent mb-5">ROBOTICS LAB / WORKSPACE</div>
    <h1 className="text-3xl text-set-text font-semibold mb-3">Make knowledge useful.</h1>
    <p className="text-set-dim max-w-lg mb-8">Keep your research, learning material and tools together. Your Copilot is here to help you work.</p>
    <div className="set-card p-5 mb-4"><div className="set-mono text-set-dim mb-3">CURRENT PROJECT</div><h2 className="text-lg text-set-text">Robotic arm — learning notebook</h2><p className="text-sm text-set-dim mt-2">Mechanics, joint limits and the next experiment.</p></div>
    <p className="text-xs text-set-dim" data-fixture-route>{location.pathname}</p>
    <p className="text-xs text-set-dim mt-8">Interface test · synthetic workspace content</p>
  </div>;
}
const agent = new FixtureAgent({ agentId: 'set_guide' });
// A data router, like production's main.tsx: pages that call useBlocker crash under MemoryRouter.
function Shell() {
  return <CopilotKit selfManagedAgents={{ set_guide: agent }} enableInspector={false} showDevConsole={false}>
    <CopilotCoreBridge /><CopilotInteractionProvider><Outlet /></CopilotInteractionProvider>
  </CopilotKit>;
}
const router = createMemoryRouter(createRoutesFromElements(
  <Route element={<Shell />}>
    <Route path="/app/space/:spaceId" element={<AppShellInner />}>
      <Route path="workflows" element={<WorkflowsView />} />
      {training && <Route path="paths" element={<PathsView />} />}
      {training && <Route path="tasks" element={<MyTasksView />} />}
      {training && <Route path="pages" element={<PagesList />} />}
      <Route path="settings" element={<SettingsView />} /><Route path="*" element={<Surface />} /><Route index element={location.search.includes('dashboard') ? <DashboardView /> : <Surface />} />
    </Route>
  </Route>
), { initialEntries: [`/app/space/${spaceId}${startAt}${location.hash}`] });
createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />);
