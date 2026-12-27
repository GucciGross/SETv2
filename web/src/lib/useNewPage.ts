import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { confirmDialog } from '../components/Confirm';
import { toast } from '../components/Toast';
import { useApp } from '../stores/app';
import { ApiError } from './api';
import { uuid } from './utils';

/** A lost response can leave a real page behind. An explicit retry must use the same write. */
export function useNewPage(spaceId?: string | null) {
  const navigate = useNavigate();
  const running = useRef(false);
  const [creating, setCreating] = useState(false);

  async function newPage(parentId?: string) {
    if (!spaceId || running.current) return false;
    const start = location.href;
    const active = () => location.href === start && useApp.getState().currentSpaceId === spaceId;
    const input = { spaceId, parentId, title: 'Untitled', requestId: uuid() };
    running.current = true;
    setCreating(true);
    try {
      while (active()) {
        try {
          const page = await useApp.getState().createPage(input);
          if (!active()) return false;
          navigate('/app/space/' + spaceId + '/page/' + page.id, { state: { newPage: true } });
          return true;
        } catch (error) {
          void useApp.getState().refreshPages(spaceId);
          if (!active()) return false;
          if (error instanceof ApiError && [400, 401, 403, 404, 409].includes(error.status)) {
            toast(error.status === 409 ? 'The page changed. Check Pages for the latest version.' :
              'Couldn’t create a page here. Check your access.', 'error');
            return false;
          }
          if (!await confirmDialog({ title: 'Couldn’t confirm the new page', confirmLabel: 'Retry',
            body: 'Retry to recover the same page, or check Pages for an untitled page.' })) return false;
        }
      }
      return false;
    } finally {
      running.current = false;
      setCreating(false);
    }
  }

  return { creating, newPage };
}
