import { useEffect, useState } from 'react';
import { Radar } from 'lucide-react';
import './pickup.css';

// Watching is a choice for this source set and pickup, never a preference.
// Clear it when the form closes, a different destination loads or the
// member switches to another type of request.
export function useTaskFrequency(scope: string | undefined) {
  const [chosen, choose] = useState<string>();
  useEffect(() => { if (chosen !== scope) choose(undefined); }, [chosen, scope]);
  return { watching: !!scope && chosen === scope, change: (value: boolean) => choose(value ? scope : undefined) };
}

export default function TaskFrequency({ watching, change, disabled, matches }: {
  watching: boolean; change: (watching: boolean) => void; disabled: boolean; matches?: boolean;
}) {
  return <>
    <div role="group" aria-label="Task frequency" className="set-task-frequency">
      {[false, true].map(updates => <button type="button" key={String(updates)}
        aria-pressed={watching === updates} disabled={disabled}
        onClick={() => { if (watching !== updates) change(updates); }}>
        {updates && <Radar size={16} aria-hidden/>}{updates ? matches ? 'Watch matches' : 'Watch for changes' : 'Run once'}
      </button>)}
    </div>
    {watching && <p className="mt-2 text-sm text-set-dim" role="status">
      {matches ? 'SET checks your selection about once a minute. Changed results go to your Inbox.'
        : 'SET checks about once a minute. Changes appear in your Inbox.'}
    </p>}
  </>;
}
