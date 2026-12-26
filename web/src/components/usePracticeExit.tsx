import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bookmark } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { practicePath, practiceSummary, type PracticeSummary, type RoundTarget } from '../lib/sourceRound';

type Change = { revision: number; remove: true } | { revision: number; remaining: number[] };
type Notice = { title: string; text?: string; retry?: () => void; replace?: () => void; closeOnly?: boolean };

export function usePracticeExit(spaceId: string | null | undefined, target: RoundTarget | undefined,
  saved: () => void, complete: () => void, finish: () => void) {
  const [notice, setNotice] = useState<Notice>();
  const retry = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  const returning = useRef(false);
  const url = spaceId ? practicePath(spaceId) + '/saved' : '';
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (notice) retry.current?.focus();
    else if (returning.current) trigger.current?.focus();
    returning.current = false;
  }, [notice]);

  // Retain the exact revision after a lost response. Checking the slot a
  // second time could otherwise overwrite work saved on another device.
  async function save(order: number[], previous?: Change) {
    if (!target || !url || pending.current) return;
    pending.current = true;
    let change = previous;
    const resumed = 'revision' in target;
    setNotice({ title: order.length ? 'Saving practice…' : 'Finishing practice…' });
    try {
      if (!change && !resumed) {
        const current = practiceSummary.parse(await api.get(url));
        if (!mounted.current) return;
        change = { revision: current.revision, remaining: order };
        if (current.left) {
          setNotice({ title: 'Replace saved practice?',
            text: 'My Tasks has ' + current.left + (current.left === 1 ? ' card' : ' cards') + ' left in another round.',
            replace: () => void save(order, change) });
          return;
        }
      }
      if (!change && resumed) change = order.length
        ? { revision: target.revision, remaining: order } : { revision: target.revision, remove: true };
      if (!change) return;
      const result: PracticeSummary = practiceSummary.parse(await api.put(url, resumed ? change : { ...change, ...target }));
      if (!mounted.current) return;
      if (result.left !== order.length || result.revision !== change.revision + 1) throw Error('Unconfirmed round');
      setNotice(undefined);
      if (result.left) saved();
      else complete();
    } catch (error) {
      if (!mounted.current) return;
      const status = error instanceof ApiError ? error.status : 0;
      if (status === 412) setNotice({ title: 'Saved practice changed', text: 'Open My Tasks for the latest round.', closeOnly: true });
      else if ([403, 404, 409].includes(status)) setNotice({ title: 'Practice unavailable',
        text: 'A source changed or access ended. Start a new round from a current source.', closeOnly: true });
      else setNotice({ title: order.length ? 'Couldn’t confirm the save' : 'Couldn’t confirm removal from My Tasks',
        retry: () => void save(order, change) });
    } finally {
      pending.current = false;
    }
  }

  function cancel() {
    returning.current = true;
    setNotice(undefined);
  }
  return {
    stop: () => void save([]),
    pause: (order: number[]) => target && <div className="mt-3 border-t border-set-border pt-1 text-center">
      <button type="button" className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline"
        ref={trigger} onClick={() => void save(order)}><Bookmark size={16} aria-hidden/>Save and exit</button>
    </div>,
    notice: notice && <div className="py-4">
      <h3 className="text-lg font-semibold focus:outline-none" tabIndex={-1} ref={retry}>{notice.title}</h3>
      {notice.text && <p className="mt-2 text-set-dim">{notice.text}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {notice.closeOnly && <button type="button" className="set-btn min-h-11" onClick={finish}>Close</button>}
        {(notice.retry || notice.replace) && <>
          <button type="button" className="set-btn min-h-11" onClick={cancel}>Keep practicing</button>
          <button type="button" className="set-btn-primary min-h-11" onClick={notice.retry ?? notice.replace}>
            {notice.retry ? 'Retry' : 'Replace saved round'}
          </button>
        </>}
      </div>
    </div>,
  };
}
