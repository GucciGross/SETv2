import { useEffect, useRef, useState } from 'react';

function format() {
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
    .find(type => MediaRecorder.isTypeSupported?.(type));
}

// Nothing leaves the browser until the user asks for a transcript. Also keep
// the captured portion when iOS suspends the microphone on a screen lock.
export function useVoiceCapture(ready: (file: File) => void, report: (error: string) => void) {
  const [phase, setPhase] = useState<'idle' | 'asking' | 'recording'>('idle');
  const [seconds, setSeconds] = useState(0);
  const current = useRef<MediaRecorder>();
  const lock = useRef<WakeLockSentinel>();
  const alive = useRef(false);
  const supported = !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

  function release() {
    const recorder = current.current;
    current.current = undefined;
    if (recorder) {
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== 'inactive') recorder.stop();
      recorder.stream.getTracks().forEach(track => track.stop());
    }
    void lock.current?.release().catch(() => {});
    lock.current = undefined;
  }
  function stop() {
    if (current.current?.state === 'recording') current.current.stop();
  }
  useEffect(() => {
    alive.current = true;
    function hidden() { if (document.hidden) stop(); }
    document.addEventListener('visibilitychange', hidden);
    return () => {
      alive.current = false;
      document.removeEventListener('visibilitychange', hidden);
      release();
    };
  }, []);
  useEffect(() => {
    if (phase !== 'recording') return;
    const start = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  async function start() {
    report('');
    setPhase('asking');
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (!alive.current || document.hidden) {
        stream.getTracks().forEach(track => track.stop());
        if (alive.current) setPhase('idle');
        return;
      }
      const mimeType = format();
      const recorder = current.current = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        release();
        setPhase('idle');
        const type = recorder.mimeType || 'audio/webm';
        const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
        if (chunks.length) ready(new File(chunks, 'recording.' + ext, { type }));
        else report('No audio was captured. Check your microphone and try again.');
      };
      recorder.onerror = () => {
        release();
        setPhase('idle');
        report('Recording stopped unexpectedly. Check the microphone and try again.');
      };
      recorder.start(2000);
      setSeconds(0);
      setPhase('recording');
      void navigator.wakeLock?.request('screen').then(held => {
        if (recorder === current.current) lock.current = held;
        else return held.release();
      }).catch(() => {});
    } catch (error) {
      release();
      stream?.getTracks().forEach(track => track.stop());
      if (!alive.current) return;
      setPhase('idle');
      report(error instanceof Error && error.name === 'NotAllowedError'
        ? 'Allow microphone access in your browser, or choose a recording.'
        : 'Couldn’t start recording. Check your microphone or choose a file.');
    }
  }
  return { phase, start, stop, supported, time: Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') };
}
