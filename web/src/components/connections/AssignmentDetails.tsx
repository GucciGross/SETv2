import { active, type Work } from './useAssignments';
import Snippet from './Snippet';
import SelectedSources from './SelectedSources';

export default function AssignmentDetails({ item, canPrompt }: { item: Work; canPrompt: boolean }) {
  const instructions = item.instructions !== item.summary && <p className="mt-2 whitespace-pre-wrap">{item.instructions}</p>;
  return <div className="text-sm [overflow-wrap:anywhere]">
    {item.reply && <div className="mt-2 rounded-lg bg-set-bg p-3">
      <p className="font-medium">Agent reply</p>
      <p aria-live="polite" className="mt-1 whitespace-pre-wrap">{item.reply}</p>
    </div>}
    <SelectedSources sources={item.links}/>
    {item.reply || item.links?.length ? instructions && <details>
      <summary className="min-h-11 cursor-pointer py-3 font-medium">Original instructions</summary>
      {instructions}
    </details> : instructions}
    {active(item) && canPrompt && item.canAssign !== false && <Snippet preview label="Copy agent prompt" value={item.request}/>}
  </div>;
}
