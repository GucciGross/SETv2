import { useState } from 'react';

type Source = { title: string; markdown: string; releaseId?: string | null };

export default function Passage({
  doc,
  value,
  change,
}: {
  doc: Source;
  value: string;
  change: (s: string) => void;
}) {
  const [open, expand] = useState(!value);
  const [range, pick] = useState('');
  const paragraphs = doc.markdown
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const current = !!value && doc.markdown.includes(value);
  return (
    <div className="memory-evidence">
      <div className="flex items-center justify-between gap-2">
        <strong>{doc.title || 'Untitled'}</strong>
        <button
          type="button"
          className="set-btn-ghost shrink-0"
          onClick={() => expand(!open)}
          aria-expanded={open}
        >
          {open ? 'Close source' : 'Change passage'}
        </button>
      </div>
      {doc.releaseId && (
        <p className="text-sm text-set-dim">Approved edition · {doc.releaseId.slice(0, 8)}</p>
      )}
      {value && (
        <blockquote className="max-h-44 overflow-y-auto overscroll-contain" tabIndex={0}>
          {value}
        </blockquote>
      )}
      {!!value && !current && <p role="alert">The source changed. Choose a current passage.</p>}
      {open && (
        <>
          {!paragraphs.length ? (
            <p>No text in this source. Choose a different one.</p>
          ) : (
            <>
              <label>
                Select a passage
                <textarea
                  readOnly
                  rows={5}
                  value={doc.markdown}
                  className="set-input"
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
                  disabled={!range || range.length > 1600}
                  onClick={() => {
                    change(range);
                    expand(false);
                  }}
                >
                  Use selection
                </button>
                {range.length > 1600 ? (
                  <span>Choose up to 1,600 characters.</span>
                ) : (
                  paragraphs[0].length <= 1600 && (
                    <button
                      type="button"
                      className="set-btn-ghost"
                      onClick={() => {
                        change(paragraphs[0]);
                        expand(false);
                      }}
                    >
                      Use first paragraph
                    </button>
                  )
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
