// Browser-visible configuration only. Google sign-in for SET is independent.
export function googleWorkspaceConfig(env: NodeJS.ProcessEnv = process.env) {
  const clientId = env.SET_GOOGLE_CLIENT_ID?.trim();
  const apiKey = env.SET_GOOGLE_API_KEY?.trim();
  const appId = env.SET_GOOGLE_APP_ID?.trim();
  if (!clientId || !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId) ||
      !apiKey || !/^AIza[\w-]+$/.test(apiKey) || !appId || !/^[1-9]\d*$/.test(appId)) return null;
  return { clientId, apiKey, appId };
}
