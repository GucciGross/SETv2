export type WatchCounts =
  | { kind: 'sources'; changed: number }
  | { kind: 'lesson'; step: 'next' | 'details' | 'none' }
  | { kind: 'priorities'; changed: number; references: number; fewer: number }
  | { kind: 'passages'; added: number; updated: number; gone: number };

// Describe the delivered update, not the current source state. An item
// leaving the top three or five doesn't mean it was completed or deleted.
export function watchSummary(update: WatchCounts) {
  const count = (n: number, single: string, plural: string) => n && n + ' ' + (n === 1 ? single : plural);
  switch (update.kind) {
    case 'lesson': return {
      next: 'Next step changed', details: 'Learning details changed', none: 'No next step in this update',
    }[update.step];
    case 'sources': return count(update.changed, 'source changed', 'sources changed');
    case 'priorities': return [
      count(update.changed, 'priority changed', 'priorities changed'),
      count(update.references, 'reference changed', 'references changed'),
      update.fewer && update.fewer + ' fewer listed',
    ].filter(Boolean).join(' · ') || 'Priority order changed';
    case 'passages': return [
      count(update.added, 'new match', 'new matches'),
      count(update.updated, 'match updated', 'matches updated'),
      update.gone && update.gone + ' no longer listed',
    ].filter(Boolean).join(' · ') || 'Match order changed';
  }
}
