import { z } from 'zod';
import { q } from '../db.js';

export const refSchema = z.object({ kind: z.enum(['page', 'notebook']), id: z.string().uuid() }).strict();
export type Ref = z.infer<typeof refSchema>;
export const questionSources = z.array(refSchema).min(1).max(5).refine(refs =>
  new Set(refs.map(ref => ref.kind + ':' + ref.id.toLowerCase())).size === refs.length);

export function questionTools(refs: Ref[]) {
  const tools: ('read_page' | 'search_knowledge')[] = [];
  if (refs.some(r => r.kind === 'page')) tools.push('read_page');
  if (refs.some(r => r.kind === 'notebook')) tools.push('search_knowledge');
  return tools;
}

export const notebookVersion = `md5(jsonb_build_array(n.title,
  coalesce((SELECT tick FROM notebook_source_clocks WHERE notebook_id=n.id),0))::text)`;
export const historyKey = (id: string) => 'history:' + id.toLowerCase();
export const notebookKey = (id: string) => 'notebook:' + id.toLowerCase();

// The same eligibility rules govern preview, assignment and the source links
// beside a reply. Never derive a destination from a prompt or generated text.
async function lookup(spaceId: string, refs: Ref[], history = false) {
  const ids = (kind: Ref['kind']) => refs.filter(ref => ref.kind === kind).map(ref => ref.id.toLowerCase());
  const pages = ids('page'), books = ids('notebook');
  const [pageRows, bookRows] = await Promise.all([
    pages.length ? q<{ id: string; title: string; version: string; release: string | null; edition: string | null; history?: string }>(
      `SELECT g.id, g.title, g.revision AS version, g.release_id AS release, g.edition_url AS edition
          ${history ? ', p.history_id AS history' : ''}
        FROM guidance_pages g ${history ? 'JOIN pages p ON g.id=p.id AND p.space_id=g.space_id' : ''}
        WHERE g.space_id=$1 AND g.id=ANY($2::uuid[]) AND NOT g.superseded AND NOT g.working_copy AND NOT g.is_template`,
      [spaceId, pages]) : [],
    books.length ? q<{ id: string; title: string; readySources: number; version: string }>(
      `SELECT n.id, n.title, ${notebookVersion} AS version, (SELECT count(*)::int FROM sources s
          WHERE s.notebook_id=n.id AND s.status='ready' AND EXISTS (
            SELECT 1 FROM chunks c WHERE c.notebook_id=n.id AND c.source_id=s.id)) AS "readySources"
        FROM notebooks n WHERE n.space_id=$1 AND n.id=ANY($2::uuid[]) AND n.description IS DISTINCT FROM 'Deep research run'`,
      [spaceId, books]) : [],
  ]);
  return refs.map(({ kind, id }) => {
    if (kind === 'page') {
      const page = pageRows.find(row => row.id === id.toLowerCase());
      return page && { kind, ...page };
    }
    const book = bookRows.find(row => row.id === id.toLowerCase());
    return book && { kind, ...book };
  });
}

// The permission preview deliberately omits titles, versions and links.
export async function resolveQuestionSources(spaceId: string, refs: Ref[]) {
  return (await lookup(spaceId, refs)).map(s => !s ? undefined : s.kind === 'page'
    ? { kind: s.kind, id: s.id, approved: !!s.release }
    : { kind: s.kind, id: s.id, readySources: s.readySources });
}

type Page = { version: string; release: string | null };
const pageVersion = (page: Page) => (page.release ?? '') + '/' + page.version;

// Keep one position per selection, including sources no longer available.
// A missing source cannot turn a watch into an unrestricted workspace read.
export async function sourceSnapshot(spaceId: string, refs: Ref[], history = false) {
  const sources = await lookup(spaceId, refs, history);
  const questionVersions: Record<string, string> = {};
  const revisions = sources.map(s => {
    if (!s || (s.kind === 'notebook' ? !s.readySources : s.release && !s.edition)) return null;
    if (s.kind === 'page') {
      // A published procedure and an editable page have distinct histories.
      if (s.history && !s.release) questionVersions[historyKey(s.id)] = s.history;
      return questionVersions[s.id] = pageVersion(s);
    }
    return questionVersions[notebookKey(s.id)] = s.version;
  });
  return { bindings: { questionSources: refs, questionVersions }, revisions, first: sources[0]?.title };
}

export async function bindQuestionSources(spaceId: string, refs: Ref[]) {
  const { bindings, revisions } = await sourceSnapshot(spaceId, refs);
  return revisions.every(Boolean) ? bindings : null;
}

export async function questionLinks(spaceId: string, refs: unknown, versions: Record<string, string> | null) {
  const selected = questionSources.safeParse(refs);
  if (!selected.success) return [];
  const sources = await lookup(spaceId, selected.data);
  return sources.map((s, index) => {
    const unavailable = { kind: selected.data[index].kind, unavailable: true };
    if (!s) return unavailable;
    if (s.kind === 'notebook') {
      const version = versions?.[notebookKey(s.id)];
      return s.readySources ? { kind: s.kind, id: s.id, title: s.title,
        ...(version && { changed: version !== s.version }) } : unavailable;
    }
    // Approved guidance opens its current edition, never an editable draft.
    if (s.release && !s.edition) return unavailable;
    return { kind: s.kind, id: s.id, title: s.title, edition: s.edition,
      changed: versions?.[s.id] !== pageVersion(s) };
  });
}
