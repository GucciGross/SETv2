import { z } from 'zod';
import { editionUrl, lessonUrl, pageTaskUrl, pathUrl } from './learningCalendar';

const step = { id: z.uuid(), title: z.string(), lesson: z.string().nullable(), index: z.int().nonnegative().nullable() };
const target = z.discriminatedUnion('kind', [
  z.strictObject({ ...step, kind: z.literal('path'), due: z.iso.date().nullable(), pageId: z.uuid().nullable() }),
  z.strictObject({ ...step, kind: z.literal('edition'), due: z.null(), pathId: z.uuid(), number: z.int().positive() }),
  z.strictObject({ kind: z.literal('page'), id: z.uuid(), title: z.string(), due: z.null(), page: z.string(), index: z.int().nonnegative(),
    revision: z.string().regex(/^[0-9a-f]{32}$/).optional() }),
]);

// Keep replies plain text. Only targets resolved by SET can open workspace routes.
export function taskTargets(spaceId: string, value: unknown) {
  if (!z.uuid().safeParse(spaceId).success || !Array.isArray(value) || value.length > 3) return;
  return value.map(entry => {
    const item = target.safeParse(entry).data;
    if (!item) return null;
    const to = item.kind === 'edition' ? editionUrl(spaceId, item.pathId, item.id)
      : item.kind === 'page' ? pageTaskUrl(spaceId, { pageId: item.id, index: item.index, revision: item.revision })
      : item.pageId && item.index != null ? lessonUrl(spaceId, item.id, item.pageId, item.index)
      : pathUrl(spaceId, item.id);
    return { ...item, to };
  });
}
