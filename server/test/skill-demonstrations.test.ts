import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { checkCorrection, demonstrationSummary, parseDemonstration, validateRecording } from '../src/skills/demonstrations.js';
import { draftHash, evidenceRefs, skillFiles, SkillLabError, type SkillDraft } from '../src/skills/lab-core.js';
import { createSkillLabService } from '../src/skills/lab-service.js';

const frame = { id: randomUUID(), atMs: 2350, width: 2, height: 1,
  rgb: Buffer.from([0,0,0,100,50,50]).toString('base64'), masks: [{ x:0,y:0,width:1,height:1 }],
  action:'Choose the label style.', result:'A preview shows cart A.', transcript:'Keep the operator number hidden.' };
const recording = { app:'Label editor', version:'3.8', context:'Returns workspace', durationMs:12000,
  frames:[frame,{ ...frame, id:randomUUID(),atMs:11000, action:'Export a preview.', result:'A draft sheet appears.' }],
  gaps:[{ fromMs:3000, toMs:10000 }], unobserved:'Device selection', suggested:'Check the sample sheet before printing.' };
const input = { requestId:randomUUID(), consent:true, notebookId:randomUUID(), name:'label-preview',
  goal:'Prepare the labels for an incoming return.', recording };

test('a human recording needs consent, selected frames and bounded RGB buffers', () => {
  for (const change of [{ consent:false },{ consent:undefined },{ agentReport:'done' },{ recording:{ ...recording, frames:[] } }])
    assert.throws(() => parseDemonstration({ ...input,...change }), SkillLabError);
  for (const change of [{ rgb:'<svg>' },{ rgb:Buffer.from([1,0,0,100,50,50]).toString('base64') },
    { width:769 },{ height:500 },{ masks:[{x:1,y:0,width:2,height:1}] },{ rgb:frame.rgb + 'AAAA' },{ result:'' }])
    assert.throws(() => validateRecording({ ...recording, frames:[{...frame,...change}] }), SkillLabError);
});
test('a paused or unobserved interval cannot become an observed frame', () => {
  for (const atMs of [3000,9500,12001])
    assert.throws(() => validateRecording({ ...recording,frames:[{...frame,atMs}] }), SkillLabError);
  assert.throws(() => validateRecording({ ...recording,frames:[frame,frame] }), SkillLabError);
  assert.throws(() => validateRecording({ ...recording,gaps:[{fromMs:5000,toMs:4000}] }), SkillLabError);
  assert.throws(() => validateRecording({ ...recording,frames:recording.frames.slice().reverse() }), SkillLabError);
});
test('observations include exact timestamp, version, transcript and pixel identity', () => {
  const original = parseDemonstration(input);
  const copy = parseDemonstration(JSON.parse(JSON.stringify(input)));
  assert.equal(copy.requestHash,original.requestHash);
  assert.equal(original.plan.steps[0].evidence[0].quote,'00:02.350 · Choose the label style.');
  assert.match(original.plan.gaps.join('\n'), /Paused 00:03.000.*00:10.000/);
  for (const change of [{ version:'4.1' }, { context:'Another job' },{ unobserved:'Paper selection' },
    { frames:[{...frame,transcript:'Choose the right cart.'}] },{ frames:[{...frame,rgb:'AAAAAABB'}] }]) {
    const modified = parseDemonstration({ ...input,recording:{...recording,...change} });
    assert.notEqual(modified.evidence[0].digest,original.evidence[0].digest);
  }
});

test('corrections cannot replace a frame, hide a gap or pose as a human observation', () => {
  const d = parseDemonstration(input);
  const correction = structuredClone(d.plan);
  correction.steps[0].action = 'Choose the narrow label style.';
  checkCorrection(d.plan,correction);
  for (const edit of [{gaps:[]},{steps:correction.steps.slice().reverse()},{steps:correction.steps.slice(1)},
    {steps:[{ ...correction.steps[0],evidence:correction.steps[1].evidence },correction.steps[1]]}])
    assert.throws(() => checkCorrection(d.plan,{...correction,...edit}),SkillLabError);
  const summary = demonstrationSummary(d.recording,correction);
  assert.equal(summary.frames[0].label,'Suggested correction');
  assert.equal(summary.frames[1].label,'Human observation');
  const refs = evidenceRefs(d.evidence);
  const draft: SkillDraft = { id:randomUUID(), space_id:randomUUID(), demonstration_id:randomUUID(),
    input:d.input, plan:correction, evidence:refs, content_hash:draftHash(d.input,correction,refs),
    created_at:'2026-10-01', status:'approved', reviewed_at:'2026-10-02', reviewed_by:randomUUID() };
  assert.throws(() => skillFiles(draft));
  const files = skillFiles(draft,summary);
  assert.match(files['label-preview/references/workflow.md'],/Suggested correction · Frame 1/);
  assert.doesNotMatch(JSON.stringify(files),/Keep the operator number hidden|AAAAZDIy|\"rgb\"/);
});
test('delegated and ungranted callers cannot submit or look up a demonstration', async () => {
  const draft = { demonstration_id: randomUUID() };
  const service = createSkillLabService({ query:async <T>()=>[draft as T], generate:async()=>assert.fail('No model calls') });
  const ctx = { spaceId:randomUUID(), userId:randomUUID(), role:'editor' };
  await assert.rejects(service.record(ctx,input), {statusCode:403});
  await assert.rejects(service.get(ctx,randomUUID()), {statusCode:404});
  await assert.rejects(service.record({...ctx,role:'viewer', personalDemonstration:true},input), {statusCode:403});
});
