import type { Space } from '../stores/app';

export type GuideStep = { title: string; to: string; hint: string };
export type GuideGoal = {
  id: 'tasks' | 'manage' | 'write' | 'read' | 'train' | 'study' | 'enable' | 'notebooks' | 'agent' | 'api' | 'access';
  label: string;
  steps: [GuideStep, GuideStep, GuideStep];
};

export function guideGoals(space: Space, paths: boolean): GuideGoal[] {
  const editor = space.role === 'owner' || space.role === 'editor';
  const can = (permission: string) => space.role === 'owner' || !!space.permissions?.includes(permission);
  const inbox = { title: 'Inbox', to: '/inbox', hint: 'Check mentions and assignments. Use the envelope to save an update as unread for later.' };
  const home = { title: 'Home', to: '', hint: 'Come back here to pick up your work. Choose Quick guide to try another goal or replay the tour.' };
  const read = { title: 'Pages', to: '/pages', hint: 'Open a shared page. Use Search workspace if you already know its title.' };
  const books = { title: 'Notebooks', to: '/notebooks', hint: 'Choose a notebook and open a source. You can read it without connecting an AI provider.' };
  const tasks = { title: 'My Tasks', to: '/tasks', hint: paths
    ? 'Open an assignment to resume the next lesson. If none appear, check that you’re in your team workspace.'
    : 'Open a checklist item to see the original page. If your list is empty, try Inbox for updates.' };
  const alignment = { title: 'Team follow-up', to: '/paths?alignment', hint: 'Choose an approved procedure. Review the current release and which learners need follow-up.' };
  const access = { title: 'My access', to: '/settings?tab=mcp&connect=access', hint: 'Match the app and installation ID. Review its permissions and disconnect any setup you no longer use.' };
  const verify = { title: 'Inbox', to: '/inbox', hint: 'Review your updates here. Make decisions about a pending Copilot action in its original chat.' };
  const list: GuideGoal[] = [{ id: 'tasks', label: 'Find my work', steps: [tasks, inbox, home] }];
  if (paths && space.procedureManager) list.push({ id: 'manage', label: 'Team follow-up', steps: [alignment, inbox, home] });
  if (editor || can('pages')) list.push({ id: 'write', label: 'Write a page', steps: [
    { title: 'Pages', to: '/pages', hint: 'Choose New page, name it, and add a first line. Type [[ to link to another page.' },
    { title: 'Knowledge health', to: '/knowledge-health', hint: 'Check missing links and duplicate titles. Open a page to review it before making changes.' },
    { title: 'Graph', to: '/graph', hint: 'Find your page and follow its connections to related topics.' },
  ] });
  else list.push({ id: 'read', label: 'Read a page', steps: [read, books, home] });
  if (paths && !space.procedureManager) {
    list.push(editor ? { id: 'train', label: 'Create training', steps: [
      { title: 'Import training', to: '/paths?import', hint: 'Select your source, check the proposed lessons, then save a draft when ready.' },
      { title: 'Learning Paths', to: '/paths', hint: 'Open the draft and check each lesson in order. Confirm the audience before assigning it.' },
      alignment,
    ] } : { id: 'study', label: 'Explore learning paths', steps: [
      { title: 'Learning Paths', to: '/paths', hint: 'Choose a path and open the first lesson. You can leave and return to it later.' },
      { title: 'My learning', to: '/learning', hint: 'See your progress this week. Choose a study goal or open a topic that needs review.' }, tasks,
    ] });
  } else if (!paths) {
    list.push(can('surfaces') ? { id: 'enable', label: 'Set up training', steps: [
      { title: 'Work surfaces', to: '/settings?tab=surfaces', hint: 'Enable Learning Paths if your team wants to create and assign lessons. Return to Quick guide for the training steps.' },
      inbox, home,
    ] } : { id: 'notebooks', label: 'Explore notebooks', steps: [books, read, home] });
  }
  if (!space.permissions || can('mcpUse')) list.push({ id: 'agent', label: 'Connect an agent or script', steps: [
    { title: 'Connections & MCP', to: '/settings?tab=mcp', hint: 'Choose guided setup and your app. Complete sign-in in that app, then verify your connection here.' },
    access, verify,
  ] });
  else if (can('contentApi')) list.push({ id: 'api', label: 'Connect a script', steps: [
    { title: 'Content API', to: '/settings?tab=mcp&connect=api', hint: 'Choose only the access your script needs. Store the key privately and test a read first.' },
    access, home,
  ] });
  else list.push({ id: 'access', label: 'Review connected apps', steps: [access, inbox, home] });
  return list;
}

// URLs are always generated from current roles and surfaces. A remembered ID
// cannot supply its own destination or revive a goal that is no longer allowed.
export function activeGuideStep(steps: GuideStep[], route: string, search: string) {
  const params = new URLSearchParams(search);
  return steps.findIndex(step => {
    const [path, query] = step.to.split('?');
    if (path !== route) return false;
    const expected = new URLSearchParams(query);
    return Array.from(expected).every(([k, v]) => params.get(k) === v)
      && ['connect', 'import', 'alignment'].every(k => expected.has(k) || !params.has(k));
  });
}
