import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import { useApp } from '../../stores/app';
import { AI_CONNECTION_CHANGED } from '../copilot/voiceCapabilities';
import LocalGameBuilder from '../LocalGameBuilder';
import ModelSettings from '../ModelSettings';

interface Props { spaceId: string; onDone: () => void }
interface LocalServer { kind: 'ollama' | 'lmstudio'; baseUrl: string; models: string[] }
interface Provider { name: string; is_default?: boolean; chat_model?: string; base_url?: string }
interface Providers { providers: Provider[] }
const names = { ollama: 'Ollama', lmstudio: 'LM Studio' };

export default function LocalSetup({ spaceId, onDone }: Props) {
  const role = useApp(s => s.spaces.find(space => space.id === spaceId)?.role);
  if (role !== 'owner' && role !== 'editor') return null;
  return <Setup key={spaceId} spaceId={spaceId} owner={role === 'owner'} onDone={onDone} />;
}

function Setup({ spaceId, owner, onDone }: Props & { owner: boolean }) {
  const title = useId(), consent = useId();
  const base = '/spaces/' + spaceId;
  const providers = useApiResource<Providers>(base + '/providers');
  const existing = providers.data?.providers?.find(p => p.is_default && p.chat_model) ?? providers.data?.providers?.find(p=>p.chat_model);
  const [scan, setScan] = useState(false);
  const [selected, setSelected] = useState('');
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState<{ id: string; url: string }>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const connected = !!submitted && existing?.base_url === submitted.url && existing.chat_model === submitted.id;
  // A refresh can also confirm a write whose original response never arrived.
  useEffect(() => {
    if (connected) window.dispatchEvent(new Event(AI_CONNECTION_CHANGED));
  }, [connected]);

  // Discover services only on request. A game download never enables chat.
  const discovery = useApiResource<{ servers: LocalServer[] }>(scan && !existing ? base + '/ai/detect-local' : null);
  const models = (discovery.data?.servers ?? []).flatMap(server => [...new Set(server.models)]
    .filter(id => typeof id === 'string' && id.trim() && !/embed|[:-]cloud$/i.test(id))
    .map(id => ({ id, key: server.kind + ':' + id, name: names[server.kind], url: server.baseUrl + '/v1' })));
  const chosen = models.find(model => model.key === selected) ?? models[0];

  async function connect() {
    if (!chosen || existing || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    setFailed(false);
    const url = base + '/providers';
    try {
      // The workspace may have changed while choosing, or a prior POST may
      // have succeeded even though its response was lost.
      const current = await api.get<Providers>(url, controller.signal);
      if (controller.signal.aborted) return;
      if (current.providers.some(p=>p.chat_model)) {
        providers.update(() => current);
        return;
      }
      setSubmitted(chosen);
      const { provider } = await api.post<{ provider: Provider }>(url, {
        name: chosen.name + ' (local)', baseUrl: chosen.url, chatModel: chosen.id,
        embedModel: null, isDefault: false,
      });
      providers.update(() => ({ providers: [provider] }));
    } catch {
      if (!controller.signal.aborted) {
        setFailed(true);
        providers.reload();
      }
    } finally {
      pending.current = null;
      setSaving(false);
    }
  }

  return <div className="min-w-0 space-y-5 text-sm text-set-text [overflow-wrap:anywhere]">
    {owner && <LocalGameBuilder spaceId={spaceId} onboarding />}
    <section aria-labelledby={title} className="min-w-0 space-y-2">
      <h3 id={title} className="text-lg font-semibold tracking-tight">Workspace chat</h3>
      {providers.loading ? <p role="status" className="text-set-dim">Checking chat settings…</p>
        : providers.error || !Array.isArray(providers.data?.providers) ? <>
          <p role="alert" className="text-set-err">Couldn’t check the workspace’s chat settings.</p>
          <button type="button" className="set-btn min-h-11" onClick={providers.reload}>Retry</button>
        </> : existing ? <p role="status" className="leading-relaxed text-set-dim">
          {connected ? 'Saved ' + existing.chat_model + ' for workspace chat.' : 'This workspace already has a provider, ' + existing.name + '.'}
          {' '}Manage it in Settings → AI Providers.
        </p> : <>
          <p className="leading-relaxed text-set-dim">Look for chat models available to the SET server through Ollama or LM Studio.</p>
          <button type="button" className="set-btn min-h-11" disabled={discovery.loading || saving}
            onClick={() => { setFailed(false); if (scan) discovery.reload(); else setScan(true); }}>
            {discovery.loading ? 'Looking for models…' : scan ? 'Scan again' : 'Find local models'}
          </button>
          {!discovery.loading && scan && (discovery.error
            ? <p role="alert" className="text-set-err">Couldn’t check local models. Try scanning again.</p>
            : !chosen ? <p role="status" className="text-set-dim">No chat models found. Start Ollama or LM Studio with a model loaded, then scan again.</p>
            : <>
              <label className="block min-w-0 pt-1 font-medium">
                Chat model
                <select className="set-input mt-1 min-h-11 w-full min-w-0 font-normal max-md:text-base"
                  disabled={saving} value={chosen.key} onChange={e => { setSelected(e.target.value); setFailed(false); }}>
                  {models.map(model => <option key={model.key} value={model.key}>{model.name} · {model.id}</option>)}
                </select>
              </label>
              <p id={consent} className="leading-relaxed text-set-dim">
                This sets up chat for everyone in this workspace. SET will send prompts and relevant content to {chosen.name}.
              </p>
              {failed && <p role="alert" className="text-set-err">Couldn’t confirm the connection. Try again.</p>}
              <button type="button" className="set-btn min-h-11" aria-describedby={consent}
                disabled={saving} onClick={connect}>{saving ? 'Saving…' : 'Use for workspace chat'}</button>
            </>)}
        </>}
    </section>
    {owner && <ModelSettings spaceId={spaceId} onboarding />}
    <button type="button" className="set-btn-primary min-h-11 w-full" disabled={saving} onClick={onDone}>Continue to SET</button>
  </div>;
}
