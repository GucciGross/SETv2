import { useCallback, useState } from 'react';

// A separate key for each person, workspace and editor. Closing the tab
// ends recovery. Restoring text must never send an operation on its own.
export function useTabDraft<T>(key: string) {
  const [initial] = useState(() => {
    try {
      const raw = sessionStorage.getItem(key);
      return { draft: raw ? (JSON.parse(raw) as T) : undefined, failed: false };
    } catch {
      return { draft: undefined, failed: true };
    }
  });
  const [failed, warn] = useState(initial.failed);
  const store = useCallback(
    (value?: T) => {
      try {
        if (value) sessionStorage.setItem(key, JSON.stringify(value));
        else sessionStorage.removeItem(key);
        warn(false);
      } catch {
        warn(true);
      }
    },
    [key],
  );
  return { initial: initial.draft, store, failed };
}
