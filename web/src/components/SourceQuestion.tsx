import { useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { answerChoices, maxQuestion, type Answer, type QuestionSource } from '../lib/sourceQuestion';

export function SourceQuestion({ source, scope, topic, onTopic, answer, onAnswer, practice }: {
  practice?: boolean;
  source: QuestionSource;
  scope: string;
  topic: string;
  onTopic: (value: string) => void;
  answer: Answer;
  onAnswer: (value: Answer) => void;
}) {
  const page = source.kind === 'page';
  const quiz = practice && answer === 'Quiz me';
  return <section aria-label="Question details" className="my-4">
    <div className="border-y border-set-border py-3">
      <h3 className="font-semibold">{source.title || 'Untitled'}</h3>
      {!quiz && <p className="mt-0.5 text-set-dim">{scope}</p>}
    </div>
    <label className="mt-4 block">
      <span className="font-semibold">{quiz ? 'Keywords' : page ? 'Question' : 'Topic or question'}</span>
      {(quiz || page) && <span className="text-set-dim"> · Optional</span>}
      {quiz ? <input className="set-input mt-1.5 block min-h-11 w-full text-base" type="search" maxLength={120}
        autoComplete="off" value={topic} onChange={e => onTopic(e.target.value)} placeholder="Any topic"/> :
        <textarea className="set-input mt-1.5 block min-h-20 resize-y !text-base" rows={2} maxLength={maxQuestion}
        value={topic} onChange={e => onTopic(e.target.value)} required={!page}
        placeholder={page ? 'Leave blank for the main points' : 'What should the agent look for?'}/>}
    </label>
    {!quiz && <div className="mt-2 flex flex-wrap gap-1 rounded-lg border border-set-border bg-set-bg p-1" role="group" aria-label="Answer format">
      {answerChoices.filter(option => !practice || option !== 'Quiz me').map(option => <button type="button" key={option} onClick={() => onAnswer(option)}
        className="min-h-11 flex-1 whitespace-nowrap rounded-md px-2 font-medium text-set-dim hover:text-set-text aria-pressed:bg-set-panel aria-pressed:text-set-accent aria-pressed:shadow-sm"
        aria-pressed={answer === option}>{option}</button>)}
    </div>}
  </section>;
}

// The entire template can be inspected and manually copied even when clipboard
// permission is blocked. Mount a fresh control when the prompt changes.
export function SourcePrompt({ question, canCopy }: { question: string; canCopy: boolean }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle');
  const preview = useRef<HTMLDetailsElement>(null);
  const text = useRef<HTMLElement>(null);
  async function copy() {
    if (!question) return;
    try {
      await navigator.clipboard.writeText(question);
      setStatus('copied');
    } catch {
      if (!preview.current || !text.current) return;
      preview.current.open = true;
      const range = document.createRange();
      range.selectNodeContents(text.current);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      setStatus('manual');
    }
  }
  return <div className="flex flex-wrap items-start justify-between gap-x-2">
    {canCopy && <button type="button" disabled={!question} onClick={copy} aria-label="Copy question"
      className="set-btn inline-flex min-h-11 items-center gap-2 text-sm font-medium">
      {status === 'copied' ? <Check size={16} aria-hidden/> : <Copy size={16} aria-hidden/>}
      <span aria-live="polite">{status === 'copied' ? 'Copied' : 'Copy question'}</span>
    </button>}
    {question && <details ref={preview} className="min-w-0 open:w-full">
      <summary className="flex min-h-11 cursor-pointer items-center font-medium text-set-dim underline underline-offset-4">Preview prompt</summary>
      {status === 'manual' && <p className="mt-1 text-set-dim" role="status">Copy the selected text manually.</p>}
      <code ref={text} className="block max-h-48 select-text overflow-y-auto whitespace-pre-wrap rounded-lg border border-set-border bg-set-bg p-3 text-[.8125rem]">{question}</code>
    </details>}
  </div>;
}
