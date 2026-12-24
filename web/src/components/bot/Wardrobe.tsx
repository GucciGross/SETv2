import type { MascotConfig, MascotMood } from '../../lib/botLooks';
import { darken, lighten } from './Artwork';

export function Headwear({ c, mood }: { c: MascotConfig; mood: MascotMood }) {
  const accent = c.gearColor ?? c.accentColor;
  const trim = darken(accent, .68);
  const gold = c.gearColor ?? '#ffcf5c';
  return (
    <>
      {c.accessory === 'antenna' && (
        <g className={mood === 'thinking' ? 'mascot-antenna' : ''}>
          <line x1={50} y1={c.species === 'cat' ? 22 : 26} x2={50} y2={11} stroke={accent} strokeWidth={2.6} strokeLinecap="round" />
          <circle cx={50} cy={9} r={4.2} fill={accent} className={mood === 'thinking' ? 'mascot-antenna-dot' : ''} />
          <circle cx={48.6} cy={7.6} r={1.4} fill="#fff" opacity={0.8} />
        </g>
      )}
      {c.accessory === 'halo' && <ellipse className="mascot-halo" cx={50} cy={11} rx={14} ry={4.2} fill="none" stroke={gold} strokeWidth={3.2} />}
      {c.accessory === 'party' && (
        <g>
          <polygon points="56,26 56,6 74,16" fill={c.gearColor ?? "#ff6b8a"} />
          <polygon points="57,24 57,9 69,16.5" fill="#ff9db4" opacity={0.8} />
          <circle cx={74} cy={16} r={2.6} fill="#ffd76a" className="mascot-antenna-dot" />
        </g>
      )}
      {c.accessory === 'headphones' && (
        <g>
          <path d={`M 21 48 C 21 20 79 20 79 48`} stroke={accent} strokeWidth={5} fill="none" strokeLinecap="round" />
          <rect x={13} y={44} width={11} height={18} rx={5} fill={accent} stroke={darken(accent, 0.7)} strokeWidth={1.5} />
          <rect x={76} y={44} width={11} height={18} rx={5} fill={accent} stroke={darken(accent, 0.7)} strokeWidth={1.5} />
          <circle cx={18.5} cy={53} r={2.4} fill={lighten(accent, 0.55)} />
          <circle cx={81.5} cy={53} r={2.4} fill={lighten(accent, 0.55)} />
        </g>
      )}
      {c.accessory === 'hardhat' && (
        <g>
          <path d="M 28 28 C 30 12 70 12 72 28 Z" fill={gold} stroke={darken(gold, .75)} strokeWidth={1.6} />
          <rect x={23} y={26.5} width={54} height={5.5} rx={2.7} fill={gold} stroke={darken(gold, .75)} strokeWidth={1.6} />
          <rect x={46.5} y={13} width={7} height={9} rx={2} fill={gold} stroke={darken(gold, .75)} strokeWidth={1.4} />
        </g>
      )}
      {c.accessory === 'bow' && (
        <g>
          <path d="M 50 24 l -14 -7 q -4 8 0 14 z" fill={accent} stroke={darken(accent, 0.7)} strokeWidth={1.3} />
          <path d="M 50 24 l 14 -7 q 4 8 0 14 z" fill={accent} stroke={darken(accent, 0.7)} strokeWidth={1.3} />
          <circle cx={50} cy={24} r={4} fill={lighten(accent, 0.4)} stroke={darken(accent, 0.7)} strokeWidth={1.2} />
        </g>
      )}
      {c.accessory === 'crown' && <g stroke={darken(gold, .7)} strokeWidth="1.2" strokeLinejoin="round">
        <path d="M32 13L42 19L50 8L58 19L68 13L65 28Q50 25 35 28Z" fill={gold}/>
        <path d="M35 25Q50 22 65 25" stroke={lighten(gold,.55)} strokeWidth="2" fill="none"/>
        {[32,50,68].map(x => <circle key={x} cx={x} cy={x === 50 ? 8 : 13} r="2.1" fill={gold}/>)}
        <path d="M50 15L53 19L50 23L47 19Z" fill={c.accentColor} stroke="none"/>
      </g>}
      {c.accessory === 'sprout' && <g stroke={c.gearColor ? trim : '#23674e'} strokeWidth="1.5" strokeLinejoin="round">
        <path d="M50 28Q50 20 53 15" strokeWidth="2.6" strokeLinecap="round" fill="none"/>
        <path d="M50 21Q36 23 34 10Q47 9 50 21Z" fill={c.gearColor ?? '#7fcc61'}/>
        <path d="M51 18Q51 6 67 6Q67 18 51 18Z" fill={c.gearColor ? lighten(accent,.3) : '#a8de69'}/>
        <path d="M50 21L42 16M52 18L60 12" strokeWidth="1.1"/>
      </g>}
      {c.accessory === 'beanie' && <g fill={accent} stroke={trim} strokeWidth="1.4">
        <path d="M28 27C28 4 72 4 72 27Z"/>
        <path d="M39 23Q39 13 46 11M61 23Q61 13 54 11M50 11V22" fill="none" stroke={lighten(accent,.22)} strokeWidth="2"/>
        <circle cx="50" cy="9" r="5" fill={lighten(accent,.44)}/>
        <path d="M26 24Q50 19 74 24L73 32Q50 28 27 32Z" fill={lighten(accent,.16)}/>
        <path d="M57 22V30L65 31V23Z" fill="#f9e9cb" strokeWidth=".9"/>
      </g>}
      {c.accessory === 'cap' && <g stroke={trim} fill={accent} strokeWidth="1.4" strokeLinejoin="round">
        <path d="M28 28C26 7 66 4 70 27Z"/>
        <circle cx="46" cy="13" r="2.5" />
        <path d="M29 28Q60 18 82 29Q77 35 61 32Z" fill={lighten(accent,.27)} />
        <path d="M48 17L50 20L53 20L50 22L50 24L48 23L45 24L46 21L43 20L46 19Z" stroke="none" fill="#fff7df" />
      </g>}
      {c.accessory === 'flower' && <g transform="translate(68 28)">
        {[0, 72, 144, 216, 288].map(a => <ellipse key={a} transform={`rotate(${a})`} cy="-6" rx="4.3" ry="5.5"
          fill={lighten(accent,.47)} stroke={trim} strokeWidth="1.1"/>)}
        <circle r="4.4" fill="#ffda59" stroke="#c87d23" strokeWidth="1.2"/>
      </g>}
    </>
  );
}

export function Outfit({ c }: { c: MascotConfig }) {
  const accent = c.gearColor ?? c.accentColor;
  const trim = darken(accent,.7);
  const outfit = c.accessory === 'scarf' ? 'scarf' : c.outfit;
  return <g strokeLinejoin="round">
      {outfit === 'scarf' && (
        <g>
          <path d="M 30 72 q 20 10 40 0 l 0 7 q -20 10 -40 0 z" fill={accent} stroke={darken(accent, 0.7)} strokeWidth={1.4} />
          <path d="M 62 76 l 6 16 l 8 -2 l -5 -14 z" fill={accent} stroke={darken(accent, 0.7)} strokeWidth={1.4} />
          <path d="M 36 74 q 14 6 28 0" stroke={lighten(accent, 0.45)} strokeWidth={1.6} fill="none" />
        </g>
      )}
      {outfit === 'bowtie' && <g fill={accent} stroke={trim} strokeWidth="1.3">
        <path d="M50 70Q33 57 35 70Q33 83 50 70Q67 83 65 70Q67 57 50 70Z"/>
        <path d="M40 69L49 70L40 72M60 69L51 70L60 72" strokeWidth="1"/>
        <rect x="46.5" y="66.6" width="7" height="7" rx="2.3" fill={lighten(accent,.36)}/>
      </g>}
      {outfit === 'bandana' && <g fill={accent} stroke={trim} strokeWidth="1.5">
        <path d="M31 65L20 69L26 74L24 81L36 73Z"/>
        <path d="M27 64Q50 71 73 64L51 83Z"/>
        <path d="M37 70L51 79L64 70" stroke={lighten(accent,.54)} strokeDasharray="2 2" fill="none"/>
      </g>}
      {outfit === 'medal' && <>
        <path d="M34 63L50 78L66 63" stroke={trim} strokeWidth="5" fill="none"/>
        <path d="M35 63L50 77L65 63" stroke={lighten(accent,.25)} strokeWidth="3" fill="none"/>
        <circle cx="50" cy="78" r="7" fill="#ffc347" stroke="#bd7427" strokeWidth="1.4"/>
        <path d="M50 73L52 76L56 76L53 79L54 83L50 81L46 83L47 79L44 76L48 76Z" fill="#fff0a2"/>
      </>}
      {outfit === 'satchel' && <g stroke={trim} strokeWidth="1.4" fill={accent}>
        <path d="M25 61Q43 71 68 74L68 79Q45 76 26 67Z"/>
        <g transform="rotate(-10 69 75)">
          <rect x="58" y="66" width="24" height="18" rx="4"/>
          <path d="M58 72V69Q58 66 62 66H78Q82 66 82 69V72Q70 79 58 72Z" fill={lighten(accent,.25)}/>
          <rect x="68" y="73" width="4" height="5" rx="1" fill="#ffcd72" strokeWidth=".9"/>
        </g>
      </g>}
      {outfit === 'collar' && <g fill={accent} stroke={trim} strokeWidth="1.4">
        <path d="M27 63Q50 69 73 63L72 69Q50 75 28 69Z"/>
        <circle cx="50" cy="73" r="5.6" fill="#ffdb68" stroke="#a65b25" />
        <path d="M47 73H53" stroke="#b47232" strokeLinecap="round"/>
      </g>}
      {outfit === 'cape' && <g fill={accent} stroke={trim} strokeWidth="1.5">
        <path d="M28 62Q50 69 72 62Q75 78 87 87L68 84L59 74L50 69L41 74L32 84L13 87Q25 78 28 62Z"/>
        <path d="M30 66L25 78M70 66L75 78" stroke={lighten(accent,.38)} fill="none"/>
        <circle cx="50" cy="68" r="4.3" fill="#ffcf69"/>
      </g>}
    </g>;
}

export function FaceDetails({ c, festive }: { c: MascotConfig; festive: boolean }) {
  const { glasses, cheeks } = c;
  const frames = c.gearColor ?? '#242436';
  return <>
    {[false, true].map(right => <g key={String(right)} transform={right ? 'translate(100 0) scale(-1 1)' : ''}>
      {(cheeks === 'blush' || ((!cheeks || cheeks === 'none') && festive)) &&
        <ellipse cx="30" cy="56.5" rx="4.8" ry="2.8" fill="#ff829e" opacity=".77"/>}
      {cheeks === 'freckles' && <path d="M28 56h.1M34 56h.1M31 59h.1" stroke={darken(c.accentColor,.52)} strokeLinecap="round" strokeWidth="2.2"/>}
      {cheeks === 'stars' && <path d="M30 52L31 56L35 57L31 58L30 62L29 58L25 57L29 56Z" fill="#fff2a9" stroke="#bd7b36" strokeWidth=".75"/>}
    </g>)}
    {glasses && glasses !== 'none' && <g stroke={frames} strokeWidth="2" fill="none">
      <path d="M46 46Q50 43 54 46M28 44L23 42M72 44L77 42" strokeLinecap="round"/>
      {[38, 62].map(x => <g key={x}>
        {glasses === 'round' ? <circle cx={x} cy="46" r="9.4"/> :
          <rect x={x-10} y="38.6" width="20" height="14.8" rx={glasses === 'shades' ? '6' : '3.6'}
            fill={glasses === 'shades' ? '#292a43' : 'none'}/>}
        <path d={`M${x+5} 41l-3 4`} stroke="#fff" strokeWidth="1.8" opacity=".65" strokeLinecap="round"/>
      </g>)}
    </g>}
  </>;
}
