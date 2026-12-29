import { bounds, frameBox, intersects, label, type Board, type Page, type Frame } from './model';
import { inkPath } from './drawing';

export function download(blob: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

const svg = (tag: string, attrs: Record<string, string | number>, text?: string) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
};

// Embed only local, authorized raster files. No document text is interpreted
// as markup and exported files contain no host URLs or credentials.
async function asset(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid image ID.');
  const response = await fetch('/api/files/' + id, { credentials: 'same-origin', redirect: 'error' });
  const blob = await response.blob();
  if (!response.ok || !/^image\/(png|jpeg|webp|gif|avif)$/.test(blob.type))
    throw Error('Open each image and check its access before exporting.');
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error('Could not read an image.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}
export async function exportArtwork(board: Board, pages: Map<string, Page>, format: 'svg' | 'png') {
  download(await renderArtwork(board, pages, format), 'canvas.' + format);
}

export async function renderArtwork(
  board: Board,
  pages: Map<string, Page>,
  format: 'svg' | 'png',
  area?: Frame,
) {
  const box = area ? frameBox(area) : bounds(board.objects);
  const objects = area ? board.objects.filter((o) => intersects(o, box)) : board.objects;
  if (!objects.length)
    throw Error(area ? 'This frame is empty. Choose another view.' : 'Place an object before exporting.');
  const margin = area ? 0 : 24;
  const width = box.width + margin * 2,
    height = box.height + margin * 2;
  const scale = Math.min(2, 4096 / width, 4096 / height);
  const w = Math.max(1, Math.round(width * scale)),
    h = Math.max(1, Math.round(height * scale));
  const root = svg('svg', {
    viewBox: [box.x - margin, box.y - margin, width, height].join(' '),
    width: w,
    height: h,
    role: 'img',
  });
  root.append(
    svg('title', {}, 'Canvas'),
    svg('rect', { x: box.x - margin, y: box.y - margin, width, height, fill: '#fffdf8' }),
  );
  const lookup = new Map(board.objects.map((o) => [o.id, o]));
  for (const e of board.links) {
    const a = lookup.get(e.source),
      b = lookup.get(e.target);
    if (a && b)
      root.append(
        svg('line', {
          x1: a.x + a.width / 2,
          y1: a.y + a.height / 2,
          x2: b.x + b.width / 2,
          y2: b.y + b.height / 2,
          stroke: '#65738b',
          'stroke-width': 2,
        }),
      );
  }
  const images = new Map<string, string>();
  let bytes = 0;
  for (const o of objects) {
    const { x, y, width, height } = o;
    const frame = svg('svg', { x, y, width, height, overflow: 'hidden' });
    frame.append(svg('title', {}, label(o, pages)));
    root.append(frame);
    if (o.kind === 'ellipse')
      frame.append(
        svg('ellipse', { cx: width / 2, cy: height / 2, rx: width / 2, ry: height / 2, fill: o.color }),
      );
    if (o.kind === 'rectangle') frame.append(svg('rect', { width, height, fill: o.color }));
    if (o.kind === 'stroke')
      frame.append(
        svg('path', {
          d: inkPath(o.points, width, height),
          fill: 'none',
          stroke: o.color,
          'stroke-width': o.weight,
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
        }),
      );
    if (o.kind === 'image') {
      if (!images.has(o.fileId)) images.set(o.fileId, await asset(o.fileId));
      const href = images.get(o.fileId)!;
      bytes += href.length;
      if (bytes > 48 * 1024 * 1024)
        throw Error('Images exceed the artwork export limit. Download the canvas JSON instead.');
      frame.append(svg('image', { href, width, height, preserveAspectRatio: 'xMidYMid meet' }));
    }
    if (o.kind === 'page' || o.kind === 'text') {
      const size = o.kind === 'page' ? 14 : o.size,
        left = o.kind === 'page' ? 12 : 0;
      const color = o.kind === 'page' ? '#223850' : o.color;
      if (o.kind === 'page')
        frame.append(svg('rect', { width, height, fill: 'white', stroke: '#ced2df', rx: 8 }));
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = size + 'px sans-serif';
      let y = o.kind === 'page' ? height / 2 + 5 : size;
      const line = (s: string) => {
        frame.append(
          svg(
            'text',
            {
              x: left,
              y,
              fill: color,
              'font-size': size,
              'font-family': 'sans-serif',
              'xml:space': 'preserve',
            },
            s,
          ),
        );
        y += size * 1.22;
      };
      for (const paragraph of label(o, pages).split('\n')) {
        let row = '';
        for (const word of paragraph.split(/(\s+)/)) {
          if (row && ctx.measureText(row + word).width > width - left * 2) {
            line(row);
            row = '';
          }
          row += word;
        }
        line(row);
      }
    }
  }
  const vector = new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' });
  if (format === 'svg') return vector;
  const url = URL.createObjectURL(vector);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(image, 0, 0, w, h);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    if (!png) throw Error('Could not export this image. Try SVG.');
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}
