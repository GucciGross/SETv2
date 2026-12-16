import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, X } from 'lucide-react';
import './draftCopilot.css';
import { DraftSwitch } from './DraftSwitch';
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
  if (!provider) return <div className="draft-assistant">
    <h3>Copilot</h3>
    <p>Choose a model in Settings → AI Providers for writing suggestions.</p>
    <p className="draft-help">You can still append sources and edit this draft by hand.</p>
  </div>;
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
  const target = rewriting ? (selection ? 'the selected text' : 'the draft text')
    : sources.length + (sources.length === 1 ? ' source' : ' sources');
  return <div className="draft-assistant">
    <h3>Copilot</h3>
    <DraftSwitch<ProposalRequest['mode']> label="Copilot task" value={mode}
      options={[{ id: 'rewrite', label: 'Rewrite' }, { id: 'combine', label: 'Combine' }, { id: 'summarize', label: 'Summarize' }]}
      onChange={next => { setTask(next); setConsent(undefined); }} />
    <p className="draft-context">{rewriting
      ? selection ? 'Only the selected passage will change.' : 'Rewrite the full draft, or select a passage to edit just that part.'
      : mode === 'combine' ? 'Merge shared details and flag conflicting accounts for review.'
        : 'Condense the selected sources into a shorter draft.'}</p>
    <label className="draft-instruction">Instructions
      <textarea className="set-input" rows={4} maxLength={1000}
        placeholder={rewriting ? 'Make the steps easier to follow…' : 'Keep all dates and names…'}
        value={instruction} onChange={e => { setInstruction(e.target.value); setConsent(undefined); }} />
    </label>
    {warning ? <p role="status" className="draft-help">{warning}</p>
      : <label className="draft-consent">
        <input type="checkbox" checked={allowed} onChange={e => setConsent(e.target.checked ? { draft, range: selection } : undefined)} />
        <span>Send {target} and instructions to <strong>{provider.label}</strong>.
          {!rewriting && <span className="draft-help block">Includes source titles and text. Draft edits stay here.</span>}
        </span>
      </label>}
    <button className="set-btn w-full" disabled={!allowed || !!warning} onClick={() => {
      setConsent(undefined);
      suggest({ mode, text, sources, instruction, providerId: provider.id }, range);
    }}>Suggest changes</button>
  </div>;
}

export function DraftSuggestions({ review, draft, inspect, change, apply }: {
  review: Review; draft: DraftContent; inspect: (source: Source, quote?: string) => void;
  change: (value: Review | null) => void; apply: (text: string) => void;
}) {
  const { proposal, accepted, choices } = review;
  const { omitted, text, problem } = reviewResult(review, draft.text);
  const rewrite = review.mode === 'rewrite';
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { list.current?.focus({ preventScroll: true }); }, []);
  const total = accepted.length + choices.length;
  const remaining = accepted.filter(v => v === null).length + choices.filter(v => v === null).length;
  function nextDecision() {
    const next = list.current?.querySelector<HTMLElement>('[data-undecided="true"]');
    next?.scrollIntoView({ block: 'nearest' });
    next?.querySelector<HTMLElement>('input, button[aria-pressed]')?.focus({ preventScroll: true });
  }
  function reference({ source, quote }: Citation, key: number) {
    const input = review.sources[source];
    if (!input) return null;
    const number = draft.sources.indexOf(input) + 1;
    return <button key={key} className="draft-quote" aria-haspopup="dialog"
      aria-label={`View source ${number}, ${input.title}, “${quote}”`} onClick={() => inspect(input, quote)}>
      <span className="draft-number">{number}</span>
      <span className="truncate">{input.title}</span>
      <ArrowUpRight size={13} aria-hidden />
    </button>;
  }
  return <div className="draft-review">
    <header className="draft-rail-heading">
      <h3>Suggestions</h3>
      <span role="status">{total - remaining} of {total} reviewed</span>
    </header>
    <div ref={list} className="draft-decisions" role="region" tabIndex={-1} aria-label="Review suggestions">
      {proposal.conflicts.map((conflict, i) => <fieldset key={i} className="draft-conflict" data-undecided={choices[i] === null}>
        <legend>{conflict.question}</legend>
        <p className="draft-conflict-hint">Choose a version to add at the end of the draft.</p>
        {[...conflict.choices, null].map((option, j) => {
          const value = option ? j : -1;
          return <div key={j} className="draft-option">
            <label>
              <input type="radio" name={`conflict-${i}`} checked={choices[i] === value}
                onChange={() => change({ ...review, choices: choices.map((v, n) => i === n ? value : v) })} />
              <span>{option ? option.text : 'Leave out'}</span>
            </label>
            {option && reference(option, j)}
          </div>;
        })}
      </fieldset>)}
      {proposal.sections.map((section, i) => <section className="draft-choice" key={i} data-undecided={accepted[i] === null}
        aria-labelledby={'draft-section-' + i}>
        <h4 id={'draft-section-' + i}>{section.heading || (rewrite ? 'Suggested rewrite' : 'Section ' + (i + 1))}</h4>
        {rewrite && <del>{review.original.slice(review.from, review.to)}</del>}
        <ins>{section.text}</ins>
        <div className="draft-references">{section.citations.map(reference)}</div>
        <div className="draft-verdict">
          {[true, false].map(answer => {
            const Icon = answer ? Check : X;
            return <button key={String(answer)} className="set-btn" aria-pressed={accepted[i] === answer}
              onClick={() => change({ ...review, accepted: accepted.map((v, n) => i === n ? answer : v) })}>
              <Icon size={15} aria-hidden />{answer ? 'Accept' : 'Reject'}
            </button>;
          })}
        </div>
      </section>)}
    </div>
    <footer className="draft-review-footer">
      {!remaining && omitted.length > 0 && <div className="draft-omitted" role="status">
        <p>No accepted quote from</p>
        {omitted.map(s => <button key={s.kind + s.id} className="mr-2 underline underline-offset-2"
          onClick={() => inspect(s)}>[{draft.sources.indexOf(s) + 1}] {s.title}</button>)}
      </div>}
      {remaining > 0 ? <button className="draft-next" onClick={nextDecision}>
        Next decision <ChevronDown size={15} aria-hidden /></button>
        : <p role="status">{problem || (rewrite && (review.from || review.to !== draft.text.length)
          ? 'Replaces only your selection.' : 'Replaces the draft text. Originals stay unchanged.')}</p>}
      <div className="draft-actions">
        <button className="set-btn-ghost" aria-label="Dismiss suggestions" onClick={() => change(null)}>Dismiss</button>
        <button disabled={!!problem} className="set-btn-primary" onClick={() => apply(text)}>Apply to draft</button>
      </div>
    </footer>
  </div>;
}
