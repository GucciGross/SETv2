import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { RelaySetup } from './RemoteAccess';

it('shows the outage instructions only to local workspace owners', () => {
  expect(renderToStaticMarkup(<RelaySetup owner />)).toBe('');
  expect(renderToStaticMarkup(<RelaySetup spaceId="local" owner={false} />)).toBe('');
  const html = renderToStaticMarkup(<RelaySetup spaceId="local" owner />);
  expect(html).toContain('Run your own relay');
  expect(html).toContain('*.relay.example.org');
  expect(html).toContain('docs/CLOUD_RELAY.md#run-your-own-relay');
  expect(html).not.toContain('https://trainwithset.com');
  const steps = [
    'host up relay.example.org',
    'check https://relay.example.org',
    'Disconnect workspace',
    'relay.mjs off',
    'on https://relay.example.org',
    'host code',
  ];
  const positions = steps.map(step => html.indexOf(step));
  expect(positions.every((position, i) => position > (positions[i - 1] ?? -1))).toBe(true);
});
