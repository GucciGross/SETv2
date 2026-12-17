const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const ts = require('typescript');

function fixture(dev, env={}) {
  const calls=[];
  const source=readFileSync(require.resolve('../servers.ts'),'utf8');
  const {outputText}=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
  const exports={};
  const request=async (url,options)=>{
    calls.push(url);
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    const edition=url.startsWith('https://cloud.example.test/')?'cloud':'self-hosted';
    return Response.json({version:'test',registrationOpen:false,deployment:{edition},phoneFixture:dev});
  };
  const mock=id=>id==='./demo'?{go:dev}:{__esModule:true,default:{expoConfig:{hostUri:'192.168.2.13:8097'}}};
  Function('exports','require','__DEV__','process','fetch',outputText)(exports,mock,dev,{env},request);
  return {...exports,calls};
}

test('normal installations reject insecure endpoints, embedded credentials and URL paths',()=>{
 const api=fixture(false);
 assert.equal(api.phoneHost,'');
 for(const url of ['http://192.168.2.13:47962','https://test@test.example','https://example.test/login','https://example.test/?query=1'])
  assert.throws(()=>api.serverOrigin(url,false));
});
test('cloud and self-hosted passwords require matching editions',async()=>{
 const cloud='https://cloud.example.test';
 const api=fixture(false,{EXPO_PUBLIC_SET_CLOUD_URL:cloud});
 assert.equal(await api.checkServer(cloud,true),cloud);
 await assert.rejects(api.checkServer(cloud,false));
 await assert.rejects(api.checkServer('https://other.example.test',true));
 assert.equal(api.calls.length,2);
});
test('nearby lookup is restricted to configured endpoints and the Expo test host',async()=>{
 const api=fixture(true,{EXPO_PUBLIC_SET_SERVER_URL:'https://home.example.test'});
 assert.deepEqual(await api.discover(),['http://192.168.2.13:47962','https://home.example.test','https://set.local']);
 assert.throws(()=>api.serverOrigin(api.phoneHost,true));
 assert.throws(()=>api.serverOrigin('http://192.168.2.14:47962',false));
});
