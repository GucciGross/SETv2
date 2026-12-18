import { readFile } from 'node:fs/promises';
import { evaluate } from './dist/intelligence/evaluate.js';
if (!process.argv[2]) throw Error('Pass a local JSON file of reviewed cases.');
console.log(JSON.stringify(evaluate(JSON.parse(await readFile(process.argv[2], 'utf8'))), null, 2));
