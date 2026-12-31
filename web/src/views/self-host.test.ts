import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const source = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
describe('self-host public site contract', () => {
  it('keeps public pages free of hosted offers and private preview links', () => {
    for (const name of ['Landing.tsx', 'PublicHome.tsx', 'SelfHost.tsx', 'AgentsLanding.tsx']) {
      const s = source(name);
      expect(s).not.toMatch(/SET Cloud(?! Relay)|hosted cloud|WaitlistForm|checkout|cloud\/plan|planPrice|useCloudPlans/i);
      expect(s).not.toContain('to="/login"');
      expect(s).not.toContain('/private/login');
      if (name.endsWith('Landing.tsx')) expect(s).toContain('/self-host');
    }
  });
  it('keeps a password login route but gates the public preview login', () => {
    const landing = source('Landing.tsx');
    for (const disclosure of ['SET Cloud Relay', 'outbound HTTPS', 'terminates TLS', 'end to end', 'no offline copy']) {
      expect(landing).toContain(disclosure);
    }
    expect(source('../main.tsx')).toContain("path: '/private/login'");
    expect(source('Login.tsx')).toContain("preview && location.pathname !== '/private/login'");
    expect(source('SelfHost.tsx')).toContain('https://github.com/GucciGross/SETv2');
    expect(source('SelfHost.tsx')).toContain('docker compose up -d');
  });
});
