import { expect, it, vi } from 'vitest';
import { DecisionQueue, type DecisionForm, type DecisionDraft } from './decisionDraft';

const initial: DecisionForm = {
  stage: 'immediate',
  items: [
    { question: 'Which shelf?', options: ['Dry', 'Cold'] },
    { question: 'How many?', options: ['One', 'Two'] },
  ],
  draft: { version: 0, choices: [null, null] },
};

it('queues the latest choices behind an earlier save and submits only the acknowledged revision', async () => {
  const writes: DecisionDraft[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queue = new DecisionQueue(
    initial,
    async ({ draft, stage }) => {
      expect(stage).toBe('immediate');
      writes.push(draft);
      if (writes.length === 1) await gate;
      return { draft: { ...draft, version: draft.version + 1 } };
    },
    () => {},
  );

  const saving = queue.pick(0, 1);
  await queue.pick(1, 0);
  await queue.pick(0, 0);
  expect(queue.read().choices).toEqual([0, 0]);
  expect(queue.submission()).toBeUndefined();
  expect(writes.length).toBe(1);
  release();
  await saving;
  expect(writes).toEqual([
    { version: 0, choices: [1, null] },
    { version: 1, choices: [0, 0] },
  ]);
  expect(queue.submission()).toEqual({ stage: 'immediate', answers: [0, 0], draftVersion: 2 });
  expect(initial.draft?.choices).toEqual([null, null]);
});

it('retries an interrupted save with its original base and keeps invalid receipts out of the score', async () => {
  const form = { ...initial, draft: { version: 4, choices: [1, null] } };
  const writes: DecisionDraft[] = [];
  const queue = new DecisionQueue(
    form,
    async ({ draft }) => {
      writes.push(draft);
      if (writes.length === 1) throw new TypeError('Offline');
      return { draft: { version: 5, choices: writes.length === 2 ? [0, 0] : draft.choices } };
    },
    () => {},
  );

  expect(queue.read().state).toBe('restored');
  await queue.pick(1, 1);
  expect(queue.read().state).toBe('failed');
  expect(queue.submission()).toBeUndefined();
  await queue.flush();
  expect(queue.read().state).toBe('failed');
  expect(queue.submission()).toBeUndefined();
  await queue.flush();
  expect(writes).toEqual(Array(3).fill({ version: 4, choices: [1, 1] }));
  expect(queue.submission()).toEqual({ stage: 'immediate', answers: [1, 1], draftVersion: 5 });
});

it.each([401, 403, 404, 409])('requires a fresh read after a %i response, even on retry', async (status) => {
  const write = vi.fn(async () => {
    throw { status };
  });
  const queue = new DecisionQueue(initial, write, () => {});
  await queue.pick(0, 1);
  await queue.pick(1, 1);
  await queue.flush();
  expect(write).toHaveBeenCalledTimes(1);
  expect(queue.read().state).toBe('conflict');
  expect(queue.submission()).toBeUndefined();
});

it('still supports earlier assignment forms with no draft API', async () => {
  const write = vi.fn();
  const queue = new DecisionQueue({ ...initial, draft: undefined }, write, () => {});
  await queue.pick(0, 1);
  expect(queue.submission()).toBeUndefined();
  await queue.pick(1, 0);
  expect(queue.submission()).toEqual({ stage: 'immediate', answers: [1, 0] });
  expect(write).not.toHaveBeenCalled();
});
