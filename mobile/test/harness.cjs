const { readFileSync } = require('node:fs');
const ts = require('typescript');

const modules = new Map();
function load(file, imports, fetch = globalThis.fetch) {
  if (!modules.has(file)) {
    const { outputText } = ts.transpileModule(readFileSync(require.resolve(file), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    });
    modules.set(file, Function('exports', 'require', 'fetch', outputText));
  }
  const exports = {};
  modules.get(file)(exports, id => {
    if (!(id in imports)) throw Error('Unexpected dependency ' + id);
    return imports[id];
  }, fetch);
  return exports;
}
const calendar = load('../../web/src/lib/learningCalendar.ts', {});
const agenda = load('../../web/src/lib/homeAgenda.ts', { './learningCalendar': calendar });

module.exports = { load, calendar, agenda };
