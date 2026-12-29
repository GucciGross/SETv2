import type { SimulationNodeDatum } from 'd3-force';

/** Knowledge graph: one node per page, one edge per resolved [[wiki-link]]. */
export interface GraphNode extends SimulationNodeDatum {
  id: string;
  title: string;
  icon: string | null;
  is_daily?: boolean;
  /** Last edit time (ISO) — powers the recency color mode. */
  updated_at?: string;
  /** Birth time (ISO) — powers the growth playback. */
  created_at?: string;
  /** Link count, computed client-side from the edge list. */
  deg?: number;
}

export interface GraphEdge {
  /** d3-force replaces the id strings with node objects once the sim starts. */
  source: string | GraphNode;
  target: string | GraphNode;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** Edge endpoints as node ids, regardless of sim state. */
export const edgeIds = (e: GraphEdge): [string, string] => [
  typeof e.source === 'string' ? e.source : e.source.id,
  typeof e.target === 'string' ? e.target : e.target.id,
];

/** The simulation mutates endpoints, so classify by stable IDs. A pair can
 * be linked in both directions. A repeated mention counts once per list. */
export function pageLinks(data:GraphData|null, id:string|null) {
  const from=new Set<string>(),to=new Set<string>();
  if (!data || !id) return {outgoing:[],backlinks:[]};
  for (const edge of data.edges) {
    const [a,b]=edgeIds(edge);
    if (a===b) continue;
    if (a===id) to.add(b);
    if (b===id) from.add(a);
  }
  const pages=(ids:Set<string>)=>data.nodes.filter(n=>ids.has(n.id)).sort((a,b)=>a.title.localeCompare(b.title));
  return {outgoing:pages(to),backlinks:pages(from)};
}
