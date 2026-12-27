import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { importFromDataset, importModel, importNotebookSource } from '../src/library/import.js';
import { extractPdfText, extractPdfWithOcr } from '../src/rag/ocr.js';
import { pdf } from './fixtures/pdf.js';

test('notebook PDF extraction reads both pages of a sliced upload without changing the bytes', async () => {
  const first = 'Fold parallel to the grain. Check the sample.';
  const second = 'Store the original proof in the second drawer.';
  const file = pdf(first, second);
  const prefix = pdf('Cover');
  const part = Buffer.concat([prefix, file, pdf('End')]).subarray(prefix.length, prefix.length + file.length);
  const expected = first + '\n\n' + second;
  assert.equal((await extractPdfText(part)).trim(), expected);
  const direct = await extractPdfWithOcr(randomUUID(), part, 'Proof.pdf');
  assert.equal(direct.text.trim(), expected);
  assert.equal(direct.ocr, false);
  assert.deepEqual(part, file);
});

test('dataset PDFs store readable text in the chosen notebook only after parsing', async t => {
  const book = randomUUID(), user = randomUUID(), space = randomUUID(), id = randomUUID();
  const dataset = 'test/folds';
  const writes: unknown[][] = [];
  t.mock.method(pool, 'query', async (sql: string, args: unknown[]) => {
    if (sql.includes('SELECT id FROM notebooks')) {
      assert.deepEqual(args, [book, space]);
      return { rows: [{ id: book }] };
    }
    if (sql.includes('INSERT INTO sources')) {
      writes.push(args);
      return { rows: [{ id }] };
    }
    assert.match(sql, /SELECT .* FROM (providers|sources)/);
    return { rows: [] };
  });
  t.mock.method(globalThis, 'fetch', async () => new Response(pdf('Fold parallel to the grain.')));
  const imported = await importFromDataset(space, user, dataset, 'Guide.pdf', book);
  assert.equal(imported.ok, true);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].slice(0, 3), [book, 'pdf', 'Guide.pdf']);
  assert.equal(String(writes[0][3]).trim(), 'Fold parallel to the grain.');
  await assert.rejects(importNotebookSource(user, space, dataset, 'bad.json', 'bad.json', '.json', Buffer.from('{')), SyntaxError);
  assert.equal(writes.length, 1);
});

test('STL and OBJ imports keep the file format needed by the viewer', async t => {
  const old = config.dataDir;
  const temp = await mkdtemp(join(tmpdir(), 'set-model-'));
  t.after(async () => { config.dataDir = old; await rm(temp, { recursive: true, force: true }); });
  config.dataDir = temp;
  t.mock.method(pool, 'query', async (sql: string, args: unknown[]) => {
    assert.match(sql, /INSERT INTO models3d/);
    return { rows: [{ id: randomUUID(), kind: args[2] }] };
  });
  for (const format of ['stl', 'obj']) {
    const model = await importModel(randomUUID(), 'part.' + format, '.' + format, Buffer.from('part'));
    assert.equal(model.kind, format);
  }
});
