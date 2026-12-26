import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Dices, Download, Heart, Shuffle } from 'lucide-react';
import { moods, randomLook, randomName, scenes, type BotDraft, type MascotMood } from '../../lib/botLooks';
import { BotOptions, label } from './BotOptions';
import { Portrait } from './Portrait';
import './customizer.css';

type Props = {
  bot: BotDraft; mood: MascotMood; setMood: (mood: MascotMood) => void;
  change: (edit: Partial<BotDraft>, group?: string) => void;
  busy: boolean; download: () => void;
  favorite?: { kept: boolean; click: () => void };
};

// Both editors use the same preview and tools. Only the personal bot
// editor can change the saved collection, chat style or celebrations.
export default function BotWorkbench({ bot, mood, setMood, change, busy, download, favorite }: Props) {
  const workbench = useRef<HTMLDivElement>(null);
  const [locked, setLocked] = useState(false);
  const id = useId();
  const scene = scenes.indexOf(bot.scene);
  const name = bot.name.trim();
  useLayoutEffect(() => {
    if (workbench.current) workbench.current.inert = busy;
  }, [busy]);
  return <div ref={workbench} className="bot-workbench">
    <div className="bot-preview">
      <div className="bot-stage">
        <Portrait bot={{ ...bot, name: name || 'Bot' }} mood={mood}/>
      </div>
      <div className="bot-scenes" role="group" aria-label="Portrait scene">
        <button type="button" aria-label="Previous scene" title="Previous scene" className="set-btn-ghost bot-icon"
          onClick={() => change({scene: scenes[(scene + scenes.length - 1) % scenes.length]})}><ChevronLeft size={18}/></button>
        <span aria-live="polite">{label(bot.scene)}</span>
        <button type="button" aria-label="Next scene" title="Next scene" className="set-btn-ghost bot-icon"
          onClick={() => change({scene: scenes[(scene + 1) % scenes.length]})}><ChevronRight size={18}/></button>
      </div>
      <div className="bot-fields">
        <div>
          <label className="bot-label" htmlFor={id}>{favorite ? 'Name' : 'Portrait name'}</label>
          <div className="relative">
            <input id={id} value={bot.name} onChange={e => change({ name: e.target.value }, 'name')}
              maxLength={40} required autoComplete="off" spellCheck={false} aria-invalid={!name}
              className="set-input min-h-11 min-w-0 pr-10 text-base"/>
            <button type="button" className="set-btn-ghost bot-icon absolute inset-y-0 right-0"
              title="Random name" aria-label="Random name" onClick={() => change({ name: randomName(name) })}><Dices size={17}/></button>
          </div>
        </div>
        <label className="min-w-0"><span className="bot-label">Preview mood</span>
          <select value={mood} onChange={e => setMood(e.target.value as MascotMood)} className="set-input min-h-11 min-w-0 px-2 text-base sm:text-sm">
            {moods.map(value => <option key={value} value={value}>{label(value)}</option>)}
          </select>
        </label>
      </div>
      <div className="bot-actions">
        <button type="button" aria-label="Randomize" title={locked ? 'Randomize this character' : 'Randomize'}
          className="set-btn bot-icon" onClick={() => { change(randomLook(bot, locked)); setMood('idle'); }}>
          <Shuffle size={16}/><span>Randomize</span>
        </button>
        {favorite && <button type="button" aria-label={favorite.kept ? 'Remove look' : 'Keep look'} disabled={!name}
          title={favorite.kept ? 'Remove look' : 'Keep look'} aria-pressed={favorite.kept} className="set-btn bot-icon"
          onClick={favorite.click}><Heart size={17} fill={favorite.kept ? 'currentColor' : 'none'}/><span>{favorite.kept ? 'Remove look' : 'Keep look'}</span>
        </button>}
        <button type="button" aria-label="Download bot" title="Download bot" aria-haspopup="dialog"
          className="set-btn bot-icon" onClick={download}><Download size={17}/></button>
      </div>
    </div>
    <BotOptions bot={bot} change={change} locked={locked} setLocked={setLocked} portraitOnly={!favorite}/>
  </div>;
}
