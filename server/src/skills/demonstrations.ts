import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { SkillLabError, parseInput, parsePlan, sha256, type Evidence, type SkillPlan } from './lab-core.js';

const line = (size: number, min = 1) => z.string().trim().min(min).max(size)
  .refine(v => !/[\u0000-\u001f\u007f]/.test(v));
const time = z.number().int().min(0).max(3600000);
const side = z.number().int().min(1).max(768);
const offset = z.number().int().min(0).max(767);
const mask = z.object({ x: offset, y: offset, width: side, height: side }).strict();
const frame = z.object({
  id: z.string().uuid().toLowerCase(), atMs: time,
  width: side, height: side, rgb: z.string().min(4).max(1327104),
  masks: z.array(mask).max(16),
  action: line(500, 3), result: line(500, 3), transcript: line(500, 0),
}).strict();
const recording = z.object({
  app: line(80), version: line(60), context: line(400, 0), durationMs: time,
  frames: z.array(frame).min(1).max(8),
  gaps: z.array(z.object({ fromMs: time, toMs: time }).strict()).max(8),
  unobserved: line(500, 0), suggested: line(500, 0),
}).strict();
export type Recording = z.infer<typeof recording>;

const bad = (message: string): never => { throw new SkillLabError(message); };
export function validateRecording(value: unknown): Recording {
  const parsed = recording.safeParse(value);
  if (!parsed.success) return bad('Review each selected frame, action, result, application and version.');
  const data = parsed.data;
  let end = -1;
  for (const gap of data.gaps) {
    if (gap.fromMs < end || gap.toMs <= gap.fromMs || gap.toMs > data.durationMs)
      return bad('Invalid pause interval.');
    end = gap.toMs;
  }
  let last = -1;
  const ids = new Set<string>();
  for (const f of data.frames) {
    if (ids.has(f.id) || f.atMs <= last || f.atMs > data.durationMs ||
        data.gaps.some(g => f.atMs >= g.fromMs && f.atMs < g.toMs)) return bad('Frames must be distinct, ordered and outside pauses.');
    ids.add(f.id);
    last = f.atMs;
    // Raw RGB has no filename, script, image metadata, transparency or
    // arbitrary decoder. Reject the request if any masked pixel escaped.
    const pixels = f.width * f.height;
    if (pixels > 768 * 432 || f.rgb.length !== 4 * pixels) return bad('Frame exceeds its pixel budget.');
    const bytes = Buffer.from(f.rgb, 'base64');
    if (bytes.length !== pixels * 3 || bytes.toString('base64') !== f.rgb) return bad('Invalid frame data.');
    for (const m of f.masks) {
      if (m.x + m.width > f.width || m.y + m.height > f.height) return bad('Redaction exceeds frame bounds.');
      for (let row = m.y; row < m.y + m.height; row++) {
        const start = (row * f.width + m.x) * 3;
        if (bytes.subarray(start, start + m.width * 3).some(b => b !== 0))
          return bad('The redacted area still contains pixels. Discard the frame and try again.');
      }
    }
  }
  return data;
}

export function clock(ms: number) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return pad(Math.floor(ms / 60000)) + ':' + pad(Math.floor(ms / 1000) % 60) + '.' + String(ms % 1000).padStart(3, '0');
}

export function buildDemonstration(data: Recording) {
  const { frames, ...context } = data;
  const evidence: Evidence[] = frames.map((f, i) => ({
    id: f.id, kind: 'human-demonstration', name: 'Frame ' + (i + 1) + ' · ' + clock(f.atMs),
    text: clock(f.atMs) + ' · ' + f.action, digest: sha256(JSON.stringify([context, f])),
  }));
  const plan = parsePlan({
    description: 'Follow the selected steps in ' + data.app + ' ' + data.version + '.',
    prerequisites: [data.app + ' ' + data.version, ...(data.context ? [data.context] : [])],
    steps: frames.map((f, i) => ({
      title: evidence[i].name, action: f.action, expected: f.result,
      verify: 'Compare the result with the selected frame at ' + clock(f.atMs) + '.',
      evidence: [{ sourceId: f.id, quote: evidence[i].text }],
    })),
    outputs: [frames.at(-1)!.result],
    checks: ['Confirm the intended result on a separate example. Stop where the demonstration is incomplete.'],
    pitfalls: [],
    gaps: [
      'Only selected stills were recorded. Activity between frames was not observed.',
      ...data.gaps.map(g => 'Paused ' + clock(g.fromMs) + ' – ' + clock(g.toMs) + ' · No observations'),
      ...(data.unobserved ? ['Unobserved · ' + data.unobserved] : []),
      ...(data.suggested ? ['Suggested only · ' + data.suggested] : []),
    ],
  });
  return { evidence, plan };
}

export function parseDemonstration(raw: unknown) {
  const result = z.object({
    requestId: z.string().uuid(), consent: z.literal(true), notebookId: z.string().uuid(),
    name: z.string(), goal: z.string(), recording: z.unknown(),
  }).strict().safeParse(raw);
  if (!result.success) return bad('Confirm permission to save this human demonstration in a notebook.');
  const { requestId, notebookId, name, goal } = result.data;
  const recording = validateRecording(result.data.recording);
  const { plan, evidence } = buildDemonstration(recording);
  const input = parseInput({ notebookId, name, goal, sourceIds: evidence.map(e => e.id) });
  const requestHash = sha256(JSON.stringify([input, recording]));
  return { requestId, requestHash, recording, input, plan, evidence };
}

// A correction can change the proposed action, outcome and check. Its
// observation, position in the timeline and all gaps stay intact.
export function checkCorrection(original: SkillPlan, plan: SkillPlan) {
  const steps = original.steps.map((step, i) => {
    const edit = plan.steps[i];
    return edit ? { ...step, action: edit.action, expected: edit.expected, verify: edit.verify } : step;
  });
  if (!isDeepStrictEqual({ ...original, steps, outputs: [steps.at(-1)!.expected] }, plan))
    return bad('Keep the original frame links and gaps. Only the proposed action, result and check can change.');
}

export function demonstrationSummary(data: Recording, plan: SkillPlan) {
  const { frames, ...context } = data;
  const original = buildDemonstration(data).plan;
  return { ...context, frames: frames.map((f, i) => ({
    sourceId: f.id, atMs: f.atMs, redactions: f.masks.length,
    ...(f.transcript ? { transcriptAtMs: f.atMs } : {}),
    label: isDeepStrictEqual(original.steps[i], plan.steps[i]) ? 'Human observation' : 'Suggested correction',
  })) };
}
