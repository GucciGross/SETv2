import { describe, expect, it } from 'vitest';
import { drawerPosition, drawerWidth, workspaceSection, workspaceTitle } from './workspaceNavigation';

describe('workspace navigation', () => {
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
