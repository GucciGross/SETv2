import { AsyncLocalStorage } from 'node:async_hooks';

export type Actor = { tokenId?:string; apiId?:string; id: string; name: string; tool: string; spaceId: string; userId: string };
export const mcpActor = new AsyncLocalStorage<Actor>();

export function pageActor(spaceId: string, userId?: string) {
  const actor = mcpActor.getStore();
  return actor && actor.spaceId === spaceId && actor.userId === userId ? actor : undefined;
}

// This context exists only during an internally injected MCP request.
export const remoteMcp = new AsyncLocalStorage<{
  sub: string;
  space: string;
  client_id: string;
  scope: string;
  slack: boolean;
}>();
