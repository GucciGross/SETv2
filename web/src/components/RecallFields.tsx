import type { Recall } from '../lib/learningPaths';
import { confirmDialog } from './Confirm';

interface Props {
  title: string;
  value?: Recall;
  onChange: (value: Recall | undefined) => void;
}

export default function RecallFields({ title, value, onChange }: Props) {
  const suggestion = title.trim() ? 'What should you remember about “' + title.trim().slice(0, 160) + '”?' : '';

  async function toggle(checked: boolean) {
    if (checked) return onChange({ question: suggestion, answer: '' });
    if (value && (value.answer.trim() || value.question !== suggestion) && !await confirmDialog({
      title: 'Remove this recall question?', body: 'The question and answer will be removed from this lesson.',
      confirmLabel: 'Remove question', cancelLabel: 'Keep question', danger: true,
    })) return;
    onChange(undefined);
  }

  return <>
    <label className="inline-flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-set-accent" checked={!!value} onChange={e => void toggle(e.target.checked)} />
      Add recall question
    </label>
    {value && <QuestionInputs value={value} onChange={onChange} />}
  </>;
}

export function QuestionInputs({ value, onChange }: { value: Recall; onChange: (value: Recall) => void }) {
  return <div className="w-full min-w-0 space-y-3 text-sm">
      <label className="block">Question
        <textarea name="question" required maxLength={400} rows={3}
          className="set-input mt-1 block min-h-16 max-h-56 resize-y [field-sizing:content] max-md:text-base" value={value.question}
          onChange={e => onChange({ ...value, question: e.target.value })} />
      </label>
      <label className="block">Answer
        <textarea name="answer" required maxLength={1500} rows={4}
          className="set-input mt-1 block min-h-24 max-h-72 resize-y [field-sizing:content] max-md:text-base" value={value.answer}
          onChange={e => onChange({ ...value, answer: e.target.value })} />
      </label>
    </div>;
}
