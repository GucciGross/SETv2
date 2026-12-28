import DeviceTokens from '../components/DeviceTokens';
import CompanionSettings from '../components/CompanionSettings';
import RemoteAccess from '../components/RemoteAccess';
import NotificationSettings from '../components/NotificationSettings';
import ResearchSettings from '../components/ResearchSettings';
import SystemHealth from '../components/SystemHealth';
import AccountSecurity from '../components/AccountSecurity';
import RoleStudio from '../components/RoleStudio';
import { KeyRound, UserCog } from 'lucide-react';
import ModelSettings from '../components/ModelSettings';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { confirmDialog } from '../components/Confirm';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { canUseMcp } from '../lib/workspaceNavigation';
import { useApiResource } from '../lib/useApiResource';
import { pageDrafts } from '../lib/pageDrafts';
import { ArrowRight, Plus, Zap, ShieldCheck, Users, Cpu, Check, LayoutGrid, Bot, PackagePlus, PackageMinus, Plug, Sparkles, Radio, Unlink, Telescope, MonitorSmartphone, HeartPulse, Gauge, Cloud, Scissors, Trash2, Bell, Upload, CreditCard, Coins, Download, RefreshCw, Sun, ChevronDown, type LucideIcon } from 'lucide-react';
import { useApp } from '../stores/app';
import { CloudBilling } from '../components/CloudSubscription';
import Mascot from '../components/Mascot';
import { activeBot } from '../lib/botLooks';
import { customizeBot } from '../components/BotCustomizer';
import { toast } from '../components/Toast';
import { THEME_CHANGED, saveThemePreference, currentTheme, type Theme } from '../lib/theme';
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
  const settingsKey = (useApp(s => s.user?.id) ?? '') + ':' + spaceId;
  const cloud = useApp(s => !!s.spaces.find(space => space.id === spaceId)?.cloud);
  const currentSpace = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(space => space.id === spaceId) : undefined);
  const owner = currentSpace?.role === 'owner';
  const grants = currentSpace?.permissions;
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
  const { state } = useLocation();
  // A fixed, local return path. Provider settings never accept a redirect URL.
  const fromAgent = tab === 'providers' && currentSpace && canUseMcp(currentSpace) && state?.backgroundSetup === true;
  const returnTo = fromAgent ? (typeof state.agentId === 'string'
    ? '/app/space/' + spaceId + '/settings?tab=mcp&connect=agents&assigned=' + encodeURIComponent(state.agentId)
    : '/app/space/' + spaceId + '/inbox?view=agents&new=1') : undefined;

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
          <div className="flex flex-wrap items-center justify-between gap-x-4 min-[1120px]:mb-5">
            <h2 className="hidden text-2xl font-semibold tracking-tight min-[1120px]:block">{title}</h2>
            {tab === 'providers' && !fromAgent && currentSpace && canUseMcp(currentSpace) &&
              <Link className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-set-accent hover:underline max-[1119px]:mb-2" to="?tab=mcp">
                Connect an agent with MCP <ArrowRight size={16} aria-hidden />
              </Link>}
          </div>
          {tab === 'surfaces' && <SurfacesTab key={spaceId} spaceId={spaceId!} />}
          {tab === 'appearance' && <AppearanceTab />}
          {tab === 'skills' && <SkillsSettings key={settingsKey} spaceId={spaceId!}
            canEdit={owner || currentSpace?.role === 'editor' || !!grants?.includes('skills')} />}
          {tab === 'mcp' && <McpSettings />}
          {tab === 'channels' && <ChannelsTab key={spaceId} spaceId={spaceId!} canLinkDm={owner || !!grants?.includes('slackWorkspace')} />}
          {tab === 'mascot' && <MascotTab />}
          {tab === 'intelligence' && <ModelSettings key={spaceId} spaceId={spaceId!}/>}
          {tab === 'providers' && <>
            {!fromAgent && <CodexSettings />}
            <ProvidersTab key={returnTo ?? spaceId} spaceId={spaceId!} returnTo={returnTo} />
            {!fromAgent && <VoiceSettings />}
          </>}
          {tab === 'members' && <MembersTab key={spaceId} spaceId={spaceId!} />}
          {tab === 'relay' && <RemoteAccess key={settingsKey} spaceId={cloud?undefined:spaceId} />}
          {tab === 'security' && <AccountSecurity />}
          {tab === 'roles' && <RoleStudio key={spaceId} spaceId={spaceId!} initialMember={search.get('member') ?? undefined} />}
          {tab === 'workspace' && <WorkspaceTab key={spaceId} spaceId={spaceId!} />}
          {tab === 'health' && owner && spaceId && <SystemHealth key={spaceId} spaceId={spaceId} />}
          {tab === 'research' && <ResearchSettings key={spaceId} spaceId={spaceId!} owner={owner} />}
          {tab === 'companion' && spaceId && <CompanionSettings key={settingsKey} spaceId={spaceId}
            owner={owner} manage={owner || !!grants?.includes('companion')} />}
          {tab === 'clipper' && spaceId && <DeviceTokens key={settingsKey} spaceId={spaceId}
            kind="clipper" canCreate={owner || !grants || grants.includes('clip')} />}
          {tab === 'notifications' && <NotificationSettings key={spaceId} />}
          {tab === 'billing' && <>
            <CloudBilling spaceId={spaceId!} />
            {currentSpace?.cloud?.plan === 'enterprise'
              ? <ProviderUsage spaceId={spaceId!} owner={owner} />
              : <BillingTab key={spaceId} spaceId={spaceId!} />}
          </>}
        </section>
      </div>
    </div>
  );
}

const SURFACES: { key: string; name: string; description: string; core?: boolean }[] = [
  { key: 'core', name: 'Core tools', description: 'Pages, Graph, Databases, Notebooks and Copilot are always available.', core: true },
  { key: 'paths', name: 'Learning Paths', description: 'Import documents and slides, assign lessons and schedule recall practice' },
  { key: 'coding', name: 'Coding', description: 'Code files with an editor and a sandboxed JavaScript runner' },
  { key: 'terminal', name: 'Terminal', description: 'Workspace console: search pages, query notebooks, run snippets' },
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
  const [theme, setTheme] = useState(currentTheme);
  const [sync, setSync] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  useEffect(() => {
    const refresh = () => setTheme(currentTheme());
    window.addEventListener(THEME_CHANGED, refresh);
    refresh();
    return () => window.removeEventListener(THEME_CHANGED, refresh);
  }, []);

  async function pick(t: Theme) {
    if (sync === 'saving') return;
    setSync('saving');
    const saved = await saveThemePreference(t).catch(() => false);
    setSync(saved ? 'saved' : 'failed');
  }

  return (
    <div>
      <div className="grid grid-cols-3 gap-2 max-w-lg">
        {([
          { id: 'system', label: 'System', swatch: 'bg-[#f6f7f9] text-[#1c1e22] [@media(prefers-color-scheme:dark)]:bg-[#121316] [@media(prefers-color-scheme:dark)]:text-[#f7f7f9]', accent: 'bg-[#ad3912] [@media(prefers-color-scheme:dark)]:bg-[#ff9c64]' },
          { id: 'dark', label: 'Dark', swatch: 'bg-[#121316] text-[#f7f7f9]', accent: 'bg-[#ff9c64]' },
          { id: 'light', label: 'Light', swatch: 'bg-[#f6f7f9] text-[#1c1e22]', accent: 'bg-[#ad3912]' },
        ] as const).map((opt) => (
          <button
            key={opt.id}
            type="button" aria-disabled={sync === 'saving'} onClick={() => pick(opt.id)} aria-pressed={theme === opt.id}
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
      {sync === 'failed' ? <p role="alert" className="mt-3 text-sm text-set-err">
        Theme applied here. Couldn’t sync it to your account.{' '}
        <button type="button" className="min-h-11 underline underline-offset-2" onClick={() => pick(theme)}>Retry</button>
      </p> : <p role="status" className="mt-4 text-sm text-set-dim">
        {sync === 'saving' ? 'Saving theme…' : sync === 'saved' ? 'Theme saved to your account.' : 'The choice follows your account across devices.'}
      </p>}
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
  const [error, setError] = useState<{ key: string; message: string }>();

  const toggle = async (key: string) => {
    if (busy !== null) return;
    setBusy(key);
    setError(undefined);
    try {
      const settings = owner ? (await api.get(`/spaces/${spaceId}/settings`)).settings : null;
      const next = { ...(settings?.surfaces ?? {}), [key]: !surfaces[key] };
      await api.patch(`/spaces/${spaceId}/settings`, { settings: { surfaces: next } });
      await loadSurfaces(spaceId);
    } catch (e) {
      setError({ key, message: e instanceof ApiError && e.status < 500
        ? e.message : 'Couldn’t confirm the change. Check your connection and try again.' });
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
          const failed = error?.key === s.key;
          const allowed = owner || (['paths', 'canvas', 'library', 'threeD'].includes(s.key) ? manager : development);
          return (
            <div key={s.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 py-4">
              <div>
                <div className="font-medium">{s.name}</div>
                <p id={'surface-' + s.key} className="mt-1 text-sm leading-relaxed text-set-dim">{s.description}</p>
                {failed && <p id="surface-error" role="alert" className="mt-1 text-sm text-set-err">{error.message}</p>}
              </div>
              {/* Keep keyboard focus through the save, including a failed attempt. */}
              <button type="button" role="switch" aria-checked={on} aria-label={s.name} aria-describedby={'surface-' + s.key + (failed ? ' surface-error' : '')}
                aria-busy={busy === s.key} aria-disabled={busy !== null || undefined} disabled={!allowed || s.core} onClick={() => toggle(s.key)}
                className="flex min-h-11 items-center justify-end gap-3 rounded-lg disabled:cursor-default aria-disabled:cursor-wait">
                <span className="hidden text-sm text-set-dim sm:inline">{s.core ? 'Always on' : busy === s.key ? 'Saving…' : on ? 'On' : 'Off'}</span>
                <span className={`relative h-6 w-11 rounded-full motion-safe:transition-colors ${on ? 'bg-set-accent' : 'bg-set-panel2 ring-1 ring-inset ring-set-dim'}`}>
                  <span className={`absolute left-1 top-1 size-4 rounded-full motion-safe:transition-transform motion-safe:duration-150 ${on ? 'translate-x-5 bg-set-on-accent' : 'bg-set-dim'}`} />
                </span>
              </button>
              {/* Some WebKit configurations skip links without an explicit tab stop. */}
              {s.key === 'paths' && on && <Link tabIndex={0} className="col-span-2 inline-flex min-h-11 items-center justify-self-start text-sm font-medium text-set-accent underline underline-offset-4"
                to={`/app/space/${spaceId}/paths`}>Open Learning Paths</Link>}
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

function ProvidersTab({ spaceId, returnTo }: { spaceId: string; returnTo?: string }) {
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
    if (returnTo && !form.chatModel.trim()) {
      setProviderError('Enter a chat model for custom replies.'); return;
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
      {!returnTo && owner && <LocalGameBuilder spaceId={spaceId} />}
      {!returnTo && <h3 className="mb-2 mt-8 text-lg font-semibold tracking-tight">Workspace providers</h3>}
      {list.error ? <p role="alert" className="mb-4 text-sm">
        {list.data ? 'Couldn’t refresh providers. Showing the last results.' : 'Couldn’t load providers.'}{' '}
        <button className="set-btn min-h-11" onClick={list.reload}>Try again</button>
      </p> : !list.data && <p role="status" className="mb-4 text-sm">Loading providers…</p>}
      {returnTo && (!hasChat || list.error) && <Link className="mb-2 inline-flex min-h-11 items-center text-sm font-medium text-set-accent hover:underline"
        state={{ reviewPickup: true }} to={returnTo}>Back to agent</Link>}
      {returnTo && hasChat && !list.error && <div className="set-card mb-4 flex flex-wrap items-center justify-between gap-2 p-4">
        <p className="text-sm">Choose whether your agent can use the workspace model.</p>
        <Link className="set-btn-primary inline-flex min-h-11 items-center gap-2" state={{ reviewPickup: true }} to={returnTo}>
          Continue to agent <ArrowRight size={16} aria-hidden />
        </Link>
      </div>}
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

      {manage && !!list.data && !(returnTo && hasChat) && <form className="set-card mb-5 p-4 sm:p-5" onSubmit={event => { event.preventDefault(); void create(); }}>
        <fieldset disabled={savingProvider || !editable || list.loading} className="min-w-0">
        <legend className="mb-2 font-semibold">{returnTo ? 'Workspace AI for custom replies' : 'Connect a provider'}</legend>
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
                  chatModel: p.chatModel ?? '', embedModel: returnTo ? '' : p.embedModel ?? '' }));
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
          <label>Chat model{!returnTo && ' (optional)'}
            <input className="set-input mt-1.5 min-h-11 font-normal" aria-label="Chat model" autoCapitalize="none" spellCheck={false}
              placeholder="Exact chat model name" value={form.chatModel} onChange={e => setForm(f => ({ ...f, chatModel: e.target.value }))} />
          </label>
          {!returnTo && <label>Embedding model <span className="font-normal text-set-dim">(optional)</span>
            <input className="set-input mt-1.5 min-h-11 font-normal" aria-label="Embedding model" placeholder="Leave blank for chat only"
              value={form.embedModel} onChange={e => setForm(f => ({ ...f, embedModel: e.target.value }))} />
          </label>}
          <label className="flex min-h-11 items-center gap-2 self-end font-normal">
            <input type="checkbox" className="size-4 accent-set-accent"
              checked={!!form.chatModel.trim() && (!hasChat || form.isDefault)}
              disabled={!form.chatModel.trim() || !hasChat}
              onChange={e => setForm(f => ({ ...f, isDefault: e.target.checked }))} />
            {hasChat ? 'Set as default for chat' : returnTo ? 'The first chat model becomes the workspace default' : 'The first chat model becomes the default'}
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
  pending?: number;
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
          <h3 className="flex items-center gap-2 font-semibold"><Gauge size={16} /> Managed AI usage</h3>
          <span className="text-xs text-set-dim">{usage.month}</span>
          <span className="ml-auto text-xs text-set-dim">{monthTokens.toLocaleString()} tokens{monthCost > 0 ? ` · $${monthCost.toFixed(2)}` : ''} this month</span>
        </div>
        {!!usage.pending && <p className="mb-3 text-sm text-set-dim">
          {usage.pending} pending {usage.pending === 1 ? 'request is' : 'requests are'} excluded from these totals.
        </p>}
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
          <p className="text-sm text-set-dim mb-3">No confirmed managed AI requests this month.</p>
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
  const owner = space?.role === 'owner';
  const canExport = owner || !space?.permissions || space.permissions.includes('export');
  const editTemplates = owner || space?.role === 'editor' || space?.permissions?.includes('templates');
  const prefs = useApiResource<{ settings: Partial<Record<GoogleSetting, boolean>> & {
    dailyTemplateId?: string | null; agentApprovals?: boolean;
  } }>(`/spaces/${spaceId}/settings`);
  const catalog = useApiResource<{ templates: { id: string; title: string }[] }>(`/spaces/${spaceId}/templates`);
  const templates = catalog.data?.templates ?? [];
  const settings = prefs.data?.settings ?? {};
  const [tplTitle, setTplTitle] = useState('');
  const [tplMd, setTplMd] = useState('');
  const [templateProblem, setTemplateProblem] = useState('');
  const [changing, setChanging] = useState(false);
  const [downloading, setDownloading] = useState('');
  const [downloadError, setDownloadError] = useState('');

  const patch = async (changes: Record<string, unknown>) => {
    setSaving(true);
    try {
      await api.patch(`/spaces/${spaceId}/settings`, { settings: changes });
      prefs.update(previous => ({ settings: { ...previous.settings, ...changes } }));
    } catch { toast('Could not save workspace settings.', 'error'); }
    finally { setSaving(false); }
  };

  async function download(format: 'zip' | 'md' | 'templates') {
    if (downloading) return;
    setDownloading(format);
    setDownloadError('');
    try {
      const route = format === 'templates' ? 'templates/export' : 'export.' + format;
      const res = await api.raw(`/spaces/${spaceId}/${route}`);
      if (!res.ok) throw new ApiError(res.status, 'Export failed');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await res.blob());
      link.download = format === 'templates' ? 'set-template-kit.json'
        : `set-export-${space?.name?.replace(/[^\w.-]+/g, '_') ?? 'workspace'}.${format}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (err) {
      setDownloadError(err instanceof ApiError && [403, 404].includes(err.status)
        ? 'Export unavailable. Check your workspace access.' : 'Couldn’t download the export. Check your connection and try again.');
    } finally {
      setDownloading('');
    }
  }

  const deleteAccount = async () => {
    if (!await confirmDialog({
      title: 'Delete your account?',
      body: 'This permanently deletes your account and all pages, notebooks and databases in workspaces you own alone. Shared workspaces keep their content.',
      danger: true, confirmText: 'DELETE', confirmLabel: 'Delete account',
    })) return;
    try {
      await api.del('/users/me');
      logout();
      window.location.href = '/';
    } catch {
      toast('Couldn’t confirm account deletion. Check your connection and sign-in before retrying.', 'error');
    }
  };

  async function changeTemplates(file?: File) {
    if (changing || (!file && !tplTitle.trim())) return;
    setChanging(true);
    setTemplateProblem('');
    try {
      if (file) {
        const kit = JSON.parse(await file.text());
        const result = await api.post(`/spaces/${spaceId}/templates/import`, kit);
        toast(`Imported ${result.created} ${result.created === 1 ? 'template' : 'templates'}.`, 'ok');
      } else {
        await api.post(`/spaces/${spaceId}/templates`, { title: tplTitle.trim(), markdown: tplMd });
        setTplTitle('');
        setTplMd('');
        toast('Template saved.', 'ok');
      }
      catalog.reload();
    } catch (error) {
      setTemplateProblem(error instanceof SyntaxError || file && error instanceof ApiError && error.status === 400
        ? 'Choose a SET template kit in JSON format.'
        : 'Couldn’t confirm the change. Check the template list before trying again.');
      catalog.reload();
    } finally {
      setChanging(false);
    }
  }

  return <div className="space-y-4">
    {canExport && <section className="set-card p-4" aria-labelledby="workspace-export">
      <h3 className="font-semibold" id="workspace-export">Export workspace</h3>
      <p className="mt-1 text-sm text-set-dim">The ZIP includes pages, database CSVs, notebook source text and bibliographies.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="set-btn inline-flex min-h-11 items-center gap-1.5" disabled={!!downloading} onClick={() => download('zip')}>
          <Download size={15} aria-hidden />{downloading === 'zip' ? 'Preparing ZIP…' : 'Download ZIP'}
        </button>
        <button className="set-btn inline-flex min-h-11 items-center gap-1.5" disabled={!!downloading} onClick={() => download('md')}>
          <Download size={15} aria-hidden />{downloading === 'md' ? 'Preparing Markdown…' : 'All pages as Markdown'}
        </button>
        <button className="set-btn inline-flex min-h-11 items-center gap-1.5" disabled={!!downloading} onClick={() => download('templates')}>
          <PackageMinus size={15} aria-hidden />{downloading === 'templates' ? 'Preparing kit…' : 'Export template kit'}
        </button>
      </div>
      {downloadError && <p role="alert" className="mt-2 text-sm text-set-err">{downloadError}</p>}
    </section>}
    {prefs.error ? <p role="alert" className="text-sm">Couldn’t load workspace settings.{' '}
        <button className="set-btn min-h-11" onClick={prefs.reload}>Try again</button></p>
      : !prefs.data ? <p role="status" className="text-sm">Loading workspace settings…</p>
      : <div className="set-card p-4">
          {(owner || space?.permissions?.includes('google')) && <GoogleWorkspaceSettings configured={configured} settings={settings} saving={saving} patch={patch} />}
          <h3 className="font-semibold">Copilot approvals</h3>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={!!settings.agentApprovals}
              disabled={saving || !owner} onChange={e => patch({ agentApprovals: e.target.checked })} />
            Require approval before Copilot changes workspace content
          </label>
          {owner && <Link className="inline-flex min-h-11 items-center text-sm text-set-accent underline" to="?tab=mcp&connect=manage">Manage MCP permissions</Link>}
        </div>}

    <section className="set-card p-4 text-sm" aria-labelledby="page-templates">
      <h3 id="page-templates" className="mb-3 text-base font-semibold">Page templates</h3>
      {catalog.error ? <p role="alert">Couldn’t load templates.{' '}
        <button className="set-btn min-h-11" onClick={catalog.reload}>Try again</button></p>
        : !catalog.data ? <p role="status">Loading templates…</p>
        : !templates.length ? <p className="text-set-dim">No page templates yet.</p>
        : owner && prefs.data ? <label className="block">Template for daily notes
          <select className="set-input mt-1 min-h-11" value={settings.dailyTemplateId ?? ''} disabled={saving || !!prefs.error}
            onChange={e => patch({ dailyTemplateId: e.target.value || null })}>
            <option value="">No template</option>
            {templates.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </label> : <ul className="space-y-1">
          {templates.map(t => <li key={t.id}>{t.title}{settings.dailyTemplateId === t.id && ' · Daily notes'}</li>)}
        </ul>}
      {editTemplates && <fieldset className="mt-3 min-w-0 space-y-3" disabled={changing || !catalog.data || !!catalog.error}>
        <label className="block">Template title
          <input className="set-input mt-1 min-h-11" placeholder="Meeting notes" value={tplTitle} onChange={e => setTplTitle(e.target.value)} />
        </label>
        <label className="block">Template content
          <textarea className="set-input mt-1 min-h-24" placeholder={'# Meeting notes\n\n## Agenda'} value={tplMd} onChange={e => setTplMd(e.target.value)} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button className="set-btn min-h-11" disabled={!tplTitle.trim()} onClick={() => changeTemplates()}>Save template</button>
          <label className="set-btn flex min-h-11 cursor-pointer items-center gap-1.5 has-[:focus-visible]:outline has-[:focus-visible]:outline-set-accent">
            <PackagePlus size={15} aria-hidden /> Import template kit
            <input type="file" accept=".json" className="sr-only" onChange={e => {
              const file = e.target.files?.[0]; e.target.value = '';
              if (file) void changeTemplates(file);
            }} />
          </label>
        </div>
        {changing && <p role="status">Updating templates…</p>}
        {templateProblem && <p role="alert" className="text-set-err">{templateProblem}</p>}
      </fieldset>}
    </section>
    <div className="set-card flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
      <span>{user?.name}</span>
      <button className="set-btn min-h-11" onClick={logout}>Sign out</button>
    </div>
    <div className="set-card flex flex-wrap items-center gap-3 border-set-err/20 p-4">
      <div className="min-w-0 flex-1 basis-56">
        <h3 className="font-semibold">Delete your account</h3>
        <p className="mt-1 text-sm text-set-dim">Permanently removes your account and workspaces you own alone. Shared workspaces keep their content.</p>
      </div>
      <button className="set-btn min-h-11 border-set-err/40 text-set-err hover:border-set-err" onClick={deleteAccount}>Delete account…</button>
    </div>
  </div>;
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
