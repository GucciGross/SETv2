// Paths awaiting review keep their history but cannot issue new work.
// This projection deliberately includes only current release decisions.
export const procedurePaths = `SELECT space_id,path_id,edition_id FROM procedure_guidance
  UNION ALL SELECT space_id,target_id,NULL FROM procedure_retired WHERE kind='path'`;

export const livePath = `NOT EXISTS (SELECT 1 FROM (${procedurePaths}) managed WHERE managed.path_id=lp.id)`;
