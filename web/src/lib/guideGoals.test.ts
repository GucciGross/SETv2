import { describe, expect, it } from 'vitest';
import { activeGuideStep, guideGoals } from './guideGoals';
import type { Space } from '../stores/app';

const member: Space = { id: 'one', name: 'First team', kind: 'team', icon: '', role: 'viewer', permissions: [] };
const ids = (overrides: Partial<Space> = {}, paths = true) =>
  guideGoals({ ...member, ...overrides }, paths).map(goal => goal.id);

describe('Quick guide destinations', () => {
  it('rebuilds choices from the active workspace and its permissions', () => {
    expect(ids()).toEqual(['tasks', 'read', 'study', 'access']);
    expect(ids({ permissions: ['pages', 'contentApi'] }, false)).toEqual(['tasks', 'write', 'notebooks', 'api']);
    expect(ids({ procedureManager: true, permissions: ['mcpUse'] })).toEqual(['tasks', 'manage', 'read', 'agent']);
    expect(ids({ role: 'owner' }, false)).toEqual(['tasks', 'write', 'enable', 'agent', 'assign']);
    expect(ids({ role: 'editor' })).toEqual(['tasks', 'write', 'train', 'access']);
  });

  it('guides eligible editors from a draft to the receipt without restoring access after a role change', () => {
    const access = { permissions: ['mcpUse'] };
    const goals = guideGoals({ ...member, ...access, role: 'editor' }, true);
    const assign = goals.find(g => g.id === 'assign')!.steps;
    expect(assign[0].to).toBe('/inbox?view=agents&new=1');
    expect(assign[0].hint).toContain('Automatic pickup');
    expect(assign[0].hint).toContain('Run in SET');
    expect(assign[0].hint).not.toContain('listener');
    expect(goals.find(g => g.id === 'agent')!.steps[2].hint).toContain('Automatic pickup');
    const viewer = guideGoals({ ...member, ...access }, true);
    expect(viewer.find(g => g.id === 'agent')!.steps[2].hint).not.toContain('Automatic pickup');
    expect(activeGuideStep(assign, '/inbox', '?view=agents&new=1')).toBe(0);
    expect(activeGuideStep(assign, '/inbox', '?view=agents&requestId=receipt')).toBe(1);
    expect(activeGuideStep(assign, '/inbox', '?view=agents')).toBe(1);
    expect(activeGuideStep(assign, '/inbox', '?view=unread')).toBe(-1);
    expect(activeGuideStep(assign, '/settings', '?tab=mcp&connect=access')).toBe(2);
    expect(ids(access)).not.toContain('assign');
    expect(ids({ role: 'editor', permissions: ['contentApi'] })).not.toContain('assign');
  });

  it('matches only the intended view and stops on an unrelated route', () => {
    const goals = guideGoals({ ...member, role: 'owner' }, true);
    const connect = goals.find(g => g.id === 'agent')!.steps;
    expect(activeGuideStep(connect, '/settings', '?tab=mcp')).toBe(0);
    expect(activeGuideStep(connect, '/settings', '?connect=access&tab=mcp')).toBe(1);
    expect(activeGuideStep(connect, '/settings', '?connect=agents&tab=mcp')).toBe(2);
    expect(connect[2].title).toBe('Try a task');
    expect(activeGuideStep(connect, '/settings', '?connect=api&tab=mcp')).toBe(-1);
    const agentOnly = guideGoals({ ...member, permissions: ['mcpUse'] }, true);
    expect(agentOnly.find(g => g.id === 'agent')?.label).toBe('Connect an agent');
    expect(activeGuideStep(connect, '/settings', '?tab=surfaces')).toBe(-1);
    const training = goals.find(g => g.id === 'train')!.steps;
    expect(activeGuideStep(training, '/paths', '?import')).toBe(0);
    expect(activeGuideStep(training, '/paths', '')).toBe(1);
    expect(activeGuideStep(training, '/paths', '?alignment')).toBe(2);
    expect(activeGuideStep(training, '/paths', '?import&alignment')).toBe(-1);
    expect(activeGuideStep(training, '/paths/editing', '')).toBe(-1);
  });
});
