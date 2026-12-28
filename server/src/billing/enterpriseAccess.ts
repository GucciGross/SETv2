import type { FastifyRequest } from 'fastify';
import { presentedSession } from '../auth/session.js';
import { isCloud } from '../lib/cloud-access.js';
import { delegatedUser } from '../lib/delegation.js';
import { mcpActor, remoteMcp } from '../mcp/actor.js';
import { enterpriseConfig } from './enterpriseConfig.js';
import { currentCompany } from './enterpriseHost.js';

export function personalCloudSession(req: FastifyRequest, userId: string) {
  return isCloud() && req.headers.authorization?.startsWith('Bearer ') && presentedSession(req)?.userId === userId
    && !delegatedUser(req) && !mcpActor.getStore() && !remoteMcp.getStore();
}

export function enterpriseOperator(req: FastifyRequest, userId: string) {
  return !!personalCloudSession(req, userId) && !currentCompany() && enterpriseConfig().operators.includes(userId);
}
