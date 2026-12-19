import { z } from 'zod';
import { one } from '../db.js';

// The built-in roles are a floor. Only explicitly listed interactive actions
// can be granted without granting the whole corresponding base role.
export const catalog = {
  relayBrowser: ['Cloud Relay', 'Open remote workspace', 'Pair browsers to read pages and review work. Edits and decisions still require local authorization.'],
  relayMobile: ['Cloud Relay', 'Connect phones remotely', 'Use encrypted SET Connect over Relay. Requires SET Connect access.'],
  relayMcp: ['Cloud Relay', 'Connect remote MCP clients', 'Create scoped remote keys. MCP access and agent policies still apply.'],
  relaySlack: ['Cloud Relay', 'Use Slack through Relay', 'Allow remote Slack delivery for an authorized Hermes binding.'],
  slackWorkspace: ['Integrations', 'Use SET in Slack', 'Link a personal Hermes DM to work through lessons, take quizzes and edit documents you have permission to change. Agent approvals still require the owner.'],
  relayManage: ['Cloud Relay', 'Manage remote access', 'Change enabled channels, inspect activity and revoke devices. Only owners can pair or disconnect a workspace.'],
  pages: ['Pages', 'Create and edit pages', 'Includes renaming and restoring versions. Collection restrictions still apply.'],
  trash: ['Pages', 'Manage trash', 'Move pages to trash and restore them.'],
  share: ['Pages', 'Publish links', 'Create and revoke public page links.'],
  comment: ['Discussion', 'Post comments', 'Write comments and mention teammates.'],
  moderate: ['Discussion', 'Moderate comments', 'Delete comments written by other members.'],
  assign: ['Learning', 'Assign live paths', 'Change rosters and deadlines on live learning paths.'],
  progress: ['Learning', 'View team progress', 'See individual and lesson completion for live assignments.'],
  invite: ['Workspace', 'Invite viewers', 'Add viewers with the workspace defaults. Owner rules still apply in private preview.'],
  reset: ['Workspace', 'Send password reset emails', 'Send a link to a non-owner’s registered email. The recipient chooses the password.'],
  imports: ['Pages', 'Import pages', 'Import Markdown and ZIP archives into the workspace.'],
  templates: ['Pages', 'Manage templates', 'Create and import shared templates.'],
  tasks: ['Pages', 'Update tasks', 'Toggle tasks in workspace pages.'],
  capture: ['Pages', 'Capture notes', 'Save mobile captures to this workspace.'],
  drafts: ['Pages', 'Manage drafts', 'Work with private page drafts. Publishing a copy also requires page authoring.'],
  merge: ['Pages', 'Review page merges', 'Review and resolve conflicting page changes.'],
  subjects: ['Pages', 'Manage subjects', 'Create, rename and delete subject groups.'],
  export: ['Pages', 'Export content', 'Download Markdown, template and workspace ZIP exports. Readers can still copy content.'],
  notebooks: ['Notebooks', 'Manage notebooks', 'Create, change settings and delete notebooks with their sources.'],
  sources: ['Notebooks', 'Manage sources', 'Upload, transcribe, edit, reindex and remove notebook sources.'],
  ragflow: ['Notebooks', 'Configure RAGFlow', 'Link notebook retrieval to an external dataset.'],
  chats: ['Notebooks', 'Delete chats', 'Remove shared chat sessions.'],
  databases: ['Databases', 'Manage databases', 'Create databases, change schema and delete entire databases.'],
  views: ['Databases', 'Manage views', 'Create, edit and delete saved views.'],
  rows: ['Databases', 'Edit rows', 'Add, update and delete records. This also creates, renames and trashes their linked item pages.'],
  autofill: ['Databases', 'Use AI autofill', 'Generate and insert rows using the workspace model.'],
  files: ['Files and media', 'Upload files', 'Add workspace attachments using direct or multipart uploads.'],
  indexFiles: ['Files and media', 'Index files', 'Extract and index text from workspace files.'],
  canvas: ['Files and media', 'Edit canvases', 'Create and modify shared canvases.'],
  models3d: ['Files and media', 'Manage 3D models', 'Upload models and edit annotations or remove models.'],
  library: ['Files and media', 'Import datasets', 'Add library datasets to the workspace.'],
  paths: ['Learning', 'Manage learning paths', 'Create, clone, edit and delete paths.'],
  editions: ['Learning', 'Publish and assign editions', 'Review lessons, publish versioned copies and manage their assignment rosters.'],
  training: ['Learning', 'Develop training', 'Manage training drafts, imports and revisions.'],
  h5p: ['Learning', 'Author H5P activities', 'Edit, import, publish and archive interactive content. Library installation requires an owner.'],
  generate: ['Learning', 'Generate study materials', 'Use AI to create study materials from pages and notebooks.'],
  decks: ['Learning', 'Manage decks', 'Change quiz settings and delete decks.'],
  grading: ['Learning', 'Grade assessments', 'Read learner submissions and answers, grade attempts and export the gradebook.'],
  briefs: ['Learning', 'Deliver briefings', 'Post a briefing to a daily page or deliver it to a channel.'],
  checkpoints: ['Learning', 'Run checkpoints', 'Run page checkpoint exercises.'],
  onboarding: ['Learning', 'Set up learning content', 'Run the workspace onboarding setup.'],
  aiUse: ['AI', 'Use AI chat and agents', 'Chat with notebooks, ask workspace intelligence and run agents. Generation tools have separate permissions.'],
  approvals: ['AI', 'Approve agent actions', 'Approve pending operations for agent runs.'],
  providers: ['AI', 'Manage AI providers', 'Change provider endpoints, models and credentials. Grant only to trusted members.'],
  models: ['AI', 'Configure intelligence', 'Test and configure intelligence models, start indexing and clear shared embeddings.'],
  verifySources: ['AI', 'Review intelligence sources', 'Mark indexed sources as verified or superseded.'],
  research: ['AI', 'Run research', 'Start and manage research jobs.'],
  skills: ['AI', 'Manage skills', 'Create, update, test and delete workspace skills.'],
  gameBuilder: ['AI', 'View Game Builder selection', 'See which local game model is configured. Host administration stays with owners.'],
  code: ['Development', 'Edit code', 'Write and delete files in the code workspace.'],
  runCode: ['Development', 'Run code', 'Execute code in the configured runtime.'],
  codegraph: ['Development', 'Index repositories', 'Build code graphs from repository sources.'],
  builds: ['Development', 'Manage builds', 'Start WandGX builds and variants.'],
  mcpUse: ['MCP', 'Connect MCP clients', 'Authorize clients and use active tokens within their approved scopes.'],
  mcpAudit: ['MCP', 'Inspect MCP activity', 'View usage, logs, tokens and connected agents.'],
  mcpRevoke: ['MCP', 'Revoke MCP tokens', 'Disconnect clients. Also grant inspection to list tokens.'],
  mcpAgents: ['MCP', 'Manage MCP agents', 'Change agent labels and policies, including resuming paused agents. Also grant inspection to list agents.'],
  connect: ['Integrations', 'Use SET Connect', 'Pair and use devices with this workspace.'],
  clip: ['Integrations', 'Use Web Clipper', 'Save clips to this workspace.'],
  channels: ['Integrations', 'Manage channels', 'Configure and remove external messaging destinations.'],
  google: ['Integrations', 'Manage Google Workspace', 'Enable or disable Drive, Gmail and Calendar connections for the workspace.'],
  developmentTools: ['Workspace', 'Manage development tools', 'Enable or disable Coding, Terminal and WandGx Builder.'],
  contentApi: ['Integrations', 'Use content API tokens', 'Issue and use scoped access tokens. API writes still require the built-in editor or owner role.'],
  companion: ['Integrations', 'Manage Companion', 'Issue or revoke companion tokens and remove captures.'],
  teach: ['Integrations', 'Teach Companion', 'Submit teaching tasks to the companion.'],
  memoryLinks: ['Integrations', 'Connect memory', 'Configure personal memory connections. Shared memory policies still apply.'],
  surfaces: ['Workspace', 'Manage learning tools', 'Enable or disable Learning Paths, Canvas, 3D and the dataset library.'],
};
export type Permission = keyof typeof catalog;
export const editorPermissions: Permission[] = ['pages', 'trash', 'share', 'comment', 'assign', 'progress',
  'approvals', 'autofill', 'briefs', 'builds', 'canvas', 'capture', 'chats',
  'checkpoints', 'code', 'codegraph', 'databases', 'decks', 'drafts', 'editions', 'files',
  'gameBuilder', 'generate', 'grading', 'h5p', 'imports', 'indexFiles', 'library',
  'memoryLinks', 'models3d', 'notebooks', 'onboarding', 'paths', 'providers',
  'ragflow', 'research', 'rows', 'runCode', 'skills', 'sources', 'subjects',
  'tasks', 'teach', 'templates', 'training', 'views'];
export const defaultPermissions: Permission[] = ['export', 'aiUse', 'mcpUse', 'connect', 'clip', 'contentApi'];
export const permissions = Object.keys(catalog) as Permission[];
const rules = z.record(z.enum(permissions as [Permission, ...Permission[]]), z.boolean());
const ids = z.array(z.string().uuid()).max(50).refine(a => new Set(a).size === a.length);
export const policySchema = z.object({
  defaults: rules,
  roles: z.array(z.object({
    id: z.string().uuid(), name: z.string().trim().min(1).max(48),
    color: z.string().regex(/^#[a-fA-F0-9]{6}$/), rules,
  }).strict()).max(50),
}).strict().refine(({ roles }) => {
  const names = roles.map(r => r.name.toLowerCase());
  return new Set(names).size === names.length && new Set(roles.map(r => r.id)).size === roles.length &&
    !names.some(name => ['owner','super admin','editor','viewer','everyone'].includes(name));
});
export const assignmentSchema = z.object({ id: z.string().uuid(), roles: ids, overrides: rules }).strict();
type Policy = z.infer<typeof policySchema>;
type Access = Policy & { role: string; custom_roles: string[]; overrides: Policy['defaults'] };

export function effectivePermissions(access: Access): Permission[] {
  if (access.role === 'owner') return permissions;
  const result = { ...access.defaults };
  // Highest role is first in the studio. Apply individual exceptions last.
  for (const role of [...(access.roles ?? [])].reverse()) {
    if (access.custom_roles.includes(role.id)) Object.assign(result, role.rules);
  }
  Object.assign(result, access.overrides);
  return permissions.filter(p => (result[p] ?? defaultPermissions.includes(p)) || (access.role === 'editor' && editorPermissions.includes(p)));
}

// Called only after an active membership check. Never manufacture an editor
// or owner identity for downstream calls, billing, service or agent clients.
export async function hasGrant(spaceId: string, userId: string, permission: Permission) {
  const access = await one<Access>(
    `SELECT m.role, m.custom_roles, m.overrides, a.roles, a.defaults
     FROM memberships m LEFT JOIN workspace_access a ON a.space_id=m.space_id
     WHERE m.space_id=$1 AND m.user_id=$2`, [spaceId, userId]);
  return !!access && effectivePermissions(access).includes(permission);
}
