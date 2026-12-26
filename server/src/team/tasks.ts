import { q } from '../db.js';
import { assignedEditions } from '../learning/assignments.js';
import { livePath } from '../learning/procedureScope.js';
import { practiceSummary } from '../learning/practice.js';

interface Checkbox {
  index: number;
  markerOffset: number;
  text: string;
  checked: boolean;
}

/** Keep the original checkbox ordinal, even for empty labels and code samples.
 * Only actionable lines get an offset, measured in the unmodified Markdown. */
export function parsePageTasks(markdown: string): Checkbox[] {
  const tasks: Checkbox[] = [];
  let fence = '';
  let ordinal = 0;
  for (const line of markdown.matchAll(/[^\r\n]+/g)) {
    const delimiter = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line[0]);
    if (delimiter) {
      const [, run, info] = delimiter;
      if (fence) {
        if (run.startsWith(fence) && !info.trim()) fence = '';
      } else if (run[0] === '~' || !info.includes('`')) fence = run;
      continue;
    }
    const box = /^([ \t]*[-*][ \t]+\[)([ xX])\](.*)$/.exec(line[0]);
    if (!box) continue;
    const index = ordinal++;
    const text = box[3].trim();
    if (!fence && text) {
      tasks.push({ index, markerOffset: line.index + box[1].length, text, checked: box[2] !== ' ' });
    }
  }
  return tasks;
}

interface Assignment {
  id: string;
  title: string;
  due_date: string | null;
  total: number;
  done: number;
  nextPageId: string | null;
  nextPageTitle: string | null;
  nextIndex: number | null;
}

/** Assignments remain visible even when complete or blocked. For other paths
 * only current, accessible progress can qualify a learner to resume. */
export async function listLearningWork(spaceId: string, userId: string, titleSearch?: string) {
  const rows = await q<Assignment & { assigned: boolean }>(
    `WITH work AS (
       SELECT lp.id, lp.title, lp.items, lp.space_id, lp.created_at, lp.due_date,
         lp.assignees ? m.user_id::text AS assigned,
         count(pp.item_index)::int AS done
       FROM learning_paths lp
       JOIN memberships m ON m.space_id = lp.space_id AND m.user_id = $2
       JOIN settings s ON s.space_id = lp.space_id AND s.data @> '{"surfaces":{"paths":true}}'
       LEFT JOIN path_progress pp ON pp.path_id = lp.id AND pp.user_id = $2 AND pp.done
         AND pp.item_index >= 0 AND pp.item_index < jsonb_array_length(lp.items)
       LEFT JOIN pages p ON p.space_id = lp.space_id AND p.id::text = (lp.items -> pp.item_index ->> 'pageId')
         AND p.deleted_at IS NULL AND NOT p.is_template
       WHERE lp.space_id = $1 AND ${livePath} AND (lp.assignees ? m.user_id::text OR p.id IS NOT NULL)
         ${titleSearch ? 'AND strpos(lower(lp.title), lower($3)) > 0' : ''}
       GROUP BY lp.id, m.user_id
     )
     SELECT w.id, w.title, w.assigned, CASE WHEN w.assigned THEN w.due_date::text END AS due_date,
       jsonb_array_length(w.items) AS total, w.done,
       upcoming.id AS "nextPageId", upcoming.title AS "nextPageTitle", upcoming.idx AS "nextIndex"
     FROM work w
     LEFT JOIN LATERAL (
       SELECT p.id, p.title, (step.pos - 1)::int AS idx
       FROM jsonb_array_elements(w.items) WITH ORDINALITY AS step(item, pos)
       JOIN pages p ON p.space_id = w.space_id AND p.id::text = (step.item ->> 'pageId')
       WHERE p.deleted_at IS NULL AND NOT p.is_template AND NOT EXISTS (
         SELECT 1 FROM path_progress pp WHERE pp.path_id = w.id AND pp.user_id = $2
           AND pp.item_index = step.pos - 1 AND pp.done
       )
       ORDER BY step.pos LIMIT 1
     ) upcoming ON true
     WHERE w.assigned OR upcoming.id IS NOT NULL
     ORDER BY ${titleSearch ? 'lower(w.title) = lower($3) DESC,' : ''}
       (upcoming.id IS NULL), due_date NULLS LAST, w.created_at, w.id ${titleSearch ? 'LIMIT 8' : ''}`,
    titleSearch ? [spaceId, userId, titleSearch] : [spaceId, userId]
  );
  const paths: Assignment[] = [], started: Assignment[] = [];
  for (const { assigned, ...path } of rows) {
    (assigned ? paths : started).push(path);
  }
  return { paths, started };
}

/** Reuse My Tasks visibility, progress and snapshot rules. Return destinations
 * only for this member, without doing a checkbox or practice scan per keystroke. */
export async function searchMyLearning(spaceId: string, userId: string, title: string) {
  const [{ paths, started }, editions] = await Promise.all([
    listLearningWork(spaceId, userId, title),
    assignedEditions(spaceId, userId, title),
  ]);
  const course = ({ id, title, nextIndex, nextPageId, nextPageTitle, done, total }: Assignment) => ({
    kind: 'course', id, title, nextIndex, nextPageId, nextPageTitle, done, total,
  });
  return [
    ...paths.map(course),
    ...started.map(course),
    ...editions.map(({ pathId, editionId, title, number, done, total }) =>
      ({ kind: 'edition', id: editionId, pathId, title, number, done, total })),
  ];
}

interface TaskPage {
  id: string;
  title: string;
  markdown: string;
  revision?: string;
}

/** Caller supplies the authorized workspace and user, never model arguments. */
export async function listMyTasks(spaceId: string, userId: string, { includeRevision = false, forPriorities = false } = {}) {
  const withRevision = includeRevision || forPriorities;
  const [{ paths, started }, pages, practice, editionAssignments] = await Promise.all([
    listLearningWork(spaceId, userId),
    q<TaskPage>(
      `SELECT id, title, markdown${withRevision ? ', md5(markdown) AS revision' : ''} FROM pages
       WHERE space_id = $1 AND deleted_at IS NULL AND is_template = false
         AND NOT EXISTS (SELECT 1 FROM guidance_pages g WHERE g.id=pages.id AND (g.superseded OR g.working_copy))
         AND (markdown LIKE '%[ ]%' OR markdown ILIKE '%[x]%')
       ORDER BY title, id`,
      [spaceId]
    ),
    practiceSummary(spaceId, userId),
    assignedEditions(spaceId, userId),
  ]);

  const tasks = [];
  // Legacy field counts all checked boxes. Page Markdown contains no completion dates.
  let completedToday = 0;
  for (const page of pages) {
    for (const { index, text, checked } of parsePageTasks(page.markdown)) {
      if (checked) {
        completedToday++;
        continue;
      }
      tasks.push({
        pageId: page.id, pageTitle: page.title, index, checked, text: text.slice(0, includeRevision ? 140 : 160),
        ...(withRevision ? { revision: page.revision } : {}),
      });
    }
  }
  return {
    ...(editionAssignments.length ? { editionAssignments } : {}),
    paths, ...(started.length ? { started } : {}), tasks, completedToday,
    ...(practice.due || practice.upcoming ? { practice } : {}),
  };
}
