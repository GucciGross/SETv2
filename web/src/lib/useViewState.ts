import { useEffect, useState } from 'react';
import { useApp, type User } from '../stores/app';

// A session ends when its user object is released. Search text and filter
// values stay out of storage, links, access logs and other workspaces.
// Wrap the calling view with a key containing both member and workspace.
export function createViewState<T>(empty: () => T) {
  const views = new WeakMap<User, Map<string, T>>();
  return function useViewState(space: string) {
    const user = useApp((s) => s.user);
    const state = useState<T>(() => (user ? (views.get(user)?.get(space) ?? empty()) : empty()));
    const [value] = state;
    useEffect(() => {
      if (!user) return;
      const bySpace = views.get(user) ?? new Map<string, T>();
      bySpace.set(space, value);
      views.set(user, bySpace);
    }, [user, space, value]);
    return state;
  };
}
