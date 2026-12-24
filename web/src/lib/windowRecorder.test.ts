import { afterEach, expect, it, vi } from 'vitest';
import { maskStill, timecode, WindowRecorder, type Still } from './windowRecorder';

afterEach(() => vi.unstubAllGlobals());

function fixture() {
  let clock = 0;
  const preview = { srcObject: null, play: vi.fn(async () => {}) };
  const stopped = vi.fn();
  const changed = vi.fn();
  const events: EventTarget[] = [];
  let surface = 'window';
  const stream = () => {
    const track = Object.assign(new EventTarget(), { getSettings: () => ({ displaySurface: surface }),
      readyState: 'live', muted:false, stop:stopped });
    events.push(track);
    return { getVideoTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
  };
  const pick = vi.fn(async () => stream());
  vi.stubGlobal('document', { hidden: false });
  const recorder = new WindowRecorder({ video: preview as unknown as HTMLVideoElement, changed, pick, now: () => clock });
  return { recorder, changed, preview, pick, stopped, events, stream, tick: (ms: number) => clock += ms,
    surface: (value:string) => surface = value };
}

it('ends the selected track on pause, reselects on resume and cannot capture after stop', async () => {
  const { recorder, tick, preview, pick, stopped } = fixture();
  expect(pick).not.toHaveBeenCalled();
  await recorder.choose();
  tick(1400);
  recorder.pause();
  expect(stopped).toHaveBeenCalledTimes(1);
  expect(preview.srcObject).toBeNull();
  expect(() => recorder.still()).toThrow();
  tick(1200);
  await recorder.choose();
  tick(800);
  recorder.stop();
  await recorder.choose();
  expect(pick).toHaveBeenCalledTimes(2);
  expect(stopped).toHaveBeenCalledTimes(2);
  expect(() => recorder.still()).toThrow();
  expect(recorder.timeline()).toEqual({ durationMs:3400, gaps:[{ fromMs:1400, toMs:2600 }] });
  expect(timecode(3400)).toBe('00:03.400');
});

it('a late picker cannot reconnect a disposed recorder', async () => {
  const { recorder, pick, preview, stream, stopped } = fixture();
  let finish!: (value:MediaStream) => void;
  pick.mockImplementationOnce(() => new Promise<MediaStream>(resolve => { finish=resolve; }));
  const pending = recorder.choose();
  recorder.dispose();
  finish(stream());
  await pending;
  expect(stopped).toHaveBeenCalledOnce();
  expect(preview.play).not.toHaveBeenCalled();
  expect(() => recorder.timeline()).toThrow();
});

it.each(['monitor','browser',''])('rejects capture surface "%s" before attaching a preview', async value => {
  const { recorder, surface, preview, stopped } = fixture();
  surface(value);
  await expect(recorder.choose()).rejects.toThrow(/Choose one/);
  expect(preview.play).not.toHaveBeenCalled();
  expect(stopped).toHaveBeenCalledOnce();
});

it.each(['mute','ended'])('stops if the browser reports %s', async signal => {
  const { recorder, events, preview, stopped } = fixture();
  await recorder.choose();
  events[0].dispatchEvent(new Event(signal));
  expect(recorder.phase).toBe('stopped');
  expect(preview.srcObject).toBeNull();
  expect(stopped).toHaveBeenCalledOnce();
  expect(() => recorder.still()).toThrow();
});

it('rechecks the selected surface on every frame', async () => {
  const { recorder, surface, stopped } = fixture();
  await recorder.choose();
  surface('monitor');
  expect(() => recorder.still()).toThrow(/ended/);
  expect(stopped).toHaveBeenCalledOnce();
});

it('redaction removes RGB values from the actual payload and preserves nearby pixels', () => {
  const frame: Still = { id:'frame',atMs:2,width:2,height:2,masks:[],action:'',result:'',transcript:'',
    rgb:btoa('abcdefghijkl') };
  const masked = maskStill(frame,{ x:0,y:0,width:1,height:2 });
  expect(atob(masked.rgb)).toBe('\0\0\0def\0\0\0jkl');
  expect(masked.masks).toHaveLength(1);
  expect(() => maskStill(frame,{ x:1,y:0,width:2,height:1 })).toThrow(/inside/);
});
