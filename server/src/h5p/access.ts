import { z } from 'zod';
import { getRole, type Role } from '../lib/http.js';
import { hasGrant } from '../spaces/permissions.js';
import { StudioError } from './domain.js';

export async function spaceRole(spaceId: string, userId: string, min: Role = 'viewer'): Promise<Role> {
  z.string().uuid().parse(spaceId);
  let role = await getRole(userId, spaceId);
  if (role === 'viewer' && await hasGrant(spaceId, userId, 'h5p')) role = 'editor';
  if (!role) throw new StudioError(404, 'Workspace not found.');
  if ((min === 'editor' && role === 'viewer') || (min === 'owner' && role !== 'owner')) throw new StudioError(403, `Requires ${min} access.`);
  return role;
}
