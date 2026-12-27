import type { Space } from '../stores/app';
import { agentTaskPath, hasAgentWork } from './inbox';
import { canImportTraining } from './learningPaths';
import { canUseMcp } from './workspaceNavigation';

export type GuideStep = { title: string; to: string; hint?: string; continueInView?: boolean };
export type GuideGoal = {
  id: 'tasks' | 'manage' | 'write' | 'read' | 'train' | 'study' | 'enable' | 'notebooks' | 'agent' | 'api' | 'access' | 'assign';
  label: string;
  steps: [GuideStep, GuideStep, ...GuideStep[]];
};

export function guideGoals(space: Space, paths: boolean, activeId?: string): GuideGoal[] {
  const editor = space.role === 'owner' || space.role === 'editor';
  const can = (permission: string) => space.role === 'owner' || !!space.permissions?.includes(permission);
  const inbox = { title: 'Inbox', to: '/inbox', hint: 'Mark updates unread to revisit them later.' };
  const home = { title: 'Home', to: '', hint: 'Reopen Quick guide to try another goal or replay the tour.' };
  const read = { title: 'Pages', to: '/pages', hint: 'Use Search workspace to find a page by title.' };
  const books = { title: 'Notebooks', to: '/notebooks', hint: 'Open a notebook to read its sources. No AI connection required.' };
  const tasks = { title: 'My Tasks', to: '/tasks', hint: paths
    ? 'Open an assignment to resume it. Missing one? Check your team workspace.'
    : 'Open a task to see its page. Check Inbox for updates.' };
  const alignment = { title: 'Team follow-up', to: '/paths?alignment', hint: 'Choose an approved procedure to see who needs follow-up.' };
  const access = { title: 'My access', to: '/settings?tab=mcp&connect=access', hint: 'Match the installation ID in your app. Disconnect apps you no longer use.' };
  const tryTask = { title: 'Try a task', to: '/settings?tab=mcp&connect=agents&setup=app', hint: hasAgentWork(space)
    ? 'For a Read and reply app, choose Automatic pickup → Run in SET to get replies in your Inbox.'
    : 'Choose a task and send its request to your app. Check the result there.' };
  const list: GuideGoal[] = [{ id: 'tasks', label: 'Find my work', steps: [tasks, inbox, home] }];
  if (paths && space.procedureManager) list.push({ id: 'manage', label: 'Team follow-up', steps: [alignment, inbox, home] });
  if (editor || can('pages')) list.push({ id: 'write', label: 'Write a page', steps: [
    { title: 'Pages', to: '/pages', hint: 'Choose New page. Type [[ to link to another page.' },
    { title: 'Knowledge health', to: '/knowledge-health', hint: 'Review broken links and duplicate titles before you edit.' },
    { title: 'Graph', to: '/graph', hint: 'Follow a link to a related page.' },
  ] });
  else list.push({ id: 'read', label: 'Read a page', steps: [read, books, home] });
  // Keep setup open across the setting change, but never after losing access.
  if (can('surfaces') && (!paths || activeId === 'enable')) {
    list.push({ id: 'enable', label: 'Set up training', steps: [
      { title: 'Work surfaces', to: '/settings?tab=surfaces', continueInView: true, hint: paths
        ? 'Learning Paths is on. Choose Open Learning Paths below.'
        : 'Turn on Learning Paths for this workspace.' },
      { title: 'Learning Paths', to: '/paths', hint: canImportTraining(space)
        ? 'Use Import training to preview lessons before you share them.'
        : can('paths') ? 'Choose New path to put pages in lesson order.' : 'Open a path to start a lesson.' },
    ] });
  } else if (paths && !space.procedureManager) {
    list.push(canImportTraining(space) ? { id: 'train', label: 'Create training', steps: [
      { title: 'Import training', to: '/paths?import', continueInView: true,
        hint: 'Drafts are private. Creating a path shares its lesson pages with this workspace.' },
      { title: 'Learning Paths', to: '/paths', hint: space.permissions?.includes('assign') ?? editor
        ? 'Resume a draft to keep editing, or assign a path when it’s ready.'
        : 'Resume a draft to keep editing, or open a path to review its lessons.' },
    ] } : { id: 'study', label: 'Explore learning paths', steps: [
      { title: 'Learning Paths', to: '/paths', hint: 'Start a lesson or resume one in progress.' },
      { title: 'My learning', to: '/learning', hint: 'Choose a study goal or review a topic.' }, tasks,
    ] });
  } else if (!paths) {
    list.push({ id: 'notebooks', label: 'Explore notebooks', steps: [books, read, home] });
  }
  if (hasAgentWork(space)) list.push({ id: 'assign', label: 'Use the SET agent', steps: [
    { title: 'Use the SET agent', to: agentTaskPath + '&setup=set', continueInView: true, hint: 'Choose a task. Turn on Inbox updates to follow changes.' },
    { title: 'Agent work', to: '/inbox?view=agents', hint: 'Open a reply to save it or follow changes.' },
    { title: 'My access', to: access.to, hint: 'Review what the SET agent can do. You can disconnect it here.' },
  ] });
  const app = canUseMcp(space);
  const script = !space.permissions || can('contentApi');
  if (app) list.push({ id: 'agent', label: 'Connect an MCP app', steps: [
    { title: 'Connections & MCP', to: '/settings?tab=mcp&setup=app', hint: 'Choose your app under Setup method. Check the workspace and sign in yourself.' },
    access, tryTask,
  ] });
  if (script) list.push({ id: 'api', label: 'Set up an API key', steps: [
    { title: 'Content API', to: '/settings?tab=mcp&connect=api', hint: 'Limit the key to one task. Store it privately and test a read first.' },
    { title: 'My access', to: access.to, hint: 'Check the key’s tools and expiry. Revoke unused keys.' }, home,
  ] });
  if (!app && !script) list.push({ id: 'access', label: 'Review connected apps', steps: [access, inbox, home] });
  return list;
}

// URLs are always generated from current roles and surfaces. A remembered ID
// cannot supply its own destination or revive a goal that is no longer allowed.
export function activeGuideStep(steps: GuideStep[], route: string, search: string) {
  const params = new URLSearchParams(search);
  if (route === '/paths' && ['draft', 'revision', 'compare', 'procedure', 'edition'].some(k => params.has(k))) return -1;
  return steps.findIndex(step => {
    const [path, query] = step.to.split('?');
    if (path !== route) return false;
    const expected = new URLSearchParams(query);
    return Array.from(expected).every(([k, v]) => params.get(k) === v)
      && ['connect', 'import', 'alignment', 'new'].every(k => expected.has(k) || !params.has(k));
  });
}
