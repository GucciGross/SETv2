import { useEffect, useRef, useState } from 'react';
import { Camera, Pause, Play, Square, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { uuid } from '../lib/utils';
import { MAX_STILLS, timecode, WindowRecorder, type RecorderState, type Recording, type Still } from '../lib/windowRecorder';
import { DemonstrationFrame } from './DemonstrationFrame';

type Props<T> = {
  base: string; notebooks: { id: string; title: string }[]; notebook: string;
  close: () => void; saved: (draft: T) => void;
};
type Local = { still: Still; selected: boolean };
const labels: Record<RecorderState, string> = {
  idle: 'Before recording', choosing: 'Choose one window', recording: 'Recording · local only',
  paused: 'Paused · window disconnected', stopped: 'Stopped · review before saving',
};

export default function DemonstrationRecorder<T>({ base, notebooks, notebook, close, saved }: Props<T>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const issue = useRef<HTMLParagraphElement>(null);
  const recorder = useRef<WindowRecorder | null>(null);
  const [requestId] = useState(uuid);
  const [phase, setPhase] = useState<RecorderState>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [permission, permit] = useState(false);
  const [notebookId, chooseNotebook] = useState(notebook);
  const [app, setApp] = useState(''), [version, setVersion] = useState(''), [context, setContext] = useState('');
  const [name, setName] = useState(''), [goal, setGoal] = useState('');
  const [unobserved, setUnobserved] = useState(''), [suggested, setSuggested] = useState('');
  const [frames, setFrames] = useState<Local[]>([]);
  const [error, report] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmed, confirm] = useState(false);
  const selected = frames.filter(f => f.selected).map(f => f.still);
  const active = phase === 'recording', stopped = phase === 'stopped';
  const ready = !!selected.length && selected.every(f => f.action.trim().length >= 3 && f.result.trim().length >= 3);
  const timeline = stopped ? recorder.current?.timeline() : undefined;
  useEffect(() => {
    if (error) issue.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const controller = new WindowRecorder({ video: video.current!, changed(value) {
      setPhase(value);
      setElapsed(controller.elapsed());
    } });
    recorder.current = controller;
    const hidden = () => {
      if (!document.hidden) return;
      if (controller.phase === 'choosing') controller.stop();
      else controller.pause();
    };
    const stop = () => controller.stop();
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', stop);
    return () => {
      controller.dispose();
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', stop);
      el.close();
    };
  }, []);
  useEffect(() => {
    if (phase === 'idle' || stopped) return;
    const timer = setInterval(() => {
      const value = recorder.current!.elapsed();
      if (value >= 3600000) recorder.current!.stop();
      setElapsed(value);
    }, 500);
    return () => clearInterval(timer);
  }, [phase, stopped]);

  function discard() {
    if (busy) return;
    recorder.current?.dispose();
    setFrames([]);
    close();
  }
  function pick() {
    if (!permission || !app.trim() || !version.trim() || !notebookId) return;
    report('');
    void recorder.current?.choose().catch(e => report(e.message));
  }
  function capture() {
    if (!active || frames.length >= MAX_STILLS) return;
    try {
      const still = recorder.current!.still();
      setFrames(list => [...list, { selected: false, still }]);
      if (frames.length + 1 === MAX_STILLS) recorder.current!.stop();
      report('');
    } catch (e) { report((e as Error).message); }
  }
  function replace(index: number, item?: Local) {
    confirm(false);
    setFrames(rows => item ? rows.map((r, i) => i === index ? item : r) : rows.filter((_, i) => i !== index));
  }
  async function save() {
    if (busy || !stopped || !permission || !confirmed || !ready || !timeline) return;
    setBusy(true);
    report('');
    try {
      const recording: Recording = { app, version, context, ...timeline, frames: selected, unobserved, suggested };
      const { draft } = await api.post<{ draft: T }>(base + '/demonstrations',
        { requestId, consent: true, notebookId, name: name.trim(), goal: goal.trim(), recording });
      setFrames([]);
      saved(draft);
    } catch (e) {
      setBusy(false);
      report((e as Error).message + ' Your selections are still here. If the connection failed, save again without changing them.');
    }
  }

  const message = error && <p ref={issue} role="alert" className="scroll-mt-36 scroll-mb-14 text-set-err">{error}</p>;
  return <dialog ref={dialog} aria-labelledby="demo-title" onCancel={e => { e.preventDefault(); discard(); }}
    className="set-card m-auto text-set-text w-[min(92vw,56rem)] max-h-[92dvh] overflow-y-auto overscroll-contain p-0 shadow-pop [&_button]:min-h-11 [&_button]:inline-flex [&_button]:items-center [&_button]:justify-center [&_button]:gap-1.5 backdrop:bg-black/55">
    <header className="sticky top-0 z-10 flex flex-wrap gap-2 justify-between items-center bg-set-panel border-b border-set-border px-4 py-3">
      <div>
        <h2 id="demo-title" className="font-semibold">Human demonstration</h2>
        <p className={'text-xs flex items-center gap-2 mt-1 ' + (active ? 'text-set-accent' : 'text-set-dim')} role="status">
          {active && <span className="h-2 w-2 rounded-full bg-set-err"/>}{labels[phase]}
          {phase !== 'idle' && <span className="tabular-nums">{timecode(elapsed).slice(0,5)}</span>}
        </p>
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        {active && <button className="set-btn" onClick={() => recorder.current?.pause()}><Pause size={15}/> Pause</button>}
        {phase === 'paused' && <button className="set-btn" onClick={pick}><Play size={15}/> Resume</button>}
        {!stopped && phase !== 'idle' && <button className="set-btn" onClick={() => recorder.current?.stop()}><Square size={14}/> Stop</button>}
        <button type="button" className="set-btn" disabled={busy} onClick={discard}><Trash2 size={15}/> Discard</button>
      </div>
    </header>
    <div className="p-4 sm:p-5 space-y-5 text-sm">
      {!stopped && phase !== 'idle' && message}
      {phase === 'idle' ? <>
        <p className="text-set-dim">Choose one application window. Take up to eight stills by hand. SET captures no sound, typing or mouse events. You can hide private details and choose which frames to save after stopping.</p>
        <label className="block">Save evidence with this notebook
          <select className="set-input w-full mt-1" value={notebookId} onChange={e => chooseNotebook(e.target.value)}>
            <option value="">Choose a notebook</option>
            {notebooks.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
          </select>
        </label>
        <div className="grid sm:grid-cols-2 gap-3">
          <label>Application<input value={app} onChange={e => setApp(e.target.value)} className="set-input mt-1 w-full" maxLength={80}/></label>
          <label>Version<input value={version} onChange={e => setVersion(e.target.value)} className="set-input mt-1 w-full" maxLength={60}/></label>
        </div>
        <label className="block">Project or settings (optional)
          <input value={context} onChange={e => setContext(e.target.value)} maxLength={400} className="set-input w-full mt-1"/>
        </label>
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-1" checked={permission} onChange={e => permit(e.target.checked)}/>
          I have permission to show this window and record the selected steps.
        </label>
        {message}
        <button className="set-btn-primary" disabled={!permission || !app.trim() || !version.trim() || !notebookId}
          onClick={pick}><Camera size={16} aria-hidden/> Choose window</button>
      </> : <p className="text-set-dim">{app} {version} · {notebooks.find(n => n.id === notebookId)?.title} · {frames.length} of {MAX_STILLS} stills</p>}
      <video ref={video} muted playsInline disablePictureInPicture aria-label="Live window preview"
        className={'w-full object-contain max-h-[48vh] rounded-lg bg-black ' + (!active ? 'hidden' : '')} />
      {active && <div className="flex flex-wrap gap-3 justify-between items-center">
        <p className="text-set-dim">Stills stay in this tab. Pause to disconnect the window.</p>
        <button className="set-btn-primary" onClick={capture}><Camera size={16}/> Take frame</button>
      </div>}
      {phase === 'paused' && <p>Any action during this pause will be marked as unobserved. Choose the same window to resume.</p>}
      {!stopped && !!frames.length && <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {frames.map(({ still }, i) => <figure key={still.id}>
          <DemonstrationFrame frame={still} label={'Local frame ' + (i + 1)}/>
          <figcaption className="text-xs mt-1 text-set-dim">{timecode(still.atMs)}</figcaption>
        </figure>)}
      </div>}
      {stopped && !frames.length && <>{message}<p>No frames kept. Discard to start a new demonstration.</p></>}
      {stopped && !!frames.length && <fieldset disabled={busy} className="space-y-5 min-w-0" onChange={() => confirm(false)}>
        <p className="text-set-dim">Select only frames you want to share. Add the action you observed and its visible result. Each transcript excerpt uses the time of its frame.</p>
        {timeline?.gaps.map(gap => <p className="text-set-warn" key={gap.fromMs}>
          Paused {timecode(gap.fromMs)} – {timecode(gap.toMs)} · No observations
        </p>)}
        {frames.map(({ still, selected }, i) => <section key={still.id} aria-label={'Frame ' + (i + 1)} className="border-t border-set-border pt-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <label className="flex gap-2 items-center font-semibold"><input type="checkbox" checked={selected}
              onChange={e => replace(i, { still, selected: e.target.checked })}/> Include frame {i + 1} · {timecode(still.atMs)}</label>
            <button className="set-btn text-xs" onClick={() => replace(i)}>Remove frame</button>
          </div>
          <div className="grid md:grid-cols-[1.25fr_1fr] gap-4">
            <DemonstrationFrame frame={still} label={'Frame ' + (i + 1)} replace={next => replace(i, { still: next, selected: false })}/>
            <div className="space-y-3 min-w-0">
              {(['action','result','transcript'] as const).map(field => <label className="block" key={field}>
                {{action:'Observed action', result:'Visible result', transcript:'Transcript excerpt (optional)'}[field]}
                <input maxLength={500} value={still[field]} className="set-input w-full mt-1" onChange={e =>
                  replace(i, { still: { ...still, [field]: e.target.value }, selected })}/>
              </label>)}
            </div>
          </div>
        </section>)}
        <div className="border-t border-set-border pt-4 grid sm:grid-cols-2 gap-3">
          <label>Unobserved steps (optional)<input maxLength={500} className="set-input w-full mt-1" value={unobserved} onChange={e => setUnobserved(e.target.value)}/></label>
          <label>Suggested steps (optional)<input maxLength={500} className="set-input w-full mt-1" value={suggested} onChange={e => setSuggested(e.target.value)}/></label>
        </div>
        <label className="block">Skill name
          <input maxLength={60} className="set-input w-full mt-1" placeholder="prepare-labels" value={name} onChange={e => setName(e.target.value)}/>
        </label>
        <label className="block">Goal and success criteria
          <textarea maxLength={2000} className="set-input min-h-20 w-full mt-1" value={goal} onChange={e => setGoal(e.target.value)}/>
        </label>
      </fieldset>}
      {stopped && !!frames.length && <div className="space-y-3 border-t border-set-border pt-4">
        <label className="flex items-start gap-3"><input type="checkbox" disabled={!ready || busy} checked={confirmed} className="mt-1"
          onChange={e => confirm(e.target.checked)}/>
          I reviewed the selected frames and text for private details. Save them for workspace members with both skill and teaching permissions.
        </label>
        <p className="text-set-dim text-xs">Only selected frames and notes will leave this tab. No AI provider receives this demonstration. Discard deletes unsaved work.</p>
        <button type="button" className="set-btn-primary" onClick={() => void save()}
          disabled={!ready || !confirmed || busy || goal.trim().length < 10 || !name.trim()}>
          {busy ? 'Saving…' : 'Save draft with ' + selected.length + (selected.length === 1 ? ' frame' : ' frames')}
        </button>
        {message}
      </div>}
    </div>
  </dialog>;
}
