export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  return path.includes('expo-sharing') || path.includes('shared') ? '/create' : path;
}
