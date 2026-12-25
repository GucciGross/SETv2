import { useRef, useState } from 'react';

// Key the calling component to the request or reply revision. If the browser
// denies clipboard access, select only the visible text for a manual copy.
export function useCopyText(value: string, onCopy?: () => void) {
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

  return { details, code, status, copy };
}
