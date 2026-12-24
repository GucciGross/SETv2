import test from 'node:test';
import assert from 'node:assert/strict';
import { checkClaims } from '../src/research/evidence.js';

const corpus=[
  { ordinal:2,body:'## Page 7\nPack each kit in 3 minutes.\nUse the green tray.\nDo not use the lift.' },
  { ordinal:4,body:'[01:12] Pack each kit in 5 minutes.\n[01:30] The desk opens at 9.' }
];
test('retrieval scores exact passages independently from claim support',()=>{
  const report='# Assembly\nUse the green tray. [S2] Pack each kit in 3 minutes [S2].\nThe desk opens at 9 [S4].\nThe desk opens only on Friday [S4].\nUse the lift [S2].\nAlways wait outside.\nUse the green tray [S1].';
  const claims=checkClaims(report,corpus);
  assert.deepEqual(claims.map(c=>c.evidence[0]?.passage),['Use the green tray.','Pack each kit in 3 minutes.',
    'The desk opens at 9.','The desk opens at 9.','Do not use the lift.',undefined,undefined]);
  assert.deepEqual(claims.map(c=>c.verdict),['supported','conflicting','supported','unsupported','conflicting','unsupported','unsupported']);
  assert.equal(claims[0].evidence[0].page,7);
  assert.deepEqual(claims[1].evidence.map(r=>[r.ordinal,r.cited,r.seconds]),[[2,true,undefined],[4,false,72]]);
  assert.equal(claims[2].evidence[0].seconds,90);
  assert.equal(claims.at(-1)?.evidence[0].ordinal,1);
});
test('citations do not migrate to the next sentence or hide a conflicting reference',()=>{
  const items=checkClaims('Pack each kit in 5 minutes [S2] [S4]. Next, weigh it.\nUse the green tray. [S2]',corpus);
  assert.deepEqual(items.map(c=>c.verdict),['conflicting','unsupported','supported']);
  assert.deepEqual(items[0].evidence.map(r=>r.verdict),['conflicting','supported']);
  assert.equal(items[1].evidence.length,0);
});
