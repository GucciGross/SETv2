import { useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

/** Only public addresses and templates belong here. Never render an API key. */
export default function Snippet({ value, label }: { value: string; label: string }) {
  const code = useRef<HTMLElement>(null);
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle');

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus('copied');
    } catch {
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
