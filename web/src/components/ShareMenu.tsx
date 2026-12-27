import { useLayoutEffect, useRef, useState } from 'react';
import { Ban, Check, Copy, Download, Eye, Link2, Share2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { uuid } from '../lib/utils';
import { confirmDialog } from './Confirm';
import PageActionMenu from './PageActionMenu';
import { toast } from './Toast';

type PublicLink = {
  id: string; token: string; view_count: number; created_at: string; revoked_at: string | null;
};
type Request = { requestId: string } | { linkId: string };

export default function ShareMenu({ pageId, embedded = false }: { pageId: string; embedded?: boolean }) {
  const [open, setOpen] = useState(embedded);
  const [message, notice] = useState('');
  const [error, warn] = useState('');
  const [pending, wait] = useState<Request>();
  const [retry, recover] = useState<Request>();
  const [copied, mark] = useState('');
  const [manual, select] = useState('');
  const fallback = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const path = '/pages/' + pageId + '/share';
  const list = useApiResource<{ shares: PublicLink[] }>(open ? path + 's' : null);
  const ready = !!list.data && !list.error && !list.loading;
  const rows = ready ? list.data!.shares : [];
  const count = rows.filter(s => !s.revoked_at).length;
  const denied = list.error instanceof ApiError && [403, 404].includes(list.error.status);
  const manualLink = rows.find(row => row.id === manual && !row.revoked_at);
  useLayoutEffect(() => {
    if (manualLink && fallback.current) {
      fallback.current.focus();
      fallback.current.select();
    }
  }, [manualLink]);

  function toggle(show: boolean) {
    setOpen(show);
    select('');
    mark('');
    if (!retry && !lock.current) {
      notice('');
      warn('');
    }
  }
  async function send(request: Request) {
    if (lock.current || !ready) return;
    lock.current = true;
    wait(request);
    recover(undefined);
    select('');
    mark('');
    notice('');
    warn('');
    const create = 'requestId' in request;
    try {
      if (create) await api.post(path, request);
      else await api.del('/share-links/' + request.linkId);
      notice(create ? 'Public link created.' : 'Link revoked.');
    } catch (e) {
      if (e instanceof ApiError && [400, 403, 404, 409].includes(e.status)) {
        warn(e.status === 409 ? 'This request can’t be reused. Check the current links.' : 'Check your sharing access to this page.');
      } else {
        recover(request);
        warn(create ? 'Couldn’t confirm creation. Retry to recover the same link.' :
          'Couldn’t confirm revocation. Check whether the link is still active.');
      }
    } finally {
      wait(undefined);
      lock.current = false;
      list.reload();
    }
  }
  async function revoke(id: string, control: HTMLButtonElement) {
    control.focus({ preventScroll: true });
    if (await confirmDialog({ title: 'Revoke this link?', body: 'Anyone opening it will get a "no longer available" page.',
      confirmLabel: 'Revoke', danger: true }) && control.isConnected) void send({ linkId: id });
  }
  async function copy(link: PublicLink) {
    mark('');
    notice('');
    select('');
    try {
      await navigator.clipboard.writeText(location.origin + '/share/' + link.token);
      mark(link.id);
      notice('Link copied.');
    } catch { select(link.id); }
  }

  const controls = <>
    <p className="mb-3 text-sm leading-relaxed">Anyone with the link can read this page and future edits without signing in.</p>
    {list.loading && <p role="status" className="py-3 text-sm text-set-dim">Checking public links…</p>}
    {list.error && <p role="alert" className="text-sm">
      {denied ? 'You can’t manage public links for this page.' : 'Couldn’t load public links.'}{' '}
      <button type="button" className="min-h-11 underline" onClick={list.reload}>Retry</button>
    </p>}
    {ready && <>
      {error && <p role="alert" className="mb-2 text-sm text-set-warn">{error}{' '}
        {retry && <button type="button" className="min-h-11 underline" onClick={() => send(retry)}>
          {'requestId' in retry ? 'Retry creation' : 'Retry revocation'}
        </button>}
      </p>}
      {!retry && <button type="button" className="set-btn-primary mb-2 inline-flex min-h-11 w-full items-center justify-center gap-2"
        onClick={() => send({ requestId: uuid() })} disabled={!!pending}>
        <Link2 size={16} aria-hidden/>{pending && 'requestId' in pending ? 'Creating link…' :
          count ? 'Create another link' : 'Create public link'}
      </button>}
      {message && <p role="status" className="mb-2 text-sm text-set-ok">{message}</p>}
      {manualLink && <label className="mb-1 block text-sm">Select and copy this link
        <input readOnly className="set-input my-2 text-base" ref={fallback} aria-label="Public URL"
          onFocus={e => e.currentTarget.select()} value={location.origin + '/share/' + manualLink.token}/>
      </label>}
      <h3 className="py-1 text-xs font-semibold text-set-dim">{count ? 'Active links · ' + count : 'No active links'}</h3>
      <div className="max-h-52 divide-y divide-set-border overflow-auto overscroll-contain" role="list" aria-label="Public links">
        {rows.map(link => {
          const label = link.token.slice(0, 10);
          const disabled = !!pending;
          return <div role="listitem" key={link.id} className="flex min-h-12 items-center gap-1 py-1 text-xs">
            <div className="min-w-0 flex-1">
              <p className="truncate font-mono">/share/{label}…</p>
              {link.created_at && <time className="text-set-dim" dateTime={link.created_at}>
                {new Date(link.created_at).toLocaleDateString()}
              </time>}
            </div>
            <span className="inline-flex items-center gap-1 text-set-dim tabular-nums" title="views">
              <Eye size={13} aria-hidden/>{link.view_count}<span className="sr-only"> views</span>
            </span>
            {link.revoked_at ? <span className="px-2 text-set-dim">Revoked</span> : <>
              <button type="button" aria-label={'Copy link ' + label} disabled={disabled} onClick={() => copy(link)}
                className="set-btn-ghost grid size-11 place-items-center p-0">
                {copied === link.id ? <Check size={16} className="text-set-ok" aria-hidden/> : <Copy size={16} aria-hidden/>}
              </button>
              <button type="button" aria-label={'Revoke link ' + label} disabled={disabled} onClick={e => revoke(link.id, e.currentTarget)}
                className="set-btn-ghost grid size-11 place-items-center p-0 hover:text-set-err">
                <Ban size={16} aria-hidden/>
              </button>
            </>}
          </div>;
        })}
      </div>
    </>}
  </>;
  if (embedded) return controls;
  return <PageActionMenu title="Share page" width="w-80" open={open} setOpen={toggle}
    trigger={<><Share2 size={15} aria-hidden/> Share</>}>{controls}</PageActionMenu>;
}

export function DownloadPage({ id, title }: { id: string; title: string }) {
  const [busy, wait] = useState(false);
  async function download() {
    if (busy) return;
    wait(true);
    try {
      // A Blob keeps iOS standalone in the workspace.
      const res = await api.raw('/pages/' + id + '/export.md');
      if (!res.ok) throw new ApiError(res.status, 'Download unavailable');
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = (title || 'page') + '.md';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast(e instanceof ApiError && [403, 404].includes(e.status)
        ? 'Check your access to export this page.' : 'Couldn’t download this page. Try again.', 'error');
    } finally { wait(false); }
  }
  return <button type="button" aria-label="Download Markdown" title="Download Markdown" onClick={download}
    disabled={busy} aria-busy={busy}
    className="set-btn-ghost inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 max-sm:p-0">
    <Download size={16} aria-hidden/><span className="hidden sm:inline">{busy ? 'Downloading…' : 'Markdown'}</span>
  </button>;
}
