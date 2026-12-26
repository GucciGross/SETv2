/** Deterministic test agent, never imported by the production application. */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { CopilotKit } from '@copilotkit/react-core/v2';
import type { BaseEvent } from '@ag-ui/core';
import { AbstractAgent } from '@ag-ui/client';
import { Observable } from 'rxjs';
import GuideFab from '../../src/components/GuideFab';
import { ApprovalProvider } from '../../src/components/copilot/ApprovalWatcher';
import { CopilotInteractionProvider } from '../../src/components/copilot/CopilotDock';
import { CopilotCoreBridge } from '../../src/lib/copilot';
import { useApp } from '../../src/stores/app';
import '../../src/index.css';
import styles from 'virtual:copilotkit-v2-styles';
const style = document.createElement('style'); style.textContent = styles; document.head.append(style);
const spaceId = '10000000-0000-4000-8000-000000000001';
useApp.setState({ currentSpaceId: spaceId, user: { id: 'author', name: 'Author', email: 'author@example.invalid' }, spaces: [{ id: spaceId, name: 'Training', kind: 'team', icon: '', role: 'owner' }] });
const fixture = (window as any).approvalFixture = { cards: false, timeoutMs: 180000, calls: [], finish: (_status: string) => {}, repeat: () => {} };
class FixtureAgent extends AbstractAgent {
  private stop?: () => void;
  run(input: any) {
    return new Observable<BaseEvent>((subscriber) => {
      const callId = crypto.randomUUID(), runId = crypto.randomUUID(), messageId = `tc-${callId}`;
      const send = (type: string, rest = {}) => subscriber.next({ type, ...rest } as BaseEvent);
      send('RUN_STARTED', { threadId: input.threadId, runId: input.runId });
      send('TEXT_MESSAGE_START', { messageId, role: 'assistant' });
      const source = { kind: 'page', id: '10000000-0000-4000-8000-000000000003' };
      const tool = fixture.cards ? 'h5p_create_from_source' : 'h5p_create_draft';
      const args = fixture.cards ? { source, requestId: crypto.randomUUID() } : { title: 'Threshold Hunter — interactive lesson' };
      send('TOOL_CALL_START', { toolCallId: callId, toolCallName: tool });
      send('TOOL_CALL_ARGS', { toolCallId: callId, delta: JSON.stringify(args) });
      const request = { runId, callId, threadId: input.threadId, spaceId, tool, args, expiresAt: Date.now() + fixture.timeoutMs };
      fixture.repeat = () => send('CUSTOM', { name: 'approval_request', value: request });
      fixture.repeat();
      fixture.finish = (status: string) => {
        send('CUSTOM', { name: 'approval_resolved', value: { ...request, status } });
        send('TOOL_CALL_END', { toolCallId: callId });
        send('TOOL_CALL_RESULT', { messageId, role: 'tool', toolCallId: callId, content: JSON.stringify(status === 'approved'
          ? { activity: { id: '10000000-0000-4000-8000-000000000002', spaceId,
              title: request.args.title ?? 'Checking in a return · Recall cards', draftRevision: fixture.cards ? 1 : 0,
              ...(fixture.cards && { cardSource: source }), publishedRevision: null } }
          : { executed: false, approval: { status }, ...(status === 'rejected' ? { rejected: true } : {}) }) });
        send('TEXT_MESSAGE_END', { messageId });
        send('RUN_FINISHED', { threadId: input.threadId, runId: input.runId });
        subscriber.complete();
      };
      // AbstractAgent.abortRun() is a no-op; real agents are HttpAgents whose abort
      // errors the fetch and finalizes the run. Mirror that so "Stop" can cancel.
      this.stop = () => { subscriber.complete(); };
      return () => { this.stop = undefined; };
    });
  }
}
const agent = new FixtureAgent({ agentId: 'set_guide' });
const originalAbort = agent.abortRun.bind(agent);
agent.abortRun = () => { agent['stop']?.(); originalAbort(); };
createRoot(document.getElementById('root')!).render(<MemoryRouter><CopilotKit selfManagedAgents={{ set_guide: agent }} enableInspector={false}>
  <CopilotCoreBridge /><CopilotInteractionProvider>
  <main className="p-6"><h1 className="text-lg">Learning workspace</h1><p className="text-set-dim">Copilot approvals must stay inside the conversation.</p></main>
  <ApprovalProvider><GuideFab editingBot={false} /></ApprovalProvider>
  </CopilotInteractionProvider>
</CopilotKit></MemoryRouter>);
