import { uuid } from './utils';
import type { Recall } from './learningPaths';
import { mdToDoc, nodeToMd, type TNode } from './markdown';

export const sourceTypes = '.docx,.pptx,.pdf,.md,.markdown,.txt,.csv,.tsv,.zip,.json';
export const sourceFormats = 'DOCX, PPTX, text-based PDF, Markdown, TXT, CSV or TSV';
export const lessonLimit = 40;
export const textLimit = 200_000;

export interface TrainingAsset {
  id: string;
  name: string;
  mime: string;
  data: string;
}

export interface PracticeSummary {
  review:string;
  activities:{title:string; library:string; lessons:number[]; course:boolean; media:number}[];
  dependencies:string[];
  issues:string[];
  assetCount:number;
}
export interface TrainingPreview {
  practice?:PracticeSummary;
  title: string;
  description?: string;
  lessons: Lesson[];
  assets?: TrainingAsset[];
  warnings: string[];
}

export interface Lesson {
  title: string;
  markdown: string;
  content?: TNode;
  note?: string;
  recall?: Recall;
}

export interface TrainingDraft {
  requestId: string;
  title: string;
  description: string;
  lessons: Lesson[];
  assets?: TrainingAsset[];
}

export function sourceError(file: Pick<File, 'name' | 'size'>) {
  const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
  if (extension === '.ppt') return 'Save the presentation as a PPTX file first.';
  if (!sourceTypes.split(',').includes(extension)) return 'Choose a SET course (ZIP or JSON) or a ' + sourceFormats + ' file.';
  if (!file.size) return 'This file is empty. Choose a document with text.';
  const limit = extension === '.zip' ? 36 : 10;
  if (file.size > limit * 1024 * 1024) return 'Choose a file of ' + limit + ' MiB or less.';
}

export function copyAssets(assets?: TrainingAsset[]) {
  return assets?.length ? { assets: assets.map(({ id, name, mime, data }) => ({ id, name, mime, data })) } : {};
}

export function formattingError(lessons: Lesson[]) {
  // Native formatting is bounded separately from decoded media and text.
  if (new TextEncoder().encode(JSON.stringify(lessons)).length > 3 * 1024 * 1024) {
    return 'Keep lessons within 3 MiB of formatting. Use fewer lessons or simplify the formatting.';
  }
}

export function startDraft(preview: TrainingPreview): TrainingDraft {
  // Keep one idempotency key for the lifetime of the preview, including retries.
  return {
    requestId: uuid(), title: preview.title, description: preview.description ?? '',
    ...copyAssets(preview.assets),
    lessons: preview.lessons.map(({ title, markdown, content, note, recall }) => ({
      title, markdown: markdown.replace(/\r\n?/g, '\n'), note, recall: recall && { ...recall },
      ...(content && { content: structuredClone(content) }),
    })),
  };
}

// A native lesson and its Markdown projection are a pair. Once the text
// changes, sending the old document would silently discard the edit.
export function editMarkdown(lesson: Lesson, markdown: string): Lesson {
  if (markdown === lesson.markdown) return lesson;
  const { content, ...fields } = lesson;
  return { ...fields, markdown };
}

// The rendered text node identifies a single run, even when several have
// identical wording. Leave every other node and the run's marks intact.
export function editLessonText(doc: TNode, run: TNode, value: string) {
  function replace(node: TNode): TNode {
    if (node === run && node.type === 'text') return { ...node, text: value };
    if (!node.content) return node;
    const children = node.content.map(replace);
    if (children.every((child, i) => child === node.content![i])) return node;
    return { ...node, content: children.filter(child => child.type !== 'text' || child.text !== '') };
  }
  const content = replace(doc);
  return { content, markdown: nodeToMd(content) };
}

export function markdownChanges({ content, markdown }: Lesson): string[] {
  if (!content) return [];
  function summary(node: TNode) {
    const features = new Map<string, string[]>();
    function record(name: string, value: unknown) {
      const entries = features.get(name) ?? [];
      entries.push(JSON.stringify(value));
      features.set(name, entries);
    }
    function visit(n: TNode) {
      if (n.type === 'text') {
        record('text', n.text);
        for (const mark of n.marks ?? []) record(mark.type === 'link' ? 'links' : mark.type, [n.text, mark.attrs]);
      } else {
        record('block layout', n.type);
        if (n.attrs?.colspan > 1 || n.attrs?.rowspan > 1) record('merged cells', [n.attrs?.colspan, n.attrs?.rowspan]);
        if (n.attrs?.alignment) record('cell alignment', n.attrs.alignment);
        if (n.type === 'orderedList') record('numbering', n.attrs?.start ?? 1);
        if (n.attrs?.src) record('media and captions', [n.type, n.attrs.src, n.attrs.alt || n.attrs.title || '']);
        n.content?.forEach(visit);
      }
    }
    visit(node);
    return features;
  }
  try {
    const before = summary(content), after = summary(mdToDoc(markdown));
    return [...new Set([...before.keys(), ...after.keys()])].filter(key => key === 'text'
      ? before.get(key)?.join('') !== after.get(key)?.join('')
      : JSON.stringify(before.get(key)) !== JSON.stringify(after.get(key)));
  } catch {
    return ['unreadable Markdown'];
  }
}

export function splitLesson(lesson: Lesson, cursor: number): [Lesson, Lesson] | undefined {
  const before = lesson.markdown.slice(0, cursor);
  const after = lesson.markdown.slice(cursor);
  if (!before.trim() || !after.trim()) return;
  const heading = after.trimStart().match(/^#{1,6}[ \t]+(.+)/)?.[1].trim();
  const title = heading?.slice(0, 160) || (lesson.title.trim() ? lesson.title.trim().slice(0, 148) + ' (continued)' : '');
  // Keep every source character, including indentation in lists and code.
  return [editMarkdown(lesson, before), { title, markdown: after }];
}

// Only bundled assets can be used as embedded media. A regular web link
// remains text throughout review. The server validates the actual bytes.
function visitMedia(node: TNode, visit: (src: string, kind: string) => void) {
  if (['image', 'video', 'audio', 'youtube'].includes(node.type)) visit(String(node.attrs?.src ?? ''), node.type);
  for (const mark of node.marks ?? []) {
    if (mark.type === 'link') visit(String(mark.attrs?.href ?? ''), 'link');
  }
  for (const child of node.content ?? []) visitMedia(child, visit);
}

export function referencedAssets(lessons: Pick<Lesson, 'content' | 'markdown'>[], assets?: TrainingAsset[]) {
  if (!assets?.length) return [];
  const references = new Set<string>();
  for (const lesson of lessons) {
    try {
      visitMedia(lesson.content ?? mdToDoc(lesson.markdown), src => references.add(src));
    } catch { /* Unfinished Markdown is validated before publishing. */ }
  }
  return assets.filter(asset => references.has('media/' + asset.id));
}

function mediaError(lesson: Lesson, assets?: TrainingAsset[]) {
  if (/\/api\/files\//i.test(lesson.markdown)) return 'Use a SET course ZIP to include workspace files.';
  if (!lesson.content && /<\/?[a-z][\w-]*(?=[\s/>])|<!--|<!DOCTYPE/i.test(lesson.markdown)) {
    return 'Remove raw HTML before importing.';
  }
  if (!lesson.content && /@\[(?:video|audio)\]\((?!media\/[0-9a-f]{64}\))/i.test(lesson.markdown)) {
    return 'Use only the audio and video files included with this import.';
  }
  let issue: string | undefined;
  try {
    visitMedia(lesson.content ?? mdToDoc(lesson.markdown), (src, kind) => {
      if (kind === 'link' && !/^(?:media\/|\/api\/files\/)/i.test(src)) return;
      const asset = assets?.find(item => src === 'media/' + item.id);
      if (!asset || (kind !== 'link' && !asset.mime.startsWith(kind + '/'))) {
        issue = 'A media reference is missing or unsupported. Keep the original media path or remove the reference.';
      }
    });
  } catch {
    return 'Check the Markdown for unfinished links or media.';
  }
  return issue;
}

export function validateDraft(draft: TrainingDraft) {
  const { title, description, lessons } = draft;
  if (!title.trim() || title.length > 160) return { field: 'title', message: 'Enter a path title of 1–160 characters.' };
  if (description.length > 2000) return { field: 'description', message: 'Shorten the description to 2,000 characters.' };
  if (!lessons.length || lessons.length > lessonLimit) return { field: 'lessons', message: 'Include 1–40 lessons.' };
  let total = 0;
  for (const [index, lesson] of lessons.entries()) {
    const problem = (field: string, message: string) => ({ index, field, message: 'Lesson ' + (index + 1) + ' — ' + message });
    if (!lesson.title.trim() || lesson.title.length > 160) return problem('lessonTitle', 'Enter a title of 1–160 characters.');
    if (!lesson.markdown.trim()) return problem('markdown', 'Enter the lesson text.');
    total += lesson.markdown.length;
    if (total > textLimit) return problem('markdown', 'Shorten the combined lesson text to 200,000 characters.');
    const issue = mediaError(lesson, draft.assets);
    if (issue) return problem('markdown', issue);
    if (lesson.note && lesson.note.length > 2000) return problem('note', 'Shorten the lesson note to 2,000 characters.');
    if (lesson.recall) {
      const { question, answer } = lesson.recall;
      if (!question?.trim() || question.length > 400) return problem('question', 'Enter a question of 1–400 characters.');
      if (!answer?.trim() || answer.length > 1500) return problem('answer', 'Enter an answer of 1–1,500 characters.');
    }
  }
  const message = formattingError(lessons);
  if (message) return { field: 'lessons', message };
}

export function importPayload(draft: TrainingDraft) {
  return {
    requestId: draft.requestId, title: draft.title.trim(), description: draft.description.trim(),
    ...copyAssets(referencedAssets(draft.lessons, draft.assets)),
    lessons: draft.lessons.map(({ title, markdown, content, note, recall }) => ({
      title: title.trim(), markdown,
      ...(content && { content }),
      ...(note?.trim() ? { note: note.trim() } : {}),
      ...(recall ? { recall: { question: recall.question.trim(), answer: recall.answer.trim() } } : {}),
    })),
  };
}
