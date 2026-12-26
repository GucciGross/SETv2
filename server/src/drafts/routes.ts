import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { asInstallation, authorize } from '../api/access.js';
import { requireSpace } from '../lib/http.js';
import { human } from '../mcp/personal.js';
import { replyOrigin } from '../operations/reply-drafts.js';
import { DocumentError } from '../learning/documents.js';
import { ContentError } from '../learning/editions.js';
import { readUpload } from '../learning/import.js';
import { DraftAIError } from './ai.js';
import { DraftError, fromUpload, uuid, version } from './content.js';
import { draftActions, jsonSchema } from './tools.js';

const discardQuery = z.object({ version: z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(version) }).strict();
const json = (type: z.ZodTypeAny) => ({ 'application/json': { schema: jsonSchema(type) } });

export async function pageDraftRoutes(app: FastifyInstance, paths?: Record<string, Record<string, unknown>>) {
  for (const action of draftActions) {
    const { method, input, output, scope } = action;
    const url = '/spaces/:spaceId/page-drafts' + action.path;
    const upload = action.path === '/upload';
    if (paths) {
      const parameters: object[] = [];
      const path = url.replace(/:(\w+)/g, (_, name) => {
        parameters.push({ in: 'path', name, required: true, schema: jsonSchema(uuid) });
        return '{' + name + '}';
      });
      if (method === 'DELETE') parameters.push({ in: 'query', name: 'version', required: true, schema: jsonSchema(version) });
      const multipart = { 'multipart/form-data': { schema: { type: 'object', required: ['file'],
        properties: { file: { type: 'string', format: 'binary' } } } } };
      (paths[path] ??= {})[method.toLowerCase()] = {
        operationId: action.name, summary: action.title, description: action.description, 'x-set-scope': scope,
        parameters, security: [{ bearer: [] }],
        ...(['GET','DELETE'].includes(method) ? {} : {
          requestBody: { required: true, content: { ...json(input), ...upload && multipart } },
        }),
        responses: { '200': { description: 'Success', content: json(output) },
          default: { description: 'Invalid, unauthorized, missing or conflicting request', content: json(z.object({ error: z.string() })) } },
      };
    }
    app.route<{Params: {spaceId: string; id?: string}}>({
      method, url, bodyLimit: (upload ? 15 : 2) * 1024 * 1024,
      async handler(req, reply) {
        reply.header('Cache-Control', 'private, no-store');
        try {
          const spaceId = uuid.parse(req.params.spaceId);
          const id = action.path.includes(':id') ? uuid.parse(req.params.id) : '';
          let userId: string;
          let access: Awaited<ReturnType<typeof authorize>> | undefined;
          if (paths) {
            access = await authorize(req, spaceId, scope, undefined, {name:action.name,read:method==='GET'});
            userId = access.userId;
          } else {
            if (!(await requireSpace(req, reply, spaceId, 'editor', 'drafts'))) return;
            userId = req.user!.id;
          }
          if (upload && req.isMultipart()) {
            try { return { source: await fromUpload(await readUpload(req)) }; }
            catch (error) {
              if (error instanceof app.multipartErrors.RequestFileTooLargeError) {
                throw new DraftError('Choose a document no larger than 10 MiB.', 413);
              }
              if (error instanceof DraftError || error instanceof DocumentError) throw error;
              throw new DraftError('Choose one readable document with a short file name.');
            }
          }
          const body = method === 'DELETE' ? discardQuery.parse(req.query) : method === 'GET' ? req.query : req.body;
          const result = await asInstallation(access ?? {}, () => action.execute({ spaceId, userId, id }, body));
          // Keep private inbox links out of the Content API and MCP responses.
          if (!paths && human(req) && (action.name === 'read_page_draft' || action.name === 'save_page_draft')) {
            const origin = await replyOrigin(spaceId, userId, id);
            if (origin) return { draft: { ...result.draft, ...origin } };
          }
          return result;
        } catch (error) {
          if (error instanceof ContentError) return reply.code(error.status).send({ error: error.message });
          if (error instanceof DraftError || error instanceof DraftAIError) {
            return reply.code(error.statusCode).send({ error: error.message });
          }
          if (error instanceof DocumentError) return reply.code(400).send({ error: error.message });
          if (error instanceof z.ZodError) return reply.code(400).send({ error: 'Check the draft, source selection and version.' });
          req.log.error('Private page draft request failed');
          return reply.code(500).send({ error: 'Could not complete the draft request. Check My drafts and retry.' });
        }
      },
    });
  }
}
