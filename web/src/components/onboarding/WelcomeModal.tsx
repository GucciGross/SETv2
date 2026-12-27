import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, BookOpen, ChevronRight, HardDrive, MessageCircle, Plug, Send } from 'lucide-react';
import { api } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import { useApp, type Space, type User } from '../../stores/app';
import { startTour } from '../../lib/tour';
import { toast } from '../Toast';
import QuickGuide from './QuickGuide';
import { setGuideGoal } from './GuideSteps';
import { guideGoals, type GuideGoal } from '../../lib/guideGoals';
import CodexSettings from '../copilot/CodexSettings';
import LocalSetup from './LocalSetup';
import StarterShelf, { type StarterChoice } from './StarterShelf';
import { canPreviewStarter } from './StarterTaskLink';

type Step = 'guide' | 'starter' | 'choose' | 'chatgpt' | 'local';
interface Props { user: User; space: Space; starterFrom?: 'home' | 'tasks'; onDone: () => void }

export default function WelcomeModal({ user, space, starterFrom, onDone }: Props) {
  const { id: spaceId, role } = space;
  const navigate = useNavigate();
  const canEdit = role === 'owner' || role === 'editor';
  const offerStarter = canPreviewStarter(user, space);
  const fromTasks = starterFrom === 'tasks';
  const [step, setStep] = useState<Step>(starterFrom && offerStarter ? 'starter' : 'guide');
  const [guided, setGuided] = useState(true);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<'starter' | 'welcome'>();
  const retry = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<{ destination?: string; starter?: StarterChoice }>({});
  const goal = useRef<GuideGoal['id']>();
  const codexBack = useRef<HTMLButtonElement>(null);
  // Only read deployment metadata until someone asks to connect an account.
  const codex = useApiResource<{ available: boolean; deploymentMode: string }>(step === 'choose' ? '/codex/capabilities' : null);
  const personal = codex.data?.available && codex.data.deploymentMode === 'self-hosted';

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.scrollTop = 0;
    el.querySelector('h2')?.focus({ preventScroll: true });
  }, [step]);

  useLayoutEffect(() => {
    if (failed) retry.current?.focus();
  }, [failed]);

  function leave(destination?: string) {
    if (destination && !fromTasks) setGuideGoal(user.id, spaceId, goal.current);
    if (destination === 'tour') {
      // Close the native dialog before the spotlight takes keyboard focus.
      flushSync(onDone);
      const result = startTour();
      if (!result.started) toast('Couldn’t start the tour. Open Quick guide to try again.', 'error');
      return;
    }
    onDone();
    if (destination) navigate('/app/space/' + spaceId + destination);
  }

  async function finish(destination?: string, starter?: StarterChoice) {
    if (saving) return;
    if (!starter && user.onboarding?.welcomed) return leave(destination);
    setSaving(true);
    setFailed(undefined);
    pending.current = { destination, starter };
    const current = () => useApp.getState().user?.id === user.id && useApp.getState().currentSpaceId === spaceId;
    try {
      if (starter) {
        const { pageId, seeded } = await api.post<{ pageId?: string; seeded: boolean }>(
          `/spaces/${spaceId}/onboarding/seed`, starter);
        if (!current()) return;
        destination = !pageId ? '/pages' : fromTasks ? '/tasks' : '/page/' + pageId;
        // A failed preference save must not retry the content write.
        pending.current = { destination };
        if (!pageId) toast('Starter pages were added earlier. Open them from Pages.');
        const app = useApp.getState();
        if (!fromTasks && (seeded || pageId)) app.setShellMode(['study', 'personal'].includes(starter.persona) ? 'simple' : 'studio');
        void app.loadPages(spaceId).catch(() => {});
        window.dispatchEvent(new Event('set:space-meta-changed'));
        if (user.onboarding?.welcomed) {
          // A replay already has a saved welcome choice. Keep this a single write.
          useApp.setState(s => {
            const state = s.user!.onboarding;
            const seededSpaces = [...new Set([...(state?.seededSpaces ?? []), spaceId])];
            return { user: { ...s.user!, onboarding: { ...state, ...(seeded && { persona: starter.persona }), seededSpaces } } };
          });
          return leave(destination);
        }
      }
      const result = await api.put<{ onboarding: User['onboarding'] }>('/users/onboarding', { welcomed: true });
      if (!current()) return;
      useApp.setState(s => ({ user: { ...s.user!, onboarding: { ...s.user?.onboarding, ...result.onboarding, welcomed: true } } }));
      leave(destination);
    } catch {
      setFailed(pending.current.starter ? 'starter' : 'welcome');
    } finally {
      setSaving(false);
    }
  }

  const back = () => starterFrom && step === 'starter' ? onDone() : setStep(step === 'starter' || step === 'choose' ? 'guide' : 'choose');
  const heading = 'set-display text-[1.75rem] sm:text-[2rem] focus:outline-none';
  const choice = 'group flex w-full items-center gap-3 rounded-xl border border-set-border p-3.5 text-left motion-safe:transition-colors hover:border-set-accent/70 hover:bg-set-panel2/60';
  const options = [
    ...guideGoals(space, false).filter(g => g.id === 'assign' || g.id === 'agent').map(g => ({
      icon: g.id === 'assign' ? Send : Plug, name: g.label,
      detail: g.id === 'assign' ? 'Built-in tasks run without a model.' : 'Codex CLI, Claude Code or another MCP app.',
      action: () => { goal.current = guided ? g.id : undefined; void finish(g.steps[0].to); },
    })),
    ...(personal ? [{ icon: MessageCircle, name: 'Sign in with ChatGPT', detail: 'Use Codex in SET Copilot.', action: () => setStep('chatgpt') }] : []),
    ...(canEdit ? [{ icon: HardDrive, name: 'Use a local model', detail: role === 'owner'
      ? 'Search, practice games or workspace chat.'
      : 'Workspace chat with Ollama or LM Studio.', action: () => setStep('local') }] : []),
    { icon: BookOpen, name: 'Continue without AI', detail: 'Set up AI later in Settings.', action: () => void finish() },
  ];

  return <dialog ref={dialog} aria-labelledby={step === 'chatgpt' ? 'personal-codex-heading' : 'welcome-heading'}
    className="set-onboarding set-card m-auto w-[min(34rem,calc(100%-1.5rem))] max-h-[calc(100dvh-1.5rem)] max-w-none overflow-y-auto overscroll-contain p-0 text-left text-set-text backdrop:bg-black/60"
    onKeyDown={e => e.stopPropagation()}
    onCancel={e => {
      e.preventDefault();
      if (saving || failed) return;
      if (step === 'guide') void finish();
      else if (step === 'chatgpt') codexBack.current?.click();
      else back();
    }}>
    <div className="p-4 sm:p-7">
      <fieldset key={step} disabled={saving || !!failed} className="set-onboarding-step min-w-0">
        {step === 'guide' && <QuickGuide user={user} space={space} guided={guided} setGuided={setGuided}
          onSetup={() => setStep('choose')} onStarter={offerStarter ? () => setStep('starter') : undefined}
          onFinish={(destination, id) => { goal.current = id; void finish(destination); }} />}
        {(step === 'local' || step === 'choose' || step === 'starter') && (
          <button type="button" onClick={back} className="-mt-2 mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-set-dim hover:text-set-text">
            <ArrowLeft size={16} /> Back
          </button>
        )}
        {step === 'starter' && <StarterShelf space={space} fromTasks={fromTasks} onAdd={choice => void finish(undefined, choice)} />}
        {step === 'choose' && <>
          <h2 id="welcome-heading" tabIndex={-1} className={heading}>AI setup</h2>
          <div className="mt-4 space-y-2.5">
            {options.map(({ icon: Icon, name, detail, action }, index) => (
              <button key={name} type="button" aria-label={name} aria-describedby={'welcome-option-' + index} onClick={action} className={choice}>
                <Icon size={21} className="shrink-0 text-set-accent" />
                <span className="flex-1">
                  <span className="block text-[15px] font-semibold">{name}</span>
                  <span id={'welcome-option-' + index} className="mt-1 block text-[13px] leading-snug text-set-dim">{detail}</span>
                </span>
                <ChevronRight size={17} className="shrink-0 text-set-dim group-hover:text-set-text" />
              </button>
            ))}
            {codex.loading && <p role="status" className="text-sm text-set-dim">Checking ChatGPT availability…</p>}
            {codex.error && <button type="button" className="set-btn min-h-11" onClick={codex.reload}>Retry ChatGPT availability check</button>}
          </div>
        </>}
        {step === 'chatgpt' && <CodexSettings onboarding={{ back, backRef: codexBack, done: () => void finish() }} />}
        {step === 'local' && canEdit && <>
          <h2 id="welcome-heading" tabIndex={-1} className={heading}>Use a local model</h2>
          <div className="mt-5"><LocalSetup spaceId={spaceId} onDone={() => void finish()} /></div>
        </>}
      </fieldset>
      {saving && <p role="status" className="mt-3 text-sm text-set-dim">Saving your setup…</p>}
      {failed && <div className="mt-4 space-y-2">
        <p role="alert" className="text-sm text-set-err">{failed === 'starter' ? 'Couldn’t confirm the save. Try again to open the same set.' : step === 'starter' ? 'Your pages are saved. Couldn’t save your setup.' : 'Couldn’t save your setup. Your connections haven’t been reset.'}</p>
        <div className="flex flex-wrap gap-2">
          <button ref={retry} type="button" className="set-btn-primary min-h-11" onClick={() => void finish(pending.current.destination, pending.current.starter)}>Try again</button>
          {failed === 'welcome' && <button type="button" className="set-btn min-h-11" onClick={() => leave(pending.current.destination)}>Continue for now</button>}
          {failed === 'starter' && <button type="button" className="set-btn min-h-11" onClick={() => { setFailed(undefined); back(); }}>{starterFrom ? 'Close' : 'Back to guide'}</button>}
        </div>
      </div>}
    </div>
  </dialog>;
}
