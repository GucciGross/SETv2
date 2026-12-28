type Env = Record<string, string | undefined>;
const reserved = new Set([
  'admin', 'api', 'app', 'auth', 'billing', 'cdn', 'cloud', 'connect', 'dev', 'docs', 'enterprise',
  'gateway', 'help', 'login', 'mail', 'mcp', 'preview', 'relay', 'smtp', 'staging', 'static', 'status',
  'support', 'test', 'web', 'www',
]);

export function enterpriseConfig(env: Env = process.env) {
  const domain = env.SET_ENTERPRISE_DOMAIN?.trim().toLowerCase() || '';
  const operators = (env.SET_ENTERPRISE_OPERATOR_IDS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  if (operators.some(id => !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(id))) {
    throw Error('SET_ENTERPRISE_OPERATOR_IDS must list SET user UUIDs.');
  }
  if (operators.length && !domain) throw Error('Set SET_ENTERPRISE_DOMAIN before enabling enterprise provisioning.');
  if (domain && (domain.length > 212 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)
    || domain === env.SET_RELAY_DOMAIN?.toLowerCase())) {
    throw Error('SET_ENTERPRISE_DOMAIN needs a DNS domain separate from the Relay wildcard.');
  }
  return { domain, operators };
}

export function validCompanySlug(slug: string, env: Env = process.env) {
  if (!/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/.test(slug) || slug.startsWith('xn--') || reserved.has(slug)) return false;
  const address = slug + '.' + enterpriseConfig(env).domain;
  return address !== env.SET_RELAY_DOMAIN?.toLowerCase() && address !== new URL(env.APP_URL!).hostname;
}

export function companyUrl(slug: string) {
  const { domain } = enterpriseConfig();
  return domain ? `https://${slug}.${domain}` : null;
}
