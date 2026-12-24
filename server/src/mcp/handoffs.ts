import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { config } from '../config.js';
import { issuerUrl } from './oauth.js';
import { isCloud } from '../lib/cloud-access.js';
import { getRole, type Role } from '../lib/http.js';
import { getSurfaces } from '../surfaces.js';
import type { ToolCtx } from './workspace-tools.js';

// Only fixed destinations. A handoff can never submit a decision, include a
// token or carry a client-supplied redirect, command or resource identifier.
type Destination = {
  role: Role; path: string; nextStep: string;
  surface?: 'coding' | 'terminal' | 'paths' | 'threeD';
  selfHosted?: boolean;
};

const destinations: Record<string, Destination> = {
  workspace: { role: 'owner', path: 'settings?tab=workspace',
    nextStep: 'Review workspace settings and decide whether Copilot writes need approval.' },
  google_drive: { role: 'owner', path: 'settings?tab=workspace',
    nextStep: 'Review Google Drive and separate Gmail and Calendar switches in Draft & review. Each editor connects their own account.' },
  members: { role: 'owner', path: 'settings?tab=members',
    nextStep: 'Check the person and their role before inviting someone or changing access.' },
  channels: { role: 'owner', path: 'settings?tab=channels', selfHosted: true,
    nextStep: 'Check which external team will have access before connecting a channel.' },
  companion: { role: 'owner', path: 'settings?tab=companion',
    nextStep: 'Review connected devices and manage pairing in SET.' },
  mcp: { role: 'owner', path: 'settings?tab=mcp',
    nextStep: 'Review connected clients and revoke unwanted access in SET.' },
  work_surfaces: { role: 'owner', path: 'settings?tab=surfaces',
    nextStep: 'Choose which optional features to enable for workspace members.' },
  h5p_libraries: { role: 'owner', path: 'h5p',
    nextStep: 'Review the installed H5P content types before verifying or repairing a library.' },
  providers: { role: 'editor', path: 'settings?tab=providers',
    nextStep: 'Check the AI provider and model. Enter credentials only in SET.' },
  copilot_skills: { role: 'editor', path: 'settings?tab=skills',
    nextStep: 'Inspect the instructions before activating a skill for workspace Copilot runs.' },
  skill_approval: { role: 'editor', path: 'notebooks?teach=1',
    nextStep: 'Choose the draft and review its exact instructions and evidence before deciding whether to approve it.' },
  run_code: { role: 'editor', path: 'coding', surface: 'coding',
    nextStep: 'Review the code in the editor before choosing whether to run it.' },
  terminal: { role: 'editor', path: 'terminal', surface: 'terminal',
    nextStep: 'Review any command yourself before entering it in the workspace console.' },
  training_import: { role: 'editor', path: 'paths?import', surface: 'paths',
    nextStep: 'Choose training files and check the lesson preview before publishing.' },
  procedure_update: { role: 'editor', path: 'paths', surface: 'paths',
    nextStep: 'Open the path and choose Prepare update. Review every lesson, media, study materials, conflicts, learners and decision checks before sending it to the owner.' },
  alignment: { role: 'editor', path: 'paths?alignment', surface: 'paths',
    nextStep: 'Review conflicts and paused materials. Choose View report for first decisions, day-seven results and the agent lookup by title and ID.' },
  procedure_review: { role: 'owner', path: 'paths?alignment=pending', surface: 'paths',
    nextStep: 'Choose Review proposal. Check the proposed wording, affected materials, audience and decision checks before approving or rejecting in SET.' },
  procedure_repair: { role: 'owner', path: 'paths?alignment=materials', surface: 'paths',
    nextStep: 'Compare the paused material with the approved procedure. Recheck saved changes before deciding whether to restore a revision, replace a quiz or close a review.' },
  page_import: { role: 'editor', path: 'pages',
    nextStep: 'Check the destination workspace and ZIP contents before using Import ZIP.' },
  model_upload: { role: 'editor', path: 'models', surface: 'threeD',
    nextStep: 'Choose the model to upload and inspect its parts in SET.' },
  research: { role: 'editor', path: 'research', selfHosted: true,
    nextStep: 'Review claims and citations. Save privately reviewed research to a collection only on explicit request.' },
  assessment: { role: 'viewer', path: 'notebooks',
    nextStep: 'Open the notebook, select Study and choose a quiz to answer yourself.' },
  receipts: { role: 'viewer', path: 'paths', surface: 'paths',
    nextStep: 'Open your assigned edition and read the lesson before acknowledging it.' },
  procedure_tasks: { role: 'viewer', path: 'tasks', surface: 'paths',
    nextStep: 'Open Procedure updates in My Tasks. Read and acknowledge your update, answer your own first decisions and return for practice and the day-seven check when assigned.' },
  practice: { role: 'viewer', path: 'practice', surface: 'paths',
    nextStep: 'Review your scheduled questions and submit your own answers.' },
  workspace_export: { role: 'viewer', path: 'settings?tab=workspace',
    nextStep: 'Check the workspace and where you will store the file before choosing Export workspace.' },
  notifications: { role: 'viewer', path: 'settings?tab=notifications',
    nextStep: 'Review your notification preferences and browser permissions.' },
  clipper: { role: 'viewer', path: 'settings?tab=clipper',
    nextStep: 'Review your clipper connections in SET. Keep tokens private.' },
};
const input = z.object({ action: z.enum(Object.keys(destinations) as [string, ...string[]]) }).strict();
const levels: Record<Role, number> = { viewer: 0, editor: 1, owner: 2 };

export const HANDOFF_TOOLS = [{
  name: 'review_workspace_action', title: 'Review an action in SET',
  description: 'Get a fixed SET link for a human action. With Learning Paths enabled, use procedure_tasks for learners, procedure_update or alignment for editors and owners, and procedure_review or procedure_repair for owners. No change, approval, upload or execution occurs.',
  scope: 'mcp:read' as const, inputSchema: zodToJsonSchema(input),
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async run(args: unknown, ctx: ToolCtx) {
    const parsed = input.safeParse(args);
    if (!parsed.success) throw new Error('Choose one listed action without extra arguments.');
    const { action } = parsed.data;
    const target = destinations[action];
    if (!z.string().uuid().safeParse(ctx.spaceId).success) throw new Error('Workspace unavailable.');
    const role = await getRole(ctx.userId, ctx.spaceId).catch(() => null);
    if (!role || role !== ctx.role || !(levels[role] >= levels[target.role]))
      throw new Error('Insufficient workspace access.');
    if (target.selfHosted && isCloud()) throw new Error('This action requires self-hosted SET.');
    if (target.surface && (await getSurfaces(ctx.spaceId))[target.surface] !== true)
      throw new Error('This work surface is disabled.');
    // Same origin rule as MCP OAuth: the configured APP_URL origin, else (empty APP_URL) the request's own host.
    const configured = config.appUrl ? new URL(config.appUrl) : null;
    if (configured ? !['http:', 'https:'].includes(configured.protocol) : !ctx.request) throw new Error('Workspace URL unavailable.');
    const reviewUrl = (configured?.origin ?? issuerUrl(ctx.request!)) + '/app/space/' + ctx.spaceId + '/' + target.path;
    return { action, reviewUrl, nextStep: target.nextStep, changed: false };
  },
}];
