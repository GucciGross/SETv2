import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

// Safe to pass to JSONB. Keep IDs canonical so case cannot defeat uniqueness.
const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const point = z.number().int().min(-1_000_000).max(1_000_000);
const position = { id, x: point, y: point };
const length = z.number().int().min(32).max(4096);
const resource = z.strictObject({ kind: z.enum(['page', 'activity', 'issue']), id });
const box = { ...position, width: length, height: length, groupId: id.optional(), resource: resource.optional() };
const sample = z.number().int().min(0).max(4096);
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
const text = (max: number) => z.string().max(max).refine(s => !/[\0\uD800-\uDFFF]/u.test(s));

const item = z.discriminatedUnion('kind', [
  z.strictObject({ ...box, kind: z.literal('page'), pageId: id }),
  z.strictObject({ ...box, kind: z.literal('image'), fileId: id, alt: text(300) }),
  z.strictObject({ ...box, kind: z.literal('text'), text: text(2000), color, size: z.number().int().min(12).max(160) }),
  z.strictObject({ ...box, kind: z.literal('stroke'), color, alt: text(300),
    weight: z.number().int().min(1).max(32),
    points: z.array(z.tuple([sample, sample])).min(2).max(2048).describe('Normalized x,y pairs from 0 through 4096 in the object box.') }),
  z.strictObject({ ...box, kind: z.enum(['rectangle', 'ellipse']), color }),
]);
const frame = z.strictObject({
  ...position, width: z.number().int().min(160).max(16384).describe('Viewport width. Height is 9/16 of width.'),
  title: text(120), notes: text(4000).describe('Shared speaker notes, visible to workspace members.'),
  activityId: id.optional().describe('Live reference to a published H5P activity in this space.'),
});
const edge = z.strictObject({ source: id, target: id });
export const board = z.strictObject({
  format: z.literal(1),
  objects: z.array(item).max(500).describe('Back to front. Positions use the top left corner.'),
  links: z.array(edge).max(1000),
  frames: z.array(frame).max(100).describe('Presentation order. Removing a frame keeps the artwork.'),
}).superRefine((data, ctx) => {
  const objects = new Set(data.objects.map(o => o.id));
  if (new Set([...objects, ...data.frames.map(f => f.id)]).size !== data.objects.length + data.frames.length)
    ctx.addIssue({ code: 'custom', message: 'Use unique object and frame IDs.' });
  const links = new Set<string>();
  for (const { source, target } of data.links) {
    const key = [source, target].sort().join(':');
    if (!objects.has(source) || !objects.has(target) || source === target || links.has(key)) {
      ctx.addIssue({ code: 'custom', message: 'Each connector must join a different pair of existing objects.' });
      break;
    }
    links.add(key);
  }
});

export const revision = z.number().int().min(0).max(2147483646);
export const canvasWrite = z.strictObject({ version: revision, board });
export const binding = z.strictObject({
  objectId: id, slot: z.enum(['card','frame','link']), kind: resource.shape.kind,
  sourceId: id, revision: z.string().regex(/^(?:[a-f0-9]{32}|[1-9][0-9]{0,9})$/), releaseId: id.nullable(),
});
export const patch = z.strictObject({
  confirmSources: z.array(binding).max(100).optional().describe('Optional checks for newly linked sources or explicit reviews of changed links. Pass the exact current revision and releaseId.'),
  objects: z.array(item).max(500).optional().describe('Full new or changed objects from the given version. Omitted objects are preserved.'),
  frames: z.array(frame).max(100).optional(),
  remove: z.array(id).max(600).optional(),
  connect: z.array(edge).max(1000).optional(),
  disconnect: z.array(edge).max(1000).optional(),
  layers: z.array(id).max(500).optional().describe('Optional complete back-to-front order after editing.'),
  sequence: z.array(id).max(100).optional().describe('Optional complete frame order after editing.'),
});
export const proposal = z.strictObject({ version: revision, patch });
export const application = proposal.extend({ requestId: id, preview: z.string().min(8).max(1024) });
export const delta = z.strictObject({
  id, target: id.optional(), action: z.enum(['added','removed','edited','connected','disconnected','moved']),
  fields: z.array(z.string()),
});
export const previewResult = z.strictObject({ version: revision, board, changes: z.array(delta), preview: z.string() });
export const applied = z.strictObject({ version: revision, changes: z.array(delta), eventId: id });
export type Patch = z.infer<typeof patch>;
export type Change = z.infer<typeof delta>;
export type Canvas = z.infer<typeof canvasWrite>;
export const canvasSchema = zodToJsonSchema(canvasWrite, { $refStrategy: 'none' });

export function references({ objects, frames }: Canvas['board']) {
  const ids = (values: (string | undefined)[]) => [...new Set(values.filter(Boolean))];
  return {
    pages: ids(objects.map(o => o.kind === 'page' ? o.pageId : undefined)),
    images: ids(objects.map(o => o.kind === 'image' ? o.fileId : undefined)),
    activities: ids([...frames.map(f => f.activityId), ...objects.map(o => o.resource?.kind === 'activity' ? o.resource.id : undefined)]),
  };
}
