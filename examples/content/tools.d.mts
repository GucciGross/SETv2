// Generated from SET tool contracts. Run node --import tsx scripts/tool-types.ts --write in server/.
// TypeScript checks structure. Use the live catalog for bounds, permission requirements and current availability.

type H5pListActivitiesResultActivities1 = {
  id: string;
  spaceId: string;
  title: string;
  library: string | null;
  draftRevision: number;
  publishedRevision: number;
  hasUnpublishedChanges: false;
  archived: boolean;
  updatedAt: string;
  canEdit: false;
};
type H5pListActivitiesResultActivities2CardSource = {
  kind: "page" | "notebook";
  id: string;
  sourceId?: string;
  chunkId?: string;
  locator?: string;
  title: string;
  revision: string;
  releaseId: string | null;
};
type H5pListActivitiesResultActivities2 = {
  id: string;
  spaceId: string;
  title: string;
  library: string | null;
  draftRevision: number;
  publishedRevision: number | null;
  hasUnpublishedChanges: boolean;
  archived: boolean;
  updatedAt: string;
  canEdit: true;
  sourceDeckId: string | null;
  cardSource?: H5pListActivitiesResultActivities2CardSource;
  publishedSourceRevision?: string;
};
type H5pListActivitiesResult = {
  activities: Array<H5pListActivitiesResultActivities1 | H5pListActivitiesResultActivities2>;
  total: number;
  canEdit: boolean;
  canInstall: boolean;
};
type ReadPageResult = {
  id: string;
  title: string;
  markdown: string;
  tags: Array<string>;
  superseded?: true;
  releaseId?: string;
  url?: string | null;
};
type ListCanvasSourcesResultSourcesRecorded1 = {
  revision: string;
  releaseId: string | null;
  version: number;
  userId: string | null;
  agentId: string | null;
  createdAt: string;
};
type ListCanvasSourcesResultSources = {
  objectId: string;
  slot: "card" | "frame" | "link";
  kind: "page" | "activity" | "issue";
  sourceId: string;
  status: "current" | "changed" | "unavailable" | "unrecorded";
  recorded: ListCanvasSourcesResultSourcesRecorded1 | null;
  latest: { revision: string; releaseId: string | null; title: string; url: string; } | null;
};
type ListCanvasVersionsResultVersions = {
  version: number;
  createdAt: string;
  author: string | null;
  agentId: string | null;
  count: number;
};
type ReadCanvasVersionResultBoardObjects1 = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  groupId?: string;
  resource?: { kind: "page" | "activity" | "issue"; id: string; };
  kind: "page";
  pageId: string;
};
type ReadCanvasVersionResultBoardObjects2 = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  groupId?: string;
  resource?: { kind: "page" | "activity" | "issue"; id: string; };
  kind: "image";
  fileId: string;
  alt: string;
};
type ReadCanvasVersionResultBoardObjects3 = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  groupId?: string;
  resource?: { kind: "page" | "activity" | "issue"; id: string; };
  kind: "text";
  text: string;
  color: string;
  size: number;
};
type ReadCanvasVersionResultBoardObjects4 = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  groupId?: string;
  resource?: { kind: "page" | "activity" | "issue"; id: string; };
  kind: "stroke";
  color: string;
  alt: string;
  weight: number;
  points: Array<[number, number]>;
};
type ReadCanvasVersionResultBoardObjects5 = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  groupId?: string;
  resource?: { kind: "page" | "activity" | "issue"; id: string; };
  kind: "rectangle" | "ellipse";
  color: string;
};
type ReadCanvasVersionResultBoardFrames = {
  id: string;
  x: number;
  y: number;
  width: number;
  title: string;
  notes: string;
  activityId?: string;
};
type ReadCanvasVersionResultBoard = {
  format: 1;
  objects: Array<ReadCanvasVersionResultBoardObjects1 | ReadCanvasVersionResultBoardObjects2 | ReadCanvasVersionResultBoardObjects3 | ReadCanvasVersionResultBoardObjects4 | ReadCanvasVersionResultBoardObjects5>;
  links: Array<{ source: string; target: string; }>;
  frames: Array<ReadCanvasVersionResultBoardFrames>;
};
type PreviewCanvasPatchArgsPatchConfirmSources = {
  objectId: string;
  slot: "card" | "frame" | "link";
  kind: "page" | "activity" | "issue";
  sourceId: string;
  revision: string;
  releaseId: string | null;
};
type PreviewCanvasPatchArgsPatch = {
  confirmSources?: Array<PreviewCanvasPatchArgsPatchConfirmSources>;
  objects?: Array<ReadCanvasVersionResultBoardObjects1 | ReadCanvasVersionResultBoardObjects2 | ReadCanvasVersionResultBoardObjects3 | ReadCanvasVersionResultBoardObjects4 | ReadCanvasVersionResultBoardObjects5>;
  frames?: Array<ReadCanvasVersionResultBoardFrames>;
  remove?: Array<string>;
  connect?: Array<{ source: string; target: string; }>;
  disconnect?: Array<{ source: string; target: string; }>;
  layers?: Array<string>;
  sequence?: Array<string>;
};
type PreviewCanvasPatchResultChanges = {
  id: string;
  target?: string;
  action: "added" | "removed" | "edited" | "connected" | "disconnected" | "moved";
  fields: Array<string>;
};
type PreviewCanvasPatchResult = {
  version: number;
  board: ReadCanvasVersionResultBoard;
  changes: Array<PreviewCanvasPatchResultChanges>;
  preview: string;
};
type FindPrivateNotesArgs = {
  query?: string;
  linkedTo?: { kind: "page" | "canvas" | "activity" | "issue"; id: string; };
  offset?: number;
};
type FindPrivateNotesResult = {
  notes: Array<{ id: string; title: string; baseId: string; updatedAt: string; }>;
  nextOffset: number | null;
};
type ReadPrivateNoteResult = {
  id: string;
  title: string;
  baseId: string;
  updatedAt: string;
  markdown: string;
  rich: boolean;
};
type CreatePrivateNoteArgs = {
  requestId: string;
  tags?: Array<string>;
  folder?: string;
  title: string;
  markdown: string;
};
type LinkPrivateNoteArgs = {
  noteId: string;
  requestId: string;
  baseId: string;
  target: { kind: "note" | "page" | "canvas" | "activity" | "issue"; id: string; };
  action: "add" | "remove";
};
type ListIssuesArgs = {
  state?: "backlog" | "active" | "blocked" | "review" | "done";
  project?: string;
  label?: string;
  mine?: boolean;
  query?: string;
  offset?: number;
};
type ListIssuesResultIssuesSources = {
  kind: "page" | "canvas" | "activity";
  id: string;
  revision: string;
  releaseId: string | null;
  task?: number;
};
type ListIssuesResultIssues = {
  title: string;
  project: string | null;
  milestone: string | null;
  priority: "none" | "low" | "normal" | "high" | "urgent";
  due: string | null;
  labels: Array<string>;
  blockers: Array<string>;
  sources: Array<ListIssuesResultIssuesSources>;
  assignee: { kind: "person" | "agent"; id: string; } | null;
  state: "backlog" | "active" | "blocked" | "review" | "done";
  id: string;
  version: number;
  updatedAt: string;
  blockedBy: Array<string>;
  assigneeName: string | null;
  handoffState: string | null;
  decision: "accepted" | "rejected" | null;
};
type ReadIssueResultIssueOutcome1 = {
  summary: string;
  evidence: Array<ListIssuesResultIssuesSources>;
  userId: string;
  agentId: string | null;
  submittedAt: string;
  decision: "accepted" | "rejected" | null;
  reason: string | null;
};
type ReadIssueResultIssue = {
  title: string;
  project: string | null;
  milestone: string | null;
  priority: "none" | "low" | "normal" | "high" | "urgent";
  due: string | null;
  labels: Array<string>;
  blockers: Array<string>;
  sources: Array<ListIssuesResultIssuesSources>;
  assignee: { kind: "person" | "agent"; id: string; } | null;
  state: "backlog" | "active" | "blocked" | "review" | "done";
  id: string;
  version: number;
  updatedAt: string;
  blockedBy: Array<string>;
  assigneeName: string | null;
  handoffState: string | null;
  decision: "accepted" | "rejected" | null;
  description: string;
  outcome: ReadIssueResultIssueOutcome1 | null;
  createdBy: string;
  createdAt: string;
  handoffId: string | null;
};
type ReadIssueResultSources = {
  ref: ListIssuesResultIssuesSources;
  status: "current" | "changed" | "unavailable";
  title?: string;
  url?: string;
  latest?: ListIssuesResultIssuesSources;
};
type ReadIssueResultHistoryChanges = {
  title?: string;
  description?: string;
  project?: string | null;
  milestone?: string | null;
  priority?: "none" | "low" | "normal" | "high" | "urgent";
  due?: string | null;
  labels?: Array<string>;
  blockers?: Array<string>;
  sources?: Array<ListIssuesResultIssuesSources>;
  assignee?: { kind: "person" | "agent"; id: string; } | null;
  state?: "backlog" | "active" | "blocked" | "review" | "done";
  outcome?: ReadIssueResultIssueOutcome1 | null;
};
type ReadIssueResultHistory = {
  eventId: string;
  issueId: string;
  version: number;
  requestId: string;
  userId: string;
  agentId: string | null;
  createdAt: string;
  action: "created" | "edited" | "commented" | "submitted" | "accepted" | "rejected";
  changes: ReadIssueResultHistoryChanges;
  message: string;
};
type ReadIssueResult = {
  issue: ReadIssueResultIssue;
  sources: Array<ReadIssueResultSources>;
  evidence: Array<ReadIssueResultSources>;
  history: Array<ReadIssueResultHistory>;
  nextOffset: number | null;
};
type FindIssueSourcesArgs = {
  kind?: "page" | "canvas" | "activity";
  query?: string;
  offset?: number;
  sourceId?: string;
};
type FindIssueSourcesResult = {
  sources: Array<{ ref: ListIssuesResultIssuesSources; title: string; url: string; }>;
  nextOffset: number | null;
};
type IssueAssigneesResult = {
  people: Array<{ id: string; name: string; }>;
  agents: Array<{ id: string; name: string; sponsor: string; }>;
};
type CreateIssueArgsFields = {
  title: string;
  description?: string;
  project?: string | null;
  milestone?: string | null;
  priority?: "none" | "low" | "normal" | "high" | "urgent";
  due?: string | null;
  labels?: Array<string>;
  blockers?: Array<string>;
  sources?: Array<ListIssuesResultIssuesSources>;
  assignee?: { kind: "person" | "agent"; id: string; } | null;
  state?: "backlog" | "active" | "blocked" | "review" | "done";
};
type HandoffIssueArgs = {
  issueId: string;
  version: number;
  requestId: string;
  assignee: { kind: "person" | "agent"; id: string; };
};
type UpdateIssueArgsChanges = {
  title?: string;
  description?: string;
  project?: string | null;
  milestone?: string | null;
  priority?: "none" | "low" | "normal" | "high" | "urgent";
  due?: string | null;
  labels?: Array<string>;
  blockers?: Array<string>;
  sources?: Array<ListIssuesResultIssuesSources>;
  assignee?: { kind: "person" | "agent"; id: string; } | null;
  state?: "backlog" | "active" | "blocked" | "review" | "done";
};
type SubmitIssueArgs = {
  issueId: string;
  version: number;
  requestId: string;
  summary: string;
  evidence: Array<ListIssuesResultIssuesSources>;
};
type ReviewIssueArgs = {
  issueId: string;
  version: number;
  requestId: string;
  decision: "accept" | "reject";
  reason: string;
};
type ProposeObservationCorrectionArgs = {
  observationId: string;
  version: number;
  requestId: string;
  sourceId: string;
  revision: string;
  releaseId: string | null;
  evidence: string;
  statement: string;
  reason: string;
};
type ProposeObservationCorrectionResult = {
  proposalId: string;
  observationId: string;
  version: number;
  requestId: string;
  createdAt: string;
  decision: "pending" | "accepted" | "edited" | "rejected" | "superseded";
  decidedAt: string | null;
  resultVersion: number | null;
};
type ListObservationProposalsResultProposalsPrevious1 = {
  kind: "fact" | "preference" | "decision" | "observation" | "task" | "insight" | "instruction";
  topic: string;
  statement: string;
  project?: string | null;
  evidence: string;
  revision: string;
  releaseId: string | null;
  observedAt: string;
  expiresAt?: string | null;
};
type ListObservationProposalsResultProposals = {
  proposalId: string;
  observationId: string;
  version: number;
  requestId: string;
  createdAt: string;
  decision: "pending" | "accepted" | "edited" | "rejected" | "superseded";
  decidedAt: string | null;
  resultVersion: number | null;
  agentId: string;
  agentName: string;
  sourceId: string;
  title: string | null;
  url: string | null;
  status: "ready" | "changed" | "unavailable" | "expired";
  previous: ListObservationProposalsResultProposalsPrevious1 | null;
  suggested: ListObservationProposalsResultProposalsPrevious1 | null;
  reason: string | null;
};
type ObservationSourceResult = {
  sourceKind: "page" | "note";
  sourceId: string;
  title: string;
  markdown: string;
  revision: string;
  releaseId: string | null;
  url: string;
};
type RetainObservationArgs = {
  requestId: string;
  sourceKind: "page" | "note";
  sourceId: string;
  scope?: "personal" | "workspace" | "agent";
  agentId?: string;
  kind: "fact" | "preference" | "decision" | "observation" | "task" | "insight" | "instruction";
  topic: string;
  statement: string;
  project?: string | null;
  evidence: string;
  revision: string;
  releaseId: string | null;
  observedAt?: string;
  expiresAt?: string | null;
};
type RetainObservationResult = {
  observationId: string;
  eventId: string;
  requestId: string;
  version: number;
  action: "retained" | "corrected" | "forgotten";
};
type RecallObservationsArgs = {
  scope?: "personal" | "workspace" | "agent";
  agentId?: string;
  sourceKind?: "page" | "note";
  sourceId?: string;
  kind?: "fact" | "preference" | "decision" | "observation" | "task" | "insight" | "instruction";
  project?: string;
  query?: string;
  since?: string;
  until?: string;
  asOf?: string;
  status?: "current" | "attention" | "all";
  offset?: number;
  limit?: number;
};
type RecallObservationsResultObservations = {
  observationId: string;
  sourceKind: "page" | "note";
  sourceId: string;
  scope: "personal" | "workspace" | "agent";
  agentId: string | null;
  agentName: string | null;
  sourceTitle: string | null;
  url: string | null;
  version: number;
  userId: string;
  createdAt: string;
  recordedBy: string | null;
  updatedAt: string;
  status: "current" | "changed" | "expired" | "unavailable" | "disputed";
  authority: "approved_quote" | "member" | "agent" | "inference" | "withheld";
  data: ListObservationProposalsResultProposalsPrevious1 | null;
  why: Array<string>;
  canEdit: boolean;
  duplicates: number;
  conflicts: number;
};
type InspectObservationResultUsesReleases = {
  releaseId: string;
  editionId: string;
  pathId: string;
  title: string;
  number: number;
  observationId: string;
  observationVersion: number;
  current: boolean;
  changed: boolean;
};
type InspectObservationResultHistory = {
  version: number;
  userId: string;
  createdAt: string;
  recordedBy: string | null;
  action: "retained" | "corrected";
  data: ListObservationProposalsResultProposalsPrevious1;
  supersededBy: number | null;
  suggestion?: { proposalId: string; agentId: string; decision: "accepted" | "edited"; } | null;
};
type InspectObservationResult = {
  observation: RecallObservationsResultObservations;
  uses?: { releases: Array<InspectObservationResultUsesReleases>; more: boolean; };
  history: Array<InspectObservationResultHistory>;
  nextOffset: number | null;
};
type CorrectObservationArgs = {
  observationId: string;
  sourceKind: "page" | "note";
  version: number;
  requestId: string;
  kind: "fact" | "preference" | "decision" | "observation" | "task" | "insight" | "instruction";
  topic: string;
  statement: string;
  project?: string | null;
  evidence: string;
  revision: string;
  releaseId: string | null;
  observedAt?: string;
  expiresAt?: string | null;
  proposalId?: string;
};
type SyncSurfaceChangesArgs = {
  stream: "issues" | "notes" | "canvas" | "observations" | "procedures";
  cursor?: string;
  limit?: number;
};
type SyncSurfaceChangesResultEvents = {
  eventId: string;
  resourceId: string;
  operation: "create" | "edit" | "delete" | "rename" | "restore" | "replace" | "merge" | "undo";
};
type SyncSurfaceChangesResult = {
  events: Array<SyncSurfaceChangesResultEvents>;
  more: boolean;
  refresh: boolean;
  cursor: string;
};
type PrepareCourseDraftArgsLessons = {
  title: string;
  markdown: string;
  note?: string;
  recall?: { question: string; answer: string; };
};
type PrepareCourseDraftArgs = {
  requestId: string;
  title: string;
  description?: string;
  lessons: Array<PrepareCourseDraftArgsLessons>;
};
type GetAgentPermissionsResult2 = {
  id: string;
  policy: string;
  allowed_tools: Array<string> | null;
  review_tools: Array<string>;
  workspaceId: string;
  scopes: Array<string>;
  tools: Array<string> | null;
};
type GetAgentPermissionsResult3NextAssignment = {
  tool: "get_agent_inbox";
  arguments: { view: string; installationId?: string; includeHistory?: boolean; };
};
type GetAgentPermissionsResult3RunInSet = {
  requiresMemberAction: boolean;
  watchUpdates: GetAgentPermissionsResult3NextAssignment;
  watchHistory: GetAgentPermissionsResult3NextAssignment;
  tasks: Array<{ id: string; title: string; watchable: boolean; [key: string]: unknown; }>;
};
type GetAgentPermissionsResult3 = {
  id: string;
  policy: string;
  allowed_tools: Array<string> | null;
  review_tools: Array<string>;
  scope: string;
  workspaceId: string;
  canReceiveHandoffs: boolean;
  canEditPages: boolean;
  pickupMode: string | null;
  pickupEnabled: boolean;
  nextAssignment?: GetAgentPermissionsResult3NextAssignment;
  assignmentUrl?: string;
  pickupSetupUrl?: string;
  autoPickup?: GetAgentPermissionsResult3NextAssignment;
  tasks: Array<{ name: string; tool: string; title: string; }>;
  runInSet?: GetAgentPermissionsResult3RunInSet;
};
type ListWorkspaceAgentsResultAgents = {
  id: string;
  name: string;
  sponsor: string;
  current: boolean;
  policy: "granted";
  channels: Array<"api" | "mcp">;
};
type CreateHandoffArgs = {
  requestId: string;
  summary: string;
  recipientId: string;
  agentId?: string;
  pickupId?: string;
  expectedTask?: { pageId: string; index: number; revision: string; };
  repeatOf?: string;
  watch?: true;
  pinHome?: true;
  privateDraft?: true;
  searchIn?: "workspace" | "pages" | "notebooks";
  questionSources?: Array<{ kind: "page" | "notebook"; id: string; }>;
  requireMcpReply?: true;
  dueAt: string;
  instructions: string;
  sources?: Array<{ documentId: string; revision: string; }>;
};
type AcceptHandoffArgs = {
  id: string;
  version: number;
  note: string;
  deliverables?: Array<{ documentId: string; revision: string; }>;
  automatic?: true;
};
type UpdateHandoffArgs = {
  id: string;
  version: number;
  note: string;
  deliverables?: Array<{ documentId: string; revision: string; }>;
};
type CompleteHandoffArgs = {
  id: string;
  version: number;
  note: string;
  deliverables?: Array<{ documentId: string; revision: string; }>;
  results?: { tool: "list_my_tasks"; } | { tool: "list_pages"; pageIds: Array<string>; };
};
type GetAgentInboxArgs = {
  offset?: number;
  view?: "next_assignment" | "auto_pickup" | "watch_updates";
  includeHistory?: true;
  installationId?: string;
};
type GetAgentInboxResult1Items = {
  id: string;
  version: number;
  state: string;
  kind: "handoff" | "approval";
  summary: string;
  due_at: string | null;
  updated_at: string;
  sponsor: string;
  recipient: string;
  creator: string | null;
  agent: string | null;
  overdue: boolean | null;
};
type GetAgentInboxResult2Items = {
  id: string;
  version: number;
  state: string;
  summary: string;
  due_at: string | null;
  overdue: boolean | null;
};
type GetAgentInboxResult2 = {
  workspaceId: string;
  installationId: string;
  items: Array<GetAgentInboxResult2Items>;
  next: { tool: "get_handoff_history"; arguments: { id: string; }; } | null;
};
type GetAgentInboxResult3 = {
  workspaceId: string;
  installationId: string;
  enabled: boolean;
  resultLinks?: boolean;
  items: Array<{ id: string; version: number; }>;
};
type GetAgentInboxResult4ItemsHistoryUpdates = {
  deliveredAt: string;
  changes: { kind: "lesson"; step: "next" | "details" | "none"; } | { kind: "passages"; added: number; updated: number; gone: number; } | { kind: "sources"; changed: number; } | { kind: "priorities"; changed: number; references: number; fewer: number; };
};
type GetAgentInboxResult4Items = {
  tool: string;
  checkedAt: string | null;
  deliveredAt: string;
  latestReplyUrl?: string;
  changes?: { kind: "lesson"; step: "next" | "details" | "none"; } | { kind: "passages"; added: number; updated: number; gone: number; } | { kind: "sources"; changed: number; } | { kind: "priorities"; changed: number; references: number; fewer: number; };
  history?: { updates: Array<GetAgentInboxResult4ItemsHistoryUpdates>; more: boolean; };
};
type GetAgentInboxResult4 = {
  workspaceId: string;
  installationId: string;
  enabled: boolean;
  items: Array<GetAgentInboxResult4Items>;
  manageWatchesUrl?: string;
};
type GetHandoffHistoryResultWorkDetail = {
  instructions?: string;
  sources?: Array<{ documentId: string; revision: string; }>;
  issue?: { id: string; version: number; };
  deliverables?: Array<{ documentId: string; revision: string; }>;
  [key: string]: unknown;
};
type GetHandoffHistoryResultWork = {
  id: string;
  version: number;
  state: string;
  kind: "handoff" | "approval";
  summary: string;
  due_at: string | null;
  updated_at: string;
  sponsor: string;
  recipient: string;
  creator: string | null;
  agent: string | null;
  created_at: string;
  pickedAt: string | null;
  sourcesCurrent?: boolean;
  detail: GetHandoffHistoryResultWorkDetail;
};
type GetHandoffHistoryResultEvents = {
  id: string;
  user_id: string;
  agent: string | null;
  action: string;
  note: string | null;
  created_at: string;
};
type SetupWorkspaceArgs = {
  requestId: string;
  pages?: Array<{ title: string; markdown: string; tags?: Array<string>; }>;
  notebooks?: Array<{ title: string; description?: string; }>;
  course?: { title: string; description?: string; lessons: Array<PrepareCourseDraftArgsLessons>; };
  apply?: boolean;
};
type SetupWorkspaceResult1 = {
  requestId: string;
  spaceId: string;
  applied: false;
  ready: boolean;
  next?: string;
  pages: Array<{ title: string; tags: Array<string>; }>;
  notebooks: Array<string>;
  course: { title: string; lessons: number; visibility: "private"; } | null;
};
type SetupWorkspaceResult2 = {
  requestId: string;
  spaceId: string;
  applied: true;
  repeated: boolean;
  pages: Array<{ id: string; url: string; }>;
  notebooks: Array<{ id: string; url: string; }>;
  course: { requestId: string; reviewUrl: string; } | null;
};
type PreviewVoiceMemoResultTasksAction = {
  kind: "page" | "notebook" | "course" | "sop" | "update_sop";
  title: string;
  wording?: string;
  available: boolean;
  reviewOnly?: true;
};
type PreviewVoiceMemoResult = {
  skipped: number;
  correctionLine?: number;
  tasks: Array<{ text: string; line: number; action?: PreviewVoiceMemoResultTasksAction; }>;
};
type ImportVoiceMemoArgs = {
  notebookId: string;
  requestId: string;
  title: string;
  transcript: string;
  origin?: "plaud" | "voice_memos" | "audio" | "transcript";
  externalId?: string;
  tags?: Array<string>;
  actions?: Array<{ taskIndex: number; kind: "page" | "notebook" | "course" | "sop" | "update_sop"; }>;
  tasks?: Array<string>;
};
type ImportVoiceMemoResultReceipts = {
  id: string;
  url: string;
  kind: "page" | "notebook" | "course" | "sop" | "update_sop";
  taskIndex: number;
  status: "created" | "needs_review";
};
type ImportVoiceMemoResult = {
  sourceId: string;
  notebookId: string;
  pageId: string | null;
  repeated: boolean;
  taskCount: number;
  skipped: number;
  receipts: Array<ImportVoiceMemoResultReceipts>;
};
type ReadSopSuggestionResult = {
  suggestionId: string;
  requestId: string;
  pathId: string;
  pageId: string;
  releaseId: string;
  spaceId: string;
  authorId: string;
  agentId: string | null;
  suggestedAt: string;
  status: "needs_review" | "in_review" | "accepted" | "dismissed" | "declined" | "outdated";
  evidence: { observationId: string; version: number; status: "current" | "withheld"; } | null;
  acceptedReleaseId: string | null;
  editionId: string | null;
  approvedAt: string | null;
  currentReleaseId: string | null;
  wordingEdited: boolean | null;
};
type ListSopsResultLessons = {
  pageId: string;
  releaseId: string;
  pathId: string;
  title: string;
  url: string;
  workingCopy: boolean;
  approvedAt: string;
  tags: Array<string>;
};
type PrepareSopUpdateArgs = {
  pageId: string;
  releaseId: string;
  requestId: string;
  reason: string;
  markdown: string;
  sourceId?: string;
  evidence?: { observationId: string; version: number; };
};
type PrepareSopUpdateResult = {
  suggestionId: string;
  pathId: string;
  pageId: string;
  status: "needs_review";
  repeated: boolean;
  reviewUrl: string;
};
type FindTaggedKnowledgeResult2Items = {
  kind: "page" | "source";
  id: string;
  title: string;
  tags: Array<string>;
  excerpt: string;
  updatedAt: string;
  status: "page" | "verified" | "approved" | "reference";
  url: string | null;
  pathId: string | null;
  editionId: string | null;
  releaseId: string | null;
  workingCopy: boolean;
  notebookId: string | null;
  notebookTitle: string | null;
};

export interface WorkspaceTools {
  h5p_list_activities: {
    input: { search?: string; offset?: number; }
    result: H5pListActivitiesResult
  }
  read_page: {
    input: { ref: string; }
    result: ReadPageResult
  }
  create_page: {
    input: { title: string; markdown?: string; parentRef?: string; requestId?: string; }
    result: { pageId: string; title: string; }
  }
  create_notebook: {
    input: { title: string; description?: string; }
    result: { notebookId: string; title: string; }
  }
  add_notebook_source: {
    input: { notebookId: string; name: string; text: string; }
    result: { sourceId: string; status: "indexing"; }
  }
  list_canvas_sources: {
    input: { version: number; kind: "page" | "activity" | "issue"; objectId?: string; }
    result: { version: number; sources: Array<ListCanvasSourcesResultSources>; }
  }
  list_canvas_versions: {
    input: { before?: number; }
    result: { versions: Array<ListCanvasVersionsResultVersions>; nextBefore: number | null; }
  }
  read_canvas_version: {
    input: { version: number; }
    result: { version: number; board: ReadCanvasVersionResultBoard; }
  }
  preview_canvas_patch: {
    input: { version: number; patch: PreviewCanvasPatchArgsPatch; }
    result: PreviewCanvasPatchResult
  }
  apply_canvas_patch: {
    input: { version: number; patch: PreviewCanvasPatchArgsPatch; requestId: string; preview: string; }
    result: { version: number; changes: Array<PreviewCanvasPatchResultChanges>; eventId: string; }
  }
  read_canvas: {
    input: Record<string, never>
    result: { version: number; board: ReadCanvasVersionResultBoard; }
  }
  save_canvas: {
    input: { version: number; board: ReadCanvasVersionResultBoard; }
    result: { version: number; }
  }
  find_private_notes: {
    input: FindPrivateNotesArgs
    result: FindPrivateNotesResult
  }
  read_private_note: {
    input: { noteId: string; }
    result: ReadPrivateNoteResult
  }
  edit_private_note: {
    input: { noteId: string; baseId: string; requestId: string; markdown: string; }
    result: { id: string; baseId: string; requestId: string; markdown: string; }
  }
  create_private_note: {
    input: CreatePrivateNoteArgs
    result: { noteId: string; requestId: string; baseId: string; }
  }
  link_private_note: {
    input: LinkPrivateNoteArgs
    result: LinkPrivateNoteArgs
  }
  list_issues: {
    input: ListIssuesArgs
    result: { issues: Array<ListIssuesResultIssues>; nextOffset: number | null; }
  }
  read_issue: {
    input: { issueId: string; offset?: number; }
    result: ReadIssueResult
  }
  find_issue_sources: {
    input: FindIssueSourcesArgs
    result: FindIssueSourcesResult
  }
  issue_assignees: {
    input: Record<string, never>
    result: IssueAssigneesResult
  }
  create_issue: {
    input: { requestId: string; fields: CreateIssueArgsFields; }
    result: ReadIssueResultHistory
  }
  handoff_issue: {
    input: HandoffIssueArgs
    result: ReadIssueResultHistory
  }
  update_issue: {
    input: { issueId: string; version: number; requestId: string; changes: UpdateIssueArgsChanges; }
    result: ReadIssueResultHistory
  }
  comment_issue: {
    input: { issueId: string; requestId: string; message: string; }
    result: ReadIssueResultHistory
  }
  submit_issue: {
    input: SubmitIssueArgs
    result: ReadIssueResultHistory
  }
  review_issue: {
    input: ReviewIssueArgs
    result: ReadIssueResultHistory
  }
  propose_observation_correction: {
    input: ProposeObservationCorrectionArgs
    result: ProposeObservationCorrectionResult
  }
  read_observation_proposal: {
    input: { proposalId: string; }
    result: ProposeObservationCorrectionResult
  }
  list_observation_proposals: {
    input: { offset?: number; }
    result: { proposals: Array<ListObservationProposalsResultProposals>; nextOffset: number | null; }
  }
  reject_observation_proposal: {
    input: { proposalId: string; requestId: string; }
    result: ProposeObservationCorrectionResult
  }
  observation_source: {
    input: { sourceKind: "page" | "note"; sourceId: string; }
    result: ObservationSourceResult
  }
  observation_connections: {
    input: { sourceKind: "page" | "note"; sourceId: string; }
    result: { connections: Array<{ id: string; name: string; }>; }
  }
  retain_observation: {
    input: RetainObservationArgs
    result: RetainObservationResult
  }
  recall_observations: {
    input: RecallObservationsArgs
    result: { observations: Array<RecallObservationsResultObservations>; nextOffset: number | null; }
  }
  inspect_observation: {
    input: { observationId: string; sourceKind: "page" | "note"; offset?: number; }
    result: InspectObservationResult
  }
  correct_observation: {
    input: CorrectObservationArgs
    result: RetainObservationResult
  }
  forget_observation: {
    input: { observationId: string; sourceKind: "page" | "note"; version: number; requestId: string; }
    result: RetainObservationResult
  }
  review_observations: {
    input: RecallObservationsArgs
    result: { observations: Array<RecallObservationsResultObservations>; nextOffset: number | null; }
  }
  sync_surface_changes: {
    input: SyncSurfaceChangesArgs
    result: SyncSurfaceChangesResult
  }
  prepare_course_draft: {
    input: PrepareCourseDraftArgs
    result: { requestId: string; version: number; status: "needs_review"; reviewUrl: string; }
  }
  get_agent_permissions: {
    input: Record<string, never>
    result: { role: string; transport: "rest"; personal: boolean; } | GetAgentPermissionsResult2 | GetAgentPermissionsResult3
  }
  list_workspace_agents: {
    input: { issues?: boolean; }
    result: { agents: Array<ListWorkspaceAgentsResultAgents>; }
  }
  create_handoff: {
    input: CreateHandoffArgs
    result: { id: string; version: number; state: string; due_at: string | null; }
  }
  accept_handoff: {
    input: AcceptHandoffArgs
    result: { id: string; version: number; state: string; }
  }
  update_handoff: {
    input: UpdateHandoffArgs
    result: { id: string; version: number; state: string; }
  }
  complete_handoff: {
    input: CompleteHandoffArgs
    result: { id: string; version: number; state: string; }
  }
  decline_handoff: {
    input: AcceptHandoffArgs
    result: { id: string; version: number; state: string; }
  }
  cancel_handoff: {
    input: UpdateHandoffArgs
    result: { id: string; version: number; state: string; }
  }
  get_agent_inbox: {
    input: GetAgentInboxArgs
    result: { items: Array<GetAgentInboxResult1Items>; } | GetAgentInboxResult2 | GetAgentInboxResult3 | GetAgentInboxResult4
  }
  get_handoff_history: {
    input: { id: string; offset?: number; }
    result: { work: GetHandoffHistoryResultWork; events: Array<GetHandoffHistoryResultEvents>; }
  }
  setup_workspace: {
    input: SetupWorkspaceArgs
    result: SetupWorkspaceResult1 | SetupWorkspaceResult2
  }
  preview_voice_memo: {
    input: { transcript: string; }
    result: PreviewVoiceMemoResult
  }
  import_voice_memo: {
    input: ImportVoiceMemoArgs
    result: ImportVoiceMemoResult
  }
  read_sop_suggestion: {
    input: { suggestionId?: string; requestId?: string; }
    result: ReadSopSuggestionResult
  }
  list_sops: {
    input: { query?: string; offset?: number; }
    result: { nextOffset: number | null; lessons: Array<ListSopsResultLessons>; }
  }
  prepare_sop_update: {
    input: PrepareSopUpdateArgs
    result: PrepareSopUpdateResult
  }
  find_tagged_knowledge: {
    input: { tag?: string; offset?: number; }
    result: { tags: Array<{ tag: string; count: number; }>; nextOffset: number | null; } | { tag: string; nextOffset: number | null; items: Array<FindTaggedKnowledgeResult2Items>; }
  }
  set_knowledge_tags: {
    input: { kind: "page" | "source"; id: string; expected: Array<string>; tags: Array<string>; }
    result: { id: string; kind: "page" | "source"; tags: Array<string>; changed: boolean; }
  }
}
