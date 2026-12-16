import { useState } from 'react';

// The foreground is a paint layer only. Each option has one native button,
// one accessible name and one pressed state, even mid-transition.
export function DraftSwitch<T extends string>({ label, options, value, onChange }: {
  label: string; options: readonly { id: T; label: string }[]; value: T; onChange: (value: T) => void;
}) {
  const [motion, setMotion] = useState(false);
  const index = options.findIndex(item => item.id === value);
  const step = 100 / options.length;
  return <div role="group" aria-label={label} className="draft-switch" data-motion={motion}>
    {options.map(option => <button type="button" key={option.id} aria-pressed={value === option.id}
      onClick={event => {
        setMotion(event.detail > 0);
        onChange(option.id);
      }}>{option.label}</button>)}
    <div aria-hidden="true" className="draft-switch-ink"
      style={{ clipPath: `inset(0 ${100 - step * (index + 1)}% 0 ${step * index}% round 6px)` }}>
      {options.map(option => <span key={option.id}>{option.label}</span>)}
    </div>
  </div>;
}
