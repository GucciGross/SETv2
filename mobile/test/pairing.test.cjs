const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const crypto=require('node:crypto');
const nacl=require('tweetnacl');
const ts=require('typescript');

async function fixture(){
 const {pairing}=await import('../../scripts/phone-pairing.mjs');
 let pin,closed=0,time=0,key,req;
 const relay=pairing(code=>{pin=code;return ()=>closed++},()=>time);
 const client={};
 const js=ts.transpileModule(readFileSync(require.resolve('../pairCode.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
 const mock=id=>({'expo-crypto':{getRandomBytes:crypto.randomBytes},tweetnacl:nacl,'./servers':{phoneHost:'http://test.invalid'}}[id]);
 const send=async(url,{body})=>{
  req=JSON.parse(body);
  const result=url.endsWith('/start')?relay.start(req.publicKey):relay.finish(req);
  key=result.key;
  return Response.json(result.data??{},{status:result.status});
 };
 Function('exports','require','__DEV__','fetch',js)(client,mock,true,send);
 return {relay,client,get pin(){return pin},get closed(){return closed},get key(){return key},get req(){return req},advance(ms){time+=ms}};
}
test('eight-digit pairing binds a session, dismisses the PC window and rejects replay',async t=>{
 const f=await fixture();t.after(f.relay.close);
 const finish=await f.client.requestCode();
 assert.match(f.pin,/^\d{8}$/);
 await assert.rejects(f.client.requestCode(),/ten seconds/);
 await assert.rejects(finish(f.pin==='00000000'?'11111111':'00000000'),/eight digits/);
 const key=await finish(f.pin);
 assert.equal(key,f.key.toString('hex'));
 assert.equal(f.closed,1);
 assert.equal(f.relay.finish(f.req).status,410);
});
test('expiry, reissue and five bad codes invalidate pending requests',async t=>{
 const f=await fixture();t.after(f.relay.close);
 const first=await f.client.requestCode();
 f.advance(10001);
 const next=await f.client.requestCode();
 await assert.rejects(first(f.pin),/expired/);
 f.advance(120000);
 await assert.rejects(next(f.pin),/expired/);
 const final=await f.client.requestCode();
 for(let i=0;i<5;i++)await assert.rejects(final(f.pin==='00000000'?'11111111':'00000000'));
 await assert.rejects(final(f.pin),/expired/);
 assert.equal(f.closed,3);
});
