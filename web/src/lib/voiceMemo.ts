const audio = ['aac', 'flac', 'm4a', 'mp3', 'mp4', 'ogg', 'opus', 'wav', 'webm'];
const captions = ['srt', 'vtt'];
const text = ['txt', 'md', 'markdown', ...captions];
const suffix = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();
export const memoAccept = [...audio, ...text].map(ext => '.' + ext).join(',');
export const memoUpload = (file: File) => file.type.startsWith('audio/') ||
  [...audio, ...captions].includes(suffix(file.name));
export const memoOrigin = { plaud: 'PLAUD', voice_memos: 'Apple Voice Memos', audio: 'Audio', transcript: 'Transcript' };
export type MemoOrigin = keyof typeof memoOrigin;
export type MemoTask = { text: string; line?: number; selected: boolean };
export type MemoPreview = { tasks: { text: string; line: number }[]; skipped: number };
export type MemoReceipt = { notebookId: string; sourceId: string; pageId: string | null; repeated: boolean; taskCount: number };

export async function openMemo(file: File) {
  const ext = suffix(file.name);
  if (!file.size) throw new Error('This file is empty. Choose another file.');
  let transcript = '';
  if (text.includes(ext)) {
    if (file.size > 1200000) throw new Error('Choose a transcript under 300,000 characters.');
    const value = await file.text();
    if (!value.trim() || value.includes('\0') || value.includes('\uFFFD'))
      throw new Error('Choose a UTF-8 text file or paste the transcript.');
    transcript = value.replace(/\r\n?/g, '\n').trim();
    if (transcript.length > 300000) throw new Error('Choose a transcript under 300,000 characters.');
  } else if (!audio.includes(ext)) {
    throw new Error('Choose an audio recording, TXT, Markdown, SRT or VTT file.');
  } else if (file.size > 100 * 1024 * 1024) {
    throw new Error('Choose a recording under 100 MB.');
  }
  const title = file.name.replace(/\.[^.]+$/, '').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').trim().slice(0, 180);
  const origin: MemoOrigin = /\bplaud\b/i.test(title.replaceAll('_', ' ')) ? 'plaud' : transcript ? 'transcript' : 'audio';
  return { title, transcript, origin, audio: transcript ? undefined : file };
}
