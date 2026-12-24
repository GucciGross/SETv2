-- Private recovery state. Provider credentials never belong in a job.
CREATE TABLE research_jobs (
  run_id uuid PRIMARY KEY REFERENCES research_runs ON DELETE CASCADE,
  attempt uuid NOT NULL DEFAULT gen_random_uuid(),
  page_limit int NOT NULL CHECK (page_limit BETWEEN 1 AND 120),
  deadline timestamptz NOT NULL,
  seed_url text,
  instructions text,
  findings jsonb NOT NULL DEFAULT '[]',
  draft text
);

-- Collection checkpoints are not searchable notebook sources. Publishing
-- moves each capture, its chunks, the report and optional deck in one commit.
CREATE TABLE research_captures (
  run_id uuid NOT NULL REFERENCES research_jobs ON DELETE CASCADE,
  ordinal int NOT NULL CHECK (ordinal > 0),
  id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  uri text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  retrieved_at timestamptz NOT NULL DEFAULT now(),
  prepared jsonb,
  PRIMARY KEY(run_id,ordinal)
);
CREATE UNIQUE INDEX research_capture_uri ON research_captures(run_id,md5(uri));

-- Recover the ingestion stage of runs created by earlier workers. Do not
-- guess an original collection deadline or give an old run a fresh budget.
INSERT INTO research_jobs(run_id,page_limit,deadline,draft)
SELECT id,120,created_at,report_md FROM research_runs
WHERE status IN ('synthesized','ingesting') AND report_md IS NOT NULL;

INSERT INTO research_captures(run_id,ordinal,id,uri,title,body,retrieved_at)
SELECT run_id,row_number() OVER(PARTITION BY run_id ORDER BY created_at,id),id,uri,name,text_content,created_at
FROM (
  SELECT DISTINCT ON (r.id,s.uri) r.id AS run_id,s.id,s.uri,s.name,s.text_content,s.created_at
  FROM research_jobs j JOIN research_runs r ON r.id=j.run_id
  JOIN sources s ON s.notebook_id=r.notebook_id AND s.meta->>'research_run_id'=r.id::text
  WHERE s.uri IS NOT NULL ORDER BY r.id,s.uri,s.created_at,s.id
) s;
