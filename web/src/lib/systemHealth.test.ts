import { describe, expect, it } from 'vitest';
import { healthSummary, systemChecks, type SystemHealth } from './systemHealth';

const report: SystemHealth = {
  checkedAt: '2026-01-01T10:20:00.000Z',
  cloud: false,
  events: 'connected',
  studio: true,
  provider: false,
  sources: { ready: 4, errors: 0, processing: 0 },
  relay: 'unpaired',
  mcp: { enabled: true, calls: { total: 0, failed: 0 } },
  registration: false,
  recoveryEmail: false,
  freeGiB: 20,
};

describe('workspace recovery guidance', () => {
  it('distinguishes local uploads, external files and an unknown binding without claiming a verified backup', () => {
    for (const attachments of ['local', 's3', null] as const) {
      const checks = systemChecks({ ...report, attachments });
      const upload = checks.find((c) => c.label === 'New attachments')!;
      expect(upload.result).toBe(
        attachments === null
          ? 'Location unknown'
          : attachments === 's3'
            ? 'External bucket'
            : 'Server data volume',
      );
      expect(upload.status).toBe(attachments === null ? 'unknown' : 'info');
      expect(checks.find((c) => c.recovery)?.result).toBe('Verify separately');
    }
  });

  it('omits operator steps in Cloud and never copies untrusted storage data into a summary', () => {
    const hosted = systemChecks({ ...report, cloud: true, attachments: 's3' });
    expect(hosted.some((c) => c.label === 'New attachments' || c.recovery)).toBe(false);
    const response = { ...report, attachments: 'private-server' } as unknown as SystemHealth;
    expect(healthSummary(response, systemChecks(response))).not.toContain('private-server');
    expect(systemChecks(report).some((c) => c.label === 'New attachments')).toBe(false);
  });
});
