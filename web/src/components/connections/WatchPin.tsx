import type { Ref } from 'react';

export function Tack({ className }: { className: string }) {
  return <svg aria-hidden width="23" height="23" viewBox="0 0 22 22" shapeRendering="crispEdges"
    className={className}>
    <path fill="#362847" d="M11 1h7v2h2v2h1v5h-2v2h-3v4h-2v1h-3v-1H9v-2H7v-2H5V9h1V7h3V5h1V3h1zM7 13h2v3H7v2H5v2H3v1H1v-2h2v-2h2v-2h2z"/>
    <path fill="#90c3df" d="M7 14h1v1H7v2H5v2H3v-1h1v-2h2v-1h1z"/>
    <path fill="#bb374d" d="M11 5h8v6h-4v4h-4v-1H9v-2H7V8h4z"/>
    <path fill="#ff7250" d="M12 3h5v1h2v5h-2v1h-3v2h-3v-1H9V8h2V6h1z"/>
    <path fill="#ffe8b4" d="M12 4h4v1h-2v2h-2zM7 9h2v2H7z"/>
  </svg>;
}

export function PinChoice({ disabled, inputRef, onChange }: {
  disabled?: boolean; inputRef?: Ref<HTMLInputElement>; onChange?: () => void;
}) {
  return <label className="mt-1 flex min-h-11 cursor-pointer items-center gap-2 font-medium">
    <input type="checkbox" name="pinHome" className="peer size-4 shrink-0 accent-set-accent"
      autoComplete="off" disabled={disabled} ref={inputRef} onChange={onChange}/>
    Pin watch to Home
    <Tack className="shrink-0 -translate-y-0.5 opacity-50 grayscale peer-checked:translate-y-0 peer-checked:opacity-100 peer-checked:grayscale-0 motion-safe:transition"/>
  </label>;
}

export const initialPin = (form: HTMLFormElement) =>
  new FormData(form).has('pinHome') ? { pinHome: true as const } : {};
