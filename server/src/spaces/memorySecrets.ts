import { createCipheriv, createDecipheriv, randomBytes, hkdfSync } from 'node:crypto';
import { config } from '../config.js';

type Purpose = 'notion' | 'memory-pending' | 'memory-cloud' | 'connector-cursor' | 'surface-cursor' | 'canvas-preview';
function key(purpose: Purpose) {
  if (config.jwtSecret.length < 32 || config.jwtSecret === 'set-dev-secret-change-me') {
    throw new Error('Set a private JWT_SECRET of at least 32 characters before linking memory.');
  }
  return Buffer.from(hkdfSync('sha256', config.jwtSecret, '', 'SET/' + purpose + '-connection/v1', 32));
}

export function sealSecret(purpose: Purpose, id: string, credentials: object) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(purpose), nonce);
  cipher.setAAD(Buffer.from(id));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(credentials)), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64');
}
export function openSecret(purpose: Purpose, id: string, secret: string): unknown {
  const data = Buffer.from(secret, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key(purpose), data.subarray(0, 12));
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString());
}
