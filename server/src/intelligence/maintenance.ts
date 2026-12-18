import { q } from '../db.js';

// A live review queue. Never merge documents or retire revisions on inference alone.
export async function maintenance(space: string, offset = 0) {
  return q(
    `WITH pageset AS (
 SELECT d.id,d.title,d.revision,d.updated_at,
 md5(lower(regexp_replace(d.body,'[[:space:]]+',' ','g'))) content_key,
 lower(regexp_replace(d.title,'[[:space:]]+(v[0-9]+|draft|copy|[0-9]{4})$','','i')) title_key,
 length(trim(d.body)) size
 FROM intelligence_documents d WHERE d.space_id=$1 AND d.kind='page'
 ), ranked AS (
 SELECT *,first_value(id) OVER (PARTITION BY content_key ORDER BY updated_at DESC,id) same,
 first_value(id) OVER (PARTITION BY title_key ORDER BY updated_at DESC,id) related
 FROM pageset
 ), findings AS (
 SELECT id,title,revision,updated_at,
 CASE WHEN size=0 THEN 'empty page'
 WHEN size>14 AND id<>same THEN 'duplicate content'
 WHEN length(title_key)>3 AND id<>related THEN 'possible version'
 WHEN updated_at<now()-interval '365 days' THEN 'review age' END reason,
 CASE WHEN size>14 AND id<>same THEN same WHEN length(title_key)>3 AND id<>related THEN related END compare
 FROM ranked
 )
 SELECT f.*,p.title compare_title FROM findings f LEFT JOIN pageset p ON p.id=f.compare
 WHERE reason IS NOT NULL ORDER BY f.updated_at,f.id LIMIT 51 OFFSET $2`,
    [space, offset],
  );
}
