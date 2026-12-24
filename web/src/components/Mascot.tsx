import { useEffect, useId, useRef, useState } from 'react';
import { BLOUB_TARGETS, blendParams, sampleBloub, type BloubFrame, type BloubParams } from '../lib/bloub';

import type { MascotConfig, MascotMood } from '../lib/botLooks';
import { Animal, darken, lighten } from './bot/Artwork';
import { FaceDetails, Headwear, Outfit } from './bot/Wardrobe';

export { DEFAULT_MASCOT, type MascotConfig, type MascotMood } from '../lib/botLooks';

/**
 * Copilot mascot — a layered, expressive desk pet with role-aware moods.
 * Concept inspired by OpenMausBot (Apache-2.0); artwork is original parametric SVG.
 * The "bloub" species is a morphing radial-profile blob (see lib/bloub.ts).
 */

interface MascotProps {
  config: MascotConfig;
  mood?: MascotMood;
  size?: number;
  /** Settings preview renders even when the mascot is turned off. */
  preview?: boolean;
  /** Character picker thumbnails don't need animation loops. */
  still?: boolean;
}

/** Confetti shared by every species when celebrating. */
function CelebrateSparkles() {
  return (
    <g className="mascot-bubbles">
      <path d="M 12 24 l 2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 Z" fill="#ffd76a" />
      <path d="M 88 34 l 1.6 4 4 1.6 -4 1.6 -1.6 4 -1.6 -4 -4 -1.6 4 -1.6 Z" fill="#8be28b" />
      <circle cx={82} cy={12} r={2.4} fill="#ff8fa8" />
    </g>
  );
}

/** Morphing blob species — engine-driven, eyes cut as mask holes (lib/bloub.ts). */
function BloubMascot({ config: c, mood = 'idle', size, still }: MascotProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const paramsRef = useRef<BloubParams>({ ...BLOUB_TARGETS.idle });
  const [frame, setFrame] = useState<BloubFrame>(() => sampleBloub(0.7, BLOUB_TARGETS[mood], c.eyes, mood));

  useEffect(() => {
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still || reduced) {
      paramsRef.current = { ...BLOUB_TARGETS[mood] };
      setFrame(sampleBloub(0.7, paramsRef.current, c.eyes, mood));
      return;
    }
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      paramsRef.current = blendParams(paramsRef.current, BLOUB_TARGETS[mood], dt);
      setFrame(sampleBloub(now / 1000, paramsRef.current, c.eyes, mood));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [mood, c.eyes, still]);

  const body = darken(c.bodyColor, 0.88);
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" data-still={still} role="img" aria-label={`${c.name} the bloub`} style={{ overflow: 'visible' }}>
      <defs>
        <mask id={`bloub-${uid}`}>
          <rect x={-40} y={-40} width={180} height={180} fill="#fff" />
          {frame.eyes.map((e, i) => (
            <path
              key={i}
              d={e.path}
              fill="#000"
              transform={`translate(${e.x.toFixed(2)} ${e.y.toFixed(2)}) rotate(${e.rot}) scale(1 ${Math.max(e.open, 0.06).toFixed(3)})`}
            />
          ))}
        </mask>
      </defs>

      {/* ground shadow — shrinks while airborne */}
      <ellipse data-shadow="" cx={50} cy={88} rx={20 * frame.shadow} ry={4 * frame.shadow + 0.8} fill="#000" opacity={0.26 * frame.shadow + 0.05} />

      {/* body with eye holes cut through */}
      <path d={frame.bodyPath} fill={body} mask={`url(#bloub-${uid})`} />

      {/* comet orbit while thinking */}
      {frame.comet && (
        <g>
          {frame.comet.trail.map((t, i) => (
            <circle key={i} cx={t.x.toFixed(2)} cy={t.y.toFixed(2)} r={t.r.toFixed(2)} fill={c.accentColor} opacity={t.opacity.toFixed(2)} />
          ))}
          <circle cx={frame.comet.x.toFixed(2)} cy={frame.comet.y.toFixed(2)} r={frame.comet.r} fill={c.accentColor} />
        </g>
      )}

      {mood === 'celebrating' && <CelebrateSparkles />}
      <g transform={`translate(0 ${frame.lift})`}>
        <g transform="translate(0 3)">
          <FaceDetails c={c} festive={false} />
        </g>
        <Outfit c={c} />
        <Headwear c={c} mood={mood} />
      </g>
    </svg>
  );
}

export default function Mascot({ config, mood = 'idle', size = 64, preview = false, still: thumbnail = false }: MascotProps) {
  const still = thumbnail || config.animate === false;
  // A preview and the saved bot often share a species but have different colors.
  const gradient = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [blink, setBlink] = useState(false);
  useEffect(() => {
    if (still || config.species === 'bloub' || config.eyes === 'visor' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let reopen: ReturnType<typeof setTimeout>;
    const t = setInterval(
      () => {
        setBlink(true);
        reopen = setTimeout(() => setBlink(false), 130);
      },
      2600 + Math.random() * 3000
    );
    return () => { clearInterval(t); clearTimeout(reopen); };
  }, [still, config.eyes, config.species]);

  // hooks above stay unconditional; hiding is a pure render concern
  if (!preview && config.enabled === false) return null;
  if (config.species === 'bloub') return <BloubMascot config={config} mood={mood} size={size} still={still} />;

  const c = config;
  const body = darken(c.bodyColor, 0.92);
  const bodyLight = lighten(c.bodyColor, 0.3);
  const accent = c.accentColor;
  const ink = '#14161d';
  const animClass =
    mood === 'talking' ? 'mascot-talk' : mood === 'thinking' ? 'mascot-think' : mood === 'celebrating' ? 'mascot-celebrate' : 'mascot-idle';
  const eyeY = 46;

  const Eye = ({ cx }: { cx: number }) => {
    if (c.eyes === 'visor') return null;
    if (blink && !still && mood !== 'celebrating') {
      return <path d={`M ${cx - 5} ${eyeY} q 5 3 10 0`} stroke={ink} strokeWidth={2.2} fill="none" strokeLinecap="round" />;
    }
    if (c.eyes === 'happy' || (c.eyes === 'wink' && cx > 50) || mood === 'celebrating') {
      return (
        <path d={`M ${cx - 5.5} ${eyeY + 1.5} q 5.5 -7 11 0`} stroke={ink} strokeWidth={2.6} fill="none" strokeLinecap="round" />
      );
    }
    if (c.eyes === 'stars') {
      return <g transform={`translate(${cx} ${eyeY})`}>
        <circle r="6.4" fill={ink} />
        <path d="M0-5.5L1.5-1.6L5.5 0L1.5 1.6L0 5.5L-1.5 1.6L-5.5 0L-1.5-1.6Z" fill="#ffe886" />
      </g>;
    }
    if (c.eyes === 'hearts') {
      return <g transform={`translate(${cx} ${eyeY})`}>
        <path d="M0 -3C-5 -10 -11 -1 0 6C11 -1 5 -10 0 -3Z" stroke="#a62350" strokeWidth="1.1" fill="#ef456c"/>
        <circle cx="-3" cy="-2" r="1.15" fill="#ffccde"/>
      </g>;
    }
    if (c.eyes === 'bright') {
      return <g transform={`translate(${cx} ${eyeY})`}>
        <ellipse rx="6.5" ry="7.4" fill={ink}/>
        <path d="M-5 2Q0 5 5 2Q0 11 -5 2Z" fill={lighten(accent,.24)}/>
        <circle cx="1.7" cy="-2.5" r="2.8" fill="#fff"/>
        <circle cx="-2.8" cy=".6" r="1.4" fill="#fff"/>
      </g>;
    }
    if (c.eyes === 'sleepy') {
      return <path d={`M ${cx - 5} ${eyeY - 1} q 5 5 10 0`} stroke={ink} strokeWidth={2.4} fill="none" strokeLinecap="round" />;
    }
    return (
      <g>
        <ellipse cx={cx} cy={eyeY} rx={5} ry={5.6} fill={ink} />
        <circle cx={cx + 1.6} cy={eyeY - 2} r={1.9} fill="#fff" opacity={0.95} />
        <circle cx={cx - 1.6} cy={eyeY + 2.2} r={1} fill="#fff" opacity={0.6} />
      </g>
    );
  };

  const mouth = () => {
    if (mood === 'celebrating') return <path d="M 44 56 q 6 8 12 0 q -6 2 -12 0" fill={ink} />;
    if (mood === 'talking') return <ellipse cx={50} cy={57} rx={4.6} ry={mood === 'talking' ? 3.6 : 2.4} fill={ink} />;
    if (mood === 'thinking') return <circle cx={50} cy={57.5} r={2} fill={ink} opacity={0.85} />;
    return <path d="M 46 56 q 4 3.6 8 0" stroke={ink} strokeWidth={2.2} fill="none" strokeLinecap="round" />;
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      data-still={still}
      className={still ? undefined : animClass}
      role="img"
      aria-label={`${c.name} the ${c.species}`}
      style={{ overflow: 'visible' }}
    >
      <defs>
        <radialGradient id={`mg-${gradient}`} cx="38%" cy="30%" r="80%">
          <stop offset="0%" stopColor={bodyLight} />
          <stop offset="100%" stopColor={body} />
        </radialGradient>
      </defs>

      {/* ground shadow */}
      <ellipse data-shadow="" cx={50} cy={88} rx={20} ry={4} fill="#000" opacity={0.28} />

      {/* --- species silhouettes --- */}
      <Animal config={c} paint={`url(#mg-${gradient})`} />
      {c.species === 'cat' && (
        <g>
          {/* tail */}
          <path d="M 74 72 q 14 -4 12 -18" stroke={body} strokeWidth={6} fill="none" strokeLinecap="round" className={mood === 'celebrating' ? 'mascot-tail' : ''} />
          <path d="M 74 72 q 14 -4 12 -18" stroke={accent} strokeWidth={2.4} fill="none" strokeLinecap="round" opacity={0.7} />
          {/* ears */}
          <path d="M 27 32 L 22 15 L 40 24 Z" fill={body} stroke={darken(body, 0.8)} strokeWidth={1.5} />
          <path d="M 73 32 L 78 15 L 60 24 Z" fill={body} stroke={darken(body, 0.8)} strokeWidth={1.5} />
          <path d="M 28.5 28 L 25.5 19.5 L 36 25 Z" fill={lighten(accent, 0.5)} />
          <path d="M 71.5 28 L 74.5 19.5 L 64 25 Z" fill={lighten(accent, 0.5)} />
          {/* body */}
          <ellipse cx={50} cy={54} rx={27} ry={30} fill={`url(#mg-${gradient})`} stroke={darken(body, 0.75)} strokeWidth={2} />
          {/* whiskers */}
          <g stroke={darken(body, 0.55)} strokeWidth={1.2} strokeLinecap="round" opacity={0.85}>
            <line x1={20} y1={52} x2={9} y2={50} />
            <line x1={20} y1={56} x2={9} y2={57} />
            <line x1={80} y1={52} x2={91} y2={50} />
            <line x1={80} y1={56} x2={91} y2={57} />
          </g>
        </g>
      )}
      {c.species === 'mouse' && (
        <g>
          {/* curly tail */}
          <path d="M 72 74 q 16 2 14 -12 q -1 -8 -9 -6" stroke={body} strokeWidth={4.4} fill="none" strokeLinecap="round" />
          {/* big round ears */}
          <circle cx={24} cy={26} r={13.5} fill={body} stroke={darken(body, 0.78)} strokeWidth={2} />
          <circle cx={76} cy={26} r={13.5} fill={body} stroke={darken(body, 0.78)} strokeWidth={2} />
          <circle cx={24} cy={26} r={7.5} fill={lighten(accent, 0.45)} />
          <circle cx={76} cy={26} r={7.5} fill={lighten(accent, 0.45)} />
          {/* body */}
          <ellipse cx={50} cy={56} rx={25} ry={28} fill={`url(#mg-${gradient})`} stroke={darken(body, 0.75)} strokeWidth={2} />
        </g>
      )}
      {c.species === 'blob' && (
        <g>
          <path
            d="M 50 24 C 72 22 84 38 82 56 C 80 76 66 86 50 85 C 33 84 18 74 18 55 C 18 37 30 26 50 24 Z"
            fill={`url(#mg-${gradient})`}
            stroke={darken(body, 0.75)}
            strokeWidth={2}
          />
          {/* drip */}
          <ellipse cx={68} cy={22} rx={4.5} ry={5.5} fill={body} stroke={darken(body, 0.75)} strokeWidth={1.5} />
        </g>
      )}
      {c.species === 'bot' && (
        <g>
          {/* body capsule */}
          <rect x={22} y={26} width={56} height={58} rx={19} fill={`url(#mg-${gradient})`} stroke={darken(body, 0.75)} strokeWidth={2} />
          {/* chest light */}
          <rect x={41} y={70} width={18} height={4.5} rx={2.2} fill={accent} opacity={0.75} />
          <circle cx={50} cy={72.2} r={1.4} fill={lighten(accent, 0.6)} className={mood === 'thinking' ? 'mascot-antenna-dot' : ''} />
          {/* side bolts */}
          <circle cx={22} cy={44} r={2.6} fill={darken(body, 0.6)} />
          <circle cx={78} cy={44} r={2.6} fill={darken(body, 0.6)} />
          {/* feet */}
          <rect x={32} y={82} width={13} height={6} rx={3} fill={darken(body, 0.7)} />
          <rect x={55} y={82} width={13} height={6} rx={3} fill={darken(body, 0.7)} />
        </g>
      )}
      {c.species === 'dog' && (
        <g>
          {/* wagging tail */}
          <path d="M 74 70 q 15 -2 13 -16" stroke={body} strokeWidth={7} fill="none" strokeLinecap="round" className={mood === 'celebrating' ? 'mascot-tail' : ''} />
          {/* floppy ears */}
          <path d="M 27 28 q -12 4 -10 26 q 1 8 8 7 q 5 -1 6 -9 z" fill={darken(body, 0.8)} stroke={darken(body, 0.65)} strokeWidth={1.5} />
          <path d="M 73 28 q 12 4 10 26 q -1 8 -8 7 q -5 -1 -6 -9 z" fill={darken(body, 0.8)} stroke={darken(body, 0.65)} strokeWidth={1.5} />
          {/* body + snout patch */}
          <ellipse cx={50} cy={54} rx={27} ry={30} fill={`url(#mg-${gradient})`} stroke={darken(body, 0.75)} strokeWidth={2} />
          <ellipse cx={50} cy={61} rx={13} ry={10} fill={lighten(c.bodyColor, 0.6)} opacity={0.9} />
          <ellipse cx={50} cy={50} rx={5.5} ry={4} fill={ink} opacity={0.9} />
          {/* paw pads */}
          <ellipse cx={33} cy={82} rx={5} ry={3} fill={lighten(accent, 0.35)} opacity={0.8} />
          <ellipse cx={67} cy={82} rx={5} ry={3} fill={lighten(accent, 0.35)} opacity={0.8} />
        </g>
      )}
      {c.species === 'fox' && (
        <g>
          {/* bushy tail with accent tip */}
          <path d="M 72 70 q 20 2 18 -20 q -0.5 -6 -6 -5" stroke={body} strokeWidth={12} fill="none" strokeLinecap="round" className={mood === 'celebrating' ? 'mascot-tail' : ''} />
          <circle cx={87} cy={49} r={6.4} fill={lighten(accent, 0.35)} stroke={darken(body, 0.7)} strokeWidth={1.4} />
          {/* tall pointed ears, accent tips */}
          <path d="M 28 34 L 21 10 L 42 24 Z" fill={body} stroke={darken(body, 0.75)} strokeWidth={1.6} />
          <path d="M 72 34 L 79 10 L 58 24 Z" fill={body} stroke={darken(body, 0.75)} strokeWidth={1.6} />
          <path d="M 29 29 L 25 16 L 37 24 Z" fill={accent} opacity={0.85} />
          <path d="M 71 29 L 75 16 L 63 24 Z" fill={accent} opacity={0.85} />
          {/* body + white muzzle */}
          <ellipse cx={50} cy={54} rx={26} ry={29} fill={`url(#mg-${gradient})`} stroke={darken(body, 0.75)} strokeWidth={2} />
          <path d="M 38 56 q 12 12 24 0 q -4 10 -12 10 q -8 0 -12 -10 z" fill={lighten(c.bodyColor, 0.62)} opacity={0.92} />
        </g>
      )}
      {c.species === 'bird' && (
        <g>
          {/* head tuft */}
          <path d="M 46 22 q 2 -9 6 -10 M 52 22 q 4 -7 8 -7" stroke={accent} strokeWidth={2.6} fill="none" strokeLinecap="round" />
          {/* wing */}
          <path d="M 24 54 q -10 6 -4 16 q 4 6 10 2 z" fill={darken(body, 0.85)} stroke={darken(body, 0.7)} strokeWidth={1.4} className={mood === 'celebrating' ? 'mascot-wing' : ''} />
          <path d="M 76 54 q 10 6 4 16 q -4 6 -10 2 z" fill={darken(body, 0.85)} stroke={darken(body, 0.7)} strokeWidth={1.4} className={mood === 'celebrating' ? 'mascot-wing' : ''} />
          {/* round body */}
          <circle cx={50} cy={54} r={28} fill={`url(#mg-${gradient})`} stroke={darken(body, 0.75)} strokeWidth={2} />
          {/* tail feathers */}
          <path d="M 70 72 l 12 6 M 70 74 l 11 9" stroke={darken(body, 0.8)} strokeWidth={3} strokeLinecap="round" />
          {/* feet */}
          <path d="M 42 82 v 5 M 58 82 v 5 M 38 87 h 8 M 54 87 h 8" stroke={accent} strokeWidth={2.4} strokeLinecap="round" />
        </g>
      )}
      {c.species === 'dragon' && (
        <g>
          {/* tail with spade */}
          <path d="M 72 72 q 16 4 16 -12" stroke={body} strokeWidth={6.5} fill="none" strokeLinecap="round" className={mood === 'celebrating' ? 'mascot-tail' : ''} />
          <path d="M 86 52 l 7 6 l -8 5 z" fill={accent} stroke={darken(accent, 0.7)} strokeWidth={1.2} />
          {/* wings */}
          <path d="M 26 44 q -16 -14 -13 2 q 2 10 14 10 z" fill={accent} opacity={0.85} stroke={darken(accent, 0.7)} strokeWidth={1.4} className={mood === 'celebrating' ? 'mascot-wing' : ''} />
          <path d="M 74 44 q 16 -14 13 2 q -2 10 -14 10 z" fill={accent} opacity={0.85} stroke={darken(accent, 0.7)} strokeWidth={1.4} className={mood === 'celebrating' ? 'mascot-wing' : ''} />
          {/* horns */}
          <path d="M 38 28 q -4 -10 -1 -14" stroke={lighten(accent, 0.3)} strokeWidth={4} fill="none" strokeLinecap="round" />
          <path d="M 62 28 q 4 -10 1 -14" stroke={lighten(accent, 0.3)} strokeWidth={4} fill="none" strokeLinecap="round" />
          {/* body */}
          <ellipse cx={50} cy={54} rx={26} ry={29} fill={`url(#mg-${gradient})`} stroke={darken(body, 0.75)} strokeWidth={2} />
          {/* nostrils */}
          <circle cx={45} cy={51} r={1.3} fill={ink} opacity={0.8} />
          <circle cx={55} cy={51} r={1.3} fill={ink} opacity={0.8} />
          {/* belly scales */}
          <g fill={lighten(c.bodyColor, 0.58)} opacity={0.9}>
            <ellipse cx={50} cy={68} rx={12} ry={8} />
            <path d="M 42 66 q 4 -4 8 0 q 4 -4 8 0" stroke={darken(body, 0.7)} strokeWidth={1} fill="none" />
          </g>
          {/* back spikes */}
          <path d="M 30 40 l -5 -3 M 70 40 l 5 -3" stroke={lighten(accent, 0.3)} strokeWidth={2.6} strokeLinecap="round" />
        </g>
      )}
      {c.species === 'ghost' && (
        <g>
          {/* translucent floaty body with wavy hem */}
          <path
            d="M 50 22 C 70 22 80 36 80 54 L 80 78 Q 75 72 70 78 Q 65 84 60 78 Q 55 72 50 78 Q 45 84 40 78 Q 35 72 30 78 Q 26 82 22 79 L 22 54 C 22 36 30 22 50 22 Z"
            fill={`url(#mg-${gradient})`}
            stroke={darken(body, 0.75)}
            strokeWidth={2}
            opacity={0.94}
          />
          {/* inner glow */}
          <ellipse cx={50} cy={44} rx={14} ry={10} fill={lighten(c.bodyColor, 0.5)} opacity={0.28} />
        </g>
      )}

      {/* belly patch (species with their own muzzle/belly art skip it) */}
      {['cat', 'bird', 'mouse', 'blob'].includes(c.species) && (
        <ellipse cx={50} cy={66} rx={15} ry={13} fill={lighten(c.bodyColor, 0.55)} opacity={0.85} />
      )}

      {/* visor band */}
      {c.eyes === 'visor' && (
        <g>
          <rect x={28} y={40} width={44} height={13} rx={6.5} fill="#14161d" opacity={0.92} />
          {mood === 'thinking' || mood === 'talking' ? (
            <rect x={33} y={44.5} width={mood === 'talking' ? 20 : 10} height={4} rx={2} fill={lighten(accent, 0.5)} className="mascot-antenna-dot" />
          ) : (
            <rect x={33} y={44.5} width={34} height={4} rx={2} fill={lighten(accent, 0.45)} opacity={0.9} />
          )}
        </g>
      )}

      {/* eyes + face */}
      {c.eyes !== 'visor' && (
        <>
          <Eye cx={38} />
          <Eye cx={62} />
        </>
      )}
      {c.species === 'bird' || c.species === 'owl' ? (
        <g stroke={darken(accent, 0.75)} strokeWidth={1.1} strokeLinejoin="round">
          {mood === 'talking' ? <>
            <path d="M44 53H56Q50 71 44 53Z" fill={ink} />
            <path d="M47 58Q50 56 53 58Q50 64 47 58" fill="#ff9380" stroke="none" />
            <path d="M44 53L50 51L56 53L50 55Z" fill={accent} />
          </> : <path d={c.species === 'bird' ? 'M45 53H55L50 61Z' : 'M45 53L50 51L55 53L50 60Z'} fill={accent} />}
        </g>
      ) : mouth()}

      <FaceDetails c={c} festive={mood === 'celebrating' || c.eyes === 'happy'} />
      <Outfit c={c} />
      <Headwear c={c} mood={mood} />

      {/* thinking bubbles / celebrate sparkles */}
      {mood === 'thinking' && (
        <g className="mascot-bubbles">
          <circle cx={86} cy={20} r={2.6} fill={accent} opacity={0.9} />
          <circle cx={92} cy={13} r={3.4} fill={accent} opacity={0.7} />
          <circle cx={96} cy={5} r={4.2} fill={accent} opacity={0.5} />
        </g>
      )}
      {mood === 'celebrating' && <CelebrateSparkles />}
    </svg>
  );
}
