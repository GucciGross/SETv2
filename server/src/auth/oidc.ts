import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { one, pool, q } from '../db.js';
import { config } from '../config.js';
import { signToken } from '../lib/tokens.js';
import { delegatedUser } from '../lib/delegation.js';
import { mcpActor } from '../mcp/actor.js';
import { requireSpace } from '../lib/http.js';
import { createPersonalSpace } from './routes.js';
import { currentCompany } from '../billing/enterpriseHost.js';
import { authRateLimited } from './rate-limit.js';
import { presentedSession, sessionActive, readSession, type SessionIdentity } from './session.js';
import { authorization, digest, exchange, issuers, origin, random, SignInError, type Issuer } from './issuers.js';

export const oidcEnabled = () => issuers().length>0;
export function oidcOptions() {
  if (currentCompany()) return {enabled:false,name:'SSO',providers:[]};
  const providers=issuers().map(({id,displayName})=>({id,name:displayName}));
  return {enabled:!!providers.length,name:providers[0]?.name ?? 'SSO',providers};
}

const cookieName='set_oidc_state';
const cookie=(value:string,seconds=600)=>cookieName+'='+value+'; HttpOnly; Max-Age='+seconds+
  '; Path=/api/auth/oidc; SameSite=Lax'+(origin().startsWith('https:')?'; Secure':'');
const verifier=(req:FastifyRequest)=>(req.headers.cookie ?? '').split(/;\s*/)
  .find(v=>v.startsWith(cookieName+'='))?.slice(cookieName.length+1);
const secure=(reply:FastifyReply)=>reply.header('Cache-Control','no-store').header('Referrer-Policy','no-referrer');

async function atomic<T>(fn:(db:PoolClient)=>Promise<T>) {
  const db=await pool.connect();
  try {
    await db.query('BEGIN');
    const result=await fn(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}

async function personal(req:FastifyRequest,reply:FastifyReply) {
  secure(reply);
  const session=presentedSession(req);
  if (!session || !req.headers.authorization?.startsWith('Bearer ') || delegatedUser(req) || mcpActor.getStore() ||
    !await sessionActive(session)) {
    reply.code(403).send({error:'Sign in personally to manage sign-in methods.'});
    return;
  }
  return session;
}

async function start(req:FastifyRequest,reply:FastifyReply,id:string,link?:{session:SessionIdentity;spaceId:string}) {
  secure(reply);
  const p=issuers().find(v=>v.id===id);
  if (!p) return reply.code(404).send({error:'Sign-in provider unavailable.'});
  if (await authRateLimited('oidc-start',req.ip,30)) return reply.code(429).send({error:'Wait a minute before retrying.'});
  const state=random(), browser=random(), nonce=random();
  let url:string;
  try { url=await authorization(p,state,browser,nonce); }
  catch {return reply.code(502).send({error:'Sign-in provider unavailable.'});}
  await q('DELETE FROM oidc_flows WHERE expires_at<=now()');
  await q('DELETE FROM oidc_signins WHERE expires_at<=now()');
  await q(`INSERT INTO oidc_flows(state_hash,browser_hash,nonce,provider,issuer,client_id,stage,user_id,session_id,session_version,space_id)
    VALUES ($1,$2,$3,$4,$5,$6,'started',$7,$8,$9,$10)`,
    [digest(state),digest(browser),nonce,p.id,p.issuer,p.clientId,link?.session.userId,link?.session.sessionId,link?.session.version,link?.spaceId]);
  reply.header('Set-Cookie',cookie(browser));
  return link?{url}:reply.redirect(url);
}

// A second callback for the same code cannot attach to a different session.
// No issuer tokens, login credentials or SET bearer go in the redirect URL.
async function complete(req:FastifyRequest,reply:FastifyReply,id:Issuer['id']) {
  secure(reply);
  const p=issuers().find(v=>v.id===id);
  const input=z.object({code:z.string().min(1).max(8192),state:z.string().length(43),iss:z.string().optional()}).safeParse(req.query);
  const browser=verifier(req);
  let dest=origin()+'/login?';
  const fail=(reason:string)=>reply.redirect(dest+'sso_error='+encodeURIComponent(reason));
  if (!p || !input.success || !browser || (input.data.iss && input.data.iss!==p.issuer)) return fail('invalid_state');
  const flow=await one(`UPDATE oidc_flows SET stage='exchanging' WHERE state_hash=$1 AND browser_hash=$2
    AND issuer=$3 AND client_id=$4 AND provider=$5 AND stage='started' AND expires_at>now() RETURNING *`,
    [digest(input.data.state),digest(browser),p.issuer,p.clientId,p.id]);
  if (!flow) return fail('invalid_state');
  reply.header('Set-Cookie',cookie('',0));
  if (flow.user_id) dest=origin()+'/app/space/'+flow.space_id+'/settings?tab=security&';
  try {
    const profile=await exchange(p,input.data.code,browser,flow.nonce);
    if (flow.user_id) {
      const pending=await one(`UPDATE oidc_flows SET stage='confirm',subject=$2,email=$3,expires_at=now()+interval '5 minutes'
        WHERE id=$1 AND stage='exchanging' AND expires_at>now() RETURNING id`,[flow.id,profile.subject,profile.email]);
      if (!pending) return fail('invalid_state');
      return reply.redirect(dest+'review='+pending.id);
    }

    const handoff=random();
    await atomic(async db=>{
      // Serialize first login for one subject across replicas. A coincident
      // email may block provisioning but can never authorize the caller.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify([p.issuer,profile.subject])]);
      let user=(await db.query(`SELECT u.id,u.session_version FROM oidc_identities i JOIN users u ON u.id=i.user_id
        WHERE i.issuer=$1 AND i.subject=$2 FOR SHARE OF i,u`,[p.issuer,profile.subject])).rows[0];
      if (!user) {
        if ((await db.query('SELECT 1 FROM users WHERE lower(email)=$1',[profile.email])).rowCount)
          throw new SignInError('link_required');
        if (!config.registrationOpen) throw new SignInError('registration_closed');
        user=(await db.query(`INSERT INTO users(email,name,password_hash,onboarding)
          VALUES($1,$2,$3,'{"via":"sso"}') ON CONFLICT(email) DO NOTHING RETURNING id,name,session_version`,
          [profile.email,profile.name,await bcrypt.hash(random(),10)])).rows[0];
        if (!user) throw new SignInError('link_required');
        await createPersonalSpace(user.id,user.name,db);
        await db.query('INSERT INTO oidc_identities(user_id,issuer,subject,email) VALUES($1,$2,$3,$4)',
          [user.id,p.issuer,profile.subject,profile.email]);
      }
      const done=await db.query(`UPDATE oidc_flows SET stage='finish',browser_hash=$2,user_id=$3,session_version=$4,
        subject=$5,expires_at=now()+interval '1 minute' WHERE id=$1 AND stage='exchanging' AND expires_at>now()`,
        [flow.id,digest(handoff),user.id,user.session_version,profile.subject]);
      if (!done.rowCount) throw new SignInError('invalid_state');
    });
    reply.header('Set-Cookie',cookie(handoff,60));
    return reply.redirect(dest+'oidc=complete');
  } catch (err) { return fail(err instanceof SignInError?err.message:'provider_unavailable'); }
}

async function finish(req:FastifyRequest,reply:FastifyReply) {
  secure(reply);
  const browser=verifier(req);
  reply.header('Set-Cookie',cookie('',0));
  if (!browser || !oidcEnabled() || req.headers['x-set-login']!=='oidc') return reply.code(401).send({error:'Sign in again.'});
  const result=await atomic(async db=>{
    const {rows:[flow]}=await db.query(`DELETE FROM oidc_flows WHERE browser_hash=$1 AND stage='finish'
      AND expires_at>now() RETURNING *`,[digest(browser)]);
    if (!flow || !issuers().some(p=>p.issuer===flow.issuer && p.clientId===flow.client_id)) return;
    const {rows:[user]}=await db.query(`SELECT u.id,u.name,u.email,u.session_version,i.id AS identity
      FROM users u JOIN oidc_identities i ON i.user_id=u.id WHERE u.id=$1 AND u.session_version=$2
      AND i.issuer=$3 AND i.subject=$4 FOR SHARE OF i,u`,[flow.user_id,flow.session_version,flow.issuer,flow.subject]);
    if (!user) return;
    const token=signToken({id:user.id,name:user.name,email:user.email,sessionVersion: user.session_version});
    const session=readSession(token)!;
    await db.query('INSERT INTO oidc_signins(session_id,identity_id,expires_at) VALUES($1,$2,$3)',
      [session.sessionId,user.identity,new Date(session.expires*1000)]);
    return {token};
  });
  return result ?? reply.code(401).send({error:'Sign in again.'});
}

async function recent(session:SessionIdentity, db:Pick<PoolClient,'query'>=pool) {
  const {rows:[row]}=await db.query(`SELECT i.id,i.issuer FROM oidc_signins s JOIN oidc_identities i ON i.id=s.identity_id
    WHERE s.session_id=$1 AND i.user_id=$2 AND s.signed_at>now()-interval '5 minutes' AND s.expires_at>now()`,
    [session.sessionId,session.userId]);
  return row && issuers().some(p=>p.issuer===row.issuer) ? row.id as string : null;
}

const proof=z.string().min(8).max(200).optional();
const mutation=z.discriminatedUnion('action',[
  z.object({action:z.literal('decline'),id:z.string().uuid()}).strict(),
  z.object({action:z.literal('link'),id:z.string().uuid(),password:proof}).strict(),
  z.object({action:z.literal('unlink'),id:z.string().uuid(),password:proof}).strict(),
]);

async function manage(req:FastifyRequest,reply:FastifyReply) {
  const session=await personal(req,reply);
  if (!session) return;
  const data=mutation.parse(req.body);
  if (await authRateLimited('identity-change',session.userId,10)) return reply.code(429).send({error:'Wait a minute before retrying.'});
  const id=session.userId;
  const result=await atomic(async db=>{
    const {rows:[user]}=await db.query(`SELECT password_hash FROM users WHERE id=$1 AND session_version=$2
      AND NOT EXISTS (SELECT 1 FROM revoked_sessions WHERE session_id=$3 AND expires_at>now()) FOR UPDATE`,
      [id,session.version,session.sessionId]);
    if (!user) return;
    const {rows:[pending]}=data.action==='unlink'?{rows:[]}:await db.query(`SELECT * FROM oidc_flows
      WHERE id=$1 AND user_id=$2 AND session_id=$3 AND session_version=$4 AND expires_at>now() FOR UPDATE`,
      [data.id,id,session.sessionId,session.version]);
    if (data.action==='decline') {
      if (!pending || !['confirm','declined'].includes(pending.stage)) return;
      await db.query("UPDATE oidc_flows SET stage='declined',subject=NULL,email=NULL WHERE id=$1",[data.id]);
      return {declined:true};
    }
    if (data.action==='link') {
      if (!pending || !['confirm','linked'].includes(pending.stage) ||
        !issuers().some(p=>p.issuer===pending.issuer && p.clientId===pending.client_id)) return;
      if (pending.stage==='linked') {
        const found=await db.query('SELECT id FROM oidc_identities WHERE user_id=$1 AND issuer=$2 AND subject=$3',
          [id,pending.issuer,pending.subject]);
        return found.rows[0];
      }
    }
    const signedIn=await recent(session,db);
    // Require proof of a retained method. A session from the provider being
    // removed is never its own fallback, even for the last workspace owner.
    if ((!signedIn || (data.action==='unlink' && data.id===signedIn)) &&
      !(data.password && await bcrypt.compare(data.password,user.password_hash))) return {needProof:true};
    if (data.action==='unlink') {
      await db.query(`INSERT INTO revoked_sessions(session_id,user_id,expires_at)
        SELECT s.session_id,i.user_id,s.expires_at FROM oidc_signins s JOIN oidc_identities i ON i.id=s.identity_id
        WHERE i.id=$1 AND i.user_id=$2 AND s.expires_at>now() ON CONFLICT DO NOTHING`,[data.id,id]);
      await db.query('DELETE FROM oidc_identities WHERE id=$1 AND user_id=$2',[data.id,id]);
      return {removed:true,signOut:data.id===signedIn || !!(await db.query('SELECT 1 FROM revoked_sessions WHERE session_id=$1',[session.sessionId])).rowCount};
    }
    const {rows:[linked]}=await db.query(`INSERT INTO oidc_identities(user_id,issuer,subject,email)
      VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`,[id,pending.issuer,pending.subject,pending.email]);
    if (!linked) return;
    await db.query("UPDATE oidc_flows SET stage='linked' WHERE id=$1",[pending.id]);
    return linked;
  });
  if (result?.needProof) return reply.code(403).send({error:'Confirm your SET password or sign in again with another linked provider.'});
  return result ?? reply.code(409).send({error:'This identity is already linked or the confirmation expired. Start again.'});
}

export async function oidcRoutes(app:FastifyInstance) {
  app.get('/auth/oidc/enabled',async ()=>oidcOptions());
  app.get('/auth/oidc/login',async (req,reply)=>{
    if (currentCompany()) return reply.code(403).send({error:'Use the main SET address for single sign-on.'});
    const {provider}=z.object({provider:z.enum(['primary','secondary']).default('primary')}).parse(req.query);
    return start(req,reply,provider);
  });
  app.get('/auth/oidc/callback',(req,reply)=>complete(req,reply,'primary'));
  app.get('/auth/oidc/callback/secondary',(req,reply)=>complete(req,reply,'secondary'));
  app.post('/auth/oidc/finish',finish);

  app.get('/auth/identities',async (req,reply)=>{
    const session=await personal(req,reply);
    if (!session) return;
    const linked=await q('SELECT id,issuer,email FROM oidc_identities WHERE user_id=$1 ORDER BY linked_at',[session.userId]);
    const review=z.object({review:z.string().uuid().optional()}).parse(req.query).review;
    const pending=review?await one(`SELECT id,email,issuer FROM oidc_flows WHERE id=$1 AND user_id=$2 AND session_id=$3
      AND session_version=$4 AND stage='confirm' AND expires_at>now()`,[review,session.userId,session.sessionId,session.version]):null;
    return {linked,pending,recent:await recent(session),
      providers:issuers().map(({id,issuer,displayName})=>({id,issuer,name:displayName}))};
  });
  app.post('/auth/identities/start',async (req,reply)=>{
    const session=await personal(req,reply);
    if (!session) return;
    const {provider,spaceId}=z.object({provider:z.enum(['primary','secondary']),spaceId:z.string().uuid()}).strict().parse(req.body);
    if (!await requireSpace(req,reply,spaceId)) return;
    return start(req,reply,provider,{session,spaceId});
  });
  app.post('/auth/identities',manage);
}
