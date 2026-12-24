import { z } from 'zod';
import { q } from '../db.js';

export const weekQuery = z.object({
  zone: z.string().min(1).max(80).regex(/^[A-Za-z][A-Za-z_0-9+\-/]*$/).default('UTC'),
}).strict().transform(({ zone }, ctx) => {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Unknown time zone' });
    return z.NEVER;
  }
});

type Day = { day: string; lessons: number; submissions: number };

// This is a view of the learner's existing records. A live lesson can be
// undone, and has just one progress row regardless of retries. A procedure
// acknowledgement also has lesson receipts, so only count its receipts.
// A submission is evidence of activity, never evidence of a passing grade.
export async function learningWeek(space: string, user: string, zone: string) {
  return q<Day>(`
    WITH dates AS (
      SELECT (now() AT TIME ZONE $3)::date - n AS day FROM generate_series(6,0,-1) n
    ), events AS (
      SELECT p.updated_at AS ts, true AS lesson
        FROM path_progress p JOIN learning_paths l ON l.id=p.path_id
       WHERE l.space_id=$1 AND p.user_id=$2 AND p.done AND p.updated_at>=now()-interval '8 days'
      UNION ALL
      SELECT e.completed_at, true
        FROM edition_receipts e JOIN path_editions v ON v.id=e.edition_id
        JOIN learning_paths l ON l.id=v.path_id
       WHERE l.space_id=$1 AND e.user_id=$2 AND e.completed_at>=now()-interval '8 days'
      UNION ALL
      SELECT p.completed_at, true
        FROM procedure_lesson_receipts p JOIN procedure_releases r ON r.id=p.release_id
       WHERE r.space_id=$1 AND p.user_id=$2 AND p.completed_at>=now()-interval '8 days'
      UNION ALL
      SELECT a.submitted_at, false FROM quiz_attempts a
       WHERE a.space_id=$1 AND a.user_id=$2 AND a.submitted_at>=now()-interval '8 days'
      UNION ALL
      SELECT a.submitted_at, false
        FROM procedure_responses a JOIN procedure_releases r ON r.id=a.release_id
       WHERE r.space_id=$1 AND a.user_id=$2 AND a.stage<>'ack' AND a.submitted_at>=now()-interval '8 days'
    )
    SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
           count(*) FILTER (WHERE e.lesson)::int AS lessons,
           count(*) FILTER (WHERE NOT e.lesson)::int AS submissions
      FROM dates d LEFT JOIN events e ON (e.ts AT TIME ZONE $3)::date=d.day
     GROUP BY d.day ORDER BY d.day`, [space, user, zone]);
}
