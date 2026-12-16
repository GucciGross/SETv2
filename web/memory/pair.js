import { syncNotes, sha } from '../src/lib/memoryTransfer';

// SET_HOST is bound to the origin that built this download. Never send a
// pairing code or a note to an address supplied by a file or pasted text.
export const host = SET_HOST;
export function parseCode(value) {
  const [origin, key, extra] = value.trim().split(/\s+/);
  if (extra || origin !== host || !/^setmem_[0-9a-f]{64}$/.test(key)) {
    throw Error('Paste a pairing code from ' + host + '.');
  }
  return key;
}

export async function newPair(value) {
  return { key: parseCode(value), root: await sha(crypto.randomUUID()), origin: host };
}

export function checkReply(status, body) {
  if (status !== 200) {
    const message =
      status === 403 || status === 401
        ? 'Check your SET access or pair again.'
        : status === 409
          ? 'Check the pairing or compare both copies.'
          : 'Cannot reach SET. Retrying automatically.';
    throw Object.assign(Error(message), { status });
  }
  return JSON.parse(body);
}

export async function transfer(pair, notes, send, check) {
  if (pair.origin !== host || !/^setmem_[0-9a-f]{64}$/.test(pair.key)) throw Error('Pair again with ' + host);
  const call = (command) => {
    check();
    return send(
      host + '/api/memory-sync',
      {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + pair.key,
      },
      JSON.stringify({ root: pair.root, command }),
    );
  };
  const issues = await syncNotes(notes, call, check);
  return new Date().toLocaleString() + (issues ? ' · Check ' + issues + ' in SET' : ' · Synced');
}
