import test from 'node:test';
import assert from 'node:assert/strict';
import { mdToDoc, nodeToMd } from '../src/lib/markdown.js';
import { compareMerge } from '../src/pages/merge-review.js';

const source = (id: string, markdown: string) => ({ id, title:id, fingerprint:id, markdown,content:mdToDoc(markdown) });
const image = '![Tray](/api/files/451ed35e-ef9a-42b9-a726-447b2179ba05)';

test('opposed instructions retain both sources, demand an explicit choice and have stable sections', () => {
  const before = source('A','## Dispatch\n\nOpen the gate.\n\nWait 5 minutes.');
  const after = source('B','## Dispatch\n\nClose the gate.\n\nWait 10 minutes.');
  const check = () => compareMerge([before,after],before.markdown);
  const result = check();
  assert.deepEqual(result,check());
  assert.deepEqual(result.changes.map(c => c.status),['kept','changed']);
  assert.deepEqual(result.conflicts.map(c => c.kept),['A','A']);
  assert.deepEqual(result.blockers,[]);
  assert.ok(compareMerge([before,after],before.markdown + '\n\n' + after.markdown).blockers.length);
  assert.ok(compareMerge([before,after],'## Another section\n\nInstructions.').blockers.length);
});

test('retains rich blocks, removes an exact repeated image section and preserves intentional placement', () => {
  const a = source('A','## Desk\n\n' + image);
  const b = source('B','## Desk\n\n' + image);
  const c = source('C','## Closing\n\n' + image);
  const result = compareMerge([a,b,c],[a,b,c].map(s => s.markdown).join('\n\n'));
  assert.deepEqual(result.blockers,[]);
  assert.equal(result.repeatedImages,1);
  assert.equal(nodeToMd(result.content),a.markdown + '\n\n' + c.markdown);
  const table = source('D','| Tray | Time |\n| --- | --- |\n| Green | 10 |');
  const cell = table.content.content![0].content![1].content![0].content![0].content![0];
  cell.marks = [{type:'underline'}];
  assert.ok(compareMerge([table,a],a.markdown).blockers.some(b => b.includes('table')));
  const kept = compareMerge([table],table.markdown);
  assert.equal(kept.content.content![0].content![1].content![0].content![0].content![0].marks![0].type,'underline');
  cell.marks = [{type:'other'}];
  assert.ok(compareMerge([table],table.markdown).unsupported.length);
  assert.ok(compareMerge([a],'![remote](https://example.invalid/image.png)').blockers.length);
});
