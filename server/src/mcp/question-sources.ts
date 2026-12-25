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

// Preview and submission check the same current, published sources. No source
// text or display name is sent to an installation during this check.
export async function resolveQuestionSources(spaceId: string, refs: Ref[]) {
  const ids = (kind: Ref['kind']) => refs.filter(ref => ref.kind === kind).map(ref => ref.id.toLowerCase());
  const pages = ids('page'), books = ids('notebook');
  const [pageRows, bookRows] = await Promise.all([
    pages.length ? q<{ id: string; approved: boolean }>(
      `SELECT id, release_id IS NOT NULL AS approved FROM guidance_pages
        WHERE space_id=$1 AND id=ANY($2::uuid[]) AND NOT superseded AND NOT working_copy AND NOT is_template`,
      [spaceId, pages]) : [],
    books.length ? q<{ id: string; readySources: number }>(
      `SELECT n.id, (SELECT count(*)::int FROM sources s
          WHERE s.notebook_id=n.id AND s.status='ready' AND EXISTS (
            SELECT 1 FROM chunks c WHERE c.notebook_id=n.id AND c.source_id=s.id)) AS "readySources"
        FROM notebooks n WHERE n.space_id=$1 AND n.id=ANY($2::uuid[]) AND n.description IS DISTINCT FROM 'Deep research run'`,
      [spaceId, books]) : [],
  ]);
  const sources = refs.map(({ kind, id }) => {
    const found = (kind === 'page' ? pageRows : bookRows).find(row => row.id === id.toLowerCase());
    return found && { kind, ...found };
  });
  return sources;
}
