import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { useApp } from '../../stores/app';
import { Check, Copy, Radio } from 'lucide-react';
import courier from '../scenery/courier.png';
import { useCopyText } from './useCopyText';
import { active, type Work } from './useAssignments';
import Snippet from './Snippet';
import SelectedSources from './SelectedSources';

function Delivered({ reply }: { reply: string }) {
  const { code, status, copy } = useCopyText(reply);
  return <div className="mt-3 rounded-xl bg-set-panel2/70 px-4 pb-4 pt-1 leading-relaxed [overflow-wrap:anywhere]">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 border-b border-dashed border-set-border pb-1">
      <p className="inline-flex min-h-11 items-center gap-2 font-semibold">
        <img src={courier} alt="" width={50} height={31} className="w-10 [image-rendering:pixelated]"/>
        Agent reply
      </p>
      <button type="button" className="inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline"
        onClick={copy} aria-label="Copy reply">
        {status === 'copied' ? <Check size={16} aria-hidden/> : <Copy size={16} aria-hidden/>}
        <span aria-live="polite">{status === 'copied' ? 'Copied' : 'Copy reply'}</span>
      </button>
    </div>
    <span ref={code} className="block select-text whitespace-pre-wrap" aria-live="polite">{reply}</span>
    {status === 'manual' && <p className="mt-2 text-set-dim" role="status">Copy the selected reply manually.</p>}
  </div>;
}

export function AgentReply({ item }: { item: Work }) {
  if (!item.reply) return null;
  if (item.state === 'completed') return <Delivered key={item.id + ':' + item.version} reply={item.reply}/>;
  return <div className="mt-3 rounded-xl bg-set-panel2/70 px-4 py-3 leading-relaxed">
    <p className="font-semibold">{active(item) ? 'Agent update' : 'Agent reply'}</p>
    <p aria-live="polite" className="mt-1 whitespace-pre-wrap">{item.reply}</p>
  </div>;
}

type PromptProps = { item: Work; spaceId: string; refresh: () => void };

function QueueAssignment({ item, spaceId, refresh }: PromptProps) {
  const [busy, lock] = useState(false);
  const [error, warn] = useState('');
  async function enqueue() {
    if (busy || !item.queueId || spaceId !== useApp.getState().currentSpaceId) return;
    lock(true);
    warn('');
    try {
      await api.post('/spaces/' + spaceId + '/mcp/mine/' + item.agentId + '/handoffs/' + item.id + '/pickup',
        { version: item.version, pickupId: item.queueId });
    } catch (e) {
      warn(e instanceof ApiError && [403, 404, 409].includes(e.status)
        ? 'The assignment or access changed. Check the latest status.'
        : 'Couldn’t confirm pickup. Refresh the assignment before retrying.');
    } finally {
      lock(false);
      refresh();
    }
  }
  return <>
    <button className="set-btn-primary mt-3 inline-flex min-h-11 items-center gap-2" type="button"
      disabled={busy} onClick={enqueue}>
      <Radio size={16} aria-hidden/>{busy ? 'Queueing…' : 'Queue for pickup'}
    </button>
    {error && <p role="alert" className="mt-2 text-set-err">{error}</p>}
  </>;
}

export function AgentPrompt({ item, spaceId, refresh }: PromptProps) {
  if (!active(item) || item.canAssign === false) return null;
  const prompt = <Snippet preview label="Copy agent prompt" value={item.request}/>;
  if (item.state === 'pending' && (item.pickup || item.queueId)) return <div className="mt-3">
    {item.queueId ? <QueueAssignment item={item} spaceId={spaceId} refresh={refresh}/> :
      <p role="status" className="inline-flex items-center gap-2 font-medium">
        <Radio aria-hidden size={16} className="shrink-0"/>
        {item.pickup === 'queued' ? 'Queued for automatic pickup' : 'Waiting for the listener. Start it from Connections.'}
      </p>}
    <details>
      <summary className="min-h-11 cursor-pointer py-3 text-set-dim">Pick up manually</summary>
      {prompt}
    </details>
  </div>;
  if (item.state !== 'pending') return <details className="mt-1">
    <summary className="min-h-11 cursor-pointer py-3 text-set-dim">Resume in your agent</summary>
    {prompt}
  </details>;
  return <>
    <p className="mt-3 text-set-dim">If your agent doesn’t check its inbox, send it this prompt.</p>
    {prompt}
  </>;
}

export default function AssignmentDetails({ item, canPrompt, agent, spaceId, refresh }: PromptProps & { canPrompt: boolean; agent?: string }) {
  const instructions = item.instructions !== item.summary && <p className="mt-2 whitespace-pre-wrap">{item.instructions}</p>;
  return <div className="text-sm [overflow-wrap:anywhere]">
    <AgentReply item={item}/>
    <SelectedSources sources={item.links} agent={canPrompt && item.state === 'completed' ? agent : undefined}/>
    {item.reply || item.links?.length ? instructions && <details>
      <summary className="min-h-11 cursor-pointer py-3 font-medium">Original instructions</summary>
      {instructions}
    </details> : instructions}
    {canPrompt && <AgentPrompt item={item} spaceId={spaceId} refresh={refresh}/>}
  </div>;
}
