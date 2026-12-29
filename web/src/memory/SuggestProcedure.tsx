import { useState } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Sheet } from '../components/WorkspaceSheet';
import { useMutation, useOperation } from '../lib/operation';
import type { Evidence, Memory } from './model';

type Lesson = { pageId: string; title: string; pathId: string; releaseId: string; workingCopy: boolean };
type List = { lessons: Lesson[]; nextOffset: number | null };
type Result = { suggestionId: string; reviewUrl: string };

function Lessons({ space, item, choose }: { space: string; item: Memory; choose: (l: Lesson) => void }) {
  const [query, search] = useState('');
  const [offset, page] = useState(0);
  const list = useOperation<List>(space, 'list_sops', { query, offset });
  return (
    <>
      <label>
        Approved lesson
        <input
          className="set-input"
          type="search"
          autoComplete="off"
          maxLength={180}
          value={query}
          onChange={(e) => {
            search(e.target.value);
            page(0);
          }}
          placeholder="Find a procedure"
        />
      </label>
      {list.error ? (
        <p role="alert">
          Couldn’t load approved procedures.{' '}
          <button className="set-btn" onClick={list.reload}>
            Retry
          </button>
        </p>
      ) : list.loading ? (
        <p role="status">Finding approved lessons…</p>
      ) : list.data?.lessons.length ? (
        <ul>
          {list.data.lessons.map((l) => {
            const reason =
              l.pageId === item.sourceId
                ? 'Choose a separate source'
                : l.workingCopy
                  ? 'Has pending edits'
                  : '';
            return (
              <li key={l.pageId}>
                <button className="memory-choice" disabled={!!reason} onClick={() => choose(l)}>
                  <span>
                    {l.title}
                    {reason && <small className="block text-set-dim">{reason}</small>}
                  </span>
                  {!reason && <ChevronRight size={16} aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>No approved lessons found.</p>
      )}
      {offset > 0 && (
        <button className="set-btn" onClick={() => page(offset - 50)}>
          Previous lessons
        </button>
      )}
      {list.data?.nextOffset != null && (
        <button className="set-btn" onClick={() => page(list.data!.nextOffset!)}>
          More lessons
        </button>
      )}
    </>
  );
}

export default function SuggestProcedure({
  space,
  item,
  close,
}: {
  space: string;
  item: Memory;
  close: () => void;
}) {
  const [lesson, choose] = useState<Lesson>();
  const [wording, edit] = useState<string>();
  const [reason, explain] = useState('');
  const [result, done] = useState<Result>();
  const source = useOperation<Evidence>(space, lesson ? 'observation_source' : null, {
    sourceId: lesson?.pageId,
    sourceKind: 'page',
  });
  const request = useMutation<Result>(space);
  const text = wording ?? source.data?.markdown ?? '';
  const modified = !!wording?.trim() && wording.trim() !== source.data?.markdown.trim();
  async function propose() {
    if (!lesson || lesson.releaseId !== source.data?.releaseId || !modified || !reason.trim()) return;
    const receipt = await request.send('prepare_sop_update', {
      pageId: lesson.pageId,
      releaseId: lesson.releaseId,
      reason: reason.trim(),
      markdown: text,
      evidence: { observationId: item.observationId, version: item.version },
    });
    if (receipt) done(receipt);
  }
  return (
    <Sheet
      title={result ? 'Suggestion saved' : 'Suggest a procedure change'}
      close={close}
      busy={request.busy}
    >
      {result ? (
        <div className="set-sheet-form">
          <p>The approved lesson is unchanged. You and workspace owners can review your suggestion.</p>
          <Link to={result.reviewUrl} className="set-btn-primary">
            Review suggestion
          </Link>
        </div>
      ) : (
        <div className="set-sheet-form">
          <div className="memory-evidence">
            <strong className="text-sm">{item.sourceTitle}</strong>
            <blockquote className="max-h-32 overflow-auto" tabIndex={0}>
              {item.data?.evidence}
            </blockquote>
          </div>
          {!lesson ? (
            <Lessons space={space} item={item} choose={choose} />
          ) : (
            <>
              <button
                type="button"
                className="flex min-h-11 items-center gap-2 text-left"
                disabled={request.busy}
                onClick={() => {
                  choose(undefined);
                  edit(undefined);
                  request.clear();
                }}
              >
                <ArrowLeft className="shrink-0" size={16} aria-hidden />
                {lesson.title}
              </button>
              {source.error ? (
                <p role="alert">
                  Couldn’t check this lesson.{' '}
                  <button className="set-btn" onClick={source.reload}>
                    Retry
                  </button>
                </p>
              ) : source.loading ? (
                <p role="status">Checking the approved wording…</p>
              ) : lesson.releaseId !== source.data?.releaseId ? (
                <p role="alert">The approved edition changed. Choose the lesson again.</p>
              ) : (
                <form
                  className="set-sheet-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void propose();
                  }}
                >
                  <label>
                    Suggested wording
                    <textarea
                      className="set-input"
                      rows={5}
                      maxLength={200000}
                      value={text}
                      disabled={request.busy}
                      onChange={(e) => edit(e.target.value)}
                    />
                  </label>
                  <label>
                    Reason for the change
                    <input
                      className="set-input"
                      maxLength={500}
                      value={reason}
                      disabled={request.busy}
                      onChange={(e) => explain(e.target.value)}
                    />
                  </label>
                  <p className="text-sm text-set-dim">
                    Visible to you and workspace owners. Publishing requires a separate approval.
                  </p>
                  {request.error && <p role="alert">{request.error}</p>}
                  <footer>
                    <button
                      className="set-btn-primary"
                      disabled={!modified || !reason.trim() || request.busy}
                    >
                      {request.busy ? 'Saving…' : 'Save suggestion'}
                    </button>
                  </footer>
                </form>
              )}
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
