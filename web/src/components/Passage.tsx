import { useLayoutEffect, useRef, useState } from 'react';

type Source = { title: string; markdown: string; releaseId?: string | null };
const limit = 1600;

export default function Passage({
  doc,
  value,
  change,
}: {
  doc: Source;
  value: string;
  change: (s: string) => void;
}) {
  // Browsers can disable caret navigation inside a read-only textarea.
  // Only this working copy is editable. Both clients still submit an exact quote.
  const [copy, edit] = useState(doc.markdown);
  const [range, pick] = useState('');
  const [previous, remember] = useState('');
  const source = useRef<HTMLTextAreaElement>(null);
  const preview = useRef<HTMLQuoteElement>(null);
  const moving = useRef(false);
  const trimmed = copy !== doc.markdown;
  const passage = range || (trimmed ? copy.trim() : '');
  const first = doc.markdown.trim().split(/\n\s*\n/, 1)[0];
  const problem =
    passage.length > limit
      ? 'Choose up to 1,600 characters.'
      : passage && !doc.markdown.includes(passage)
        ? 'Keep the exact wording and order from the source.'
        : '';
  useLayoutEffect(() => {
    if (!moving.current) return;
    moving.current = false;
    (value ? preview : source).current?.focus();
  }, [value]);
  function choose(text: string) {
    moving.current = true;
    remember(value);
    edit(doc.markdown);
    pick('');
    change(text);
  }
  return (
    <div className="memory-evidence">
      <div className="flex items-center justify-between gap-2">
        <strong>{doc.title || 'Untitled'}</strong>
        {value ? (
          <button type="button" className="set-btn-ghost shrink-0" onClick={() => choose('')}>
            Change passage
          </button>
        ) : (
          previous && (
            <button type="button" className="set-btn-ghost shrink-0" onClick={() => choose(previous)}>
              Keep previous
            </button>
          )
        )}
      </div>
      {doc.releaseId && (
        <p className="text-sm text-set-dim">Approved release · {doc.releaseId.slice(0, 8)}</p>
      )}
      {value ? (
        <>
          <blockquote ref={preview} className="max-h-44 overflow-y-auto overscroll-contain" tabIndex={0}>
            {value}
          </blockquote>
          {!doc.markdown.includes(value) && <p role="alert">The source changed. Choose a current passage.</p>}
        </>
      ) : !first ? (
        <p>No text in this source. Choose a different one.</p>
      ) : (
        <>
          <label>
            Select text or trim this copy
            <textarea
              ref={source}
              rows={5}
              value={copy}
              className="set-input"
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              onChange={(e) => {
                pick('');
                edit(e.currentTarget.value);
              }}
              onSelect={(e) => {
                const el = e.currentTarget;
                pick(el.value.slice(el.selectionStart, el.selectionEnd).trim());
              }}
            />
          </label>
          <div className="flex gap-2 flex-wrap items-center">
            <button
              type="button"
              className="set-btn"
              disabled={!passage || !!problem}
              onClick={() => choose(passage)}
            >
              {range || !trimmed ? 'Use selection' : 'Use passage'}
            </button>
            {trimmed ? (
              <button
                type="button"
                className="set-btn-ghost"
                onClick={() => {
                  edit(doc.markdown);
                  pick('');
                  source.current?.focus();
                }}
              >
                Reset copy
              </button>
            ) : (
              first.length <= limit && (
                <button type="button" className="set-btn-ghost" onClick={() => choose(first)}>
                  Use first paragraph
                </button>
              )
            )}
          </div>
          {problem && (
            <p role="status" className="text-sm text-set-dim">
              {problem}
            </p>
          )}
        </>
      )}
    </div>
  );
}
