import { fork } from 'node:child_process';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import sax from 'sax';

export class DocumentError extends Error {}

type Lesson = { title: string; markdown: string };
type Preview = { title: string; lessons: Lesson[]; warnings: string[] };
type Block = { text: string; heading?: number };
const MAX_TEXT = 200_000;
const tooLong = 'Split the document into files of at most 200,000 characters.';
const unreadable = 'Could not read this document. Check the file type or export an unlocked copy.';

/** Validate both extracted text and edits submitted with the final import. */
export function assertTrainingMarkdown(markdown: string): void {
  if (markdown.length > MAX_TEXT) throw new DocumentError(tooLong);
  if (!markdown.trim()) throw new DocumentError('Add some text to each lesson.');
  if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(markdown)) throw new DocumentError('Use a UTF-8 text document.');
  if (/!\[|@\[video\]\(|<\/?[a-z][\w-]*(?=[\s/>])|<!--|<!DOCTYPE/i.test(markdown)) {
    throw new DocumentError('Remove images, embedded media and HTML before importing.');
  }
  if (/^[ \t]*(?:\/\/[ \t]*checkpoint:|(?:`{3,}|~{3,})[ \t]*(?:js|javascript)\b)/im.test(markdown)) {
    throw new DocumentError('Remove executable code and checkpoints before importing.');
  }
  // A reference definition ends on its own line. Never consume the next link.
  const targets = /\]\(([^)\]]*)|^ {0,3}\[[^\]\n]+\]:[ \t]*([^\s\]]+)/gm;
  for (const target of markdown.matchAll(targets)) {
    const link = (target[1] ?? target[2]).replace(/[\x00-\x20]/g, '').replace(/^</, '');
    if (!/^(?:https?:\/\/|mailto:|tel:|#|\/(?!\/)|\.{1,2}\/)/i.test(link) && /[:\\&]/.test(link)) {
      throw new DocumentError('Use ordinary web links or relative page links in lessons.');
    }
  }
}

function titleOf(text: string) {
  const title = text.trim().replace(/\s+/g, ' ');
  if (title.length > 160) throw new DocumentError('Shorten the document or lesson title to 160 characters or fewer.');
  if (!title) throw new DocumentError('Give the document and each lesson a title.');
  return title;
}

function textBlocks(text: string): Block[] {
  if (text.length > MAX_TEXT) throw new DocumentError(tooLong);
  let fence = '';
  return text.replace(/\r\n?/g, '\n').split('\n').map(line => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
    }
    const heading = !fence && line.match(/^ {0,3}(#{1,2})[ \t]+(.+)$/);
    if (heading && heading[2].trim()) return { heading: heading[1].length, text: heading[2].trimEnd().replace(/[ \t]#+$/, '') };
    return { text: line };
  });
}

function splitLessons(blocks: Block[], fallback: string, warnings: string[]): Preview {
  const first = blocks.find(block => block.text.trim());
  if (!first) throw new DocumentError('No readable lesson text was found.');
  const cover = first.heading === 0 || (first.heading === 1 && blocks.filter(b => b.heading === 1).length === 1);
  const title = titleOf(cover ? first.text : fallback);
  const lessons: Lesson[] = [];
  let heading = '', lines: string[] = [];
  const flush = () => {
    const markdown = lines.join('\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();
    lines = [];
    if (!markdown.trim()) return;
    if (lessons.length === 40) throw new DocumentError('Split the document into files of at most 40 lessons.');
    lessons.push({ title: heading || title, markdown });
    heading = '';
  };
  for (const block of blocks) {
    if (block === first && cover) continue;
    if (block.heading === undefined) {
      lines.push(block.text);
      continue;
    }
    flush();
    const next = titleOf(block.text);
    // Keep consecutive headings together instead of creating an empty lesson.
    if (heading && heading !== next) lines.push('## ' + next, '');
    else heading = next;
  }
  flush();
  if (!lessons.length) throw new DocumentError('Add lesson text below the headings.');
  if (heading) lessons[lessons.length - 1].markdown += '\n\n## ' + heading;
  if (lessons.reduce((sum, lesson) => sum + lesson.markdown.length, 0) > MAX_TEXT) throw new DocumentError(tooLong);
  for (const lesson of lessons) assertTrainingMarkdown(lesson.markdown);
  return { title, lessons, warnings };
}

function decode(data: Buffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data); }
  catch { throw new DocumentError('Use a UTF-8 text document.'); }
}

// The parser is also a standalone child process, run directly from .ts during
// local development and from .js in the production build.
interface WordStyle {
  basedOn?: string;
  numId?: string;
  level?: string;
}
interface Definition {
  format?: string;
  template?: string;
  start?: string;
}
interface Instance {
  definition?: string;
  start?: string;
  override?: boolean;
}

/** Word stores labels separately from paragraphs. Only reproduce simple,
 * unambiguous decimal and bullet lists. Never copy a custom label as markup. */
class WordLists {
  private styles = new Map<string, WordStyle>();
  private definitions = new Map<string, Definition>();
  private instances = new Map<string, Instance>();
  private counts = new Map<string, number>();
  private style?: WordStyle;
  private definition?: Definition;
  private instance?: Instance;
  private topOverride = false;
  needsReview = false;

  // Called only for namespaced tags in the two local formatting parts.
  read(path: string, attr: (key: string) => string | undefined) {
    const value = attr('val');
    switch (path) {
      case 'styles/style': {
        const id = attr('styleId');
        this.style = {};
        if (id && attr('type') !== 'character') this.styles.set(id, this.style);
        break;
      }
      case 'styles/style/basedOn':
        if (this.style) this.style.basedOn = value;
        break;
      case 'styles/style/pPr/numPr/numId':
        if (this.style) this.style.numId = value;
        break;
      case 'styles/style/pPr/numPr/ilvl':
        if (this.style) this.style.level = value;
        break;
      case 'numbering/abstractNum': {
        const id = attr('abstractNumId');
        this.definition = {};
        if (id) this.definitions.set(id, this.definition);
        break;
      }
      case 'numbering/abstractNum/lvl':
        // Formatting of nested levels must never overwrite the top level.
        if (attr('ilvl') !== '0') this.definition = undefined;
        break;
      case 'numbering/abstractNum/lvl/numFmt':
        if (this.definition) this.definition.format = value;
        break;
      case 'numbering/abstractNum/lvl/lvlText':
        if (this.definition) this.definition.template = value;
        break;
      case 'numbering/abstractNum/lvl/start':
        if (this.definition) this.definition.start = value;
        break;
      case 'numbering/num': {
        const id = attr('numId');
        this.instance = {};
        if (id) this.instances.set(id, this.instance);
        break;
      }
      case 'numbering/num/abstractNumId':
        if (this.instance) this.instance.definition = value;
        break;
      case 'numbering/num/lvlOverride':
        this.topOverride = attr('ilvl') === '0';
        break;
      case 'numbering/num/lvlOverride/startOverride':
        if (this.instance && this.topOverride) this.instance.start = value;
        break;
      case 'numbering/num/lvlOverride/lvl':
        if (this.instance && this.topOverride) this.instance.override = true;
    }
  }

  prefix({ numId, level, basedOn }: WordStyle, explicit: boolean) {
    // Also handle lists applied through a named paragraph style. Bound
    // inheritance depth even for circular styles in damaged documents.
    for (let i = 0; basedOn && i < 16; i++) {
      const style = this.styles.get(basedOn);
      if (!style) break;
      numId ??= style.numId;
      level ??= style.level;
      basedOn = style.basedOn;
    }
    if (numId === '0' || (!explicit && !numId)) return '';
    const instance = numId && this.instances.get(numId);
    if (numId && instance && !instance.override && (!level || level === '0')) {
      const def = this.definitions.get(instance.definition ?? '');
      if (def?.format === 'bullet') return '- ';
      const start = instance.start ?? def?.start ?? '1';
      if (def?.format === 'decimal' && (!def.template || /^%1[.)]?$/.test(def.template)) && /^\d{1,8}$/.test(start)) {
        const n = this.counts.get(numId) ?? Number(start);
        this.counts.set(numId, n + 1);
        return n + '. ';
      }
    }
    this.needsReview = true;
    return '- ';
  }
}

/** Only read the document and its local list formatting. Relationships,
 * attachments and external targets are never followed. */
function readWord(data: Buffer, warnings: string[]): Block[] {
  const zip = new AdmZip(data);
  if (zip.getEntryCount() > 2048) throw new DocumentError('This Word document contains too many files.');
  const entries = zip.getEntries();
  const namespaces = new Set([
    'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'http://purl.oclc.org/ooxml/wordprocessingml/main',
  ]);
  const options = { xmlns: true, strictEntities: true };

  function read(part: 'styles' | 'numbering' | 'document', parser: sax.SAXParser) {
    const matches = entries.filter(entry => entry.entryName === 'word/' + part + '.xml');
    if (!matches.length && part !== 'document') return;
    const entry = matches[0];
    if (matches.length !== 1 || entry.isDirectory || (entry.header.flags & 1) || entry.header.size <= 0) {
      throw new DocumentError(unreadable);
    }
    const limit = (part === 'document' ? 8 : 2) * 1024 * 1024;
    if (entry.header.size > limit) throw new DocumentError('Split this large Word document before importing.');
    const bytes = entry.getData();
    if (bytes.length !== entry.header.size) throw new DocumentError(unreadable);
    const xml = decode(bytes);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new DocumentError(unreadable);
    parser.onerror = () => { throw new DocumentError(unreadable); };
    for (let i = 0; i < xml.length; i += 16384) parser.write(xml.slice(i, i + 16384));
    parser.close();
  }

  const lists = new WordLists();
  for (const part of ['styles', 'numbering'] as const) {
    const parser = sax.parser(true, options);
    const path: string[] = [];
    parser.onopentag = node => {
      const tag = node as sax.QualifiedTag;
      const name = namespaces.has(tag.uri) ? tag.local : '';
      if (path.length >= 96 || (!path.length && name !== part)) throw new DocumentError(unreadable);
      path.push(name);
      if (path.length <= 5) lists.read(path.join('/'), key =>
        Object.values(tag.attributes).find(a => namespaces.has(a.uri) && a.local === key)?.value);
    };
    parser.onclosetag = () => { path.pop(); };
    read(part, parser);
  }

  const parser = sax.parser(true, options);
  const stack: string[] = [], blocks: Block[] = [];
  let paragraph = '', heading: number | undefined, list = false, size = 0, skip = 0;
  let style: string | undefined, numId: string | undefined, level: string | undefined;
  let hasBody = false, embedded = false, tables = false;
  parser.onopentag = node => {
    const tag = node as sax.QualifiedTag;
    const name = namespaces.has(tag.uri) ? tag.local : '';
    if (stack.length >= 96) throw new DocumentError(unreadable);
    stack.push(name);
    if (skip) return;
    if (stack.length === 1 && name !== 'document') throw new DocumentError(unreadable);
    if (stack.length === 2 && name === 'body') hasBody = true;
    if (stack[1] !== 'body') return;
    if (['drawing', 'pict', 'object', 'altChunk', 'txbxContent', 'del', 'moveFrom'].includes(name)) {
      skip = stack.length;
      if (name !== 'del' && name !== 'moveFrom') embedded = true;
    } else if (name === 'tbl') tables = true;
    else if (name === 'p') {
      paragraph = '';
      heading = undefined;
      list = false;
      style = numId = level = undefined;
    } else if (name === 'pStyle' || name === 'outlineLvl') {
      const value = Object.values(tag.attributes).find(a => a.local === 'val')?.value ?? '';
      if (name === 'pStyle') style = value;
      const match = value.match(/^Heading\s*([12])$/i);
      if (name === 'outlineLvl' && /^[01]$/.test(value)) heading = Number(value) + 1;
      else if (match) heading = Number(match[1]);
      else if (value === 'Title') heading = 0;
    } else if (name === 'numPr' && stack.at(-2) === 'pPr') list = true;
    else if (list && stack.at(-2) === 'numPr' && (name === 'numId' || name === 'ilvl')) {
      const value = Object.values(tag.attributes).find(a => namespaces.has(a.uri) && a.local === 'val')?.value;
      if (name === 'numId') numId = value;
      else level = value;
    } else if (name === 'tab') paragraph += '\t';
    else if (name === 'br' || name === 'cr') paragraph += '\n';
    else if (name === 'noBreakHyphen') paragraph += '‑';
  };
  parser.ontext = parser.oncdata = text => {
    if (!skip && stack.at(-1) === 't' && stack[1] === 'body') paragraph += text;
  };
  parser.onclosetag = () => {
    const name = stack.pop();
    if (skip) {
      if (stack.length < skip) skip = 0;
      return;
    }
    if (name !== 'p' || stack[1] !== 'body' || !paragraph.trim()) return;
    const text = lists.prefix({ basedOn: style, numId, level }, list) + paragraph.trim();
    size += text.length + (blocks.length ? 2 : 0);
    if (size > MAX_TEXT) throw new DocumentError(tooLong);
    if (blocks.length) blocks.push({ text: '' });
    blocks.push({ text, heading: stack.includes('tbl') ? undefined : heading });
  };
  read('document', parser);
  if (!hasBody) throw new DocumentError(unreadable);
  if (lists.needsReview) warnings.push('Some list numbering could not be preserved. Check the original order and any substeps.');
  if (embedded) warnings.push('Pictures and embedded objects were skipped. Add any instructions they contain.');
  if (tables) warnings.push('Table cells appear as text in reading order. Check the rows before importing.');
  return blocks;
}

async function readPdf(data: Buffer, warnings: string[]): Promise<Block[]> {
  if (!data.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new DocumentError(unreadable);
  const pdf = (await import('pdf-parse')).default;
  let pages = 0, empty = 0, size = 0;
  // PDF.js expects typed-array slice semantics. Buffer.slice aliases the input.
  // @types/pdf-parse declares only Buffer, although the parser accepts Uint8Array.
  const result = await pdf(Uint8Array.from(data) as Buffer, {
    max: 500,
    pagerender: async page => {
      if (size > MAX_TEXT) return '';
      const { items } = await page.getTextContent({ normalizeWhitespace: true });
      let y: number | undefined, text = '';
      for (const item of items) {
        if (y !== undefined && item.transform[5] !== y) text += '\n';
        y = item.transform[5];
        text += item.str;
        if (size + text.length > MAX_TEXT) { size = MAX_TEXT + 1; return ''; }
      }
      if (!text.trim()) empty++;
      size += text.length + (pages++ ? 2 : 0);
      return text;
    },
  });
  if (size > MAX_TEXT) throw new DocumentError(tooLong);
  if (result.numpages > 500) throw new DocumentError('Split the PDF into files of at most 500 pages.');
  // pdf-parse catches individual page failures. Never silently import a partial file.
  if (pages !== result.numpages) throw new DocumentError(unreadable);
  if (!result.text.trim()) throw new DocumentError('This PDF has no readable text. Run OCR locally or upload a text-based PDF.');
  if (empty) warnings.push(empty + ' PDF page(s) had no readable text. Check for scans or diagrams.');
  warnings.push('PDF layout and images are omitted. Review the text order before importing.');
  return textBlocks(result.text.trim());
}

/** Bound CPU time and heap for compressed documents. No secrets or file paths are sent to the parser. */
function readBinary(data: Buffer, extension: string, fallback: string): Promise<Preview> {
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), ['--extract-training-document'], {
      execArgv: ['--max-old-space-size=128', '--disallow-code-generation-from-strings'],
      env: {}, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced',
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 12_000);
    child.once('error', () => reject(new DocumentError(unreadable)));
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new DocumentError(unreadable));
    });
    child.once('message', (response: { preview?: Preview; error?: string }) => {
      if (response.preview) resolve(response.preview);
      else reject(new DocumentError(response.error || unreadable));
    });
    child.send({ data, extension, fallback });
  });
}

if (process.send && process.argv[2] === '--extract-training-document') {
  process.once('message', async ({ data, extension, fallback }) => {
    try {
      const warnings: string[] = [];
      const blocks = extension === '.pdf' ? await readPdf(data, warnings) : readWord(data, warnings);
      process.send!({ preview: splitLessons(blocks, fallback, warnings) });
    } catch (error) {
      process.send!({ error: error instanceof DocumentError ? error.message : unreadable });
    }
    process.disconnect();
  });
}

export async function previewDocument(input: { filename: string; data: Buffer }): Promise<Preview> {
  const { filename, data } = input;
  if (!data.length) throw new DocumentError('Choose a document that contains text.');
  if (data.length > 10 * 1024 * 1024) throw new DocumentError('Choose a document no larger than 10 MiB.');
  const name = filename.split(/[\\/]/).pop()!.trim();
  const extension = extname(name).toLowerCase();
  const fallback = name.slice(0, -extension.length).trim();
  if (extension === '.doc') throw new DocumentError('Save the older Word document as .docx first.');
  if (extension === '.docx' || extension === '.pdf') return readBinary(data, extension, fallback);
  if (!['.md', '.markdown', '.txt'].includes(extension)) throw new DocumentError('Choose a .docx, PDF, Markdown or UTF-8 text file.');
  return splitLessons(textBlocks(decode(data)), fallback, []);
}
