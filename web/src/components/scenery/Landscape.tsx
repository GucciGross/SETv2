import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, ImageOff, Images } from 'lucide-react';
import { activeBot } from '../../lib/botLooks';
import { useApp } from '../../stores/app';
import './landscape.css';

const scenes = { lookout: 'Lookout', bay: 'Bay', orbit: 'Orbit', off: 'Off' } as const;
export type HomeScene = keyof typeof scenes;

function readScene(key: string): HomeScene {
  try {
    const saved = localStorage.getItem(key);
    if (saved && Object.hasOwn(scenes, saved)) return saved as HomeScene;
  } catch { /* Storage can be disabled. The controls still work for this visit. */ }
  return 'lookout';
}

// The Dashboard remounts when the account or workspace changes. A scenery
// choice stays on this browser and never changes a teammate's workspace.
export function useHomeScene(userId: string, spaceId: string) {
  const key = 'set_home_scene:' + userId + ':' + spaceId;
  const [scene, setScene] = useState(() => readScene(key));
  const [temporary, setTemporary] = useState(false);
  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (event.key && event.key !== key) return;
      setScene(readScene(key));
      setTemporary(false);
    }
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [key]);
  function choose(value: HomeScene) {
    setScene(value);
    try {
      localStorage.setItem(key, value);
      setTemporary(false);
    } catch { setTemporary(true); }
  }
  return { scene, temporary, choose };
}

export function ScenePicker({ scene, temporary, choose }: ReturnType<typeof useHomeScene>) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  return <div className="set-scene-picker" onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
  }}>
    <button type="button" ref={trigger} aria-expanded={open} aria-controls={id}
      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm font-medium text-set-dim hover:text-set-text"
      onClick={() => setOpen(!open)}>
      <Images size={17} aria-hidden/> Scene
      <span className="sr-only"> · {scenes[scene]}</span>
    </button>
    <fieldset id={id} hidden={!open} className="min-w-0 pb-3">
      <legend className="sr-only">Home scene on this device</legend>
      <div className="flex justify-end gap-2">
        {(Object.keys(scenes) as HomeScene[]).map(value =>
          <label key={value} className="set-scene-option">
            <input type="radio" name={id} value={value} checked={scene === value}
              className="sr-only" onChange={() => choose(value)} />
            <span className="set-landscape" aria-hidden data-scene={value}>
              {value === 'off' && <ImageOff size={19} />}
              {scene === value && <Check size={17} strokeWidth={3}/>}
            </span>
            {scenes[value]}
          </label>)}
      </div>
      {temporary && <p role="status" className="mt-2 text-sm text-set-dim">Browser storage is unavailable. This scene will reset when you leave Home.</p>}
    </fieldset>
  </div>;
}

// The central 384 × 144 pixels stay visible across all crops. Match the
// cable's sag, the waterline or the launch angle in that coordinate system.
function position(scene: Exclude<HomeScene, 'off'>, fraction: number) {
  const cable = Math.round(115 + 148 * fraction);
  const [x, y] = scene === 'bay' ? [106 + 116 * fraction, 79 - 7 * fraction]
    : scene === 'orbit' ? [107 + 103 * fraction, 93 - 66 * fraction]
    : [cable - 16, 103 - .155 * cable + 6 * Math.sin(cable / 282 * Math.PI)];
  return { left: Math.round(x) / 384 * 100 + '%', top: Math.round(y) / 144 * 100 + '%' };
}

type LandscapeProps = { scene: HomeScene; progress?: [number, number]; children: ReactNode };

export function Landscape({ scene, progress, children }: LandscapeProps) {
  const animate = useApp(s => activeBot(s).animate !== false);
  const fraction = progress && progress[1] > 0 ? Math.min(1, Math.max(0, progress[0] / progress[1])) : .5;
  return <div className="set-scenery" data-scene={scene}>
    <div className="set-scenery-copy">{children}</div>
    {scene !== 'off' && <div key={scene} className="set-landscape" aria-hidden data-motion={animate}>
      <span className="set-horizon">
        <span className="set-voyager" style={position(scene, fraction)}/>
      </span>
    </div>}
  </div>;
}
