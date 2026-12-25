import { active, type Work } from './useAssignments';
import Snippet from './Snippet';
import SelectedSources from './SelectedSources';

export function AgentReply({ item }: { item: Work }) {
  if (!item.reply) return null;
  return <div className="mt-3 rounded-xl bg-set-panel2/70 px-4 py-3 leading-relaxed">
    <p className="font-semibold">{active(item) ? 'Agent update' : 'Agent reply'}</p>
    <p aria-live="polite" className="mt-1 whitespace-pre-wrap">{item.reply}</p>
  </div>;
}

export function AgentPrompt({ item }: { item: Work }) {
  if (!active(item) || item.canAssign === false) return null;
  const prompt = <Snippet preview label="Copy agent prompt" value={item.request}/>;
  if (item.state !== 'pending') return <details className="mt-1">
    <summary className="min-h-11 cursor-pointer py-3 text-set-dim">Resume in your agent</summary>
    {prompt}
  </details>;
  return <>
    <p className="mt-3 text-set-dim">If your agent doesn’t check its inbox, send it this prompt.</p>
    {prompt}
  </>;
}

export default function AssignmentDetails({ item, canPrompt }: { item: Work; canPrompt: boolean }) {
  const instructions = item.instructions !== item.summary && <p className="mt-2 whitespace-pre-wrap">{item.instructions}</p>;
  return <div className="text-sm [overflow-wrap:anywhere]">
    <AgentReply item={item}/>
    <SelectedSources sources={item.links}/>
    {item.reply || item.links?.length ? instructions && <details>
      <summary className="min-h-11 cursor-pointer py-3 font-medium">Original instructions</summary>
      {instructions}
    </details> : instructions}
    {canPrompt && <AgentPrompt item={item}/>}
  </div>;
}
