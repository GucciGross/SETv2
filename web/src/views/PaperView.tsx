import { useEffect, useMemo, useRef } from 'react';
import { ResearchEvidence, sourceUrl, useResearchRun } from '../components/ResearchEvidence';
import { useParams, Link } from 'react-router-dom';
import { marked } from 'marked';
import { api } from '../lib/api';
import { ArrowLeft, Printer, BookOpen } from 'lucide-react';

/**
 * Formatted paper view for a deep-research report: title block, abstract
 * (TL;DR), body with numbered sections and figures, and an auto-generated
 * References section mapped from the [S#] citations to the run's sources.
 * Print-optimized — Ctrl-P produces a clean PDF.
 */

// Keep document structure, text and safe links. Images may only reference this
// run's authenticated assets and never load straight from imported HTML.
function render(text:string,id:string) {
  const template=document.createElement('template');
  template.innerHTML=marked.parse(text,{async:false}) as string;
  for (const node of template.content.querySelectorAll('*')) {
    const tag=node.localName;
    if (node.namespaceURI!=='http://www.w3.org/1999/xhtml' ||
      !/^(p|h[1-6]|ul|ol|li|em|strong|del|blockquote|pre|code|table|thead|tbody|tr|th|td|br|hr|sup|a|img)$/.test(tag)) {
      node.replaceWith(document.createTextNode(node.textContent || ''));
      continue;
    }
    const href=node.getAttribute('href') ?? '', src=node.getAttribute('src') ?? '', alt=node.getAttribute('alt') ?? '';
    for (const attr of [...node.attributes]) node.removeAttribute(attr.name);
    if (tag==='a') {
      const safe=sourceUrl(href);
      if (safe) {node.setAttribute('href',safe);node.setAttribute('rel','noreferrer');node.setAttribute('target','_blank');}
    }
    if (tag==='sup') {
      node.className='cite';
      const jump=document.createElement('a');
      jump.textContent=node.textContent; jump.href='#research-evidence'; jump.title='Check source passages';
      node.replaceChildren(jump);
    }
    if (tag==='img') {
      if (src.startsWith('/api/research/'+id+'/assets/') && /^[\w-]+\.(png|jpg|jpeg)$/.test(src.slice(('/api/research/'+id+'/assets/').length))) {
        node.setAttribute('data-figure',src.slice(4));
        node.setAttribute('alt',alt);
      } else node.replaceWith(document.createTextNode(alt));
    }
  }
  return template.innerHTML;
}

export default function PaperView() {
  const { spaceId, runId } = useParams();
  const {run,error}=useResearchRun(runId);
  const body=useRef<HTMLDivElement>(null);
  const paper=useMemo(()=>buildPaper(run),[run?.id,run?.report_md,run?.revision]);

  useEffect(()=>{
    let closed=false;
    const urls:string[]=[];
    body.current?.querySelectorAll<HTMLImageElement>('img[data-figure]').forEach(async img=>{
      try {
        const response=await api.raw(img.dataset.figure!);
        if (!response.ok || !/^image\/(png|jpeg)$/.test(response.headers.get('content-type') ?? '')) return;
        const data=await response.blob();
        if (!closed) {img.src=URL.createObjectURL(data);urls.push(img.src);}
      } catch { /* Keep the descriptive alt text when access is unavailable. */ }
    });
    return ()=>{closed=true;urls.forEach(url=>URL.revokeObjectURL(url));};
  },[paper]);

  if (error) return (
    <div className="p-8 text-set-dim">
      <p className="text-red-300 text-sm mb-2">Couldn&apos;t load this paper — {error}.</p>
      <div className="flex gap-2">
        <button className="set-btn text-xs" onClick={() => location.reload()}>Retry</button>
        <Link className="set-btn-ghost text-xs underline underline-offset-2" to={`/app/space/${spaceId}/research/${runId}`}>back to the run</Link>
      </div>
    </div>
  );
  if (!run) return <div className="p-8 text-set-dim">Loading paper…</div>;
  if (run.changed) return <p className="p-8 text-set-dim" role="alert">A source changed or was removed. Run the research again before using the report.</p>;
  if (!run.report_md) return (
    <div className="p-8 text-set-dim">
      No report yet — <Link className="underline" to={`/app/space/${spaceId}/research/${runId}`}>view the run</Link>.
    </div>
  );

  return (
    <div ref={body} className="paper-shell min-h-full bg-set-bg">
      {/* Screen chrome (hidden on print) */}
      <div className="print:hidden sticky top-0 z-10 bg-set-panel/95 backdrop-blur border-b border-set-border">
        <div className="max-w-3xl mx-auto px-4 py-2.5 flex items-center gap-3">
          <Link to={`/app/space/${spaceId}/research/${runId}`} className="set-btn-ghost text-xs flex items-center gap-1">
            <ArrowLeft size={13} /> Run
          </Link>
          <span className="set-mono set-mono-dim flex-1 truncate">
            {paper.wordCount} words · {run.source_count} sources · {run.style}
          </span>
          <button className="set-btn text-xs flex items-center gap-1" onClick={() => window.print()}>
            <Printer size={12} /> PDF
          </button>
        </div>
      </div>

      <article className="paper-body max-w-3xl mx-auto px-6 py-10 sm:py-14">
        {/* Title block */}
        <header className="border-b border-set-border pb-6 mb-8">
          <div className="set-mono set-mono-dim mb-3">
            SET Deep Research · {new Date(run.created_at).toLocaleDateString()} · {paper.duration}
          </div>
          <h1 className="set-display text-3xl sm:text-[2.625rem] break-words">
            {paper.title}
          </h1>
          <p className="mt-3 text-sm text-set-dim leading-relaxed italic">{run.question}</p>
        </header>

        {/* Abstract */}
        {paper.abstract && (
          <section className="mb-8">
            <div className="set-mono set-mono-dim mb-2">Abstract</div>
            <div className="text-sm text-set-text/90 leading-relaxed border-l-2 border-set-accent/50 pl-4" dangerouslySetInnerHTML={{ __html: paper.abstract }} />
          </section>
        )}

        {/* Body */}
        <div className="paper-prose" dangerouslySetInnerHTML={{ __html: paper.body }} />

        {run.revision && <ResearchEvidence key={run.revision} id={run.id} revision={run.revision}/>}
        {/* References */}
        {paper.references.length > 0 && (
          <section className="mt-10 pt-6 border-t border-set-border">
            <div className="set-mono set-mono-dim mb-3">References</div>
            <ol className="space-y-1.5">
              {paper.references.map((ref: any, i: number) => (
                <li key={i} className="text-xs text-set-dim leading-relaxed flex gap-2">
                  <span className="set-mono-num text-set-accent/80 shrink-0">[{ref.ordinal}]</span>
                  <span className="min-w-0">
                    <a href={sourceUrl(ref.uri)} target="_blank" rel="noreferrer" className="text-set-text/80 hover:text-set-accent break-all">
                      {ref.name || ref.uri}
                    </a>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}

        <footer className="mt-10 pt-4 border-t border-set-border/60 text-[10px] text-set-dim/60 set-mono">
          Generated by SET deep research · {run.source_count} sources · {run.style} style · {paper.wordCount} words
        </footer>
      </article>
    </div>
  );
}

/** Split report_md into title / abstract / body, remap [S#] to numbered refs.
 *  Null-safe: called via useMemo before the run fetch resolves. */
function buildPaper(run: any) {
  if (!run) return { title: '', abstract: '', body: '', references: [], wordCount: 0, duration: '' };
  const mdText: string = run.report_md ?? '';
  const lines = mdText.split('\n');

  // title from first h1
  let title = run.question?.slice(0, 120) ?? 'Research report';
  for (const l of lines) {
    const m = l.match(/^#\s+(.+)$/);
    if (m) { title = m[1]; break; }
  }

  // abstract = TL;DR section (up to next ## heading)
  let abstract = '';
  const tldrIdx = lines.findIndex((l) => /^##?\s*(TL;DR|Abstract)/i.test(l));
  if (tldrIdx >= 0) {
    const buf: string[] = [];
    for (let i = tldrIdx + 1; i < lines.length; i++) {
      if (/^##\s/.test(lines[i])) break;
      buf.push(lines[i]);
    }
    abstract = buf.join('\n').trim();
  }

  // references: map [S#] indices to the run's sources in order
  const sources = (run.sources ?? []).filter(Boolean);
  const used = new Set<number>();
  const bodyMd = mdText.replace(/\[S(\d+)\]/g, (_m, n) => {
    const idx = parseInt(n, 10) - 1;
    if (sources.some((s:any)=>s.ordinal===idx+1)) {
      used.add(idx);
      return `<sup class="cite">[${idx + 1}]</sup>`;
    }
    return '[S' + n + ' missing]';
  });

  // strip the TL;DR block from body (it's the abstract now)
  let body = bodyMd;
  if (tldrIdx >= 0) {
    const before = lines.slice(0, tldrIdx);
    let end = lines.length;
    for (let i = tldrIdx + 1; i < lines.length; i++) {
      if (/^##\s/.test(lines[i])) { end = i; break; }
    }
    body = [...before, ...lines.slice(end)].join('\n').replace(/^#\s+.+$/m, '').trim();
    // re-apply citation remap for this path
    body = body.replace(/\[S(\d+)\]/g, (_m, n) => {
      const idx = parseInt(n, 10) - 1;
      return sources.some((s:any)=>s.ordinal===idx+1) ? `<sup class="cite">[${idx + 1}]</sup>` : '[S' + n + ' missing]';
    });
  }

  // references list: sources actually cited (or all, if few)
  const references = sources.filter((s:any)=>!used.size || used.has(s.ordinal-1));

  const wordCount = mdText.split(/\s+/).filter(Boolean).length;
  const mins = run.progress?.pages_budget ? `${run.progress.pages_visited ?? 0} pages read` : '';

  return {
    title,
    abstract: abstract ? render(abstract,run.id) : '',
    body: render(body,run.id),
    references,
    wordCount,
    duration: mins,
  };
}
