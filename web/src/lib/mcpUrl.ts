// Use the exact web origin, including a non-default port. The connection
// wizard checks this against OAuth discovery before offering client commands.
export function mcpEndpoint(origin = window.location.origin): string {
  return origin + '/api/mcp';
}

// Never navigate to a caller-supplied return URL. Only the opaque ID issued
// by the authorization server may travel through the sign-in flow.
export function consentRequest(value: string | null) {
  return value && /^[0-9a-f]{64}$/.test(value) ? value : null;
}
export function consentLogin(search: string) {
  const request = consentRequest(new URLSearchParams(search).get('request'));
  return request ? '/login?mcp=' + request : '/login';
}
