import type { ReactNode } from 'react';
import type { MascotConfig } from '../../lib/botLooks';

export const darken = (hex: string, f = 0.72) => {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * f);
  const g = Math.round(((n >> 8) & 255) * f);
  const b = Math.round((n & 255) * f);
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
};
export const lighten = (hex: string, f = 0.45) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = (c: number) => Math.round(c + (255 - c) * f);
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
};

// Paired shapes share the 100 × 100 character coordinate system.
function Pair({ children }: { children: ReactNode }) {
  return <>{children}<g transform="translate(100 0) scale(-1 1)">{children}</g></>;
}

export function Animal({ config, paint }: { config: MascotConfig; paint: string }) {
  const { bodyColor: color, accentColor: accent } = config;
  const shade = darken(color, .69);
  const trim = darken(accent, .8);
  const fur = lighten(color, .75);
  const outline = { fill: paint, stroke: shade, strokeWidth: 1.8, strokeLinejoin: 'round' as const };
  switch (config.species) {
    case 'bunny':
      return <>
        <circle cx="76" cy="69" r="9" fill={fur} stroke={shade} strokeWidth="1.5" />
        <Pair>
          <path d="M30 37C14 1 35 -9 43 28L43 37Z" {...outline} />
          <path d="M33 32C23 5 34 6 39 31Z" fill={lighten(accent, .48)} />
        </Pair>
        <path d="M22 55Q21 24 50 24T78 56Q82 84 50 84T22 55Z" {...outline}/>
        <ellipse cx="50" cy="65" rx="17" ry="14" fill={fur} />
        <path d="M46.5 52Q50 50 53.5 52L50 55Z" fill={trim}/>
        <Pair>
          <ellipse cx="32" cy="79" rx="8" ry="5.5" {...outline}/>
          <path d="M25 63Q36 61 37 70Q34 74 29 70" fill={lighten(color, .3)} stroke={shade} strokeWidth="1.25" />
        </Pair>
      </>;
    case 'frog':
      return <>
        <Pair>
          <path d="M32 66C13 58 10 79 23 81L35 80Z" fill={darken(color, .87)} stroke={shade} strokeWidth="1.8"/>
          <path d="M15 82L23 78L16 77M23 78L22 83" stroke={trim} strokeWidth="3.8" strokeLinecap="round"/>
        </Pair>
        <path d="M21 47C16 27 34 17 46 29Q50 28 54 29C66 17 84 27 79 47Q87 60 73 68Q71 84 50 84T27 68Q13 60 21 47Z" {...outline}/>
        <path d="M25 56Q50 51 75 56Q69 81 50 81T25 56" fill={fur}/>
        <Pair>
          <path d="M23 39Q23 30 32 28" stroke={lighten(color,.78)} strokeWidth="2.4" strokeLinecap="round" fill="none"/>
          <circle cx="46.8" cy="51.5" r="1.1" fill={shade}/>
          <path d="M32 68L34 79M29 82L34 79L39 82M34 79V84" fill="none" stroke={trim} strokeWidth="3.5" strokeLinecap="round"/>
        </Pair>
      </>;
    case 'owl':
      return <>
        <Pair>
          <path d="M27 65Q17 57 13 73Q12 81 29 75Z" fill={accent} stroke={trim} strokeWidth="1.6"/>
          <path d="M36 78V86M40 78V86M44 78V85" stroke={accent} strokeWidth="3.8" strokeLinecap="round"/>
        </Pair>
        <path d="M23 46Q20 32 19 19L38 26Q50 22 62 26L81 19Q80 32 77 46Q85 83 50 83T23 46Z" {...outline}/>
        <path d="M28 40C31 32 44 32 50 39C56 32 69 32 72 40Q80 55 50 63Q20 55 28 40" fill={fur}/>
        <Pair>
          <path d="M22 58Q17 78 35 77Q36 63 22 58Z" fill={shade} />
          <path d="M24 65L28 70M42 66Q45 70 48 66" stroke={fur} fill="none" strokeWidth="1.7" strokeLinecap="round"/>
        </Pair>
        <path d="M46 73Q50 77 54 73" stroke={fur} fill="none" strokeWidth="1.7" strokeLinecap="round"/>
      </>;
    case 'axolotl':
      return <>
        <Pair>
          <path d="M27 40C8 33 11 18 17 19Q26 20 29 36M24 47Q7 38 5 47Q5 55 24 52M26 56C4 57 11 76 26 63"
            fill={lighten(accent,.24)} stroke={trim} strokeWidth="1.6" strokeLinejoin="round"/>
          <path d="M26 39L17 26M25 49L11 48M25 58L16 64" fill="none" stroke={trim} strokeWidth="2" strokeLinecap="round"/>
        </Pair>
        <path d="M19 51Q19 25 50 25T81 51Q82 63 70 68Q72 83 50 83T30 68Q18 63 19 51Z" {...outline}/>
        <ellipse cx="50" cy="70" rx="12" ry="10" fill={fur}/>
        <Pair>
          <path d="M26 38Q29 33 36 32" fill="none" stroke={fur} strokeWidth="2" strokeLinecap="round"/>
          <ellipse cx="32" cy="70" rx="6" ry="4.5" {...outline}/>
          <ellipse cx="36" cy="82" rx="6.5" ry="3.5" fill={color} stroke={shade} strokeWidth="1.6"/>
        </Pair>
      </>;
    case 'raccoon':
      return <>
        <path d="M65 72Q90 78 87 53" stroke={shade} strokeWidth="16" strokeLinecap="round" fill="none"/>
        <path d="M76 74L74 60M91 64L79 59" stroke={fur} strokeWidth="5" />
        <Pair>
          <path d="M23 38Q17 6 41 27Z" {...outline}/>
          <path d="M26 33Q22 17 36 27Z" fill={trim}/>
        </Pair>
        <path d="M23 43Q24 25 50 24Q76 25 77 43L84 56L77 55L80 62L72 61Q76 84 50 84T28 61L20 62L23 55L16 56Z" {...outline}/>
        <ellipse cx="50" cy="66" rx="16" ry="13" fill={fur}/>
        <Pair>
          <path d="M23 48Q30 30 45 38L49 48Q39 57 21 53L27 50Z" fill={darken(accent,.7)} />
          <ellipse cx="38" cy="46" rx="7" ry="7.6" fill={fur}/>
          <ellipse cx="33" cy="80" rx="7" ry="4.7" fill={shade}/>
        </Pair>
        <path d="M46 52Q50 50 54 52Q50 58 46 52" fill="#242334"/>
      </>;
    case 'octopus':
      return <>
        <path d="M25 58C4 11 96 11 75 58C76 73 85 59 89 65C97 81 74 85 70 75C70 88 56 89 50 78C44 89 30 88 30 75C26 85 3 81 11 65Q16 61 19 67Q25 70 25 58Z" {...outline}/>
        <Pair>
          <path d="M41 67Q35 78 29 72M15 69Q16 74 20 73" fill="none" stroke={shade} strokeWidth="2" strokeLinecap="round"/>
          <circle cx="22" cy="76" r="2.2" fill={lighten(accent,.48)}/>
          <circle cx="38" cy="80" r="2.5" fill={lighten(accent,.48)}/>
        </Pair>
        <ellipse cx="37" cy="32" rx="5.5" ry="2.7" transform="rotate(-25 37 32)" fill={fur}/>
        <circle cx="45" cy="29" r="1.6" fill={fur}/>
      </>;
    default: return null;
  }
}
