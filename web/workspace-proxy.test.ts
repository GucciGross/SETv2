import { expect, it } from 'vitest';
import type { UserConfig } from 'vite';
import config from './vite.config';

it('forwards the workspace socket to the API with the session query intact', () => {
  const proxy = (config as UserConfig).server?.proxy?.['/ws'];
  if (!proxy || typeof proxy === 'string' || !proxy.ws) throw Error('Missing workspace WebSocket proxy');
  const request = '/ws?token=example%2Bsession';
  const destination = new URL(proxy.rewrite?.(request) ?? request, String(proxy.target));
  expect(destination.pathname + destination.search).toBe('/api/ws?token=example%2Bsession');
});
