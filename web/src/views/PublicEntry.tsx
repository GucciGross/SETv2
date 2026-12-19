import { useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, Copy, Eye, EyeOff, Github } from 'lucide-react';
import { LookoutPrint } from '../components/LookoutPrint';
import SetMark, { SetWordmark } from '../components/SetMark';

export const repository = 'https://github.com/GucciGross/SETv2';
export const pageWidth = 'mx-auto w-full max-w-[78rem] px-5 sm:px-9 lg:px-12';
export const textLink = 'font-medium text-set-text underline decoration-set-dim/50 underline-offset-4 hover:decoration-set-accent';

function Brand() {
  return (
    <a href="/" aria-label="SET home" className="flex min-h-11 shrink-0 items-center gap-2 text-[1.375rem] font-bold tracking-[-.05em]">
      <SetMark size={32} /><SetWordmark height={18} />
    </a>
  );
}

export function PublicHeader({ installation = false }: { installation?: boolean }) {
  const link = 'inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-set-text hover:text-set-accent';
  return (
    <header>
      <div className={pageWidth + ' flex min-h-[4.5rem] items-center justify-between gap-3 sm:min-h-[5.5rem]'}>
        <Brand />
        <nav aria-label="Main" className="flex items-center gap-5 sm:gap-8">
          <a href="/docs" className={link}>Docs</a>
          <a href="/agents" className={link}>Agents<span className="hidden sm:inline">&amp; MCP</span></a>
          <a href={repository} target="_blank" rel="noreferrer" aria-label="GitHub" className={link + ' justify-center max-sm:w-9'}>
            <Github size={18} aria-hidden /><span className="hidden sm:inline">GitHub</span>
          </a>
          {!installation && <a href="/self-host" className="set-btn hidden min-h-10 items-center gap-2 sm:inline-flex">
            Self-host SET <ArrowUpRight size={15} aria-hidden />
          </a>}
        </nav>
      </div>
    </header>
  );
}

// Two real toggle buttons remain in the same place throughout the reveal.
// The clipped layer carries both labels so contrast is stable at either edge.
export function TwoWayChoice({ label, options, second, onSelect, disabled }: {
  label: string; options: [string, string]; second: boolean; onSelect: (second: boolean) => void; disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="rounded-xl bg-set-panel2 p-1">
      <div className="relative grid grid-cols-2 text-center font-semibold">
        {options.map((option, i) => (
          <button key={option} type="button" aria-pressed={second === (i === 1)} disabled={disabled}
            onClick={() => onSelect(i === 1)}
            className="min-h-10 rounded-lg px-2 text-set-dim hover:text-set-text focus-visible:outline-offset-[3px] forced-colors:aria-pressed:underline">
            {option}
          </button>
        ))}
        <span aria-hidden className="pointer-events-none absolute inset-0 grid grid-cols-2 items-center bg-set-text text-set-bg motion-safe:transition-[clip-path] motion-safe:duration-200 forced-colors:hidden"
          style={{ clipPath: second ? 'inset(0 0 0 50% round 8px)' : 'inset(0 50% 0 0 round 8px)', transitionTimingFunction: 'var(--set-ease)' }}>
          {options.map(option => <span key={option} className="px-2">{option}</span>)}
        </span>
      </div>
    </div>
  );
}

const commands = `git clone ${repository}
cd SETv2
bash scripts/init-env.sh
docker compose up -d`;

export function InstallCommands() {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'manual'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(commands);
      setCopied('copied');
    } catch {
      setCopied('manual');
    }
  }
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-set-border bg-set-panel">
      <div className="flex items-center justify-between border-b border-set-border/80 pl-5 pr-2 sm:pl-6">
        <span className="set-kicker">Local setup</span>
        <button type="button" onClick={copy} className="set-btn-ghost flex min-h-11 items-center gap-2" aria-label="Copy commands">
          {copied === 'copied' ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
          <span aria-live="polite">{copied === 'copied' ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="select-text whitespace-pre-wrap break-words p-5 text-[.8125rem] leading-[1.9] sm:p-6 sm:text-sm"><code>{commands}</code></pre>
      {copied === 'manual' && <p role="status" className="px-5 pb-4 text-sm text-set-dim">Select the commands above and copy them manually.</p>}
    </div>
  );
}

export function AuthFrame({ children, stableTop = false }: { children: ReactNode; stableTop?: boolean }) {
  if (stableTop) return (
    <main className="min-h-[100dvh] bg-set-bg grid lg:grid-cols-[minmax(0,1fr)_minmax(29rem,38%)]">
      <div aria-hidden="true" className="relative overflow-hidden bg-[#f3efdf] h-[clamp(9rem,41vw,18rem)] lg:sticky lg:top-0 lg:h-[100dvh]">
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 lg:w-[max(100%,227vh)] lg:left-auto lg:right-[-25%]"><LookoutPrint /></div>
      </div>
      <div className="w-full max-w-[28rem] mx-auto px-6 py-9 lg:my-auto lg:px-8">
        <div className="mb-7 flex justify-center"><Brand /></div>
        {children}
      </div>
    </main>
  );
  return (
    <main className="flex min-h-[100dvh] bg-set-bg p-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))]">
      <div className="mx-auto w-full max-w-[24rem] my-auto">
        <div className="mb-9 flex justify-center"><Brand /></div>
        {children}
      </div>
    </main>
  );
}

export function PasswordField({ value, onChange, current = false, reset = false }: {
  value: string; onChange: (value: string) => void; current?: boolean; reset?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2 text-sm">
        <label htmlFor="password" className="font-medium">{reset ? 'New password' : 'Password'}</label>
        {current && <a href="/reset" className="-my-2 py-2 text-set-accent hover:underline">Forgot password?</a>}
      </div>
      <div className="relative">
        <input id="password" name="password" className="set-input min-h-12 pr-12 text-base" type={visible ? 'text' : 'password'}
          required minLength={8} maxLength={200} value={value} onChange={event => onChange(event.target.value)}
          autoComplete={current ? 'current-password' : 'new-password'} aria-describedby={current ? undefined : 'password-limit'} />
        <button type="button" className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-lg text-set-dim hover:text-set-text"
          onClick={() => setVisible(!visible)} aria-label={visible ? 'Hide password' : 'Show password'}>
          <Icon size={18} aria-hidden />
        </button>
      </div>
      {!current && <p id="password-limit" className="mt-1.5 text-sm text-set-dim">Use at least 8 characters.</p>}
    </div>
  );
}
