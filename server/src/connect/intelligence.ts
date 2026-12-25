// The encrypted packet never supplies the workspace, grant, role or Fastify template.
export function phoneIntelligenceRoute(
  spaceId: string,
  method: string,
  path: string,
  full: boolean,
  owner: boolean,
): string | undefined {
  const prefix = '/spaces/' + spaceId;
  if (!path.startsWith(prefix + '/')) return;
  const suffix = path.slice(prefix.length);
  const route = '/spaces/:spaceId';
  if (method === 'GET') {
    if (suffix === '/intelligence') return route + suffix;
    if (/^\/intelligence\/maintenance(?:\?offset=\d{1,8})?$/.test(suffix))
      return route + '/intelligence/maintenance';
    if (full && /^\/memory-notes\/[0-9a-f-]{36}$/.test(suffix)) return route + '/memory-notes/:id';
    if (full && owner && ['/intelligence/models', '/ai/detect-local'].includes(suffix)) return route + suffix;
  }
  if (method === 'POST') {
    if (['/intelligence', '/intelligence/ask', '/intelligence/source'].includes(suffix)) return route + suffix;
    if (full && suffix === '/intelligence/review') return route + suffix;
    if (
      full &&
      owner &&
      [
        '/intelligence/configure',
        '/intelligence/test',
        '/intelligence/settings',
        '/providers',
        '/providers/platform',
      ].includes(suffix)
    )
      return route + suffix;
  }
}
