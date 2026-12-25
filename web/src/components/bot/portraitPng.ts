export async function pngOf(source: SVGSVGElement, sticker: boolean, print?: string) {
  // Only serialize SET's own drawing, without account data or workspace content.
  const svg = source.cloneNode(true) as SVGSVGElement;
  svg.setAttribute('width', '1024');
  const { width, height } = source.viewBox.baseVal;
  const outputHeight = Math.round(1024 * height / width);
  svg.setAttribute('height', String(outputHeight));
  svg.querySelectorAll('[aria-label]').forEach(label => label.removeAttribute('aria-label'));
  if (sticker) {
    svg.setAttribute('viewBox', '-6 -6 112 112');
    svg.querySelector('[data-shadow]')?.remove();
  }
  // A serialized SVG can't fetch a linked PNG. Embed the bundled artwork
  // locally, retaining its position inside the stamp or the full portrait.
  if (print) {
    const backdrop = new Image();
    backdrop.src = print;
    await backdrop.decode();
    const tile = document.createElement('canvas');
    tile.width = backdrop.naturalWidth;
    tile.height = backdrop.naturalHeight;
    tile.getContext('2d')!.drawImage(backdrop, 0, 0);
    svg.querySelector('[data-background] image')!.setAttribute('href', tile.toDataURL());
  }
  const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = outputHeight;
    canvas.getContext('2d')!.drawImage(img, 0, 0);
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('PNG unavailable');
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function downloadFile(file: Blob, name: string) {
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(file);
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}
