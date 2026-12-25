import { describe, expect, it } from 'vitest';
import { canAskAcrossSources, canUseMcp, drawerPosition, drawerWidth, workspaceScreen, workspaceSection, workspaceTitle } from './workspaceNavigation';

describe('workspace navigation', () => {
  it('distinguishes a personal Copilot from permission to connect an external agent', () => {
    const chat = { role: 'viewer' as const, permissions: ['aiUse'] };
    expect(canAskAcrossSources(chat)).toBe(true);
    expect(canUseMcp(chat)).toBe(false);
    expect(canUseMcp({ role: 'editor', permissions: [] })).toBe(false);
    expect(canUseMcp({ role: 'viewer', permissions: ['mcpUse'] })).toBe(true);
    expect(canUseMcp({ role: 'owner', permissions: [] })).toBe(true);
    expect(canUseMcp({ role: 'viewer' })).toBe(true);
  });

  it('keeps detail views in their collections without showing internal identifiers', () => {
    expect(workspaceSection('notebook/private-id/deck/other-id')).toBe('notebooks');
    expect(workspaceSection('db/123')).toBe('databases');
    expect(workspaceSection('page/123')).toBe('pages');
    expect(workspaceSection('practice')).toBe('tasks');
    expect(workspaceSection('learning')).toBe('tasks');
    expect(workspaceTitle('learning', '')).toBe('My learning');
    expect(workspaceTitle('practice', '?path=123&view=plan')).toBe('Review plan');
    expect(workspaceTitle('page/123', '')).toBe('Pages');
    expect(workspaceTitle('unknown/123', '')).toBe('Workspace');
    expect(workspaceTitle('constructor', '')).toBe('Workspace');
  });

  it('names the active screen for Copilot without treating every new view as Home', () => {
    const root = '/app/space/space-id/';
    for (const [path, name] of [
      ['', 'Home'], ['learning', 'My learning'], ['tasks', 'My Tasks'], ['inbox', 'Inbox'],
      ['workflows', 'Workflows'], ['knowledge-health', 'Knowledge health'], ['docs', 'Help'],
      ['notebook/n/deck/d', 'Study deck'], ['notebook/n', 'Research notebook'], ['page/p', 'Page editor'],
      ['db/d', 'Database'], ['model/m', '3D viewer'], ['h5p/a', 'H5P activity editor'],
      ['research/r', 'Research run'], ['research/r/paper', 'Paper'], ['mystery', 'Workspace'],
    ]) expect(workspaceScreen(root + path, '?q=private')).toBe(name);
    expect(workspaceScreen(root + 'practice/', '?view=plan&path=private')).toBe('Review plan');
    expect(workspaceScreen(root + 'practice', '?view=challenge')).toBe('Daily challenge');
    expect(workspaceSection('knowledge-health')).toBe('pages');
  });

  it('matches the tabs a member can see, ignoring private or unavailable query values', () => {
    const root = '/app/space/space-id/';
    const viewer = { role: 'viewer', permissions: [] };
    const owner = { role: 'owner' };
    const delegate = { role: 'viewer', permissions: ['mcpAudit', 'aiUse'] };
    const settings = root + 'settings';
    expect(workspaceScreen(settings, '?tab=health', viewer)).toBe('Settings');
    expect(workspaceScreen(settings, '?tab=health', owner)).toBe('System health');
    expect(workspaceScreen(settings, '?tab=mcp&connect=manage', viewer)).toBe('Connections & MCP / Agents');
    expect(workspaceScreen(settings, '?tab=mcp&connect=manage', delegate)).toBe('Connections & MCP / Manage');
    expect(workspaceScreen(settings, '?tab=mcp&connect=private', owner)).toBe('Connections & MCP / Agents');
    expect(workspaceScreen(settings, '?tab=mcp&connect=api&token=private', viewer)).toBe('Connections & MCP / API');
    expect(workspaceScreen(root + 'workflows', '?view=agent', viewer)).toBe('Workflows');
    expect(workspaceScreen(root + 'workflows', '?view=agent', delegate)).toBe('Workflows / Ask across sources');
  });

  it('tracks swipes directly, resists overdrag and respects reduced motion', () => {
    expect(drawerPosition(false, 50, false)).toBe(50 - drawerWidth);
    expect(drawerPosition(true, -50, false)).toBe(-50);
    expect(drawerPosition(false, -10, false)).toBe(-drawerWidth);
    expect(drawerPosition(true, -400, false)).toBe(-drawerWidth);
    expect(drawerPosition(false, drawerWidth, false)).toBe(0);
    expect(drawerPosition(true, 1000, false)).toBeLessThan(12);
    expect(drawerPosition(true, 1000, false)).toBeGreaterThan(drawerPosition(true, 50, false));
    expect(drawerPosition(true, 50, true)).toBe(0);
  });
});
