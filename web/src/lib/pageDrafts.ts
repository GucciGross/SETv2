import { api } from './api';
import type { Selection } from './sourceQuestion';
import type { GoogleConfig, GoogleDestination } from './googleWorkspace';

export type Source = {
  kind: 'page' | 'google' | 'sheet' | 'slides' | 'gmail' | 'calendar' | 'upload' | 'paste';
  id: string;
  title: string;
  text: string;
  warnings: string[];
  revision?: string;
};
export type DraftContent = { title: string; text: string; sources: Source[] };
export type Draft = DraftContent & {
  id: string; version: number; updatedAt: string; publishedPageId: string | null;
  replyId?: string; replyLinks?: Selection[];
};
export type DraftSummary = Pick<Draft, 'id' | 'title' | 'version' | 'updatedAt' | 'publishedPageId'>;
export type DraftConfig = {
  provider: { id: string; label: string } | null;
  google: GoogleConfig | null;
  googleConfigured: boolean;
  gmailEnabled: boolean;
  calendarEnabled: boolean;
};
export type ProposalRequest = {
  mode: 'combine' | 'summarize' | 'rewrite';
  instruction: string;
  providerId: string;
  sources: Source[];
  text: string;
};
export type Citation = { source: number; quote: string };
export type Proposal = {
  sections: { heading: string; text: string; citations: Citation[] }[];
  conflicts: { question: string; choices: (Citation & { text: string })[] }[];
};

export function pageDrafts(spaceId: string) {
  const base = '/spaces/' + spaceId + '/page-drafts';
  const item = (id: string) => base + '/' + encodeURIComponent(id);
  return {
    config: () => api.get<DraftConfig>(base + '/config'),
    list: async () => (await api.get<{ drafts: DraftSummary[] }>(base)).drafts,
    get: async (id: string) => (await api.get<{ draft: Draft }>(item(id))).draft,
    pages: async (ids: string[]) => (await api.post<{ sources: Source[] }>(base + '/pages', { ids })).sources,
    upload: async (file: File) => (await api.upload<{ source: Source }>(base + '/upload', [file])).source,
    suggest: ({ providerId, ...body }: ProposalRequest) =>
      api.post<Proposal>(base + '/suggest', { ...body, provider: providerId }),
    save: async (id: string, version: number, { title, text, sources }: DraftContent) =>
      (await api.put<{ draft: Draft }>(item(id), { version, title, text, sources })).draft,
    discard: async (id: string, version: number) => { await api.del(item(id) + '?version=' + version); },
    review: async (id: string, version: number, kind: GoogleDestination = 'docs') =>
      (await api.post<{ draft: Pick<Draft, 'title' | 'text'> }>(item(id) + '/review',
        kind === 'docs' ? { version } : { version, kind })).draft,
    publish: (id: string, version: number) => api.post<{ pageId: string }>(item(id) + '/publish', { version }),
  };
}
