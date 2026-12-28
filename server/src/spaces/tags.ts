import { z } from 'zod';
import { q } from '../db.js';

export const tagName = z.string().trim().min(1).max(60)
  .refine(value => !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(value))
  .transform(value => value.normalize('NFC').replace(/^#+/, '').trim().replace(/\s+/g, ' ').toLowerCase())
  .pipe(z.string().min(1).max(48).regex(/^[^,#]+$/u));
export const tagList = z.array(tagName).max(12).transform(tags => [...new Set(tags)].sort());

type Count = { tag: string; count: number };
export function tagIndex(space: string, prefix = '', offset = 0, limit = 51) {
  return q<Count>(`SELECT tag, count(*)::int AS count FROM (
    SELECT unnest(p.tags) AS tag FROM pages p JOIN guidance_pages g ON p.id=g.id
      WHERE p.space_id=$1 AND p.deleted_at IS NULL AND p.tags<>'{}' AND NOT g.superseded AND NOT g.is_template
    UNION ALL
    SELECT unnest(s.tags) AS tag FROM sources s JOIN notebooks n ON n.id=s.notebook_id
      WHERE n.space_id=$1 AND s.tags<>'{}'
    ) entries WHERE starts_with(tag,$2) GROUP BY tag ORDER BY count(*) DESC, tag LIMIT $3 OFFSET $4`,
    [space, prefix, limit, offset]);
}

// An editor may be working on a new version. Match and cite only the current
// guidance. A recording is reference material even when it mentions an SOP.
type Match = {
  kind: 'page' | 'source'; id: string; title: string; tags: string[]; excerpt: string;
  updatedAt: Date; releaseId: string | null; workingCopy: boolean; status: string;
  url: string | null; notebookId: string | null; notebookTitle: string | null;
  pathId: string | null; editionId: string | null;
};
export function taggedKnowledge(space: string, tag: string, offset = 0) {
  return q<Match>(`SELECT * FROM (
    SELECT 'page' AS kind,g.id,g.title,p.tags,left(g.markdown,320) AS excerpt,g.updated_at AS "updatedAt",
      g.release_id AS "releaseId",g.working_copy AS "workingCopy",
      CASE WHEN g.release_id IS NOT NULL THEN 'approved' WHEN g.verified THEN 'verified' ELSE 'page' END AS status,
      CASE WHEN g.release_id IS NOT NULL THEN g.edition_url ELSE '/app/space/'||g.space_id||'/page/'||g.id END AS url,
      NULL::uuid AS "notebookId",NULL::text AS "notebookTitle",
      CASE WHEN g.edition_url IS NOT NULL THEN h.path_id END AS "pathId",
      CASE WHEN g.edition_url IS NOT NULL THEN h.edition_id END AS "editionId"
    FROM pages p JOIN guidance_pages g ON p.id=g.id AND g.space_id=p.space_id
    LEFT JOIN procedure_guidance h ON h.page_id=g.id AND h.space_id=g.space_id
    WHERE p.space_id=$1 AND p.deleted_at IS NULL AND p.tags @> ARRAY[$2]::text[] AND NOT g.superseded AND NOT g.is_template
    UNION ALL
    SELECT 'source',s.id,s.name,s.tags,left(coalesce(s.text_content,''),320),s.created_at,
      NULL,false,'reference','/app/space/'||n.space_id||'/notebook/'||n.id||'?source='||s.id,n.id,n.title,NULL,NULL
    FROM sources s JOIN notebooks n ON n.id=s.notebook_id
    WHERE n.space_id=$1 AND s.tags @> ARRAY[$2]::text[]
  ) matched ORDER BY ("releaseId" IS NOT NULL) DESC,"updatedAt" DESC,id LIMIT 51 OFFSET $3`, [space, tag, offset]);
}

export async function searchTags(space: string, term: string) {
  const tag = tagName.safeParse(term);
  if (!tag.success && term !== '#') return;
  const name = tag.data ?? '';
  const [index, matches] = await Promise.all([
    term.startsWith('#') ? tagIndex(space, name, 0, 12) : [], name ? taggedKnowledge(space, name) : [],
  ]);
  const tags = index.filter(t => t.tag !== name);
  if (!tags.length && !matches.length && name) return;
  return {
    tags, notebooks: [], databases: [],
    pages: matches.filter(m => m.kind === 'page').map(({ id, title, pathId, editionId }) =>
      ({ id, title, ...(pathId && editionId ? { approved: { pathId, editionId } } : {}) })),
    sources: matches.filter(m => m.kind === 'source').map(({ id, title, notebookId, notebookTitle }) =>
      ({ id, title, notebookId, notebookTitle, chunkId: null })),
  };
}
