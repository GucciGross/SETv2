import { useLocation } from 'react-router-dom';
import { useApp } from '../stores/app';
import { editionUrl, lessonUrl } from './learningCalendar';
import { workspaceLink } from './workspaceLink';

// Navigation hints only. No titles, excerpts, search terms or arbitrary URLs
// in history. Both the destination and the return read their own permissions.
export type SourceReturn = {
  user: string;
  space: string;
  pageId: string;
  lesson?: { pathId: string; index: number } | null;
  approved?: { pathId: string; editionId: string; releaseId: string; issueId?: string; index?: number };
};

const validId = (id: unknown) => typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);

// Don't take focus back if the reader moved on while the view loaded.
export function focusReaderTarget(element: HTMLElement | null) {
  if (document.activeElement === document.body) element?.focus();
}

export function useSourceReturn(space: string) {
  const { state } = useLocation();
  const user = useApp(s => s.currentSpaceId === space && s.user?.id);
  const paths = useApp(s => s.surfaces.paths);
  const from: SourceReturn | undefined = state?.fromSource;
  if (!user || !from || from.user !== user || from.space !== space || !validId(from.pageId)) return;
  const page = '/app/space/' + space + '/page/' + from.pageId;
  if (workspaceLink(page) !== page) return;
  // Rebuild only the IDs we can pass on. A live step is never an edition index.
  const source: SourceReturn = { user, space, pageId: from.pageId };
  if (from.approved) {
    const { pathId, editionId, releaseId, issueId, index } = from.approved;
    if (!paths || !validId(pathId) || !validId(editionId) || !validId(releaseId) ||
      (issueId !== undefined && !validId(issueId)) ||
      (index !== undefined && (!Number.isSafeInteger(index) || index < 0 || index >= 40))) return;
    source.approved = { pathId, editionId, releaseId, issueId, index };
  }
  const step = paths && from.lesson;
  if (step && validId(step.pathId) && Number.isSafeInteger(step.index) && step.index >= 0) {
    const to = lessonUrl(space, step.pathId, from.pageId, step.index);
    if (workspaceLink(to) === to) {
      source.lesson = { pathId: step.pathId, index: step.index };
      return { page, source, to, label: 'Back to lesson ' + (step.index + 1) };
    }
  }
  return { page, source, to: page, label: 'Back to source' };
}

export function approvedUrl(source: SourceReturn) {
  const { approved, space } = source;
  return approved && editionUrl(space, approved.pathId, approved.editionId);
}
