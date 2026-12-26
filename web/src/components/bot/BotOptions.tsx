import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeftRight, Check, Heart, LockKeyhole, LockKeyholeOpen } from 'lucide-react';
import {
  characters, cheeks, eyes, glasses, hats, lookOf, maxLooks, outfits, palettes, scenes, starterLooks,
  defaultStyle, type BotDraft, type BotLook, type ReplyStyle,
} from '../../lib/botLooks';
import { replyExample } from '../../lib/assistant';
import Mascot from '../Mascot';
import { Portrait } from './Portrait';

type Edit = (edit: Partial<BotDraft>, group?: string) => void;
const labels: Record<string, string> = { hardhat: 'Hard hat', bowtie: 'Bow tie', party: 'Flag' };
export const label = (s: string) => labels[s] ?? (s[0].toUpperCase() + s.slice(1));
const pages = ['Looks', 'Character', 'Face', 'Gear', 'Colors', 'Scene', 'Chat'] as const;
type Page = typeof pages[number];
type Part = 'species' | 'eyes' | 'cheeks' | 'glasses' | 'accessory' | 'outfit';

function ChatOptions({ bot, change }: { bot: BotDraft; change: Edit }) {
  const style = bot.assistant;
  const choose = (edit: Partial<ReplyStyle>) => change({ assistant: { ...style, ...edit } });
  return <>
    <div className="bot-subtitle">
      <h3>Personality</h3>
      <button type="button" className="set-btn-ghost bot-link"
        onClick={() => change({ assistant: defaultStyle })}>Reset chat style</button>
    </div>
    <div role="group" aria-label="Personality" className="grid grid-cols-2 gap-2">
      {(['friendly', 'direct', 'coach', 'curious'] as const).map(tone =>
        <button key={tone} type="button" className="set-btn inline-flex min-h-11 items-center justify-center gap-1.5" aria-pressed={style.tone === tone}
          onClick={() => choose({ tone })}>
          {tone === style.tone && <Check size={15} aria-hidden/>}{label(tone)}
        </button>)}
    </div>
    <div className="my-4 grid grid-cols-2 gap-2">
      <label className="min-w-0"><span className="bot-label">Answer length</span>
        <select className="set-input min-h-11 px-2" value={style.length}
          onChange={e => choose({ length: e.target.value as ReplyStyle['length'] })}>
          <option value="auto">Automatic</option>
          <option value="short">Brief</option>
          <option value="detailed">Detailed</option>
        </select>
      </label>
      <label className="min-w-0"><span className="bot-label">Teach me with</span>
        <select className="set-input min-h-11 px-2" value={style.teaching}
          onChange={e => choose({ teaching: e.target.value as ReplyStyle['teaching'] })}>
          <option value="auto">A mix</option>
          <option value="steps">Steps</option>
          <option value="example">Examples</option>
          <option value="practice">Practice</option>
        </select>
      </label>
    </div>
    <div className="rounded-xl bg-set-panel2 px-4 py-3 text-sm">
      <p className="mb-1 break-words text-xs font-semibold text-set-dim">{bot.name.trim() || 'Bot'} · Sample reply</p>
      <p aria-live="polite" className="leading-relaxed">{replyExample(style)}</p>
    </div>
    <p className="mt-3 text-sm leading-relaxed text-set-dim">
      When you chat, Ask SET sends your saved reply preferences to your AI provider.
    </p>
  </>;
}

function Choices({ bot, change, part, options, title }: {
  bot: BotLook; change: Edit; part: Part; options: readonly string[]; title: string;
}) {
  // Show the layer being edited clearly even when the bot wears sunglasses.
  const base = { ...bot, accessory: 'none', outfit: 'none', glasses: 'none', eyes: 'normal', cheeks: 'none' } as const;
  return <div role="group" aria-label={title} className="bot-grid">
    {options.map(value => {
      const selected = value === bot[part];
      return <button key={value} type="button" className="bot-option" aria-pressed={selected}
        onClick={() => change({ [part]: value })}>
        <span aria-hidden="true"><Mascot size={64} config={{ ...base, [part]: value }} still preview /></span>
        {label(value)}
        {selected && <Check className="bot-selected" size={14} strokeWidth={3} aria-hidden />}
      </button>;
    })}
  </div>;
}

function LookShelf({ looks, current, change, title }: { looks: BotLook[]; current: BotLook; change: Edit; title: string }) {
  return <div className="bot-grid" role="group" aria-label={title}>
    {looks.map((look, index) => {
      const selected = JSON.stringify(look) === JSON.stringify(current);
      return <button key={index} type="button" className="bot-option bot-look" aria-pressed={selected}
        onClick={() => change(look)} title={look.name + ' · ' + label(look.species)}>
        <span aria-hidden="true"><Portrait bot={look} mood="idle" still /></span>
        <span className="max-w-full truncate px-1">{look.name}</span>
        {selected && <Check className="bot-selected" size={14} strokeWidth={3} aria-hidden />}
      </button>;
    })}
  </div>;
}

function ColorField({ title, value, change }: { title: string; value: string; change: (newValue: string) => void }) {
  const [text, setText] = useState<string>();
  const id = useId();
  const valid = text === undefined || /^#?[a-f0-9]{6}$/i.test(text);
  function type(next: string) {
    setText(next);
    if (/^#?[a-f0-9]{6}$/i.test(next)) change('#' + next.replace('#', '').toLowerCase());
  }
  return <div>
    <label htmlFor={id} className="bot-label">{title}</label>
    <div className="bot-hex">
      <label style={{ background: value }}>
        <input type="color" aria-label={title + ' picker'} value={value}
          onChange={e => { setText(undefined); change(e.target.value); }}/>
      </label>
      <input id={id} value={text ?? value.toUpperCase()} autoComplete="off" autoCapitalize="characters"
        spellCheck={false} aria-invalid={!valid} maxLength={7}
        onChange={e => type(e.target.value)} onBlur={() => setText(undefined)}
        onKeyDown={e => {
          if (e.key === 'Escape' || e.key === 'Enter') {
            e.preventDefault();
            setText(undefined);
            e.currentTarget.blur();
          }
        }}/>
    </div>
    {!valid && <span className="text-xs text-set-err" role="status">Use 6 hex digits</span>}
  </div>;
}

function Colors({ bot, change }: { bot: BotLook; change: Edit }) {
  return <>
    <h3>Palettes</h3>
    <div role="group" aria-label="Palettes" className="bot-grid">
      {palettes.map(([title, bodyColor, accentColor]) => {
        const selected = bot.bodyColor === bodyColor && bot.accentColor === accentColor;
        return <button key={title} type="button" className="bot-option bot-palette" aria-pressed={selected}
          onClick={() => change({ bodyColor, accentColor })}>
          <span className="bot-swatch" aria-hidden><i style={{background:bodyColor}}/><i style={{background:accentColor}}/></span>
          {title}
          {selected && <Check className="bot-selected" size={14} strokeWidth={3} aria-hidden />}
        </button>;
      })}
    </div>
    <div className="bot-subtitle">
      <h3>Custom colors</h3>
      <button type="button" className="set-btn-ghost bot-link" onClick={() => change({ bodyColor: bot.accentColor, accentColor: bot.bodyColor })}>
        <ArrowLeftRight size={15}/> Swap colors
      </button>
    </div>
    <div className="bot-colors">
      <ColorField title="Body color" value={bot.bodyColor} change={v => change({ bodyColor: v }, 'bodyColor')}/>
      <ColorField title="Accent color" value={bot.accentColor} change={v => change({ accentColor: v }, 'accentColor')}/>
      <ColorField title="Gear color" value={bot.gearColor ?? bot.accentColor} change={v => change({ gearColor: v }, 'gearColor')}/>
    </div>
    <label className="bot-check mt-1">
      <input type="checkbox" checked={bot.gearColor === null}
        onChange={e => change({ gearColor: e.target.checked ? null : bot.accentColor })}/>
      Use original gear colors
    </label>
  </>;
}

export function BotOptions({ bot, change, locked, setLocked, portraitOnly }: {
  portraitOnly: boolean; bot: BotDraft; change: Edit; locked: boolean; setLocked: (locked: boolean) => void;
}) {
  const tabs: readonly Page[] = portraitOnly ? pages.filter(t => t !== 'Chat') : pages;
  const [tab, setTab] = useState<Page>('Looks');
  const tablist = useRef<HTMLDivElement>(null);
  const id = useId();
  const current = lookOf(bot);
  const grid = { bot, change };
  function navigate(e: KeyboardEvent) {
    const index = tabs.indexOf(tab);
    const target = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length,
      Home: 0, End: tabs.length - 1,
    }[e.key];
    if (target === undefined) return;
    e.preventDefault();
    setTab(tabs[target]);
    tablist.current?.querySelectorAll('button')[target].focus();
  }
  return <div className="bot-options">
    <div role="tablist" aria-label="Bot settings" ref={tablist} className="bot-tabs" onKeyDown={navigate}>
      {tabs.map(t => <button key={t} id={id+t} type="button" role="tab" tabIndex={tab === t ? 0 : -1}
        aria-controls={id} aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
    </div>
    <div key={tab} className="bot-panel" role="tabpanel" id={id} aria-labelledby={id+tab} tabIndex={0}>
      {tab === 'Looks' && <>
        {!portraitOnly && <label className="bot-check">
          <input type="checkbox" className="shrink-0" checked={bot.milestones}
            onChange={e => change({ milestones: e.target.checked })}/>
          Celebrate progress and suggest my next task
        </label>}
        {bot.looks.length > 0 && <>
          <h3>My looks <span>{bot.looks.length} / {maxLooks}</span></h3>
          <LookShelf current={current} looks={bot.looks} change={change} title="My looks"/>
        </>}
        <h3>Starter looks</h3>
        <LookShelf current={current} looks={starterLooks} change={change} title="Starter looks"/>
        {!portraitOnly && !bot.looks.length && <div className="bot-keep-hint">
          <Heart size={18} className="shrink-0" aria-hidden/>
          <span><b>Keep look</b> saves up to {maxLooks} designs in My looks.</span>
        </div>}
      </>}
      {tab === 'Scene' && <div className="bot-grid mt-4" role="group" aria-label="Portrait backgrounds">
        {scenes.map(scene => <button key={scene} type="button" className="bot-option bot-look"
          aria-pressed={bot.scene === scene} onClick={() => change({ scene })}>
          <span aria-hidden><Portrait bot={{ ...current, scene }} mood="idle" still/></span>
          <span>{label(scene)}</span>
          {bot.scene === scene && <Check className="bot-selected" size={14} strokeWidth={3} aria-hidden/>}
        </button>)}
      </div>}
      {tab === 'Character' && <>
        <div className="bot-subtitle">
          <h3>Character</h3>
          <button type="button" className="set-btn-ghost bot-link" aria-pressed={locked}
            onClick={() => setLocked(!locked)} title="Keep this character when you randomize">
            {locked ? <LockKeyhole size={15}/> : <LockKeyholeOpen size={15}/>} Lock for randomize
          </button>
        </div>
        <Choices {...grid} part="species" title="Character" options={characters}/>
      </>}
      {tab === 'Face' && <>
        <h3>Eyes</h3>
        <Choices {...grid} part="eyes" title="Eyes" options={eyes}/>
        {bot.glasses === 'shades' && <button type="button" className="bot-link set-btn-ghost" onClick={() => change({ glasses: 'none' })}>
          Remove shades to see the eyes
        </button>}
        <h3>Glasses</h3>
        <Choices {...grid} part="glasses" title="Glasses" options={glasses}/>
        <h3>Cheeks</h3>
        <Choices {...grid} part="cheeks" title="Cheeks" options={cheeks}/>
      </>}
      {tab === 'Gear' && <>
        <h3>Headwear</h3>
        <Choices {...grid} part="accessory" title="Headwear" options={hats}/>
        <h3>Outfit</h3>
        <Choices {...grid} part="outfit" title="Outfit" options={outfits}/>
      </>}
      {tab === 'Colors' && <Colors {...grid}/>}
      {tab === 'Chat' && <ChatOptions {...grid}/>}
    </div>
  </div>;
}
