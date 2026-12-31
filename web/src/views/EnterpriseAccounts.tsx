import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, LogOut, Mail, Plus, Search } from 'lucide-react';
import SetMark, { SetWordmark } from '../components/SetMark';
import { useCopyText } from '../components/connections/useCopyText';
import { api, ApiError } from '../lib/api';
import { companySlug, type Company, type Directory } from '../lib/enterprise';
import { useApiResource } from '../lib/useApiResource';
import { uuid } from '../lib/utils';
import { useApp } from '../stores/app';
import EnterpriseUsage from './EnterpriseUsage';

const root = '/enterprise/accounts';
// Preserve provisioning for historical installations, but never expose it in this release.
const provisioningOpen = false;
const width = 'mx-auto w-full max-w-[68rem] px-5 sm:px-9';
const input = 'set-input mt-1.5 min-h-11';
const message = (err: unknown, fallback: string) => err instanceof ApiError && err.status < 500 ? err.message : fallback;

function Provision({ domain, onSave, onCancel }: { domain: string; onSave: (account: Company, repeated: boolean) => void; onCancel?: () => void }) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState<string>();
  const [existing, setExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<string>();
  const invalid = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!busy && error) invalid.current?.focus();
  }, [busy, error]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? '').trim();
    request.current ??= uuid();
    setBusy(true);
    setError('');
    try {
      const saved = await api.post<{ account: Company; replayed: boolean }>(root, {
        requestId: request.current, name: name.trim(), slug: value('slug'), ownerEmail: value('ownerEmail'),
        invoiceRef: value('invoiceRef') || undefined, spaceId: value('spaceId') || undefined,
      });
      onSave(saved.account, saved.replayed);
    } catch (err) {
      setError(message(err, 'Couldn’t confirm account setup. Try again without changing the details.'));
      invalid.current = err instanceof ApiError && err.field ? form.elements.namedItem(err.field) as HTMLInputElement | null : null;
    } finally {
      setBusy(false);
    }
  }
  const address = slug ?? companySlug(name);
  return <form className="max-w-xl" onSubmit={submit} onChange={() => { setError(''); request.current = undefined; }}>
    <h2 className="text-xl font-semibold tracking-tight">Add company</h2>
    <fieldset disabled={busy} className="mt-5 min-w-0 space-y-5 text-sm font-medium">
      <label className="block">Company name
        <input className={input} name="name" value={name} autoFocus={!!onCancel} maxLength={120} required autoComplete="off"
          onChange={e => setName(e.target.value)} />
      </label>
      <label className="block">Company address
        <span className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2">
          <input className="set-input min-h-11 min-w-28 flex-1" name="slug" value={address}
            minLength={3} maxLength={40} autoCapitalize="none" autoComplete="off" spellCheck={false} required
            onChange={e => setSlug(e.target.value.toLowerCase())} />
          <span aria-hidden className="py-2 text-set-dim [overflow-wrap:anywhere]">.{domain}</span>
        </span>
      </label>
      <label className="block">Primary owner’s email
        <input className={input} name="ownerEmail" type="email" autoComplete="off" autoCapitalize="none" spellCheck={false} required />
      </label>
      <label className="block">Invoice reference <span className="font-normal text-set-dim">(optional)</span>
        <input className={input} name="invoiceRef" placeholder={address} maxLength={80} autoComplete="off" />
      </label>
      <div>
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5">
          <input className="size-4 accent-set-accent" type="checkbox" checked={existing} onChange={e => setExisting(e.target.checked)} />
          Use an existing workspace
        </label>
        {existing && <label className="mt-2 block">Workspace ID
          <input className={input} name="spaceId" autoComplete="off" spellCheck={false} required />
        </label>}
      </div>
    </fieldset>
    <p className="mt-3 text-sm leading-relaxed text-set-dim">{existing
      ? 'The workspace keeps its members and content. Active subscriptions can’t be transferred here.'
      : 'Creates a private workspace for the owner. You can send the setup email separately.'}</p>
    {error && <p className="mt-3 text-sm text-set-err" role="alert">{error}</p>}
    <div className="mt-5 flex flex-wrap items-center gap-2">
      <button className="set-btn-primary min-h-11 px-5 text-sm" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
      {onCancel && <button type="button" className="set-btn-ghost min-h-11 text-sm" disabled={busy} onClick={onCancel}>Cancel</button>}
    </div>
  </form>;
}

function Account({ account, mail, notice }: { account: Company; mail: boolean; notice: string }) {
  const address = useCopyText(account.url || '');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (notice) heading.current?.focus(); }, [notice]);
  async function setup() {
    setError('');
    setSending(true);
    try {
      await api.post(root + '/' + account.id + '/setup', {});
      setSent(true);
    } catch (err) {
      setError(message(err, 'Couldn’t confirm delivery. Check the mail service before retrying.'));
    } finally {
      setSending(false);
    }
  }
  return <>
    {notice && !sent && <p role="status" className="mb-2 text-sm font-medium text-set-ok">{notice}</p>}
    <h2 ref={heading} tabIndex={-1} className="set-display text-3xl outline-none [overflow-wrap:anywhere] max-md:sr-only">{account.name}</h2>
    {account.url && <div className="flex min-w-0 items-center gap-2 text-sm">
      <a className="inline-flex min-h-11 min-w-0 items-center font-medium underline decoration-set-dim/50 underline-offset-4 hover:decoration-set-accent"
        target="_blank" rel="noreferrer" href={account.url}><span ref={address.code} className="break-all">{account.url.slice(8)}</span></a>
      <button aria-label="Copy company address" title="Copy company address" onClick={address.copy} className="set-btn-ghost grid size-11 shrink-0 place-items-center">
        {address.status === 'copied' ? <Check aria-hidden size={16} /> : <Copy aria-hidden size={16} />}
      </button>
      <span role="status" className={address.status === 'manual' ? 'text-xs' : 'sr-only'}>
        {address.status === 'copied' ? 'Address copied' : address.status === 'manual' ? 'Select and copy the address.' : ''}
      </span>
    </div>}
    <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div><dt className="text-set-dim">Primary owner</dt><dd className="mt-1 font-medium [overflow-wrap:anywhere]">{account.ownerEmail || 'Original workspace removed'}</dd></div>
      <div><dt className="text-set-dim">Invoice reference</dt><dd className="mt-1 font-medium [overflow-wrap:anywhere]">{account.invoiceRef}</dd></div>
    </dl>
    {account.ownerEmail && <div className="mt-4 text-sm">
      {mail ? sent ? <p role="status" className="text-set-ok">Setup email sent. The link expires in one hour.</p>
        : <button className="set-btn inline-flex min-h-11 items-center gap-2" disabled={sending} onClick={setup}>
          <Mail size={16} aria-hidden />{sending ? 'Sending…' : 'Send setup email'}
        </button> : <p className="text-set-dim">Configure email delivery to send the owner a setup link.</p>}
      {error && <p role="alert" className="mt-2 text-set-err">{error}</p>}
    </div>}
    <EnterpriseUsage account={account} />
  </>;
}

export default function EnterpriseAccounts() {
  const directory = useApiResource<Directory>(root);
  const active = useApp(s => s.spaces.some(w => w.cloud?.active));
  const logout = useApp(s => s.logout);
  const [selected, setSelected] = useState('');
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const accounts = directory.data?.accounts ?? [];
  const current = accounts.find(a => a.id === selected) || accounts[0];
  const filtered = accounts.filter(a => [a.name, a.slug, a.invoiceRef, a.ownerEmail].some(v => v?.toLowerCase().includes(search.trim().toLowerCase())));
  const visible = current && filtered.some(a => a.id === current.id);
  function choose(id: string) {
    setSelected(id);
    setNotice('');
    setAdding(false);
  }
  function saved(account: Company, replayed: boolean) {
    directory.update(data => ({ ...data, accounts: [account, ...data.accounts.filter(a => a.id !== account.id)] }));
    choose(account.id);
    setSearch('');
    setNotice(replayed ? 'Account already created.' : 'Account created.');
  }
  return <div className="min-h-screen bg-set-bg text-set-text">
    <header className="border-b border-set-border">
      <div className={width + ' flex min-h-[4.5rem] items-center justify-between gap-4'}>
        <div className="flex items-center gap-2"><SetMark size={32} /><SetWordmark height={18} /></div>
        <div className="flex items-center gap-3 text-sm">
          {active && <Link className="inline-flex min-h-11 items-center hover:underline" to="/app">Workspace</Link>}
          <button className="set-btn-ghost inline-flex min-h-11 items-center gap-2" onClick={logout}><LogOut size={16} aria-hidden />Sign out</button>
        </div>
      </div>
    </header>
    <main className={width + ' pb-16 pt-7 sm:pt-11'}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 sm:mb-7">
        <h1 className="set-display text-[clamp(2rem,5vw,2.8rem)] leading-tight tracking-tight">Enterprise accounts</h1>
        {provisioningOpen && current && !adding && <button className="set-btn-primary inline-flex min-h-11 items-center gap-2 text-sm" onClick={() => setAdding(true)}>
          <Plus size={17} aria-hidden />Add company
        </button>}
      </div>
      {directory.loading && <p role="status">Loading companies…</p>}
      {directory.error && <p role="alert" className="text-sm">Couldn’t load companies. <button className="set-btn min-h-11" onClick={directory.reload}>Try again</button></p>}
      {directory.data && !current && !provisioningOpen && <p role="status">No existing company accounts.</p>}
      {directory.data && (provisioningOpen && (adding || !current) ? <div className="grid gap-4 border-t border-set-border pt-5 md:grid-cols-[16rem_minmax(0,1fr)] md:gap-12 md:pt-7">
        <p className="text-sm leading-relaxed text-set-dim">Access starts immediately. You handle invoicing separately.</p>
        <Provision domain={directory.data.domain} onSave={saved} onCancel={current ? () => setAdding(false) : undefined} />
      </div> : current && <div className="grid gap-3 border-t border-set-border pt-5 md:grid-cols-[16rem_minmax(0,1fr)] md:gap-12 md:pt-6">
        <nav aria-label="Companies" className="min-w-0">
          {accounts.length > 5 && <label className="relative mb-3 block">
            <Search size={16} aria-hidden className="absolute left-3 top-3.5 text-set-dim" />
            <input type="search" aria-label="Find a company" placeholder="Find a company" className="set-input min-h-11 pl-9"
              value={search} onChange={e => setSearch(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && filtered.length === 1) choose(filtered[0].id);
              }} />
          </label>}
          {filtered.length ? <select className="set-input min-h-11 md:hidden" aria-label="Company" value={visible ? current.id : ''}
            onChange={e => choose(e.target.value)}>
            {!visible && <option value="" disabled>Choose a company</option>}
            {filtered.map(a => <option value={a.id} key={a.id}>{a.name} · {a.invoiceRef}</option>)}
          </select> : <p role="status" className="my-3 text-sm text-set-dim">No matching companies.</p>}
          <div className="hidden md:block">
            {filtered.map(a => <button className="mb-1 block w-full rounded-lg px-3 py-3 text-left text-sm hover:bg-set-panel2 aria-[current=true]:bg-set-panel2"
              key={a.id} aria-current={current.id === a.id} onClick={() => choose(a.id)}>
              <span className="block truncate font-semibold">{a.name}</span>
              <span className="mt-1 block truncate text-xs text-set-dim">{a.invoiceRef}</span>
            </button>)}
          </div>
        </nav>
        {visible && <section className="min-w-0"><Account key={current.id} account={current} notice={notice} mail={directory.data.mail} /></section>}
      </div>)}
    </main>
  </div>;
}
