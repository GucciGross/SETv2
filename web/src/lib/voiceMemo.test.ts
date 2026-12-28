import { expect, it } from 'vitest';
import { memoUpload, openMemo, memoAccept, memoSelection, reviewTasks } from './voiceMemo';

it('never preselects a correction or an inferred SOP change', () => {
  const tasks = [
    { text: 'Create a page called Rota.', action: { kind: 'page' as const, title: 'Rota', available: true } },
    { text: 'Update the Gate SOP. Check the radio.', action: { kind: 'update_sop' as const, title: 'Gate SOP', available: true, reviewOnly: true } },
  ];
  const clear = reviewTasks({ tasks, skipped: 0 });
  expect(memoSelection(clear).actions).toEqual([{ kind: 'page', taskIndex: 0 }]);
  const corrected = reviewTasks({ tasks, skipped: 0, correctionLine: 3 });
  expect(memoSelection(corrected).tasks).toEqual([]);
  expect(memoSelection(corrected.map(t => ({ ...t, selected: true }))).actions).toEqual([]);
});

it('matches action links to the remaining requests after exclusions and task-only choices', () => {
  const action = { kind: 'course' as const, title: 'Map reading', available: true };
  const selected = memoSelection([
    { selected: false, text: 'Missing', action, run: true },
    { selected: true, text: ' Check the route. ' },
    { selected: true, text: 'Draft a course on Map reading.', action, run: true },
    { selected: true, text: 'Keep this as a task.', action, run: false },
    { selected: true, text: 'No Learning Paths.', action: { ...action, available: false }, run: true },
  ]);
  expect(selected.actions).toEqual([{ kind: 'course', taskIndex: 1 }]);
  expect(selected.titles[1]).toBe('Map reading');
  expect(selected.tasks[0]).toBe('Check the route.');
});

it('leaves documents alone and opens recordings or subtitle files as memos', async () => {
  for (const ext of ['md', 'txt', 'pdf']) expect(memoUpload(new File(['text'], 'note.' + ext))).toBe(false);
  for (const ext of ['M4A', 'mp3', 'wav', 'ogg', 'aac', 'flac', 'opus', 'webm', 'mp4']) {
    const file = new File(['audio'], 'Handover.' + ext);
    expect(memoUpload(file)).toBe(true);
    expect(memoAccept).toContain('.' + ext.toLowerCase());
    expect((await openMemo(file)).audio).toBe(file);
  }
  for (const ext of ['srt', 'vtt']) {
    const file = new File(['Please check the map.\r\nNext item.'], 'PLAUD_desk.' + ext);
    expect(memoUpload(file)).toBe(true);
    expect(await openMemo(file)).toEqual({ title: 'PLAUD_desk', transcript: 'Please check the map.\nNext item.', origin: 'plaud', audio: undefined });
  }
});

it('rejects incomplete, binary and oversized input before any upload', async () => {
  await expect(openMemo(new File([], 'empty.m4a'))).rejects.toThrow('empty');
  await expect(openMemo(new File(['\0hello'], 'audio.txt'))).rejects.toThrow('UTF-8');
  await expect(openMemo(new File(['x'.repeat(300001)], 'notes.txt'))).rejects.toThrow('300,000');
  await expect(openMemo(new File(['binary'], 'letter.doc'))).rejects.toThrow('Choose an audio recording');
  await expect(openMemo({ name: 'recording.m4a', size: 104857601 } as File)).rejects.toThrow('100 MB');
});
