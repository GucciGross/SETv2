import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, BookOpen, Brain, Check, ChevronRight, GraduationCap, HardDrive, MessageCircle, Plug, Send, Users, Wrench } from 'lucide-react';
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

const starters = [
  { id: 'personal', icon: Brain, title: 'Personal knowledge', detail: 'Notes, reading and projects' },
  { id: 'team', icon: Users, title: 'Team onboarding', detail: 'Guides and onboarding plans' },
  { id: 'study', icon: GraduationCap, title: 'Study & research', detail: 'Notebook and sample reading' },
  { id: 'builder', icon: Wrench, title: 'Engineering', detail: 'Runbooks and technical docs' },
] as const;
type Starter = typeof starters[number]['id'];
type Step = 'guide' | 'starter' | 'choose' | 'chatgpt' | 'local';
interface Props { user: User; space: Space; onDone: () => void }

export default function WelcomeModal({ user, space, onDone }: Props) {
  const { id: spaceId, role } = space;
  const navigate = useNavigate();
  const canEdit = role === 'owner' || role === 'editor';
  const offerStarter = canEdit && !user.onboarding?.seededSpaces?.includes(spaceId);
  const [step, setStep] = useState<Step>('guide');
  const [guided, setGuided] = useState(true);
  const [picked, setPicked] = useState<Starter>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<'starter' | 'welcome'>();
  const seeded = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<string>();
  const goal = useRef<GuideGoal['id']>();
  const codexBack = useRef<HTMLButtonElement>(null);
  // Only read deployment metadata until someone asks to connect an account.
  const codex = useApiResource<{ available: boolean; deploymentMode: string }>(step === 'guide' ? null : '/codex/capabilities');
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

  function leave(destination?: string) {
    if (destination) setGuideGoal(user.id, spaceId, goal.current);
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

  async function finish(starter: Starter | null | undefined = picked, destination?: string) {
    if (saving) return;
    // Replaying or dismissing the guide never seeds content or resets preferences.
    if (!starter && user.onboarding?.welcomed) return leave(destination);
    pending.current = destination;
    setSaving(true);
    setFailed(undefined);
    const current = () => useApp.getState().user?.id === user.id && useApp.getState().currentSpaceId === spaceId;
    try {
      if (starter && canEdit && !seeded.current) {
        await api.post(`/spaces/${spaceId}/onboarding/seed`, { persona: starter });
        seeded.current = true;
        if (!current()) return;
        useApp.getState().setShellMode(starter === 'study' || starter === 'personal' ? 'simple' : 'studio');
        void useApp.getState().loadPages(spaceId).catch(() => {});
        window.dispatchEvent(new Event('set:space-meta-changed'));
      }
      const patch = { welcomed: true, ...(starter && canEdit ? { persona: starter } : {}) };
      const result = await api.put<{ onboarding: User['onboarding'] }>('/users/onboarding', patch);
      if (!current()) return;
      useApp.setState(s => ({ user: { ...s.user!, onboarding: { ...s.user?.onboarding, ...result.onboarding, ...patch } } }));
      leave(destination);
    } catch {
      setFailed(starter && !seeded.current ? 'starter' : 'welcome');
    } finally {
      setSaving(false);
    }
  }

  const skipStarter = () => { setPicked(undefined); setStep('choose'); };
  const back = () => {
    if (step === 'starter' || (step === 'choose' && !offerStarter)) {
      setPicked(undefined);
      setStep('guide');
    } else setStep(step === 'choose' ? 'starter' : 'choose');
  };
  const heading = 'set-display text-[1.75rem] sm:text-[2rem] focus:outline-none';
  const choice = 'group flex w-full items-center gap-3 rounded-xl border border-set-border p-3.5 text-left motion-safe:transition-colors hover:border-set-accent/70 hover:bg-set-panel2/60';
  const options = [
    ...guideGoals(space, false).filter(g => g.id === 'assign' || g.id === 'agent').map(g => ({
      icon: g.id === 'assign' ? Send : Plug, name: g.label,
      detail: g.id === 'assign' ? 'Built-in tasks run without a model.' : 'Codex CLI, Claude Code or another MCP app.',
      action: () => { goal.current = guided ? g.id : undefined; void finish(picked, g.steps[0].to); },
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
      if (step === 'guide') void finish(null);
      else if (step === 'chatgpt') codexBack.current?.click();
      else back();
    }}>
    <div className="p-4 sm:p-7">
      <fieldset key={step} disabled={saving || !!failed} className="set-onboarding-step min-w-0">
        {step === 'guide' && <QuickGuide user={user} space={space} guided={guided} setGuided={setGuided}
          onSetup={() => setStep(offerStarter ? 'starter' : 'choose')}
          onFinish={(destination, id) => { goal.current = id; void finish(null, destination); }} />}
        {(step === 'local' || step === 'choose' || step === 'starter') && (
          <button type="button" onClick={back} className="-mt-2 mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-set-dim hover:text-set-text">
            <ArrowLeft size={16} /> Back
          </button>
        )}
        {step === 'starter' && <>
          <div className="mb-5 flex items-center gap-3">
            <div>
              <h2 id="welcome-heading" tabIndex={-1} className={heading}>Starter pages</h2>
              <p className="mt-1 text-sm text-set-dim">Everyone in <strong>{space.name}</strong> can see these pages once you finish setup.</p>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 sm:gap-3">
            {starters.map(({ id, title, icon: Icon, detail }) => (
              <button key={id} type="button" aria-pressed={picked === id} onClick={() => setPicked(id)}
                className="relative flex min-h-16 items-center gap-3 rounded-xl border border-set-border p-3 text-left hover:border-set-accent/60 aria-pressed:border-set-accent sm:flex-col sm:items-start sm:p-4">
                <span aria-hidden="true" className="absolute inset-0 rounded-[inherit] bg-set-accent/10 motion-safe:transition-[clip-path] motion-safe:duration-200 motion-safe:ease-out"
                  style={{ clipPath: picked === id ? 'inset(0 0 0 0)' : 'inset(0 100% 0 0)' }} />
                <Icon size={20} className="relative shrink-0 text-set-accent" />
                <span className="relative">
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-set-dim">{detail}</span>
                </span>
                {picked === id && <Check size={16} className="ml-auto shrink-0 text-set-accent sm:absolute sm:right-4 sm:top-4" />}
              </button>
            ))}
          </div>
          <div className="mt-5 flex flex-col-reverse items-stretch justify-between gap-2 sm:flex-row">
            <button type="button" className="set-btn-ghost min-h-11" onClick={skipStarter}>Skip starter pages</button>
            <button type="button" className="set-btn-primary inline-flex min-h-11 items-center justify-center gap-2" disabled={!picked} onClick={() => setStep('choose')}>
              Continue <ArrowRight size={16} />
            </button>
          </div>
        </>}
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
        <p role="alert" className="text-sm text-set-err">{failed === 'starter' ? 'Couldn’t confirm your starter pages.' : 'Couldn’t save your setup.'} Your connections haven’t been reset.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="set-btn-primary min-h-11" onClick={() => void finish(picked, pending.current)}>Try again</button>
          {failed === 'welcome' && <button type="button" className="set-btn min-h-11" onClick={() => leave(pending.current)}>Continue for now</button>}
          {failed === 'starter' && <button type="button" className="set-btn min-h-11" onClick={() => { setPicked(undefined); void finish(null, pending.current); }}>Skip starter pages</button>}
        </div>
      </div>}
    </div>
  </dialog>;
}
