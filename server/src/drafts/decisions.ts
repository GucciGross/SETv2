import { z } from 'zod';
import { DraftAIError, proposal, verifyProposal } from './ai.js';
import { DraftError, saveSchema, version, type Content } from './content.js';

const offset = z.number().int().min(0).max(100_000);
export const decisions = z.object({
  version, mode: z.enum(['combine', 'summarize', 'rewrite']), proposal,
  accepted: z.array(z.boolean()).max(40),
  choices: z.array(z.number().int().min(-1).max(11)).max(30).describe('One zero-based option per conflict. Use -1 to omit.'),
  selection: z.object({ from: offset, to: offset, original: saveSchema.shape.text }).strict().optional()
    .describe('Required for rewrite. UTF-16 start, exclusive end and exact selected text.'),
}).strict();

// Stateless preview for clients without the side panel. The caller must still
// save against the same version and publish explicitly after final review.
export function previewDecisions(draft: Content, input: z.infer<typeof decisions>) {
  const { mode, proposal, selection, accepted, choices } = input;
  const rewrite = mode === 'rewrite';
  const sources = rewrite ? [] : draft.sources.filter(s => s.text.trim());
  if (rewrite !== !!selection || (selection && (selection.from >= selection.to || selection.to > draft.text.length ||
      !selection.original.trim() || draft.text.slice(selection.from, selection.to) !== selection.original))) {
    throw new DraftError('Review the current draft and select the exact text to rewrite.', 409);
  }
  if (proposal.sections.length !== accepted.length || proposal.conflicts.length !== choices.length ||
      choices.some((choice, i) => choice >= proposal.conflicts[i].choices.length)) {
    throw new DraftError('Decide on each section and conflict before previewing.');
  }
  try { verifyProposal(proposal, { mode, sources }); }
  catch (err) {
    if (err instanceof DraftAIError) throw new DraftError('Check the proposed wording and quotes against the saved sources.');
    throw err;
  }
  const cited = new Set<number>();
  const blocks: string[] = [];
  proposal.sections.forEach((section, i) => {
    if (!accepted[i]) return;
    for (const citation of section.citations) cited.add(citation.source);
    blocks.push(section.heading ? '## ' + section.heading + '\n\n' + section.text : section.text);
  });
  proposal.conflicts.forEach((conflict, i) => {
    const choice = conflict.choices[choices[i]];
    if (!choice) return;
    cited.add(choice.source);
    blocks.push(choice.text);
  });
  if (!blocks.length) throw new DraftError('Nothing accepted. Keep the existing draft.');
  const replacement = blocks.join('\n\n');
  const text = selection ? draft.text.slice(0, selection.from) + replacement + draft.text.slice(selection.to) : replacement;
  if (!saveSchema.shape.text.safeParse(text).success) throw new DraftError('The result exceeds the draft text limits.');
  return { text, omitted: sources.flatMap((s, i) => cited.has(i) ? [] : [s.title]) };
}
