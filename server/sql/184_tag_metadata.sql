-- Labels are independent metadata with their own optimistic comparison.
-- A tag change must not invalidate an open page editor or an SOP review.
CREATE OR REPLACE FUNCTION revision_image(kind text, item jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE kind
    WHEN 'file_heads' THEN item->'details'
    WHEN 'memory_link_pages' THEN jsonb_build_object('link_id',item->'link_id','source_key',item->'source_key',
      'title',item->'title','markdown',item->'markdown','revision',item->'revision')
    ELSE item - ARRAY['updated_at','created_at','created_by','space_id','history_id','id','tags']
  END
$$;
