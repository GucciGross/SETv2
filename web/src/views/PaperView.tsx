import { useEffect, useMemo, useRef } from 'react';
import { ResearchEvidence, sourceUrl, useResearchRun } from '../components/ResearchEvidence';
import { useParams, Link } from 'react-router-dom';
import { marked } from 'marked';
import { api } from '../lib/api';
import { ArrowLeft, Printer } from 'lucide-react';

/**
 * Formatted paper view for a deep-research report: title block, abstract
 * (TL;DR), body with numbered sections and figures, and an auto-generated
 * References section mapped from the [S#] citations to the run's sources.
 * Print-optimized — Ctrl-P produces a clean PDF.
 */

// Keep document structure, text and safe links. Images may only reference this
// run's authenticated assets and never load straight from imported HTML.
function render(text:string,id:string,hasEvidence:boolean) {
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
      jump.textContent=node.textContent; jump.href=hasEvidence?'#research-evidence':'#research-references';
      jump.title=hasEvidence?'Check source passages':'Check references';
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
  const {run,error,retry}=useResearchRun(runId);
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

  if (!run && !error) return <p role="status" className="set-view text-set-dim">Loading paper…</p>;
  if (error || run?.changed || !run?.report_md) return (
    <div className="set-view">
      <p role={error || run?.changed ? 'alert' : 'status'} className="mb-4">
        {error || (run?.changed ? 'A source changed or was removed. Run the research again before using the report.' : 'No report yet.')}
      </p>
      <div className="flex flex-wrap gap-2">
        {error && <button className="set-btn min-h-11" onClick={retry}>Retry</button>}
        <Link className="set-btn-ghost inline-flex min-h-11 items-center underline underline-offset-2"
          to={`/app/space/${spaceId}/research` + (run?.changed || error ? '' : '/' + runId)}>
          {run?.changed || error ? 'Deep research' : 'View research run'}
        </Link>
      </div>
    </div>
  );

  return (
    <div ref={body} className="paper-shell min-h-full bg-set-bg">
      {/* Screen chrome (hidden on print) */}
      <div className="print:hidden sticky top-0 z-10 bg-set-panel/95 backdrop-blur border-b border-set-border">
        <div className="max-w-3xl mx-auto px-4 py-2.5 flex items-center gap-3">
          <Link to={`/app/space/${spaceId}/research/${runId}`} className="set-btn-ghost min-h-11 text-sm flex items-center gap-1">
            <ArrowLeft size={15} /> Research
          </Link>
          <span className="set-mono set-mono-dim flex-1 text-center">
            <span className="hidden sm:inline">{paper.wordCount.toLocaleString()} words · {run.source_count} {run.source_count === 1 ? 'source' : 'sources'} · {run.style}</span>
          </span>
          <button className="set-btn min-h-11 text-sm flex items-center gap-1.5" onClick={() => window.print()}>
            <Printer size={15} /> Print / PDF
          </button>
        </div>
      </div>

      <article className="paper-body max-w-3xl mx-auto px-4 py-6 sm:px-6 sm:py-12 [overflow-wrap:anywhere]">
        {/* Title block */}
        <header className="border-b border-set-border pb-6 mb-8">
          <div className="set-mono set-mono-dim mb-3">
            SET Deep Research · {new Date(run.created_at).toLocaleDateString()}{paper.duration && ' · ' + paper.duration}
          </div>
          <h1 className="set-display text-3xl sm:text-[2.625rem] break-words">
            {paper.title}
          </h1>
          {run.question !== paper.title && <p className="mt-3 text-base text-set-dim leading-relaxed italic">{run.question}</p>}
        </header>

        {/* Abstract */}
        {paper.abstract && (
          <section className="mb-8">
            <div className="set-mono set-mono-dim mb-2">Abstract</div>
            <div className="text-base leading-relaxed border-l-2 border-set-accent/50 pl-4" dangerouslySetInnerHTML={{ __html: paper.abstract }} />
          </section>
        )}

        {/* Body */}
        <div className="paper-prose" dangerouslySetInnerHTML={{ __html: paper.body }} />

        {run.revision && <ResearchEvidence key={run.revision} id={run.id} revision={run.revision}/>}
        {/* References */}
        {paper.references.length > 0 && (
          <section id="research-references" className="mt-10 scroll-mt-20 pt-6 border-t border-set-border">
            <h2 className="font-semibold text-lg mb-3">References</h2>
            <ol className="space-y-1.5">
              {paper.references.map((ref: any, i: number) => (
                <li key={i} className="text-sm text-set-dim leading-relaxed flex gap-2">
                  <span className="set-mono-num text-set-accent/80 shrink-0">[{ref.ordinal}]</span>
                  <span className="min-w-0">
                    <a href={sourceUrl(ref.uri)} target="_blank" rel="noreferrer" className="text-set-text hover:text-set-accent underline underline-offset-2">
                      {ref.name || ref.uri}
                    </a>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}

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
    lines.splice(tldrIdx, buf.length + 1);
  }

  // Remap the abstract and body together so every visible citation uses the same numbering.
  const sources = (run.sources ?? []).filter(Boolean);
  const ordinals = new Set(sources.map((source: { ordinal: number }) => source.ordinal));
  const used = new Set<number>();
  function section(markdown: string) {
    return render(markdown.replace(/\[S(\d+)\]/g, (_, n) => {
      const ordinal = Number(n);
      if (!ordinals.has(ordinal)) return '[S' + n + ' missing]';
      used.add(ordinal);
      return '<sup>[' + ordinal + ']</sup>';
    }), run.id, !!run.revision);
  }
  const summary = section(abstract);
  const body = section(lines.join('\n'));
  const references = sources.filter((source: { ordinal: number }) => !used.size || used.has(source.ordinal));

  const wordCount = mdText.split(/\s+/).filter(Boolean).length;
  const mins = run.progress?.pages_budget ? `${run.progress.pages_visited ?? 0} pages read` : '';

  return {
    title,
    abstract: summary,
    body,
    references,
    wordCount,
    duration: mins,
  };
}
