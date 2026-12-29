import type { FastifyInstance } from 'fastify';
import { getRole, getUser, rid } from '../lib/http.js';
import { presentedSession, sessionActive } from '../auth/session.js';
import { bus } from '../lib/events.js';
import { delegatedUser } from '../lib/delegation.js';

interface PresenceEntry {
  userId: string;
  name: string;
  pageId?: string;
}
const presence = new Map<string, Map<string, PresenceEntry>>(); // spaceId -> (socketId -> entry)

export async function collabRoutes(app: FastifyInstance) {
  app.get('/ws', { websocket: true }, (socket: any, req: any) => {
    const user = getUser(req);
    const session = presentedSession(req);
    if (!user || !session) {
      socket.close(4001, 'Unauthorized');
      return;
    }
    let spaceId: string | null = null;
    let unsub: (() => void) | null = null;
    const socketId = Math.random().toString(36).slice(2);
    const personal = !delegatedUser(req) && session.userId === user.id ? user.id : undefined;

    const authorized = async (target: string) => {
      const [role, active] = await Promise.all([getRole(user.id, target), sessionActive(session)]);
      return !!role && active;
    };
    // A socket can outlive a password reset or paid period. Re-check both directions, and
    // discard delayed events if the socket joined another space meanwhile.
    const stillJoined = async (target: string) => {
      const role = await authorized(target).catch(() => false);
      if (spaceId !== target || socket.readyState !== 1) return false;
      if (!role) socket.close(4003, 'Workspace access unavailable');
      return !!role;
    };

    socket.on('message', async (raw: Buffer) => {
      let msg: any;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      switch (msg.type) {
        case 'join': {
          const target = rid(msg.spaceId);
          const role = target && await authorized(target).catch(() => false);
          if (socket.readyState !== 1) return;
          if (!role) {
            socket.send(JSON.stringify({ type: 'error', message: 'Not a member of this space' }));
            return;
          }
          if (spaceId && unsub) {
            unsub();
            presence.get(spaceId)?.delete(socketId);
            broadcastPresence(spaceId);
          }
          spaceId = target;
          unsub = bus.subscribe(spaceId, async (ev) => {
            if (ev.recipient && ev.recipient !== personal) return;
            if (!(await stillJoined(target))) return;
            const { recipient, ...event } = ev;
            socket.send(JSON.stringify({ type: 'event', event }));
          }, personal);
          if (!presence.has(spaceId)) presence.set(spaceId, new Map());
          presence.get(spaceId)!.set(socketId, { userId: user.id, name: user.name, pageId: msg.pageId });
          broadcastPresence(spaceId);
          socket.send(JSON.stringify({ type: 'joined', spaceId }));
          break;
        }
        case 'presence': {
          if (!spaceId || !(await stillJoined(spaceId))) return;
          const entry = presence.get(spaceId)?.get(socketId);
          if (entry) {
            entry.pageId = msg.pageId;
            broadcastPresence(spaceId);
          }
          break;
        }
        case 'refresh_page': {
          if (!spaceId || !(await stillJoined(spaceId))) return;
          bus.publish({ spaceId, type: 'page_updated', payload: { pageId: msg.pageId, by: user.id } });
          break;
        }
      }
    });

    socket.on('close', () => {
      if (spaceId && unsub) unsub();
      if (spaceId) {
        presence.get(spaceId)?.delete(socketId);
        broadcastPresence(spaceId);
      }
    });
  });
}

function broadcastPresence(spaceId: string) {
  const list = [...(presence.get(spaceId)?.values() ?? [])];
  bus.publish({ spaceId, type: 'presence', payload: { users: list } });
}
