// Paths awaiting review keep their history but cannot issue new work.
// This projection deliberately includes only current release decisions.
export const procedurePaths = `SELECT h.space_id,h.path_id,r.edition_id
  FROM procedure_heads h JOIN procedure_releases r ON r.id=h.release_id
  UNION ALL SELECT space_id,target_id,NULL FROM procedure_retired WHERE kind='path'`;

export const livePath = `NOT EXISTS (SELECT 1 FROM (${procedurePaths}) managed WHERE managed.path_id=lp.id)`;

// All study readers, including the daily brief and conversion to H5P, must
// agree about which material can still be used. Aliases are internal constants.
export function currentDeck(alias: 'd' | 'decks' = 'decks') {
  return `NOT EXISTS (SELECT 1 FROM procedure_retired held
    WHERE held.space_id=${alias}.space_id AND held.kind IN ('quiz','flashcards','studyguide','audio')
    AND held.target_id=${alias}.id)`;
}
