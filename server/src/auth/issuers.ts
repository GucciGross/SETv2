import { createHash, randomBytes } from 'node:crypto';
import { createLocalJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';
import { config } from '../config.js';
import { previewEnabled } from './preview.js';

export type Issuer = typeof config.oidc & {id:'primary'|'secondary'};
export const random = () => randomBytes(32).toString('base64url');
export const digest = (value:string) => createHash('sha256').update(value).digest('base64url');
const https = z.string().url().refine(s=>{
  try {const u=new URL(s);return u.protocol==='https:' && !u.username && !u.password && !u.hash;}
  catch {return false;}
});

export function issuers() {
  if (previewEnabled()) return [];
  const entries:Issuer[]=[{...config.oidc,id:'primary'},{...config.oidcSecondary,id:'secondary'}];
  const configured=entries.filter(p=>p.clientId && p.clientSecret && https.safeParse(p.issuer).success &&
    !new URL(p.issuer).search && (new URL(p.issuer).hostname==='slack.com'
      ? p.issuer==='https://slack.com' && !!p.slackTeamId : !p.slackTeamId));
  return configured.filter((p,i)=>configured.findIndex(v=>v.issuer===p.issuer)===i);
}

export const origin = () => config.appUrl.replace(/\/+$/,'');
export const callback = (p:Issuer) => origin()+'/api/auth/oidc/callback'+(p.id==='secondary'?'/secondary':'');
const discovery=z.object({
  issuer:https, authorization_endpoint:https, token_endpoint:https, userinfo_endpoint:https, jwks_uri:https,
  token_endpoint_auth_methods_supported:z.array(z.string()).optional(),
});

export class SignInError extends Error {}
async function read(url:string, init:RequestInit={}) {
  const result=await fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(10_000)});
  if (!result.ok) throw new SignInError('provider_unavailable');
  return result.json();
}

async function discover(p:Issuer) {
  const doc=discovery.parse(await read(p.issuer+'/.well-known/openid-configuration'));
  if (doc.issuer!==p.issuer) throw new SignInError('wrong_issuer');
  return doc;
}

export async function authorization(p:Issuer,state:string,verifier:string,nonce:string) {
  const doc=await discover(p);
  const url=new URL(doc.authorization_endpoint);
  for (const [key,value] of Object.entries({
    client_id:p.clientId,redirect_uri:callback(p),response_type:'code',scope:'openid email profile',
    nonce,state,code_challenge:digest(verifier),code_challenge_method:'S256',
  })) url.searchParams.set(key,value);
  if (p.slackTeamId) url.searchParams.set('team',p.slackTeamId);
  return url.href;
}

export async function exchange(p:Issuer,code:string,verifier:string,nonce:string) {
  const doc=await discover(p);
  const body=new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:callback(p),code_verifier:verifier});
  const headers:Record<string,string>={'content-type':'application/x-www-form-urlencoded'};
  if (doc.token_endpoint_auth_methods_supported?.includes('client_secret_post')) {
    body.set('client_id',p.clientId);
    body.set('client_secret',p.clientSecret);
  } else {
    const encode=(s:string)=>new URLSearchParams({x:s}).toString().slice(2);
    headers.authorization='Basic '+Buffer.from(encode(p.clientId)+':'+encode(p.clientSecret)).toString('base64');
  }
  const tokens=z.object({id_token:z.string(),access_token:z.string().min(1)}).parse(
    await read(doc.token_endpoint,{method:'POST',headers,body}));
  const keys=createLocalJWKSet(await read(doc.jwks_uri));
  const {payload}=await jwtVerify(tokens.id_token,keys,{
    issuer:p.issuer,audience:p.clientId,algorithms:['RS256','ES256'],requiredClaims:['sub','exp','iat','nonce'],
    maxTokenAge:'10m',clockTolerance:10,
  });
  if (payload.nonce!==nonce || !payload.sub || payload.sub.length>255 ||
    ((payload.azp!==undefined || (Array.isArray(payload.aud) && payload.aud.length>1)) && payload.azp!==p.clientId))
    throw new SignInError('invalid_identity');
  const profile=await read(doc.userinfo_endpoint,{headers:{authorization:'Bearer '+tokens.access_token}});
  if (profile.sub!==payload.sub) throw new SignInError('invalid_identity');
  if (p.slackTeamId && (profile.ok!==true || profile['https://slack.com/team_id']!==p.slackTeamId))
    throw new SignInError('slack_workspace_denied');
  const email=z.string().trim().email().max(254).safeParse(profile.email);
  if (!email.success || profile.email_verified!==true) throw new SignInError('unverified_email');
  return {subject:payload.sub,email:email.data.toLowerCase(),
    name:(typeof profile.name==='string' && profile.name.trim() || email.data.split('@')[0]).slice(0,120)};
}
