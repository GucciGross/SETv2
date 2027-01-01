const { readFileSync } = require('node:fs');
const ts = require('typescript');

const modules = new Map();
function load(file, imports, fetch = globalThis.fetch) {
  if (!modules.has(file)) {
    const { outputText } = ts.transpileModule(readFileSync(require.resolve(file), 'utf8'), {
      fileName: file,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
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

// Run the app's actual migrations and statements. Only the keyring and
// SQLCipher availability are stand-ins. Check encryption on native iOS.
function offlineClient(session) {
  const { DatabaseSync } = require('node:sqlite');
  const sql = new DatabaseSync(':memory:');
  const db = {
    execAsync: async query => sql.exec(query),
    runAsync: async (q, ...args) => sql.prepare(q).run(...args),
    getAllAsync: async (q, ...args) => sql.prepare(q).all(...args),
    getFirstAsync: async (q, ...args) => q === 'PRAGMA cipher_version' ? {} : sql.prepare(q).get(...args),
  };
  const offline = load('../offline.ts', {
    './session': session, './demo': { go: false }, 'expo-sqlite': { openDatabaseAsync: async () => db },
    'expo-crypto': { randomUUID: require('node:crypto').randomUUID },
    'expo-secure-store': { getItemAsync: async () => '0'.repeat(64) },
  });
  return { sql, offline };
}

module.exports = { load, calendar, agenda, offlineClient };
