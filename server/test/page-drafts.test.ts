import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { pool } from '../src/db.js';
import { fromPages, fromUpload, pageIds, saveSchema, verifySnapshots } from '../src/drafts/content.js';
import { DRAFT_TOOLS } from '../src/drafts/tools.js';
import { previewDecisions, decisions } from '../src/drafts/decisions.js';

const scope = { userId: randomUUID(), spaceId: randomUUID(), role: 'editor' };
const run = (name: string, args: unknown) => DRAFT_TOOLS.find(t => t.name === name)!.run(args, scope);

test('preview only approved text at the reviewed range, keep unrelated edits intact', () => {
  const draft = { title: 'Copy', text: 'First. Old paragraph. Last.', sources: [] };
  const decision = decisions.parse({
    mode: 'rewrite', version: 1, accepted: [true], choices: [],
    selection: { from: 7, to: 21, original: 'Old paragraph.' },
    proposal: { sections: [{ heading: '', text: 'New paragraph.', citations: [] }], conflicts: [] },
  });
  assert.equal(previewDecisions(draft, decision).text, 'First. New paragraph. Last.');
  assert.equal(draft.text, 'First. Old paragraph. Last.');
  assert.throws(() => previewDecisions({ ...draft, text: 'Changed.' }, decision), /current draft/);
  assert.throws(() => previewDecisions(draft, { ...decision, accepted: [false] }), /Nothing accepted/);
});

test('resolve every conflict explicitly, verify the source quotes and report missing coverage', () => {
  const draft = { title: 'Desk', text: '', sources: ['Open at nine.', 'Open at ten.'].map(text =>
    ({ kind: 'paste' as const, id: randomUUID(), title: text, text, warnings: [] })) };
  const choices = draft.sources.map(({text}, source) => ({ source, quote: text, text }));
  const input = decisions.parse({
    mode: 'combine', version: 2, choices: [1], accepted: [true],
    proposal: { sections: [{ heading: '', text: 'Hours', citations: [{source: 0, quote: 'Open at nine.'}] }],
      conflicts: [{question: 'When?', choices}] },
  });
  assert.deepEqual(previewDecisions(draft, input), {text: 'Hours\n\nOpen at ten.', omitted: []});
  assert.deepEqual(previewDecisions(draft, { ...input, choices: [-1] }), {text: 'Hours', omitted: ['Open at ten.']});
  assert.throws(() => previewDecisions(draft, { ...input, choices: [2] }), /each section/);
  input.proposal.conflicts[0].choices[0].quote = 'Open all day.';
  assert.throws(() => previewDecisions(draft, input), /quotes/);
});

test('collect ordered page snapshots with full revisions, reject omitted and stale sources', () => {
  const ids = Array.from({length: 12}, () => randomUUID());
  const pages = ids.map((id, i) => ({ id, title: 'Chapter ' + i, markdown: 'x'.repeat(5000) }));
  const original = fromPages(ids, [...pages].reverse());
  assert.deepEqual(original.map(p => p.id), ids);
  assert.throws(() => fromPages(ids, pages.slice(1)), /no longer available/);
  assert.throws(() => verifySnapshots(original, original.slice(1)), /changed/);
  assert.equal(pageIds.safeParse({ ids: [ids[0], ids[0].toUpperCase()] }).success, false);
  pages[0].title += ' second edition';
  assert.throws(() => verifySnapshots(original, fromPages(ids, pages)), /changed/);
  pages[0].markdown += '!';
  assert.throws(() => fromPages(ids, pages), /60,000/);
});

test('reject malformed uploads, repeated imports and credential or target fields', async () => {
  const file = (data: Buffer) => fromUpload({ filename: 'Lesson.md', data });
  const source = await file(Buffer.from('Keep this sentence.'));
  const input = { version: 0, text: '', title: 'Draft', sources: [source] };
  assert.ok(saveSchema.safeParse(input).success);
  for (const extra of [{ sources: [source, source] }, { targetPageId: randomUUID() },
    { sources: [{ ...source, kind: 'google', access_token: 'fixture' }] }, { text: '\u0000' }]) {
    assert.equal(saveSchema.safeParse({ ...input, ...extra }).success, false);
  }
  await assert.rejects(file(Buffer.from([0xfa])), /UTF-8/);
  await assert.rejects(file(Buffer.from('x'.repeat(60001))), /60,000/);
  await assert.rejects(run('publish_page_draft', {id: randomUUID(), version: 1, targetId: randomUUID()}), /fields/);
});

test('Google handoff checks ownership and version and returns only the reviewed copy', async t => {
  const id = randomUUID();
  const draft = { id, updatedAt: new Date(), version: 3, publishedPageId: null,
    content: { title: 'Merged', text: 'Reviewed', sources: [{kind: 'google', id: 'fixture', title: 'Source',
      text: 'Private notes', warnings: []}] } };
  const before = process.env;
  process.env = { ...before, SET_GOOGLE_CLIENT_ID: 'example.apps.googleusercontent.com', SET_GOOGLE_API_KEY: 'AIzaExample', SET_GOOGLE_APP_ID: '123' };
  t.after(() => { process.env = before; });
  let allowed = false;
  t.mock.method(pool, 'query', async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM settings')) return { rows: [{ allowed }] };
    assert.match(sql, /FROM page_drafts/);
    assert.deepEqual(params, [scope.spaceId, scope.userId, id]);
    return { rows: [draft] };
  });
  const prepare = (version: number) => run('prepare_google_doc_copy', { id, version });
  await assert.rejects(prepare(3), /disabled/);
  allowed = true;
  await assert.rejects(prepare(2), /changed/);
  assert.deepEqual(await prepare(3), { draft: { title: 'Merged', text: 'Reviewed' } });
  const result = await run('open_page_draft', { id }) as {reviewUrl: string};
  assert.ok(result.reviewUrl.endsWith('/app/space/' + scope.spaceId + '/pages?draft=' + id));
  assert.doesNotMatch(JSON.stringify(result), /Private notes|Reviewed|AIza/);
});

test('Drive, Gmail and Calendar check independent workspace permissions and retain existing private copies', async t => {
  const id = randomUUID();
  const before = process.env;
  process.env = { ...before, SET_GOOGLE_CLIENT_ID: 'example.apps.googleusercontent.com',
    SET_GOOGLE_API_KEY: 'AIzaExample', SET_GOOGLE_APP_ID: '123' };
  t.after(() => { process.env = before; });
  const flags = { allowed: true, gmail: false, calendar: false };
  const sources = ['google', 'sheet', 'slides', 'gmail', 'calendar'].map(kind =>
    ({ kind, id: 'same_id', title: 'Example', text: 'Text for ' + kind, warnings: [] }));
  const content = { title: 'New version', text: 'Combined', sources };
  const draft = { id, updatedAt: new Date(), version: 2, publishedPageId: null, content };
  t.mock.method(pool, 'query', async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM settings')) return { rows: [flags] };
    assert.deepEqual(params.slice(0, 3), [scope.spaceId, scope.userId, id]);
    if (sql.includes('UPDATE page_drafts')) return { rows: [{ ...draft, version: 3, content: JSON.parse(String(params[3])) }] };
    assert.match(sql, /FROM page_drafts/);
    return { rows: [draft] };
  });
  const prepare = (kind: string) => run('prepare_google_doc_copy', { id, version: 2, kind });
  const collect = (sources: unknown[]) => run('collect_google_sources', { sources });
  const copy = { draft: { title: content.title, text: content.text } };
  for (const kind of ['docs', 'sheet', 'slides']) assert.deepEqual(await prepare(kind), copy);
  await assert.rejects(prepare('gmail'), /Gmail is disabled/);
  await assert.rejects(prepare('calendar'), /Calendar is disabled/);
  await assert.rejects(prepare('send'), /fields/);
  await assert.rejects(collect(sources), /Gmail is disabled/);
  await assert.rejects(collect([{ ...sources[0], kind: 'paste' }]), /Google text/);
  await assert.rejects(collect([{ ...sources[0], token: 'fixture' }]), /fields/);
  await assert.rejects(run('save_page_draft', { id, ...content, version: 0 }), /Gmail is disabled/);
  await assert.rejects(run('suggest_page_draft', { provider: 'a'.repeat(64), mode: 'combine',
    instruction: '', sources, text: '' }), /Gmail is disabled/);
  flags.gmail = true;
  assert.deepEqual(await prepare('gmail'), copy);
  await assert.rejects(collect(sources), /Calendar is disabled/);
  flags.calendar = true;
  assert.deepEqual(await prepare('calendar'), copy);
  assert.deepEqual(await collect(sources), { sources });
  flags.allowed = false;
  await assert.rejects(prepare('gmail'), /Drive is disabled/);
  await assert.rejects(collect(sources), /Drive is disabled/);
  const updated = await run('save_page_draft', { id, ...content, version: 2, text: 'My edit' }) as { draft: { text: string } };
  assert.equal(updated.draft.text, 'My edit');
  await assert.rejects(run('save_page_draft', { id, ...content, version: 2,
    sources: [{ ...sources[3], text: 'New message' }] }), /Drive is disabled/);
});
