import { useEffect, useRef, useState } from 'react';
import { speechParts } from '../lib/narration';
import type { ProcedureLesson } from '../lib/procedureUpdate';

// Keep lesson text on the device. Some browsers expose a cloud voice as
// their default or return an empty list until the voiceschanged event.
function useDeviceVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    if (typeof speechSynthesis === 'undefined') return;
    function refresh() {
      const local = speechSynthesis.getVoices().filter((v) => v.localService);
      const lang = navigator.language.toLowerCase().split('-')[0];
      const score = (v: SpeechSynthesisVoice) =>
        (v.lang.toLowerCase().split('-')[0] === lang ? 2 : 0) + Number(v.default);
      setVoices(local.sort((a, b) => score(b) - score(a)));
    }
    refresh();
    speechSynthesis.addEventListener('voiceschanged', refresh);
    return () => speechSynthesis.removeEventListener('voiceschanged', refresh);
  }, []);
  return voices;
}

export default function AudioPlayer({
  segments,
  lessons,
}: {
  segments: { speaker: string; text: string }[];
  lessons?: ProcedureLesson[];
}) {
  const voices = useDeviceVoices();
  const [voiceId, setVoiceId] = useState('');
  const voice = voices.find((v) => v.voiceURI === voiceId) ?? voices[0];
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [position, setPosition] = useState(0);
  const [problem, setProblem] = useState(false);
  const offset = useRef(0);
  const current = useRef<SpeechSynthesisUtterance>();
  function stop() {
    if (!current.current) return;
    current.current.onend = null;
    current.current.onerror = null;
    current.current = undefined;
    speechSynthesis.cancel();
  }
  useEffect(() => () => stop(), []);
  if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined')
    return <p className="text-sm text-set-dim">Audio playback is unavailable in this browser.</p>;
  if (!voice)
    return (
      <p className="text-sm text-set-dim" role="status">
        No on-device voice is available. Read the transcript or install a speech voice in your device settings.
      </p>
    );
  const play = (start: number, rate = speed, selected = voice) => {
    stop();
    setPlaying(true);
    setPaused(false);
    setProblem(false);
    let i = start;
    let parts = speechParts(segments[i].text);
    const speakNext = () => {
      while (offset.current >= parts.length) {
        offset.current = 0;
        if (++i >= segments.length) {
          current.current = undefined;
          setPlaying(false);
          setPosition(0);
          return;
        }
        parts = speechParts(segments[i].text);
      }
      setPosition(i);
      const u = new SpeechSynthesisUtterance(parts[offset.current]);
      u.voice = selected;
      u.lang = selected.lang;
      u.pitch = segments[i].speaker === 'Expert' ? 0.9 : 1.1;
      u.rate = rate;
      u.onend = () => {
        if (current.current === u) {
          offset.current++;
          speakNext();
        }
      };
      u.onerror = () => {
        if (current.current === u) {
          current.current = undefined;
          setPlaying(false);
          setProblem(true);
        }
      };
      current.current = u;
      speechSynthesis.speak(u);
    };
    speechSynthesis.cancel();
    speakNext();
  };
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {lessons && lessons.length > 1 && (
        <select
          className="set-input min-h-11 max-w-full truncate text-sm max-md:text-base"
          value={position}
          aria-label="Narration lesson"
          onChange={(event) => {
            const i = Number(event.target.value);
            offset.current = 0;
            setPosition(i);
            setPaused(false);
            if (playing) play(i);
          }}
        >
          {lessons.map((l, i) => (
            <option key={i} value={i}>
              {i + 1}. {l.title}
            </option>
          ))}
        </select>
      )}
      <button
        className="set-btn min-h-11 text-sm"
        onClick={() => {
          if (playing) {
            stop();
            setPlaying(false);
            setPaused(true);
          } else play(position);
        }}
        disabled={!segments.length}
      >
        {playing ? 'Pause' : paused ? 'Resume audio' : 'Play audio overview'}
      </button>
      {(playing || position > 0 || paused) && (
        <button
          className="set-btn-ghost min-h-11 text-sm"
          onClick={() => {
            stop();
            setPosition(0);
            offset.current = 0;
            setPlaying(false);
            setPaused(false);
            setProblem(false);
          }}
        >
          Restart
        </button>
      )}
      <select
        className="set-input min-h-11 !w-auto max-md:text-base"
        value={speed}
        aria-label="Playback speed"
        onChange={(e) => {
          const rate = Number(e.target.value);
          setSpeed(rate);
          if (playing) play(position, rate);
        }}
      >
        {[0.75, 1, 1.25, 1.5, 2].map((value) => (
          <option key={value} value={value}>
            {value}×
          </option>
        ))}
      </select>
      {voices.length > 1 && (
        <select
          className="set-input min-h-11 min-w-0 max-w-full flex-[1_1_15rem] truncate max-md:text-base"
          value={voice.voiceURI}
          aria-label="Device voice"
          onChange={(e) => {
            const selected = voices.find((v) => v.voiceURI === e.target.value);
            if (!selected) return;
            setVoiceId(selected.voiceURI);
            if (playing) play(position, speed, selected);
          }}
        >
          {voices.map((v, i) => (
            <option key={i} value={v.voiceURI}>
              {v.name} ({v.lang})
            </option>
          ))}
        </select>
      )}
      <span className="text-xs text-set-dim">
        {segments.length} {lessons ? 'lesson' : 'segment'}
        {segments.length !== 1 && 's'} · On-device speech
      </span>
      {problem && (
        <p role="status" className="text-sm text-set-warn">
          The browser couldn’t play this section. You can read the transcript below.
        </p>
      )}
    </div>
  );
}
