import { useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';
import WorkspaceDialog from './WorkspaceDialog';

type DeletedPage = { id: string; title: string; deleted_at?: string };

export default function PageTrash({ spaceId, canRestore, rail = false }: {
  spaceId: string; canRestore: boolean; rail?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" aria-label="Trash" aria-haspopup="dialog" data-hint={rail ? '' : undefined} data-hint-side="right"
      className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5" onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        setOpen(true);
      }}>
      <Trash2 size={15} aria-hidden/>{!rail && 'Trash'}
    </button>
    {open && <TrashDialog key={spaceId} spaceId={spaceId} canRestore={canRestore} close={() => setOpen(false)}/>}
  </>;
}

function TrashDialog({ spaceId, canRestore, close }: { spaceId: string; canRestore: boolean; close: () => void }) {
  const { data, loading, error, reload, update } = useApiResource<{ pages: DeletedPage[] }>('/spaces/' + spaceId + '/trash');
  const [pending, setPending] = useState('');
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const status = useRef<HTMLParagraphElement>(null);

  async function restore(page: DeletedPage) {
    if (pending || !canRestore) return;
    setPending(page.id);
    setMessage('');
    setFailure('');
    try {
      await api.post('/pages/' + page.id + '/restore', { keepParent: true });
      update(current => ({ pages: current.pages.filter(item => item.id !== page.id) }));
      setMessage('Restored “' + (page.title || 'Untitled') + '”.');
      status.current?.focus();
    } catch (reason) {
      setFailure(reason instanceof ApiError && reason.status === 403
        ? 'You don’t have permission to restore this page.'
        : 'Couldn’t confirm the restore. Check Trash and try again.');
      reload();
    } finally {
      setPending('');
      void useApp.getState().refreshPages(spaceId);
    }
  }

  return <WorkspaceDialog title="Trash" close={close} busy={!!pending}>
    <p ref={status} tabIndex={-1} role="status" className="text-sm outline-none [overflow-wrap:anywhere]">
      {message || (loading && 'Checking Trash…')}
    </p>
    {failure && <p role="alert" className="text-sm text-set-err">{failure}</p>}
    {error ? <p role="alert" className="text-sm">Couldn’t load Trash.{' '}
      <button className="min-h-11 underline" onClick={() => { setFailure(''); reload(); }}>Retry</button>
    </p> : !loading && data && (data.pages.length ?
      <ul className="mt-2 divide-y divide-set-border text-sm">
        {data.pages.map(page => <li key={page.id} className="flex items-center gap-2 py-2">
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <p className="font-medium">{page.title || 'Untitled'}</p>
            {page.deleted_at && <time dateTime={page.deleted_at} className="text-xs text-set-dim">
              {new Date(page.deleted_at).toLocaleString()}
            </time>}
          </div>
          {canRestore && <button type="button" className="set-btn min-h-11 shrink-0" disabled={!!pending}
            aria-label={'Restore ' + (page.title || 'Untitled')} onClick={() => restore(page)}>
            {pending === page.id ? 'Restoring…' : 'Restore'}
          </button>}
        </li>)}
      </ul> : <p className="py-3 text-sm text-set-dim">Trash is empty.</p>)}
  </WorkspaceDialog>;
}
