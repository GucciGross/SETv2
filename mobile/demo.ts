import Constants from 'expo-constants';
export const go = Constants.executionEnvironment === 'storeClient';
export const demoOrigin = 'demo://local';
export const demoSpace = { id: 'demo', name: 'Demo · On this device', role: 'owner' as const };
const page = (id: string, title: string, markdown: string) => ({
  id,
  title,
  markdown,
  space_id: 'demo',
  revision: '1',
  updated_at: new Date().toISOString(),
  is_template: false,
});
let notes = [
  page(
    'guide',
    'Start here',
    'Try editing this note, then create one of your own. This preview lives in memory and resets on sign-out or reload.',
  ),
  page(
    'workshop',
    'Workshop checklist',
    'Confirm the room. Print the exercises. Share the slides with the group.',
  ),
];
const initial = notes;
export function preview(path: string, body: any, method: string) {
  if (path === '/auth/logout') {
    notes = initial;
    return {};
  }
  if (path.endsWith('/pages')) return { pages: notes };
  if (path.endsWith('/mytasks'))
    return {
      paths: [{ id: 'one', title: 'Prepare for the workshop', done: 0, total: 1, nextPageId: 'workshop',
        nextIndex: 0, nextPageTitle: 'Workshop checklist' }],
    };
  if (path.endsWith('/procedure-tasks')) return { tasks: [] };
  if (path.endsWith('/mcp/agents'))
    return {
      agents: [
        { id: 'a', label: 'Hermes', policy: 'observe', sponsor: 'Demo' },
        { id: 'b', label: 'Codex', policy: 'pages', sponsor: 'Demo' },
      ],
    };
  if (path.includes('/activity'))
    return {
      activities: [
        {
          id: 'one',
          actor_name: 'Demo',
          type: 'agent_edit',
          created_at: initial[1].updated_at,
          payload: { agentName: 'Codex', title: 'Workshop checklist' },
        },
      ],
    };
  if (path.endsWith('/capture')) {
    notes = [page(body.requestId, body.title, body.markdown), ...notes];
    return {};
  }
  const current = notes.find((n) => path.split('?')[0] === '/pages/' + n.id);
  if (!current) throw Error('Unavailable in preview.');
  if (method !== 'PATCH') return { page: current };
  if (body.revision !== current.revision) throw Error('Reopen this page to see changes.');
  const saved = {
    ...current,
    markdown: body.markdown,
    revision: String(Number(current.revision) + 1),
    updated_at: new Date().toISOString(),
  };
  notes = [saved, ...notes.filter((n) => n.id !== current.id)];
  return { page: saved };
}
