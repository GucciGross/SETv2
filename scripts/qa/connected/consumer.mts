// A SET-only employee agent for fieldwork.py. Accept a short-lived grant over
// a private pipe. Never start a service, follow redirects or contact a provider.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SetError, type ToolInput, type WorkspaceTools } from '../../../examples/content/set.mjs';
import {
  connect,
  planHandoff,
  proposeCorrection,
  sourceRef,
  suggestProcedure,
} from '../../../examples/content/agent-workflow.mts';
import { approvedEvidence } from '../../../examples/content/connected.mts';

type Approval = { pageId: string; releaseId: string; passage: string };
type Request =
  | { action: 'suggest'; oldPassage: string; command: Parameters<typeof suggestProcedure>[2] }
  | { action: 'correct'; requestId: string; proposalKey: string; observationId: string; approval: Approval }
  | {
      action: 'diagram';
      approval: Approval;
      witness: string;
      activity: string;
      frame: string;
      requestId: string;
      from: string;
      to: string;
      label: string;
    }
  | {
      action: 'handoff';
      approval: Approval;
      witness: string;
      object: string;
      recipient: string;
      createId: string;
      handoffId: string;
      noteKey: string;
      documentKey: string;
    }
  | { action: 'link'; link: ToolInput<'link_private_note'> & { target: { kind: 'issue'; id: string } } }
  | { action: 'result'; proposalId: string; issueId: string; requestId: string; noteId: string };

const port = Number(process.env.SET_TEST_PORT);
assert(process.env.SET_DISPOSABLE_TEST === '1' && Number.isInteger(port) && port > 1023 && port < 65536);
const origin = 'http://127.0.0.1:' + port;
const { token, workspaceId, installationId, request } = JSON.parse(readFileSync(0, 'utf8')) as {
  token: string;
  workspaceId: string;
  installationId: string;
  request: Request;
};
const tools = [
  'get_agent_permissions',
  'read_page',
  'list_sops',
  'observation_source',
  'inspect_observation',
  'recall_observations',
  'prepare_sop_update',
  'read_sop_suggestion',
  'propose_observation_correction',
  'read_observation_proposal',
  'create_private_note',
  'link_private_note',
  'find_private_notes',
  'read_private_note',
  'edit_private_note',
  'create_page',
  'read_canvas',
  'list_canvas_sources',
  'preview_canvas_patch',
  'apply_canvas_patch',
  'find_issue_sources',
  'h5p_list_activities',
  'create_issue',
  'read_issue',
  'update_issue',
  'handoff_issue',
  'list_workspace_agents',
  'create_handoff',
  'sync_surface_changes',
] as const satisfies readonly (keyof WorkspaceTools)[];
const client = await connect({ origin, workspaceId, installationId, token }, tools);

async function exercise(input: Request) {
  switch (input.action) {
    case 'suggest': {
      const api = await fetch(origin + '/api/v1/openapi.json', { redirect: 'error' });
      assert.ok(api.ok);
      const spec = await api.json();
      assert.equal(spec.info.version, '1.2.0');
      for (const name of tools) {
        const path = spec.paths['/spaces/{spaceId}/tools/' + name].post;
        assert.equal(path['x-set-scope'], 'tools:call');
        assert.equal(path['x-set-tool'], name);
      }
      const { current, receipt } = await suggestProcedure(client, input.oldPassage, input.command);
      assert.equal(receipt.agentId, installationId);
      assert.equal(receipt.spaceId, workspaceId);
      assert.equal(receipt.status, 'needs_review');
      assert.deepEqual((await suggestProcedure(client, input.oldPassage, input.command)).receipt, receipt);
      return { suggestionId: receipt.suggestionId, revision: current.revision };
    }
    case 'correct': {
      const receipt = await client.tool('read_sop_suggestion', { requestId: input.requestId });
      assert.equal(receipt.status, 'accepted');
      assert.equal(receipt.acceptedReleaseId, input.approval.releaseId);
      assert.equal(receipt.currentReleaseId, receipt.acceptedReleaseId);
      assert.equal(receipt.wordingEdited, false);
      const original = { sourceKind: 'page' as const, sourceId: receipt.pageId, scope: 'workspace' as const };
      assert.deepEqual((await client.tool('recall_observations', original)).observations, []);
      const command = {
        requestId: input.proposalKey,
        version: 1,
        observationId: input.observationId,
        reason: 'The new intake edition replaces the previous tray instruction.',
      };
      const result = await proposeCorrection(client, command, input.approval);
      assert.deepEqual(await proposeCorrection(client, command, input.approval), result);
      assert.equal(result.decision, 'pending');
      return { proposalId: result.proposalId };
    }
    case 'diagram': {
      const { pageId, releaseId, passage } = input.approval;
      const checked = await approvedEvidence(client, pageId, releaseId, passage);
      const proof = await sourceRef(client, 'page', input.witness);
      const game = await sourceRef(client, 'activity', input.activity);
      // This fixture publishes one activity. Check its publication evidence
      // independently of the canvas link revision.
      const { activities } = await client.tool('h5p_list_activities');
      const practice = activities.find((item) => item.id === game.id);
      assert.ok(practice?.canEdit && practice.cardSource && practice.publishedRevision);
      assert.equal(practice.hasUnpublishedChanges, false);
      assert.equal(practice.cardSource.id, pageId);
      assert.equal(practice.cardSource.releaseId, releaseId);
      assert.equal(practice.publishedSourceRevision, practice.cardSource.revision);
      const { version } = await client.tool('read_canvas');
      assert.equal(version, 0, 'Use an empty disposable canvas.');
      const proposal: ToolInput<'preview_canvas_patch'> = {
        version,
        patch: {
          frames: [
            {
              id: input.frame,
              title: 'Sample intake',
              notes: 'Compare the inspection with the approved step. Then try the tray check.',
              x: 0,
              y: 0,
              width: 720,
              activityId: input.activity,
            },
          ],
          objects: [
            { id: input.from, kind: 'page', x: 40, y: 178, width: 248, height: 106, pageId: input.witness },
            { id: input.to, kind: 'page', x: 432, y: 178, width: 248, height: 106, pageId },
            {
              id: input.label,
              kind: 'text',
              x: 40,
              y: 74,
              width: 630,
              height: 56,
              text: 'Which tray receives a new sample?',
              size: 27,
              color: '#194449',
            },
          ],
          connect: [{ source: input.from, target: input.to }],
          confirmSources: [
            {
              objectId: input.from,
              slot: 'card',
              kind: 'page',
              sourceId: proof.id,
              revision: proof.revision,
              releaseId: null,
            },
            {
              objectId: input.to,
              slot: 'card',
              kind: 'page',
              sourceId: pageId,
              revision: checked.revision,
              releaseId,
            },
            {
              objectId: input.frame,
              slot: 'frame',
              kind: 'activity',
              sourceId: game.id,
              revision: game.revision,
              releaseId: null,
            },
          ],
        },
      };
      const preview = await client.tool('preview_canvas_patch', proposal);
      assert.equal(preview.changes.filter((c) => c.action === 'added').length, 4);
      assert.equal(preview.changes.filter((c) => c.action === 'connected').length, 1);
      assert.equal((await client.tool('read_canvas')).version, version);
      const apply = { ...proposal, requestId: input.requestId, preview: preview.preview };
      const saved = await client.tool('apply_canvas_patch', apply);
      assert.deepEqual(await client.tool('apply_canvas_patch', apply), saved);
      const trail = await client.tool('list_canvas_sources', { version: saved.version, kind: 'page' });
      assert.equal(trail.sources.length, 2);
      assert.ok(trail.sources.every((s) => s.status === 'current' && s.recorded?.agentId === installationId));
      return { version: saved.version, eventId: saved.eventId, revision: checked.revision };
    }
    case 'handoff': {
      const { pageId, releaseId, passage } = input.approval;
      const source = await approvedEvidence(client, pageId, releaseId, passage);
      const approved = await sourceRef(client, 'page', pageId);
      assert.equal(approved.releaseId, releaseId);
      assert.equal(approved.revision, source.revision);
      const canvas = await sourceRef(client, 'canvas', input.object);
      const inspection = await sourceRef(client, 'page', input.witness);
      const document = {
        requestId: input.documentKey,
        title: 'Intake verification plan',
        markdown: `Compare the [training diagram](/app/space/${workspaceId}/canvas?object=${input.object}) with the approved edition. Report any mismatch before using the diagram.`,
      };
      const created = await client.tool('create_page', document);
      assert.deepEqual(await client.tool('create_page', document), created);
      const plan = await sourceRef(client, 'page', created.pageId);
      const command = {
        requestId: input.createId,
        fields: {
          title: 'Check the intake diagram against the approved step',
          project: 'Field school',
          milestone: 'Intake orientation',
          labels: ['Training'],
          sources: [approved, canvas, inspection, plan],
        },
      };
      const issue = await client.tool('create_issue', command);
      assert.deepEqual(await client.tool('create_issue', command), issue);
      const handoff = await planHandoff(client, {
        issueId: issue.issueId,
        version: issue.version,
        requestId: input.handoffId,
        assignee: { kind: 'agent', id: input.recipient },
      });
      const sent = await client.tool('handoff_issue', handoff);
      assert.deepEqual(sent.changes, { assignee: handoff.assignee });
      assert.deepEqual(await client.tool('handoff_issue', handoff), sent);
      const capture = {
        requestId: input.noteKey,
        folder: 'Field school',
        title: 'Questions for the next visit',
        markdown: 'Ask whether the intake counter needs a second sign.',
      };
      const note = await client.tool('create_private_note', capture);
      assert.deepEqual(await client.tool('create_private_note', capture), note);
      await assert.rejects(
        client.tool('read_private_note', { noteId: note.noteId }),
        (e) => e instanceof SetError && e.status === 404,
      );
      return { issueId: sent.issueId, handoffEvent: sent.eventId, plan: created.pageId, note };
    }
    case 'link': {
      const receipt = await client.tool('link_private_note', input.link);
      assert.deepEqual(await client.tool('link_private_note', input.link), receipt);
      const found = await client.tool('find_private_notes', { linkedTo: input.link.target });
      assert.deepEqual(
        found.notes.map((n) => n.id),
        [receipt.noteId],
      );
      return { baseId: receipt.baseId };
    }
    case 'result': {
      const suggestion = await client.tool('read_sop_suggestion', { requestId: input.requestId });
      const record = await client.tool('read_observation_proposal', { proposalId: input.proposalId });
      const { issue, history } = await client.tool('read_issue', { issueId: input.issueId });
      assert.equal(record.decision, 'accepted');
      assert.equal(record.resultVersion, 2);
      assert.equal(issue.decision, 'accepted');
      assert.equal(issue.outcome?.evidence[0].releaseId, suggestion.acceptedReleaseId);
      assert.deepEqual(
        history.map((h) => h.action),
        ['accepted', 'submitted', 'edited', 'created'],
      );
      await assert.rejects(
        client.tool('read_private_note', { noteId: input.noteId }),
        (e) => e instanceof SetError && e.status === 404,
      );
      return { eventId: history[0].eventId };
    }
  }
}
process.stdout.write(JSON.stringify(await exercise(request)));
