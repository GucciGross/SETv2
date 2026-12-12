import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { pathUrl } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';
import { confirmDialog } from './Confirm';

interface Props {
  spaceId: string;
  disabled: boolean;
  highlightId?: string;
}

interface Draft {
  requestId: string;
  title: string;
  lessonCount: number;
  version: number;
  updatedAt: string;
}

export default function TrainingDrafts(props: Props) {
  return <DraftList key={props.spaceId} {...props} />;
}

function DraftList({ spaceId, disabled, highlightId }: Props) {
  const url = '/spaces/' + spaceId + '/training/drafts';
  const { data, error, loading, reload, update } = useApiResource<{ drafts?: Draft[] }>(url);
  const drafts = data?.drafts ?? [];
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState('');
  const [problem, setProblem] = useState('');
  const panelId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const highlighted = useRef<string>();
  const restore = useRef<number>();

  useLayoutEffect(() => {
    if (loading || error || disabled || deleting) return;
    const links = panel.current?.querySelectorAll('a');
    if (!highlightId) highlighted.current = undefined;
    if (highlightId && highlighted.current !== highlightId) {
      const index = drafts.findIndex(item => item.requestId === highlightId);
      if (index >= 0) {
        restore.current = undefined;
        if (!open) { setOpen(true); return; }
        highlighted.current = highlightId;
        links?.[index]?.focus();
      }
    }
    if (restore.current !== undefined) {
      const next = Math.min(restore.current, drafts.length - 1);
      restore.current = undefined;
      (links?.[next] ?? toggle.current ?? document.getElementById('import-training'))?.focus();
    }
  }, [drafts, loading, error, disabled, deleting, highlightId, open]);

  async function remove(draft: Draft, index: number, trigger: HTMLButtonElement) {
    trigger.focus({ preventScroll: true });
    const confirmed = await confirmDialog({
      title: 'Delete draft?', body: '“' + (draft.title.trim() || 'Untitled') + '” will be permanently deleted.',
      confirmLabel: 'Delete draft', cancelLabel: 'Keep draft', danger: true,
    });
    if (!confirmed || !trigger.isConnected || trigger.disabled) return;
    setDeleting(draft.requestId);
    try {
      const result = await api.del<{ ok: boolean }>(url + '/' + encodeURIComponent(draft.requestId) + '?version=' + draft.version);
      if (!result.ok) throw new Error();
      if (trigger.isConnected && (document.activeElement === trigger || document.activeElement === document.body)) {
        restore.current = index;
      }
      update(current => ({ drafts: current.drafts?.filter(item => item.requestId !== draft.requestId) }));
    } catch (reason) {
      setProblem(reason instanceof ApiError && [404, 409].includes(reason.status)
        ? 'This draft changed or was removed. Reload your drafts before deleting.'
        : 'Could not confirm deletion. Reload your drafts to check.');
    } finally { setDeleting(''); }
  }

  if (!drafts.length && !error) return null;
  const blocked = disabled || loading || !!deleting || !!problem || !!error;
  return <div className="mb-4 text-sm text-set-text">
    {(error || problem) && <div role="alert">
      {error ? 'Could not load your drafts.' : problem}
      <button type="button" disabled={disabled || loading} className="ml-2 min-h-11 underline underline-offset-4"
        onClick={() => { restore.current = -1; setProblem(''); reload(); }}>Retry</button>
    </div>}
    {!!drafts.length && <>
      <button ref={toggle} type="button" className="inline-flex min-h-11 items-center gap-1.5 font-medium"
        aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)}>
        <ChevronRight aria-hidden size={16} className={'motion-safe:transition-transform duration-150 ease-out ' + (open ? 'rotate-90' : '')} />
        Your drafts ({drafts.length})
      </button>
      <div ref={panel} id={panelId} hidden={!open}>
        <p className="mb-2 text-set-dim">Only you can see these drafts.</p>
        <ul className="divide-y divide-set-border border-y border-set-border">
          {drafts.map((draft, index) => {
            const title = draft.title.trim() || 'Untitled';
            return <li key={draft.requestId} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <div className="break-words font-medium">{title}</div>
                <div className="mt-0.5 text-xs text-set-dim">
                  {draft.lessonCount} {draft.lessonCount === 1 ? 'lesson' : 'lessons'} · Updated{' '}
                  <time dateTime={draft.updatedAt}>{new Date(draft.updatedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</time>
                </div>
              </div>
              {blocked ? <span className="text-set-dim">{deleting === draft.requestId ? 'Deleting…' : 'Resume'}</span>
                : <Link className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
                    to={pathUrl(spaceId) + '?draft=' + encodeURIComponent(draft.requestId)} aria-label={'Resume ' + title}>Resume</Link>}
              <button type="button" className="set-btn-ghost grid size-11 shrink-0 place-items-center disabled:opacity-40"
                disabled={blocked} aria-label={'Delete ' + title} title="Delete draft"
                onClick={e => void remove(draft, index, e.currentTarget)}><Trash2 size={16} aria-hidden /></button>
            </li>;
          })}
        </ul>
      </div>
    </>}
  </div>;
}
