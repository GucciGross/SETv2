// One process per command to exercise retry across a disconnected client.
import { readFileSync } from 'node:fs';
import { privateNotes, NoteScopeError } from '../../../examples/content/private-notes.mts';
import { SetError } from '../../../examples/content/set.mjs';

const port = Number(process.env.SET_TEST_PORT);
if (process.env.SET_DISPOSABLE_TEST !== '1' || !Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error('Use the disposable SET loopback fixture.');
const { token, workspaceId, installationId, action, args } = JSON.parse(readFileSync(0, 'utf8'));
const connection = { origin: 'http://127.0.0.1:' + port, workspaceId, installationId, token };
async function run() {
  const client = await privateNotes(connection, action === 'deposit' ? 'deposit'
    : action === 'search' || action === 'read' ? 'search' : 'append');
  switch (action) {
    case 'deposit': return client.deposit(args);
    case 'search': return client.search(args.query);
    case 'read': return client.read(args.noteId);
    case 'prepare': return client.prepare(args.noteId, args.baseId, args.requestId, args.addition);
    case 'send': return client.send(args);
    default: throw Error('Unknown operation');
  }
}

// Only the parent fixture consumes this pipe. Never log the token or error body.
try {
  process.stdout.write(JSON.stringify({ result: await run() }));
} catch (error) {
  if (error instanceof NoteScopeError) process.stdout.write(JSON.stringify({ status: 'scope' }));
  else if (!(error instanceof SetError)) throw error;
  else process.stdout.write(JSON.stringify({ status: error.status }));
}
