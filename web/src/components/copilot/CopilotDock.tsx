import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Mic, Square, Keyboard } from 'lucide-react';
import { useAgent, useCopilotKit } from '@copilotkit/react-core/v2';
import { askAgent, GUIDE_AGENT } from '../../lib/copilot';
import { uuid } from '../../lib/utils';
import { openSetCopilot, focusCopilotInput, isSetCopilotOpen, COPILOT_TOGGLE_SELECTOR } from '../../lib/copilotLauncher';
import { useCopilotVoice, type VoiceState } from './useCopilotVoice';
import { useCodexVoice } from './useCodexVoice';
import { runVoiceCopilot } from './runVoiceCopilot';
import { useVoiceCapabilities, nativeVoiceSelected } from './voiceCapabilities';
import './copilotDock.css';

interface Interaction {
  open: boolean; mode: 'voice' | 'text'; state: VoiceState | 'live'; error: string; interim: string;
  sending: boolean; ready: boolean; spoken: boolean; speaking: boolean;
  inputStream: MediaStream | null; outputStream: MediaStream | null;
  text: (source?: HTMLElement) => void; voice: (source?: HTMLElement) => void;
  sendPrompt: (text: string, summary: string, source?: HTMLElement) => boolean;
  promptSummary: (id: string, content: unknown) => string | undefined;
  toggleSpoken: () => void; stopRun: () => void;
}
const InteractionContext = createContext<Interaction | null>(null);
export function useCopilotInteraction() {
  const value = useContext(InteractionContext);
  return value;
}

/** One interaction state for the dock AND the open chat's header. Never a second agent. */
export function CopilotInteractionProvider({ children }: { children: ReactNode }) {
  const { agent } = useAgent({ agentId: GUIDE_AGENT });
  // Keep display labels local to the active chat. A typed, edited or restored
  // message must never be hidden because its text resembles a template.
  const prompts = useRef(new Map<string, { text: string; summary: string }>());
  const { copilotkit } = useCopilotKit();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'voice' | 'text'>('text');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [runError, setRunError] = useState('');
  const stoppedByUser = useRef(false);
  const [spoken, setSpoken] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  // Typed chat is sent by CopilotKit, not our voice callbacks. Listen to the
  // shared agent as well, otherwise RUN_ERROR/HTTP failures leave only a user
  // bubble. Do not expose raw provider bodies or automatically replay tools.
  useEffect(() => {
    if (!agent) return;
    const subscription = agent.subscribe({
      onRunInitialized: () => { stoppedByUser.current = false; setRunError(''); },
      onRunErrorEvent: ({ event }) => {
        if (stoppedByUser.current || event.code === 'abort') return;
        const hint = /empty response/i.test(event.message)
          ? 'The AI returned no reply.'
          : /sign.in|unauthenticated|unauthorized|\b401\b/i.test(event.message)
            ? 'Copilot needs you to sign in again.'
            : 'Copilot could not finish this reply.';
        setRunError(`${hint} Open AI setup to check your connection, then retry. Review any completed actions before retrying.`);
      },
      onRunFailed: ({ error }) => {
        if (stoppedByUser.current || error.name === 'AbortError') return;
        setRunError(previous => previous || 'The Copilot connection failed. Check your connection and AI setup, then retry. Review any completed actions before retrying.');
      },
    });
    return () => subscription.unsubscribe();
  }, [agent]);

  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const origin = useRef<HTMLElement | undefined>(undefined);
  const focusCleanup = useRef<(() => void) | undefined>(undefined);
  const live = useRef(true);
  const stopSpeech = useCallback(() => {
    if (utterance.current) {
      utterance.current.onstart = null; utterance.current.onend = null; utterance.current.onerror = null;
      utterance.current = null;
    }
    window.speechSynthesis?.cancel();
    if (live.current) setSpeaking(false);
  }, []);
  const capabilities = useVoiceCapabilities();
  const nativeSelected = nativeVoiceSelected(capabilities.data);
  const dictation = useCopilotVoice(text => {
    if (!agent || agent.isRunning) { setSendError('Copilot is still working. Wait for this run to finish, then try again.'); return; }
    openSetCopilot(); setSending(true); setSendError('');
    void askAgent(agent, text).catch(() => { if (live.current) setSendError('The voice message could not finish. Review the chat and retry.'); })
      .finally(() => { if (live.current) setSending(false); });
  }, capabilities.data?.serverTranscription ?? null);


  const native = useCodexVoice(async (text, signal) => {
    if (signal.aborted) return { success: false, text: 'Voice cancelled.' };
    openSetCopilot(); setSending(true); setSendError('');
    try { return await runVoiceCopilot(agent, text, signal, askAgent); }
    finally { if (live.current) setSending(false); }
  }, spoken);
  const cancelVoice = useCallback(() => {
    native.cancel(); dictation.cancel(); stopSpeech();
  }, [native.cancel, dictation.cancel, stopSpeech]);
  const voice = {
    state: native.state !== 'idle' ? native.state : dictation.state,
    error: capabilities.error || (nativeSelected ? native.error : dictation.error),
    interim: nativeSelected ? native.interim : dictation.interim,
    ready: capabilities.data !== null,
    cancel: cancelVoice,
    stop: () => native.state !== 'idle' ? native.cancel() : dictation.stop(),
    start: () => {
      cancelVoice();
      if (!window.isSecureContext) {
        setSendError('Microphone blocked: use trusted HTTPS for SET on your phone. An http:// LAN address cannot use the microphone. Open AI setup for help.');
        return;
      }
      if (!capabilities.data) {
        setSendError(capabilities.error || 'Checking voice setup. Tap Voice again when the check finishes.');
        capabilities.refresh();
        return;
      }
      // Deliberately no await/fetch here: Safari speech recognition must start
      // from the user's tap. A selected native error never falls back to STT.
      if (nativeSelected) void native.start(capabilities.data);
      else void dictation.start();
    },
  };

  useEffect(() => {
    live.current = true;
    setOpen(false);
    let buttonObserver: MutationObserver | undefined;
    const connect = () => {
      const button = document.querySelector<HTMLButtonElement>(COPILOT_TOGGLE_SELECTOR);
      if (!button) return false;
      let wasOpen = isSetCopilotOpen(button);
      setOpen(wasOpen);
      const update = () => {
        const next = isSetCopilotOpen(button);
        setOpen(next);
        if (wasOpen && !next) {
          voice.cancel(); setMode('text');
          requestAnimationFrame(() => { if (origin.current?.isConnected) origin.current.focus({ preventScroll: true }); });
        }
        wasOpen = next;
      };
      buttonObserver = new MutationObserver(update);
      buttonObserver.observe(button, { attributes: true, attributeFilter: ['aria-pressed', 'data-state'] });
      return true;
    };
    const mounting = new MutationObserver(() => { if (connect()) mounting.disconnect(); });
    if (!connect()) mounting.observe(document.body, { childList: true, subtree: true });
    const hidden = () => { if (document.hidden) { voice.cancel(); } };
    const reset = () => { stoppedByUser.current = true; voice.cancel(); setMode('text'); setSendError(''); setRunError(''); };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('set:copilot-reset-input', reset);
    return () => {
      live.current = false; mounting.disconnect(); buttonObserver?.disconnect();
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('set:copilot-reset-input', reset);
      voice.cancel(); focusCleanup.current?.();
    };
  }, [voice.cancel]);

  // Read the current capture state without unsubscribing (and cancelling speech)
  // when transcription finishes while a fast assistant response starts playing.
  const captureState = useRef(voice.state); captureState.current = voice.state;
  useEffect(() => {
    if (!agent || nativeSelected || mode !== 'voice' || !spoken || !('speechSynthesis' in window)) return;
    const sub = agent.subscribe({ onTextMessageEndEvent: (params: any) => {
      if (captureState.current === 'listening' || captureState.current === 'requesting' || document.hidden) return;
      const text = String(params?.textMessageBuffer ?? '').replace(/[#*`_>\[\]]/g, '').slice(0, 1600).trim();
      if (!text) return;
      stopSpeech();
      const reply = new SpeechSynthesisUtterance(text);
      utterance.current = reply;
      reply.onstart = () => { if (live.current && utterance.current === reply) setSpeaking(true); };
      const ended = () => {
        if (live.current && utterance.current === reply) { utterance.current = null; setSpeaking(false); }
      };
      reply.onend = ended; reply.onerror = ended;
      window.speechSynthesis.speak(reply);
    } });
    return () => { sub.unsubscribe(); stopSpeech(); };
  }, [agent, mode, spoken, nativeSelected, stopSpeech]);

  const ensureOpen = (source?: HTMLElement) => {
    if (!open && source) origin.current = source;
    if (!openSetCopilot()) { setSendError('Copilot is not ready yet. Try again in a moment.'); return false; }
    return true;
  };
  const text = (source?: HTMLElement) => {
    voice.cancel(); setMode('text'); setSendError('');
    if (ensureOpen(source)) { focusCleanup.current?.(); focusCleanup.current = focusCopilotInput(); }
  };
  const toggleVoice = (source?: HTMLElement) => {
    // Select the visual modality immediately, even if permission/capabilities
    // are pending or the shared agent is working. Never reveal text on failure.
    focusCleanup.current?.(); setMode('voice'); setSendError('');
    if (document.activeElement instanceof HTMLTextAreaElement) document.activeElement.blur();
    if (!ensureOpen(source)) return;
    if (voice.state === 'listening' || voice.state === 'live') { voice.stop(); return; }
    if (voice.state === 'requesting' || voice.state === 'transcribing') { voice.cancel(); return; }
    if (sending || agent?.isRunning) return;
    void voice.start();
  };
  const value: Interaction = {
    open, mode, state: voice.state, error: runError || (mode === 'voice' ? sendError || voice.error : sendError), interim: voice.interim,
    sending: sending || !!agent?.isRunning, ready: voice.ready, spoken, speaking,
    inputStream: nativeSelected ? native.inputStream : dictation.inputStream,
    outputStream: spoken ? native.outputStream : null,
    text, voice: toggleVoice,
    promptSummary: (id, content) => {
      const prompt = prompts.current.get(id);
      if (prompt && prompt.text === content) return prompt.summary;
    },
    sendPrompt: (question, summary, source) => {
      if (!question.trim() || !agent || sending || agent.isRunning || voice.state !== 'idle' || !ensureOpen(source)) return false;
      setMode('text');
      setSending(true);
      setSendError('');
      const id = uuid();
      for (const key of prompts.current.keys()) {
        if (!agent.messages.some(message => message.id === key)) prompts.current.delete(key);
      }
      prompts.current.set(id, { text: question, summary });
      void askAgent(agent, question, id).catch(() => {
        if (live.current) setSendError('Couldn’t send the question. Check your connection and try again.');
      }).finally(() => { if (live.current) setSending(false); });
      focusCleanup.current?.();
      focusCleanup.current = focusCopilotInput();
      return true;
    },
    toggleSpoken: () => { setSpoken(v => !v); stopSpeech(); },
    stopRun: () => {
      stoppedByUser.current = true;
      voice.cancel();
      try { copilotkit.stopAgent({ agent }); }
      catch { try { agent.abortRun(); } catch { setSendError('Copilot could not stop. Switch to text to review the run.'); } }
    },
  };
  return <InteractionContext.Provider value={value}>{children}</InteractionContext.Provider>;
}

export function CopilotModeControls({ compact = false }: { compact?: boolean }) {
  const i = useCopilotInteraction();
  // Standalone chat fixtures can omit the application dock.
  if (!i) return null;
  const recording = i.state === 'listening';
  const active = i.state !== 'idle';
  const label = i.state === 'live' ? 'End Codex voice conversation' : recording ? 'Stop recording and send to Copilot' : active ? 'Cancel voice input' : 'Talk to Copilot';
  return (
    <div className={`set-copilot-mode${compact ? ' set-copilot-mode--compact' : ''}`}>
      <div className="set-copilot-rocker" role="group" aria-label="Copilot voice and text" data-listening={recording || i.state === 'live' || undefined}>
        <button type="button" className="set-copilot-rocker-voice" aria-label={label} title={compact ? label : undefined}
          aria-pressed={i.open && i.mode === 'voice'}
          onClick={e => i.voice(e.currentTarget)}>
          {active ? <Square size={16} aria-hidden /> : <Mic size={18} aria-hidden />}
          {!compact && <span>Talk to Copilot</span>}
        </button>
        <span className="set-copilot-rocker-divider" aria-hidden />
        <button type="button" className="set-copilot-rocker-text" aria-label="Type to Copilot" title={compact ? 'Type to Copilot' : undefined}
          aria-pressed={i.open && i.mode === 'text'} onClick={e => i.text(e.currentTarget)}>
          <Keyboard size={19} aria-hidden />
          {!compact && <span>Type to Copilot</span>}
        </button>
      </div>
      {i.error && (compact ? i.mode === 'text' : !i.open) && <div className="set-copilot-voice-status">
        <span role="alert">{i.error}</span>
      </div>}
    </div>
  );
}

/** Takes layout space: no content hidden behind a floating, oversized launcher. */
export default function CopilotDock({ children }: { children: ReactNode }) {
  const interaction = useCopilotInteraction();
  const open = interaction?.open ?? false;
  useEffect(() => {
    document.body.classList.add('set-command-dock');
    return () => document.body.classList.remove('set-command-dock');
  }, []);
  return (
    <section className="set-copilot-command-dock" aria-label="Workspace controls" style={open ? { visibility: 'hidden' } : undefined}>
      <CopilotModeControls />
      {children}
    </section>
  );
}
