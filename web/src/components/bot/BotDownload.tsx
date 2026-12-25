import { useLayoutEffect, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import { moods, type BotLook, type MascotMood } from '../../lib/botLooks';
import Mascot from '../Mascot';
import { Portrait, portraitPrints } from './Portrait';

async function pngOf(source: SVGSVGElement, sticker: boolean, print?: string) {
  // Only serialize SET's own drawing, without account data or workspace content.
  const svg = source.cloneNode(true) as SVGSVGElement;
  svg.setAttribute('width', '1024');
  svg.setAttribute('height', '1024');
  if (sticker) {
    svg.setAttribute('viewBox', '-6 -6 112 112');
    svg.querySelector('[data-shadow]')?.remove();
  }
  // Serialized SVG images can't load a linked PNG. Paint the same bundled
  // backdrop under the bot, retaining sharp pixels at export resolution.
  if (print) svg.querySelector('[data-background]')?.remove();
  const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    const context = canvas.getContext('2d')!;
    if (print) {
      const backdrop = new Image();
      backdrop.src = print;
      await backdrop.decode();
      context.imageSmoothingEnabled = false;
      context.drawImage(backdrop, 0, 0, canvas.width, canvas.height);
      context.imageSmoothingEnabled = true;
    }
    context.drawImage(img, 0, 0);
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('PNG unavailable');
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function BotDownload({ bot, mood, close }: { bot: BotLook; mood: MascotMood; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const portrait = useRef<SVGSVGElement>(null);
  const poses = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  async function save(format: 'sticker' | 'portrait' | 'pack') {
    if (busy) return;
    setFailed(false);
    setBusy(true);
    const name = bot.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 48) || 'SET';
    try {
      let file: Blob;
      if (format === 'pack') {
        const { zipSync } = await import('fflate');
        const images = poses.current!.querySelectorAll('svg');
        const files: Record<string, Uint8Array> = {};
        for (const [index, expression] of moods.entries()) {
          const png = await pngOf(images[index], true);
          files[name + '-' + expression + '.png'] = new Uint8Array(await png.arrayBuffer());
        }
        file = new Blob([new Uint8Array(zipSync(files, { level: 0 }))], { type: 'application/zip' });
      } else {
        file = format === 'portrait'
          ? await pngOf(portrait.current!, false, portraitPrints[bot.scene])
          : await pngOf(portrait.current!.querySelector('svg')!, true);
      }
      const link = document.createElement('a');
      link.download = name + '-' + format + (format === 'pack' ? '.zip' : '.png');
      link.href = URL.createObjectURL(file);
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby="bot-download-heading" className="set-card bot-download"
    onCancel={e => { e.stopPropagation(); e.preventDefault(); if (!busy) close(); }} onKeyDown={e => e.stopPropagation()}>
    <div className="flex items-center gap-2">
      <h2 className="set-display mr-auto text-xl" id="bot-download-heading">Download bot</h2>
      <button type="button" className="set-btn-ghost bot-icon" disabled={busy} onClick={close} aria-label="Close downloads">
        <X size={19}/>
      </button>
    </div>
    <p className="mb-4 text-sm text-set-dim">1024 × 1024 PNGs from your current preview.</p>
    <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-3">
      <button type="button" className="bot-option" onClick={() => save('sticker')}>
        <span className="bot-cutout" aria-hidden><Mascot config={bot} mood={mood} size={136} still preview/></span>
        <strong><Download size={15}/>Sticker</strong>
        <span>Transparent</span>
      </button>
      <button type="button" className="bot-option" onClick={() => save('portrait')}>
        <span aria-hidden><Portrait ref={portrait} bot={bot} mood={mood} still/></span>
        <strong><Download size={15}/>Portrait</strong>
        <span>With scene</span>
      </button>
      <button type="button" className="bot-option col-span-2" onClick={() => save('pack')}>
        <div className="flex" ref={poses} aria-hidden>
          {moods.map(expression => <Mascot key={expression} config={bot} mood={expression} size={70} still preview/>)}
        </div>
        <strong><Download size={15}/> Sticker pack</strong>
        <span>All four moods in a ZIP</span>
      </button>
    </fieldset>
    <p className="mt-2 text-sm text-set-dim" role="status">{busy ? 'Preparing your download…' : ''}</p>
    {failed && <p role="alert" className="text-sm text-set-err">Couldn’t make this file. Try downloading a single sticker.</p>}
  </dialog>;
}
