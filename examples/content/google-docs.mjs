// Supply a fetch(url, init) wrapper authorized for drive.file. Preserve init,
// disable retries and keep these credentials separate from the SET client.
import { readGoogleFile as readFile, createGoogleFile as createFile } from './google-files.mjs';

const documentType = 'application/vnd.google-apps.document';
const preview = 'PREVIEW_WITHOUT_SUGGESTIONS';
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(id);
const plain = value => typeof value === 'string' && !/[\u0000\uD800-\uDFFF]/u.test(value);

async function request(googleFetch, url, body) {
  if (typeof googleFetch !== 'function') throw new TypeError('Supply an authorized Google fetch function.');
  const json = body && !(body instanceof Blob);
  try {
    const response = await googleFetch(url, {
      method: body ? 'POST' : 'GET', body: json ? JSON.stringify(body) : body,
      ...(json && { headers: { 'Content-Type': 'application/json' } }),
      redirect: 'error', credentials: 'omit',
      referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok || response.redirected || (response.url && response.url !== url)) throw new Error();
    const data = await response.json();
    if (!data || (body instanceof Blob && !validId(data.id))) throw new Error();
    return data;
  } catch {
    // Do not echo provider responses, headers or credential errors.
    if (body) throw new Error('Creation was not confirmed. Check Google Drive before trying again.');
    throw new Error('Cannot read the selected Google file. Check authorization and file access.');
  }
}

function snapshot(doc) {
  const warnings = new Set(['Only body text is imported. Formatting, images, comments, pending suggestions, headers, footers and footnotes are excluded.']);
  const blocks = content => content.map(block => {
    if (block.paragraph) return (block.paragraph.elements ?? []).map(part => {
      if (typeof part.textRun?.content === 'string') return part.textRun.content;
      warnings.add('Some embedded elements have no plain text. Check the original for missing details.');
      return ' ';
    }).join('').replace(/\n$/, '');
    if (block.table) {
      warnings.add('Table cells are separated with |. Check the row and column order.');
      return block.table.tableRows.map(row => row.tableCells.map(cell => blocks(cell.content).trim()).join(' | ')).join('\n');
    }
    if (block.tableOfContents) return blocks(block.tableOfContents.content);
    if (!block.sectionBreak) warnings.add('Some content could not be converted to text.');
    return '';
  }).join('\n');

  const parts = [];
  const multiple = doc.tabs?.length > 1 || doc.tabs?.[0]?.childTabs?.length;
  function visit(tab) {
    const content = tab.documentTab?.body?.content;
    if (!Array.isArray(content)) throw new Error('Google did not return every tab.');
    const body = blocks(content).trim();
    if (body) parts.push(multiple && tab.title ? tab.title + '\n' + body : body);
    else warnings.add('A tab with no readable text was skipped.');
    tab.childTabs?.forEach(visit);
  }
  doc.tabs?.forEach(visit);
  const text = parts.join('\n\n');
  if (!text || !plain(text) || !plain(doc.title)) throw new Error('Choose a Google Doc with readable text.');
  const title = doc.title.slice(0, 160).replace(/[\uD800-\uDBFF]$/, '') || 'Untitled document';
  if (doc.title.length > 160) warnings.add('The source title was shortened to 160 characters.');
  return { kind: 'google', id: doc.documentId, title, text, warnings: [...warnings] };
}

// Accept only files already selected and authorized by the user. Never list Drive.
export async function readGoogleDocs(googleFetch, selectedIds) {
  if (!Array.isArray(selectedIds) || !selectedIds.length || selectedIds.length > 12) {
    throw new TypeError('Select 1 to 12 Google Doc IDs.');
  }
  const ids = [...new Set(selectedIds)];
  if (!ids.every(validId)) throw new TypeError('Expected Google Doc IDs.');
  const sources = [];
  let total = 0;
  for (const id of ids) {
    const file = await request(googleFetch, 'https://www.googleapis.com/drive/v3/files/' + id +
      '?supportsAllDrives=true&fields=id,mimeType,capabilities(canDownload,canCopy)');
    if (file.id !== id || file.mimeType !== documentType || file.capabilities?.canDownload !== true ||
        file.capabilities.canCopy !== true) throw new Error('Choose a Google Doc that permits copying and downloading.');
    const doc = await request(googleFetch, 'https://docs.googleapis.com/v1/documents/' + id +
      '?includeTabsContent=true&suggestionsViewMode=' + preview);
    if (doc.documentId !== id || (doc.suggestionsViewMode !== undefined && doc.suggestionsViewMode !== preview)) {
      throw new Error('Google did not return the selected document without suggestions.');
    }
    const source = snapshot(doc);
    total += source.text.length;
    if (total > 60_000) throw new Error('Select up to 60,000 characters of source text.');
    sources.push(source);
  }
  return sources;
}

function reviewedText(reviewed) {
  const { title, text } = reviewed ?? {};
  if (!plain(title) || !title.trim() || title.length > 160 || !plain(text) || !text.trim() || text.length > 100_000 ||
      Object.keys(reviewed).some(key => key !== 'title' && key !== 'text')) {
    throw new TypeError('Supply only the reviewed title and text within SET draft limits.');
  }
  return { title, text };
}

export async function readGoogleFile(googleFetch, kind, id, range) {
  const source = await readFile(url => request(googleFetch, url), kind, id, range);
  return { kind, ...source };
}

export async function createGoogleFile(googleFetch, kind, reviewed) {
  const { title, text } = reviewedText(reviewed);
  return createFile((url, body) => request(googleFetch, url, body), kind, title, text);
}

// After prepare_google_doc_copy, show the exact title and text for review.
// One files.create converts the plain text into a new Doc. Never retry blindly.
export async function createGoogleDoc(googleFetch, reviewed) {
  const { title, text } = reviewedText(reviewed);
  const boundary = 'set-' + crypto.randomUUID();
  const parts = [
    '--' + boundary, 'Content-Type: application/json; charset=UTF-8', '',
    JSON.stringify({ name: title.trim(), mimeType: documentType }),
    '--' + boundary, 'Content-Type: text/plain; charset=UTF-8', '', text, '--' + boundary + '--', '',
  ];
  const upload = new Blob([parts.join('\r\n')], { type: 'multipart/related; boundary=' + boundary });
  const { id } = await request(googleFetch, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', upload);
  return { url: 'https://docs.google.com/document/d/' + id + '/edit' };
}
