import { expect, it } from 'vitest';
import { memoUpload, openMemo, memoAccept } from './voiceMemo';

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
