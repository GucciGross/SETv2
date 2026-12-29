import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { useApp } from '../../stores/app';
import { detectCliques, type CliqueResult } from './cliques';
import type { GraphData, GraphNode } from './types';

/**
 * Loads a space's graph (nodes = pages, edges = wiki-links) and keeps it live:
 * the store reloads its page list on page create/delete/remote-update events,
 * and any change there triggers a debounced graph refetch.
 */
export function useGraphData(spaceId: string | undefined) {
  const [data, setData] = useState<GraphData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const pages = useApp((s) => s.pages);
  const debounce = useRef<number | undefined>(undefined);
  const request = useRef<AbortController>();

  const load = useCallback(async () => {
    if (!spaceId) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current=controller;
    try {
      const r = await api.get<{ nodes: GraphNode[]; edges: { source: string; target: string }[] }>(
        `/spaces/${spaceId}/graph`,controller.signal
      );
      if(controller.signal.aborted) return;
      const deg: Record<string, number> = {};
      for (const e of r.edges) {
        deg[e.source] = (deg[e.source] ?? 0) + 1;
        deg[e.target] = (deg[e.target] ?? 0) + 1;
      }
      for (const n of r.nodes) n.deg = deg[n.id] ?? 0;
      setData({ nodes: r.nodes, edges: r.edges });
      setError(null);
    } catch (err) {
      if(controller.signal.aborted) return;
      if(err instanceof ApiError && [401,403,404].includes(err.status)) setData(null);
      setError(err instanceof Error ? err.message : 'Failed to load graph');
    } finally {
      if(!controller.signal.aborted) setLoading(false);
    }
  }, [spaceId]);

  // initial load + manual refresh
  useEffect(() => {
    setLoading(true);
    load();
    return ()=>request.current?.abort();
  }, [load, tick]);

  // stay in sync with page create/delete/remote edits (debounced)
  useEffect(() => {
    if (tick === 0 && !data) return; // initial load handles itself
    window.clearTimeout(debounce.current);
    debounce.current = window.setTimeout(load, 600);
    return () => window.clearTimeout(debounce.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const cliques = useMemo<CliqueResult | null>(() => (data ? detectCliques(data) : null), [data]);

  return { data, error, loading, refresh, cliques };
}
