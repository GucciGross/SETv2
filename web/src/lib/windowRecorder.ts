export type Mask = { x: number; y: number; width: number; height: number };
export type Still = {
  id: string; atMs: number; width: number; height: number;
  masks: Mask[]; rgb: string; action: string; result: string; transcript: string;
};
export type Recording = {
  app: string; version: string; context: string; frames: Still[];
  gaps: { fromMs: number; toMs: number }[];
  durationMs: number; unobserved: string; suggested: string;
};
export type Demonstration = {
  recording: Recording; recorderId: string | null; recordedAt: string;
  summary: { frames: { label: string; sourceId: string }[] };
};
export type RecorderState = 'idle' | 'choosing' | 'recording' | 'paused' | 'stopped';
export const MAX_STILLS = 8;
const LIMIT = 3600000;

export function timecode(ms: number) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return pad(Math.floor(ms / 60000)) + ':' + pad(Math.floor(ms / 1000) % 60) + '.' + String(ms % 1000).padStart(3, '0');
}
function encode(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x4000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  return btoa(binary);
}
function decode(still: Still) {
  const raw = atob(still.rgb);
  if (raw.length !== still.width * still.height * 3 || raw.length > 768 * 432 * 3) throw Error('Invalid frame.');
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
export function drawStill(still: Still, canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Preview unavailable.');
  const bytes = decode(still);
  canvas.width = still.width;
  canvas.height = still.height;
  const image = ctx.createImageData(still.width, still.height);
  for (let i = 0, j = 0; i < bytes.length; i += 3, j += 4) {
    image.data[j] = bytes[i];
    image.data[j + 1] = bytes[i + 1];
    image.data[j + 2] = bytes[i + 2];
    image.data[j + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
}
export function maskStill(still: Still, area: Mask): Still {
  if (still.masks.length >= 16) throw Error('Mask limit reached. Remove the frame if it still contains private details.');
  const { x, y, width, height } = area;
  if (![x,y,width,height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1 ||
      x + width > still.width || y + height > still.height) throw Error('Choose a region inside the frame.');
  const pixels = decode(still);
  for (let row = y; row < y + height; row++) {
    const start = (row * still.width + x) * 3;
    pixels.fill(0, start, start + width * 3);
  }
  return { ...still, masks: [...still.masks, area], rgb: encode(pixels) };
}

function snapshot(video: HTMLVideoElement, atMs: number): Still {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) throw Error('Wait for the window preview.');
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 768 / video.videoWidth, 432 / video.videoHeight);
  const width = canvas.width = Math.max(1, Math.floor(video.videoWidth * scale));
  const height = canvas.height = Math.max(1, Math.floor(video.videoHeight * scale));
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw Error('Capture unavailable.');
  try {
    ctx.drawImage(video, 0, 0, width, height);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2];
    }
    return { id: crypto.randomUUID(), atMs, width, height, rgb: encode(rgb),
      masks: [], action: '', result: '', transcript: '' };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

const stopTracks = (stream: MediaStream) => stream.getTracks().forEach(t => t.stop());
type RecorderPorts = {
  video: HTMLVideoElement;
  changed: (state: RecorderState) => void;
  now?: () => number;
  pick?: () => Promise<MediaStream>;
};
function chooseWindow() {
  if (!navigator.mediaDevices?.getDisplayMedia) throw Error('Window sharing requires a supported browser on HTTPS or localhost.');
  // Picker hints are not authorization. Check the actual track each time.
  const options = { video: { displaySurface: 'window' }, audio: false,
    monitorTypeSurfaces: 'exclude', selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude' };
  return navigator.mediaDevices.getDisplayMedia(options);
}

export class WindowRecorder {
  phase: RecorderState = 'idle';
  private stream?: MediaStream;
  private start?: number;
  private end?: number;
  private lastFrame = -1;
  private pauseStart?: number;
  private gaps: Recording['gaps'] = [];
  private ticket = 0;
  private now: () => number;
  constructor(private ports: RecorderPorts) {
    this.now = ports.now ?? (() => performance.now());
  }
  elapsed() {
    return this.end ?? (this.start == null ? 0 : Math.min(LIMIT, Math.max(0, Math.floor(this.now() - this.start))));
  }
  private state(phase: RecorderState) {
    this.phase = phase;
    this.ports.changed(phase);
  }
  private release() {
    this.ticket++;
    const stream = this.stream;
    this.stream = undefined;
    if (stream) stopTracks(stream);
    this.ports.video.srcObject = null;
  }
  private endGap() {
    if (this.pauseStart == null) return;
    const toMs = this.elapsed();
    if (toMs > this.pauseStart) this.gaps.push({ fromMs: this.pauseStart, toMs });
    this.pauseStart = undefined;
  }
  async choose() {
    if (this.phase !== 'idle' && this.phase !== 'paused') return;
    const before = this.phase;
    const ticket = ++this.ticket;
    this.state('choosing');
    try {
      const stream = await (this.ports.pick ?? chooseWindow)();
      if (ticket !== this.ticket) { stopTracks(stream); return; }
      this.stream = stream;
      const [track] = stream.getVideoTracks();
      if (stream.getTracks().length !== 1 || !track || track.readyState !== 'live' ||
          track.getSettings().displaySurface !== 'window')
        throw Error('Choose one application window. Entire screens, tabs and unknown surfaces are rejected.');
      if (document.hidden) throw Error('Return to the recorder and select the window again.');
      const ended = () => { if (ticket === this.ticket) this.stop(); };
      track.addEventListener('ended', ended, { once: true });
      track.addEventListener('mute', ended, { once: true });
      this.ports.video.srcObject = stream;
      await this.ports.video.play();
      if (ticket !== this.ticket) return;
      if (track.muted || track.readyState !== 'live' || document.hidden) { this.stop(); return; }
      this.start ??= this.now();
      this.endGap();
      this.state('recording');
    } catch (error) {
      if (ticket !== this.ticket) return;
      this.release();
      this.state(before);
      if (error instanceof DOMException) throw Error('Window selection cancelled or unavailable. No frame was added.');
      throw error;
    }
  }
  still() {
    const track = this.stream?.getVideoTracks()[0];
    if (this.phase !== 'recording' || !track) throw Error('Recording is not active.');
    const atMs = this.elapsed();
    if (atMs >= LIMIT || document.hidden || track.muted || track.readyState !== 'live' ||
        track.getSettings().displaySurface !== 'window' || this.ports.video.srcObject !== this.stream) {
      this.stop();
      throw Error('Window sharing ended. No frame was added.');
    }
    if (atMs <= this.lastFrame) throw Error('Wait for the next frame.');
    const frame = snapshot(this.ports.video, atMs);
    this.lastFrame = atMs;
    return frame;
  }
  pause() {
    if (this.phase !== 'recording') return;
    if (this.gaps.length === 8) { this.stop(); return; }
    this.pauseStart = Math.max(this.elapsed(), this.lastFrame + 1);
    this.release();
    this.state('paused');
  }
  stop() {
    if (this.phase === 'stopped') return;
    this.end = this.elapsed();
    this.release();
    this.endGap();
    this.state('stopped');
  }
  dispose() {
    this.release();
    this.phase = 'stopped';
  }
  timeline() {
    if (this.phase !== 'stopped' || this.end == null) throw Error('Stop recording before reviewing your evidence.');
    return { durationMs: this.end, gaps: this.gaps.map(g => ({ ...g })) };
  }
}
