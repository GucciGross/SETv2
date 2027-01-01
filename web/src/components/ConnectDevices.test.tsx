import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import ConnectDevices, { pairingStatus } from './ConnectDevices';

const read = vi.hoisted(() => vi.fn());
vi.mock('../lib/useApiResource', () => ({ useApiResource: read }));
afterEach(() => vi.unstubAllGlobals());

const server = { local: '', remote: '', relay: '' };
const empty = { server, devices: [], pending: false, online: false };
const relay = 'https://relay.example.test/v1/r/' + 'a'.repeat(64);
// Offline fixture as of 2026-04-02. Synthetic read responses only, no device actions.
const offlineFixture = {
  ...empty,
  server: { local: 'http://192.0.2.5', remote: 'https://set.example.test', relay },
  devices: [{
    id: '12345678-abcd', label: 'Study phone', full_intelligence: false,
    last_seen: '2026-04-01T12:00:00Z', expires_at: '2026-06-30T12:00:00Z',
  }],
};

function render(snapshot: object, dashboard = 'http://localhost:8080') {
  vi.stubGlobal('location', new URL(dashboard));
  read.mockReturnValue(snapshot);
  return renderToStaticMarkup(<ConnectDevices spaceId="library" workspace="Library" />);
}

it('offers direct pairing during a Relay outage without claiming the phone is online', () => {
  const html = render({ data: offlineFixture });
  expect(read).toHaveBeenCalledWith('/spaces/library/connect');
  expect(html).toContain('same network or VPN');
  expect(html).toContain('Address in QR code');
  expect(html).toContain('Connector offline');
  expect(html).toContain('if your phone can reach SET directly');
  expect(html).toContain('For Relay, choose Refresh devices');
  expect(html).toContain('Show QR and code');
  expect(html).not.toMatch(/wait|online|192\.0\.2\.5|set\.example\.test|\/v1\/r\//i);
  const ready = render({ data: { ...offlineFixture, online: true } });
  expect(ready).toContain('Connector online');
  expect(ready).toContain('direct connections before Relay');
  expect(ready).not.toMatch(/Relay connected|phone online|\/v1\/r\//i);
});

it('keeps local pairing independent of Relay and hides irrelevant steps for a first phone', () => {
  const data = { ...empty, server: { ...server, local: offlineFixture.server.local } };
  const html = render({ data });
  expect(html).toContain('same network or VPN');
  expect(html).toContain('Unavailable for this invitation');
  expect(html).toContain('Show QR and code');
  expect(html).toContain('No phones paired yet');
  expect(html).not.toMatch(/No address set|Connector offline|Saved workspaces|192\.0\.2\.5/);
});

it('distinguishes an offline connector from missing status and explains when Relay needs a QR code', () => {
  const data = { ...empty, server: { ...server, relay } };
  const offline = render({ data });
  expect(offline).toContain('Connector offline');
  expect(offline).toContain('Show QR and code');
  expect(offline).toContain('Choose Refresh devices');
  expect(offline).toContain('before scanning');
  expect(offline).not.toContain('Scan the QR code');
  expect(pairingStatus(data.server, data).showScanStep).toBe(false);
  const unknown = render({ data: { ...data, online: undefined } });
  expect(unknown).toContain('Connector status unknown');
  expect(unknown).not.toMatch(/Connector online|Connector offline/);
  const ready = render({ data: { ...data, online: true } });
  expect(ready).toContain('Scan the QR code to pair through Relay');
  expect(ready).toContain('dashboard code requires direct HTTPS');
  expect(ready).not.toContain('/v1/r/');
});

it('keeps a changed Relay address separate from connector activity and direct pairing', () => {
  const current = { ...offlineFixture, online: true };
  const previous = { ...server, relay: 'https://old.example.test/v1/r/' + 'b'.repeat(64) };
  const changed = pairingStatus(previous, current);
  expect(changed.relay).toBe('Relay address changed');
  expect(changed.hint).toContain('cancel this invitation and create a new one');
  expect(changed.showScanStep).toBe(false);
  expect(pairingStatus({ ...previous, local: current.server.local }, current).showScanStep).toBe(true);
  expect(pairingStatus(previous, empty).relay).toBe('Unavailable for this invitation');
});

it('never infers a mobile route from connector activity or a loopback dashboard', () => {
  for (const dashboard of ['http://desk.example.test', 'https://localhost', 'https://127.0.0.1', 'https://[::1]']) {
    const html = render({ data: { ...empty, online: true } }, dashboard);
    expect(html).toContain('Unavailable for this invitation');
    expect(html).toContain('Show dashboard code');
    expect(html).toContain('direct HTTPS address');
    expect(html).not.toMatch(/Connector online|Show QR and code|Address in QR code/);
  }
  const direct = render({ data: empty }, 'https://desk.example.test');
  expect(direct).toContain('Show QR and code');
  expect(direct).toContain('Direct HTTPS');
  expect(direct).toContain('Unavailable for this invitation');
  expect(direct).not.toMatch(/Connector offline|desk\.example\.test/);
});

it('hides invitations while loading or denied and offers a retry without exposing server errors', () => {
  expect(render({ loading: true })).toContain('Checking trusted devices');
  for (const status of [401, 403, 404, 503]) {
    const html = render({ error: new ApiError(status, 'private details'), data: { ...offlineFixture, online: true } });
    expect(html).toContain('Retry');
    expect(html).toContain('local SET server');
    expect(html).not.toMatch(/Show dashboard code|Show QR and code|No phones paired|private details|Study phone|Connector online|1 paired/);
  }
});

it('helps returning members reuse a saved workspace and preserves pending invitation warnings', () => {
  const html = render({ data: { ...offlineFixture, pending: true } });
  expect(html).toContain('your permissions in <strong>Library</strong> only');
  expect(html).toContain('Self-hosted → Saved workspaces');
  expect(html.indexOf('Saved workspaces')).toBeLessThan(html.indexOf('Replace invitation'));
  expect(html).toContain('Check your network before retrying');
  expect(html).toContain('Pair again if the server or Relay address changed');
  expect(html).toContain('Last seen <time dateTime="2026-04-01T12:00:00Z"');
  expect(html).toContain('Expires <time dateTime="2026-06-30T12:00:00Z"');
  expect(html).not.toMatch(/Invalid Date|12345678-abcd/);
  expect(html).toContain('A new invitation will replace the open one');
  expect(html).toContain('Replace invitation');
  expect(html).toContain('Full Intelligence for this invitation');
  expect(html).toContain('Sign out');
});

it('does not infer phone activity or expiry from missing dates', () => {
  const devices = [{ ...offlineFixture.devices[0], last_seen: null, expires_at: undefined }];
  const html = render({ data: { ...empty, devices } });
  expect(html).toContain('Last seen unavailable');
  expect(html).not.toMatch(/Invalid Date|1970|Expires|phone offline/i);
});
