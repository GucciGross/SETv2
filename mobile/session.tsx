import {encrypted,type Connection} from './connect';
import { paired } from './paired';
import { phoneHost } from './servers';
import { demoOrigin, preview } from './demo';
import { createContext, useContext } from 'react';
import { useColorScheme, StyleSheet } from 'react-native';

export type Space = { id: string; name: string; role: 'owner' | 'editor' | 'viewer' };
export type Session = { connection?:Connection; userId?: string; origin: string; token: string };
export const Workspace = createContext<{
  session: Session;
  space: Space;
  spaces: Space[];
  switchTo: (s: Space) => void;
  switchServer:()=>Promise<void>;
  logout: () => void;
} | null>(null);
export const useWorkspace = () => useContext(Workspace)!;

export async function request(
  session: Session,
  path: string,
  body?: unknown,
  method = body ? 'POST' : 'GET',
) {
  if(session.connection)return encrypted(session,path,method,body);
  if (session.origin === demoOrigin) return preview(path, body, method) as any;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), path.includes("/intelligence/")?60000:20000);
  try {
    if (phoneHost && session.origin === phoneHost)
      return await paired(session.origin, session.token, path, method, body, controller.signal);
    if (!session.origin.startsWith('https://')) throw Error('This server requires HTTPS.');
    const res = await fetch(session.origin + '/api' + path, {
      signal: controller.signal,
      redirect: 'error',
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(session.token ? { Authorization: 'Bearer ' + session.token } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      if(path.includes('/intelligence')&&[400,409,422,503].includes(res.status)){
        const message=(await res.json().catch(()=>null))?.error;
        if(typeof message==='string')throw Object.assign(Error(message.slice(0,240)),{status:res.status});
      }
      throw Object.assign(
        new Error(
          res.status === 401
            ? 'Sign in again or check your credentials.'
            : res.status === 403
              ? 'You do not have access.'
              : 'SET returned ' + res.status + '.',
        ),
        { status: res.status },
      );
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function useTheme() {
  const dark = useColorScheme() === 'dark';
  const color = dark ? '#faf8f5' : '#1c1b19',
    dim = dark ? '#b6b4b0' : '#68635e';
  const accent = dark ? '#ffa06d' : '#ad430d',
    borderColor = dark ? '#3a3835' : '#dedbd6';
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: dark ? '#171615' : '#faf9f6' },
    heading: { fontSize: 34, fontWeight: '700', letterSpacing: -1, color },
    title: { fontSize: 20, fontWeight: '600', color, marginTop: 10 },
    body: { fontSize: 17, lineHeight: 25, color },
    note: { fontSize: 14, lineHeight: 20, color: dim },
    action: { color: accent, fontSize: 17, fontWeight: '600', paddingVertical: 13 },
    row: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor, paddingVertical: 13, gap: 4 },
    field: { borderColor, borderWidth: 1, borderRadius: 12, padding: 13, color, fontSize: 17 },
  });
}
