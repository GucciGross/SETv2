import { useNavigate } from 'react-router-dom';
import {
  BookOpen, Bot, Compass, Cpu, FileText, GraduationCap, Home, Inbox, KeyRound, ListTodo, Network,
  FolderOpen, HeartPulse, Plug, Radar, Send, Settings, Workflow, type LucideIcon,
} from 'lucide-react';
import { canAskAcrossSources, canUseMcp } from '../lib/workspaceNavigation';
import { agentTaskPath, hasAgentWork } from '../lib/inbox';
import { matchesShortcut } from '../lib/workspaceSearch';
import { useApp } from '../stores/app';
import { customizeBot } from './BotCustomizer';
import { openGuide } from './onboarding/QuickGuide';

export interface Command {
  kind: 'command';
  title: string;
  icon: LucideIcon;
  run: () => void | Promise<void>;
  writes?: boolean;
}

/** Safe destinations shared by the sidebar and command palette. Search the
 * words people use as well as the labels they will see at the destination. */
export function useWorkspaceShortcuts(spaceId: string, query: string) {
  const navigate = useNavigate();
  const space = useApp(s => s.spaces.find(space => space.id === spaceId));
  const pathsEnabled = useApp(s => s.currentSpaceId === spaceId && s.surfaces.paths);
  const shortcuts: Command[] = [];
  const add = (icon: LucideIcon, title: string, destination: string | Command['run'], aliases = '') => {
    if (matchesShortcut(query, title, aliases)) shortcuts.push({
      kind: 'command', title, icon,
      run: typeof destination === 'string' ? () => navigate('/app/space/' + spaceId + destination) : destination,
    });
  };

  add(Home, 'Home', '', 'dashboard recent work start');
  add(Inbox, 'Inbox', '/inbox', 'notifications approvals mentions alerts unread updates');
  if (hasAgentWork(space)) {
    add(Bot, 'SET agent', agentTaskPath + '&setup=set', 'connect automatic background pickup without terminal');
    if (query.trim()) {
      add(Send, 'Assign to agent', agentTaskPath, 'request send work');
      add(Radar, 'Watching · Agent work', '/inbox?view=agents&filter=watching', 'active watches manage updates stop pin');
    }
  }
  add(Workflow, 'Workflows', '/workflows', 'run plan checklist daily brief');
  if (space && canAskAcrossSources(space)) {
    add(Bot, 'Ask across sources', '/workflows?view=agent', 'compare pages notebooks reading list agent handoff');
  }
  add(ListTodo, 'My Tasks', '/tasks', 'assignments assigned due next task to-do todo');
  add(FolderOpen, 'Task brief', '/tasks?brief=1', 'my prepare priorities suggestions next references');
  if (pathsEnabled) {
    add(GraduationCap, 'Learning Paths', '/paths', 'courses lessons training');
    add(GraduationCap, 'My learning', '/learning', 'study progress mastery milestones weekly goal');
    add(GraduationCap, 'Practice', '/practice', 'review study');
  }
  add(FileText, 'Pages', '/pages', 'documents notes');
  if (space && (space.role === 'owner' || space.role === 'editor' || space.permissions?.includes('pages'))) {
    add(HeartPulse, 'Knowledge health', '/knowledge-health', 'broken links duplicates older pages sources review');
  }
  add(BookOpen, 'Notebooks', '/notebooks', 'research');
  add(Network, 'Graph', '/graph');
  add(Compass, 'Quick guide and tour', openGuide, 'help onboarding replay welcome getting started walkthrough');
  add(BookOpen, 'Search help', '/docs', 'documentation docs manual user guide instructions troubleshooting');
  add(Bot, 'Customize bot and mascot', customizeBot, 'my bots avatar pet look costume wardrobe change name');
  if (space && canUseMcp(space)) {
    add(Plug, 'Connect an agent with MCP', '/settings?tab=mcp', 'connections agents setup codex claude cursor hermes');
  }
  if (space && (space.role === 'owner' || !space.permissions || space.permissions.includes('contentApi'))) {
    add(KeyRound, 'Create a Content API key', '/settings?tab=mcp&connect=api', 'connect keys tokens scripts');
  }
  add(Plug, 'My access and connected apps', '/settings?tab=mcp&connect=access', 'connections permissions revoke disconnect');
  add(Cpu, 'AI providers', '/settings?tab=providers', 'setup connect copilot chatgpt models voice');
  if (space?.role === 'owner') add(HeartPulse, 'System health', '/settings?tab=health', 'status diagnostics service checks backups indexing');
  add(BookOpen, 'Docs', '/docs', 'documentation help');
  add(Settings, 'Settings', '/settings', 'preferences');
  return { shortcuts, pathsEnabled };
}
