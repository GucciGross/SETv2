import { useLayoutEffect } from 'react';
import { create } from 'zustand';

type Shortcut = { userId: string; spaceId: string; label: string; url: string };

// The Dashboard already has the authorized schedule and resolved recent links.
// Share one link with the welcome menu only while that dashboard is mounted.
export const useHomeShortcut = create<{ link: Shortcut | null }>(() => ({ link: null }));

export function useOfferShortcut(userId: string, spaceId: string, label?: string, url?: string) {
  useLayoutEffect(() => {
    if (!label || !url) return;
    const link = { userId, spaceId, label, url };
    useHomeShortcut.setState({ link });
    return () => {
      if (useHomeShortcut.getState().link === link) useHomeShortcut.setState({ link: null });
    };
  }, [userId, spaceId, label, url]);
}
