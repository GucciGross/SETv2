import { Search, X } from 'lucide-react';
import { useRef } from 'react';

export default function ListFilter({ label, placeholder = label, value, change }: {
  label: string; placeholder?: string; value: string; change: (value: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return <div className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-set-border bg-set-panel pl-3 text-set-dim focus-within:border-set-accent focus-within:ring-1 focus-within:ring-set-accent">
    <Search size={16} aria-hidden className="shrink-0" />
    <input ref={ref} type="search" autoComplete="off" aria-label={label} placeholder={placeholder}
      className="h-full min-h-10 min-w-0 flex-1 bg-transparent text-base text-set-text focus-visible:!outline-none placeholder:text-set-dim md:text-sm [&::-webkit-search-cancel-button]:hidden"
      value={value} onChange={event => change(event.target.value)}
      onKeyDown={e => {
        if (e.key === 'Escape' && value && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          change('');
        }
      }}/>
    {value && <button type="button" className="grid w-11 shrink-0 place-items-center self-stretch rounded-lg hover:text-set-text"
      aria-label="Clear filter" onClick={() => { change(''); ref.current?.focus(); }}>
      <X size={16} aria-hidden />
    </button>}
  </div>;
}
