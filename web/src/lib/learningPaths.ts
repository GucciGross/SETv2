import { api } from './api';
import type { Space } from '../stores/app';

export * from './learningCalendar';

export function canImportTraining(space?: Space) {
  return space?.role === 'owner' || space?.role === 'editor' || !!space?.permissions?.includes('training');
}

export async function saveStep(pathId: string, itemIndex: number, pageId: string, done: boolean) {
  await api.post(`/paths/${pathId}/progress`, { itemIndex, pageId, done });
}
