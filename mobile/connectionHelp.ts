// Only show origins from the validated invitation. The Relay path is private.
export function invitationSummary({ local, remote, relay }: { local: string; remote: string; relay: string }) {
  return [
    local && 'Local network · ' + new URL(local).origin,
    remote && 'Direct HTTPS · ' + new URL(remote).origin,
    relay && 'Relay · ' + new URL(relay).origin,
  ].filter(Boolean).join('\n');
}

export function connectionProblem(error: unknown, step: 'pair' | 'paired' | 'reconnect') {
  const status = (error as { status?: number } | null)?.status;
  if (status === 401) return step === 'pair'
    ? 'This invitation expired or is unavailable. Create a new one in Connect iPhone.'
    : 'Device access ended. Sign in on your local SET server and pair again from Connect iPhone.';
  if (status === 403) return step === 'pair'
    ? 'To pair through Relay, scan the QR code from your own SET dashboard.'
    : 'Ask the workspace owner to check your phone access, then try again.';
  if (step === 'paired')
    return 'SET accepted the invitation, but the workspace didn’t open. Check Trusted devices before pairing again.';
  if (status === 429) return 'Wait a minute, then try again.';
  if (status === 400) return 'Check the date and time on your phone and server, then try again.';
  if (step === 'pair')
    return 'Couldn’t confirm pairing. Check the server address and network, then check Trusted devices before trying again.';
  return 'Couldn’t open the workspace. Check your network and make sure your local SET server is running. Then try opening it again.';
}
