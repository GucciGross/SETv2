import type { Space } from '../stores/app';

export function notebookAccess(space?: Space) {
  const edit = space?.role === 'editor' || space?.role === 'owner';
  const granted = (name: string) => edit || !!space?.permissions?.includes(name);
  return {
    notebooks: granted('notebooks'),
    subjects: granted('subjects'),
    sources: granted('sources'),
    h5p: granted('h5p'),
    generate: granted('generate'),
    chat: !!space && (space.role === 'owner' || !space.permissions || space.permissions.includes('aiUse')),
  };
}
