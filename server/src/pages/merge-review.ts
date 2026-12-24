import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import { mdToDoc, nodeToMd, type TNode } from '../lib/markdown.js';
import { importDoc } from '../learning/trainingSchema.js';
import { lessonCleaner, media } from '../learning/lessonContent.js';
import { requestHash } from './writer.js';

type Source = { id: string; title: string; markdown: string; content?: TNode | null; fingerprint: string };
type Point = { source: string; heading: string; text: string };
type Section = { heading: string; blocks: TNode[] };
type Instruction = Point & { normalized: string; subject: string; negative: boolean };
type Attachment = { id: string; kind: keyof typeof media };
const normalized = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function sections(nodes: TNode[]) {
  const parts: Section[] = [];
  for (const node of nodes) {
    if (!parts.length || node.type === 'heading') parts.push({
      heading: node.type === 'heading' ? nodeToMd(node).replace(/^#+\s*/, '') : '', blocks: [],
    });
    parts.at(-1)!.blocks.push(node);
  }
  return parts;
}
const textOf = (section: Section) => nodeToMd({ type: 'doc', content: section.blocks }).trim();

// Finite patterns, never a model's interpretation. The exact words and
// location of both instructions remain in the review even after resolution.
function instructions(source: string, section: Section): Instruction[] {
  const found: Instruction[] = [];
  for (const block of section.blocks) {
    if (['heading','codeBlock','table'].includes(block.type)) continue;
    for (const raw of nodeToMd(block).split(/\n+|(?<=[.!?])\s+/)) {
      const text = raw.trim();
      const line = normalized(text.replace(/^(\s*[-*]|\d+[.)])\s*(\[[ x]\])?\s*/i,'').replace(/\bdon.t\b/gi,'do not'));
      if (!line) continue;
      const negative = /\b(never|not|avoid)\b/.test(line);
      const subject = line.replace(/\b(?:never|not|avoid|must|always|should|do|please)\b/g,'')
        .replace(/\s+/g,' ').trim();
      found.push({ source, heading: section.heading, text, normalized: line, subject, negative });
    }
  }
  return found;
}
function opposed(a: Instruction, b: Instruction) {
  if (a.negative !== b.negative && a.subject === b.subject) return true;
  const pair = /\b(on|off|enable|disable|open|close|before|after|allow|deny|start|stop|increase|decrease)\b/;
  const word = a.subject.match(pair)?.[1];
  const opposite: Record<string,string> = { on:'off',off:'on',enable:'disable',disable:'enable',open:'close',close:'open',
    before:'after',after:'before',allow:'deny',deny:'allow',start:'stop',stop:'start',increase:'decrease',decrease:'increase' };
  if (word && a.subject.replace(pair,opposite[word]) === b.subject) return true;
  const value = /\b(?:\d+|red|green|blue|yellow|white|black|orange|purple|grey|gray)\b/g;
  if (a.subject !== b.subject && a.subject.replace(value,'_') === b.subject.replace(value,'_')) return true;
  const step = /^(?:step|stage|rule)\s+\d+\b/;
  return !!a.subject.match(step) && a.subject.match(step)![0] === b.subject.match(step)?.[0] &&
    normalized(a.heading) === normalized(b.heading);
}

const filePath = /^\/api\/files\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i;
const keyOf = (node: TNode) => nodeToMd(node).trim();
function contains(node: TNode, types: string[]): boolean {
  return types.includes(node.type) || !!node.content?.some(n => contains(n,types));
}

export function compareMerge(sources: Source[], proposed: string) {
  const blockers: string[] = [];
  const attachments: Attachment[] = [];
  const rich = new Map<string, { node: TNode; sources: string[] }>();
  const sourceSections: (Section & { source: string })[] = [];
  const signals: Instruction[] = [];
  const unsupported = new Set<string>();
  const block = (message: string) => { if (blockers.length < 40 && !blockers.includes(message)) blockers.push(message); };

  function document(source: string, markdown: string, raw?: TNode | null) {
    try {
      if (/<\/?[A-Za-z][^>]*>/.test(markdown)) block(source + ' contains HTML. Convert the affected block first.');
      const doc = raw ?? mdToDoc(markdown);
      if (!doc.content?.length && !markdown.trim()) return [];
      if (!importDoc.safeParse(doc).success) throw Error('structure');
      const clean = lessonCleaner((type, attrs) => {
        const id = filePath.exec(String(attrs.src))?.[1]?.toLowerCase();
        if (!id) throw Error('non-workspace media');
        attachments.push({ id, kind: type });
        return { type, attrs: { src: '/api/files/' + id, alt: String(attrs.alt ?? ''), title: attrs.title ?? null } };
      });
      const blocks: TNode[] = [];
      for (const node of doc.content!) {
        try {
          const visit = (n: TNode) => {
            if (n.attrs?.blockId || ['blockRef','youtube'].includes(n.type)) throw Error(n.type);
            n.content?.forEach(visit);
          };
          visit(node);
          const value = clean(node);
          if (keyOf(value) !== keyOf(node)) throw Error(node.type);
          blocks.push(value);
        } catch {
          unsupported.add(source + ' · ' + node.type);
        }
      }
      if (raw && nodeToMd(doc).trim() !== nodeToMd(mdToDoc(markdown)).trim())
        block(source + ' has inconsistent Markdown and rich text. Reconcile the two versions.');
      return blocks;
    } catch {
      unsupported.add(source + ' · invalid or oversized document');
      return [];
    }
  }

  for (const page of sources) {
    const nodes = document(page.title,page.markdown,page.content);
    if (nodes.length > 1000) block(page.title + ' has too many blocks to review.');
    for (const section of sections(nodes)) {
      sourceSections.push({ ...section, source: page.id });
      signals.push(...instructions(page.id,section));
    }
    for (const node of nodes) {
      const key = keyOf(node);
      if (!key) continue;
      const parsed = mdToDoc(key).content?.[0];
      if (!contains(node,['table','image','video','audio']) && parsed && isDeepStrictEqual(node,parsed)) continue;
      const existing = rich.get(key);
      if (existing && !isDeepStrictEqual(existing.node,node)) block('Two rich blocks have the same text with different formatting.');
      else if (existing) existing.sources.push(page.id);
      else rich.set(key,{ node, sources:[page.id] });
    }
  }
  const submitted = document('Proposed page',proposed);
  const used = new Map<string, number>();
  const output: TNode[] = [];
  const galleries = new Set<string>();
  const loneImage = (node: TNode) => node.type === 'image' || (node.type === 'paragraph' &&
    node.content?.length === 1 && node.content[0].type === 'image');
  for (const section of sections(submitted)) {
    // Keep diagram placement under different headings. Only collapse the
    // complete repeated image section, or an exact repeat within one section.
    const body = section.blocks.filter(n => n.type !== 'heading');
    if (body.length && body.every(loneImage)) {
      const gallery = textOf(section);
      if (galleries.has(gallery)) continue;
      galleries.add(gallery);
    }
    const here = new Set<string>();
    for (const node of section.blocks) {
      const key = keyOf(node);
      const exact = rich.get(key);
      if (loneImage(node) && here.has(key)) continue;
      if (exact) used.set(key, (used.get(key) ?? 0) + 1);
      here.add(key);
      output.push(exact?.node ?? node);
    }
  }
  let repeatedImages = 0;
  for (const [key,entry] of rich) {
    if (loneImage(entry.node) && used.has(key))
      repeatedImages += Math.max(0,entry.sources.length - used.get(key)!);
    if (!used.has(key)) {
      const source = sources.find(s => s.id === entry.sources[0]);
      block((source?.title ?? 'Source') + ' · missing ' + entry.node.type + ' or formatting. Keep the exact block in the draft.');
    }
  }
  if (unsupported.size) block('Unsupported blocks must be resolved before approval.');
  if (!output.length) block('The draft has no supported content.');
  const target = sections(output);
  const chosen = new Set(target.flatMap(s => instructions('',s)).map(line => line.normalized));
  const conflicts: { first: Point; second: Point; kept: string | null }[] = [];
  const point = ({source,heading,text}: Instruction) => ({source,heading,text});
  if (signals.length > 500 || sourceSections.length > 200 || target.length > 200)
    block('Split the proposal into smaller reviews. This one exceeds 500 instructions or 200 sections.');
  for (let i = 0; i < Math.min(signals.length,500); i++) {
    const a = signals[i];
    for (let j = 0; j < i; j++) {
      const b = signals[j];
      if (a.source === b.source || a.normalized === b.normalized || !opposed(a,b)) continue;
      if (conflicts.length >= 30) { block('Resolve conflicts in smaller groups.'); break; }
      const keepA = chosen.has(a.normalized), keepB = chosen.has(b.normalized);
      const kept = keepA === keepB ? null : keepA ? a.source : b.source;
      conflicts.push({first:point(b),second:point(a),kept});
      if (!kept) block('Choose exactly one instruction for each conflict. Keep its wording so reviewers can verify the choice.');
    }
  }
  const destinations = target.map(s => ({ heading: s.heading, text: textOf(s) }));
  const changes = sourceSections.slice(0,200).map(section => {
    const before = textOf(section);
    const key = normalized(section.heading);
    let to = destinations.findIndex(d => d.text === before);
    if (to < 0) to = destinations.findIndex(d => normalized(d.heading) === key);
    if (to < 0) to = destinations.findIndex(d => d.text.includes(before));
    if (to < 0 && !key && destinations.length === 1) to = 0;
    if (to < 0 && key) block('Missing section · ' + section.heading);
    return { source:section.source, heading:section.heading, before, to,
      status:to < 0 ? 'omitted' : destinations[to].text === before ? 'kept' : 'changed' };
  });
  if (changes.some(c => c.status === 'omitted')) block('Match every original section to the draft.');
  const content: TNode = { type:'doc', content:output };
  return { blockers, unsupported:[...unsupported].slice(0,40), changes,destinations,conflicts,content,
    repeatedImages, attachments, preserved:used.size };
}

export async function reviewMerge(db: PoolClient, space: string, sources: Source[], title: string, markdown: string) {
  const review = compareMerge(sources,markdown);
  const ids = [...new Set(review.attachments.map(a => a.id))].sort();
  if (ids.length > 100) review.blockers.push('Split the proposal into groups with at most 100 media files.');
  const files = ids.length && ids.length <= 100 ? (await db.query(`SELECT id,mime,sha256,size_bytes FROM files
    WHERE space_id=$1 AND id=ANY($2::uuid[]) AND pending_until IS NULL ORDER BY id FOR SHARE`, [space,ids])).rows : [];
  if (review.attachments.some(a => !files.some(f => f.id === a.id && media[a.kind].includes(f.mime))))
    review.blockers.push('One or more media files are unavailable in this workspace or have the wrong type.');
  const digest = requestHash({ sources:sources.map(s => [s.id,s.fingerprint]),title,markdown,review,files });
  return { ...review,digest };
}
