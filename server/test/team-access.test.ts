import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { oidcRoutes, oidcEnabled } from '../src/auth/oidc.js';
import { spaceRoutes } from '../src/spaces/routes.js';

test('team role checks reject demotion, non-owners and missing targets, with silent retries', async t => {
  const app = Fastify();
  t.after(() => app.close());
  await spaceRoutes(app);
  const id = crypto.randomUUID(), space = crypto.randomUUID(), target = crypto.randomUUID();
  const token = signToken({ id, name: 'Owner', email: 'owner@example.invalid' });
  let role = 'viewer', state = 'protected', events = 0;
  t.mock.method(pool, 'query', (async (sql: string, args: string[]) => {
    if (sql.includes('INSERT INTO activities')) { events++; return { rows: [] }; }
    if (sql.includes('WITH target')) {
      assert.deepEqual(args, [space, target, 'editor', id]);
      assert.match(sql, /s.owner_id = m.user_id/);
      assert.match(sql, /NOT t.protected AND t.role <> /);
      return { rows: state === 'absent' ? [] : [{ protected: state === 'protected', changed: state === 'change' }] };
    }
    return { rows: [{ role }] };
  }) as any);
  const patch = async () => (await app.inject({ method: 'PATCH', url: '/spaces/' + space + '/members/' + target,
    headers: { authorization: 'Bearer ' + token }, payload: { role: 'editor' } })).statusCode;
  assert.equal(await patch(), 403);
  role = 'editor';
  assert.equal(await patch(), 403);
  role = 'owner';
  assert.equal(await patch(), 409);
  state = 'absent';
  assert.equal(await patch(), 404);
  state = 'change';
  assert.equal(await patch(), 200);
  state = 'retry';
  assert.equal(await patch(), 200);
  assert.equal(events, 1);
});

test('Slack team, signed identity and explicit links precede sign-in even with matching emails',async t=>{
  const { PGlite }=await import('@electric-sql/pglite');
  const { readFileSync }=await import('node:fs');
  const { generateKeyPair, SignJWT, exportJWK }=await import('jose');
  const {publicKey,privateKey}=await generateKeyPair('RS256');
  const jwk=await exportJWK(publicKey);
  const db=new PGlite();
  const app=Fastify(), original={...config.oidc}, open=config.registrationOpen;
  t.after(async()=>{config.oidc=original;config.registrationOpen=open;await app.close();await db.close();});
  await db.exec(`CREATE TABLE users (id uuid PRIMARY KEY, email text, name text, session_version integer);
    CREATE TABLE auth_rate_limits(key text PRIMARY KEY,hits int,expires_at timestamptz);
    ${readFileSync("sql/158_oidc_identities.sql","utf8")}`);
  const execute=async(sql:string,args:any[])=>{
    const result=await db.query(sql,args);
    return {...result,rowCount:result.rows.length || result.affectedRows};
  };
  t.mock.method(pool,'query',execute as any);
  t.mock.method(pool,'connect',(async()=>({query:execute,release(){}})) as any);
  const issuer='https://slack.com';
  Object.assign(config.oidc,{issuer,clientId:'fixture',clientSecret:'fixture',slackTeamId:''});
  assert.equal(oidcEnabled(),false);
  config.oidc.slackTeamId='T123';
  config.registrationOpen=false;
  await oidcRoutes(app);
  let team='T456',verified=true,nonce='',sub='U123',wrongNonce=false;
  t.mock.method(globalThis,'fetch',async(url:string)=>{
    if (url.endsWith('openid-configuration')) return Response.json({issuer,
      authorization_endpoint:issuer+'/openid/connect/authorize',token_endpoint:issuer+'/token',
      userinfo_endpoint:issuer+'/info',jwks_uri:issuer+'/keys'});
    if (url.endsWith('/keys')) return Response.json({keys:[jwk]});
    if (url.endsWith('/token')) return Response.json({access_token:'fixture',id_token:await new SignJWT({nonce:wrongNonce?'wrong':nonce})
      .setProtectedHeader({alg:'RS256'}).setSubject('U123').setIssuer(issuer).setAudience('fixture')
      .setIssuedAt().setExpirationTime('2m').sign(privateKey)});
    return Response.json({ok:true,sub,'https://slack.com/team_id':team,email:'test@example.invalid',email_verified:verified});
  });
  async function signIn() {
    const login=await app.inject('/auth/oidc/login');
    const params=new URL(login.headers.location!).searchParams;
    assert.equal(params.get('team'),'T123');
    nonce=params.get('nonce')!;
    const request={url:'/auth/oidc/callback?code=fixture&state='+params.get('state'),
      cookies:{set_oidc_state:login.cookies[0].value}};
    const response=await app.inject(request);
    assert.match((await app.inject(request)).headers.location!,/invalid_state/);
    return response;
  }
  assert.match((await signIn()).headers.location!,/slack_workspace_denied/);
  team='T123';verified=false;
  assert.match((await signIn()).headers.location!,/unverified_email/);
  verified=true;wrongNonce=true;
  assert.match((await signIn()).headers.location!,/invalid_identity/);
  wrongNonce=false;sub='U456';
  assert.match((await signIn()).headers.location!,/invalid_identity/);
  sub='U123';
  assert.match((await signIn()).headers.location!,/registration_closed/);
  const env=process.env;
  process.env={...env,SET_DEPLOYMENT_MODE:'cloud',REGISTRATION_OPEN:'1'};
  t.after(()=>{process.env=env;});
  config.registrationOpen=true; // A stale operator setting cannot enable hosted SSO provisioning.
  assert.match((await signIn()).headers.location!,/registration_closed/);
  const user=crypto.randomUUID();
  await db.query("INSERT INTO users VALUES($1,'test@example.invalid','Test',4)",[user]);
  assert.match((await signIn()).headers.location!,/link_required/);
  await db.query("INSERT INTO oidc_identities(issuer,subject,email,user_id) VALUES($1,'U123','test@example.invalid',$2)",[issuer,user]);
  const login=await signIn();
  assert.match(login.headers.location!,/oidc=complete/);
  const finish={method:'POST' as const,url:'/auth/oidc/finish',headers:{'x-set-login':'oidc'},cookies:{set_oidc_state:login.cookies.at(-1)!.value}};
  const response=await app.inject(finish);
  assert.equal(response.statusCode,200);
  const {readSession}=await import('../src/auth/session.js');
  assert.equal(readSession(response.json().token)?.version,4);
  assert.equal((await app.inject(finish)).statusCode,401);
});
