import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one } from '../db.js';
import { requireResourceSpace } from '../lib/http.js';
import { extractWikiTargets } from '../lib/markdown.js';
import { requireSurface } from '../surfaces.js';
import { assertTrainingMarkdown, DocumentError } from './documents.js';
import { trainingSchema } from './import.js';
import { procedurePaths } from './procedureScope.js';

const draftSchema = trainingSchema.omit({ requestId: true, draftVersion: true });

interface Source {
  title: string;
  description: string | null;
  titles: string[];
  steps: {
    id: string | null;
    title: string;
    markdown: string;
    item: { note?: string; recall?: unknown };
  }[];
  activities: boolean;
  comments: boolean;
}

function revisionTitle(title: string, titles: string[]) {
  const used = new Set(titles.map(name => name.trim().toLowerCase()));
  const base = title.trim().replace(/ \(revision(?: \d+)?\)$/i, '') || 'Untitled';
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? ' (revision)' : ` (revision ${i})`;
    // Leave room for the suffix without cutting a surrogate pair in half.
    const name = base.slice(0, 160 - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + suffix;
    if (!used.has(name.toLowerCase())) return name;
  }
}

export async function revisionRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>('/paths/:id/revision-preview', async (req, reply) => {
    const { id } = req.params;
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: 'Invalid path id.' });
    const ctx = await requireResourceSpace(req, reply, 'learning_paths', id, 'editor', 'training');
    if (!ctx || !(await requireSurface(reply, ctx.spaceId, 'paths'))) return;

    // Read one snapshot. Keep missing steps visible to validation and preserve
    // repeated pages as distinct lessons, each with its own note and question.
    const source = await one<Source>(
      `WITH source AS (
         SELECT id, space_id, title, description, items FROM learning_paths WHERE id = $1 AND space_id = $2
           AND NOT EXISTS (SELECT 1 FROM (${procedurePaths}) managed WHERE managed.path_id=$1)
       ), steps AS (
         SELECT step.pos, step.item, p.id, p.title, left(p.markdown, 200001) AS markdown
         FROM source lp
         CROSS JOIN LATERAL jsonb_array_elements(lp.items) WITH ORDINALITY AS step(item, pos)
         LEFT JOIN guidance_pages p ON p.space_id = lp.space_id AND p.id::text = lower(step.item ->> 'pageId')
           AND NOT p.superseded AND NOT p.is_template
         WHERE jsonb_array_length(lp.items) BETWEEN 1 AND 40
       )
       SELECT title, description,
         ARRAY(SELECT title FROM learning_paths WHERE space_id = $2) AS titles,
         COALESCE((SELECT json_agg(steps ORDER BY pos) FROM steps), '[]'::json) AS steps,
         EXISTS (SELECT 1 FROM h5p_placements x JOIN h5p_activities a ON a.id = x.activity_id
           WHERE x.space_id = $2 AND a.space_id = $2 AND NOT a.archived
             AND (x.path_id = $1 OR x.page_id IN (SELECT id FROM steps))) AS activities,
         EXISTS (SELECT 1 FROM comments WHERE page_id IN (SELECT id FROM steps)) AS comments
       FROM source`,
      [id, ctx.spaceId]
    );
    if (!source) return reply.code(404).send({ error: 'Path not found.' });
    const missing = source.steps.findIndex(step => !step.id);
    if (missing >= 0) return reply.code(409).send({ error: `Lesson ${missing + 1} is unavailable. Check the original path.` });
    if (!source.steps.length) return reply.code(400).send({ error: 'Choose a path with 1–40 lessons.' });

    const draft = draftSchema.safeParse({
      title: revisionTitle(source.title, source.titles),
      description: source.description ?? '',
      lessons: source.steps.map(({ title, markdown, item }) => ({ title, markdown, note: item.note, recall: item.recall })),
    });
    if (!draft.success) {
      const [, index] = draft.error.issues[0].path;
      const error = typeof index === 'number' ? `Check the title, text, note and question in lesson ${index + 1}.`
        : 'Check the path description and lesson count.';
      return reply.code(400).send({ error });
    }
    const { lessons } = draft.data;
    if (lessons.reduce((count, lesson) => count + lesson.markdown.length, 0) > 200_000) {
      return reply.code(400).send({ error: 'Choose a path with at most 200,000 characters of lesson text.' });
    }
    for (const [i, lesson] of lessons.entries()) {
      try { assertTrainingMarkdown(lesson.markdown); }
      catch (error) {
        if (!(error instanceof DocumentError)) throw error;
        return reply.code(400).send({ error: `Lesson ${i + 1} — ${error.message}` });
      }
    }

    const warnings: string[] = [];
    if (lessons.some(lesson => extractWikiTargets(lesson.markdown).length)) {
      warnings.push('Wiki links use page titles and may open the original lessons. Check the links before assigning.');
    }
    if (new Set(source.steps.map(step => step.id)).size < lessons.length) {
      warnings.push('This path repeats a page. Each occurrence will become a separate lesson page.');
    }
    if (source.activities) warnings.push('H5P activities stay on the original path and pages. Add them separately to this revision.');
    if (source.comments) warnings.push('Comments stay on the original pages.');
    return { ...draft.data, warnings };
  });
}
