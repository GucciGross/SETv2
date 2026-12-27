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
    expect(ids({ role: 'owner' }, false)).toEqual(['tasks', 'write', 'enable', 'assign', 'agent', 'api']);
    expect(ids({ role: 'editor' })).toEqual(['tasks', 'write', 'train', 'access']);
    expect(ids({ permissions: ['training'] })).toEqual(['tasks', 'read', 'train', 'access']);
  });

  it('leaves page creation to the writer and explains team visibility before writing', () => {
    const writer = { ...member, permissions: ['pages'] };
    const prompt = (space: Space) => guideGoals(space, false).find(g => g.id === 'write')!.steps;
    expect(prompt(writer)).toMatchObject([{ to: '/pages', continueInView: true }]);
    expect(prompt(writer)[0].hint).toContain('Everyone in this workspace');
    expect(prompt({ ...writer, kind: 'personal' })[0].hint).toContain('press Enter');
  });

  it('keeps setup through activation only while the member can manage learning tools', () => {
    const manager = { ...member, permissions: ['surfaces'] };
    const setup = (space: Space, paths: boolean) =>
      guideGoals(space, paths, 'enable').find(g => g.id === 'enable');
    expect(setup(manager, false)?.steps[0].to).toBe('/settings?tab=surfaces');
    const enabled = setup(manager, true)!.steps;
    expect(enabled.map(step => step.to)).toEqual(['/settings?tab=surfaces', '/paths']);
    expect(enabled[1].hint).not.toContain('Import training');
    expect(ids(manager)).not.toContain('enable');
    expect(setup(member, true)).toBeUndefined();
    expect(setup(member, false)).toBeUndefined();
    const trainer = guideGoals({ ...member, permissions: ['training'] }, true).find(g => g.id === 'train')!;
    expect(trainer.steps[1].hint).not.toContain('assign');
    expect(guideGoals(member, true, 'train').some(g => g.id === 'train')).toBe(false);
  });

  it('guides eligible editors from a draft to the receipt without restoring access after a role change', () => {
    const access = { permissions: ['mcpUse'] };
    const goals = guideGoals({ ...member, ...access, role: 'editor' }, true);
    const assign = goals.find(g => g.id === 'assign')!.steps;
    expect(assign[0].to).toBe('/inbox?view=agents&new=1&setup=set');
    expect(assign[0].hint).toContain('Inbox updates');
    expect(goals.find(g => g.id === 'api')).toBeUndefined();
    expect(assign[0].hint).not.toContain('listener');
    expect(goals.find(g => g.id === 'agent')!.steps[2].hint).toContain('Automatic pickup');
    const viewer = guideGoals({ ...member, ...access }, true);
    expect(viewer.find(g => g.id === 'agent')!.steps[2].hint).not.toContain('Automatic pickup');
    expect(activeGuideStep(assign, '/inbox', '?view=agents&new=1&setup=set')).toBe(0);
    expect(activeGuideStep(assign, '/inbox', '?view=agents&new=1')).toBe(-1);
    expect(activeGuideStep(assign, '/inbox', '?view=agents&requestId=receipt')).toBe(1);
    expect(activeGuideStep(assign, '/inbox', '?view=agents')).toBe(1);
    expect(activeGuideStep(assign, '/inbox', '?view=unread')).toBe(-1);
    expect(activeGuideStep(assign, '/settings', '?tab=mcp&connect=access')).toBe(2);
    expect(ids(access)).not.toContain('assign');
    expect(ids({ role: 'editor', permissions: ['contentApi'] })).not.toContain('assign');
  });

  it('keeps SET, MCP and API setup separate for the same member and workspace', () => {
    const options = guideGoals({ ...member, permissions: ['mcpUse', 'contentApi'], role: 'editor' }, false);
    const targets = options.slice(-3).map(goal => goal.steps[0].to);
    expect(targets).toEqual(['/inbox?view=agents&new=1&setup=set', '/settings?tab=mcp&setup=app', '/settings?tab=mcp&connect=api']);
    for (const goal of options.slice(-3)) {
      expect(activeGuideStep(goal.steps, '/settings', '?tab=mcp&connect=access')).toBe(goal.id === 'assign' ? 2 : 1);
      for (const path of targets) {
        const [name, query] = path.split('?');
        expect(activeGuideStep(goal.steps, name, '?' + query)).toBe(path === goal.steps[0].to ? 0 : -1);
      }
    }
  });

  it('matches only the intended view and stops on an unrelated route', () => {
    const goals = guideGoals({ ...member, role: 'owner' }, true);
    const connect = goals.find(g => g.id === 'agent')!.steps;
    expect(activeGuideStep(connect, '/settings', '?tab=mcp&setup=app')).toBe(0);
    expect(activeGuideStep(connect, '/settings', '?tab=mcp')).toBe(-1);
    expect(activeGuideStep(connect, '/settings', '?connect=access&tab=mcp')).toBe(1);
    expect(activeGuideStep(connect, '/settings', '?connect=agents&tab=mcp&setup=app')).toBe(2);
    expect(connect[2].title).toBe('Try a task');
    expect(activeGuideStep(connect, '/settings', '?connect=api&tab=mcp')).toBe(-1);
    const agentOnly = guideGoals({ ...member, permissions: ['mcpUse'] }, true);
    expect(agentOnly.find(g => g.id === 'agent')?.label).toBe('Connect an MCP app');
    expect(activeGuideStep(connect, '/settings', '?tab=surfaces')).toBe(-1);
    const training = goals.find(g => g.id === 'train')!.steps;
    expect(activeGuideStep(training, '/paths', '?import')).toBe(0);
    expect(activeGuideStep(training, '/paths', '')).toBe(1);
    expect(activeGuideStep(training, '/paths', '?saved=id')).toBe(1);
    for (const view of ['alignment', 'draft=id', 'revision=id', 'procedure=id', 'compare=id', 'edition=id']) {
      expect(activeGuideStep(training, '/paths', '?' + view)).toBe(-1);
    }
    expect(activeGuideStep(training, '/paths', '?import&alignment')).toBe(-1);
    expect(activeGuideStep(training, '/paths/editing', '')).toBe(-1);
  });
});
