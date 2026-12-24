import { z } from 'zod';
import { workspaceLink } from './workspaceLink';

const page = z.object({
  id: z.uuid(), spaceId: z.uuid().optional(), title: z.string(),
  superseded: z.boolean().optional(), releaseId: z.uuid().nullish(), url: z.string().nullish(),
});

export function pageEvidence(spaceId: string | null, result: unknown) {
  const row = page.safeParse(result).data;
  if (!row || (row.spaceId && row.spaceId !== spaceId)) return;
  if (row.superseded) return { label: 'Superseded page', title: row.title, url: null };
  const base = '/app/space/' + spaceId;
  let url: string | null = null;
  if (spaceId && row.spaceId === spaceId) {
    if (!row.releaseId) url = base + '/page/' + row.id;
    else if (row.url?.startsWith(base + '/paths?path=') && workspaceLink(row.url) === row.url) url = row.url;
  }
  return { label: row.releaseId ? 'Approved edition' : 'Saved page', title: row.title, url };
}

// Older saved chats have snippets but no reliable workspace or source IDs.
// Keep their text readable without turning old or untrusted URLs into links.
const hit = z.object({
  sourceId: z.uuid().optional(), source: z.string().nullish(), source_title: z.string().nullish(),
  sourceName: z.string().nullish(), page: z.string().nullish(), pageLabel: z.string().nullish(),
  heading: z.string().nullish(), excerpt: z.string().nullish(), text: z.string().nullish(), content: z.string().nullish(),
});
const search = z.object({
  spaceId: z.uuid().optional(), notebookId: z.uuid().optional(),
  hits: z.array(hit).optional(), results: z.array(hit).optional(),
});

type Citation = {
  source: string; url: string | null;
  passages: Array<{ location: string; excerpt: string }>;
};

export function notebookEvidence(spaceId: string | null, result: unknown) {
  const row = search.safeParse(result).data;
  if (!row || (row.spaceId && row.spaceId !== spaceId)) return;
  const hits = row.hits ?? row.results;
  if (!hits) return;
  const sources: Citation[] = [];
  for (const h of hits.slice(0, 4)) {
    const url = spaceId && row.spaceId === spaceId && row.notebookId && h.sourceId
      ? '/app/space/' + spaceId + '/notebook/' + row.notebookId + '?source=' + h.sourceId
      : null;
    // Titles can repeat across unrelated uploads. Only group by a verified link.
    let citation = url && sources.find(item => item.url === url);
    if (!citation) {
      citation = { source: h.source || h.sourceName || h.source_title || 'Notebook source', url, passages: [] };
      sources.push(citation);
    }
    const text = (h.excerpt ?? h.text ?? h.content ?? '').trim();
    const title = text.match(/^#{1,6}[ \t]+([^\n]+)\n+/);
    const body = title && title[1].trim() === h.heading ? text.slice(title[0].length).trim() : text;
    citation.passages.push({
      location: [h.page || h.pageLabel, h.heading].filter(Boolean).join(' · '),
      excerpt: body.length > 220 ? body.slice(0, 220) + '…' : body,
    });
  }
  return sources;
}
