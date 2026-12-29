export type SystemHealth = {
  checkedAt: string; cloud: boolean; events: 'local' | 'connected' | 'offline' | null;
  studio: boolean | null; provider: boolean | null;
  relay: 'managed' | 'unpaired' | 'online' | 'offline' | null;
  sources: { ready: number; processing: number; errors: number } | null;
  mcp: { enabled: boolean; calls: { total: number; failed: number } | null };
  registration: boolean; recoveryEmail: boolean;
  freeGiB?: 0 | 1 | 5 | 20 | 100 | null;
};
export type Check = {
  label: string; result: string; detail: string; status: 'ok' | 'review' | 'info' | 'unknown';
  to?: string; action?: string;
};

const unknown: Check = { status: 'unknown', label: '', result: 'Unavailable', detail: 'Run the checks again to get a current result.' };

export function systemChecks(data: SystemHealth): Check[] {
  const { sources, relay, studio, provider, mcp, events } = data;
  const checks: Check[] = [
    { label: 'Database', result: 'Connected', status: 'ok', detail: 'SET could read your workspace membership.' },
    { ...(events === null ? unknown
      : events === 'offline' ? { status: 'review' as const, result: 'Offline', detail: 'Live changes may be delayed. Ask the operator to check Redis.' }
      : { status: 'ok' as const, result: events === 'local' ? 'Local' : 'Connected',
        detail: events === 'local' ? 'Events stay within this server process.' : 'The server reached its Redis event service.' }),
      label: 'Live updates' },
    { ...(studio === null ? unknown : studio
      ? { status: 'ok' as const, result: 'Installed', detail: 'Core player and editor files are present. Check content libraries in H5P Studio.' }
      : { status: 'review' as const, result: 'Missing files', detail: 'Ask the operator to install H5P assets or rebuild the server.' }),
      label: 'H5P', to: '/h5p', action: 'Open Studio' },
    { ...(sources === null ? unknown : {
      status: sources.errors ? 'review' as const : 'ok' as const,
      result: sources.errors ? sources.errors + ' failed' : sources.processing ? 'Processing' : sources.ready ? 'Indexed' : 'No sources',
      detail: sources.ready + ' ready · ' + sources.processing + ' processing' + (sources.errors ? '. Review failed uploads in your notebooks.' : ''),
    }), label: 'Notebook sources', to: sources?.errors ? '/knowledge-health?issue=sources' : '/notebooks',
      action: sources?.errors ? 'Review sources' : 'View notebooks' },
    { ...(mcp.calls === null ? unknown : {
      status: mcp.calls.failed ? 'review' as const : 'info' as const, result: mcp.enabled ? 'Enabled' : 'Off',
      detail: mcp.calls.total + ' calls in 24 hours · ' + mcp.calls.failed + ' failed' +
        (mcp.calls.failed ? '. Access denials also count as failures.' : ''),
    }), label: 'MCP', to: '/settings?tab=mcp&connect=manage', action: 'View activity' },
    { ...(provider === null ? unknown : { status: 'info' as const, result: provider ? 'Configured' : 'Optional',
      detail: provider ? 'A chat model is configured. Test it in AI Providers to check its response.' : 'No eligible workspace chat model. Personal connections are separate.' }),
      label: 'Workspace AI', to: '/settings?tab=providers', action: 'AI Providers' },
  ];
  if (!data.cloud) {
    if (data.freeGiB !== undefined) {
      const space = data.freeGiB;
      const ranges = { 0: 'Under 1', 1: '1 to under 5', 5: '5 to under 20', 20: '20 to under 100', 100: 'At least 100' };
      checks.push({ ...(space === null || !Object.hasOwn(ranges, space) ? unknown : {
        status: space < 5 ? 'review' as const : 'info' as const,
        result: ranges[space] + ' GiB free',
        detail: space < 5 ? 'Ask the operator to free up space before importing large files.' :
          'Available on the server’s data volume. Check the database and any external storage separately.',
      }), label: 'Local storage' });
    }
    checks.push(
      { ...(relay === null ? unknown : relay === 'online'
        ? { status: 'ok' as const, result: 'Online', detail: 'This workspace has an active Relay connection.' }
        : relay === 'offline'
        ? { status: 'review' as const, result: 'Offline', detail: 'Paired but disconnected. Check Remote access if you expect this link to be online.' }
        : { status: 'info' as const, result: 'Not paired', detail: 'Remote access is optional. Local access works independently.' }),
        label: 'Cloud Relay', to: '/settings?tab=relay', action: 'Remote access' },
      { label: 'Registration', result: data.registration ? 'Open' : 'Closed', status: data.registration ? 'review' : 'info',
        detail: data.registration ? 'New accounts can sign up. Close registration after provisioning your team.' : 'Public account creation is disabled.' },
      { label: 'Password recovery', status: 'info', result: data.recoveryEmail ? 'Configured' : 'No mail service',
        detail: data.recoveryEmail ? 'Email is configured. Delivery requires a separate test.' : 'Ask your operator about account recovery before inviting people.' },
      { label: 'Backups', result: 'Verify separately', status: 'info',
        detail: 'Ask the operator for the last successful encrypted backup and isolated restore test. SET cannot verify external backup storage.' },
    );
  }
  return checks;
}

// Copy only the visible, fixed-vocabulary checks. Never dump the response.
export function healthSummary(data: SystemHealth, checks: Check[]) {
  return ['SET system health · ' + new Date(data.checkedAt).toISOString(),
    ...checks.map(check => check.label + ' · ' + check.result + ' · ' + check.detail)].join('\n');
}
