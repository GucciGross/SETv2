/** Route shapes the app actually serves — anything else 404s as a full-page
 * error, so the guide's navigate tool must only ever land on these. */
const KNOWN_ROUTES = [
  /^\/app\/?$/,
  /^\/app\/space\/[^/]+\/?$/,
  /^\/app\/space\/[^/]+\/(pages|databases|notebooks|research|graph|models|paths|practice|library|coding|terminal|docs|tasks|activity|canvas|settings|h5p|captures)$/,
  /^\/app\/space\/[^/]+\/practice\?path=[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i,
  /^\/app\/space\/[^/?#]+\/practice\?(?:path=[a-fA-F\d]{8}-(?:[a-fA-F\d]{4}-){3}[a-fA-F\d]{12}&)?view=plan(?:&filter=again)?$/,
  /^\/app\/space\/[^/]+\/paths#[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i,
  /^\/app\/space\/[^/?#]+\/paths\?path=[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}&edition=[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/,
  /^\/app\/space\/[^/]+\/(page|db|notebook|model|h5p|research)\/[^/]+$/,
  /^\/app\/space\/[^/]+\/notebook\/[^/]+\/deck\/[^/]+$/,
];

/** Resolve the guide's path to a real route: accepts the shorthand the model
 * tends to produce ("/app/notebooks" without the space segment) and rejects
 * anything unknown with a helpful hint instead of navigating to a 404. */
export function resolveCopilotRoute(path: string, spaceId?: string | null): { to?: string; error?: string } {
  if (!path.startsWith('/app')) return { error: 'path must start with /app' };
  // A trailing slash in a query is part of its value.
  let to = path.includes('?') ? path : path.replace(/\/+$/, '');
  // shorthand without the space segment: /app/notebooks → /app/space/<id>/notebooks
  const short = to.match(/^\/app\/(pages|databases|notebooks|research|graph|models|paths|practice|library|coding|terminal|docs|tasks|activity|canvas|settings|h5p|captures)$/);
  if (short || to.startsWith('/app/practice?')) {
    if (!spaceId) return { error: 'no current workspace to resolve the route against' };
    to = `/app/space/${spaceId}/${to.slice('/app/'.length)}`;
  }
  if (!KNOWN_ROUTES.some((re) => re.test(to))) {
    return { error: `unknown route "${path}" — valid destinations are /app/space/<id>/… (pages, notebooks, databases, graph, tasks, settings, …) or /app/space/<id>/page/<pageId>` };
  }
  const destinationSpace = to.match(/^\/app\/space\/([^/]+)/)?.[1];
  if (spaceId && destinationSpace && destinationSpace !== spaceId) return { error: 'Switch workspaces explicitly before navigating to content in another workspace.' };
  return { to };
}
