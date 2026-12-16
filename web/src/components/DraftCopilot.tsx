import { useState } from 'react';
import { ArrowUpRight, Check, Sparkles, TriangleAlert } from 'lucide-react';
import { reviewResult, sourceLimit, type Review } from '../lib/draftReview';
import type { Citation, DraftConfig, DraftContent, ProposalRequest, Source } from '../lib/pageDrafts';

type Selection = { from: number; to: number };
type Props = {
  provider: DraftConfig['provider'];
  draft: DraftContent;
  selection: Selection | null;
  suggest: (request: ProposalRequest, range: Selection) => void;
};

export function DraftCopilot({ provider, draft, selection, suggest }: Props) {
  const [task, setTask] = useState<ProposalRequest['mode']>();
  const [instruction, setInstruction] = useState('');
  const [consent, setConsent] = useState<{ draft: DraftContent; range: Selection | null }>();
  if (!provider) return <p className="text-set-dim">To get suggestions, set up a workspace chat model in Settings → AI Providers. You can still combine sources and edit by hand.</p>;
  const nonempty = draft.sources.filter(s => s.text.trim());
  const mode = task ?? (selection || nonempty.length < 2 ? 'rewrite' : 'combine');
  const rewriting = mode === 'rewrite';
  const range = (rewriting && selection) || { from: 0, to: draft.text.length };
  const text = rewriting ? draft.text.slice(range.from, range.to) : '';
  const sources = rewriting ? [] : nonempty;
  const allowed = consent?.draft === draft && consent.range === selection;
  const warning = rewriting ? !text.trim() ? 'Write or select some text first.'
    : text.length > sourceLimit ? 'Select up to 60,000 characters to rewrite.' : ''
    : sources.length < (mode === 'combine' ? 2 : 1) ? 'Add more sources with text first.' : '';
  return <div className="space-y-4">
    <label className="block font-medium">Copilot task
      <select className="set-input mt-1.5 min-h-11" value={mode}
        onChange={e => { setTask(e.target.value as typeof mode); setConsent(undefined); }}>
        <option value="combine">Combine sources</option>
        <option value="summarize">Summarize sources</option>
        <option value="rewrite">{selection ? 'Rewrite selection' : 'Rewrite draft'}</option>
      </select>
    </label>
    <label className="block font-medium">Instructions
      <textarea className="set-input mt-1.5 block resize-y font-normal" rows={4} maxLength={1000}
        placeholder={rewriting ? 'Make this clearer and shorter.' : 'Keep unique details and flag disagreements.'}
        value={instruction} onChange={e => setInstruction(e.target.value)} />
    </label>
    <p className="text-set-dim">{rewriting
      ? 'Review the suggested wording before replacing any text.'
      : 'Copilot uses the source copies, including their titles. Your draft edits stay separate. Check for missing details and conflicting claims.'}</p>
    {warning && <p className="text-set-warn">{warning}</p>}
    <label className="flex cursor-pointer items-start gap-2.5">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={allowed}
        onChange={e => setConsent(e.target.checked ? { draft, range: selection } : undefined)} />
      <span>Send {rewriting ? selection ? 'the selected text' : 'the draft text' : `${sources.length} nonempty sources`} and instructions to <strong>{provider.label}</strong>.</span>
    </label>
    <button className="set-btn w-full" disabled={!allowed || !!warning} onClick={() => {
      setConsent(undefined);
      suggest({ mode, text, sources, instruction, providerId: provider.id }, range);
    }}><Sparkles size={15} aria-hidden /> Suggest changes</button>
  </div>;
}

export function DraftSuggestions({ review, draft, inspect, change, apply }: {
  review: Review; draft: DraftContent; inspect: (source: Source, quote?: string) => void;
  change: (value: Review | null) => void; apply: (text: string) => void;
}) {
  const { proposal, accepted, choices } = review;
  const { omitted, text, problem } = reviewResult(review, draft.text);
  const rewrite = review.mode === 'rewrite';
  function reference({ source, quote }: Citation, key: number) {
    const input = review.sources[source];
    if (!input) return null;
    return <button key={key} className="draft-quote" onClick={() => inspect(input, quote)}>
      <span className="line-clamp-3 text-set-text">“{quote}”</span>
      <span>[{draft.sources.indexOf(input) + 1}] {input.title} <ArrowUpRight className="inline" size={13} aria-hidden /></span>
    </button>;
  }
  return <div className="divide-y divide-set-border">
    {proposal.conflicts.map((conflict, i) => <fieldset key={i} className="min-w-0 space-y-2 py-4">
      <legend className="float-left mb-2 w-full font-semibold">
        <span className="mb-1 flex items-center gap-1.5 text-xs font-medium text-set-warn">
          <TriangleAlert size={14} aria-hidden /> Conflict {i + 1} of {proposal.conflicts.length}
        </span>{conflict.question}
      </legend>
      {[...conflict.choices, null].map((option, j) => {
        const value = option ? j : -1;
        return <div key={j} className="clear-both">
          <label className="draft-option">
            <input type="radio" name={`conflict-${i}`} checked={choices[i] === value}
              onChange={() => change({ ...review, choices: choices.map((v, n) => i === n ? value : v) })} />
            {option ? option.text : 'Leave out'}
          </label>
          {option && reference(option, j)}
        </div>;
      })}
    </fieldset>)}
    {proposal.sections.map((section, i) => <section className="space-y-2 py-4" key={i}>
      <h4 className="font-semibold">{section.heading || (rewrite ? 'Suggested rewrite' : 'Section ' + (i + 1))}</h4>
      {rewrite && <del className="block max-h-48 overflow-auto whitespace-pre-wrap text-set-err">{review.original.slice(review.from, review.to)}</del>}
      <ins className="block whitespace-pre-wrap bg-set-ok/10 p-1 text-set-ok no-underline">{section.text}</ins>
      {section.citations.map(reference)}
      <div className="flex flex-wrap gap-1">
        {[true, false].map(answer => <button key={String(answer)} aria-pressed={accepted[i] === answer}
          className="set-btn aria-pressed:border-set-accent aria-pressed:text-set-accent"
          onClick={() => change({ ...review, accepted: accepted.map((v, n) => i === n ? answer : v) })}>
          {accepted[i] === answer && <Check size={15} aria-hidden />}{answer ? 'Accept' : 'Reject'}
        </button>)}
      </div>
    </section>)}
    <div className="space-y-3 pt-4">
      {!accepted.includes(null) && !choices.includes(null) && omitted.length > 0 && <div className="text-set-warn">
        <p>No accepted quote from</p>
        {omitted.map(s => <button key={s.kind + s.id} className="mr-2 underline underline-offset-2"
          onClick={() => inspect(s)}>[{draft.sources.indexOf(s) + 1}] {s.title}</button>)}
      </div>}
      <p>Applying replaces {rewrite && (review.from || review.to !== draft.text.length) ? 'the selected text' : 'the entire draft text'}.
        {choices.length > 0 && ' Selected conflict answers go at the end.'}</p>
      {problem && <p role="status" className="text-set-dim">{problem}</p>}
      <button disabled={!!problem} className="set-btn-primary w-full" onClick={() => apply(text)}>Apply to draft</button>
      <button className="set-btn-ghost w-full" onClick={() => change(null)}>Dismiss suggestions</button>
    </div>
  </div>;
}
