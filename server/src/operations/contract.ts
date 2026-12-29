import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { ContentError } from '../learning/editions.js';
import { operation } from './core.js';

// Validate the JSON on the wire, including dates, on both transports. Never
// include the failed result or a database error in the client or audit log.
export function resultContract<T extends ReturnType<typeof operation>>(tool: T, schema: z.ZodTypeAny) {
  return {
    ...tool,
    outputSchema: { ...zodToJsonSchema(schema, { $refStrategy: 'none' }), type: 'object' },
    async run(...args: Parameters<typeof tool.run>): Promise<unknown> {
      try {
        const value = await tool.run(...args);
        const result = schema.safeParse(JSON.parse(JSON.stringify(value)));
        if (!result.success)
          throw new ContentError(500, 'Unexpected result. Read the current revision before retrying.');
        return result.data;
      } catch (e) {
        if (e instanceof ContentError) throw e;
        if (
          e instanceof Error &&
          'statusCode' in e &&
          typeof e.statusCode === 'number' &&
          [400, 403, 404, 409, 413, 422].includes(e.statusCode)
        )
          throw new ContentError(e.statusCode, e.message);
        throw new ContentError(
          500,
          'Could not confirm this operation. Check the current revision and retry the same request.',
        );
      }
    },
  };
}
