// Copy this fixture into the disposable server's /app. No live integrations.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { agentRoutes } from './dist/agents/routes.js';
import { approvalGates } from './dist/agents/approvals.js';
import { runAgentLoop } from './dist/agents/engine.js';
import { getTool } from './dist/agents/tools.js';
import { codexSessions } from './dist/codex/service.js';
import { signToken } from './dist/lib/tokens.js';
import { config } from './dist/config.js';
import { one, q, pool } from './dist/db.js';

assert.equal(process.env.SET_DISPOSABLE_TEST,'1');
assert.equal(new URL(config.databaseUrl).hostname,'db');
assert.ok(!config.bootstrapLlm.baseUrl);
assert.notEqual(process.env.SET_DEPLOYMENT_MODE,'cloud');
const app = Fastify({logger:false});
await app.register(agentRoutes);
const base = await app.listen({host:'127.0.0.1',port:0});
const next = async source => (await once(source,'message',{signal:AbortSignal.timeout(15_000)}))[0];

async function worker() {
  const initial = next(process);
  process.send({base});
  const {userId,spaceId,scenario,title} = await initial;
  let step=0;
  // Only the model transport is simulated. Exercise the production engine, SQL,
  // tool registry, permission checks, draft insert and Fastify decision routes.
  codexSessions.acquire=async () => ({
    signal: new AbortController().signal,
    complete: async () => step++ ? {content:'Finished',tool_calls:[]} : {content:null,tool_calls:[
      {id:'model-id',type:'function',function:{name:'h5p_create_draft',arguments:JSON.stringify({title})}}
    ]},
    close: async () => {},
  });
  const execute = approvalGates.execute.bind(approvalGates);
  approvalGates.execute = async (...args) => {
    if (scenario==='revoked' || scenario==='unclaimed') {
      const release = next(process);
      process.send('before-claim');
      await release;
    }
    return execute(...args);
  };
  const tool = getTool('h5p_create_draft'), save = tool.run.bind(tool);
  tool.run = async (...args) => {
    if (scenario==='before-save') { process.send('claimed'); await next(process); }
    const result=await save(...args);
    assert.ok(result.ok);
    if (scenario==='after-save') { process.send('committed'); await next(process); }
    return result;
  };
  await runAgentLoop({spaceId,userId,source:'guide',message:'Synthetic private lesson',requireApprovals:true,
    emit(type,payload) {
      if (type==='CUSTOM' && payload.subtype==='approval_request') process.send({runId:payload.runId,callId:payload.callId});
      if (type==='RUN_ERROR') throw Error('Unexpected engine error');
    }});
  process.send('done');
  await next(process); // Keep this replica serving receipts until the parent stops it.
}

async function trial() {
  const user={id:randomUUID(),name:'Fictional author',email:randomUUID()+'@example.invalid'};
  const spaceId=randomUUID();
  await q("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'disabled')",[user.id,user.email,user.name]);
  await q("INSERT INTO spaces(id,owner_id,name) VALUES($1,$2,'Synthetic approvals')",[spaceId,user.id]);
  await q("INSERT INTO memberships(user_id,space_id,role) VALUES($1,$2,'editor')",[user.id,spaceId]);
  const headers={authorization:'Bearer '+signToken(user),'content-type':'application/json'};
  for (const scenario of ['succeeded','denied','expired','revoked','unclaimed','before-save','after-save']) {
    const child=fork(import.meta.filename,[],{stdio:['ignore','ignore','inherit','ipc']});
    const stop=async () => {
      if (child.exitCode!==null || child.signalCode!==null) return;
      const exited=once(child,'exit');
      child.kill('SIGKILL');
      await exited;
    };
    try {
      const {base: replica}=await next(child);
      const title='Training '+scenario;
      const proposal=next(child);
      child.send({userId:user.id,spaceId,scenario,title});
      const {runId,callId}=await proposal;
      const url='/agent/runs/'+runId;
      const read=async host=>(await fetch(host+url+'/approvals/'+callId,{headers})).json();
      const decide=async (host,decision='approve',expected=200) => {
        const res=await fetch(host+url+'/approve',{headers,method:'POST',body:JSON.stringify({callId,decision})});
        assert.equal(res.status,expected);
        return res.json();
      };
      assert.equal((await read(base)).status,'pending');
      const progress=next(child);
      if (scenario==='expired') {
        await q('UPDATE copilot_approvals SET expires_at=clock_timestamp() WHERE run_id=$1',[runId]);
        await decide(base,'approve',409);
        assert.equal(await progress,'done');
      } else if (scenario==='denied') {
        assert.equal((await decide(base,'reject')).status,'rejected');
        assert.equal(await progress,'done');
        assert.equal((await decide(replica,'reject')).status,'rejected');
        await decide(base,'approve',409);
      } else {
        assert.equal((await decide(base)).status,'approved');
        const retry=await Promise.all([decide(base),decide(replica)]);
        assert.ok(retry.every(r=>r.status==='approved'));
        await decide(replica,'reject',409);
        const state=await progress;
        if (scenario==='revoked') {
          assert.equal(state,'before-claim');
          await q("UPDATE memberships SET role='viewer' WHERE space_id=$1 AND user_id=$2",[spaceId,user.id]);
          const done=next(child);
          child.send('resume');
          assert.equal(await done,'done');
          await decide(base,'approve',403);
          await q("UPDATE memberships SET role='editor' WHERE space_id=$1 AND user_id=$2",[spaceId,user.id]);
        } else if (scenario==='succeeded') {
          assert.equal(state,'done');
          assert.equal((await decide(replica)).execution,'succeeded');
        } else {
          assert.equal(state,{'unclaimed':'before-claim','before-save':'claimed','after-save':'committed'}[scenario]);
          await stop();
          // Advance just our synthetic worker's lease, never the system clock.
          await q('UPDATE copilot_approvals SET lease_until=clock_timestamp() WHERE run_id=$1',[runId]);
          const expected=scenario==='unclaimed'?'stopped':'uncertain';
          assert.equal((await decide(base)).execution,expected);
          assert.equal((await decide(base)).execution,expected);
        }
      }
      await stop();
      const receipt=await read(base);
      assert.equal(receipt.status,scenario==='denied'?'rejected':scenario==='expired'?'expired':'approved');
      const saves=Number((await one('SELECT count(*) FROM h5p_activities WHERE space_id=$1 AND title=$2',[spaceId,title])).count);
      assert.equal(saves,['after-save','succeeded'].includes(scenario)?1:0);
      assert.equal(receipt.execution,scenario==='succeeded'?'succeeded':scenario.endsWith('-save')?'uncertain':'stopped');
      console.log('PASS',scenario.padEnd(12),receipt.status.padEnd(10),receipt.execution.padEnd(11),'drafts',saves);
    } finally { await stop(); }
  }
  const receipts=await (await fetch(base+'/spaces/'+spaceId+'/agent/receipts',{headers})).json();
  assert.equal(receipts.receipts.length,7);
  assert.ok(receipts.receipts.every(r=>!('args' in r) && !('proposal_hash' in r)));
  console.log('PASS 7 durable receipts, no arguments, no automatic retries');
}

try { await (process.send ? worker() : trial()); }
finally { await app.close(); await pool.end(); }
