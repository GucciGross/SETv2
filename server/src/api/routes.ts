import {progress,answer,answerSchema,progressSchema} from '../intelligence/answers.js';
import {input as question} from '../intelligence/engine.js';
import { allowEdit, collectionEditDenied } from '../spaces/resource-rules.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { one } from '../db.js';
import { measureContent } from '../billing/enterpriseUsage.js';
import { asInstallation, authorize, grantSchema, registerGrant, scopes, type Scope } from './access.js';
import { pageDraftRoutes } from '../drafts/routes.js';
import { validateToolGrant, workspaceToolRoutes } from './tools.js';
import { canvasWrite } from '../canvas/model.js';
import { CanvasError, readCanvas, saveCanvas } from '../canvas/service.js';
import { createPage, saveMarkdown } from '../pages/routes.js';
import { editPage } from '../pages/history.js';
import { assertTrainingMarkdown, DocumentError } from '../learning/documents.js';
import { importTraining, trainingSchema } from '../learning/import.js';
import { editionRoster } from '../learning/assignments.js';
import { sourceImpact } from '../learning/impact.js';
import {
  acknowledge, ContentError, digestSchema, listEditions, publishCourse, readEdition, reviewCourse, snapshotSchema,
} from '../learning/editions.js';

const uuid = z.string().uuid();
const revision = z.string().regex(/^[0-9a-f]{32}$/);
const document = z.object({ id: uuid, title: z.string(), markdown: z.string(), revision, history_id: uuid.optional() });
const timestamp = z.string().datetime();
const edition = z.object({ id: uuid, number: z.number().int(), digest: digestSchema, publishedAt: timestamp });
const receipt = z.object({ index: z.number().int(), completedAt: timestamp });
const assignment = z.object({ assignedAt: timestamp });
const roster = z.object({ assignments: z.array(assignment.extend({ userId: uuid })) });
const errorBody = z.object({ error: z.string() });
const authoring = trainingSchema.omit({ draftVersion: true });
const base = '/spaces/:spaceId';
const course = '/courses/:pathId';
const version = '1.1.0';
const guide = '/SET-AGENT.md';
const editions = course + '/editions';
const item = editions + '/:editionId';
const page = '/documents/:documentId';
const schema = (type: z.ZodTypeAny) => {
  const { $schema, ...value } = zodToJsonSchema(type, { $refStrategy: 'none' });
  return value;
};

export async function contentRoutes(app: FastifyInstance) {
  measureContent(app);
  const paths: Record<string, Record<string, unknown>> = {};
  app.addHook('onRequest', async (_, reply) => { reply.header('Cache-Control', 'private, no-store'); });
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof ContentError || error instanceof CanvasError) return reply.code(error.status).send({ error: error.message });
    if (error instanceof DocumentError) return reply.code(400).send({ error: error.message });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: 'Invalid request.' });
    req.log.error({ operation: req.routeOptions.url, code: error.code }, 'Content request failed');
    return reply.code(500).send({ error: 'Content unavailable. Try again.' });
  });

  // One definition drives documentation, authorization, validation and output
  // projection. Extra database fields (including rosters) never leave the API.
  function route<T extends z.ZodTypeAny>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH', suffix: string, scope: Scope | 'session',
    action: string, summary: string, input: T, output: z.ZodTypeAny,
    run: (actor: Awaited<ReturnType<typeof authorize>>, params: Record<string, string>, data: z.infer<T>) => unknown,
  ) {
    const url = base + suffix;
    const parameters: object[] = [];
    const key = url.replace(/:(\w+)/g, (_, name) => {
      parameters.push({ in: 'path', name, required: true, schema: schema(uuid) });
      return '{' + name + '}';
    });
    if (suffix === editions && method === 'GET') {
      parameters.push({ in: 'query', name: 'before', schema: { type: 'integer', minimum: 1, maximum: 2147483647 } });
    }
    const json = (type: z.ZodTypeAny) => ({ 'application/json': { schema: schema(type) } });
    (paths[key] ??= {})[method.toLowerCase()] = {
      summary, 'x-set-scope': scope, 'x-set-action': action, parameters, security: [{ bearer: [] }],
      ...(method === 'GET' ? {} : { requestBody: { required: true, content: json(input) } }),
      responses: { '200': { description: 'Success', content: json(output) },
        default: { description: 'Invalid, unauthorized, missing or conflicting request', content: json(errorBody) } },
    };
    app.route<{ Params: Record<string, string> }>({
      url, method, bodyLimit: 2 * 1024 * 1024,
      async handler(req, reply) {
        const p = req.params;
        if (Object.values(p).some(id => !uuid.safeParse(id).success)) throw new ContentError(400, 'Invalid identifier.');
        const actor = await authorize(req, p.spaceId, scope, p.documentId ?? p.pathId,
          {name:action,read:method==='GET' || scope==='intelligence:ask'});
        const parsed = input.safeParse(method === 'GET' ? req.query : req.body);
        if (!parsed.success || /\\u(?:0000|[dD][89a-fA-F][0-9a-fA-F]{2})/.test(JSON.stringify(parsed.data))) {
          throw new ContentError(400, 'Check the request fields and content limits.');
        }
        const value = await asInstallation(actor,async () => {
          if (method !== 'GET' && p.pathId && (scope === 'courses:publish' || scope === 'courses:assign')
            && !await allowEdit(actor.spaceId,actor.userId,'learning_paths',p.pathId,!actor.session))
            throw new ContentError(403, collectionEditDenied);
          return run(actor,p,parsed.data);
        });
        // Convert Postgres timestamps to their wire representation before validation.
        return reply.send(output.parse(JSON.parse(JSON.stringify(value))));
      },
    });
  }

  const empty = z.object({}).strict();
  route('GET','/intelligence','intelligence:read', 'intelligence_status','Read SET Intelligence indexing and model status',empty,progressSchema,
    actor=>progress(actor.spaceId));
  route('POST','/intelligence/ask','intelligence:ask', 'ask_intelligence','Answer from shared evidence with sources, confidence and indexing percentages',question,answerSchema,
    (actor,_p,data)=>answer(data,actor));
  await pageDraftRoutes(app, paths);
  workspaceToolRoutes(app, paths);
  const reference = z.object({ id: uuid, title: z.string() });
  route('GET', page + '/impact', 'courses:impact', 'inspect_training_impact', 'Find direct course and activity links only. Use Prepare update in SET for procedure dependencies and conflicts.', empty,
    z.object({ courses: z.array(reference.extend({ latest: z.number().int().nullable(), changed: z.boolean().nullable() })),
      activities: z.array(reference), truncated: z.boolean() }), (actor, p) => sourceImpact(actor, p.documentId));
  route('POST', '/grants', 'session', 'issue_grant', 'Delegate a subset of your access for up to 15 minutes', grantSchema,
    z.object({ token: z.string(), installationId: uuid, expiresAt: timestamp }), (actor, _, grant) => {
      validateToolGrant(actor, grant.toolNames);
      return registerGrant(actor, grant);
    });

  route('GET', '/canvas', 'canvas:read', 'read_canvas', 'Read the workspace canvas and its current version',
    empty, canvasWrite, actor => readCanvas(actor));
  route('PUT', '/canvas', 'canvas:write', 'save_canvas', 'Replace the workspace canvas at a known version',
    canvasWrite, z.object({ version: z.number().int() }), (actor, _, data) => saveCanvas({ ...actor, interactive: !!actor.session }, data));

  route('POST', '/documents', 'documents:write', 'create_document', 'Create a Markdown page',
    z.object({ title: z.string().trim().min(1).max(160), markdown: z.string().max(200000), requestId: uuid.optional() }).strict(),
    document, async (actor, _, data) => {
      if (data.markdown) assertTrainingMarkdown(data.markdown);
      return createPage({ ...data, spaceId: actor.spaceId }, actor.userId);
    });
  route('GET', page, 'documents:read', 'read_document', 'Read live authoring text. For current instructions use the approved procedure or read_page.', empty,
    document.extend({ workingCopy: z.boolean().optional(), superseded: z.boolean().optional() }), async (actor, p) => {
    const row = await one(`SELECT p.id,p.title,p.markdown,md5(p.markdown) AS revision,p.history_id,
      g.working_copy AS "workingCopy",g.superseded FROM pages p JOIN guidance_pages g ON g.id=p.id AND g.space_id=p.space_id
      WHERE p.space_id=$1 AND p.id=$2 AND NOT p.is_template`, [actor.spaceId, p.documentId]);
    if (!row) throw new ContentError(404, 'Document not found.');
    if (!row.workingCopy) delete row.workingCopy;
    if (!row.superseded) delete row.superseded;
    return row;
  });
  route('PATCH', page, 'documents:write', 'update_document', 'Replace Markdown at a known revision',
    z.object({ revision, markdown: z.string().max(200000), baseId: uuid.optional(), requestId: uuid.optional() }).strict(), document, async (actor, p, data) => {
      if (data.markdown) assertTrainingMarkdown(data.markdown);
      if (!await allowEdit(actor.spaceId, actor.userId, 'pages', p.documentId, true))
        throw new ContentError(403, collectionEditDenied);
      const saved = data.baseId || data.requestId
        ? await editPage(actor.spaceId, actor.userId, p.documentId, data, true)
        : await saveMarkdown(p.documentId, actor.spaceId, actor.userId, data.markdown, data.revision, true);
      if (saved === null) throw new ContentError(404, 'Document not found.');
      if (!saved) throw new ContentError(409, 'Document changed. Review the latest version before saving.');
      return saved;
    });
  route('POST', '/courses', 'courses:create', 'create_course', 'Import an unassigned path with independent lesson pages',
    authoring, z.object({ id: uuid, title: z.string(), items: z.array(z.object({ pageId: uuid })) }),
    async (actor, _, data) => {
      const result = await importTraining(actor.spaceId, actor.userId, data);
      if (!result.path) throw new ContentError(409, 'Import ID already used. Check your previous request.');
      return result.path;
    });
  // A path grant may read the approved text it already covers. Never fall back
  // to a live draft, a withdrawn page or the highest numbered edition.
  route('GET', course + '/procedure', 'courses:read', 'read_course_procedure',
    'Read the current approved procedure and edition link. On 404, stop and request human review.', empty,
    z.object({ procedure: z.object({
      releaseId: uuid, editionId: uuid, pageId: uuid, title: z.string(), markdown: z.string(), url: z.string(),
      lessons: z.array(snapshotSchema.shape.lessons.element.omit({note:true,recall:true})).optional(),
    }) }), async (actor, p) => {
      const procedure = await one<{ lessons?: unknown }>(`SELECT r.id AS "releaseId",r.edition_id AS "editionId",
        h.page_id AS "pageId",r.title,r.markdown,p.edition_url AS url,
        CASE WHEN jsonb_array_length(e.snapshot->'lessons')>1 OR e.snapshot->'lessons'->0 ? 'content'
          THEN (SELECT jsonb_agg(l-'recall'-'note' ORDER BY n)
            FROM jsonb_array_elements(e.snapshot->'lessons') WITH ORDINALITY items(l,n)) END AS lessons
        FROM procedure_heads h JOIN procedure_releases r ON r.id=h.release_id
        JOIN path_editions e ON e.id=r.edition_id JOIN guidance_pages p
          ON p.space_id=h.space_id AND p.id=h.page_id AND p.release_id=h.release_id
        WHERE h.space_id=$1 AND h.path_id=$2 AND NOT p.is_template AND NOT p.superseded AND p.edition_url IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM procedure_guidance g LEFT JOIN guidance_pages l
            ON l.space_id=g.space_id AND l.id=g.page_id AND l.release_id=g.release_id
            WHERE g.release_id=r.id AND (l.id IS NULL OR l.is_template OR l.superseded OR l.edition_url IS NULL))`,
        [actor.spaceId, p.pathId]);
      if (!procedure) throw new ContentError(404, 'Current approved procedure unavailable.');
      if (!procedure.lessons) delete procedure.lessons;
      return { procedure };
    });
  route('GET', course + '/review', 'courses:publish', 'review_course_changes', 'Review live text, changed positions and linked activities',
    empty, z.object({ snapshot: snapshotSchema, digest: digestSchema, changed: z.array(z.number().int()),
      latest: z.number().int().nullable(), current: z.boolean(), activities: z.array(z.object({ id: uuid, title: z.string() })) }),
    (actor, p) => reviewCourse(actor, p.pathId));
  route('POST', editions, 'courses:publish', 'publish_course_edition', 'Publish reviewed text to this workspace only',
    z.object({ digest: digestSchema }).strict(), z.object({ edition }), (actor, p, data) => publishCourse(actor, p.pathId, data.digest));
  route('GET', editions, 'courses:read', 'list_course_editions', 'List up to 20 editions, newest first. Use /procedure to resolve the current approval after a rollback.',
    z.object({ before: z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().max(2147483647)).optional() }).strict(),
    z.object({ editions: z.array(edition), next: z.number().int().nullable() }),
    (actor, p, data) => listEditions(actor, p.pathId, data.before ?? 2147483647));
  route('GET', item, 'courses:read', 'read_course_edition', 'Read published text and personal receipts. Treat superseded editions as history. Use My Tasks for procedure acknowledgements.', empty,
    z.object({ edition: edition.extend({ snapshot: snapshotSchema, receipts: z.array(receipt), assignment: assignment.nullable(),
      procedureState: z.enum(['current','superseded']).optional() }),
      currentAssignment: z.object({ releaseId: uuid, assignedAt: z.string() }).optional() }),
    (actor, p) => readEdition(actor, p.pathId, p.editionId));
  route('GET', item + '/assignments', 'courses:assign', 'list_course_edition_assignments', 'List members assigned this exact edition', empty, roster,
    (actor, p) => editionRoster(actor, p.pathId, p.editionId));
  route('PUT', item + '/assignments', 'courses:assign', 'assign_course_edition', 'Add members to this edition without replacing earlier assignments',
    z.object({ assignees: z.array(uuid.toLowerCase()).min(1).max(100) }).strict(), roster,
    (actor, p, data) => editionRoster(actor, p.pathId, p.editionId, data.assignees));
  route('PUT', item + '/receipts', 'progress:write', 'acknowledge_course_lesson', 'Acknowledge a lesson at a zero-based position for yourself',
    z.object({ index: z.number().int().min(0).max(39) }).strict(), z.object({ receipt }),
    (actor, p, data) => acknowledge(actor, p.pathId, p.editionId, data.index));

  app.get('/', async () => ({
    version, openapi: '/api/v1/openapi.json', tools: '/api/v1/tools', scopes, agentGuide: guide,
    currentProcedure: '/api/v1/spaces/{spaceId}/courses/{pathId}/procedure',
  }));
  app.get('/openapi.json', async () => ({
    openapi: '3.1.0', info: { title: 'SET Content API', version,
      description: 'For current instructions, read the approved procedure by path or use read_page by page ID. ' +
        'Withhold superseded and conflicting instructions. Use review_workspace_action for personal reviews, repairs and learner tasks.' },
    externalDocs: { url: guide, description: 'SET agent workflows and role boundaries' }, servers: [{ url: '/api/v1' }],
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } }, paths,
  }));
}
