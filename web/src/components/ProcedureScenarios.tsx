import { blankDecision, type DecisionItem, type UpdatePlan } from '../lib/procedureUpdate';

const rounds = { immediate: 'Initial check', delayed: 'Day seven' };
const keys = ['immediate', 'delayed'] as const;
const secondary = 'min-h-11 underline underline-offset-4';
const field = 'set-input mt-1 block w-full max-md:text-base';

export function ChoiceQuestion<T extends Omit<DecisionItem, 'explanation'> & { explanation?: string }>({ label, item, onChange }: {
  label: string; item: T; onChange: (next: T) => void;
}) {
  return <fieldset className="min-w-0 space-y-3">
    <legend className="font-semibold">{label}</legend>
    <label className="block">{item.explanation === undefined ? 'Question text' : 'What should the learner do?'}
      <textarea className={field} rows={3} maxLength={2000} value={item.question}
        onChange={e => onChange({ ...item, question: e.target.value })} />
    </label>
    <fieldset className="min-w-0">
      <legend>Select the correct choice</legend>
      {item.options.map((option, i) => <div className="flex items-center gap-1" key={i}>
        <label className="grid size-11 shrink-0 place-items-center">
          <input type="radio" className="size-4 accent-set-accent" name={label} aria-label={`Choice ${i + 1} is correct`}
            checked={i === item.answerIndex} onChange={() => onChange({ ...item, answerIndex: i })} />
        </label>
        <input className={field + ' min-w-0'} value={option} maxLength={500} aria-label={`Choice ${i + 1}`}
          onChange={e => onChange({ ...item, options: item.options.map((s, j) => j === i ? e.target.value : s) })} />
      </div>)}
      <div className="flex flex-wrap gap-x-4">
        {item.options.length < 8 && <button type="button" className={secondary}
          onClick={() => onChange({ ...item, options: [...item.options, ''] })}>Add choice</button>}
        {item.options.length > 2 && <button type="button" className={secondary}
          onClick={() => onChange({ ...item, options: item.options.slice(0, -1),
            answerIndex: item.answerIndex === item.options.length - 1 ? -1 : item.answerIndex })}>Remove last choice</button>}
      </div>
    </fieldset>
    {item.explanation !== undefined && <label className="block">Explain the decision
      <textarea className={field} rows={2} maxLength={2000} value={item.explanation}
        onChange={e => onChange({ ...item, explanation: e.target.value })} />
    </label>}
  </fieldset>;
}

type Forms = UpdatePlan['forms'];

export default function ProcedureScenarios({ forms, onChange }: { forms: Forms; onChange?: (forms: Forms) => void }) {
  if (!onChange) return forms ? <section className="space-y-3">
    <h2 className="text-base font-semibold">Decision checks</h2>
    {keys.map(round => forms[round].map((item, i) => <div key={round + i}>
      <h3 className="font-medium">{rounds[round]} {i + 1}</h3>
      <p className="whitespace-pre-wrap">{item.question}</p>
      <ol className="list-decimal pl-5">{item.options.map((option, n) => <li key={n}>
        {option}{item.answerIndex === n && <strong className="text-set-ok"> (correct)</strong>}
      </li>)}</ol>
      <p className="whitespace-pre-wrap text-set-dim">{item.explanation}</p>
    </div>))}
  </section> : <p>Acknowledgement only. This update has no decision checks.</p>;

  return <section>
    <label className="inline-flex min-h-11 items-center gap-2 text-base font-semibold">
      <input type="checkbox" checked={!!forms} className="size-4 accent-set-accent"
        onChange={() => onChange(forms ? undefined : { immediate: [blankDecision()], delayed: [blankDecision()] })} />
      Add decision checks
    </label>
    <p className="max-w-prose text-set-dim">Use a realistic exception now and a fresh example on day seven.
      Learners can practice the first scenario again on day two.</p>
    {forms && <div className="mt-4 grid gap-6 sm:grid-cols-2">
      {keys.map(round => {
        const items = forms[round];
        const save = (next: DecisionItem[]) => onChange({ ...forms, [round]: next });
        return <div key={round} className="min-w-0">
          {items.map((item, i) => <div className="border-t border-set-border py-4" key={i}>
            <ChoiceQuestion label={rounds[round] + ' ' + (i + 1)} item={item}
              onChange={v => save(items.map((q, j) => i === j ? v : q))} />
            {items.length > 1 && <button type="button" className={secondary}
              onClick={() => save(items.filter((_, j) => i !== j))}>Remove scenario {i + 1}</button>}
          </div>)}
          {items.length < 8 && <button type="button" className="set-btn min-h-11"
            onClick={() => save([...items, blankDecision()])}>Add scenario for {rounds[round].toLowerCase()}</button>}
        </div>;
      })}
    </div>}
  </section>;
}
