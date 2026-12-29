import type { Stage } from './learningCalendar';

export interface DecisionDraft {
  version: number;
  choices: (number | null)[];
}
export interface DecisionForm {
  stage: Stage;
  focused?: boolean;
  items: { question: string; options: string[] }[];
  draft?: DecisionDraft;
}
type Write = (input: { stage: Stage; draft: DecisionDraft }) => Promise<{ draft: DecisionDraft }>;
export type DraftState = 'initial' | 'restored' | 'saving' | 'saved' | 'failed' | 'conflict';
export const draftMessage: Record<DraftState, string> = {
  initial: '',
  restored: 'Saved choices restored. Review before submitting.',
  saving: 'Saving draft…',
  saved: 'Draft saved',
  failed: 'Draft not saved. Reconnect and retry.',
  conflict: 'The assignment or saved choices changed. Reopen the check to review them.',
};

// The only queued operation is saving an unsubmitted draft. In particular,
// reconnects and retries can never submit an answer or acknowledge a lesson.
export class DecisionQueue {
  private saved: DecisionDraft;
  private desired: (number | null)[];
  private state: DraftState;
  private active = false;
  constructor(
    private form: DecisionForm,
    private write: Write,
    private notify: () => void,
  ) {
    this.saved = form.draft ?? { version: 0, choices: form.items.map(() => null) };
    this.desired = this.saved.choices;
    this.state = this.saved.version ? 'restored' : 'initial';
  }
  read() {
    return {
      choices: this.desired,
      state: this.state,
      version: this.saved.version,
      complete: this.desired.every((n) => n !== null) && !['saving', 'failed', 'conflict'].includes(this.state),
    };
  }
  pick(index: number, value: number) {
    if (!this.form.items[index]?.options[value] || this.state === 'conflict') return;
    this.desired = this.desired.map((n, i) => (index === i ? value : n));
    return this.flush();
  }
  async flush() {
    if (!this.form.draft || this.active || this.state === 'conflict') {
      this.notify();
      return;
    }
    this.active = true;
    this.state = 'saving';
    this.notify();
    try {
      while (this.saved.choices !== this.desired) {
        const choices = this.desired;
        const { draft } = await this.write({
          stage: this.form.stage,
          draft: { version: this.saved.version, choices },
        });
        if (
          !draft ||
          !Number.isInteger(draft.version) ||
          draft.version < this.saved.version ||
          JSON.stringify(draft.choices) !== JSON.stringify(choices)
        )
          throw Error('Unexpected draft receipt.');
        this.saved = { version: draft.version, choices };
      }
      this.state = 'saved';
    } catch (e) {
      this.state = [401, 403, 404, 409].includes((e as { status: number })?.status) ? 'conflict' : 'failed';
    } finally {
      this.active = false;
      this.notify();
    }
  }
  submission() {
    if (!this.read().complete) return;
    return {
      stage: this.form.stage,
      answers: this.desired as number[],
      ...(this.form.draft && { draftVersion: this.saved.version }),
    };
  }
}
