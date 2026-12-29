import path from 'node:path/posix';
import AdmZip from 'adm-zip';
import { z } from 'zod';
import { unpackEntry } from '../learning/coursePackage.js';
import { tagName } from '../spaces/tags.js';
import { csvTable } from './csv.js';
import { mapLinks } from './links.js';
import { folder, normalized, notePath, title, type Note } from './model.js';

export const maxBytes = 36 * 1024 * 1024;
export const maxFile = 8 * 1024 * 1024;
export const assetUrl = '/api/files/notes/';
export const safeName = (s: string) =>
  s
    .replace(/[\x00-\x1f\x7f\\/:*?"<>|[\]#]/g, '_')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 180) || 'Untitled';
const markdown = /\.(?:md|markdown)$/i;
const csv = /\.csv$/i;
const clean = (s: string) => s.replace(/\s+[a-f0-9]{32}$/i, '').trim();
const types = new Map(
  Object.entries({
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    pdf: 'application/pdf',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    mp4: 'video/mp4',
    webm: 'video/webm',
  }),
);
export const assetType = (name: string) => types.get(path.extname(name).slice(1).toLowerCase());
export class ArchiveError extends Error {
  statusCode = 422;
}
export type Asset = { name: string; mime: string; data: Buffer; key: string };
export type Imported = {
  notes: Note[];
  assets: Asset[];
  tables: string[];
  warnings: string[];
  skipped: string[];
  collisions: string[];
};
const portableMeta = z.object({
  format: z.literal('set-notes/1'),
  notes: z
    .array(
      z.object({
        file: z.string(),
        title,
        tags: z.array(tagName).max(12),
        template: z.boolean(),
        aliases: z
          .array(
            z
              .string()
              .max(550)
              .regex(/^[^\0\r\n]+$/),
          )
          .max(50)
          .optional(),
      }),
    )
    .max(500),
});
type Meta = z.output<typeof portableMeta>['notes'][number];

function entries(name: string, data: Buffer) {
  if (data.length > maxBytes) throw new ArchiveError('Choose a file up to 36 MiB.');
  if (markdown.test(name) || csv.test(name)) {
    if (data.length > maxFile) throw new ArchiveError('Choose a file up to 8 MiB.');
    return [{ name: path.basename(name), data }];
  }
  if (!/\.zip$/i.test(name)) throw new ArchiveError('Choose Markdown, CSV or a ZIP.');
  const zip = new AdmZip(data);
  if (zip.getEntryCount() > 1500) throw new ArchiveError('Use a ZIP with up to 1,500 entries.');
  const files = [];
  let remaining = maxBytes;
  for (const e of zip.getEntries()) {
    const key = e.entryName.normalize('NFC');
    if (e.isDirectory || key.startsWith('__MACOSX/')) continue;
    if (
      key.length > 550 ||
      /[\x00-\x1f\\:]/.test(key) ||
      key.split('/').some((p) => !p || p === '..' || p === '.')
    )
      throw new ArchiveError('Remove unsafe file or folder names from the ZIP.');
    if (key.split('/').some((part) => part.startsWith('.'))) continue;
    if (e.header.size > remaining) throw new ArchiveError('The expanded ZIP must fit in 36 MiB.');
    const body = e.header.size ? unpackEntry(e, Math.min(maxFile, remaining)) : Buffer.alloc(0);
    remaining -= body.length;
    files.push({ name: key, data: body });
  }
  return files;
}

function tagValues(front: string) {
  const match = front.match(/^tags:\s*(?:\[([^\]]*)\]|([^\n]+))/m);
  const block = front.match(/^tags:[ \t]*\r?\n((?:[ \t]*-[ \t]+[^\n]+\n?)+)/m);
  const raw = block
    ? block[1].split('\n').map((s) => s.replace(/^\s*-\s*/, ''))
    : (match?.[1] ?? match?.[2] ?? '').split(',');
  return [
    ...new Set(
      raw.flatMap((x) => {
        const tag = tagName.safeParse(x.trim().replace(/^["']|["']$/g, ''));
        return tag.success ? [tag.data] : [];
      }),
    ),
  ].slice(0, 12);
}

export function reviewArchive(name: string, data: Buffer, prefix: string, existing: Set<string>): Imported {
  const result: Imported = { notes: [], assets: [], tables: [], warnings: [], skipped: [], collisions: [] };
  try {
    const files = entries(name, data);
    const decode = (b: Buffer) => new TextDecoder('utf8', { fatal: true }).decode(b);
    const metadata = new Map<string, Meta>();
    const manifest = files.find((f) => f.name === 'set-notes.json');
    if (manifest) {
      const parsed = portableMeta.parse(JSON.parse(decode(manifest.data)));
      for (const meta of parsed.notes) metadata.set(meta.file, meta);
    }
    const paths = new Set(existing);
    const input = new Map<string, Note>();
    const assets = new Map<string, Asset>();
    const tables = new Map<string, Asset>();
    const lookup = new Map<string, Set<string>>();
    const add = (key: string, value: string) => {
      key = normalized(key);
      if (!lookup.has(key)) lookup.set(key, new Set());
      lookup.get(key)!.add(value);
    };
    for (const file of files) {
      const key = file.name;
      if (file === manifest) continue;
      // SET exports have already converted their CSVs. Import these as
      // attachments of their original note instead of adding a second table.
      const sheet = csv.test(key);
      const mime = sheet && manifest ? 'text/csv' : assetType(key);
      if (mime && file.data.length) {
        if (assets.has(key)) {
          result.collisions.push(key);
          continue;
        }
        assets.set(key, { name: path.basename(key), mime, data: file.data, key });
      } else if (markdown.test(key) || sheet) {
        const meta = metadata.get(key);
        const parts = key.split('/');
        const basename = clean(parts.pop()!.replace(sheet ? csv : markdown, ''));
        const dir = folder.safeParse([prefix, ...parts.map(clean)].filter(Boolean).join('/'));
        const label = title.safeParse(meta?.title ?? basename);
        if (!dir.success || !label.success) {
          result.skipped.push(key);
          continue;
        }
        const target = normalized(notePath({ title: label.data, folder: dir.data }));
        if (paths.has(target) || input.has(key)) {
          result.collisions.push(key);
          continue;
        }
        let raw = decode(file.data);
        if (sheet) {
          const table = csvTable(raw);
          if (!table) {
            result.skipped.push(key);
            continue;
          }
          const name = safeName(label.data).slice(0, 164) + '.csv';
          tables.set(key, { name, mime: 'text/csv', data: file.data, key });
          result.tables.push(label.data + ' · ' + table.summary);
          raw = (table.partial ? table.summary + '\n\n' : '') + table.markdown;
        }
        const frontmatter = raw.match(/^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/)?.[0] ?? '';
        if (raw.length > 200000 || raw.includes('\0')) {
          result.skipped.push(key);
          continue;
        }
        const body = raw.slice(frontmatter.length);
        if (/<(?:aside|details|div|iframe|script|table)\b/i.test(body))
          result.warnings.push(key + ' contains HTML. Check formatting before editing.');
        const note = {
          title: label.data,
          folder: dir.data,
          markdown: body,
          frontmatter,
          tags: meta?.tags ?? tagValues(frontmatter),
          template: meta?.template ?? false,
          aliases:
            meta?.aliases?.map((a) => [prefix, a].filter(Boolean).join('/')).filter((a) => a.length <= 550) ??
            [],
          archived: false,
          content: null,
        };
        input.set(key, note);
        paths.add(target);
        result.notes.push(note);
        add(key.replace(markdown, ''), key);
        add(path.basename(key).replace(markdown, ''), key);
        add(notePath(note), key);
        add(note.title, key);
        for (const alias of note.aliases) add(alias, key);
      } else {
        result.skipped.push(key);
        continue;
      }
      add(key, key);
      add(path.basename(key), key);
    }
    if (input.size > 500 || assets.size + tables.size > 100)
      throw new ArchiveError('Import up to 500 notes and 100 attachments at a time.');
    const used = new Set<string>();
    for (const [key, note] of input) {
      const rewrite = (match: string, image: string, wiki: string | undefined, label: string, href: string) => {
        const [raw, alias] = wiki?.split('|') ?? [href, label];
        if (!raw || raw.startsWith('#')) return match;
        if (/^(?:https?:|mailto:)/i.test(raw)) {
          if (image) {
            result.warnings.push(key + ' has an external image. SET keeps the link without loading it.');
            return '[' + (alias || 'External image') + '](' + raw + ')';
          }
          return match;
        }
        let ref = raw.trim();
        const anchor = ref.indexOf('#');
        const fragment = anchor < 0 ? '' : ref.slice(anchor);
        if (anchor >= 0) ref = ref.slice(0, anchor);
        try {
          ref = decodeURIComponent(ref);
        } catch {
          /* literal percent in a filename */
        }
        const relative = path.normalize(path.join(path.dirname(key), ref));
        const direct = [relative, ref, relative + '.md', ref + '.md'].find(
          (v) => input.has(v) || assets.has(v),
        );
        const candidates = lookup.get(normalized(relative)) ?? lookup.get(normalized(ref));
        const file = direct ?? (candidates?.size === 1 ? [...candidates][0] : undefined);
        const target = file && input.get(file);
        if (target) {
          const display = alias || target.title,
            to = notePath(target) + fragment;
          return '[[' + to + (display === to ? '' : '|' + display) + ']]';
        }
        const asset = file && assets.get(file);
        if (asset) {
          if (!used.has(asset.key)) result.assets.push(asset);
          used.add(asset.key);
          const embed = image && asset.mime.startsWith('image/');
          return (
            (embed ? '!' : '') +
            '[' +
            (alias || safeName(asset.name)) +
            '](' +
            assetUrl +
            'pending-' +
            result.assets.indexOf(asset) +
            ')'
          );
        }
        if (!existing.has(normalized(ref.replace(markdown, ''))))
          result.warnings.push(key + ' → ' + raw.slice(0, 200));
        return match;
      };
      const sheet = tables.get(key);
      if (sheet) {
        const index = result.assets.push(sheet) - 1;
        note.markdown += '\n\n[Original CSV](' + assetUrl + 'pending-' + index + ')';
      } else note.markdown = mapLinks(note.markdown, rewrite);
      if (note.markdown.length > 200000)
        throw new ArchiveError('One converted note exceeds 200,000 characters.');
    }
    for (const key of assets.keys()) if (!used.has(key)) result.skipped.push(key);
    result.warnings = [...new Set(result.warnings)];
    return result;
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    throw new ArchiveError('Check the ZIP and UTF-8 text. Each file must fit in 8 MiB.');
  }
}
