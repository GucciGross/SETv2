import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, Circle } from 'lucide-react';
import { api } from '../../lib/api';
import { startTour } from '../../lib/tour';
import { openGuide } from './QuickGuide';
import { useApiResource } from '../../lib/useApiResource';
import { useApp } from '../../stores/app';

const steps = [
  { id: 'page', label: 'Create a page', hint: 'Choose New page in Pages.', to: 'pages' },
  { id: 'link', label: 'Link two pages', hint: 'Open a page and type [[ to choose another.', to: 'pages' },
  { id: 'invite', label: 'Invite a teammate', hint: 'Add people in Members.', to: 'settings?tab=members' },
];

interface Progress {
  checklist?: { id: string; done: boolean }[];
  onboarding?: { checklistHidden?: boolean };
}

export default function Checklist({ spaceId, role, expanded = false }: { spaceId: string; role?: string; expanded?: boolean }) {
  const user = useApp(s => s.user);
  const enabled = !!user && !user.onboarding?.checklistHidden && (role === 'owner' || role === 'editor');
  const { data, loading, reload } = useApiResource<Progress>(enabled ? `/users/onboarding?spaceId=${spaceId}` : null);
  // Match the Members tab. Private preview limits invitations to owners who are site admins.
  const checkPreview = enabled && role === 'owner' && !user?.isSiteAdmin;
  const meta = useApiResource<{ privatePreview?: boolean }>(checkPreview ? '/meta' : null);
  const canInvite = role === 'owner' && (!checkPreview || (meta.data && !meta.data.privatePreview));
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const replay = useRef<HTMLButtonElement>(null);

  const items = data?.onboarding?.checklistHidden ? [] : steps.flatMap(step => {
    if (step.id === 'invite' && !canInvite) return [];
    const done = data?.checklist?.find(item => item.id === step.id)?.done;
    return typeof done === 'boolean' ? [{ ...step, done }] : [];
  });
  const done = items.filter(step => step.done).length;
  useEffect(() => {
    if (!items.length || loading) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) reload();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [items.length, loading, reload]);

  async function dismiss() {
    if (!user || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await api.put('/users/onboarding', { checklistHidden: true });
      useApp.setState(s => s.user?.id === user.id
        ? { user: { ...s.user, onboarding: { ...s.user.onboarding, checklistHidden: true } } }
        : s);
      requestAnimationFrame(() => replay.current?.focus());
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const actions = <div className="flex flex-wrap items-center gap-x-4 text-xs text-set-dim">
    <button type="button" ref={replay} onClick={() => startTour()} className="min-h-11 hover:text-set-text hover:underline">
      Replay the tour
    </button>
    <button type="button" onClick={openGuide}
      className="min-h-11 hover:text-set-text hover:underline">
      Review setup
    </button>
  </div>;

  if ((!data && loading) || meta.loading) return null;
  if (!items.length) return <div data-tour="checklist">{actions}</div>;

  return <details data-tour="checklist" className="group" open={expanded}>
    <summary className="flex min-h-11 cursor-pointer list-none select-none items-center gap-2 text-sm">
      <span className="font-medium">Getting started</span>
      <span aria-hidden className="ml-auto h-1 w-16 overflow-hidden rounded-full bg-set-panel2">
        <span className="block h-full bg-set-accent motion-safe:transition-[clip-path] motion-safe:duration-200"
          style={{ clipPath: `inset(0 ${100 * (1 - done / items.length)}% 0 0 round 9px)` }} />
      </span>
      <span className="text-xs tabular-nums text-set-dim">{done} of {items.length}</span>
      <ChevronDown size={14} aria-hidden className="text-set-dim motion-safe:transition-transform group-open:rotate-180" />
    </summary>
    <ul className="divide-y divide-set-border border-y border-set-border text-sm">
      {items.map(item => <li key={item.id}>
        {item.done ? <div className="flex min-h-11 items-center gap-2 text-set-dim">
          <Check size={16} aria-hidden className="text-set-ok" />
          {item.label}<span className="sr-only"> completed</span>
        </div> : <Link to={`/app/space/${spaceId}/${item.to}`} className="flex min-h-11 items-start gap-2 py-2 hover:text-set-accent">
          <Circle size={16} aria-hidden className="mt-0.5 shrink-0 text-set-dim" />
          <span>{item.label}<span className="block text-xs text-set-dim">{item.hint}</span></span>
        </Link>}
      </li>)}
    </ul>
    <div className="flex flex-wrap items-center justify-between gap-x-4">
      {actions}
      <button type="button" aria-label="Dismiss setup checklist" onClick={dismiss} disabled={saving}
        className="min-h-11 text-xs text-set-dim hover:text-set-text hover:underline disabled:opacity-60">
        {saving ? 'Hiding…' : 'Dismiss'}
      </button>
    </div>
    {failed && <p role="alert" className="text-xs text-set-err">Couldn’t hide the checklist. Try again.</p>}
  </details>;
}
