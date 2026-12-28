import { z } from 'zod';

export const memoLimit = 40;
const singleLine = (limit: number) => z.string().trim().min(1).max(limit)
  .refine(value => !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(value));
export const memoTitle = singleLine(180);
export const memoTranscript = z.string().trim().min(1).max(300000).refine(value => !value.includes('\0'))
  .transform(value => value.replace(/\r\n?/g, '\n'));
export const tagName = singleLine(60).transform(value =>
  value.normalize('NFC').replace(/^#+/, '').trim().replace(/\s+/g, ' ').toLowerCase()
).pipe(z.string().min(1).max(48).regex(/^[^,#]+$/u));
export const tagList = z.array(tagName).max(12).transform(tags => [...new Set(tags)].sort());

// A spoken label always stays on one line in Markdown, even if an export
// contains a link, a checkbox, an image or a reference to a different page.
function taskLabel(value: string) {
  return value.trim().replace(/[\[\]]/g, ch => ch === '[' ? '(' : ')')
    .replace(/[<>]/g, ch => ch === '<' ? '‹' : '›')
    .replace(/^(?:#+|[-+]|\d+[.)])(?=\s|$)/, token => token.slice(0, -1) + String.fromCharCode(token.charCodeAt(token.length - 1) + 0xfee0))
    .replace(/[`*\\]|~~|==|_(?=[^_]+_)/g, token => String.fromCharCode(token.charCodeAt(0) + 0xfee0).repeat(token.length))
    .replace(/\s+/gu, ' ').trim();
}
export const taskInput = singleLine(320).transform(taskLabel);
const directive = /^(?:action(?:\s+item)?|task|to[- ]?do|next step|follow[- ]?up|reminder)\s*[:\-–—]\s*/i;
const heading = /^(?:action items?|tasks?|to[- ]?dos?|next steps?|follow[- ]?ups?|reminders?)\s*:?$/i;
const request = /^(?:(?:could|can|would|will) you(?: please)?|please|let['’]s|(?:i|we)(?:['’]ll| will| need to| have to| should)|remember to|remind me to)\s+/i;
const imperative = /^(?:add|arrange|ask|assign|book|bring|build|call|change|check|clean|collect|confirm|contact|create|deliver|document|draft|edit|email|file|finish|fix|follow up|get|give|implement|make|move|order|organize|pack|post|prepare|print|publish|record|replace|reply|request|review|revise|run|save|schedule|send|set up|share|submit|take|test|train|update|verify|write)\s+\S/i;
const negative = /^(?:no|never|not|don['’]t|do not|cancel(?:led|ed)?|ignore|done|already|completed|skip|avoid|stop|if|unless|example|instead of|we did|i did)\b/i;
const time = /^(?:\[\s*)?(?:\d{1,2}:)?\d{1,2}:\d\d(?:[.,]\d+)?(?:\s*[-–]\s*(?:\d{1,2}:)?\d{1,2}:\d\d(?:[.,]\d+)?)?(?:\s*\])?\s*/;
const speaker = /^(?:speaker\s*\d+|[\p{L}][\p{L}'’.-]*(?:\s+[\p{L}][\p{L}'’.-]*){0,2})\s*:\s+/iu;

// Only propose bounded, literal checklist entries. Never resolve addresses,
// accounts, grants or tool names from spoken words.
export function memoTasks(transcript: string) {
  const tasks: { text: string; line: number }[] = [];
  const seen = new Set<string>();
  let list = false, fence = false, skipped = 0, line = 0;
  for (const raw of transcript.split('\n')) {
    line++;
    let text = raw.trim();
    if (/^(?:`{3}|~~~)/.test(text)) { fence = !fence; continue; }
    if (fence || !text || text.includes('-->') || /^(\d+|WEBVTT)$/.test(text)) continue;
    text = text.replace(time, '').replace(/^#{1,6}\s*/, '').replace(/\*\*/g, '');
    if (heading.test(text)) { list = true; continue; }
    const bullet = /^(?:[-*•]|\d+[.)])\s+/.test(text);
    text = text.replace(/^(?:[-*•]|\d+[.)])\s+/, '');
    if (!directive.test(text) && !imperative.test(text) && !/^(?:example|done|completed|cancelled|quote|note|skip)\s*:/i.test(text))
      text = text.replace(speaker, '').replace(time, '');
    const box = /^\[ \]\s*/.test(text);
    if (!bullet && !box) list = false;
    if (/^(?:\[x\]|[>"“‘]|example:|done:|completed:|cancelled:|quote:|note:|skip:)/i.test(text)) continue;
    let marked = list || box || directive.test(text);
    text = text.replace(/^\[ \]\s*/, '').replace(directive, '');
    for (let sentence of text.split(/(?<=[.!?;])\s+/u)) {
      const explicit = marked || directive.test(sentence);
      marked = false;
      sentence = sentence.replace(directive, '');
      if (!explicit && !request.test(sentence) && !imperative.test(sentence)) continue;
      const label = taskLabel(sentence.replace(request, '').replace(/^please\s+/i, '').replace(/[;?]$/, ''));
      if (!label || negative.test(label) || /^["“‘]/.test(label)) continue;
      const key = label.toLowerCase().replace(/[.!]+$/, '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (label.length > 320 || tasks.length >= memoLimit) { skipped++; continue; }
      tasks.push({ text: label, line });
    }
  }
  return { tasks, skipped };
}
