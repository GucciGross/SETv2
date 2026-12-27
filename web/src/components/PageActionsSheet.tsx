import { useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Copy, FilePlus, Share2, Trash2 } from 'lucide-react';
import { useApp, type PageMeta } from '../stores/app';
import { api } from '../lib/api';
import { uuid } from '../lib/utils';
import { haptic } from '../lib/haptic';
import { useNewPage } from '../lib/useNewPage';
import { confirmDialog } from './Confirm';
import { toast } from './Toast';
import ShareMenu from './ShareMenu';
import WorkspaceDialog from './WorkspaceDialog';

export type PageAccess = { pages: boolean; share: boolean; trash: boolean };

export default function PageActionsSheet({ page, spaceId, access, onDone, onChild }: {
  page: PageMeta; spaceId: string; access: PageAccess; onDone: () => void; onChild?: () => void;
}) {
  const [writing, setBusy] = useState(false);
  const { creating, newPage } = useNewPage(spaceId);
  const busy = creating || writing;
  const { pageId } = useParams();
  const navigate = useNavigate();
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState('');
  const copy = useRef<{ spaceId: string; title: string; markdown: string; requestId: string }>();
  const title = page.title || 'Untitled';
  const refresh = () => useApp.getState().refreshPages(spaceId);

  async function duplicate() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (!copy.current) {
        const { page: source } = await api.get('/pages/' + page.id);
        if (source.richLesson && !await confirmDialog({ title: 'Copy the Markdown text?',
          body: 'The copy leaves out formatting and activities that require the original lesson.', confirmLabel: 'Copy text' })) return;
        copy.current = { spaceId, title: (source.title || title) + ' (copy)', markdown: source.markdown, requestId: uuid() };
      }
      await useApp.getState().createPage(copy.current);
      toast('Duplicated as “' + copy.current.title + '”', 'ok');
      onDone();
    } catch {
      setError('Couldn’t confirm the copy. Check Pages or retry here.');
      void refresh();
    } finally {
      setBusy(false);
    }
  }

  async function trash() {
    if (busy || !await confirmDialog({ title: 'Move “' + title + '” to trash?',
      body: 'You can restore this page from Trash.', confirmLabel: 'Move to trash', danger: true })) return;
    setBusy(true);
    setError('');
    try {
      await api.del('/pages/' + page.id);
      haptic(18);
      if (pageId === page.id) navigate('/app/space/' + spaceId + '/pages');
      toast('Moved to trash', 'ok');
      onDone();
    } catch {
      setError('Couldn’t confirm the move. Check Pages and Trash before trying again.');
    } finally {
      setBusy(false);
      void refresh();
    }
  }

  const action = 'flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm hover:bg-set-panel2';
  return <WorkspaceDialog title={sharing ? 'Share “' + title + '”' : title} close={onDone} busy={busy}>
    {sharing && access.share ? <ShareMenu pageId={page.id} embedded /> : <>
      {error && <p role="alert" className="mb-2 text-sm text-set-err">{error}</p>}
      {access.pages && <button type="button" className={action} disabled={busy} onClick={async () => {
        if (await newPage(page.id)) { onChild?.(); onDone(); }
      }}>
        <FilePlus size={16} aria-hidden/> {creating ? 'Creating subpage…' : 'Add subpage'}
      </button>}
      {access.pages && <button type="button" className={action} disabled={busy} onClick={duplicate}>
        <Copy size={16} aria-hidden /> Duplicate page
      </button>}
      {access.share && <button type="button" className={action} disabled={busy} onClick={() => setSharing(true)}>
        <Share2 size={16} aria-hidden /> Share page
      </button>}
      {access.trash && <button type="button" className={action + ' text-set-err'} disabled={busy} onClick={trash}>
        <Trash2 size={16} aria-hidden /> Move to trash
      </button>}
    </>}
  </WorkspaceDialog>;
}
