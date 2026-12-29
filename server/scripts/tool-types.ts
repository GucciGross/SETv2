// Generate the standalone example's types from the same wire schemas as HTTP
// and MCP. This is deliberately limited to the shapes used by SET tools.
import { writeFile } from 'node:fs/promises';
import { toolList } from '../src/mcp/tools.js';

type Schema = {
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  anyOf?: Schema[];
  allOf?: Schema[];
  oneOf?: Schema[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema | Schema[];
  additionalProperties?: boolean | Schema;
};

const pascal = (name: string) => name.replace(/(?:^|_)(\w)/g, (_, ch) => ch.toUpperCase());
const combine = (items: string[], op: string) => [...new Set(items)].join(op);

export const declarations = new URL('../../examples/content/tools.d.mts', import.meta.url);

export function toolTypes() {
  const shapes = new Map<string, { name: string; fields: string[] }>();
  function emit(s: Schema, name: string): string {
    if ('const' in s) return JSON.stringify(s.const);
    if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(' | ');
    if (Array.isArray(s.type))
      return combine(
        s.type.map((type) => emit({ ...s, type }, name)),
        ' | ',
      );
    const alternatives = s.anyOf ?? s.oneOf ?? s.allOf;
    if (alternatives)
      return combine(
        alternatives.map((v, i) => emit(v, name + (i + 1))),
        s.allOf ? ' & ' : ' | ',
      );
    if (s.type === 'integer') return 'number';
    if (s.type === 'string' || s.type === 'number' || s.type === 'boolean' || s.type === 'null') return s.type;
    if (s.type === 'array') {
      if (Array.isArray(s.items)) return '[' + s.items.map((t) => emit(t, name)).join(', ') + ']';
      return 'Array<' + emit(s.items!, name) + '>';
    }
    if (s.type !== 'object') throw Error('Add SDK support for the schema at ' + name);
    const fields = Object.entries(s.properties ?? {}).map(([key, type]) => {
      const property = /^[A-Za-z_]\w*$/.test(key) ? key : JSON.stringify(key);
      return property + (s.required?.includes(key) ? ': ' : '?: ') + emit(type, name + pascal(key)) + ';';
    });
    if (s.additionalProperties)
      fields.push(
        '[key: string]: ' +
          (s.additionalProperties === true ? 'unknown' : emit(s.additionalProperties, name + 'Value')) +
          ';',
      );
    if (!fields.length) return 'Record<string, never>';
    const inline = '{ ' + fields.join(' ') + ' }';
    if (inline.length <= 92) return inline;
    if (!shapes.has(inline)) shapes.set(inline, { name, fields });
    return shapes.get(inline)!.name;
  }

  const tools = toolList()
    .filter((t) => t.outputSchema)
    .map((t) => {
      const base = pascal(t.name);
      const input = emit(t.inputSchema as Schema, base + 'Args');
      const result = emit(t.outputSchema as Schema, base + 'Result');
      return '  ' + t.name + ': {\n    input: ' + input + '\n    result: ' + result + '\n  }';
    });
  const aliases = Array.from(
    shapes.values(),
    ({ name, fields }) => 'type ' + name + ' = {\n  ' + fields.join('\n  ') + '\n};',
  );
  return [
    '// Generated from SET tool contracts. Run node --import tsx scripts/tool-types.ts --write in server/.',
    '// TypeScript checks structure. Use the live catalog for bounds, permission requirements and current availability.',
    '',
    ...aliases,
    '',
    'export interface WorkspaceTools {',
    ...tools,
    '}',
    '',
  ].join('\n');
}

if (process.argv.includes('--write')) await writeFile(declarations, toolTypes());
