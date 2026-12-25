import RemoteAccess from '../components/RemoteAccess';
import SystemHealth from '../components/SystemHealth';
import AccountSecurity from '../components/AccountSecurity';
import RoleStudio from '../components/RoleStudio';
import { KeyRound, UserCog } from 'lucide-react';
import ModelSettings from '../components/ModelSettings';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { confirmDialog } from '../components/Confirm';
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { pageDrafts } from '../lib/pageDrafts';
import { Plus, Zap, ShieldCheck, Users, Cpu, Check, LayoutGrid, Bot, PackagePlus, PackageMinus, Plug, Sparkles, Radio, Unlink, Telescope, LayoutTemplate, MonitorSmartphone, Copy, Terminal, HeartPulse, Camera, Gauge, Cloud, Scissors, Trash2, Bell, Upload, CreditCard, Coins, Download, CloudSun, RefreshCw, Sun, ChevronDown, type LucideIcon } from 'lucide-react';
import { useApp } from '../stores/app';
import { CloudBilling } from '../components/CloudSubscription';
import Mascot from '../components/Mascot';
import { activeBot } from '../lib/botLooks';
import { customizeBot } from '../components/BotCustomizer';
import { toast } from '../components/Toast';
import { applyTheme, saveThemePreference, currentTheme, type Theme } from '../lib/theme';
import McpSettings from '../components/McpSettings';
import SkillsSettings from '../components/SkillsSettings';
import LocalGameBuilder from '../components/LocalGameBuilder';
import CodexSettings from '../components/copilot/CodexSettings';
import VoiceSettings from '../components/copilot/VoiceSettings';
import { AI_CONNECTION_CHANGED } from '../components/copilot/voiceCapabilities';

const settingsGroups: { group: string; items: [id: string, label: string, icon: LucideIcon][] }[] = [
  { group: 'AI and automation', items: [
    ['intelligence', 'Intelligence', Sparkles],
    ['providers', 'AI Providers', Cpu],
    ['skills', 'Skills', Sparkles],
    ['mcp', 'Connections & MCP', Plug],
    ['research', 'Deep Research', Telescope],
  ] },
  { group: 'Team', items: [
    ['surfaces', 'Work surfaces', LayoutGrid],
    ['members', 'Members', Users],
    ['roles', 'Role studio', UserCog],
    ['workspace', 'Workspace', ShieldCheck],
    ['health', 'System health', HeartPulse],
    ['billing', 'Billing', CreditCard],
  ] },
  { group: 'Personal', items: [
    ['relay', 'Remote access', Cloud],
    ['security', 'Account security', KeyRound],
    ['appearance', 'Appearance', Sun],
    ['notifications', 'Notifications', Bell],
    ['mascot', 'Bot & mascot', Bot],
  ] },
  { group: 'Connections', items: [
    ['channels', 'Channels', Radio],
    ['companion', 'Companion', MonitorSmartphone],
    ['clipper', 'Clipper', Scissors],
  ] },
];
const cloudGroups = settingsGroups.map(group => ({
  ...group,
  items: group.items.filter(([id]) => id !== 'channels' && id !== 'research'),
}));
const communityGroups = settingsGroups.map(group => ({
  ...group,
  items: group.items.filter(([id]) => id !== 'billing'),
}));

export default function SettingsView() {
  const { spaceId } = useParams();
  const cloud = useApp(s => !!s.spaces.find(space => space.id === spaceId)?.cloud);
  const owner = useApp(s => s.currentSpaceId === spaceId && s.spaces.some(space => space.id === spaceId && space.role === 'owner'));
  const grants = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(space => space.id === spaceId)?.permissions : undefined);
  const groups = (cloud ? cloudGroups : communityGroups).map(group => ({
    ...group, items: group.items.filter(([id]) => owner || (id !== 'health' && (id !== 'channels' || grants?.includes('channels')))),
  }));
  const settingsItems = groups.flatMap(group => group.items);
  const [search, setSearch] = useSearchParams();
  const [expanded, setExpanded] = useState(false);
  const picker = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const selected = search.get('tab') ?? (search.has('billing') ? 'billing' : null);
  const [tab, title, Icon] = settingsItems.find(([id]) => id === selected) ?? settingsItems[0];

  // The shell owns the scroll container. Deep links and history changes should
  // start at the selected section, even when the previous section was long.
  useLayoutEffect(() => {
    root.current?.scrollIntoView({ block: 'start' });
    setExpanded(false);
  }, [tab, spaceId]);

  const choose = (next: string) => {
    if (expanded) picker.current?.focus({ preventScroll: true });
    if (next === tab) return;
    const params = new URLSearchParams(search);
    params.set('tab', next);
    setSearch(params);
  };

  return (
    <div className="set-view" ref={root}>
      <h1 className="set-display mb-5 text-[clamp(2.4rem,4vw,3.25rem)] sm:mb-7">Settings</h1>
      <div className="grid items-start gap-5 min-[1120px]:grid-cols-[12.5rem_minmax(0,1fr)] min-[1120px]:gap-10">
        <nav aria-label="Settings sections" className="min-w-0 min-[1120px]:sticky min-[1120px]:top-4"
          onKeyDown={event => {
            if (event.key === 'Escape' && expanded) {
              setExpanded(false);
              picker.current?.focus();
            }
          }}>
          <button ref={picker} type="button" className="set-btn flex min-h-12 w-full items-center gap-3 text-sm font-semibold min-[1120px]:hidden"
            aria-pressed="true" aria-controls="settings-sections" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <Icon size={17} aria-hidden className="text-set-accent" />{title}
            <ChevronDown size={16} aria-hidden className={'ml-auto motion-safe:transition-transform ' + (expanded ? 'rotate-180' : '')} />
          </button>
          <div id="settings-sections" className={`mt-3 space-y-4 rounded-xl border border-set-border bg-set-panel p-2 py-4
            min-[1120px]:m-0 min-[1120px]:block min-[1120px]:max-h-[calc(100dvh-10rem)] min-[1120px]:overflow-y-auto
            min-[1120px]:rounded-none min-[1120px]:border-0 min-[1120px]:bg-transparent min-[1120px]:p-1 ${expanded ? '' : 'hidden'}`}>
            {groups.map(({ group, items }) => (
              <div key={group} role="group" aria-label={group}>
                <div className="set-kicker mb-1 px-2.5">{group}</div>
                <div className="grid grid-cols-2 min-[1120px]:grid-cols-1">
                  {items.map(([id, label, ItemIcon]) => (
                    <button key={id} type="button" aria-pressed={tab === id} onClick={() => choose(id)}
                      className={`min-h-11 items-center gap-2.5 rounded-lg px-2.5 text-left text-sm min-[1120px]:min-h-9
                        ${tab === id ? 'hidden bg-set-panel2 font-semibold text-set-text min-[1120px]:flex' : 'flex text-set-dim hover:bg-set-panel2 hover:text-set-text'}`}>
                      <ItemIcon size={16} aria-hidden className={'shrink-0 ' + (tab === id ? 'text-set-accent' : '')} />
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </nav>
        <section aria-label={title} className="min-w-0 [overflow-wrap:anywhere]">
          <h2 className="mb-5 hidden text-2xl font-semibold tracking-tight min-[1120px]:block">{title}</h2>
          {tab === 'surfaces' && <SurfacesTab spaceId={spaceId!} />}
          {tab === 'appearance' && <AppearanceTab />}
          {tab === 'skills' && <SkillsSettings />}
          {tab === 'mcp' && <McpSettings />}
          {tab === 'channels' && <ChannelsTab key={spaceId} spaceId={spaceId!} canLinkDm={owner || !!grants?.includes('slackWorkspace')} />}
          {tab === 'mascot' && <MascotTab />}
          {tab === 'intelligence' && <ModelSettings key={spaceId} spaceId={spaceId!}/>}
          {tab === 'providers' && <><CodexSettings /><ProvidersTab key={spaceId} spaceId={spaceId!} /><VoiceSettings /></>}
          {tab === 'members' && <MembersTab key={spaceId} spaceId={spaceId!} />}
          {tab === 'relay' && <RemoteAccess key={spaceId} spaceId={cloud?undefined:spaceId} />}
          {tab === 'security' && <AccountSecurity />}
          {tab === 'roles' && <RoleStudio key={spaceId} spaceId={spaceId!} initialMember={search.get('member') ?? undefined} />}
          {tab === 'workspace' && <WorkspaceTab key={spaceId} spaceId={spaceId!} />}
          {tab === 'health' && owner && spaceId && <SystemHealth key={spaceId} spaceId={spaceId} />}
          {tab === 'research' && <ResearchTab spaceId={spaceId!} />}
          {tab === 'companion' && <CompanionTab spaceId={spaceId!} />}
          {tab === 'clipper' && <ClipperTab />}
          {tab === 'notifications' && <NotificationsTab />}
          {tab === 'billing' && <>
            <CloudBilling spaceId={spaceId!} />
            <BillingTab key={spaceId} spaceId={spaceId!} />
          </>}
        </section>
      </div>
    </div>
  );
}

const SURFACES: { key: string; name: string; description: string; core?: boolean }[] = [
  { key: 'core', name: 'Core tools', description: 'Pages, Graph, Databases, Notebooks and Copilot are always available.', core: true },
  { key: 'coding', name: 'Coding', description: 'Code files with an editor and a sandboxed JavaScript runner' },
  { key: 'terminal', name: 'Terminal', description: 'Workspace console: search pages, query notebooks, run snippets' },
  { key: 'paths', name: 'Learning Paths', description: 'Import documents and slides, assign lessons and schedule recall practice' },
  { key: 'threeD', name: '3D & CAD', description: 'Interactive 3D learning: GLB/STL/OBJ models, URDF robotics, STEP import' },
  { key: 'library', name: 'Library', description: 'Browse and import open datasets from the HuggingFace Hub (CAD corpora, textbooks, 3D models)' },
  { key: 'canvas', name: 'Canvas', description: 'Arrange pages and artwork on a shared canvas and present ordered frames' },
  { key: 'wandgx', name: 'WandGx Builder', description: 'Create apps from prompts through a connected WandGx instance — repo, Docker setup and live URL land back on your pages' },
];

interface ChannelSettings {
  links: { id: string; platform: string; platform_id: string; platform_name?: string; created_at: string; linked_by_name?: string }[];
  service: { online: boolean; lastSeen: number | null; channelCode: string | null };
}

function ChannelsTab({ spaceId, canLinkDm }: { spaceId: string; canLinkDm: boolean }) {
  const url = `/spaces/${spaceId}/channels`;
  const { data, error, loading, reload } = useApiResource<ChannelSettings>(url);
  const [platformId, setPlatformId] = useState('');
  const [platformName, setPlatformName] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const timer = setInterval(reload, 30_000);
    return () => clearInterval(timer);
  }, [reload]);

  async function save(remove?: ChannelSettings['links'][number]) {
    if (busy) return;
    if (remove && !(await confirmDialog({
      title: `Unlink ${remove.platform_name || remove.platform_id}?`,
      body: 'This workspace will stop receiving requests from that channel.',
      confirmLabel: 'Unlink', danger: true,
    }))) return;
    setBusy(true);
    setMsg(null);
    try {
      if (remove) {
        await api.del(url + '/' + remove.id);
        setMsg({ ok: true, text: 'Workspace unlinked.' });
      } else {
        await api.post(url, { platform: 'slack', platformId: platformId.trim(), platformName: platformName.trim() || undefined });
        setPlatformId('');
        setPlatformName('');
        setMsg({ ok: true, text: 'Workspace linked.' });
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError && e.status < 500 ? e.message
        : 'Couldn’t confirm the change. Check the workspace list before trying again.' });
    } finally {
      setBusy(false);
      reload();
    }
  }

  const service = data?.service;
  const disabled = busy || loading || !!error;
  return <div className="space-y-4">
    <p className="text-sm text-set-dim">The Slack assistant answers questions in a linked DM with read-only access.
      {canLinkDm && <> <Link className="text-set-accent underline" to="?tab=mcp&connect=manage#slack">Set up a Hermes DM</Link> for workspace cards.</>}</p>
    {error ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
      {data ? 'Couldn’t refresh channels. Showing the last results.' : 'Couldn’t load channels.'}
      <button className="set-btn min-h-11" onClick={reload}>Try again</button>
    </div> : !data ? <p role="status">Checking channel service…</p> :
      service && <div className="set-card p-4 text-sm">
        <div className="flex items-center gap-2">
          <span aria-hidden className={`size-2.5 rounded-full ${service.online ? 'bg-set-ok' : 'bg-set-dim'}`} />
          Channel service {service.online ? 'online' : 'offline'}
        </div>
        {service.online ? <p className="mt-1 text-set-dim">
          {service.channelCode && <bdi>{service.channelCode} · </bdi>}
          {service.lastSeen && <>Last check-in {new Date(service.lastSeen).toLocaleTimeString()}</>}
        </p> : <details className="mt-1">
          <summary className="cursor-pointer py-3">Start the channel service</summary>
          <p className="text-set-dim">On the server, set <code>INTELLIGENCE_API_KEY</code> and <code>CHANNEL_CODE</code> from CopilotKit Intelligence. Then run</p>
          <code className="mt-2 block select-all">docker compose --profile channels up -d</code>
        </details>}
      </div>}
    {data && <>
      <form className="set-card p-4" onSubmit={event => { event.preventDefault(); if (!disabled && platformId.trim().length >= 2) void save(); }}>
        <fieldset disabled={busy} className="min-w-0">
          <legend className="mb-3 font-semibold">Link a Slack workspace</legend>
          <div className="mb-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <label>Slack workspace ID
              <input className="set-input mt-1 min-h-11" placeholder="T0123ABCDEF" autoCapitalize="characters" spellCheck={false}
                value={platformId} onChange={e => setPlatformId(e.target.value)} />
            </label>
            <label>Display name <span className="text-set-dim">(optional)</span>
              <input className="set-input mt-1 min-h-11" value={platformName} onChange={e => setPlatformName(e.target.value)} />
            </label>
          </div>
          <button className="set-btn-primary min-h-11" disabled={disabled || platformId.trim().length < 2}>Link workspace</button>
          <p className="mt-2 text-sm text-set-dim">SET checks the sender and conversation against your linked DM.</p>
        </fieldset>
      </form>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-set-ok' : 'text-set-err'}`}>{msg.text}</p>}
      {data.links.map(link => <div key={link.id} className="set-card flex flex-wrap items-center gap-3 p-3">
        <Radio size={15} aria-hidden className="text-set-accent" />
        <div className="min-w-0 flex-1">
          <div className="text-sm">{link.platform_name || link.platform_id} <span className="text-xs uppercase text-set-dim">{link.platform}</span></div>
          <div className="text-xs text-set-dim">Linked {new Date(link.created_at).toLocaleDateString()}{link.linked_by_name && ' by ' + link.linked_by_name}</div>
        </div>
        <button className="set-btn-ghost flex min-h-11 items-center gap-1 text-sm hover:text-set-err"
          disabled={disabled} onClick={() => void save(link)} aria-label={'Unlink ' + (link.platform_name || link.platform_id)}>
          <Unlink size={14} aria-hidden /> Unlink
        </button>
      </div>)}
      {data.links.length === 0 && <p className="text-sm text-set-dim">No linked workspaces.</p>}
    </>}
  </div>;
}

function MascotTab() {
  const bot = useApp(activeBot);
  return <div className="set-card flex max-w-xl flex-wrap items-center gap-4 p-5">
    {bot.enabled !== false && <button type="button" onClick={customizeBot} aria-label="Edit appearance" aria-haspopup="dialog">
      <Mascot config={bot} size={86} />
    </button>}
    <div className="min-w-0 flex-1 basis-60">
      <h3 className="text-xl font-semibold">{bot.enabled === false ? 'Bot hidden' : bot.name}</h3>
      <p className="my-2 text-sm text-set-dim">{bot.enabled === false
        ? 'Your design is saved. Turn on Show bot in the editor to bring it back.'
        : 'Choose a look and reply style for your account or just this workspace. Save favorite looks, download stickers and celebrate learning milestones.'}</p>
      <button type="button" aria-haspopup="dialog" onClick={customizeBot} className="set-btn-primary mt-2 min-h-11">Customize bot</button>
    </div>
  </div>;
}

/** Light/dark toggle — device-instant, persisted to the account. */
function AppearanceTab() {
  const [theme, setTheme] = useState<Theme>(currentTheme());

  const pick = (t: Theme) => {
    setTheme(t);
    applyTheme(t);
    saveThemePreference(t);
    toast(`${t[0].toUpperCase()+t.slice(1)} theme on`, 'ok');
  };

  return (
    <div>
      <p className="text-sm text-set-dim mb-4">The choice follows your account across devices.</p>
      <div className="grid grid-cols-3 gap-2 max-w-lg">
        {([
          { id: 'system', label: 'System', swatch: 'bg-set-bg text-set-text', accent: 'bg-set-accent' },
          { id: 'dark', label: 'Dark', swatch: 'bg-[#121316] text-[#f7f7f9]', accent: 'bg-[#ff9c64]' },
          { id: 'light', label: 'Light', swatch: 'bg-[#f6f7f9] text-[#1c1e22]', accent: 'bg-[#ad3912]' },
        ] as const).map((opt) => (
          <button
            key={opt.id}
            onClick={() => pick(opt.id)} aria-pressed={theme === opt.id}
            className={`set-card p-2.5 text-left sm:p-3 ${theme === opt.id ? 'ring-2 ring-set-accent' : 'hover:border-set-accent/40'}`}
          >
            <div aria-hidden className={'mb-3 rounded-md border border-set-border px-1 sm:px-4 py-6 ' + opt.swatch}>
              <div className="set-display text-2xl">SET</div>
              <div className="mb-1.5 mt-3 h-1 w-4/5 rounded bg-current opacity-40" />
              <div className="h-1 w-3/5 rounded bg-current opacity-40" />
              <div className={'mt-4 h-3 w-8 max-w-full rounded-sm ' + opt.accent} />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-set-text">{opt.label}</span>
              {theme === opt.id && <Check size={15} className="text-set-accent" />}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function SurfacesTab({ spaceId }: { spaceId: string }) {
  const { surfaces, loadSurfaces, spaces } = useApp();
  const space = spaces.find(space => space.id === spaceId);
  const owner = space?.role === 'owner';
  const manager = space?.permissions?.includes('surfaces');
  const development = space?.permissions?.includes('developmentTools');
  const [busy, setBusy] = useState<string | null>(null);

  const toggle = async (key: string) => {
    setBusy(key);
    try {
      const settings = owner ? (await api.get(`/spaces/${spaceId}/settings`)).settings : null;
      const next = { ...(settings?.surfaces ?? {}), [key]: !surfaces[key] };
      await api.patch(`/spaces/${spaceId}/settings`, { settings: { surfaces: next } });
      await loadSurfaces(spaceId);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <p className="mb-4 text-sm leading-relaxed text-set-dim">
        {owner ? 'Choose the tools available to everyone in this workspace.' : manager || development ? 'Changes to the available tools apply to everyone in this workspace.' : 'Only workspace owners and authorized members can change these tools.'}
      </p>
      <div className="divide-y divide-set-border border-y border-set-border">
        {SURFACES.map(s => {
          const on = !!s.core || !!surfaces[s.key];
          return (
            <div key={s.key} className="flex items-center gap-5 py-4">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{s.name}</div>
                <p id={'surface-' + s.key} className="mt-1 text-sm leading-relaxed text-set-dim">{s.description}</p>
                {s.key === 'paths' && on && <Link className="inline-flex min-h-11 items-center text-sm font-medium text-set-accent underline underline-offset-4"
                  to={`/app/space/${spaceId}/paths`}>Open Learning Paths</Link>}
              </div>
              <button type="button" role="switch" aria-checked={on} aria-label={s.name} aria-describedby={'surface-' + s.key}
                aria-busy={busy === s.key} disabled={(!owner && !(['paths','canvas','library','threeD'].includes(s.key) ? manager : development)) || s.core || busy !== null} onClick={() => toggle(s.key)}
                className="flex min-h-11 shrink-0 items-center justify-end gap-3 rounded-lg disabled:cursor-default">
                <span className="hidden text-sm text-set-dim sm:inline">{s.core ? 'Always on' : busy === s.key ? 'Saving…' : on ? 'On' : 'Off'}</span>
                <span className={`relative h-6 w-11 rounded-full motion-safe:transition-colors ${on ? 'bg-set-accent' : 'bg-set-panel2 ring-1 ring-inset ring-set-dim'}`}>
                  <span className={`absolute left-1 top-1 size-4 rounded-full motion-safe:transition-transform motion-safe:duration-150 ${on ? 'translate-x-5 bg-set-on-accent' : 'bg-set-dim'}`} />
                </span>
              </button>
            </div>
          );
        })}
      </div>
      {surfaces.wandgx && <WandgxCard spaceId={spaceId} />}
    </div>
  );
}

/** WandGx connection status + recent builds (wandgx surface enabled). */
function WandgxCard({ spaceId }: { spaceId: string }) {
  const [status, setStatus] = useState<any>(null);
  const [builds, setBuilds] = useState<any[]>([]);
  const [variantFor, setVariantFor] = useState<string | null>(null);
  const [language, setLanguage] = useState('Rust');
  const [busy, setBusy] = useState(false);

  const load = () => api.get(`/spaces/${spaceId}/wandgx/builds`).then((r) => setBuilds(r.builds ?? [])).catch(() => {});
  useEffect(() => {
    api.get(`/spaces/${spaceId}/wandgx/status`).then(setStatus).catch(() => setStatus({ configured: false }));
    load();
  }, [spaceId]);

  const startVariant = async (buildId: string) => {
    if (busy || !language.trim()) return;
    setBusy(true);
    try {
      await api.post(`/spaces/${spaceId}/wandgx/variants`, { buildId, language: language.trim() });
      setVariantFor(null);
      toast(`${language.trim()} variant started`, 'ok');
      load();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const color = status?.reachable ? 'bg-set-ok' : status?.configured ? 'bg-set-err' : 'bg-set-warn';
  const label = status?.reachable ? 'connected' : status?.configured ? `unreachable${status.detail ? ` (${status.detail})` : ''}` : 'not configured — set WANDGX_URL / WANDGX_TOKEN on the server';

  return (
    <div className="set-card p-3.5 mt-4">
      <div className="flex items-center gap-2 mb-2">
        <span className={`w-2 h-2 rounded-full ${color}`} />
        <span className="text-sm text-set-text">WandGx Builder</span>
        <span className="text-xs text-set-dim truncate">{label}</span>
      </div>
      {builds.length > 0 ? (
        <div className="space-y-1">
          {builds.slice(0, 5).map((b) => (
            <div key={b.id}>
              <div className="flex items-center gap-2 text-xs">
                <span className={`truncate flex-1 ${b.status === 'error' ? 'text-set-err' : 'text-set-text'}`}>{b.title}</span>
                <span className="text-set-dim whitespace-nowrap">{b.status}</span>
                {b.live_url && <a className="text-set-accent hover:underline" href={b.live_url} target="_blank" rel="noreferrer">live</a>}
                {b.repo_url && <a className="text-set-accent hover:underline" href={b.repo_url} target="_blank" rel="noreferrer">repo</a>}
                <button
                  className="text-set-dim hover:text-set-accent"
                  title="Rebuild this app in another language"
                  onClick={() => setVariantFor(variantFor === b.id ? null : b.id)}
                >
                  <RefreshCw size={11} />
                </button>
              </div>
              {variantFor === b.id && (
                <div className="flex gap-1 mt-1 pl-2">
                  <input
                    className="set-input flex-1 text-xs py-0.5"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    placeholder="language — e.g. Rust"
                    onKeyDown={(e) => e.key === 'Enter' && startVariant(b.id)}
                  />
                  <button className="set-btn text-xs px-2" onClick={() => startVariant(b.id)} disabled={busy}>
                    {busy ? '…' : 'variant'}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-set-dim">No builds yet — open a page and hit “build”, or ask the copilot to build something.</p>
      )}
    </div>
  );
}

interface Provider {
  id: string;
  name: string;
  base_url: string;
  chat_model?: string;
  embed_model?: string;
  is_default: boolean;
}

function ProvidersTab({ spaceId }: { spaceId: string }) {
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  const owner = space?.role === 'owner';
  const cloud = space?.cloud;
  const manage = owner || space?.role === 'editor' || space?.permissions?.includes('providers');
  const list = useApiResource<{ providers: Provider[]; gatewayEnabled: boolean }>(`/spaces/${spaceId}/providers`);
  const options = useApiResource<{ presets: { name: string; baseUrl: string; chatModel?: string; embedModel?: string }[] }>(
    manage ? '/providers/presets' : null);
  const providers = list.data?.providers ?? [];
  const presets = options.data?.presets ?? [];
  const [enabling, setEnabling] = useState(false);
  const [platformMsg, setPlatformMsg] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, any>>({});
  const [providerError, setProviderError] = useState('');
  const [savingProvider, setSavingProvider] = useState(false);
  const [form, setForm] = useState({ name: '', baseUrl: '', apiKey: '', chatModel: '', embedModel: '', isDefault: false });

  const enablePlatform = async () => {
    if (enabling) return;
    setEnabling(true);
    setPlatformMsg(null);
    try {
      await api.post(`/spaces/${spaceId}/providers/platform`, {});
      toast('SET Cloud is now the default provider.', 'ok');
      list.reload();
      window.dispatchEvent(new Event(AI_CONNECTION_CHANGED));
    } catch (e: any) {
      setPlatformMsg(e.message || 'Couldn’t enable SET Cloud.');
    } finally {
      setEnabling(false);
    }
  };

  const changeEndpoint = (baseUrl: string) => {
    setProviderError('');
    setForm(f => {
      const preset = presets.find(p => p.baseUrl === f.baseUrl);
      return {
        ...f, baseUrl, apiKey: '',
        chatModel: preset?.chatModel === f.chatModel ? '' : f.chatModel,
        embedModel: preset?.embedModel === f.embedModel ? '' : f.embedModel,
      };
    });
  };

  const create = async () => {
    if (savingProvider || !editable || list.loading) return;
    setProviderError('');
    if (!form.name.trim() || !form.baseUrl.trim()) {
      setProviderError('Enter a provider name and base URL.'); return;
    }
    try {
      const url = new URL(form.baseUrl.trim());
      if (cloud && url.protocol !== 'https:') {
        setProviderError('Cloud needs a public HTTPS endpoint.'); return;
      }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    } catch { setProviderError('Enter the API base URL without credentials, a query string or a fragment.'); return; }
    setSavingProvider(true);
    try {
      const { provider, test } = await api.post(`/spaces/${spaceId}/providers`, {
        ...form, name: form.name.trim(), baseUrl: form.baseUrl.trim().replace(/\/$/, ''),
        apiKey: form.apiKey.trim() || null, chatModel: form.chatModel.trim() || null, embedModel: form.embedModel.trim() || null,
        isDefault: !!form.chatModel.trim() && (!hasChat || form.isDefault),
      });
      setForm({ name: '', baseUrl: '', apiKey: '', chatModel: '', embedModel: '', isDefault: false });
      list.update(current => ({ ...current, providers: [
        ...providers.map(p => provider.is_default ? { ...p, is_default: false } : p), provider,
      ] }));
      setTestResults(current => ({ ...current, [provider.id]: test }));
      toast(`${provider.name} saved. ${test?.detail ?? ''}`, 'ok');
      window.dispatchEvent(new Event(AI_CONNECTION_CHANGED));
    } catch (e: any) { setProviderError(e.message || 'Could not save the provider.'); }
    finally { setSavingProvider(false); }
  };

  const test = async (id: string) => {
    setTestResults(t => ({ ...t, [id]: 'testing…' }));
    try {
      const res = await api.post(`/providers/${id}/test`);
      setTestResults(t => ({ ...t, [id]: res }));
    } catch (e: any) { setTestResults(t => ({ ...t, [id]: { ok: false, detail: e.message || 'Connection test failed.' } })); }
  };


  const hasCloud = providers.some((p) => p.name === 'SET Cloud (managed)');
  const hasChat = providers.some(p => p.chat_model);
  const editable = manage && !!list.data && !list.error;

  async function changeProvider(provider: Provider, action: 'remove' | 'default') {
    if (action === 'remove' && !await confirmDialog({
      title: `Remove ${provider.name}?`, body: 'This disconnects the provider for everyone in the workspace.',
      danger: true, confirmLabel: 'Remove',
    })) return;
    try {
      if (action === 'remove') await api.del(`/providers/${provider.id}`);
      else await api.patch(`/providers/${provider.id}`, { isDefault: true });
      list.reload();
      window.dispatchEvent(new Event(AI_CONNECTION_CHANGED));
    } catch {
      setTestResults(t => ({ ...t, [provider.id]: {
        ok: false, detail: 'Couldn’t confirm the change. Refresh the list before trying again.',
      } }));
    }
  }

  return (
    <div>
      {owner && <LocalGameBuilder spaceId={spaceId} />}
      <h3 className="mb-2 mt-8 text-lg font-semibold tracking-tight">Workspace providers</h3>
      {list.error ? <p role="alert" className="mb-4 text-sm">
        {list.data ? 'Couldn’t refresh providers. Showing the last results.' : 'Couldn’t load providers.'}{' '}
        <button className="set-btn min-h-11" onClick={list.reload}>Try again</button>
      </p> : !list.data && <p role="status" className="mb-4 text-sm">Loading providers…</p>}
      {owner && editable && list.data?.gatewayEnabled && !hasCloud && (
        <div className="set-card p-4 mb-4 flex flex-wrap items-center gap-3">
          <Cloud size={18} className="text-set-accent shrink-0" />
          <div className="flex-1 min-w-[220px]">
            <div className="text-sm text-set-text">SET Cloud <span className="set-chip border-set-accent/40 bg-set-accent/10 text-set-accent">managed</span></div>
            <div className="text-xs text-set-dim">Sets SET Cloud as the default. Usage is metered per workspace. You can set monthly caps below or switch providers.</div>
            {platformMsg && <p role="alert" className="text-sm mt-1 text-set-warn">{platformMsg}</p>}
          </div>
          <button className="set-btn-primary min-h-11" disabled={enabling || list.loading} onClick={enablePlatform}>{enabling ? 'Enabling…' : 'Enable SET Cloud'}</button>
        </div>
      )}

      {manage && !!list.data && <form className="set-card mb-5 p-4 sm:p-5" onSubmit={event => { event.preventDefault(); void create(); }}>
        <fieldset disabled={savingProvider || !editable || list.loading} className="min-w-0">
        <legend className="mb-2 font-semibold">Connect a provider</legend>
        <p className="mb-4 text-sm text-set-dim">Use an OpenAI-compatible API.
          {cloud ? ' Cloud requires a public HTTPS address.' : ' In Docker, localhost points to the SET container.'}</p>
        {options.error && <p className="mb-3 text-sm" role="alert">
          Presets unavailable. Enter the details below or <button type="button" className="underline" onClick={options.reload}>retry presets</button>.
        </p>}
        {presets.length > 0 && <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label="Provider presets">
          {presets.map(p => (
            <button key={p.name} type="button" className="set-btn min-h-10 px-3 text-[.8125rem]"
              onClick={() => {
                setProviderError('');
                setForm(f => ({ ...f, name: p.name, baseUrl: p.baseUrl, apiKey: f.baseUrl === p.baseUrl ? f.apiKey : '',
                  chatModel: p.chatModel ?? '', embedModel: p.embedModel ?? '' }));
              }}>
              {p.name}
            </button>
          ))}
          <button type="button" className="set-btn min-h-10 px-3 text-[.8125rem]" onClick={() => {
            setProviderError('');
            setForm({ name: '', baseUrl: '', apiKey: '', chatModel: '', embedModel: '', isDefault: false });
          }}>Custom</button>
        </div>}
        <div className="grid grid-cols-1 gap-4 text-sm font-medium sm:grid-cols-2">
          <label>Provider name
            <input className="set-input mt-1.5 min-h-11 font-normal" aria-label="Provider name" value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
          </label>
          <label>Provider base URL
            <input className="set-input mt-1.5 min-h-11 font-normal" aria-label="Provider base URL" inputMode="url" autoCapitalize="none"
              autoCorrect="off" spellCheck={false} placeholder="https://…/v1" value={form.baseUrl}
              onChange={e => changeEndpoint(e.target.value)} />
          </label>
          <label>Provider API key
            <input className="set-input mt-1.5 min-h-11 font-normal" aria-label="Provider API key" type="password" autoComplete="new-password"
              placeholder="Optional for local models" value={form.apiKey} onChange={e => setForm(f => ({ ...f, apiKey: e.target.value }))} />
          </label>
          <label>Chat model (optional)
            <input className="set-input mt-1.5 min-h-11 font-normal" aria-label="Chat model" autoCapitalize="none" spellCheck={false}
              placeholder="Exact chat model name" value={form.chatModel} onChange={e => setForm(f => ({ ...f, chatModel: e.target.value }))} />
          </label>
          <label>Embedding model <span className="font-normal text-set-dim">(optional)</span>
            <input className="set-input mt-1.5 min-h-11 font-normal" aria-label="Embedding model" placeholder="Leave blank for chat only"
              value={form.embedModel} onChange={e => setForm(f => ({ ...f, embedModel: e.target.value }))} />
          </label>
          <label className="flex min-h-11 items-center gap-2 self-end font-normal">
            <input type="checkbox" className="size-4 accent-set-accent"
              checked={!!form.chatModel.trim() && (!hasChat || form.isDefault)}
              disabled={!form.chatModel.trim() || !hasChat}
              onChange={e => setForm(f => ({ ...f, isDefault: e.target.checked }))} />
            {hasChat ? 'Set as default for chat' : 'The first chat model becomes the default'}
          </label>
        </div>
        <p className="mt-4 text-sm leading-relaxed text-set-dim">
          Your provider may charge for each model test.
        </p>
        {providerError && <p role="alert" className="mt-4 text-sm text-set-err">{providerError}</p>}
        <button type="submit" className="set-btn-primary mt-4 flex min-h-11 items-center gap-1.5">
          <Zap size={16} aria-hidden /> {savingProvider ? 'Testing connection…' : 'Test and save'}
        </button>
        </fieldset>
      </form>}

      <div className="mb-5 space-y-2">
        {providers.map((p) => {
          const t = testResults[p.id];
          const change = owner || (p.name !== 'SET Cloud (managed)' && p.name !== 'Default (env)');
          return (
            <div key={p.id} className="set-card flex flex-wrap items-center gap-2 p-4">
              <div className="min-w-0 flex-auto basis-64">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  {p.name}
                  {p.is_default && <span className="set-chip border-set-ok/40 bg-set-ok/10 text-set-ok">default</span>}
                </div>
                <div className="mt-1 break-all text-[.8125rem] text-set-dim">{p.base_url}{p.chat_model && ' · Chat ' + p.chat_model}{p.embed_model && ' · Embeddings ' + p.embed_model}</div>
                {t && (
                  <div role="status" className={`text-sm mt-1 ${t.ok ? 'text-set-ok' : typeof t === 'string' ? 'text-set-warn' : 'text-set-err'}`}>
                    {typeof t === 'string' ? t : t.detail}
                  </div>
                )}
              </div>
              {editable && <>
                <button className="set-btn flex min-h-11 items-center gap-1" disabled={typeof t === 'string'} onClick={() => test(p.id)}><Zap size={12} aria-hidden /> Test</button>
                {change && p.chat_model && !p.is_default && (
                  <button className="set-btn flex min-h-11 items-center gap-1" disabled={list.loading} onClick={() => changeProvider(p, 'default')}>
                    <Check size={12} aria-hidden /> Make default
                  </button>
                )}
                {change && <button aria-label={`Remove ${p.name}`} className="set-btn-ghost grid size-11 place-items-center hover:text-set-err"
                  disabled={list.loading} onClick={() => changeProvider(p, 'remove')}><Trash2 size={14} aria-hidden /></button>}
              </>}
            </div>
          );
        })}
        {list.data && !list.error && !providers.length && !manage && <p className="text-sm text-set-dim">
          No workspace providers. Ask an editor or owner to connect one.
        </p>}
      </div>
      <ProviderUsage spaceId={spaceId} owner={owner} />
    </div>
  );
}

interface Usage {
  month: string;
  totals: { kind: string; model: string; requests: number; total_tokens: number; prompt_tokens: number; completion_tokens: number; cost_usd: string }[];
  billing: { capTokens?: number; capUsd?: number };
}

function ProviderUsage({ spaceId, owner }: { spaceId: string; owner: boolean }) {
  const { data: usage, error, reload } = useApiResource<Usage>(`/spaces/${spaceId}/usage`);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<'saved' | 'failed'>();
  const saveCaps = async (form: FormData) => {
    if (saving) return;
    setSaving(true);
    setResult(undefined);
    try {
      await api.patch(`/spaces/${spaceId}/settings`, {
        settings: { billing: { capTokens: Number(form.get('tokens')) || null, capUsd: Number(form.get('cost')) || null } },
      });
      setResult('saved');
    } catch {
      setResult('failed');
    } finally {
      setSaving(false);
    }
  };
  if (error) return <p role="alert" className="mb-4 text-sm">
    Couldn’t load usage and limits.{' '}
    <button className="set-btn min-h-11" onClick={reload}>Try again</button>
  </p>;
  if (!usage) return <p className="mb-4 text-sm" role="status">Loading usage…</p>;
  const monthTokens = usage.totals?.reduce((s, t) => s + t.total_tokens, 0) ?? 0;
  const monthCost = usage.totals?.reduce((s, t) => s + Number(t.cost_usd ?? 0), 0) ?? 0;
  return (
      <div className="set-card p-4 mb-4">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <h3 className="flex items-center gap-2 font-semibold"><Gauge size={16} /> Usage &amp; spend</h3>
          <span className="text-xs text-set-dim">{usage.month}</span>
          <span className="ml-auto text-xs text-set-dim">{monthTokens.toLocaleString()} tokens{monthCost > 0 ? ` · $${monthCost.toFixed(2)}` : ''} this month</span>
        </div>
        {usage.totals?.length ? (
          <div className="space-y-1 mb-3">
            {usage.totals.map((t, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-xs border border-set-border rounded-lg px-2.5 py-1.5">
                <span className={`set-chip text-xs border ${t.kind === 'chat' ? 'border-set-accent/40 bg-set-accent/10 text-set-accent' : 'border-set-border bg-set-panel2 text-set-dim'}`}>{t.kind}</span>
                <span className="min-w-24 flex-1 font-mono text-set-text">{t.model || '—'}</span>
                <span className="text-set-dim">{t.requests} req · {t.prompt_tokens.toLocaleString()} in / {t.completion_tokens.toLocaleString()} out</span>
                {Number(t.cost_usd) > 0 && <span className="text-set-warn">${Number(t.cost_usd).toFixed(3)}</span>}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-set-dim mb-3">No metered SET Cloud usage this month.</p>
        )}
        {owner && <form className="flex flex-wrap items-end gap-3" onChange={() => setResult(undefined)}
          onSubmit={event => { event.preventDefault(); void saveCaps(new FormData(event.currentTarget)); }}>
          <label className="text-sm">
            <span className="mb-1 block">Monthly token cap</span>
            <input className="set-input min-h-11 w-36" type="number" name="tokens" min={0} disabled={saving}
              placeholder="Unlimited" defaultValue={usage.billing?.capTokens ?? ''} />
          </label>
          <label className="text-sm">
            <span className="mb-1 block">Monthly spend cap ($)</span>
            <input className="set-input min-h-11 w-36" type="number" name="cost" min={0} step="any" disabled={saving}
              placeholder="Unlimited" defaultValue={usage.billing?.capUsd ?? ''} />
          </label>
          <button className="set-btn min-h-11" disabled={saving}>{saving ? 'Saving…' : 'Save caps'}</button>
          <p className="basis-full text-sm text-set-dim">SET Cloud calls stop at the limit. Blank or zero means unlimited.</p>
          {result === 'saved' && <p role="status" className="text-sm text-set-ok">Caps saved.</p>}
          {result === 'failed' && <p role="alert" className="text-sm text-set-err">Couldn’t confirm the caps. Check your connection and try again.</p>}
        </form>}
      </div>
  );
}

function MembersTab({ spaceId }: { spaceId: string }) {
  const { spaces, user, loadSpaces } = useApp();
  type Member = { id: string; name: string; email: string; role: string; super_admin: boolean;
    membership_version: string; suspended_at?: string };
  const [members, setMembers] = useState<Member[]>([]);
  const [pending, setPending] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('viewer');
  const [filter, setFilter] = useState('');
  const [sending, setSending] = useState('');
  const space = spaces.find(s => s.id === spaceId);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const isSiteAdmin = !!user?.isSiteAdmin;
  const [mail, setMail] = useState(false);
  const [preview, setPreview] = useState<boolean | null>(null);
  useEffect(() => {
    api.get('/meta').then(r => {
      setPreview(!!r.privatePreview);
      setMail(r.resetEmail === true);
    }).catch(() => setMsg({ ok: false, text: 'Could not load invitation options. Reload to try again.' }));
  }, []);
  const owner = space?.role === 'owner';
  const canInvite = preview === false ? owner || !!space?.permissions?.includes('invite') : preview && owner && isSiteAdmin;
  const reset = async (m: { id: string; email: string }) => {
    if (!await confirmDialog({ title: 'Send password reset?', body: `SET will email a one-hour link to ${m.email}. Their password stays the same until they use it.`, confirmLabel: 'Send link' })) return;
    setSending(m.id); setMsg(null);
    try {
      await api.post(`/spaces/${spaceId}/members/${m.id}/reset`, {});
      toast('Password reset email sent.', 'ok');
    } catch (err: any) { toast(err.message, 'error'); }
    finally { setSending(''); }
  };

  const primary = members.some(m => m.id === user?.id && m.super_admin);
  const load = async () => {
    const result = await api.get<{ members: Member[]; suspended?: Member[] }>(`/spaces/${spaceId}/members`);
    setMembers([...result.members, ...result.suspended ?? []]);
  };
  const actions = {
    suspend: ['Suspend member', 'They lose access to this workspace until an owner restores them. Their roles and private work are kept.'],
    restore: ['Restore access', 'They regain access with their saved roles and the current workspace rules.'],
    remove: ['Remove member', 'They lose access. This permanently deletes their private drafts, study notes, memory connections and device pairings here. Shared content and their account remain.'],
    transfer: ['Transfer ownership', 'They become super admin and gain control of access and workspace billing. You become an editor. Custom roles and overrides for both accounts are cleared. Only the new super admin can transfer ownership back.'],
  };
  const changeMembership = async (m: Member, action: keyof typeof actions) => {
    const [label, body] = actions[action];
    if (pending || !await confirmDialog({ title: label + '?', body: m.name + ' (' + m.email + ') · ' + body,
      confirmLabel: label, danger: action !== 'restore' })) return;
    setPending(true);
    try {
      await api.post(`/spaces/${spaceId}/members/${m.id}/lifecycle`, { action, version: m.membership_version });
      toast(({ suspend: 'Member suspended.', restore: 'Access restored.', remove: 'Member removed.', transfer: 'Ownership transferred.' })[action], 'ok');
      setMsg(null);
      await Promise.all([load(), loadSpaces()]);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Refresh the roster to check membership.' });
      await load().catch(() => {});
    } finally { setPending(false); }
  };
  useEffect(() => {
    load().catch(() => setMsg({ ok: false, text: 'Could not load members. Reload to try again.' }));
  }, [spaceId]);

  const invite = async () => {
    setMsg(null);
    try {
      const res = await api.post(`/spaces/${spaceId}/invite`, { email, role });
      if (!res.added && !res.invited) setMsg({ ok: true, text: 'Already a workspace member.' });
      else if (res.added) setMsg({ ok: true, text: `${email} was added to the workspace` });
      else if (res.emailed) setMsg({ ok: true, text: `Invite email sent to ${email}` });
      else if (res.link) setMsg({ ok: true, text: `Email isn't configured on this server — share this invite link: ${res.link}` });
      else setMsg({ ok: true, text: `Invite recorded for ${email}, but email isn't configured on this server. They can use "Forgot password" on the sign-in page once it is.` });
      setEmail('');
      load();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    }
  };

  const [rosterBusy, setRosterBusy] = useState(false);
  const importRoster = async (file: File) => {
    setMsg(null);
    setRosterBusy(true);
    try {
      const csv = await file.text();
      const res = await api.post(`/spaces/${spaceId}/invite-bulk`, { csv, defaultRole: 'viewer' });
      const s = res.summary;
      setMsg({
        ok: true,
        text: `Roster: ${s.added} added, ${s.invited} invited by email${s.already ? `, ${s.already} already members` : ''}${s.provisioned ? `, ${s.provisioned} provisioned with a set-password email` : ''}${
          res.results.some((r: any) => r.result === 'invited' && !r.emailed) ? ' — email not configured on this server, invite links are in the server log' : ''
        }`,
      });
      load();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setRosterBusy(false);
    }
  };

  return (
    <div>
      {canInvite ? (
        <>
          <div className="set-card mb-4 space-y-3 p-4 sm:p-5">
            <h3 className="font-semibold">Invite a teammate</h3>
            <p className="text-sm leading-relaxed text-set-dim">
              {preview ? 'Existing users join immediately. New teammates get a one-time email to set their password within 24 hours.'
                : 'Existing users join immediately. New teammates receive an invitation to this workspace.'}
            </p>
            <div className="flex flex-wrap items-end gap-3 text-sm font-medium">
              <label className="w-full sm:min-w-52 sm:flex-1">Email
                <input className="set-input mt-1.5 min-h-11 font-normal" type="email" autoComplete="off" placeholder="teammate@example.com" value={email} onChange={e => setEmail(e.target.value)} />
              </label>
              <label>Role
                <select className="set-input mt-1.5 block min-h-11 w-32 font-normal" value={role} onChange={e => setRole(e.target.value)}>
                  {owner && <option value="editor">Editor</option>}
                  <option value="viewer">Viewer</option>
                </select>
              </label>
              <button className="set-btn-primary min-h-11" onClick={invite}>Invite</button>
            </div>
          </div>
          {owner && <div className="set-card mb-4 flex flex-wrap items-center gap-4 p-4 sm:p-5">
            <div className="min-w-0 flex-auto basis-60">
              <h3 className="font-semibold">Import a whole roster</h3>
              <p className="mt-2 text-sm leading-relaxed text-set-dim">
                Upload a CSV with an email column. Include a role column to choose <code>editor</code> or <code>viewer</code>. Missing roles default to Viewer.
              </p>
            </div>
            <label className="set-btn flex min-h-11 cursor-pointer items-center gap-2 has-[:focus-visible]:outline has-[:focus-visible]:outline-set-accent">
              <Upload size={15} aria-hidden /> {rosterBusy ? 'Importing…' : 'Upload CSV'}
              <input type="file" className="sr-only" accept=".csv,text/csv" disabled={rosterBusy} onChange={e => e.target.files?.[0] && importRoster(e.target.files[0])} />
            </label>
          </div>}
        </>
      ) : preview !== null && (
        <p className="set-card p-4 mb-4 text-xs text-set-dim">
          {preview ? 'During private preview, invitations require a site admin who owns this workspace.'
            : 'Ask an owner for permission to invite viewers.'}
        </p>
      )}
      {!mail && preview !== null && (owner || space?.permissions?.includes('reset')) &&
        <p className="mb-4 text-sm text-set-dim">Reset emails are off. Members can save a recovery code under <Link className="underline" to="?tab=security">Account security</Link>.</p>}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`mb-4 text-sm ${msg.ok ? 'text-set-ok' : 'text-set-err'}`}>{msg.text}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <input type="search" className="set-input min-h-11 min-w-0 flex-[1_1_14rem]" placeholder="Search members" aria-label="Search members"
          value={filter} onChange={e => setFilter(e.target.value)} />
        <Link className="set-btn inline-flex min-h-11 items-center gap-2" to="?tab=roles"><UserCog size={16} />Role studio</Link>
      </div>
      <ul className="divide-y divide-set-border">
        {members.filter(m => (m.name + ' ' + m.email + ' ' + m.role + (m.suspended_at ? ' suspended' : '')).toLowerCase().includes(filter.toLowerCase())).map(m => (
          <li key={m.id} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 py-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
            <span aria-hidden className="grid size-9 place-items-center rounded-full bg-set-panel2 text-sm font-semibold">{m.name[0]?.toUpperCase()}</span>
            <div>
              <div className="text-sm font-medium">{m.name}{m.suspended_at && <span className="ml-2 text-set-err">Suspended</span>}</div>
              <div className="break-all text-sm text-set-dim">{m.email}</div>
            </div>
            <div className="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-1 sm:col-start-3 sm:justify-end">
            {owner && <Link className="set-btn-ghost py-3 text-sm" to={`?tab=roles&member=${m.id}`}>Access</Link>}
            {mail && !m.suspended_at && m.role !== 'owner' && (owner || space?.permissions?.includes('reset')) && <button className="set-btn-ghost min-h-11 text-sm"
              onClick={() => reset(m)} disabled={!!sending}>{sending === m.id ? 'Sending…' : 'Send reset'}</button>}
            <select className="set-input min-h-11 !w-32" aria-label={`Role for ${m.email}`}
              disabled={!owner || pending || !!m.suspended_at || m.super_admin || m.id === user?.id} value={m.role}
              onChange={async e => {
                try {
                  const next = e.target.value;
                  if (!await confirmDialog({ title: `Change ${m.name}’s role to ${next}?`,
                    body: 'Changing the base role clears custom roles and personal overrides.' + (next === 'owner' ? ' Owners can manage workspace access and billing.' : ''),
                    confirmLabel: 'Change role' })) return;
                  await api.patch(`/spaces/${spaceId}/members/${m.id}`, { role: next });
                  await load();
                } catch (err: any) {
                  setMsg({ ok: false, text: err.message || 'Could not update role.' });
                }
              }}>
              <option value="owner">{m.super_admin ? 'Super admin' : 'Owner'}</option>
              <option value="editor">Editor</option>
              <option value="viewer">Viewer</option>
            </select>
            {owner && !m.super_admin && m.id !== user?.id && (m.role !== 'owner' || primary) &&
              <select aria-label={'Actions for ' + m.email} className="set-input min-h-11 !w-32" disabled={pending} value=""
                onChange={e => void changeMembership(m, e.target.value as keyof typeof actions)}>
                <option value="" disabled>Actions</option>
                {m.role !== 'owner' && (m.suspended_at ? <option value="restore">Restore access</option> : <option value="suspend">Suspend member</option>)}
                {m.role !== 'owner' && <option value="remove">Remove member</option>}
                {primary && !m.suspended_at && <option value="transfer">Transfer ownership</option>}
              </select>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

type GoogleSetting = 'googleDrive' | 'googleGmail' | 'googleCalendar';

function GoogleWorkspaceSettings({ configured, settings, saving, patch }: {
  configured: boolean | null | undefined;
  settings: Partial<Record<GoogleSetting, boolean>>;
  saving: boolean;
  patch: (changes: Partial<Record<GoogleSetting, boolean>>) => Promise<void>;
}) {
  const drive = settings.googleDrive === true;
  const enabled = [settings.googleGmail && 'Gmail', settings.googleCalendar && 'Calendar'].filter(Boolean);
  const driveHelp = configured === undefined ? 'Checking Google Drive availability…'
    : configured === null ? 'Could not check Google Drive availability. Reload settings to try again.'
    : !configured ? 'Ask your server operator to set up Google Picker and a browser OAuth client.'
    : 'Import text from Docs, Sheets and Slides or create new files.';

  function service(key: GoogleSetting, label: string, help: string) {
    const disabled = saving || (key === 'googleDrive' && !configured && !drive);
    return (
      <label className={`flex min-h-11 items-center justify-between gap-4 py-3 ${disabled ? 'cursor-default' : 'cursor-pointer'}`}>
        <span className="min-w-0 text-sm">
          <span id={key + '-label'} className="block font-medium">{label}</span>
          <span id={key + '-help'} className="mt-0.5 block text-set-dim">
            {help}
            {key === 'googleDrive' && configured && !drive && enabled.length > 0 &&
              <span className="mt-1 block">Turning Drive back on also enables {enabled.join(' and ')}.</span>}
          </span>
        </span>
        <span className="relative flex size-11 shrink-0 items-center">
          <input type="checkbox" checked={settings[key] === true} disabled={disabled}
            aria-labelledby={key + '-label'} aria-describedby={key + '-help'}
            onChange={e => patch({ [key]: e.target.checked })}
            className="peer h-6 w-11 cursor-pointer appearance-none rounded-full bg-set-panel2 ring-1 ring-inset ring-set-dim
              checked:bg-set-accent checked:ring-0 enabled:hover:ring-2 enabled:hover:ring-set-accent disabled:cursor-default
              disabled:opacity-60 motion-safe:transition-colors motion-safe:duration-150 forced-colors:appearance-auto" />
          <span aria-hidden className="pointer-events-none absolute left-1 size-4 rounded-full bg-set-dim
            peer-checked:translate-x-5 peer-checked:bg-set-on-accent peer-disabled:opacity-60
            motion-safe:transition-transform motion-safe:duration-150 forced-colors:hidden" />
        </span>
      </label>
    );
  }

  return (
    <section aria-labelledby="google-workspace-heading" aria-busy={saving} className="mb-4 border-b border-set-border pb-2">
      <h3 id="google-workspace-heading" className="set-display text-xl">Google Workspace</h3>
      <p className="mt-1 text-sm text-set-dim">Each editor connects their own Google account.</p>
      <div className="mt-3 divide-y divide-set-border border-y border-set-border">
        {service('googleDrive', 'Allow Google Drive in Draft & review', driveHelp)}
        {configured && drive && <>
          {service('googleGmail', 'Allow Gmail', 'Import selected messages or create unsent drafts without recipients.')}
          {service('googleCalendar', 'Allow Calendar', 'Import events or create private events without guests.')}
        </>}
      </div>
      <details className="group text-sm">
        <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-sm font-medium text-set-accent
          hover:underline hover:underline-offset-4 [&::-webkit-details-marker]:hidden">
          Google permissions and saved drafts
          <ChevronDown size={15} aria-hidden className="shrink-0 group-open:rotate-180" />
        </summary>
        <div className="max-w-prose space-y-2 pb-3 leading-relaxed text-set-dim">
          <p>Turning off Drive also pauses Gmail and Calendar. SET keeps saved drafts and remembers your service choices.</p>
          <p>Google asks separately to read Gmail and manage drafts. The draft permission includes sending mail. SET only creates unsent drafts.</p>
          <p>Calendar asks separately for read and edit access to calendars the editor owns. SET uses only the primary calendar.</p>
        </div>
      </details>
    </section>
  );
}

function WorkspaceTab({ spaceId }: { spaceId: string }) {
  const { spaces, user, logout } = useApp();
  const space = spaces.find(s => s.id === spaceId);
  const [configured, setConfigured] = useState<boolean | null>();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (space?.role !== 'owner' && !space?.permissions?.includes('google')) return;
    void pageDrafts(spaceId).config().then(c => setConfigured(c.googleConfigured))
      .catch(() => setConfigured(null));
  }, [spaceId, space?.role, space?.permissions]);
  const [settings, setSettings] = useState<any>({});
  const [templates, setTemplates] = useState<any[]>([]);
  const [tplTitle, setTplTitle] = useState('');
  const [tplMd, setTplMd] = useState('');

  const load = async () => {
    setSettings((await api.get(`/spaces/${spaceId}/settings`)).settings);
    setTemplates((await api.get(`/spaces/${spaceId}/templates`)).templates);
  };
  useEffect(() => {
    load();
  }, [spaceId]);

  const patch = async (changes: Record<string, unknown>) => {
    setSaving(true);
    try {
      await api.patch(`/spaces/${spaceId}/settings`, { settings: changes });
      setSettings((previous: object) => ({ ...previous, ...changes }));
    } catch { toast('Could not save workspace settings.', 'error'); }
    finally { setSaving(false); }
  };

  const exportZip = async () => {
    const res = await api.raw(`/spaces/${spaceId}/export.zip`);
    if (!res.ok) return toast('Export failed', 'error');
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `set-export-${space?.name?.replace(/[^\w.-]+/g, '_') ?? 'workspace'}.zip`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const deleteAccount = async () => {
    if (prompt('This permanently deletes your account, and any workspace you are the sole owner of (all pages, notebooks, databases). Shared workspaces keep their content.\n\nType DELETE to confirm:') !== 'DELETE') return;
    await api.del('/users/me');
    logout();
    window.location.href = '/';
  };

  return (
    <div className="space-y-4">
      <div className="set-card p-4 flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[220px]">
          <div className="font-semibold">Export workspace</div>
          <div className="text-xs text-set-dim">One zip: every page as Markdown (wiki links intact, re-importable), every database as CSV, every notebook's sources + a .bib.</div>
        </div>
        <button className="set-btn text-sm flex items-center gap-1.5" onClick={exportZip}><Download size={13} /> Export workspace (.zip)</button>
      </div>
      <div className="set-card p-4">
        {(space?.role === 'owner' || space?.permissions?.includes('google')) && <GoogleWorkspaceSettings configured={configured} settings={settings} saving={saving} patch={patch} />}
        <div className="font-semibold mb-2">Agent behavior</div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="accent-set-accent"
            checked={!!settings.agentApprovals}
            disabled={saving || space?.role !== 'owner'}
            onChange={(e) => patch({ agentApprovals: e.target.checked })}
          />
          Human-in-the-loop: require approval before the copilot writes to the workspace
        </label>
        <p className="text-xs text-set-dim mt-1">When enabled, write tools (create/update pages, generate decks) pause for your approval in the copilot panel.</p>
      </div>

      <div className="set-card p-4">
        <div className="font-semibold mb-2">Page templates</div>
        <div className="space-y-1 mb-3">
          {templates.map((t) => (
            <div key={t.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="flex-1">{t.title}</span>
              <select
                className="set-input w-40 text-xs" aria-label={`Daily notes template ${t.title}`}
                value={settings.dailyTemplateId === t.id ? 'daily' : ''}
                disabled={saving || space?.role !== 'owner'}
                onChange={(e) => patch({ dailyTemplateId: e.target.value ? t.id : null })}
              >
                <option value="">—</option>
                <option value="daily">Use for daily notes</option>
              </select>
            </div>
          ))}
          {templates.length === 0 && <p className="text-xs text-set-dim">No templates yet.</p>}
        </div>
        <div className="space-y-2">
          <input className="set-input" aria-label="Template title" placeholder="Template title (e.g. Template: Meeting notes)" value={tplTitle} onChange={(e) => setTplTitle(e.target.value)} />
          <textarea className="set-input h-24" aria-label="Template content" placeholder="# Meeting notes\n\nAttendees:\n\n## Agenda" value={tplMd} onChange={(e) => setTplMd(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <button className="set-btn" onClick={async () => {
              if (!tplTitle.trim()) return;
              await api.post(`/spaces/${spaceId}/templates`, { title: tplTitle, markdown: tplMd });
              setTplTitle('');
              setTplMd('');
              load();
            }}>Save template</button>
            <button
              className="set-btn text-xs flex items-center gap-1.5"
              title="Download this space's templates as a shareable kit"
              onClick={async () => {
                const res = await api.raw(`/spaces/${spaceId}/templates/export`);
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'set-template-kit.json';
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              <PackageMinus size={13} /> Export kit
            </button>
            <label className="set-btn text-xs flex items-center gap-1.5 cursor-pointer has-[:focus-visible]:outline has-[:focus-visible]:outline-set-accent" title="Import templates from a kit file">
              <PackagePlus size={13} /> Import kit
              <input
                type="file"
                accept=".json"
                className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    const kit = JSON.parse(await f.text());
                    const r = await api.post(`/spaces/${spaceId}/templates/import`, kit);
                    toast(`Imported ${r.created} template(s)`, 'ok');
                    load();
                  } catch (err) {
                    toast('Invalid kit file: ' + (err as any).message, 'error');
                  }
                }}
              />
            </label>
          </div>
        </div>
      </div>

      <div className="set-card p-4">
        <div className="font-semibold mb-1">Data ownership</div>
        <p className="text-xs text-set-dim mb-2">
          {space?.icon} {space?.name} ({space?.kind}) — everything lives in your Postgres + local files.
        </p>
        <a className="set-btn inline-flex items-center gap-1 text-xs" href={`/api/spaces/${spaceId}/export.md`} download> Export all pages (Markdown)</a>
        <button className="set-btn-ghost ml-2 text-xs" onClick={logout}>Sign out ({user?.name})</button>
      </div>
      <div className="set-card p-4 flex flex-wrap items-center gap-3 border-set-err/20">
        <div className="flex-1 min-w-[220px]">
          <div className="text-sm font-medium text-set-text">Delete your account</div>
          <div className="text-xs text-set-dim">Deletes your account and every workspace you solely own. Shared workspaces keep their content.</div>
        </div>
        <button className="set-btn text-sm text-set-err border-set-err/40 hover:border-set-err" onClick={deleteAccount}>Delete account…</button>
      </div>
    </div>
  );
}


function ResearchTab({ spaceId }: { spaceId: string }) {
  const [cfg, setCfg] = useState<{ chatModel?: string; visionModel?: string; firecrawlKey?: string; firecrawlUrl?: string; maxPages?: number; maxMinutes?: number; style?: string }>({});
  const [templates, setTemplates] = useState<any[]>([]);
  const [tplDraft, setTplDraft] = useState({ name: '', instructions: '' });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.get(`/spaces/${spaceId}/settings`).then(({ settings }) => {
      const r = settings?.research ?? {};
      setTemplates(r.templates ?? []);
      setCfg({ chatModel: r.chatModel ?? '', visionModel: r.visionModel ?? '', style: r.style ?? 'ste', firecrawlKey: r.firecrawlKey ?? '', firecrawlUrl: r.firecrawlUrl ?? '', maxPages: r.maxPages ?? 40, maxMinutes: r.maxMinutes ?? 25 });
    }).catch(() => {});
  }, [spaceId]);

  const save = async () => {
    await api.patch(`/spaces/${spaceId}/settings`, { settings: { research: { ...cfg, templates } } });
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };

  return (
    <div>
      <p className="text-sm text-set-dim mb-4">
        Deep research runs a CrewAI crew that plans, reads the live web and writes a cited
        report into a notebook. Search and page rendering are self-hosted in your stack
        (SearXNG + Playwright) — it works out of the box, no keys needed. The fields below
        optionally route scraping through a Firecrawl-compatible endpoint instead
        (self-hosted or cloud).
      </p>
      <div className="set-card p-4 space-y-3">
        <label className="block">
          <span className="text-sm font-medium text-set-text">Research model (tool-calling capable)</span>
          <input
            className="set-input w-full mt-1" placeholder="space default"
            value={cfg.chatModel ?? ''}
            onChange={(e) => setCfg({ ...cfg, chatModel: e.target.value })}
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-set-text">Vision model (reads unextractable pages by eye)</span>
          <input
            className="set-input w-full mt-1" placeholder="e.g. glm-5v-turbo"
            value={cfg.visionModel ?? ''}
            onChange={(e) => setCfg({ ...cfg, visionModel: e.target.value })}
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-set-text">Firecrawl API key (optional override)</span>
          <input
            className="set-input w-full mt-1" type="password" placeholder="fc-…"
            value={cfg.firecrawlKey ?? ''}
            onChange={(e) => setCfg({ ...cfg, firecrawlKey: e.target.value })}
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-set-text">Firecrawl URL (optional — e.g. http://firecrawl:3002)</span>
          <input
            className="set-input w-full mt-1" placeholder="https://api.firecrawl.dev"
            value={cfg.firecrawlUrl ?? ''}
            onChange={(e) => setCfg({ ...cfg, firecrawlUrl: e.target.value })}
          />
        </label>
        <div className="flex gap-3">
          <label className="flex-1">
            <span className="text-sm font-medium text-set-text">Max pages / run</span>
            <input
              className="set-input w-full mt-1" type="number" min={1} max={120}
              value={cfg.maxPages ?? 40}
              onChange={(e) => setCfg({ ...cfg, maxPages: +e.target.value })}
            />
          </label>
          <label className="flex-1">
            <span className="text-sm font-medium text-set-text">Time limit / run (5 min – 72 h)</span>
            <input
              className="set-input w-full mt-1" type="number" min={5} max={4320}
              value={cfg.maxMinutes ?? 25}
              onChange={(e) => setCfg({ ...cfg, maxMinutes: +e.target.value })}
            />
          </label>
        </div>
        <label className="block">
          <span className="text-sm font-medium text-set-text">Default report style</span>
          <select
            className="set-input w-full mt-1" value={cfg.style ?? 'ste'}
            onChange={(e) => setCfg({ ...cfg, style: e.target.value })}
          >
            <option value="ste">Simplified Technical English</option>
            <option value="professional">Professional analysis</option>
            <option value="executive">Executive brief</option>
            <option value="study">Study notes</option>
          </select>
        </label>
        <button className="set-btn-primary text-sm" onClick={save}>{saved ? 'Saved' : 'Save research settings'}</button>
      </div>

      <div className="set-card p-4 mt-4">
        <h3 className="set-mono set-mono-dim mb-2">Report templates</h3>
        <p className="text-xs text-set-dim mb-3">
          Custom writing styles for this workspace — the instructions replace the built-in style
          when selected at launch. Keep them concrete: sentence length, voice, tone, structure.
        </p>
        <div className="space-y-2 mb-3">
          {templates.map((t) => (
            <div key={t.id} className="flex items-center gap-2 text-sm border border-set-border rounded-lg px-3 py-2">
              <span className="font-medium text-set-text flex items-center gap-1.5"><LayoutTemplate size={13} className="text-set-accent shrink-0" /> {t.name}</span>
              <span className="text-xs text-set-dim truncate flex-1">{(t.instructions || '').slice(0, 80)}</span>
              <button className="set-btn-ghost text-xs" onClick={() => setTemplates(templates.filter((x) => x.id !== t.id))}>Remove</button>
            </div>
          ))}
          {templates.length === 0 && <p className="text-xs text-set-dim">No templates yet.</p>}
        </div>
        <input
          className="set-input w-full mb-2" aria-label="Template name" placeholder="Template name (e.g. Field-service handbook)"
          value={tplDraft.name}
          onChange={(e) => setTplDraft({ ...tplDraft, name: e.target.value })}
        />
        <textarea
          className="set-input w-full mb-2 min-h-[70px]" aria-label="Writing instructions" placeholder="Writing instructions — e.g. 'Numbered procedures. Present tense. Max 12 words per sentence. Every step starts with a verb. Include a safety note per section.'"
          value={tplDraft.instructions}
          onChange={(e) => setTplDraft({ ...tplDraft, instructions: e.target.value })}
        />
        <button
          className="set-btn text-xs"
          disabled={!tplDraft.name.trim() || !tplDraft.instructions.trim()}
          onClick={async () => {
            const next = [...templates, { id: crypto.randomUUID?.() ?? String(Math.random()).slice(2), ...tplDraft }];
            setTemplates(next);
            setTplDraft({ name: '', instructions: '' });
            await api.patch(`/spaces/${spaceId}/settings`, { settings: { research: { templates: next } } });
          }}
        >
          Add template
        </button>
      </div>
      <p className="text-xs text-set-dim mt-3">
        Polite-by-default: per-domain rate limits, robots.txt respected on direct fetches,
        hard page/time budgets. No detection evasion, ever (PLAN.md).
      </p>
    </div>
  );
}


function CompanionTab({ spaceId }: { spaceId: string }) {
  const [tokens, setTokens] = useState<any[]>([]);
  const [companions, setCompanions] = useState<any[] | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [retentionDays, setRetentionDays] = useState<number>(30);
  const [stopMessage, setStopMessage] = useState('');

  const load = () => {
    api.get(`/spaces/${spaceId}/companion/tokens`).then((r) => setTokens(r.tokens)).catch(() => {});
    api.get(`/spaces/${spaceId}/companion/health`).then((r) => setCompanions(r.companions)).catch(() => {});
    api.get(`/spaces/${spaceId}/settings`).then(({ settings }) => setRetentionDays(Number(settings?.captures?.retentionDays ?? 30))).catch(() => {});
  };
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000); // live companion health refresh
    return () => clearInterval(t);
  }, [spaceId]);

  const setRetention = async (days: number) => {
    setRetentionDays(days);
    await api.patch(`/spaces/${spaceId}/settings`, { settings: { captures: { retentionDays: days } } });
  };

  const create = async () => {
    const { token } = await api.post(`/spaces/${spaceId}/companion/tokens`, { name: `companion-${new Date().toISOString().slice(0, 10)}` });
    setFresh(token.token);
    load();
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <p className="text-sm text-set-dim flex-1 min-w-[260px]">
          The companion shows browser demos on your machine. For desktop capture, confirm the window in your terminal
          and keep it focused. Input is off unless you start with <code>SET_ALLOW_INPUT=1</code>. Press Ctrl+C to
          quit locally. Stopping pending work cancels the workspace queue. Revoke a token to disconnect a device.
        </p>
        <button className="set-btn-ghost text-xs text-set-err" type="button" onClick={async () => {
          setStopMessage('Stopping…');
          try {
            await api.post(`/spaces/${spaceId}/companion/stop`, {});
            setStopMessage('Pending tasks stopped.');
          } catch {
            setStopMessage('Could not confirm stop. Press Ctrl+C on the companion machine.');
          }
        }}>Stop pending work</button>
        <span role="status" className="text-xs text-set-dim">{stopMessage}</span>
        <a className="set-btn text-xs flex items-center gap-1" href={`/app/space/${spaceId}/captures`}>
          <Camera size={13} /> Capture history
        </a>
        <label className="text-xs text-set-dim flex items-center gap-1.5">
          Keep captures
          <select
            className="set-input w-28 py-1 text-xs"
            value={retentionDays}
            onChange={(e) => setRetention(Number(e.target.value))}
            title="Captures older than this are deleted automatically"
          >
            <option value={7}>7 days</option>
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
            <option value={365}>1 year</option>
            <option value={0}>forever</option>
          </select>
        </label>
      </div>

      {/* live health — heartbeats from the companion every ~45s */}
      <div className="set-card p-4 mb-4">
        <h3 className="text-sm font-semibold text-set-text mb-2 flex items-center gap-1.5"><HeartPulse size={14} /> Companion health</h3>
        {companions === null && <p className="text-xs text-set-dim">Loading…</p>}
        {companions?.filter((c) => !c.revoked_at).length === 0 && (
          <p className="text-xs text-set-dim">
            No companions connected. Create a pairing token below and start the companion — its diagnostics
            (daemon, accessibility, permissions) appear here live.
          </p>
        )}
        <div className="space-y-2">
          {companions?.filter((c) => !c.revoked_at).map((c) => {
            const h = c.health ?? {};
            const daemon = h.daemon ?? {};
            const atspi = h.atspi ?? {};
            return (
              <div key={c.id} className="border border-set-border rounded-lg px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${c.online ? 'bg-set-ok' : 'bg-set-dim'}`} />
                  <span className="text-set-text font-medium">{c.name}</span>
                  <span className="text-xs text-set-dim font-mono">{c.token_prefix}…</span>
                  <span className={`text-xs ml-auto shrink-0 ${c.online ? 'text-set-ok' : 'text-set-dim'}`}>
                    {c.online ? 'online' : 'offline'}
                    {c.health_at ? ` · heartbeat ${new Date(c.health_at).toLocaleTimeString()}` : ' · never seen'}
                  </span>
                </div>
                {c.online && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    <span className={`set-chip text-xs border ${daemon.running ? 'border-set-ok/40 bg-set-ok/10 text-set-ok' : 'border-set-err/40 bg-set-err/10 text-set-err'}`}>
                      cua-driver {daemon.running ? 'running' : 'down'}
                    </span>
                    <span className={`set-chip text-xs border ${atspi.ok ? 'border-set-ok/40 bg-set-ok/10 text-set-ok' : 'border-set-err/40 bg-set-err/10 text-set-err'}`}>
                      AT-SPI {atspi.ok ? `${atspi.windows} window(s)` : 'unavailable'}
                    </span>
                    <span className={`set-chip text-xs border ${h.allow_input ? 'border-set-warn/40 bg-set-warn/10 text-set-warn' : 'border-set-border bg-set-panel2 text-set-dim'}`}>
                      {h.allow_input ? 'input enabled' : 'observe-only'}
                    </span>
                    {h.host && <span className="set-chip text-xs border-set-border bg-set-panel2 text-set-dim">{h.host}</span>}
                  </div>
                )}
                {!c.online && c.health_at && (
                  <p className="text-xs text-set-dim mt-1.5">Last seen {new Date(c.health_at).toLocaleString()} — companion stopped or asleep.</p>
                )}
              </div>
            );
          })}
        </div>
        <p className="text-xs text-set-dim mt-2">
          Full local check: <code className="text-set-accent">uv run companion.py --doctor</code> — pairing token, cua-driver daemon,
          AT-SPI accessibility, input permission and browser debugging in one command.
        </p>
      </div>

      <div className="set-card p-4 mb-4">
        <h3 className="set-mono set-mono-dim mb-2 flex items-center gap-1.5"><Terminal size={13} /> Setup</h3>
        <ol className="text-xs text-set-dim space-y-2 list-decimal pl-4">
          <li>Relaunch your browser with remote debugging:
            <code className="block mt-1 bg-set-panel2 rounded px-2 py-1">chrome --remote-debugging-port=9222</code>
            (or <code>brave --remote-debugging-port=9222</code>)
          </li>
          <li>Create a pairing token below.</li>
          <li>On your machine, inside the SET checkout:
            <code className="block mt-1 bg-set-panel2 rounded px-2 py-1">cd companion &amp;&amp; SET_URL={location.origin} COMPANION_TOKEN=… uv run companion.py</code>
          </li>
          <li>Verify the whole stack in one command:
            <code className="block mt-1 bg-set-panel2 rounded px-2 py-1">uv run companion.py --doctor</code>
            (token, daemon, accessibility, permissions, browser)
          </li>
          <li>Ask the copilot to <em>show</em> you something — e.g. "show me the knowledge graph".
            For <strong className="text-set-text">native desktop app demos</strong>, also install cua-driver
            (<code>curl -LsSf https://cua.driver/cli | sh</code>) and run <code>cua-driver serve</code> — the companion
            then points at real app elements (Linux AT-SPI today; macOS/Windows next).</li>
        </ol>
      </div>

      {fresh && (
        <div className="set-card p-3 mb-4 border-set-accent/40 flex items-center gap-2">
          <code className="text-xs flex-1 truncate">{fresh}</code>
          <button className="set-btn text-xs flex items-center gap-1" onClick={() => { navigator.clipboard?.writeText(fresh); }}>
            <Copy size={12} /> Copy
          </button>
        </div>
      )}

      <div className="set-card p-4">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-semibold text-set-text">Pairing tokens</h3>
          <button className="set-btn-primary text-xs" onClick={create}>Create token</button>
        </div>
        <div className="space-y-1.5">
          {tokens.map((t) => (
            <div key={t.id} className="flex items-center gap-2 text-xs border border-set-border rounded-lg px-3 py-2">
              <span className="text-set-text font-medium">{t.name}</span>
              <span className="text-set-dim font-mono">{t.token_prefix}…</span>
              <span className="text-set-dim flex-1">
                {t.revoked_at ? 'revoked' : t.last_used_at ? `last used ${new Date(t.last_used_at).toLocaleDateString()}` : 'never used'}
              </span>
              {!t.revoked_at && (
                <button className="set-btn-ghost text-xs" onClick={async () => { await api.del(`/companion/tokens/${t.id}`); load(); }}>Revoke</button>
              )}
            </div>
          ))}
          {tokens.length === 0 && <p className="text-xs text-set-dim">No tokens yet.</p>}
        </div>
      </div>
    </div>
  );
}

/** Bookmarklet source — keeps the token inline so it works from any page. */
function clipperBookmarklet(origin: string, token: string) {
  const code = `(function(){var s=String(window.getSelection()).trim();var t=s||document.body.innerText;if(!t||!t.trim()){alert('Nothing to clip on this page.');return;}fetch('${origin}/api/clip',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer ${token}'},body:JSON.stringify({url:location.href,title:document.title,text:t.slice(0,200000)})}).then(function(r){return r.json().then(function(j){return r.ok&&j.ok})}).then(function(ok){alert(ok?'Clipped to SET - check your Clips notebook':'Clip failed')}).catch(function(e){alert('Clip failed: '+e)});})()`;
  return 'javascript:' + encodeURIComponent(code);
}

function ClipperTab() {
  const [tokens, setTokens] = useState<any[]>([]);
  const [fresh, setFresh] = useState<string | null>(null); // plaintext, shown once
  const [copied, setCopied] = useState(false);

  const load = () => api.get('/users/clip-tokens').then((r) => setTokens(r.tokens)).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  const create = async () => {
    const { token } = await api.post('/users/clip-tokens', { name: 'bookmarklet' });
    setFresh(token.plaintext);
    setCopied(false);
    load();
  };

  const revoke = async (id: string) => {
    if (!(await confirmDialog({ title: 'Revoke this clip token?', body: 'The bookmarklet stops working immediately.', confirmLabel: 'Revoke', danger: true }))) return;
    await api.del(`/users/clip-tokens/${id}`);
    load();
  };

  return (
    <div className="space-y-4">
      <div className="set-card p-4">
        <h3 className="font-semibold text-set-text mb-1 flex items-center gap-1.5"><Scissors size={14} /> Web clipper</h3>
        <p className="text-sm text-set-dim mb-3">
          Clip any web page (or just your selection) straight into this SET's <b>Clips</b> notebook, where it becomes a
          searchable, citable source. Create a token, then drag the link below onto your bookmarks bar.
        </p>
        <button className="set-btn-primary text-sm flex items-center gap-1.5" onClick={create}>
          <Plus size={14} /> Create clip token
        </button>
        {fresh && (
          <div className="mt-3 space-y-2">
            <div className="text-xs text-set-warn">Copy this token now — it is shown only once. Treat it like a password.</div>
            <div className="flex gap-2">
              <code className="set-input flex-1 text-xs overflow-x-auto whitespace-nowrap">{fresh}</code>
              <button
                className="set-btn text-xs flex items-center gap-1.5"
                onClick={async () => {
                  await navigator.clipboard.writeText(fresh);
                  setCopied(true);
                }}
              >
                {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <a
              href={clipperBookmarklet(window.location.origin, fresh)}
              onClick={(e) => e.preventDefault()}
              className="inline-flex items-center gap-1.5 set-btn-primary text-sm no-underline"
              title="Drag me to your bookmarks bar"
            >
              <Scissors size={14} /> ✂ Clip to SET — drag me to your bookmarks bar
            </a>
          </div>
        )}
      </div>
      <div className="set-card p-4">
        <h3 className="font-semibold text-set-text mb-2">Tokens</h3>
        {tokens.length === 0 && <p className="text-sm text-set-dim">No clip tokens yet.</p>}
        <div className="space-y-1">
          {tokens.map((t) => (
            <div key={t.id} className="flex items-center gap-2 text-sm py-1">
              <span className="flex-1 truncate">{t.name}</span>
              <span className="text-xs text-set-dim">
                created {new Date(t.created_at).toLocaleDateString()}
                {t.last_used_at ? ` · last used ${new Date(t.last_used_at).toLocaleDateString()}` : ' · never used'}
              </span>
              <button className="text-set-dim hover:text-set-err" onClick={() => revoke(t.id)} title="Revoke">
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
        {tokens.length > 0 && !fresh && (
          <p className="text-xs text-set-dim mt-2">Need the bookmarklet again? Create a new token — old ones keep working until revoked.</p>
        )}
      </div>
    </div>
  );
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function NotificationsTab() {
  const [permission, setPermission] = useState<string>(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setSubscribed(false);
      return;
    }
    navigator.serviceWorker.getRegistration('/sw.js').then(async (reg) => {
      if (!reg) return setSubscribed(false);
      const sub = await reg.pushManager.getSubscription();
      setSubscribed(!!sub);
    });
  }, []);

  const enable = async () => {
    setMsg(null);
    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== 'granted') return setMsg('Permission denied — allow notifications for this site in your browser settings.');
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const { publicKey } = await api.get('/push/vapid-key');
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });
      }
      const json = sub.toJSON();
      await api.post('/push/subscribe', { endpoint: json.endpoint, keys: json.keys });
      setSubscribed(true);
      setMsg('Push enabled — mentions, comments and assignments will reach this device.');
    } catch (e: any) {
      setMsg(`Couldn't enable push: ${e.message}`);
    }
  };

  const disable = async () => {
    setMsg(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js');
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        await api.del(`/push/subscribe?endpoint=${encodeURIComponent(sub.endpoint)}`);
        await sub.unsubscribe();
      }
      setSubscribed(false);
      setMsg('Push disabled for this device.');
    } catch (e: any) {
      setMsg(`Couldn't disable: ${e.message}`);
    }
  };

  return (
    <div className="set-card p-4">
      <h3 className="font-semibold text-set-text mb-1 flex items-center gap-1.5"><Bell size={14} /> Push notifications</h3>
      <p className="text-sm text-set-dim mb-3">
        Get @mentions, comments and learning-path assignments on this device — even when SET isn't open.
        Works best with SET installed as an app (PWA).
      </p>
      <div className="text-xs text-set-dim mb-3">
        Browser permission: <span className={permission === 'granted' ? 'text-set-ok' : 'text-set-warn'}>{permission}</span>
        {subscribed !== null && (
          <>
            {' · '}this device: <span className={subscribed ? 'text-set-ok' : 'text-set-dim'}>{subscribed ? 'subscribed' : 'not subscribed'}</span>
          </>
        )}
      </div>
      <div className="flex gap-2">
        <button className="set-btn-primary text-sm" onClick={enable} disabled={permission === 'denied'}>
          {subscribed ? 'Re-enable / sync' : 'Enable push'}
        </button>
        {subscribed && (
          <button className="set-btn text-sm" onClick={disable}>Disable</button>
        )}
      </div>
      {permission === 'denied' && <p className="text-xs text-set-err mt-2">Notifications are blocked for this site — unblock them in your browser's site settings, then retry.</p>}
      {msg && <p className="text-xs text-set-dim mt-2">{msg}</p>}

      <BriefSchedule />
    </div>
  );
}

/** Daily-brief scheduling: server stamps the brief into the daily note at your hour + pushes it. */
function BriefSchedule() {
  const { spaceId } = useParams();
  const navigate = useNavigate();
  const [prefs, setPrefs] = useState<any>(null);
  const [hour, setHour] = useState('8');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time';

  useEffect(() => {
    api.get('/users/preferences').then((r) => {
      setPrefs(r.preferences);
      if (typeof r.preferences?.briefHour === 'number') setHour(String(r.preferences.briefHour));
    }).catch(() => setPrefs({}));
  }, []);

  const save = async (enabled: boolean) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.put('/users/preferences', { briefEnabled: enabled, briefHour: Number(hour), briefTz: tz });
      setPrefs(r.preferences);
      setMsg(enabled ? `On — the brief lands at ${hour.padStart(2, '0')}:00 (${tz}) in every space you can edit.` : 'Brief scheduling off.');
      toast(enabled ? 'Brief scheduled' : 'Brief scheduling off', 'ok');
    } catch (e: any) {
      setMsg(e.message);
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const deliverNow = async () => {
    if (!spaceId || busy) return;
    setBusy(true);
    try {
      const r = await api.post(`/spaces/${spaceId}/brief/deliver`);
      if (r?.results?.[0]?.pageId || r?.delivered) {
        const pageId = r.results.find((x: any) => x.pageId)?.pageId;
        if (pageId) return navigate(`/app/space/${spaceId}/page/${pageId}`);
      }
      setMsg(r?.delivered ? 'Delivered.' : 'Nothing to deliver today — no reviews due, nothing decaying, no builds.');
      toast(r?.delivered ? 'Brief delivered' : 'Nothing to deliver today', r?.delivered ? 'ok' : 'info');
    } catch (e: any) {
      setMsg(e.message);
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const enabled = prefs?.briefEnabled === true;
  return (
    <div className="border-t border-set-border mt-4 pt-4">
      <h3 className="font-semibold text-set-text mb-1 flex items-center gap-1.5"><CloudSun size={14} /> Daily brief</h3>
      <p className="text-sm text-set-dim mb-3">
        Each morning SET writes your brief into the daily note — reviews due, pages going amber, ranked next steps, recent builds — and pushes it to this device.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select className="set-input w-24 text-sm" value={hour} onChange={(e) => setHour(e.target.value)}>
          {Array.from({ length: 24 }, (_, h) => (
            <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
          ))}
        </select>
        <span className="text-xs text-set-dim">{tz}</span>
        <button className="set-btn-primary text-sm" disabled={busy || prefs === null} onClick={() => save(!enabled)}>
          {enabled ? 'Turn off' : 'Turn on'}
        </button>
        <button className="set-btn text-sm" disabled={busy || !spaceId} onClick={deliverNow}>Deliver now</button>
      </div>
      {enabled && <p className="text-xs text-set-ok mt-2">Scheduled at {String(prefs.briefHour ?? hour).padStart(2, '0')}:00 {prefs.briefTz ?? tz}</p>}
      {msg && <p className="text-xs text-set-dim mt-2">{msg}</p>}
    </div>
  );
}

function BillingTab({ spaceId }: { spaceId: string }) {
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  const isOwner = space?.role === 'owner';
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');
  const [searchParams] = useSearchParams();

  const load = () => api.get(`/spaces/${spaceId}/billing`).then((r) => setData(r)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [spaceId]);
  useEffect(() => {
    if (searchParams.get('billing') === 'success') setBanner('Check your AI credit balance below. Confirmed purchases can take a moment to appear.');
    if (searchParams.get('billing') === 'cancel') setBanner('AI credit checkout canceled.');
  }, [searchParams]);

  const buy = async (cents: number) => {
    setBusy(cents);
    setError('');
    try {
      const { url } = await api.post(`/spaces/${spaceId}/billing/checkout`, { amountCents: cents });
      if (url) window.location.href = url;
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const [grantCents, setGrantCents] = useState('');
  const grant = async () => {
    const cents = Math.round(Number(grantCents) * 100);
    if (!cents || cents < 1) return;
    await api.post(`/spaces/${spaceId}/billing/grant`, { amountCents: cents, note: 'manual grant' });
    setGrantCents('');
    load();
  };

  if (error && !data) return <div className="set-card p-4 text-sm text-set-err">{error}</div>;
  if (!data) return <div className="text-set-dim text-sm p-2">Loading billing…</div>;
  if (!data.enabled && !data.canGrant && !data.history.length && !data.balanceCents) return null;
  const balance = (data.balanceCents / 100).toFixed(2);

  return (
    <div className="space-y-4">
      {banner && <div role="status" className="set-card p-3 text-sm">{banner}</div>}
      <div className="set-card p-4">
        <div className="flex items-start justify-between mb-1">
          <h3 className="font-semibold text-set-text flex items-center gap-1.5"><Coins size={14} /> Prepaid AI credit</h3>
          <div className="text-right">
            <div className="text-2xl font-bold text-set-text">${balance}</div>
            <div className="text-xs uppercase text-set-dim">balance</div>
          </div>
        </div>
        <p className="text-sm text-set-dim mb-4">
          Credit covers metered model calls through SET Cloud. Existing spend caps still apply.
          {space?.cloud && ' These one-time purchases are separate from your workspace subscription.'}
        </p>
        {!data.enabled ? (
          <p className="text-xs text-set-warn">
            AI credit purchases are unavailable on this server.
          </p>
        ) : isOwner ? (
          <div className="flex flex-wrap gap-2">
            {(data.packs ?? []).map((cents: number) => (
              <button key={cents} className="set-btn-primary text-sm" onClick={() => buy(cents)} disabled={busy !== null}>
                {busy === cents ? 'Opening Stripe…' : `Buy $${cents / 100} credit`}
              </button>
            ))}
            {error && <p className="text-xs text-set-err w-full">{error}</p>}
          </div>
        ) : (
          <p className="text-xs text-set-dim">Only workspace owners can buy credit.</p>
        )}
      </div>

      {isOwner && data.canGrant && (
        <div className="set-card p-4 flex flex-wrap items-center gap-2">
          <div className="flex-1 min-w-[200px]">
            <div className="text-sm text-set-text">Grant credit (support)</div>
            <div className="text-xs text-set-dim">Manually add credit — refunds, comps, testing.</div>
          </div>
          <input
            className="set-input w-24"
            type="number"
            min="0.01"
            step="0.01"
            placeholder="$"
            value={grantCents}
            onChange={(e) => setGrantCents(e.target.value)}
          />
          <button className="set-btn text-sm" onClick={grant}>Grant</button>
        </div>
      )}

      <div className="set-card p-4">
        <h3 className="font-semibold text-set-text mb-2 text-sm">History</h3>
        {data.history?.length === 0 && <p className="text-sm text-set-dim">No credit activity yet.</p>}
        <div className="space-y-1">
          {data.history?.map((h: any) => (
            <div key={h.id} className="flex items-center gap-2 text-sm py-0.5">
              <span className="flex-1 truncate text-set-dim">{h.note || h.kind}{h.ref ? ` · ${h.ref.slice(0, 18)}…` : ''}</span>
              <span className={`font-mono ${Number(h.amount_cents) >= 0 ? 'text-set-ok' : 'text-set-warn'}`}>
                {Number(h.amount_cents) >= 0 ? '+' : ''}{(Number(h.amount_cents) / 100).toFixed(4)}
              </span>
              <span className="text-xs text-set-dim w-32 text-right">{new Date(h.created_at).toLocaleString()}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
