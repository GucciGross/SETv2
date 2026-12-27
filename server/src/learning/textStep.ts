// A text-only reader cannot show a step's instructions, practice card or
// embedded activity. Check the same scope on read and again when saving.
// Both queries bind lp to a live path and p to the page at this position.
export function textStep(item: 'step.item' | 'lp.items -> $3::int') {
  return `NOT p.is_template AND btrim(p.markdown) <> ''
    AND (${item}) - 'pageId' IN ('{}'::jsonb, '{"note":""}'::jsonb)
    AND NOT EXISTS (SELECT 1 FROM guidance_pages guidance
      WHERE guidance.id = p.id AND (guidance.release_id IS NOT NULL OR guidance.superseded))
    AND NOT EXISTS (
      SELECT 1 FROM h5p_placements x JOIN h5p_activities a ON a.id = x.activity_id
      WHERE x.space_id = lp.space_id AND (x.path_id = lp.id OR x.page_id = p.id)
        AND NOT a.archived AND a.published_revision IS NOT NULL
    )`;
}
