import type { FastifyRequest } from 'fastify';
import { presentedSession } from '../auth/session.js';
import { delegatedUser, pairedBrowser } from '../lib/delegation.js';
import { remoteMcp } from '../relay/dispatch.js';
import { mcpActor } from './actor.js';

export function human(req: FastifyRequest) {
  return !mcpActor.getStore() && !remoteMcp.getStore() && (pairedBrowser(req)
    || (!delegatedUser(req) && !!req.user && presentedSession(req)?.userId === req.user.id));
}
