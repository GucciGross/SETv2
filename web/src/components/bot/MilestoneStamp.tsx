import { useRef, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import type { MascotConfig } from '../../lib/botLooks';
import { Portrait, portraitPrints } from './Portrait';
import { downloadFile, pngOf } from './portraitPng';
import './stamp.css';

const labels = { path: 'PATH', daily: 'DAILY', review: 'REVIEW', quiz: 'QUIZ', edition: 'EDITION' };
export type StampKind = keyof typeof labels;

// Cut half circles directly into the paper, so the PNG has real perforations.
const edge = (x: number, y: number, n: number) =>
  ('l' + 4*x + ' ' + 4*y + 'a5 5 0 0 0 ' + 10*x + ' ' + 10*y + 'l' + 4*x + ' ' + 4*y).repeat(n);
const paper = 'M0 0' + edge(1, 0, 20) + edge(0, 1, 22) + edge(-1, 0, 20) + edge(0, -1, 22) + 'Z';

export default function MilestoneStamp({ kind, bot }: { kind: StampKind; bot: MascotConfig }) {
  const stamp = useRef<SVGSVGElement>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');

  async function save() {
    if (state === 'busy' || !stamp.current) return;
    setState('busy');
    try {
      const png = await pngOf(stamp.current, false, bot.scene && portraitPrints[bot.scene]);
      downloadFile(png, 'SET-' + kind + '-stamp.png');
      setState('idle');
    } catch {
      setState('error');
    }
  }

  return <>
    <button className="set-stamp" type="button" onClick={save} aria-busy={state === 'busy'}
      title="Download stamp (PNG)" aria-label="Download stamp (PNG)">
      <svg className="set-stamp-print" aria-hidden ref={stamp} width="360" height="396" viewBox="0 0 360 396">
        <path d={paper} fill="#fff1cc"/>
        <path d="M18 18H342V378H18Z" fill="#352135"/>
        <svg x="30" y="30" width="300" height="300">
          <Portrait bot={bot} mood="celebrating" still/>
        </svg>
        <g fill="#fff1cc" fontFamily="Arial,sans-serif" fontWeight="900" fontSize="35" letterSpacing="1">
          <text x="31" y="366">SET</text>
          <text x="328" y="366" textAnchor="end">{labels[kind]}</text>
        </g>
        <path fill="#ffb94b" d="M129 336L134 349L147 354L134 359L129 372L124 359L111 354L124 349Z"/>
      </svg>
      {bot.animate !== false && <span className="set-stamp-stars" aria-hidden><i/><i/><i/><i/></span>}
      <span className="set-stamp-save" aria-hidden>
        {state === 'busy' ? <Loader2 size={15}/> : <Download size={15}/>}
      </span>
    </button>
    {state === 'error' && <p className="col-span-full pb-2 pl-3 text-set-err" role="alert">
      Couldn’t create the PNG. <button type="button" className="min-h-11 font-medium underline" onClick={save}>Retry download</button>
    </p>}
  </>;
}
