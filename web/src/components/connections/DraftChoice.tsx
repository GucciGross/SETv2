import { useState } from 'react';
import { useApp } from '../../stores/app';

// Only the form being submitted can request a copy. Remount this control
// when the installation or pickup setting changes.
export function DraftChoice({ spaceId, disabled, onChange }: {
  spaceId: string; disabled?: boolean; onChange?: () => void;
}) {
  const [checked, setChecked] = useState(false);
  const space = useApp(s => s.spaces.find(w => w.id === spaceId));
  if (!space || (space.role !== 'owner' && (space.role !== 'editor' || space.permissions && !space.permissions.includes('drafts'))))
    return null;
  return <div className="w-full basis-full">
    <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
      <input type="checkbox" name="privateDraft" className="size-4 shrink-0 accent-set-accent"
        disabled={disabled} checked={checked} onChange={e => { setChecked(e.target.checked); onChange?.(); }}/>
      Save reply as a private draft
    </label>
    {checked && <p className="mb-2 ml-[1.625rem] text-[13px] leading-snug text-set-dim">
      Keeps a copy even if the source changes. Nothing is published.
    </p>}
  </div>;
}
