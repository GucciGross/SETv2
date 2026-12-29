import type { WorkspaceTools } from './tools.mjs';
export type { WorkspaceTools };
export type ToolInput<K extends keyof WorkspaceTools> = WorkspaceTools[K]['input'];
export type ToolResult<K extends keyof WorkspaceTools> = WorkspaceTools[K]['result'];
type Arguments<K extends string> = K extends keyof WorkspaceTools
  ? {} extends ToolInput<K> ? [args?: ToolInput<K>] : [args: ToolInput<K>]
  : [args?: Record<string, unknown>];
export type Lesson = { title: string; markdown: string; note?: string; recall?: { question: string; answer: string } };
export type Course = { title: string; description?: string; lessons: Lesson[] };
export type LessonBlock = { type: string; text?: string; attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: LessonBlock[] };
export type PublishedLesson = Lesson & { pageId: string; content?: LessonBlock };
export type Snapshot = Omit<Course,'lessons'> & { lessons: PublishedLesson[] };
export type Document = { id: string; title: string; markdown: string; revision: string;
  workingCopy?: boolean; superseded?: boolean };
export type ApprovedProcedure = { releaseId: string; editionId: string; pageId: string;
  lessons?: Omit<PublishedLesson,'recall'|'note'>[];
  title: string; markdown: string; url: string };
export type Metadata = { id: string; number: number; digest: string; publishedAt: string };
export type Receipt = { index: number; completedAt: string };
export type Assignment = { userId: string; assignedAt: string };
export type Edition = Metadata & { snapshot: Snapshot; receipts: Receipt[]; assignment?: { assignedAt: string } | null;
  procedureState?: 'current' | 'superseded' };
export type TextPackage = { format: 'set-course-text/1'; course: Course };
export type FormattedPackage = { format: 'set-course-rich/1';
  course: Omit<Course, 'lessons'> & { lessons: Omit<PublishedLesson, 'pageId'>[] } };
export type Path = { id: string; title: string; items: { pageId: string }[] };
export type DraftSource = {
  id: string; kind: 'google' | 'sheet' | 'slides' | 'gmail' | 'calendar' | 'page' | 'upload' | 'paste';
  title: string; text: string; warnings: string[]; revision?: string;
};
export type DraftContent = { title: string; text: string; sources: DraftSource[] };
export type DraftSummary = { id: string; title: string; version: number; publishedPageId: string | null; updatedAt: string };
export type PageDraft = DraftSummary & DraftContent;
export type Citation = { source: number; quote: string };
export type Proposal = {
  sections: { heading: string; text: string; citations: Citation[] }[];
  conflicts: { question: string; choices: (Citation & { text: string })[] }[];
};
export type DraftMode = 'combine' | 'summarize' | 'rewrite';
export interface DraftClient {
  config(): Promise<{ provider: {id: string; label: string} | null; googleConfigured: boolean;
    google: {clientId: string; apiKey: string; appId: string} | null; gmailEnabled: boolean; calendarEnabled: boolean }>;
  open(key?: string): Promise<{reviewUrl: string; googleAvailable: boolean}>;
  list(): Promise<DraftSummary[]>;
  read(key: string): Promise<PageDraft>;
  pages(ids: string[]): Promise<DraftSource[]>;
  googleSources(sources: DraftSource[]): Promise<DraftSource[]>;
  file(filename: string, base64: string): Promise<DraftSource>;
  combine(sources: DraftSource[], text?: string): Promise<string>;
  suggest(input: { provider: string; mode: DraftMode; instruction?: string; sources?: DraftSource[]; text?: string }): Promise<Proposal>;
  save(key: string, version: number, draft: DraftContent): Promise<PageDraft>;
  review(key: string, version: number): Promise<PageDraft>;
  decisions(key: string, input: { version: number; mode: DraftMode; proposal: Proposal; accepted: boolean[]; choices: number[];
    selection?: { from: number; to: number; original: string } }): Promise<{ text: string; omitted: string[] }>;
  googleCopy(key: string, version: number, kind?: 'docs' | 'sheet' | 'slides' | 'gmail' | 'calendar'): Promise<{ title: string; text: string }>;
  publish(key: string, version: number): Promise<{ pageId: string }>;
  discard(key: string, version: number): Promise<{ ok: boolean }>;
}
export class SetError extends Error { status: number; constructor(status: number, message: string) }
export function contentClient(origin: string, spaceId: string, token: string): {
  drafts: DraftClient;
  /** Typed where SET publishes an output contract. Dynamic names keep the original unknown result. */
  tool<K extends string>(name: K, ...args: Arguments<K>): Promise<K extends keyof WorkspaceTools ? ToolResult<K> : unknown>;
  createDocument(title: string, markdown: string): Promise<Document>;
  document(page: string): Promise<Document>;
  impact(page: string): Promise<{ courses: { id: string; title: string; latest: number | null; changed: boolean | null }[];
    activities: { id: string; title: string }[]; truncated: boolean }>;
  save(page: string, revision: string, markdown: string): Promise<Document>;
  createCourse(course: Course, requestId: string): Promise<Path>;
  review(path: string): Promise<{ snapshot: Snapshot; digest: string; changed: number[]; latest: number | null;
    current: boolean; activities: { id: string; title: string }[] }>;
  publish(path: string, digest: string): Promise<{ edition: Metadata }>;
  list(path: string, before?: number): Promise<{ editions: Metadata[]; next: number | null }>;
  /** Resolves current approval even after rollback. A 404 must never fall back to live text. */
  procedure(path: string): Promise<{ procedure: ApprovedProcedure }>;
  editionUrl(path: string, edition: string): string;
  taskUrl(release: string): string;
  read(path: string, edition: string): Promise<{ edition: Edition;
    currentAssignment?: {releaseId: string; assignedAt: string} }>;
  listAssignments(path: string, edition: string): Promise<{ assignments: Assignment[] }>;
  /** Adds 1–100 current workspace members, preserving existing assignments. */
  assign(path: string, edition: string, assignees: string[]): Promise<{ assignments: Assignment[] }>;
  acknowledge(path: string, edition: string, index: number): Promise<{ receipt: Receipt }>;
};
export type ContentClient = ReturnType<typeof contentClient>;
export function exportCourse(edition: Edition): TextPackage;
export function exportFormattedCourse(edition: Edition): FormattedPackage;
export function importCourse(client: ContentClient, pkg: TextPackage, requestId: string): Promise<Path>;
