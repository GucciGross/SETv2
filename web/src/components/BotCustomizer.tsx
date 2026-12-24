import { useLayoutEffect, useRef, useState } from 'react';
import { Check, Dices, Pencil, RotateCcw, X } from 'lucide-react';
import { api } from '../lib/api';
import { useApp, type User } from '../stores/app';
import Mascot, { DEFAULT_MASCOT, type MascotConfig, type MascotMood } from './Mascot';
import { toast } from './Toast';

const characters = ['bot', 'cat', 'dog', 'fox', 'mouse', 'bird', 'dragon', 'ghost', 'blob', 'bloub'] as const;
const eyes = ['normal', 'happy', 'sleepy', 'visor'] as const;
const accessories = ['none', 'antenna', 'halo', 'headphones', 'hardhat', 'party', 'scarf', 'bow'] as const;
const colors = [
  ['Blueberry', DEFAULT_MASCOT.bodyColor, DEFAULT_MASCOT.accentColor],
  ['Lagoon', '#45c4bd', '#3057b9'],
  ['Clover', '#9dce66', '#247860'],
  ['Honey', '#ffc659', '#df612c'],
  ['Rose', '#ff939e', '#ad3564'],
  ['Lilac', '#bc9af8', '#673cc1'],
] as const;
const label = (value: string) => value[0].toUpperCase() + value.slice(1);

function randomBot(current: MascotConfig): MascotConfig {
  const pick = <T,>(options: readonly T[]) => options[Math.floor(Math.random() * options.length)];
  const hue = Math.floor(Math.random() * 360);
  const hsl = (h: number, s: number, l: number) => {
    const a = s * Math.min(l, 1 - l);
    const channel = (n: number) => {
      const k = (n + h / 30) % 12;
      const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return Math.round(255 * c).toString(16).padStart(2, '0');
    };
    return '#' + channel(0) + channel(8) + channel(4);
  };
  return {
    ...current,
    name: pick(['Pixel', 'Maus', 'Bit', 'Nova', 'Gears', 'Sprout', 'Ziggy', 'Tinker', 'Ember', 'Waffle', 'Comet', 'Juno', 'Rune', 'Pip', 'Bolt', 'Fern', 'Echo', 'Mochi', 'Clank', 'Widget']),
    species: pick(characters), eyes: pick(eyes), accessory: pick(accessories),
    bodyColor: hsl(hue, .65, .66),
    accentColor: hsl((hue + pick([150, 180, 210, -30, 30]) + 360) % 360, .72, .58),
  };
}

export function customizeBot() {
  window.dispatchEvent(new Event('set:customize-bot'));
}

/** Home and Copilot stay quiet when hidden. The guide always offers a way back. */
export function BotButton({ size = 40, mood, label = 'Customize bot' }: {
  size?: number; mood?: MascotMood; label?: string;
}) {
  const config = useApp(s => s.user?.mascot) ?? DEFAULT_MASCOT;
  if (config.enabled === false) return null;
  return <button type="button" aria-haspopup="dialog" aria-label={label} title="Customize bot"
    onClick={customizeBot} className="group inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl text-sm font-medium text-set-dim hover:bg-set-panel2 hover:text-set-text">
    <span className="relative inline-grid place-items-center" aria-hidden>
      <Mascot config={config} size={size} mood={mood} />
      <span className="absolute -bottom-0.5 -right-1 grid size-[18px] place-items-center rounded-full border border-set-border bg-set-panel text-set-text group-hover:text-set-accent">
        <Pencil size={10} strokeWidth={2.2} />
      </span>
    </span>
  </button>;
}

export function BotDialog({ user, close }: { user: User; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [bot, setBot] = useState<MascotConfig>(() => ({ ...DEFAULT_MASCOT, ...user.mascot }));
  const [mood, setMood] = useState<MascotMood>('idle');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = bot.name.trim();
  const visible = bot.enabled !== false;
  const change = (patch: Partial<MascotConfig>) => {
    setFailed(false);
    setBot(prev => ({ ...prev, ...patch }));
  };
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('h2')?.focus({ preventScroll: true });
    return () => el.close();
  }, []);

  async function save() {
    if (busy || !name) return;
    setBusy(true);
    setFailed(false);
    try {
      const { mascot } = await api.put<{ mascot: MascotConfig }>('/users/mascot', { ...bot, name });
      if (useApp.getState().user?.id !== user.id) return;
      useApp.setState(s => ({ user: { ...s.user!, mascot } }));
      close();
      toast(mascot.enabled === false ? 'Bot hidden. Customize it again in the quick guide.' : mascot.name + ' saved', 'ok');
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby="bot-heading" onKeyDown={e => e.stopPropagation()}
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    className="set-onboarding set-card m-auto max-h-none w-[min(46rem,calc(100%-1.25rem))] max-w-none overflow-hidden p-0 text-left text-set-text backdrop:bg-black/60">
    <form className="flex max-h-[calc(100dvh-2rem)] flex-col" onSubmit={e => { e.preventDefault(); void save(); }}>
      <div className="flex shrink-0 items-start gap-2 px-4 pb-3 pt-4 sm:px-6 sm:pt-6">
        <div className="flex-1">
          <h2 id="bot-heading" tabIndex={-1} className="set-display text-2xl focus:outline-none sm:text-[1.75rem]">Customize bot</h2>
          <p className="mt-1 text-[13px] text-set-dim">Yours on Home and in Copilot, across devices.</p>
        </div>
        <button type="button" aria-label="Close bot editor" disabled={busy} onClick={close}
          className="set-btn-ghost -mr-2 -mt-2 grid size-11 place-items-center p-0"><X size={19} /></button>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        <fieldset disabled={busy} className="grid min-w-0 items-start gap-4 px-4 pb-4 sm:gap-6 sm:px-6 sm:pb-6 min-[680px]:grid-cols-[minmax(0,0.84fr)_minmax(0,1.6fr)]">
          <div className="top-0 z-10 grid min-w-0 grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 bg-set-panel py-1 [@media(min-height:560px)]:sticky min-[480px]:grid-cols-[7rem_minmax(0,1fr)] min-[680px]:grid-cols-1 min-[680px]:gap-4">
            <div className="relative grid aspect-square place-items-center rounded-2xl bg-set-panel2"
              style={{ backgroundImage: 'radial-gradient(rgb(var(--set-dim) / .19) 1px, transparent 1px)', backgroundSize: '12px 12px' }}>
              <div className="grid w-[74%] place-items-center [&>svg]:h-auto [&>svg]:w-full">
                <Mascot config={{ ...bot, name: name || 'Bot' }} mood={mood} size={160} preview />
              </div>
            </div>
            <div className="grid min-w-0 gap-2 min-[680px]:gap-4">
              <label className="grid min-w-0 gap-1 text-sm font-semibold">Name
                <input value={bot.name} onChange={e => change({ name: e.target.value })} maxLength={40} required
                  autoComplete="off" aria-invalid={!name} className="set-input min-h-11 min-w-0 text-base font-normal" />
              </label>
              <label className="grid min-w-0 gap-1 text-sm font-semibold">
                <span className="sr-only min-[680px]:not-sr-only">Preview mood</span>
                <select value={mood} onChange={e => setMood(e.target.value as MascotMood)} className="set-input min-h-11 min-w-0 text-base font-normal sm:text-sm">
                  {['idle', 'thinking', 'talking', 'celebrating'].map(value => <option key={value} value={value}>{label(value)}</option>)}
                </select>
              </label>
            </div>
          </div>
          <div className="min-w-0 space-y-3">
            <div role="group" aria-label="Character">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">Character</span>
                <button type="button" className="set-btn-ghost -mr-1 inline-flex min-h-11 items-center gap-1.5 px-1 text-[13px] text-set-accent"
                  onClick={() => change(randomBot(bot))}><Dices size={16} /> Randomize</button>
              </div>
              <div className="grid grid-cols-5 gap-1 sm:gap-2">
                {characters.map(species => <button key={species} type="button" aria-pressed={bot.species === species}
                  onClick={() => change({ species })}
                  className="grid min-w-0 justify-items-center rounded-xl border border-set-border pb-1.5 pt-1 text-[11px] font-medium text-set-dim hover:bg-set-panel2 aria-pressed:border-set-accent aria-pressed:bg-set-accent/10 aria-pressed:text-set-text sm:text-xs">
                  <span aria-hidden className="grid w-full max-w-11 place-items-center [&>svg]:h-auto [&>svg]:w-full">
                    <Mascot config={{ ...bot, species, accessory: species === 'bot' ? 'antenna' : 'none' }} size={44} preview still />
                  </span>
                  {label(species)}
                </button>)}
              </div>
            </div>
            <div role="group" aria-label="Colors">
              <p className="text-sm font-semibold">Colors</p>
              <div className="grid grid-cols-6">
                {colors.map(([title, bodyColor, accentColor]) => (
                  <button key={title} type="button" title={title} aria-label={title}
                    aria-pressed={bot.bodyColor.toLowerCase() === bodyColor && bot.accentColor.toLowerCase() === accentColor}
                    onClick={() => change({ bodyColor, accentColor })}
                    className="group grid min-h-11 place-items-center rounded-lg">
                    <span className="grid size-8 place-items-center rounded-full outline-offset-2 group-hover:outline group-hover:outline-1 group-hover:outline-set-dim group-aria-pressed:outline group-aria-pressed:outline-2 group-aria-pressed:outline-set-accent"
                      style={{ background: 'linear-gradient(135deg, ' + bodyColor + ' 58%, ' + accentColor + ' 58%)' }}>
                      <Check size={16} strokeWidth={3} className="hidden text-black group-aria-pressed:block" />
                    </span>
                  </button>
                ))}
              </div>
              <div className="mt-1 grid grid-cols-2 gap-2">
                {(['bodyColor', 'accentColor'] as const).map(key =>
                  <label key={key} className="relative flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-set-border px-2 text-[13px] font-medium hover:bg-set-panel2 focus-within:outline focus-within:outline-2 focus-within:outline-set-accent">
                    <span className="size-5 shrink-0 rounded-md border border-black/10" style={{ backgroundColor: bot[key] }} />
                    {key === 'bodyColor' ? 'Body color' : 'Accent color'}
                    <input type="color" className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      value={bot[key]} onChange={e => change({ [key]: e.target.value })} />
                  </label>)}
              </div>
            </div>
            <div className="grid min-w-0 grid-cols-2 gap-2 text-sm font-semibold">
              <label className="grid min-w-0 gap-1">Eyes
                <select value={bot.eyes} className="set-input min-h-11 min-w-0 px-2 text-base font-normal sm:text-sm"
                  onChange={e => change({ eyes: e.target.value as MascotConfig['eyes'] })}>
                  {eyes.map(v => <option key={v} value={v}>{label(v)}</option>)}
                </select>
              </label>
              <label className="grid min-w-0 gap-1">Accessory
                <select value={bot.accessory} className="set-input min-h-11 min-w-0 px-2 text-base font-normal sm:text-sm"
                  onChange={e => change({ accessory: e.target.value as MascotConfig['accessory'] })}>
                  {accessories.map(v => <option key={v} value={v}>{v === 'hardhat' ? 'Hard hat' : v === 'party' ? 'Party flag' : label(v)}</option>)}
                </select>
              </label>
            </div>
          </div>
        </fieldset>
      </div>
      <div className="shrink-0 border-t border-set-border px-3 py-2 sm:px-6 sm:py-3">
        {!name && <p role="alert" className="mb-1 text-sm text-set-err">Give your bot a name to save it.</p>}
        {failed && <p role="alert" className="mb-1 text-sm text-set-err">Couldn’t save your bot. Your changes are still here.</p>}
        <div className="flex flex-wrap items-center gap-x-2">
          <label className="mr-auto inline-flex min-h-11 items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="size-4" disabled={busy} checked={visible} onChange={e => change({ enabled: e.target.checked })} /> Show bot
          </label>
          <button type="button" className="set-btn-ghost inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 px-2" disabled={busy}
            title="Reset appearance" aria-label="Reset appearance" onClick={() => change(DEFAULT_MASCOT)}>
            <RotateCcw size={16} /><span className="hidden sm:inline">Reset</span>
          </button>
          <button type="button" className="set-btn hidden min-h-11 sm:block" disabled={busy} onClick={close}>Cancel</button>
          <button type="submit" disabled={busy || !name} className="set-btn-primary min-h-11">
            {busy ? 'Saving…' : failed ? 'Try again' : 'Save bot'}
          </button>
        </div>
      </div>
    </form>
  </dialog>;
}
