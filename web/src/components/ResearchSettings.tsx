import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { uuid } from '../lib/utils';
import { reportStyles, type ReportTemplate, type ResearchPreferences } from '../lib/reportOptions';
import { confirmDialog } from './Confirm';

export default function ResearchSettings({ spaceId, owner }: { spaceId: string; owner: boolean }) {
  const path = `/spaces/${spaceId}/settings`;
  const { data, error, reload } = useApiResource<{ settings: { research?: ResearchPreferences } }>(owner ? path : null);
  if (!owner) return <div className="space-y-3 text-sm">
    <p>Only owners can change research settings.</p>
    <Link className="set-btn inline-flex min-h-11 items-center" to={`/app/space/${spaceId}/research`}>Open research</Link>
  </div>;
  if (error) return <p role="alert" className="text-sm">Couldn’t load research settings.{' '}
    <button className="set-btn min-h-11" onClick={reload}>Try again</button>
  </p>;
  if (!data) return <p role="status">Loading research settings…</p>;
  return <SettingsForm path={path} initial={data.settings?.research ?? {}} />;
}

function SettingsForm({ path, initial }: { path: string; initial: ResearchPreferences }) {
  const [templates, setTemplates] = useState(initial.templates ?? []);
  const [templateResult, setTemplateResult] = useState('');
  const [templateError, setTemplateError] = useState('');
  const [draft, setDraft] = useState({ name: '', instructions: '' });
  const [saving, setSaving] = useState<'settings' | 'templates'>();
  const [result, setResult] = useState<'saved' | 'failed'>();
  const [url, setUrl] = useState(initial.firecrawlUrl ?? '');
  const [savedUrl, setSavedUrl] = useState(url);
  const [keySaved, setKeySaved] = useState(!!initial.firecrawlConfigured);
  const [key, setKey] = useState('');
  const [removeKey, setRemoveKey] = useState(false);
  const changingService = keySaved && url.trim() !== savedUrl;
  const savePreferences = async (form: FormData) => {
    if (saving) return;
    setSaving('settings');
    setResult(undefined);
    try {
      await api.patch(path, { settings: { research: {
        chatModel: String(form.get('chatModel')).trim(), visionModel: String(form.get('visionModel')).trim(),
        style: form.get('style'), maxPages: Number(form.get('maxPages')), maxMinutes: Number(form.get('maxMinutes')),
        firecrawlUrl: url.trim(),
        firecrawlKey: removeKey ? null : key.trim() || undefined,
      } } });
      setKeySaved(!removeKey && (!!key.trim() || (keySaved && !changingService)));
      setSavedUrl(url.trim());
      setRemoveKey(false);
      setKey('');
      setResult('saved');
    } catch {
      setResult('failed');
    } finally {
      setSaving(undefined);
    }
  };

  const saveTemplates = async (remove?: ReportTemplate) => {
    if (saving) return;
    if (remove && !await confirmDialog({
      title: `Remove “${remove.name}”?`, body: 'This removes the template for everyone in the workspace.',
      danger: true, confirmLabel: 'Remove',
    })) return;
    const next = remove ? templates.filter(t => t.id !== remove.id)
      : [...templates, { id: uuid(), name: draft.name.trim(), instructions: draft.instructions.trim() }];
    setSaving('templates');
    setTemplateError('');
    setTemplateResult('');
    try {
      await api.patch(path, { settings: { research: { templates: next } } });
      setTemplates(next);
      if (!remove) setDraft({ name: '', instructions: '' });
      setTemplateResult(remove ? 'Template removed.' : 'Template added.');
    } catch {
      setTemplateError('Couldn’t confirm the change. Check your connection and try again.');
    } finally {
      setSaving(undefined);
    }
  };

  return <div className="space-y-4">
    <form className="set-card p-4" onChange={() => setResult(undefined)}
      onSubmit={event => { event.preventDefault(); void savePreferences(new FormData(event.currentTarget)); }}>
      <fieldset disabled={!!saving} className="grid min-w-0 gap-4 text-sm sm:grid-cols-2">
        <legend className="mb-3 text-base font-semibold">Workspace defaults</legend>
        <label>Research model
          <input name="chatModel" className="set-input mt-1 min-h-11" placeholder="Workspace default" defaultValue={initial.chatModel} />
          <span className="mt-1 block text-set-dim">Requires tool calling.</span>
        </label>
        <label>Vision model (optional)
          <input name="visionModel" className="set-input mt-1 min-h-11" placeholder="Model ID" defaultValue={initial.visionModel} />
          <span className="mt-1 block text-set-dim">For pages without readable text.</span>
        </label>
        <label>Page limit
          <input name="maxPages" className="set-input mt-1 min-h-11" type="number" required min={1} max={120} defaultValue={initial.maxPages ?? 40} />
        </label>
        <label>Time limit (minutes)
          <input name="maxMinutes" className="set-input mt-1 min-h-11" type="number" required min={5} max={4320} defaultValue={initial.maxMinutes ?? 25} />
        </label>
        <label className="sm:col-span-2">Default report style
          <select name="style" className="set-input mt-1 min-h-11" defaultValue={initial.style ?? 'ste'}>
            {reportStyles.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <details className="sm:col-span-2">
          <summary className="min-h-11 cursor-pointer py-3 font-semibold">Firecrawl {keySaved ? '· Key saved' : '(optional)'}</summary>
          <p className="mb-3 text-set-dim">SET uses local search and page rendering by default. Firecrawl sends page requests to the service you choose.</p>
          <label className="block">Firecrawl URL
            <input className="set-input mt-1 min-h-11" type="url" placeholder="https://api.firecrawl.dev"
              value={url} autoCapitalize="none" spellCheck={false} onChange={event => { setUrl(event.target.value); setKey(''); }} />
          </label>
          <label className="mt-3 block">{keySaved ? 'Replace API key' : 'Firecrawl API key'}
            <input className="set-input mt-1 min-h-11" type="password" autoComplete="new-password"
              disabled={removeKey} value={key} onChange={event => setKey(event.target.value)} />
          </label>
          {keySaved && !changingService && <label className="mt-2 flex min-h-11 items-center gap-2">
            <input type="checkbox" className="size-4 accent-set-accent" checked={removeKey}
              onChange={e => { setRemoveKey(e.target.checked); setKey(''); }} /> Remove saved key
          </label>}
        </details>
        {changingService && !key.trim() && <p className="sm:col-span-2" role="alert">
          Saving this URL removes the previous key. Enter a new key if the service needs one.
        </p>}
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button className="set-btn-primary min-h-11">{saving === 'settings' ? 'Saving…' : 'Save research settings'}</button>
          {result === 'saved' && <p role="status" className="text-set-ok">Settings saved.</p>}
          {result === 'failed' && <p role="alert" className="text-set-err">Couldn’t confirm the settings. Check your connection and try again.</p>}
        </div>
      </fieldset>
    </form>
    <form className="set-card p-4" onSubmit={event => { event.preventDefault(); void saveTemplates(); }}>
      <fieldset className="min-w-0 space-y-3 text-sm" disabled={!!saving}>
        <legend className="text-base font-semibold">Report templates</legend>
        <p className="text-set-dim">Each template replaces the built-in style when selected for a report.</p>
        {templates.map(t => <div key={t.id} className="flex items-start gap-2 border-b border-set-border">
          <details className="min-w-0 flex-1">
            <summary className="min-h-11 cursor-pointer py-3 font-medium">{t.name}</summary>
            <p className="whitespace-pre-wrap pb-3 text-set-dim">{t.instructions}</p>
          </details>
          <button type="button" className="set-btn-ghost min-h-11" aria-label={'Remove ' + t.name}
            onClick={() => void saveTemplates(t)}>Remove</button>
        </div>)}
        <label className="block">Template name
          <input className="set-input mt-1 min-h-11" value={draft.name} required
            onChange={e => setDraft({ ...draft, name: e.target.value })} />
        </label>
        <label className="block">Writing instructions
          <textarea className="set-input mt-1 min-h-24" placeholder="Number each step. Start with a verb."
            value={draft.instructions} required onChange={e => setDraft({ ...draft, instructions: e.target.value })} />
        </label>
        <button className="set-btn min-h-11" disabled={!draft.name.trim() || !draft.instructions.trim()}>Add template</button>
        {saving === 'templates' && <p role="status">Saving templates…</p>}
        {templateResult && <p role="status" className="text-set-ok">{templateResult}</p>}
        {templateError && <p role="alert" className="text-set-err">{templateError}</p>}
      </fieldset>
    </form>
  </div>;
}
