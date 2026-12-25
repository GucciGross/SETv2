import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { one, q } from '../db.js';
import { config } from '../config.js';
import { getRole } from '../lib/http.js';
import { hasGrant } from '../spaces/permissions.js';
import { tx } from '../operations/core.js';
import { authorization, callback, redirectTo } from '../mcp/authorization.js';
import { normalizeMcpScope, pendingGrants, pkceMatches } from '../mcp/oauth.js';
import { digest, hex, origin, record, secret } from './shared.js';

type Request = {
  space: string;
  route: string;
  client: string;
  label: string;
  redirect: string;
  state: string;
  challenge: string;
  scope: string;
};
const requests = pendingGrants<Request>();
const codes = pendingGrants<Request & { device: string }>();
const error = (error: string) => ({ status: 400, data: { error } });
const ok = (data: unknown) => ({ status: 200, data });
const registration = z.object({
  client_name: z.string().trim().min(1).max(64).default('MCP client'),
  redirect_uris: z.array(callback).min(1).max(10),
});
const exchange = z.object({
  grant_type: z.literal('authorization_code'),
  code: hex,
  code_verifier: z.string(),
  redirect_uri: callback,
  client_id: z.string(),
  resource: z.string().optional(),
});

export async function issueDevice(
  space: string,
  user: string,
  version: number,
  label: string,
  kind: 'browser' | 'mcp',
  write: boolean,
  route: string,
) {
  const key = secret(),
    hash = digest(key),
    isMcp = kind === 'mcp',
    client = isMcp ? 'relay-' + randomUUID() : null;
  const issued = await tx(async (db) => {
    const {
      rows: [row],
    } = await db.query('SELECT features FROM relay_settings WHERE space_id=$1 AND route=$2 FOR UPDATE', [
      space,
      route,
    ]);
    if (!row?.features[kind]) return false;
    if (isMcp) {
      await db.query('INSERT INTO mcp_clients(client_id,client_name) VALUES($1,$2)', [client, label]);
      await db.query(
        'INSERT INTO mcp_tokens(user_id,space_id,client_id,scope,token_hash) VALUES($1,$2,$3,$4,$5)',
        [user, space, client, write ? 'mcp:read mcp:write' : 'mcp:read', hash],
      );
    }
    await db.query(
      `INSERT INTO relay_devices(space_id,user_id,version,kind,label,digest,client_id,paired,expires)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+CASE WHEN $8 THEN interval '30 days' ELSE interval '10 minutes' END)`,
      [space, user, version, kind, label, hash, client, isMcp],
    );
    return true;
  });
  if (!issued) return;
  await record(
    space,
    user,
    isMcp ? (write ? 'MCP read/write key issued' : 'MCP read key issued') : 'Browser code issued',
  );
  return key;
}

async function browser(space: string, device: string) {
  const d = await one(
    `SELECT d.user_id,d.version FROM relay_devices d JOIN users u ON u.id=d.user_id AND u.session_version=d.version
    WHERE d.id=$1 AND d.space_id=$2 AND d.kind='browser' AND d.expires>now() AND d.paired`,
    [device, space],
  );
  if (
    !d ||
    !(await hasGrant(space, d.user_id, 'relayBrowser')) ||
    !(await hasGrant(space, d.user_id, 'relayMcp'))
  )
    return;
  const role = await getRole(d.user_id, space, 'mcpUse');
  if (role) return { ...d, role };
}
const consent = z.object({ request: hex, choice: z.enum(['deny', 'read', 'write']).optional() });
export async function consentRequest(space: string, route: string, device: string, body: unknown) {
  const { request, choice } = consent.parse(body);
  const grant = requests.get(request);
  if (!config.mcpEnabled || !grant || grant.space !== space || grant.route !== route)
    return error('invalid_request');
  const member = await browser(space, device);
  if (!member) return error('access_denied');
  const write = member.role !== 'viewer' && grant.scope.includes('mcp:write');
  if (!choice) return ok({ client: grant.label, redirect: grant.redirect, scope: grant.scope, write });
  if (!requests.take(request)) return error('invalid_request');
  if (choice === 'deny') return ok(redirectTo(grant.redirect, grant.state));
  if (choice === 'write' && !write) return error('invalid_scope');
  const code = codes.store({ ...grant, device, scope: choice === 'write' ? grant.scope : 'mcp:read' });
  if (!code) return error('temporarily_unavailable');
  return ok(redirectTo(grant.redirect, grant.state, code));
}

// Public OAuth transport never accepts an ordinary SET session or issues a
// token usable at the direct API. The self-host alone holds the PKCE grants.
export async function oauth(space: string, route: string, op: string, body: unknown) {
  if (!config.mcpEnabled) return error('access_denied');
  const prefix = 'remote-' + route + '-';
  const resource = origin(route) + '/api/mcp';
  if (op === 'register') {
    const parsed = registration.safeParse(body);
    if (!parsed.success) return error('invalid_client_metadata');
    const client_id = prefix + randomUUID();
    await q('INSERT INTO mcp_clients(client_id,client_name,redirect_uris) VALUES($1,$2,$3)', [
      client_id,
      parsed.data.client_name,
      JSON.stringify(parsed.data.redirect_uris),
    ]);
    return {
      status: 201,
      data: {
        ...parsed.data,
        client_id,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code'],
        response_types: ['code'],
      },
    };
  }
  if (op === 'authorize') {
    const parsed = authorization.safeParse(body);
    if (!parsed.success) return error('invalid_request');
    const a = parsed.data;
    if (a.resource !== undefined && a.resource !== resource) return error('invalid_target');
    const scope = normalizeMcpScope(a.scope ?? 'mcp:read mcp:write');
    if (!scope || scope.includes('mcp:drafts') || scope.includes('mcp:reply')) return error('invalid_scope');
    const client =
      a.client_id.startsWith(prefix) &&
      (await one('SELECT client_name FROM mcp_clients WHERE client_id=$1 AND redirect_uris ? $2', [
        a.client_id,
        a.redirect_uri,
      ]));
    if (!client) return error('invalid_client');
    const request = requests.store({
      space,
      route,
      scope,
      client: a.client_id,
      label: client.client_name,
      challenge: a.code_challenge,
      redirect: a.redirect_uri,
      state: a.state,
    });
    return request ? ok({ request }) : error('temporarily_unavailable');
  }
  if (op === 'revoke') {
    const key = hex.safeParse((body as any)?.token);
    if (key.success)
      await q("DELETE FROM relay_devices WHERE space_id=$1 AND digest=$2 AND kind='mcp'", [
        space,
        digest(key.data),
      ]);
    return ok({});
  }
  if (op !== 'token') return error('invalid_request');
  const parsed = exchange.safeParse(body);
  if (!parsed.success) return error('invalid_request');
  const a = parsed.data;
  const grant = codes.take(a.code);
  if (
    !grant ||
    grant.space !== space ||
    grant.route !== route ||
    grant.client !== a.client_id ||
    grant.redirect !== a.redirect_uri ||
    (a.resource !== undefined && a.resource !== resource) ||
    !pkceMatches(grant.challenge, a.code_verifier)
  )
    return error('invalid_grant');
  const member = await browser(space, grant.device);
  const write = grant.scope.includes('mcp:write');
  if (!member || (write && member.role === 'viewer')) return error('access_denied');
  const key = await issueDevice(space, member.user_id, member.version, grant.label, 'mcp', write, route);
  return key
    ? ok({ access_token: key, scope: grant.scope, token_type: 'Bearer', expires_in: 2592000 })
    : error('invalid_grant');
}
