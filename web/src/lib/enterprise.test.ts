import { expect, it } from 'vitest';
import { companySlug, reportWorkspaces, usageCsv, type Usage } from './enterprise';
import { workspaceLink } from './workspaceLink';

it('suggests a single company label that can still be edited before provisioning', () => {
  expect(companySlug('Hôtel & Hall')).toBe('hotel-hall');
  expect(companySlug('  2026 / Sales ')).toBe('sales');
  expect(companySlug('a'.repeat(39) + ' test')).toHaveLength(39);
  expect(workspaceLink('/enterprise')).toBe('/enterprise');
  expect(workspaceLink('/enterprise?send=1')).toBeNull();
});

it('exports each workspace once per metric, even when deleted, without formula cells or rounded amounts', () => {
  const balance = { spaceId: 'office', metric: 'seats', opening: 2, added: 0, removed: 1, peak: 2, closing: 1, hours: 121.125 };
  const report: Usage = {
    month: '2026-02',
    account: { id: 'one', invoiceRef: 'REF-9', name: '="North, Inc."', since: '', generatedAt: '' },
    spaces: [{ id: 'office', name: '  +1' }],
    resources: [{ ...balance, spaceId: null }, balance],
    activity: [{ spaceId: 'former', metric: 'plaud_imports', count: 4 }],
    models: [{ spaceId: 'former', model: '@example', kind: 'chat', requests: 1, inputTokens: 10,
      outputTokens: 4, costUsd: '0.000003', pending: 1 }],
  };
  const lines = usageCsv(report).trimEnd().split('\r\n');
  expect(lines).toHaveLength(4);
  expect(lines[1]).toContain(`"'=""North, Inc."""`);
  expect(lines[1]).toContain(`"'  +1","seats",2,0,1,2,1,121.125`);
  expect(lines[2]).toContain('"plaud_imports"');
  expect(lines[3]).toContain(`1,"'@example",10,4,"0.000003",1`);
  expect(reportWorkspaces(report).get('former')).toBe('Former workspace · former');
});
