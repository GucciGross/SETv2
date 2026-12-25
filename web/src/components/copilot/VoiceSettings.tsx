import { useEffect, useState } from 'react';
import { getToken } from '../../lib/api';
import { useApp } from '../../stores/app';
import { browserDictationAvailable } from '../../lib/voiceFallback';
import { AI_CONNECTION_CHANGED, nativeVoiceSelected, useVoiceCapabilities } from './voiceCapabilities';
import { useCodexVoiceChoice } from './useCodexVoice';
import type { CodexVoiceCatalog } from './codexVoiceClient';

/** Diagnostics only: checking setup never requests the microphone or records. */
export default function VoiceSettings() {
  const { data, error } = useVoiceCapabilities();
  const secure = window.isSecureContext;
  const browser = browserDictationAvailable();
  const native = nativeVoiceSelected(data);
  return <section className="set-card p-4 mt-4" aria-labelledby="voice-setup-heading">
    <h2 id="voice-setup-heading" className="font-semibold">Voice setup</h2>
    <dl className="mt-3 space-y-3 text-sm">
      <div>
        <dt className="font-medium">Microphone</dt>
        <dd className="text-set-dim">{secure
          ? 'Choose Talk to Copilot to request access.'
          : <span role="alert">Blocked on HTTP. Use HTTPS with a certificate this device trusts, even on a local network.</span>}</dd>
      </div>
      <div>
        <dt className="font-medium">Speech recognition</dt>
        <dd role="status" className="text-set-dim">{!data ? error || 'Checking…'
          : native ? 'Codex realtime (experimental). Requires a supported account and server. If it fails, SET won’t switch providers.'
          : data.serverTranscription ? 'The configured service transcribes your audio. Your browser reads Copilot’s replies.'
          : browser ? 'Your browser may send audio to its speech service. It also reads Copilot’s replies.'
          : 'Unavailable in this browser. Set up server transcription to use voice.'}</dd>
      </div>
    </dl>
    {data && !native && <details className="mt-3 text-sm">
      <summary className="cursor-pointer min-h-11 py-3">Configure server transcription</summary>
      <div className="space-y-2 text-set-dim [overflow-wrap:anywhere]">
        <p>Voice uses your Copilot chat. A chat model alone can’t transcribe speech.</p>
        <p>On the SET server, set <code>TRANSCRIBE_BASE_URL</code> to a service that supports <code>/audio/transcriptions</code> and <code>TRANSCRIBE_MODEL</code> to its speech model.</p>
        <p>If required, use <code>TRANSCRIBE_API_KEY</code>. Keep credentials out of the URL. Restart SET, then recheck.</p>
      </div>
    </details>}
    <VoicePicker visible={native} />
    <button type="button" className="set-btn mt-3 min-h-11" onClick={() => window.dispatchEvent(new Event(AI_CONNECTION_CHANGED))}>Recheck voice setup</button>
  </section>;
}

/** Live per-user catalog, separate from the audio session lifecycle. Fails closed with retry. */
function VoicePicker({ visible }: { visible: boolean }) {
  const userId = useApp(s => s.user?.id ?? '');
  const spaceId = useApp(s => s.currentSpaceId ?? '');
  const choice = useCodexVoiceChoice();
  const [catalog, setCatalog] = useState<CodexVoiceCatalog | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!visible) return;
    let current = true; // late-response guard: user/space changes and unmounts discard stale responses
    setCatalog(null); setCatalogError('');
    (async () => {
      try {
        const response = await fetch(`/api/copilot/voice/codex/voices?spaceId=${encodeURIComponent(spaceId)}`, {
          headers: { authorization: `Bearer ${getToken()}` }, cache: 'no-store', signal: AbortSignal.timeout(15_000),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Voice catalog could not be loaded.');
        if (!data || !Array.isArray(data.v1) || !Array.isArray(data.v2)) throw new Error('The server returned an unreadable voice catalog.');
        if (current) setCatalog(data);
      } catch (e: any) {
        if (current) {
          setCatalog(null);
          setCatalogError(e?.name === 'TimeoutError' ? 'Loading voices timed out.'
            : e instanceof TypeError || e instanceof SyntaxError ? 'Could not load voices. Check your connection.'
            : e?.message || 'Could not load voices.');
        }
      }
    })();
    return () => { current = false; };
  }, [visible, userId, spaceId, attempt]);
  if (!visible) return null;
  if (!catalog && !catalogError) return <p role="status" className="text-xs text-set-dim mt-3">Loading voices…</p>;
  if (!catalog) return <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
    <p role="alert" className="text-set-err [overflow-wrap:anywhere]">{catalogError}</p>
    <button type="button" className="set-btn min-h-11" onClick={() => { setCatalogError(''); setAttempt(n => n + 1); }}>Retry voices</button>
  </div>;
  // Neutral protocol-group names: v1/v2 are wire protocol generations of
  // thread/realtime/listVoices, not model tiers. No compatibility is claimed.
  const groups = [
    catalog.v1.length > 0 && { label: 'Voices (v1 protocol)', voices: catalog.v1 },
    catalog.v2.length > 0 && { label: 'Voices (v2 protocol)', voices: catalog.v2 },
  ].filter(Boolean) as { label: string; voices: string[] }[];
  return <label className="flex flex-wrap items-center gap-2 text-sm mt-3 min-h-11">
    <span>Voice</span>
    <select className="set-input text-sm min-h-11" aria-label="Voice" value={choice.voice ?? ''} onChange={e => choice.setVoice(e.target.value || null)}>
      <option value="">Account default</option>
      {groups.map(g => <optgroup key={g.label} label={g.label}>{g.voices.map(v => <option key={v} value={v}>{v}</option>)}</optgroup>)}
    </select>
    <span className="text-xs text-set-dim">Applies to your next conversation. If a voice fails, try Account default.</span>
  </label>;
}
