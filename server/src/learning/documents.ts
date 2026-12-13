import { fork } from 'node:child_process';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import sax from 'sax';

export class DocumentError extends Error {}

type Lesson = { title: string; markdown: string; note?: string; recall?: { question: string; answer: string } };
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

const columns = ['lesson title', 'lesson text', 'lesson note', 'question', 'answer'];
const rowError = (row: number, message: string) => new DocumentError('Row ' + row + ' — ' + message);

// Parse one spreadsheet row at a time. A newline inside a quoted field belongs
// to that cell and does not advance the row number shown in the spreadsheet.
function* sheetRows(text: string, separator: string) {
  let row = 1, start = 0, cells: string[] = [];
  let quote: 'open' | 'closed' | undefined;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (quote === 'open') {
      if (ch === undefined) throw rowError(row, 'Close the quoted cell.');
      if (ch === '"') {
        if (text[i + 1] === '"') i++;
        else quote = 'closed';
      }
      continue;
    }
    if (ch === separator || ch === '\r' || ch === '\n' || ch === undefined) {
      // Even the largest valid cell can at most double through quote and CRLF escaping.
      if (i - start > 2 * MAX_TEXT + 2) throw rowError(row, tooLong);
      if (cells.length || ch === separator || i > start) {
        cells.push(quote === 'closed'
          ? text.slice(start + 1, i - 1).replace(/""/g, '"').replace(/\r\n?/g, '\n')
          : text.slice(start, i));
      }
      if (ch === separator) {
        if (cells.length === columns.length) throw rowError(row, 'Use at most five columns. Quote cells containing separators.');
      } else {
        if (cells.some(cell => cell.trim())) yield { row, cells };
        if (cells.length) cells = [];
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row++;
      }
      start = i + 1;
      quote = undefined;
    } else if (quote === 'closed') {
      throw rowError(row, 'Remove text after the closing quote or double quotes inside the cell.');
    } else if (ch === '"') {
      if (i !== start) throw rowError(row, 'Quote the entire cell and double any quotes inside it.');
      quote = 'open';
    }
  }
}

function spreadsheet(text: string, separator: string, fallback: string): Preview {
  const lessons: Lesson[] = [];
  let header: string[] = [], size = 0;
  for (const { row, cells } of sheetRows(text, separator)) {
    if (cells.some(cell => /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(cell))) {
      throw rowError(row, 'Remove control characters and save the spreadsheet as UTF-8.');
    }
    if (!header.length) {
      header = cells.map(cell => cell.trim().toLowerCase().replace(/[\s_-]+/g, ' '));
      if (!header.includes('lesson title') || !header.includes('lesson text')) {
        throw rowError(row, 'Include Lesson title and Lesson text columns. Check the file delimiter.');
      }
      const unknown = header.findIndex(name => !columns.includes(name));
      if (unknown >= 0) throw rowError(row, 'Check column ' + (unknown + 1) + '. Optional columns are Lesson note, Question and Answer.');
      const duplicate = header.find((name, i) => header.indexOf(name) !== i);
      if (duplicate) throw rowError(row, 'Remove the duplicate ' + duplicate + ' column.');
      if (header.includes('question') !== header.includes('answer')) {
        throw rowError(row, 'Include both Question and Answer columns or remove both.');
      }
      continue;
    }
    if (cells.length !== header.length) throw rowError(row, 'Match the ' + header.length + ' header columns. Quote cells containing separators.');
    if (lessons.length === 40) throw rowError(row, 'Split the spreadsheet into files of at most 40 lessons.');
    const cell = (name: string) => cells[header.indexOf(name)] ?? '';
    const title = cell('lesson title').trim(), markdown = cell('lesson text');
    const note = cell('lesson note').trim(), question = cell('question').trim(), answer = cell('answer').trim();
    if (!title || title.length > 160) throw rowError(row, 'Use a lesson title of 1 to 160 characters.');
    if (note.length > 2000) throw rowError(row, 'Shorten the lesson note to 2,000 characters.');
    if (!!question !== !!answer) throw rowError(row, 'Fill in both Question and Answer or leave both blank.');
    if (question.length > 400) throw rowError(row, 'Shorten the question to 400 characters.');
    if (answer.length > 1500) throw rowError(row, 'Shorten the answer to 1,500 characters.');
    size += markdown.length;
    if (size > MAX_TEXT) throw rowError(row, tooLong);
    try {
      assertTrainingMarkdown(markdown);
    } catch (error) {
      if (error instanceof DocumentError) throw rowError(row, error.message);
      throw error;
    }
    lessons.push({ title, markdown, ...(note ? { note } : {}), ...(question ? { recall: { question, answer } } : {}) });
  }
  if (!lessons.length) throw new DocumentError('Add at least one lesson below the Lesson title and Lesson text headers.');
  return { title: titleOf(fallback), lessons, warnings: [] };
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

const officeOptions = { xmlns: true, strictEntities: true };

/** Read only explicitly selected XML parts, bounded individually and in total. */
function officeReader(data: Buffer, kind: string) {
  const zip = new AdmZip(data);
  if (zip.getEntryCount() > 2048) throw new DocumentError('This ' + kind + ' contains too many files.');
  const entries = zip.getEntries();
  let total = 0;
  return (part: string, parser: sax.SAXParser, limitMiB = 2, optional = false) => {
    const matches = entries.filter(entry => entry.entryName === part);
    if (!matches.length && optional) return;
    const entry = matches[0];
    if (matches.length !== 1 || entry.isDirectory || (entry.header.flags & 1) || entry.header.size <= 0) {
      throw new DocumentError(unreadable);
    }
    total += entry.header.size;
    if (entry.header.size > limitMiB * 1024 * 1024 || total > 12 * 1024 * 1024) {
      throw new DocumentError('Split this large ' + kind + ' before importing.');
    }
    const bytes = entry.getData();
    if (bytes.length !== entry.header.size) throw new DocumentError(unreadable);
    const xml = decode(bytes);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new DocumentError(unreadable);
    parser.onerror = () => { throw new DocumentError(unreadable); };
    for (let i = 0; i < xml.length; i += 16384) parser.write(xml.slice(i, i + 16384));
    parser.close();
  };
}

/** Only read the document and its local list formatting. Relationships,
 * attachments and external targets are never followed. */
function readWord(data: Buffer, warnings: string[]): Block[] {
  const read = officeReader(data, 'Word document');
  const namespaces = new Set([
    'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'http://purl.oclc.org/ooxml/wordprocessingml/main',
  ]);

  const lists = new WordLists();
  for (const part of ['styles', 'numbering'] as const) {
    const parser = sax.parser(true, officeOptions);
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
    read('word/' + part + '.xml', parser, 2, true);
  }

  const parser = sax.parser(true, officeOptions);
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
  read('word/document.xml', parser, 8);
  if (!hasBody) throw new DocumentError(unreadable);
  if (lists.needsReview) warnings.push('Some list numbering could not be preserved. Check the original order and any substeps.');
  if (embedded) warnings.push('Pictures and embedded objects were skipped. Add any instructions they contain.');
  if (tables) warnings.push('Table cells appear as text in reading order. Check the rows before importing.');
  return blocks;
}

// Canonical names for both strict and transitional Office XML. Prefixes in
// the file are arbitrary, so a lookalike tag in an extension is never text.
const pptNamespaces = new Map([
  ['http://schemas.openxmlformats.org/presentationml/2006/main', 'p'],
  ['http://purl.oclc.org/ooxml/presentationml/main', 'p'],
  ['http://schemas.openxmlformats.org/drawingml/2006/main', 'a'],
  ['http://purl.oclc.org/ooxml/drawingml/main', 'a'],
  ['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'r'],
  ['http://purl.oclc.org/ooxml/officeDocument/relationships', 'r'],
  ['http://schemas.openxmlformats.org/package/2006/relationships', 'rel'],
]);

function readPresentation(data: Buffer, fallback: string): Preview {
  const read = officeReader(data, 'PowerPoint presentation');
  function parse(part: string, root: string, events: {
    open(path: string, tag: sax.QualifiedTag): void;
    close?(path: string): void;
    text?(path: string, value: string): void;
  }) {
    const parser = sax.parser(true, officeOptions);
    const stack: string[] = [];
    parser.onopentag = node => {
      const tag = node as sax.QualifiedTag;
      const name = pptNamespaces.get(tag.uri) + ':' + tag.local;
      if (stack.length >= 96 || (!stack.length && name !== root)) throw new DocumentError(unreadable);
      const path = stack.length ? stack.at(-1) + '/' + name : name;
      stack.push(path);
      events.open(path, tag);
    };
    parser.onclosetag = () => {
      const path = stack.pop()!;
      events.close?.(path);
    };
    parser.ontext = parser.oncdata = value => events.text?.(stack.at(-1)!, value);
    read(part, parser);
  }

  const order = new Set<string>();
  parse('ppt/presentation.xml', 'p:presentation', {
    open(path, tag) {
      if (path !== 'p:presentation/p:sldIdLst/p:sldId') return;
      const id = Object.values(tag.attributes).find(a => pptNamespaces.get(a.uri) === 'r' && a.local === 'id')?.value;
      if (!id || order.has(id)) throw new DocumentError(unreadable);
      if (order.size === 500) throw new DocumentError('Split the presentation into files of at most 500 slides.');
      order.add(id);
    },
  });
  // Only the presentation's own local slide relationships are eligible.
  // Never open a slide's relationships, notes, media, masters or layouts.
  const targets = new Map<string, string>();
  parse('ppt/_rels/presentation.xml.rels', 'rel:Relationships', {
    open(path, tag) {
      if (path !== 'rel:Relationships/rel:Relationship') return;
      const { Id, Target, TargetMode, Type } = tag.attributes;
      const id = Id?.value;
      if (!order.has(id)) return;
      const target = Target?.value.match(/^(?:\/ppt\/|\.\/)?(slides\/[\w-]+\.xml)$/);
      if (!target || targets.has(id) || (TargetMode && TargetMode.value !== 'Internal') ||
          !Type?.value.endsWith('/slide') || pptNamespaces.get(Type.value.slice(0, -6)) !== 'r') {
        throw new DocumentError('Check the slide links. Save a copy with all slides inside the presentation.');
      }
      targets.set(id, 'ppt/' + target[1]);
    },
  });
  if (targets.size !== order.size || new Set(targets.values()).size !== order.size) throw new DocumentError(unreadable);

  const lessons: Lesson[] = [];
  let hidden = false, empty = 0, size = 0;
  for (const [i, id] of [...order].entries()) {
    let skip = '', hiddenSlide = false, heading = '', paragraph = '';
    const body: string[] = [];
    let shape: { path: string; title: boolean; text: string } | undefined;
    parse(targets.get(id)!, 'p:sld', {
      open(path, tag) {
        if (skip) return;
        const attrs = tag.attributes;
        if (path === 'p:sld' && attrs.show && !/^(1|true|on)$/i.test(attrs.show.value)) {
          hiddenSlide = hidden = true;
          skip = path;
        } else if (attrs.hidden && !/^(0|false|off)$/i.test(attrs.hidden.value)) {
          hidden = true;
          // cNvPr describes its enclosing shape or group, including its children.
          skip = path.endsWith('/p:cNvPr') ? path.slice(0, path.lastIndexOf('/p:nv')) : path;
        } else if (/^p:sld\/p:cSld\/p:spTree(?:\/p:grpSp)*\/p:(sp|graphicFrame)$/.test(path)) {
          shape = { path, title: false, text: '' };
        } else if (shape) {
          const local = path.slice(shape.path.length);
          if (local === '/p:nvSpPr/p:nvPr/p:ph') shape.title = ['title', 'ctrTitle'].includes(attrs.type?.value);
          if (local === '/p:txBody/a:p' || local === '/a:graphic/a:graphicData/a:tbl/a:tr/a:tc/a:txBody/a:p') {
            paragraph = path;
            if (shape.text) shape.text += '\n\n';
          } else if (path === paragraph + '/a:br') shape.text += '\n';
        }
      },
      text(path, value) {
        if (shape && !skip && (path === paragraph + '/a:r/a:t' || path === paragraph + '/a:fld/a:t')) shape.text += value;
      },
      close(path) {
        if (path === paragraph) paragraph = '';
        if (shape && path === shape.path) {
          const text = shape.text.trim();
          if (!skip && text) {
            if (shape.title && !heading && text.length <= 160) heading = titleOf(text);
            else body.push(text);
          }
          shape = undefined;
        }
        if (path === skip) skip = '';
      },
    });
    if (hiddenSlide) continue;
    const markdown = body.join('\n\n') || heading;
    if (!markdown) { empty++; continue; }
    if (lessons.length === 40) throw new DocumentError('Split the presentation into files of at most 40 readable slides.');
    size += markdown.length;
    if (size > MAX_TEXT) throw new DocumentError(tooLong);
    if (heading) assertTrainingMarkdown(heading);
    assertTrainingMarkdown(markdown);
    lessons.push({ title: heading || 'Slide ' + (i + 1), markdown });
  }
  if (!lessons.length) throw new DocumentError('No visible slides with readable text were found. Add slide text before importing.');
  const warnings = ['Only slide text was imported. Check reading order, lists and tables. Speaker notes, images, charts and media were omitted.'];
  if (hidden) warnings.push('Hidden slides and shapes were skipped.');
  if (empty) warnings.push('Skipped ' + empty + (empty === 1 ? ' slide' : ' slides') +
    ' without readable text. Check the original for missing instructions.');
  return { title: titleOf(fallback), lessons, warnings };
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
      const preview = extension === '.pptx'
        ? readPresentation(data, fallback)
        : splitLessons(extension === '.pdf' ? await readPdf(data, warnings) : readWord(data, warnings), fallback, warnings);
      process.send!({ preview });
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
  if (extension === '.ppt') throw new DocumentError('Save the older PowerPoint presentation as .pptx first.');
  if (['.docx', '.pdf', '.pptx'].includes(extension)) return readBinary(data, extension, fallback);
  if (extension === '.csv' || extension === '.tsv') return spreadsheet(decode(data), extension === '.csv' ? ',' : '\t', fallback);
  if (!['.md', '.markdown', '.txt'].includes(extension)) throw new DocumentError('Choose a DOCX, PPTX, PDF, Markdown, CSV, TSV or UTF-8 text file.');
  return splitLessons(textBlocks(decode(data)), fallback, []);
}
