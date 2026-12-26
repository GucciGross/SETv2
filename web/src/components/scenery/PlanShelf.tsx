import { useApp } from '../../stores/app';
import { activeBot } from '../../lib/botLooks';
import { planOptions, type Plan, type Section } from '../../lib/workPlan';
import Mascot from '../Mascot';
import { useHomeScene } from './Landscape';
import './planShelf.css';

const folders: Record<Section, [string, string]> = {
  learning: ['#fac04c', '#a35024'], inbox: ['#9daefa', '#5457aa'], agents: ['#69dcc3', '#24886e'],
  tasks: ['#ee8973', '#b8433b'], recent: ['#bba5f9', '#6c55ac'], review: ['#ffcd87', '#b6663b'],
};

// A filled file represents one selected section. The tab on top appears
// only after that section returns items. The text is independent of the art.
export function PlanShelf({ space, user, keys, plan, busy, count }: {
  space: string; user: string; keys: Section[]; plan?: Plan; busy: boolean; count?: number;
}) {
  const bot = useApp(activeBot);
  const { scene } = useHomeScene(user, space);
  const total = plan?.groups.reduce((sum, group) => sum + group.items.length, 0) ?? 0;
  const details = plan ? count + ' selected · ' +
    plan.at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : keys.length + (keys.length === 1 ? ' source' : ' sources');
  return <header className="set-plan-shelf" data-scene={scene}>
    <div className="relative z-10 min-w-0">
      <h2 className="set-display text-2xl leading-tight">{busy ? 'Collecting…' : !plan ? 'Plan preview'
        : total ? total + (total === 1 ? ' item' : ' items') : plan.failed.length ? 'Partial plan' : 'No matches'}</h2>
      <p role="status" className="mt-1 text-sm">{details}</p>
    </div>
    {scene !== 'off' && <div className="set-plan-desk" aria-hidden data-motion={bot.animate !== false}>
      {bot.enabled !== false && <div className="set-plan-mascot">
        <Mascot config={bot} size={52} still mood={busy ? 'thinking' : 'idle'}/>
      </div>}
      <svg viewBox="0 0 64 42" shapeRendering="crispEdges" fill="#292043">
        <path d="M6 12h52v25H6z"/>
        <path fill="#844855" d="M8 14h48v21H8z"/>
        <path fill="#f6a562" d="M8 14h48v2H8z"/>
        <path fill="#47304e" d="M10 16h44v15H10z"/>
        {(Object.keys(planOptions) as Section[]).map((key, i) => {
          const [paper, shadow] = folders[key];
          const active = keys.includes(key);
          const ready = !!plan?.groups.some(g => g.key === key && g.items.length);
          return <g key={key} transform={'translate(' + (10 + 7 * i) + ' 0)'}>
            <g className="set-plan-file" data-filled={active}>
              {active && ready && <path fill="#fff2c4" d="M2 0h3v5H2z"/>}
              <path d="M1 3h5v3h1v25H0V6h1z"/>
              <path fill={active ? shadow : '#5b4364'} d="M2 4h3v3h1v23H1V7h1z"/>
              <path fill={active ? paper : '#715980'} d="M2 4h3v3H2zM1 7h4v22H1z"/>
              {active && <path fill="#fff1c2" d="M1 9h4v4H1zM1 16h4v1H1z"/>}
            </g>
          </g>;
        })}
        <path d="M5 22h54v15H5zM0 37h64v5H0z"/>
        <path fill="#844855" d="M1 38h62v2H1z"/>
        <path fill="#f6a562" d="M1 38h62v1H1z"/>
        <path fill="#bf6647" d="M7 24h50v11H7z"/>
        <path fill="#e5894b" d="M7 24h50v9H7z"/>
        <path fill="#ffcf79" d="M7 24h50v1H7zM22 26h20v6H22z"/>
        <path fill="#653348" d="M23 27h18v4H23z"/>
        <path fill="#fff2c4" d="M25 28h14v2H25z"/>
      </svg>
    </div>}
  </header>;
}
