import { Check, Circle } from 'lucide-react';
import { HighlightTerms } from './PassageReader';

// Show structure in a short page preview without activating links, embeds,
// HTML or inputs. Quoted evidence and the context reader stay verbatim.
export default function PassagePreview({ text, query }: { text: string; query: string }) {
  const words = (line: string) => <HighlightTerms text={line} query={query}/>;
  if (/^\s*(?:`{3,}|~{3,})/m.test(text)) return words(text);
  return <>{text.split(/\r?\n/).map((line, i) => {
    const heading = /^#{1,6}[ \t]+(.+)$/.exec(line);
    if (heading) return <strong className="mt-2 block font-semibold first:mt-0" key={i}>{words(heading[1])}</strong>;
    const task = /^[ \t]*[-*][ \t]+\[([ xX])\][ \t]+(.+)$/.exec(line);
    if (task) {
      const checked = task[1] !== ' ';
      return <span key={i} className="flex items-start gap-2 py-0.5">
        <span className="sr-only">{checked ? 'Checked task' : 'Open task'}</span>
        <span className="flex h-[1.625em] w-3.5 shrink-0 items-center text-set-dim" aria-hidden>
          {checked ? <Check size={14} strokeWidth={3}/> : <Circle size={10} className="mx-auto"/>}
        </span>
        <span className="min-w-0">{words(task[2])}</span>
      </span>;
    }
    return line.trim() ? <span className="block" key={i}>{words(line)}</span>
      : <span key={i} className="block h-2" aria-hidden/>;
  })}</>;
}
