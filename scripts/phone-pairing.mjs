import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const nacl = createRequire(new URL('../mobile/package.json', import.meta.url))('tweetnacl');

function display(pin, cancel) {
  const proc = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-WindowStyle',
      'Hidden',
      '-File',
      fileURLToPath(new URL('./phone-code.ps1', import.meta.url)),
    ],
    { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] },
  );
  proc.once('error', cancel);
  proc.once('exit', cancel);
  proc.stdin.on('error', cancel);
  proc.stdin.end(pin + '\n');
  return () => {
    if (proc.exitCode === null) proc.kill();
  };
}
export function pairing(show = display, now = Date.now) {
  let pending,
    next = 0;
  function close() {
    const old = pending;
    pending = undefined;
    if (old) {
      clearTimeout(old.timer);
      old.dismiss();
    }
  }
  function start(publicKey) {
    if (!/^[0-9a-f]{64}$/.test(publicKey)) return { status: 400 };
    if (now() < next) return { status: 429 };
    next = now() + 10000;
    close();
    const id = randomBytes(16).toString('hex');
    const pin = String(randomInt(100000000)).padStart(8, '0');
    const keys = nacl.box.keyPair();
    const dismiss = show(pin, () => {
      if (pending?.id === id) close();
    });
    pending = {
      id,
      pin,
      keys,
      phone: Buffer.from(publicKey, 'hex'),
      dismiss,
      expires: now() + 120000,
      left: 5,
      timer: setTimeout(close, 120000).unref(),
    };
    return { status: 200, data: { id, publicKey: Buffer.from(keys.publicKey).toString('hex') } };
  }
  function finish({ id, nonce, proof }) {
    const p = pending;
    if (!p || p.id !== id) return { status: 410 };
    if (now() >= p.expires) {
      close();
      return { status: 410 };
    }
    const candidate =
      /^[0-9a-f]{48}$/.test(nonce) &&
      /^[0-9a-f]{48}$/.test(proof) &&
      nacl.box.open(Buffer.from(proof, 'hex'), Buffer.from(nonce, 'hex'), p.phone, p.keys.secretKey);
    if (!candidate || !timingSafeEqual(candidate, Buffer.from(p.pin))) {
      if (--p.left === 0) {
        close();
        return { status: 410 };
      }
      return { status: 403 };
    }
    close();
    const key = randomBytes(16),
      iv = randomBytes(24);
    const boxed = nacl.box(key, iv, p.phone, p.keys.secretKey);
    return { status: 200, key, data: { nonce: iv.toString('hex'), box: Buffer.from(boxed).toString('hex') } };
  }
  return { start, finish, close };
}
