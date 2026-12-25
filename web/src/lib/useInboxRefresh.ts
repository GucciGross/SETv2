import { useEffect } from 'react';

export function useInboxRefresh(open: boolean, interval: number | null, reload: () => void) {
  useEffect(() => {
    if (!open) return;
    const refresh = () => { if (!document.hidden) reload(); };
    const timer = interval ? window.setInterval(refresh, interval) : undefined;
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [open, interval, reload]);
}
