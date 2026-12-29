import { documentTools } from '../operations/documents.js';
import { replayChanges } from './replay.js';
import { trainingTools } from '../operations/training.js';
import { workTools } from '../operations/work.js';
import { memoReads, memoWrites, voiceTools } from '../operations/voice.js';
import { setupWorkspace, setupWrites } from '../operations/setup.js';
import { sopReads, sopTools } from '../operations/sop.js';
import { tagTools } from '../operations/tags.js';
import { outputSchemas } from '../operations/results.js';
import { alertTools } from '../operations/alerts.js';
import { slackTools } from '../operations/slack.js';
import { presentation } from '../operations/cards.js';
import { TOOLS as WORKSPACE_TOOLS } from './workspace-tools.js';
import type { ToolCtx } from './workspace-tools.js';
import { SKILL_LAB_TOOLS } from '../skills/lab-tools.js';
import { CANVAS_TOOLS } from '../canvas/tools.js';
import { syncSurfaces, readDependencies } from '../operations/surfaceEvents.js';
import { observationReads, observationTools } from '../observations/tools.js';
import { issueTools } from '../issues/tools.js';
import { captureTools, linkReads } from '../notes/capture.js';
import { noteTools } from '../notes/tools.js';
import { LEARNING_TOOLS } from '../learning/tools.js';
import { DRAFT_TOOLS } from '../drafts/tools.js';
import { BILLING_TOOLS } from '../billing/tools.js';
import { actionTool } from './actions.js';
import { privateActions } from './private-actions.js';
import { learningActions } from './learning-actions.js';
import { knowledgeActions } from './knowledge-actions.js';
import { workspaceActions } from './workspace-actions.js';
import { FILE_TOOLS } from '../files/tools.js';
import { HANDOFF_TOOLS } from './handoffs.js';
import { isCloud } from '../lib/cloud-access.js';
export type { ToolCtx } from './workspace-tools.js';

// Both transports must check every requested effect on the calling installation.
export function relatedTools(name: string, args: unknown) {
  if (name === 'list_workspace_agents' && (args as { issues?: boolean })?.issues)
    return { writes: [], reads: ['read_issue'] };
  if (name === 'handoff_issue') {
    const target = (args as { assignee?: { kind?: string } })?.assignee;
    return { writes: ['update_issue', 'create_handoff'],
      reads: ['read_issue', ...(target?.kind === 'agent' ? ['list_workspace_agents'] : [])] };
  }
  return {
    writes: name === 'link_private_note' ? ['edit_private_note'] : name === 'submit_issue' ? ['complete_handoff'] : name === setupWorkspace.name ? setupWrites(args) : memoWrites(name, args),
    reads: name === 'edit_private_note' ? ['read_private_note'] : linkReads(name,args) ?? observationReads(name,args) ?? sopReads(name,args) ?? readDependencies(name,args) ?? memoReads(name, args),
  };
}

/** Preserve the existing catalog unchanged; new domains share the same transport. */
export const actions = [
  ...knowledgeActions,
  ...learningActions,
  ...privateActions,
  ...workspaceActions.filter((action) => !isCloud() || !action.path.includes('/research')),
];
export const TOOLS = [
  ...WORKSPACE_TOOLS,
  ...SKILL_LAB_TOOLS,
  ...CANVAS_TOOLS,
  ...noteTools,
  ...captureTools,
  ...issueTools,
  ...observationTools,
  syncSurfaces,
  ...LEARNING_TOOLS,
  ...DRAFT_TOOLS,
  ...BILLING_TOOLS,
  ...FILE_TOOLS,
  ...HANDOFF_TOOLS,
  ...actions.map(actionTool),
  ...documentTools,
  ...trainingTools,
  ...workTools,
  setupWorkspace,
  ...voiceTools,
  ...sopTools,
  ...tagTools,
  ...alertTools,
  replayChanges,
  ...slackTools,
  presentation,
];
export function toolList(tools = TOOLS) {
  return tools.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    outputSchema: 'outputSchema' in t ? t.outputSchema as object : outputSchemas.get(t.name),
    annotations: Object.assign({ title: t.title, readOnlyHint: t.scope === 'mcp:read' }, t.annotations ?? {}),
  }));
}
export async function callTool(name: string, args: any, ctx: ToolCtx) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  return { scope: tool.scope, result: await tool.run(args ?? {}, ctx) };
}
