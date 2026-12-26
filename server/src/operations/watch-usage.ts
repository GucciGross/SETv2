// Both numbers refer to one installation. Search, pagination and the
// selected Inbox filter must not change the available watch capacity.
export const maxWatches = 5;

export const watchUsage = `jsonb_build_object(
  'limit',${maxWatches},
  'watching',(SELECT count(*) FROM agent_result_watches f WHERE f.agent=a.id
    AND f.user_id=a.user_id AND f.space_id=a.space_id AND f.enabled),
  'queued',(SELECT count(*) FROM agent_work w WHERE w.agent=a.id AND w.sponsor=a.user_id
    AND w.space_id=a.space_id AND w.recipient=w.sponsor AND w.creator IS NULL
    AND w.state IN ('pending','accepted') AND w.pickup_id=a.pickup_id
    AND w.detail->>'watchOnPickup'=a.pickup_id::text)
)`;
