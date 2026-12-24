import { useId, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useControlHints } from './useControlHints';
import './ReadingPreferences.css';

const key = 'set_reading_preferences';
const defaults = { size: 100, spacing: 1.72 };
const controls = [
  { field: 'size', label: 'Text size', min: 100, max: 160, step: 5 },
  { field: 'spacing', label: 'Line spacing', min: 1.4, max: 2.2, step: .02 },
] as const;

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    const values = { ...defaults };
    for (const { field, min, max, step } of controls) {
      const value = saved?.[field];
      if (Number.isFinite(value) && value >= min && value <= max) {
        values[field] = Number((Math.round(value / step) * step).toFixed(2));
      }
    }
    return values;
  } catch {
    return defaults;
  }
}

// A collapsed range tracks a character as lines reflow, without changing the
// user's selection or dispatching a transaction to the editor.
function readingPosition(page: HTMLElement, panel: HTMLElement) {
  const prose = page.querySelector('[data-reading-body] .ProseMirror, [data-source-text]');
  if (!prose || !page.scrollTop) return;
  const text = prose.getBoundingClientRect();
  const y = panel.getBoundingClientRect().bottom + 32;
  if (text.top >= y || text.bottom <= y) return;
  const x = text.left + text.width / 3;
  const point = document.caretPositionFromPoint?.(x, y);
  const range = point ? document.createRange() : document.caretRangeFromPoint?.(x, y);
  if (!range) return;
  if (point) range.setStart(point.offsetNode, point.offset);
  if (!prose.contains(range.startContainer)) return;
  const before = range.getBoundingClientRect().top;
  return () => { page.scrollTop += range.getBoundingClientRect().top - before; };
}

/** The non-modal panel stays within the page viewport as the lesson scrolls.
 * All presentation changes live outside TipTap and its mutation observer. */
export default function ReadingPreferences() {
  const [values, setValues] = useState(load);
  const [open, setOpen] = useState(false);
  const [local, setLocal] = useState(true);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { events, hint, hide } = useControlHints();
  const standard = values.size === defaults.size && values.spacing === defaults.spacing;

  function update(next: typeof defaults) {
    setValues(next);
    try {
      if (next.size === defaults.size && next.spacing === defaults.spacing) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(next));
      setLocal(true);
    } catch {
      setLocal(false);
    }
  }

  useLayoutEffect(() => {
    const page = trigger.current!.closest<HTMLElement>('[data-reading-page]')!;
    const restore = panel.current && readingPosition(page, panel.current);
    page.toggleAttribute('data-reading-size', values.size !== defaults.size);
    page.toggleAttribute('data-reading-spacing', values.spacing !== defaults.spacing);
    page.style.setProperty('--reading-size', values.size / 100 + 'rem');
    page.style.setProperty('--reading-spacing', String(values.spacing));
    restore?.();
  }, [values]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (!open) return;
    const button = trigger.current!;
    const card = panel.current!;
    const page = button.closest<HTMLElement>('[data-reading-page]')!;
    const place = () => {
      const area = page.getBoundingClientRect();
      const anchor = button.getBoundingClientRect();
      const center = anchor.left + anchor.width / 2 - area.left;
      const left = Math.max(8, Math.min(center - card.offsetWidth / 2, page.clientWidth - card.offsetWidth - 8));
      card.style.left = left + 'px';
      const originY = anchor.top + anchor.height / 2 - area.top - card.offsetTop;
      card.style.transformOrigin = `${center - left}px ${Math.max(0, Math.min(card.offsetHeight, originY))}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(page);
    const prose = page.querySelector('[data-reading-body] .ProseMirror, [data-source-text]');
    if (prose && prose.getBoundingClientRect().top > page.getBoundingClientRect().bottom - 100) {
      page.scrollTop += prose.getBoundingClientRect().top - card.getBoundingClientRect().bottom - 12;
    }
    if (!button.matches(':focus-visible') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      card.animate([{ transform: 'scale(.97)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: 150, easing: 'cubic-bezier(.23, 1, .32, 1)' });
    }
    card.querySelector('input')?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (!(event.target instanceof Node) || card.contains(event.target)) return;
      if (!button.contains(event.target) || (event.type === 'focusin' && button.matches(':focus-visible'))) setOpen(false);
    };
    document.addEventListener('click', outside, true);
    document.addEventListener('focusin', outside);
    return () => {
      observer.disconnect();
      document.removeEventListener('click', outside, true);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  return <>
    <button {...events} ref={trigger} type="button" aria-label="Reading preferences" aria-haspopup="dialog"
      aria-expanded={open} aria-controls={open ? id : undefined} data-hint={open ? undefined : ''}
      className="set-btn-ghost grid size-11 shrink-0 place-items-center whitespace-nowrap !p-0 aria-expanded:bg-set-panel2 aria-expanded:text-set-text"
      onClick={() => { hide(); setOpen(!open); }}>
      <span className="set-display text-xl" aria-hidden>Aa</span>
    </button>
    {hint}
    {open && <div id={id} ref={panel} role="dialog" aria-labelledby={id + '-heading'} aria-describedby={id + '-scope'}
      className="set-card absolute top-2 z-30 max-h-[58%] w-[min(21rem,calc(100%-1rem))] overflow-y-auto overscroll-contain px-3 pb-1 shadow-pop"
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); close(); }
      }}>
      <div className="flex items-center gap-1 border-b border-set-border py-2">
        <div className="mr-auto">
          <h2 id={id + '-heading'} className="font-semibold">Reading preferences</h2>
          <p id={id + '-scope'} className="text-xs text-set-dim">{local ? 'On this device only' : 'Saving unavailable. This page only.'}</p>
        </div>
        <button type="button" aria-disabled={standard} onClick={() => { if (!standard) update(defaults); }}
          className="set-btn-ghost min-h-11 px-2 text-set-accent aria-disabled:text-set-dim">Reset</button>
        <button type="button" aria-label="Close reading preferences" className="set-btn-ghost -mr-2 grid size-11 shrink-0 place-items-center" onClick={close}>
          <X size={17} aria-hidden />
        </button>
      </div>
      {controls.map(({ field, label, ...limits }) => {
        const display = field === 'size' ? values.size + '%' : values.spacing.toFixed(2);
        return <label key={field} className="grid min-h-11 grid-cols-[6rem_minmax(0,1fr)_2.75rem] items-center gap-2">
          {label}
          <input type="range" {...limits} aria-label={label} aria-valuetext={display} value={values[field]}
            className="h-11 w-full min-w-0 cursor-pointer rounded-md accent-set-accent focus-visible:!outline-offset-[-2px]"
            onChange={event => update({ ...values, [field]: event.currentTarget.valueAsNumber })} />
          <span aria-hidden className="text-right tabular-nums text-set-dim">{display}</span>
        </label>;
      })}
    </div>}
  </>;
}
