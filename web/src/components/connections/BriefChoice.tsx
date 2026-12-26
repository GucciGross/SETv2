export default function BriefChoice({ enabled, change, disabled }: {
  enabled: boolean; change: (enabled: boolean) => void; disabled?: boolean;
}) {
  return <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2 font-medium">
    <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={enabled}
      disabled={disabled} onChange={e => change(e.target.checked)}/>
    Include references from pages and notebooks
  </label>;
}
