/** Preserve the body verbatim. The first line also gives the note a name
 * before the writer chooses a folder or edits its title. */
export function captureTitle(markdown: string) {
  const line = markdown
    .trim()
    .split(/\r?\n/, 1)[0]
    .replace(/^#{1,6}\s+/, '')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .trim();
  if (!line) return 'Quick note';
  const text = Array.from(line);
  return text.length <= 80 ? line : text.slice(0, 79).join('').trimEnd() + '…';
}

export type Attempt = {
  requestId: string;
  // An absent inbox means private. Null means create the shared page.
  inbox?: string | null;
  time?: string;
};
export type Capture = { text: string; attempt?: Attempt };

export function restoreCapture(key: string): Capture {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (typeof value?.text === 'string' && value.text.length <= 200000) {
      const sent = value.attempt;
      if (!sent) return { text: value.text };
      if (
        typeof sent.requestId === 'string' &&
        (sent.inbox === undefined ||
          (typeof sent.time === 'string' && (sent.inbox === null || typeof sent.inbox === 'string')))
      )
        return { text: value.text, attempt: sent };
    }
  } catch {
    /* An unavailable tab store must not prevent writing. */
  }
  return { text: '' };
}

export function storeCapture(key: string, draft?: Capture) {
  try {
    if (draft?.text) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
