import { useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

/** Only public addresses and templates belong here. Never render an API key. */
export default function Snippet({ value, label, onCopy, preview }: {
  value: string; label: string; onCopy?: () => void; preview?: boolean;
}) {
  // A different command or task must never inherit an earlier “Copied” state.
  return <CopyBlock key={value} value={value} label={label} onCopy={onCopy} preview={preview}/>;
}

function CopyBlock({ value, label, onCopy, preview }: {
  value: string; label: string; onCopy?: () => void; preview?: boolean;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const code = useRef<HTMLElement>(null);
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle');

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      if (!code.current) return;
      setStatus('copied');
      onCopy?.();
    } catch {
      if (details.current) details.current.open = true;
      if (code.current) {
        const range = document.createRange();
        range.selectNodeContents(code.current);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      setStatus('manual');
    }
  }

  if (preview) return <div className="mt-4 min-w-0">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <button type="button" className="set-btn-primary inline-flex min-h-11 items-center justify-center gap-2"
        onClick={copy} aria-label={label}>
        {status === 'copied' ? <Check size={16} aria-hidden/> : <Copy size={16} aria-hidden/>}
        {status === 'copied' ? 'Copied' : label}
      </button>
      {status === 'copied' && <span role="status">Paste the request in your agent.</span>}
    </div>
    <details ref={details} className="mt-1">
      <summary className="w-fit cursor-pointer py-3 font-medium text-set-accent">Preview request</summary>
      <span ref={code} className="block select-text whitespace-pre-wrap rounded-lg border border-set-border bg-set-bg p-3 [overflow-wrap:anywhere]">{value}</span>
    </details>
    {status === 'manual' && <p role="status">Copy the selected request and paste it in your agent.</p>}
  </div>;

  return <div className="my-2 min-w-0">
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 rounded-lg border border-set-border bg-set-bg py-1 pl-3 pr-1">
      <code ref={code} className="min-w-0 flex-1 basis-80 select-text whitespace-pre-wrap py-2 pr-2 text-[.8125rem] leading-relaxed [overflow-wrap:anywhere]">{value}</code>
      <button type="button" className="set-btn-ghost ml-auto inline-flex min-h-11 items-center gap-2 text-sm font-medium"
        aria-label={label} title={label} onClick={copy}>
        {status === 'copied' ? <Check size={15} aria-hidden/> : <Copy size={15} aria-hidden/>}
        <span aria-live="polite">{status === 'copied' ? 'Copied' : 'Copy'}</span>
      </button>
    </div>
    {status === 'manual' && <p className="mt-1 text-sm text-set-dim" role="status">Copy the selected text manually.</p>}
  </div>;
}
