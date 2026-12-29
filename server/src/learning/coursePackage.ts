import { crc32, inflateRawSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import AdmZip from 'adm-zip';
import { z } from 'zod';
import { one, q } from '../db.js';
import { digest, readAttachment, type Location } from '../files/storage.js';
import { mdToDoc, nodeToMd, type TNode } from '../lib/markdown.js';
import { DocumentError } from './documents.js';
import { collectPractice, describePractice, practiceSchema, validatePractice, type Practice } from './practicePackage.js';
import type { JwtUser } from '../lib/tokens.js';
import { lessonCleaner } from './lessonContent.js';
import {
  fileSpec,
  mediaBytes,
  maxAssets,
  portableCourse,
  prepareRichLessons,
  validateAssets,
  visitLinks,
  type Asset,
} from './trainingSchema.js';

const manifestBytes = 3 * 1024 * 1024;
const format = 'set-course-bundle/1';
const authorFormat = 'set-course-bundle/2';
const manifest = z
  .object({
    format: z.literal(format),
    course: portableCourse,
    assets: fileSpec
      .extend({ size: z.number().int().positive().max(mediaBytes) })
      .array()
      .max(maxAssets),
    warnings: z.string().max(1000).array().max(20).optional(),
  })
  .strict();
const bundle = z.discriminatedUnion('format',[manifest,
  manifest.extend({format:z.literal(authorFormat),activities:practiceSchema})]);
const legacy = z
  .object({
    format: z.enum(['set-course-text/1', 'set-course-rich/1']),
    course: portableCourse,
  })
  .strict();
const invalid = () => new DocumentError('Choose a complete SET course export. Check the ZIP and its media files.');

function json(data: Buffer) {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
}

// Read exact, content-addressed names in memory. Never extract upload paths,
// trust the announced uncompressed size, or allocate unbounded inflate output.
export function unpackEntry(entry: AdmZip.IZipEntry | undefined, limit: number) {
  if (!entry || entry.isDirectory) throw invalid();
  const { flags, method, size, crc } = entry.header;
  if (flags & 1 || !Number.isSafeInteger(size) || size < 1 || size > limit || ![0, 8].includes(method))
    throw invalid();
  const source = entry.getCompressedData();
  const data = method === 0 ? source : inflateRawSync(source, { maxOutputLength: size });
  if (data.length !== size || crc32(data) !== crc >>> 0) throw invalid();
  return data;
}

function unpackCourse(input: Buffer) {
  const zip = new AdmZip(input);
  if (zip.getEntryCount() > maxAssets + 1) throw invalid();
  const entries = new Map<string, AdmZip.IZipEntry>();
  for (const entry of zip.getEntries()) {
    const path = entry.entryName;
    if (entries.has(path) || (path !== 'course.json' && !/^media\/[a-f0-9]{64}$/.test(path))) throw invalid();
    entries.set(path, entry);
  }
  const info = bundle.parse(json(unpackEntry(entries.get('course.json'), manifestBytes)));
  if (entries.size !== info.assets.length + 1) throw invalid();
  let remaining = mediaBytes;
  const assets = info.assets.map(({ size, ...file }) => {
    remaining -= size;
    const path = 'media/' + file.id;
    if (remaining < 0 || entries.get(path)?.header.size !== size) throw invalid();
    const data = unpackEntry(entries.get(path), size);
    entries.delete(path);
    return { ...file, data: data.toString('base64') };
  });
  return { course: info.course, assets, warnings: info.warnings ?? [],
    activities: info.format===authorFormat ? info.activities : undefined };
}

export function readCourseUpload({ filename, data }: { filename: string; data: Buffer }) {
  try {
    const { course, assets, warnings, activities } = /\.zip$/i.test(filename)
      ? unpackCourse(data)
      : { course: legacy.parse(json(data)).course, assets: [], warnings: [], activities:undefined };
    const checked = prepareRichLessons(course.lessons, assets);
    const used = new Set(checked.files.map(file=>file.id));
    const lessonAssets=assets.filter(a=>used.has(a.id));
    let practice:Practice|undefined;
    if (activities) {
      const ids=new Set(activities.flatMap(a=>a.media.map(m=>m.id)));
      practice={activities,assets:assets.filter(a=>ids.has(a.id))};
      validatePractice(practice,course.lessons.length);
      for (const id of ids) used.add(id);
    }
    if (used.size !== assets.length || JSON.stringify({ course, warnings, activities }).includes('\\u0000')) throw invalid();
    return {preview:{ ...course, lessons: checked.lessons, ...(lessonAssets.length && { assets:lessonAssets }), warnings }, practice};
  } catch (error) {
    if (error instanceof DocumentError) throw error;
    throw invalid();
  }
}

export function readCourseFile(file:{filename:string;data:Buffer}) {
  const result=readCourseUpload(file);
  if (result.practice) throw new DocumentError('Review this author package before importing its practice drafts.');
  return result.preview;
}

const local = /^\/api\/files\/([a-f0-9-]{36})$/i;
type Course = z.infer<typeof portableCourse>;
type StoredFile = Location & { name: string; mime: string; size: number };
const unavailable = () =>
  new DocumentError('A referenced media file is missing or has changed. Check the lesson files before exporting.');

async function collectFiles(spaceId: string, ids: Set<string>) {
  const locations = new Map<string, string>();
  const assets = new Map<string, Asset>();
  if (!ids.size) return { locations, assets };
  if (ids.size > maxAssets) throw new DocumentError('Export up to 100 media files per course.');
  const rows = await q<StoredFile>(
    `SELECT id,space_id AS "spaceId",name,mime,size_bytes AS size,path,object_store AS "objectStore",sha256
     FROM files WHERE space_id=$1 AND id=ANY($2::uuid[]) AND pending_until IS NULL ORDER BY id`,
    [spaceId, [...ids]],
  );
  if (rows.length !== ids.size) throw unavailable();
  let remaining = mediaBytes;
  for (const row of rows) {
    if (row.size < 1 || row.size > remaining)
      throw new DocumentError('Export up to 32 MiB of course media at once.');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of await readAttachment(row)) {
      size += chunk.length;
      if (size > row.size) throw unavailable();
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    const id = digest(data);
    if (size !== row.size || (row.sha256 && row.sha256 !== id)) throw unavailable();
    const name = row.name
      .replace(/[/\\\x00-\x1f\x7f]/g, '_')
      .trim()
      .slice(0, 255);
    const meta = fileSpec.safeParse({ id, name, mime: row.mime?.split(';')[0].toLowerCase() });
    if (!meta.success) throw new DocumentError('Only image, audio and video attachments can be packaged.');
    if (!assets.has(id)) {
      remaining -= size;
      assets.set(id, { ...meta.data, data: data.toString('base64') });
    }
    locations.set(row.id, 'media/' + id);
  }
  return { locations, assets };
}

// Export only course fields. Do not serialize the edition, page ids, progress,
// assignment records, or any data from mutable live pages.
export async function packageCourse(spaceId: string, snapshot: Course, practice?:Practice) {
  const ids = new Set<string>();
  const warnings = new Set<string>();
  function remember(src: string) {
    const id = local.exec(src)?.[1]?.toLowerCase();
    if (id && z.string().uuid().safeParse(id).success) ids.add(id);
    else if (/^\/api\/files\//i.test(src)) throw unavailable();
    return src;
  }
  const clean = lessonCleaner((type, attrs) => {
    const src = remember(String(attrs.src));
    const alt = String(attrs.alt || attrs.title || '').slice(0, 1000);
    if (local.test(src)) return { type, attrs: { src, alt } };
    // External files must never be fetched by the server or auto-loaded in
    // another workspace. Keep a deliberate, reviewable link to their source.
    if (!/^https?:\/\//i.test(src)) throw unavailable();
    warnings.add('External images, audio and video were converted to links. Check them before publishing.');
    const link = {
      type: 'text',
      text: alt || 'Open external ' + type,
      marks: [{ type: 'link', attrs: { href: src } }],
    };
    return type === 'image' ? link : { type: 'paragraph', content: [link] };
  });
  const lessons = snapshot.lessons.map(({ title, markdown, note, recall, content }) => {
    const doc = clean(content ?? mdToDoc(markdown));
    visitLinks(doc, remember);
    return { title, markdown, note, recall, ...(content && { content: doc }) };
  });
  const { locations, assets } = await collectFiles(spaceId, ids);
  function resolve(src: string) {
    const id = local.exec(src)?.[1]?.toLowerCase();
    if (!id) return src;
    const path = locations.get(id);
    if (!path) throw unavailable();
    return path;
  }
  function rewrite(node: TNode) {
    if (node.attrs?.src) node.attrs.src = resolve(node.attrs.src);
    node.content?.forEach(rewrite);
  }
  for (const lesson of lessons) {
    lesson.markdown = lesson.markdown.replace(
      /(\]\()(\/api\/files\/[a-f0-9-]{36})(?=[)\s])/gi,
      (_, start, url) => start + resolve(url),
    );
    if (!lesson.content) continue;
    rewrite(lesson.content);
    visitLinks(lesson.content, resolve);
    // Resolved block references and external players have a new text projection.
    const projection = nodeToMd(lesson.content);
    if (projection.trim() !== lesson.markdown.trim()) {
      const normalize = lessonCleaner((type, attrs) => ({
        type,
        attrs: { src: attrs.src, alt: attrs.alt || '' },
      }));
      if (!isDeepStrictEqual(lesson.content, normalize(mdToDoc(lesson.markdown)))) lesson.markdown = projection;
    }
  }
  const course = portableCourse.parse({ title: snapshot.title, description: snapshot.description, lessons });
  const checked = prepareRichLessons(course.lessons, [...assets.values()]);
  if (checked.files.length !== assets.size) throw unavailable();
  if (practice) {
    validatePractice(practice,course.lessons.length);
    for (const asset of practice.assets) {
      const existing=assets.get(asset.id);
      if (existing && existing.mime!==asset.mime) throw invalid();
      if (!existing) assets.set(asset.id,asset);
    }
  }
  const files=[...validateAssets([...assets.values()]).values()];
  const info = Buffer.from(
    JSON.stringify({
      format: practice ? authorFormat : format,
      course,
      ...(practice && {activities:practice.activities}),
      assets: files.map(({ data, ...file }) => ({ ...file, size: data.length })),
      ...(warnings.size && { warnings: [...warnings] }),
    }),
  );
  if (info.length > manifestBytes) throw new DocumentError('Reduce the formatted course to 3 MiB.');
  const zip = new AdmZip();
  zip.addFile('course.json', info);
  for (const { id, data } of files) zip.addFile('media/' + id, data);
  return zip.toBufferPromise();
}

export async function exportPackage(spaceId: string, pathId: string, editionId: string) {
  const row = await one<{ number: number; snapshot: Course }>(
    `SELECT e.number,e.snapshot FROM path_editions e JOIN learning_paths p ON p.id=e.path_id
     WHERE p.space_id=$1 AND e.path_id=$2 AND e.id=$3`,
    [spaceId, pathId, editionId],
  );
  if (row) return { number: row.number, data: await packageCourse(spaceId, row.snapshot) };
}

export async function authorPackage(spaceId:string,pathId:string,editionId:string,user:JwtUser) {
  const row=await one<{number:number;snapshot:Omit<Course,'lessons'> & {lessons:(Course['lessons'][number] & {pageId:string})[]}}>(
    `SELECT e.number,e.snapshot FROM path_editions e JOIN learning_paths p ON p.id=e.path_id
     WHERE p.space_id=$1 AND e.path_id=$2 AND e.id=$3`,[spaceId,pathId,editionId]);
  if (!row) return;
  const pages=row.snapshot.lessons.map(item=>z.string().uuid().parse(item.pageId));
  const practice=await collectPractice(spaceId,user,pathId,pages);
  const summary=await describePractice(spaceId,user,practice);
  const review=digest(Buffer.from(JSON.stringify([spaceId,editionId,practice.activities])));
  return {number:row.number,summary:{...summary,review},
    build:()=>packageCourse(spaceId,row.snapshot,practice)};
}
