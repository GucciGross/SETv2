import { api } from './api';

export * from './learningCalendar';

export async function saveStep(pathId: string, itemIndex: number, pageId: string, done: boolean) {
  await api.post(`/paths/${pathId}/progress`, { itemIndex, pageId, done });
}
