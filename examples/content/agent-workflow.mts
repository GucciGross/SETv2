// Content API 1.2. Use a trusted backend. Persist each command and its request ID
// before sending. The caller chooses the target workspace, evidence and recipient.
import { contentClient, type ToolInput, type WorkspaceTools } from './set.mjs';
import { approvedEvidence } from './connected.mts';

type Client = ReturnType<typeof contentClient>;
type Connection = { origin: string; workspaceId: string; installationId: string; token: string };
type Source = NonNullable<ToolInput<'create_issue'>['fields']['sources']>[number];

/** Public discovery never confers access. Require a matching installation
 * and a named tools grant. SET rechecks roles and source access on every call. */
export async function connect(
  { origin, workspaceId, installationId, token }: Connection,
  required: readonly (keyof WorkspaceTools)[],
) {
  const client = contentClient(origin, workspaceId, token);
  const grant = await client.tool('get_agent_permissions');
  if (
    !('tools' in grant) ||
    grant.id !== installationId ||
    grant.workspaceId !== workspaceId ||
    grant.policy !== 'granted' ||
    !grant.scopes.includes('tools:call') ||
    !grant.tools
  ) {
    throw Error('Check the SET workspace and installation before continuing.');
  }
  const response = await fetch(new URL('/api/v1/tools', origin), {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
  });
  if (!response.ok) throw Error('Cannot read the SET tool catalog.');
  const { tools } = (await response.json()) as {
    tools: Array<{ name: string; inputSchema?: object; outputSchema?: object }>;
  };
  for (const name of required) {
    const definition = tools.find((tool) => tool.name === name);
    if (
      !definition?.inputSchema ||
      !definition.outputSchema ||
      !grant.tools.includes(name) ||
      (grant.allowed_tools && !grant.allowed_tools.includes(name)) ||
      grant.review_tools.includes(name)
    ) {
      throw Error(`Check the contract and grant for ${name}.`);
    }
  }
  return client;
}

type Suggestion = ToolInput<'prepare_sop_update'> & {
  evidence: NonNullable<ToolInput<'prepare_sop_update'>['evidence']>;
};

/** A quote in a shared observation can support a draft. Only a human owner
 * can approve it. Reconcile uncertain delivery with read_sop_suggestion({ requestId }). */
export async function suggestProcedure(client: Client, oldPassage: string, command: Suggestion) {
  const current = await approvedEvidence(client, command.pageId, command.releaseId, oldPassage);
  const { observation } = await client.tool('inspect_observation', {
    observationId: command.evidence.observationId,
    sourceKind: 'page',
  });
  if (
    observation.scope !== 'workspace' ||
    observation.sourceId === current.sourceId ||
    observation.version !== command.evidence.version ||
    observation.status !== 'current' ||
    !observation.data ||
    ['withheld', 'inference'].includes(observation.authority)
  ) {
    throw Error('Review the shared source before suggesting a change.');
  }
  const suggestion = await client.tool('prepare_sop_update', command);
  const receipt = await client.tool('read_sop_suggestion', { requestId: command.requestId });
  if (
    receipt.suggestionId !== suggestion.suggestionId ||
    receipt.releaseId !== current.releaseId ||
    receipt.evidence?.observationId !== observation.observationId ||
    receipt.evidence.version !== observation.version
  )
    throw Error('Check the suggestion receipt.');
  return { current, suggestion, receipt };
}

/** Bind the proposed correction to a specific approved passage. No inferred
 * statement, current-memory read or implicit acceptance is necessary. */
export async function proposeCorrection(
  client: Client,
  command: Pick<
    ToolInput<'propose_observation_correction'>,
    'requestId' | 'observationId' | 'version' | 'reason'
  >,
  approval: { pageId: string; releaseId: string; passage: string },
) {
  const { sourceId, revision, releaseId, evidence } = await approvedEvidence(
    client,
    approval.pageId,
    approval.releaseId,
    approval.passage,
  );
  return client.tool('propose_observation_correction', {
    ...command,
    sourceId,
    revision,
    releaseId,
    evidence,
    statement: evidence,
  });
}

export async function sourceRef(client: Client, kind: Source['kind'], id: string): Promise<Source> {
  const { sources } = await client.tool('find_issue_sources', { kind, sourceId: id });
  if (sources.length !== 1 || sources[0].ref.kind !== kind || sources[0].ref.id !== id) {
    throw Error('Source unavailable. Review its current access and publication status.');
  }
  return sources[0].ref;
}

/** Keep the create and handoff receipts separately. An issue can exist even
 * when the intended recipient has lost access. Never guess a replacement. */
export async function planHandoff(client: Client, command: ToolInput<'handoff_issue'>) {
  const { assignee } = command;
  if (assignee.kind === 'agent') {
    const { agents } = await client.tool('list_workspace_agents', { issues: true });
    if (!agents.some((a) => a.id === assignee.id && !a.current)) {
      throw Error('Choose an eligible recipient in this workspace.');
    }
  }
  return command;
}
