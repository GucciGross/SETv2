import { AsyncLocalStorage } from 'node:async_hooks';
import type { FastifyRequest } from 'fastify';
import type { JwtUser } from './tokens.js';
import { currentCompany } from '../billing/enterpriseHost.js';

// Only internal dispatch of a named, allowlisted operation can establish this
// context. It is never serialized, passed in a header or minted as a login.
type Dispatch = { relayBrowser?:boolean; pairedPhone?:boolean; fullPhoneIntelligence?:boolean; user: JwtUser; spaceId: string; method: string; route: string };
const current = new AsyncLocalStorage<Dispatch>();

export function runDelegated<T>(dispatch: Dispatch, run: () => Promise<T>) {
  return current.run(dispatch, run);
}

export function delegatedUser(req: FastifyRequest) {
  const call = current.getStore();
  if (!call || call.method !== req.method || call.route !== req.routeOptions.url) return null;
  return call.user;
}

export function pairedBrowser(req:FastifyRequest){ return !!delegatedUser(req) && current.getStore()?.relayBrowser===true; }

export function phoneRead(req: FastifyRequest) {
  return req.method === 'GET' && !!delegatedUser(req) && current.getStore()?.pairedPhone === true;
}

// This flag comes only from the authenticated phone's database row.
export function hasPhoneIntelligence(req:FastifyRequest){
  return !!delegatedUser(req)&&current.getStore()?.fullPhoneIntelligence===true;
}

// Check the resource's actual workspace even if the author owns both.
export function withinGrant(userId: string, spaceId: string) {
  const call = current.getStore();
  const company = currentCompany();
  return (!company || company.spaces.includes(spaceId)) && (!call || (call.user.id === userId && call.spaceId === spaceId));
}
