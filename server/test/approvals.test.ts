import test, { mock, after } from 'node:test';
import assert from 'node:assert/strict';
import { ApprovalGates, approvalStopResult, type Proposal } from '../src/agents/approvals.js';
import { pool } from '../src/db.js';
import { approvalStore } from './helpers/approval-store.js';

const store = approvalStore();
const query = mock.method(pool,'query',store.query as any);
after(() => query.mock.restore());
async function scenario(timeout = 10_000) {
  const first = new ApprovalGates(timeout,5), second = new ApprovalGates(timeout,5);
  const p: Proposal = { runId:crypto.randomUUID(), callId:'call', userId:crypto.randomUUID(), spaceId:crypto.randomUUID(),
    threadId:'thread', tool:'h5p_create_draft', args:{title:'Lesson'} };
  await store.seed(p.userId,p.spaceId,p.runId);
  const decide = (decision:'approve'|'reject'='approve',call=p.callId) => second.decide(p.runId,call,p.userId,p.spaceId,decision);
  const receipt = (call=p.callId) => second.get(p.runId,call,p.userId,p.spaceId);
  const start = async (call=p.callId) => {
    const ready = Promise.withResolvers<void>();
    const waiting = first.request({...p,callId:call},{onRequest:() => ready.resolve()});
    await Promise.race([ready.promise,waiting]);
    return { waiting };
  };
  return { first,second,p,decide,receipt,start };
}

test('another replica can settle immediately, duplicates see one result and stale calls are harmless', async () => {
  const { first, second, p, start, decide, receipt } = await scenario();
  const { waiting } = await start();
  assert.equal((await receipt())?.status,'pending');
  assert.equal(await decide('approve','wrong'),null);
  assert.equal(await second.decide(p.runId,p.callId,crypto.randomUUID(),p.spaceId,'approve'),null);
  assert.equal(await second.decide(p.runId,p.callId,p.userId,crypto.randomUUID(),'approve'),null);
  assert.equal((await decide())?.status,'approved');
  assert.equal(await waiting,'approved');
  await assert.rejects(first.request(p),/already exists/);
  const other = await start('next');
  assert.equal((await decide())?.status,'approved');
  assert.equal((await receipt('next'))?.status,'pending');
  await decide('reject','next');
  assert.equal(await other.waiting,'rejected');
  assert.equal(await decide('approve','next'),null);
  assert.equal((await decide('reject','next'))?.status,'rejected');
  assert.equal('args' in (await receipt())!,false);
});

test('timeout, disconnect and an already cancelled run cannot be approved or treated as rejected',async () => {
  const {first,p,decide}=await scenario(12);
  assert.equal(await first.request(p),'expired');
  assert.equal(await decide(),null);
  assert.equal(await decide('reject'),null);
  assert.equal('rejected' in approvalStopResult('expired'),false);
  assert.match(approvalStopResult('expired').note,/did NOT reject/);
  const signal = new AbortController();
  assert.equal(await first.request({...p,callId:'aborted'},{signal:signal.signal,onRequest:()=>signal.abort()}),'cancelled');
  assert.equal(await decide('approve','aborted'),null);
  assert.equal(await first.request(p,{signal:signal.signal,onRequest:()=>assert.fail('already aborted')}),'cancelled');
});

test('bind actor, workspace, tool, thread and exact arguments, claim once and replay the saved outcome',async () => {
  const {first,second,p,decide,start}=await scenario();
  const {waiting}=await start();
  await decide();
  await waiting;
  let writes=0;
  const run = async () => {writes++;return {ok:true};};
  for (const difference of [{args:{title:'Other'}},{userId:crypto.randomUUID()},{spaceId:crypto.randomUUID()},{threadId:'other'},{tool:'create_page'}]) {
    await assert.rejects(second.execute({...p,...difference},undefined,run),/cannot be started/);
  }
  assert.equal(writes,0);
  const race=await Promise.allSettled([first.execute(p,undefined,run),second.execute(p,undefined,run)]);
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(writes,1);
  assert.equal((await decide())?.execution,'succeeded');
  assert.equal(await decide('reject'),null);
});

test('revocation or an abandoned approval stops before the write, failed and uncertain writes stay distinct',async () => {
  for (const reason of ['revoked','aiUse','abandoned','exception','failed']) {
    const { first, p, start, decide, receipt }=await scenario();
    const {waiting}=await start();
    await decide();
    await waiting;
    if (reason==='revoked') await store.query("UPDATE memberships SET role='viewer' WHERE user_id=$1",[p.userId]);
    if (reason==='aiUse') await store.query("UPDATE memberships SET access_rules='{\"aiUse\":false}' WHERE user_id=$1",[p.userId]);
    if (reason==='abandoned') await store.query("UPDATE copilot_approvals SET lease_until=now() WHERE run_id=$1",[p.runId]);
    let count=0;
    const run=async () => {count++; if (reason==='exception') throw new Error('interrupted'); return {ok:false};};
    if (reason==='failed') await first.execute(p,undefined,run);
    else await assert.rejects(first.execute(p,undefined,run));
    await first.stop(p);
    assert.equal((await receipt())?.execution,reason==='exception'?'uncertain':reason==='failed'?'failed':'stopped');
    await assert.rejects(first.execute(p,undefined,run));
    assert.equal(count,['exception','failed'].includes(reason)?1:0);
  }
});
