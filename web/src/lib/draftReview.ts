import type { DraftContent, Proposal, ProposalRequest, Source } from './pageDrafts';

export const maxSources = 12;
export const sourceLimit = 60_000;
export const draftLimit = 100_000;
export const sourceSize = (sources: Source[]) => sources.reduce((n, s) => n + s.text.length, 0);

export function addSources(existing: Source[], added: Source[]) {
  const sources = [...existing, ...added];
  if (sources.length > maxSources) throw Error('Choose up to 12 sources.');
  if (sourceSize(sources) > sourceLimit) throw Error('Use up to 60,000 characters across the sources. Try a smaller selection.');
  const keys = sources.map(s => s.kind + ':' + s.id);
  if (new Set(keys).size !== sources.length) throw Error('This batch includes a source already in the draft. Remove it first to refresh its text.');
  return sources;
}

export function appendSources(text: string, sources: Source[]) {
  const blocks = sources.filter(s => s.text.trim()).map(s => '## ' + s.title + '\n\n' + s.text);
  const next = [text, ...blocks].filter(Boolean).join('\n\n');
  if (next.length > draftLimit) throw Error('Adding this text would exceed 100,000 characters. Add a shorter excerpt instead.');
  return next;
}

export type Review = {
  proposal: Proposal;
  mode: ProposalRequest['mode'];
  original: string;
  from: number;
  to: number;
  sources: Source[];
  accepted: (boolean | null)[];
  choices: (number | null)[];
};

export function startReview(proposal: Proposal, mode: Review['mode'], draft: DraftContent, from: number, to: number): Review {
  return {
    proposal, mode, original: draft.text, from, to,
    sources: mode === 'rewrite' ? [] : draft.sources.filter(s => s.text.trim()),
    accepted: proposal.sections.map(() => null), choices: proposal.conflicts.map(() => null),
  };
}

// A rejected section contributes no text or citations. Conflicts are resolved
// independently, including an explicit choice to leave a disputed detail out.
export function reviewResult(review: Review, current: string) {
  const { proposal, original, from, to, accepted, choices } = review;
  const cited = new Set<number>();
  const blocks: string[] = [];
  proposal.sections.forEach((section, i) => {
    if (!accepted[i]) return;
    section.citations.forEach(c => cited.add(c.source));
    blocks.push(review.mode === 'rewrite' || !section.heading ? section.text : `## ${section.heading}\n\n${section.text}`);
  });
  proposal.conflicts.forEach((conflict, i) => {
    const decision = conflict.choices[choices[i] ?? -1];
    if (decision) {
      cited.add(decision.source);
      blocks.push(decision.text);
    }
  });
  const text = original.slice(0, from) + blocks.join('\n\n') + original.slice(to);
  const undecided = accepted.filter(v => v === null).length + choices.filter(v => v === null).length;
  const omitted = review.sources.filter((_, i) => !cited.has(i));
  const problem = current !== original ? 'The draft changed. Request a new suggestion.'
    : undecided ? `${undecided} more ${undecided === 1 ? 'decision' : 'decisions'} before applying.`
    : !blocks.length ? 'Nothing accepted. Dismiss suggestions to keep the draft.'
    : text.length > draftLimit ? 'The result exceeds 100,000 characters. Accept fewer sections.' : '';
  return { text, omitted, problem };
}
