-- psql only. See docs/CUSTOMER_MOVE.md for hashed selectors and comparison.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL timezone = 'UTC';
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- Compare the complete migration name set, including gaps below the head.
SELECT encode(sha256(convert_to(string_agg(name || chr(10), '' ORDER BY name COLLATE "C"), 'UTF8')), 'hex')
       = :'schema_hash' AS compatible FROM public._migrations
\gset
\if :compatible
\else
  DO $$ BEGIN RAISE EXCEPTION 'STOP migration list differs'; END $$;
\endif

WITH selected AS (
  SELECT u, m, s, b, payer, contract,
    EXISTS (SELECT FROM public.cloud_active_spaces a WHERE a.space_id=s.id) AS covered,
    (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id)
       FROM public.oidc_identities i WHERE i.user_id=u.id) AS identities
  FROM public.users u
  JOIN public.memberships m ON m.user_id=u.id
  JOIN public.spaces s ON s.id=m.space_id
  LEFT JOIN public.cloud_subscriptions b ON b.space_id=s.id
  LEFT JOIN public.cloud_subscriptions payer ON payer.space_id=coalesce(b.billing_space_id,b.space_id)
  LEFT JOIN public.enterprise_accounts contract ON contract.id=payer.enterprise_id
  WHERE encode(sha256(convert_to(u.id::text,'UTF8')),'hex')=:'user_hash'
    AND encode(sha256(convert_to(s.id::text,'UTF8')),'hex')=:'space_hash'
)
SELECT count(*)=1 AS member,
       coalesce(bool_and(CASE :'edition'
         WHEN 'cloud' THEN covered AND ((contract).id IS NOT NULL OR
           (nullif((payer).customer_id,'') IS NOT NULL AND nullif((payer).subscription_id,'') IS NOT NULL))
         WHEN 'community' THEN NOT EXISTS (SELECT FROM public.cloud_subscriptions)
           AND NOT EXISTS (SELECT FROM public.enterprise_accounts)
         ELSE false END),false) AS entitled,
       coalesce(max(encode(sha256(convert_to(to_jsonb(selected)::text,'UTF8')),'hex')),'missing') AS proof
FROM selected
\gset
\if :member
\else
  DO $$ BEGIN RAISE EXCEPTION 'STOP no unique active membership'; END $$;
\endif
\if :entitled
\else
  DO $$ BEGIN RAISE EXCEPTION 'STOP check edition and billing coverage'; END $$;
\endif

SELECT NOT EXISTS (SELECT FROM pg_index i JOIN pg_class c ON i.indexrelid=c.oid
  WHERE c.relnamespace='public'::regnamespace AND NOT (i.indisvalid AND i.indisready)) AS healthy
\gset
\if :healthy
\else
  DO $$ BEGIN RAISE EXCEPTION 'STOP index unavailable'; END $$;
\endif

SELECT 'edition', :'edition';
SELECT 'schema', :'schema_hash';
SELECT 'account_membership_and_coverage', :'proof';
SELECT 'bucket_files', count(*) FROM public.files WHERE object_store IS NOT NULL;
SELECT format('SELECT %L, count(*) FROM public.%I', tablename, tablename)
  FROM pg_tables WHERE schemaname='public' ORDER BY tablename COLLATE "C"
\gexec
COMMIT;
