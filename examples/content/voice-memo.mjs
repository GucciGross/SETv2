// Node 22. Run from a SET checkout. See docs/VOICE_MEMOS.md.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { contentClient, SetError } from './set.mjs';

const usage = `node examples/content/voice-memo.mjs --origin https://your-set-host --space UUID --notebook UUID
  (--plaud FILE_ID --title "Shift handover" | --file transcript.txt [--source voice_memos|plaud|transcript])
  [--tag Operations] [--show-tasks] [--actions] [--apply]
Set SET_API_KEY privately. This sends text to SET for preview. Only --apply saves it.
--actions includes supported SET actions. Other requests stay on the checklist.
--show-tasks prints task text. Omit it in shared logs.`;

class InputError extends Error {}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function textFile(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.size > 1200000) throw new InputError('Choose a regular UTF-8 file under 300,000 characters.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path)).replace(/\r\n?/g, '\n').trim();
  if (!text || text.includes('\0') || text.length > 300000) throw new InputError('Check that the transcript has 1–300,000 characters.');
  return text;
}

async function plaudTranscript(id) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(id)) throw new InputError('Supply a single Plaud file ID.');
  // The official CLI manages its own login. Never run a shell or pass SET
  // credentials, local project settings or the recording name to the child.
  const { env } = process;
  const entry = env.PLAUD_CLI_PATH || (process.platform === 'win32' && env.APPDATA
    ? join(env.APPDATA, 'npm/node_modules/@plaud-ai/cli/dist/index.js') : '');
  if (entry && !isAbsolute(entry)) throw new InputError('Use an absolute path to the Plaud CLI JavaScript entry point.');
  const kept = ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'PATH', 'SystemRoot', 'TEMP', 'TMPDIR', 'TMP', 'LANG'];
  const child = Object.fromEntries(kept.filter(k => env[k]).map(k => [k, env[k]]));
  const dir = await mkdtemp(join(tmpdir(), 'set-memo-'));
  const file = join(dir, 'transcript.txt');
  try {
    await promisify(execFile)(entry ? process.execPath : 'plaud',
      [...(entry ? [entry] : []), 'transcript', id, '-o', file], {
        cwd: dir, windowsHide: true, timeout: 90000, maxBuffer: 65536,
        env: { ...child, PLAUD_TELEMETRY_DISABLED: '1', NO_COLOR: '1' },
      });
    return await textFile(file);
  } catch (err) {
    if (err instanceof InputError) throw err;
    throw new InputError('No saved transcript. Check plaud login, the file ID and transcription status. You can also use --file.');
  } finally {
    await unlink(file).catch(err => { if (err.code !== 'ENOENT') throw err; });
    await rmdir(dir);
  }
}

async function main() {
  const string = { type: 'string' }, flag = { type: 'boolean' };
  const { values: opt } = parseArgs({ options: {
    origin: string, space: string, notebook: string, title: string, plaud: string, file: string, source: string,
    tag: { ...string, multiple: true }, apply: flag, actions: flag, 'show-tasks': flag, help: flag,
  } });
  if (opt.help) return console.log(usage);
  if (!uuid.test(opt.space) || !uuid.test(opt.notebook) || !!opt.file === !!opt.plaud ||
      !URL.canParse(opt.origin) || opt.plaud && (!opt.title?.trim() || opt.source)) throw new InputError(usage);
  const target = new URL(opt.origin);
  if (target.username || target.password || target.search || target.hash || target.pathname !== '/')
    throw new InputError('Use only your SET origin, without credentials or a path.');
  if (!process.env.SET_API_KEY) throw new InputError('Set SET_API_KEY privately to a short-lived SET grant.');
  const client = contentClient(opt.origin, opt.space, process.env.SET_API_KEY);
  const origin = opt.plaud ? 'plaud' : opt.source ?? 'transcript';
  if (!['plaud', 'voice_memos', 'transcript'].includes(origin) ||
      (opt.file && !/\.(?:txt|srt|vtt|md|markdown)$/i.test(opt.file))) throw new InputError(usage);
  const title = (opt.title ?? basename(opt.file, extname(opt.file))).trim();
  if (!title || title.length > 180 || /\p{Cc}/u.test(title)) throw new InputError('Supply a single-line title up to 180 characters.');
  const transcript = opt.plaud ? await plaudTranscript(opt.plaud) : await textFile(opt.file);
  const { tasks, skipped, correctionLine } = await client.tool('preview_voice_memo', { transcript });
  const actions = tasks.flatMap(({ action }, taskIndex) => action?.available && !action.reviewOnly ? [{ taskIndex, kind: action.kind }] : []);
  const preview = { taskCount: tasks.length, skipped, correctionLine, available: actions,
    ...(opt['show-tasks'] && { tasks }), selected: opt.actions ? actions : [] };
  if (!opt.apply) return console.log(JSON.stringify({ saved: false, ...preview }));
  if (correctionLine && tasks.length)
    throw new InputError('Possible correction on line ' + correctionLine + '. Review the tasks in SET before saving.');
  if (opt.actions && (actions.length > 10 || skipped))
    throw new InputError('Review the transcript in SET. There are skipped requests or more than ten actions.');
  const saved = await client.tool('import_voice_memo', {
    notebookId: opt.notebook, title, transcript, origin, requestId: randomUUID(),
    ...(opt.plaud && { externalId: opt.plaud }), tags: opt.tag ?? [],
    tasks: tasks.map(t => t.text), ...(opt.actions && { actions }),
  });
  console.log(JSON.stringify({ saved: true, ...preview, ...saved,
    sourceUrl: target.origin + '/app/space/' + opt.space + '/notebook/' + opt.notebook + '?source=' + saved.sourceId,
    ...(saved.pageId && { tasksUrl: target.origin + '/app/space/' + opt.space + '/page/' + saved.pageId }) }));
}

main().catch(error => {
  // Avoid printing the provider response, local file paths, arguments or tokens.
  console.error(error instanceof InputError ? error.message
    : error instanceof SetError ? ({
      400: 'Check the title, tags and selected actions.',
      401: 'Check expiry or revocation and use a fresh SET key.',
      403: 'Check the workspace, editor role and grants for each selected action.',
      404: 'Check the workspace and notebook IDs.',
      409: 'Check the previous import, enabled Learning Paths and exact SOP name. No work was duplicated.',
    }[error.status] ?? 'SET did not confirm the request. Retry with the same inputs.')
    : 'Check the input, HTTPS origin and network. Retry with the same inputs. Use --help for options.');
  process.exitCode = 1;
});
