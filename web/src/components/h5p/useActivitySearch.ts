import { useEffect, useState } from 'react';
import { useApiResource } from '../../lib/useApiResource';
import type { ActivityList } from './api';

export function useSearchPending(search: string) {
  const [settled, setSettled] = useState(search);
  useEffect(() => {
    if (search === settled) return;
    const timer = setTimeout(() => setSettled(search), 180);
    return () => clearTimeout(timer);
  }, [search, settled]);

  return !!search && settled !== search;
}

export function useActivitySearch(spaceId: string, enabled: boolean, search: string, filter = 'all', offset = 0) {
  const waiting = useSearchPending(search);
  const archived = filter === 'archived';
  const query = new URLSearchParams({ search, status: archived ? 'all' : filter, archived: String(archived), offset: String(offset) });
  const result = useApiResource<ActivityList>(enabled && !waiting ? `/spaces/${spaceId}/h5p/activities?${query}` : null);
  return { ...result, loading: enabled && (waiting || result.loading) };
}
