import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { matchQuotes, prepareEvidence, readableQuotes, type Evidence } from '../src/operations/source-quotes.js';
import { resultLinks } from '../src/operations/pickup.js';
import { splitContext } from '../src/operations/passages.js';

const page = randomUUID(), book = randomUUID(), chunk = randomUUID();
const evidence: Evidence[] = [
  { kind: 'page', title: 'Returns', markdown: '📚 Desk 🪴. Scan the barcode. Put it here. Put it here.', edition: '/private/' + page,
    anchor: { kind: 'page', selection: page, id: page, revision: '/17' } },
  { kind: 'notebook', passages: [{ source: 'Holds', page: 'p. 3', heading: 'After closing', text: 'Use the blue tray.',
    anchor: { kind: 'notebook', selection: book, id: chunk, revision: 'fresh-revision' } }] },
];

test('evidence labels are local to one request, with no SET anchors or edition route in the evidence', () => {
  const { sources, segments } = prepareEvidence(evidence);
  assert.deepEqual(sources, [
    { kind: 'page', ref: 1, title: 'Returns', markdown: '📚 Desk 🪴. Scan the barcode. Put it here. Put it here.' },
    { kind: 'notebook', passages: [{ ref: 2, source: 'Holds', page: 'p. 3', heading: 'After closing', text: 'Use the blue tray.' }] },
  ]);
  assert.equal(segments.length, 2);
  const result = matchQuotes(segments, [
    { ref: 2, quote: 'Use the blue tray.' }, { ref: 1, quote: 'Scan the barcode.' },
    { ref: 2, quote: 'Use the blue tray.' },
  ]);
  assert.deepEqual(result, { tool: 'source_quotes', unmatched: false, hits: [
    { kind: 'notebook', id: chunk, selection: book, revision: 'fresh-revision', start: 1, length: 18 },
    { kind: 'page', id: page, selection: page, revision: '/17', start: 11, length: 17 },
  ] });
  assert.ok(!resultLinks.safeParse(result).success);
  assert.ok(!JSON.stringify(result).includes('barcode'));
  assert.equal(splitContext(segments[0].text, 11, 17).focus, 'Scan the barcode.');
});

test('invented or ambiguous quotes, wrong sources and arbitrary destinations cannot create a link', () => {
  const { segments } = prepareEvidence(evidence);
  for (const entry of [
    { ref: 2, quote: 'Scan the barcode.' }, { ref: 1, quote: 'Put it here.' },
    { ref: 1, quote: 'Scan the barcodes.' }, { ref: 2, quote: 'blue' }, { ref: 0, quote: 'Scan the barcode.' },
    { ref: 1, quote: 'Scan the barcode.', href: 'https://example.invalid/' },
    { ref: 2, quote: 'After closing' }, { ref: 2, quote: 'A'.repeat(261) }, null, 'arbitrary',
  ]) assert.deepEqual(matchQuotes(segments, [entry]), { tool: 'source_quotes', unmatched: true, hits: [] });
  assert.deepEqual(matchQuotes(segments), { tool: 'source_quotes', unmatched: false, hits: [] });
});

test('one current read and reply grant and all selected source permissions are required on reopen', () => {
  const refs = [{ kind: 'page', id: page }, { kind: 'notebook', id: book }];
  const results = matchQuotes(prepareEvidence(evidence).segments, [{ ref: 2, quote: 'Use the blue tray.' }]);
  const saved = { policy: 'granted', backgroundRun: true, state: 'completed', refs, results, grants: ['mcp:read mcp:reply'] };
  assert.deepEqual(readableQuotes(saved), results);
  for (const change of [{ policy: 'paused' }, { backgroundRun: false }, { state: 'pending' }, { refs: [refs[0]] },
    { review_tools: ['read_page'] }, { grants: ['mcp:read', 'mcp:reply'] }, { grants: [] }, { searchIn: 'workspace' },
    { results: { ...results, hits: [{ ...results.hits[0], length: 8192 }] } }])
    assert.equal(readableQuotes({ ...saved, ...change }), undefined);
});
