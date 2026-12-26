import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { getRole, requireUser } from '../lib/http.js';
import { isCloud } from '../lib/cloud-access.js';
import { tx } from '../operations/core.js';
import { setPickup } from '../operations/pickup.js';
import { human } from './personal.js';
import {
  issuerUrl, storeCode, takeCode, pendingGrants, pkceMatches, issueTokenPair, sha,
  MCP_SCOPES, normalizeMcpScope, scopeIncludes,
} from './oauth.js';

export async function mcpDiscovery(app: FastifyInstance) {
  const resource = async (req: FastifyRequest) => ({
    resource: issuerUrl(req) + '/api/mcp',
    authorization_servers: [issuerUrl(req)],
    scopes_supported: MCP_SCOPES,
  });
  app.get('/.well-known/oauth-protected-resource', resource);
  app.get('/.well-known/oauth-protected-resource/api/mcp', resource);
  app.get('/.well-known/oauth-authorization-server', async (req) => {
    const iss = issuerUrl(req);
    return {
      issuer: iss,
      authorization_endpoint: iss + '/api/oauth/authorize',
      token_endpoint: iss + '/api/oauth/token',
      revocation_endpoint: iss + '/api/oauth/revoke',
      registration_endpoint: iss + '/api/oauth/register',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: MCP_SCOPES,
    };
  });
}

// Only web, loopback and reverse-domain native app callbacks. Enforce this
// again at authorization time, including for registrations made before upgrade.
export const callback = z.string().max(2048).url().refine(value => {
  if (/[\s\\#]/.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+:\/(?!\/)/i.test(value);
});
const challenge = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const permission = z.string().transform(normalizeMcpScope).pipe(z.string());
const requestId = z.string().regex(/^[a-f0-9]{64}$/);
const approval = z.object({ spaceId: z.string().uuid(), scope: permission });
const directApproval = approval.extend({
  clientId: z.string().min(1), redirectUri: callback, codeChallenge: challenge, state: z.string().max(4096).default(''),
});
const decision = z.object({ request: requestId, userId: z.string().uuid() });
const browserDecision = z.discriminatedUnion('action', [
  decision.extend({ action: z.literal('deny') }),
  decision.merge(approval).extend({ action: z.literal('approve'), runInSet: z.literal(true).optional() }),
]);
export const authorization = z.object({
  client_id: z.string().min(1), redirect_uri: callback, response_type: z.literal('code').default('code'),
  code_challenge: challenge, code_challenge_method: z.literal('S256'),
  state: z.string().max(4096).default(''), resource: z.string().optional(), scope: z.string().optional(),
});

function registeredClient(clientId: string, uri: string) {
  return one<{ client_name: string }>(
    'SELECT client_name FROM mcp_clients WHERE client_id = $1 AND redirect_uris ? $2', [clientId, uri]);
}
const assignmentScope = (scope: string) => scopeIncludes(scope, 'mcp:reply') || scopeIncludes(scope, 'mcp:write');
async function canIssue(userId: string, spaceId: string, scope: string, runInSet?: true) {
  const needsAuthor = runInSet || scopeIncludes(scope, 'mcp:drafts') || scopeIncludes(scope, 'mcp:reply');
  if (!needsAuthor && !isCloud()) return true;
  const role = await getRole(userId, spaceId, 'mcpUse');
  return !!role && (!needsAuthor || role === 'editor' || role === 'owner');
}
function invalid(reply: FastifyReply, description: string) {
  return reply.code(400).send({ error: 'invalid_request', error_description: description });
}
export function redirectTo(uri: string, state: string, code?: string) {
  const url = new URL(uri);
  if (code) url.searchParams.set('code', code);
  else url.searchParams.set('error', 'access_denied');
  url.searchParams.set('state', state);
  return { redirect_to: url.toString() };
}

export async function authorizationRoutes(app: FastifyInstance) {
  // The browser carries an opaque request ID. The callback, client, challenge
  // and original scope stay together on the server throughout sign-in.
  const requests = pendingGrants<{
    clientName: string; clientId: string; redirectUri: string; codeChallenge: string; state: string; scope: string;
  }>();
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!config.mcpEnabled && req.url.split('?')[0] !== '/api/oauth/revoke') {
      return reply.code(404).send({ error: 'MCP is disabled on this server' });
    }
  });

  app.post('/oauth/register', { bodyLimit: 32_768 }, async (req, reply) => {
    const body = z
      .object({
        client_name: z.string().trim().min(1).max(120).default('MCP client'),
        redirect_uris: z.array(callback).min(1).max(10),
      })
      .passthrough()
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_client_metadata', error_description: 'Expected a client name and valid callback URIs' });
    const clientId = crypto.randomBytes(16).toString('hex');
    await q(`INSERT INTO mcp_clients (client_id, client_name, redirect_uris) VALUES ($1, $2, $3)`, [
      clientId,
      body.data.client_name,
      JSON.stringify(body.data.redirect_uris),
    ]);
    return {
      client_id: clientId,
      client_name: body.data.client_name,
      redirect_uris: body.data.redirect_uris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      code_challenge_method: 'S256',
    };
  });

  app.get('/oauth/authorize', async (req, reply) => {
    const parsed = authorization.safeParse(req.query);
    if (!parsed.success) return invalid(reply, 'Expected authorization code request with S256 PKCE');
    const { client_id: clientId, redirect_uri: redirectUri, code_challenge: codeChallenge, state, resource, scope } = parsed.data;
    if (resource !== undefined && resource !== issuerUrl(req) + '/api/mcp') {
      return reply.code(400).send({ error: 'invalid_target' });
    }
    // With no scope, offer the narrower reply option alongside ordinary writes.
    // Explicit scopes are binding. Private drafts always need a separate request.
    const requested = normalizeMcpScope(scope ?? 'mcp:read mcp:reply mcp:write');
    if (!requested) return reply.code(400).send({ error: 'invalid_scope' });
    const client = await registeredClient(clientId, redirectUri);
    if (!client) return invalid(reply, 'Unknown client or unregistered redirect_uri');
    const id = requests.store({
      clientId, clientName: client.client_name, redirectUri, codeChallenge, state, scope: requested,
    });
    if (!id) return reply.code(503).send({ error: 'temporarily_unavailable' });
    return reply.redirect('/oauth/consent?request=' + id);
  });

  app.get('/oauth/consent', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const request = requests.get((req.query as { request: string }).request);
    if (!request) return invalid(reply, 'Unknown or expired authorization request');
    const { clientName, redirectUri, scope } = request;
    return {
      clientName, redirectUri, userId: user.id, email: user.email,
      canReply: scopeIncludes(scope, 'mcp:reply'),
      ...(assignmentScope(scope) && human(req) && { canRunInSet: true }),
      canWrite: scopeIncludes(scope, 'mcp:write'), canDrafts: scopeIncludes(scope, 'mcp:drafts'),
    };
  });

  app.post('/oauth/consent', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    let grant: z.infer<typeof directApproval>;
    let runInSet: true | undefined;
    if (req.body && typeof req.body === 'object' && 'request' in req.body) {
      const parsed = browserDecision.safeParse(req.body);
      if (!parsed.success) return invalid(reply, 'Invalid decision');
      const body = parsed.data;
      if (body.userId !== user.id) return reply.code(403).send({ error: 'Account changed. Reload to review access.' });
      const request = requests.get(body.request);
      if (!request) return invalid(reply, 'Unknown or expired authorization request');
      if (body.action === 'deny') {
        requests.take(body.request);
        return redirectTo(request.redirectUri, request.state);
      }
      if (!scopeIncludes(request.scope, body.scope) || (body.runInSet && !assignmentScope(body.scope)))
        return reply.code(400).send({ error: 'invalid_scope' });
      if (body.runInSet && !human(req)) return reply.code(403).send({ error: 'Use a personal session.' });
      const role = await getRole(user.id, body.spaceId, 'mcpUse');
      if (!role || (role === 'viewer' && body.scope !== 'mcp:read')) return reply.code(403).send({ error: 'Insufficient workspace access' });
      // Consume only after validation, checking again after the async role lookup.
      if (!requests.take(body.request)) return invalid(reply, 'Unknown or expired authorization request');
      runInSet = body.runInSet;
      grant = { ...request, ...body };
    } else {
      // Existing authenticated API callers submit a complete grant directly.
      if (req.body && typeof req.body === 'object' && 'runInSet' in req.body)
        return invalid(reply, 'Choose Run in SET on the access screen.');
      const parsed = directApproval.safeParse(req.body);
      if (!parsed.success) return invalid(reply, 'Invalid consent request');
      grant = parsed.data;
      const role = await getRole(user.id, grant.spaceId, 'mcpUse');
      if (!role || (role === 'viewer' && (scopeIncludes(grant.scope, 'mcp:drafts') || scopeIncludes(grant.scope, 'mcp:reply')))) {
        return reply.code(403).send({ error: 'Insufficient workspace access' });
      }
      if (!(await registeredClient(grant.clientId, grant.redirectUri))) return invalid(reply, 'Unknown client or redirect_uri');
    }
    const code = storeCode(user.id, grant.spaceId, grant.clientId, grant.scope, grant.codeChallenge, grant.redirectUri, runInSet);
    if (!code) return reply.code(503).send({ error: 'temporarily_unavailable' });
    return redirectTo(grant.redirectUri, grant.state, code);
  });

  await app.register(tokenRoutes);
}

// Limit form parsing to the two OAuth back-channel endpoints. Keep JSON for
// existing API clients. Reject repeated keys rather than silently picking one.
async function tokenRoutes(app: FastifyInstance) {
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 16_384 }, (_req, text, done) => {
    const form = new URLSearchParams(String(text));
    if (new Set(form.keys()).size !== form.size) {
      return done(Object.assign(new Error('Repeated OAuth parameter'), { statusCode: 400 }));
    }
    done(null, Object.fromEntries(form));
  });

  app.post('/oauth/token', async (req, reply) => {
    const b = req.body as Record<string, string> | null;
    if (b?.resource !== undefined && b.resource !== issuerUrl(req) + '/api/mcp') {
      return reply.code(400).send({ error: 'invalid_target' });
    }
    if (b?.grant_type === 'authorization_code') {
      const rec = takeCode(String(b.code ?? ''));
      if (!rec) return reply.code(400).send({ error: 'invalid_grant', error_description: 'Authorization code is invalid or expired' });
      if (b.client_id !== undefined && b.client_id !== rec.clientId) {
        return reply.code(400).send({ error: 'invalid_grant' });
      }
      if (!b.redirect_uri || b.redirect_uri !== rec.redirectUri) {
        return reply.code(400).send({ error: 'invalid_grant', error_description: 'redirect_uri mismatch' });
      }
      if (!pkceMatches(rec.challenge, String(b.code_verifier ?? ''))) {
        return reply.code(400).send({ error: 'invalid_grant', error_description: 'PKCE verification failed' });
      }
      if (!await canIssue(rec.userId, rec.spaceId, rec.scope, rec.runInSet)) return reply.code(400).send({ error: 'invalid_grant' });
      // Only the member's browser choice travels with this single-use code.
      // A client cannot request pickup, attach a provider or turn it back on
      // during refresh. A failed exchange leaves no background installation.
      if (rec.runInSet) return tx(async db => {
        const pair = await issueTokenPair(rec.userId, rec.spaceId, rec.clientId, rec.scope, undefined, db);
        await setPickup(rec.spaceId, rec.userId, pair.installation_id, { enabled: true, mode: 'set', previous: null }, db);
        return pair;
      });
      return issueTokenPair(rec.userId, rec.spaceId, rec.clientId, rec.scope);
    }
    if (b?.grant_type === 'refresh_token') {
      let claims: any = null;
      try {
        claims = jwt.verify(String(b.refresh_token ?? ''), config.jwtSecret);
      } catch {
        return reply.code(400).send({ error: 'invalid_grant', error_description: 'Refresh token is invalid or expired' });
      }
      if (claims.typ !== 'refresh' || (b.client_id !== undefined && b.client_id !== claims.client_id)) return reply.code(400).send({ error: 'invalid_grant' });
      const scope = permission.safeParse(b.scope ?? claims.scope);
      if (!scope.success || !scopeIncludes(claims.scope, scope.data)) return reply.code(400).send({ error: 'invalid_scope' });
      if (!await canIssue(claims.sub, claims.space, scope.data)) return reply.code(400).send({ error: 'invalid_grant' });
      try {
        return await issueTokenPair(claims.sub, claims.space, claims.client_id, scope.data, b.refresh_token);
      } catch (error) {
        if ((error as {code?:string}).code !== 'invalid_grant') throw error;
        return reply.code(400).send({ error: 'invalid_grant', error_description: 'Token revoked' });
      }
    }
    return reply.code(400).send({ error: 'unsupported_grant_type' });
  });

  app.post('/oauth/revoke', async (req, reply) => {
    const b = req.body as any;
    if (typeof b?.token === 'string') {
      await q(`UPDATE mcp_tokens SET status = 'revoked' WHERE token_hash = $1 OR refresh_hash = $1`, [sha(b.token)]);
    }
    reply.status(200);
    return {};
  });
}
