import { Fragment, memo, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { marked, type Token, type Tokens } from 'marked';
import { X } from 'lucide-react';
import { useControlHints } from './useControlHints';
import './notebookCitations.css';

export interface Citation {
  marker: number;
  chunkId: string;
  sourceId: string;
  sourceName: string;
  pageLabel: string | null;
  heading: string;
  quote: string;
}

type Selection = { marker: number; block: number; anchor: HTMLButtonElement };
type Props = { text: string; citations?: Citation[]; sources: { id: string }[] };

// Marked handles block structure only. React escapes the content, and nothing
// supplied by the model can create a URL, media request or arbitrary element.
function render(token: Token, prose: (text: string) => ReactNode): ReactNode {
  const children = (tokens?: Token[]) => tokens?.map((child, i) =>
    <Fragment key={i}>{render(child, prose)}</Fragment>);
  switch (token.type) {
    case 'space': case 'def': return null;
    case 'text': return 'tokens' in token && token.tokens ? children(token.tokens) : prose(token.raw);
    case 'paragraph': return <p>{children(token.tokens)}</p>;
    case 'heading': return token.depth === 1 ? <h2>{children(token.tokens)}</h2> : <h3>{children(token.tokens)}</h3>;
    case 'strong': return <strong>{children(token.tokens)}</strong>;
    case 'em': return <em>{children(token.tokens)}</em>;
    case 'del': return <s>{children(token.tokens)}</s>;
    case 'br': return <br />;
    case 'hr': return <hr />;
    case 'code': return <pre><code>{token.text}</code></pre>;
    case 'codespan': return <code>{token.raw.replace(/^`+|`+$/g, '')}</code>;
    case 'blockquote': return <blockquote>{children(token.tokens)}</blockquote>;
    case 'list': return token.ordered ? <ol start={token.start || 1}>{children(token.items)}</ol> : <ul>{children(token.items)}</ul>;
    case 'list_item': return <li>{token.task && (token.checked ? '☑ ' : '☐ ')}{children(token.tokens)}</li>;
    case 'table': return <div className="overflow-x-auto"><table>
      <thead><tr>{token.header.map((cell: Tokens.TableCell, i: number) => <th key={i}>{children(cell.tokens)}</th>)}</tr></thead>
      <tbody>{token.rows.map((row: Tokens.TableCell[], i: number) => <tr key={i}>
        {row.map((cell, j) => <td key={j}>{children(cell.tokens)}</td>)}
      </tr>)}</tbody>
    </table></div>;
    case 'image': case 'link': case 'escape': return token.text;
    default: return token.raw;
  }
}

// The source reader uses the same restricted formatting as notebook answers.
// Keep bracketed numbers literal and never open URLs from imported content.
export const SourceText = memo(function SourceText({ text }: { text: string }) {
  try {
    return <>{marked.lexer(text).map((token, i) =>
      <Fragment key={i}>{render(token, value => value)}</Fragment>)}</>;
  } catch {
    return <div className="whitespace-pre-wrap">{text}</div>;
  }
});

function name(c: Citation) {
  return `[${c.marker}] ${c.sourceName}${c.pageLabel ? ` · ${c.pageLabel}` : ''}`;
}

function Excerpt({ id, citation, anchor, close }: {
  id: string; citation: Citation; anchor: HTMLButtonElement; close: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = panel.current!;
    const trigger = anchor.getBoundingClientRect();
    const left = trigger.left + trigger.width / 2 - element.getBoundingClientRect().left;
    element.style.transformOrigin = `${left}px top`;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'nearest' });
  }, [anchor]);
  return <section id={id} ref={panel} tabIndex={-1} aria-label={`Source excerpt ${name(citation)}`}
    className="notebook-excerpt relative my-2 border-l-2 border-set-accent rounded-r-lg bg-set-panel2 px-3 py-3 text-sm">
    <div className="pr-10 font-semibold">{name(citation)}</div>
    {citation.heading && <div className="pr-10 text-xs text-set-dim mt-1">{citation.heading}</div>}
    <button type="button" aria-label="Close source excerpt" className="set-btn-ghost absolute top-0 right-0 grid place-items-center size-11"
      onClick={close}><X size={17} aria-hidden /></button>
    <blockquote className="mt-2 whitespace-pre-wrap leading-relaxed">{citation.quote}</blockquote>
  </section>;
}

// A hit is a retrieved excerpt. It becomes a reference only if the answer
// actually names its number in prose. Numbers are local to each answer.
export default memo(function NotebookCitations({ text, citations = [], sources }: Props) {
  const id = useId();
  const hints = useControlHints();
  const [selected, select] = useState<Selection>();
  const [pointed, point] = useState<number>();
  const tokens = useMemo(() => {
    try { return marked.lexer(text); }
    catch { return [{ type: 'text', raw: text, text }]; }
  }, [text]);

  const excerpts = new Map<number, Citation>();
  for (const c of citations) {
    if (!Number.isSafeInteger(c?.marker) || c.marker < 1 || !c.chunkId || !sources.some(s => s.id === c.sourceId)
      || typeof c.sourceName !== 'string' || !c.sourceName.trim() || typeof c.quote !== 'string' || !c.quote.trim()
      || (c.heading != null && typeof c.heading !== 'string') || (c.pageLabel != null && typeof c.pageLabel !== 'string')
      || citations.some(other => other !== c && other?.marker === c.marker)) continue;
    excerpts.set(c.marker, c);
  }

  const used = new Set<number>();
  const active = selected && excerpts.get(selected.marker);
  function close() {
    select(undefined);
    selected?.anchor.focus();
    hints.hide();
  }
  function reference(c: Citation, block: number, inline: boolean) {
    const expanded = active?.marker === c.marker;
    const hint = `${name(c)} · ${c.quote}`.replace(/\s+/g, ' ');
    return <button key={c.marker} type="button" className={`notebook-reference ${inline ? 'inline-marker' : 'source-name'}`}
      aria-label={name(c)} aria-expanded={expanded} aria-controls={expanded ? id : undefined}
      data-highlight={pointed === c.marker || undefined}
      data-hint={expanded ? undefined : (hint.length > 145 ? hint.slice(0, 144) + '…' : hint).replace(/\S{28}/g, '$&\u200b')}
      onPointerEnter={e => { if (e.pointerType === 'mouse') point(c.marker); }}
      onPointerLeave={() => point(undefined)}
      onFocus={() => point(c.marker)} onBlur={() => point(undefined)}
      onClick={e => {
        hints.hide();
        select(expanded ? undefined : { marker: c.marker, block, anchor: e.currentTarget });
      }}>
      [{c.marker}]{!inline && <span className="truncate">{c.sourceName}{c.pageLabel ? ` · ${c.pageLabel}` : ''}</span>}
    </button>;
  }
  function preview(block: number) {
    return active && selected?.block === block &&
      <Excerpt key={active.marker} id={id} citation={active} anchor={selected.anchor} close={close} />;
  }

  const answer = tokens.map((token, block) => {
    const body = render(token, value => value.split(/(\[[1-9]\d*\])/g).map((part, i) => {
      const citation = i % 2 ? excerpts.get(Number(part.slice(1, -1))) : undefined;
      if (!citation) return part;
      used.add(citation.marker);
      return <Fragment key={i}>{reference(citation, block, true)}</Fragment>;
    }));
    return <Fragment key={block}><div className="prose-set text-sm max-w-none">{body}</div>{preview(block)}</Fragment>;
  });
  const others = [...excerpts.values()].filter(c => !used.has(c.marker));
  return <div className="notebook-answer [overflow-wrap:anywhere]" {...hints.events} onKeyDown={e => {
    if (e.key === 'Escape' && active) { e.stopPropagation(); close(); }
    else hints.events.onKeyDown?.(e);
  }}>
    {answer}
    {used.size > 0 && <div role="group" aria-label="Cited excerpts" className="flex flex-wrap gap-1.5 mt-2">
      {[...used].map(marker => reference(excerpts.get(marker)!, -1, false))}
    </div>}
    {preview(-1)}
    {others.length > 0 && <details className="mt-2" onToggle={e => {
      if (!e.currentTarget.open && selected?.block === -2) select(undefined);
    }}>
      <summary className="cursor-pointer text-xs text-set-dim py-2">{used.size ? 'Other retrieved excerpts' : 'Retrieved excerpts'} ({others.length})</summary>
      <div className="flex flex-wrap gap-1.5">{others.map(c => reference(c, -2, false))}</div>
      {preview(-2)}
    </details>}
    {hints.hint}
  </div>;
});
