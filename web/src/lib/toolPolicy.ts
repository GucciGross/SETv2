export type CatalogTool = { name: string; title?: string; readOnly?: boolean; draft?: boolean; reply?: boolean };
export type Policy = 'granted' | 'observe' | 'pages' | 'paused';

// Keep "no restriction" (null) distinct from "no tools" ([]). Search filters
// only affect the visible choices. They never change what will be saved.
export function toolNames(raw: string) {
  return [...new Set(raw.split(/[\s,]+/).filter(Boolean))];
}

export function filterTools(catalog: CatalogTool[], search: string, subset?: string[]) {
  const words = search.trim().toLowerCase().split(/[\s_]+/);
  return catalog.filter(tool => {
    if (subset && !subset.includes(tool.name)) return false;
    const text = (tool.name + ' ' + (tool.title ?? '')).toLowerCase();
    return words.every(word => text.includes(word));
  });
}

export function toolRestrictions(restrict: boolean, raw: string, review: string[], names: string[]) {
  const allowed = restrict ? toolNames(raw) : null;
  const unknown = allowed?.filter(n => !names.includes(n)) ?? [];
  const required = review.length ? ['request_approval', ...review] : [];
  const missing = allowed ? required.filter(n => !allowed.includes(n)) : [];
  return { allowed, unknown, missing };
}
