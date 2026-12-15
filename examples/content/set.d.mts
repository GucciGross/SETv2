export type Lesson = { title: string; markdown: string; note?: string; recall?: { question: string; answer: string } };
export type Course = { title: string; description?: string; lessons: Lesson[] };
export type Snapshot = Course & { lessons: (Lesson & { pageId: string })[] };
export type Document = { id: string; title: string; markdown: string; revision: string };
export type Metadata = { id: string; number: number; digest: string; publishedAt: string };
export type Receipt = { index: number; completedAt: string };
export type Assignment = { userId: string; assignedAt: string };
export type Edition = Metadata & { snapshot: Snapshot; receipts: Receipt[]; assignment?: { assignedAt: string } | null };
export type TextPackage = { format: 'set-course-text/1'; course: Course };
export type Path = { id: string; title: string; items: { pageId: string }[] };
export class SetError extends Error { status: number; constructor(status: number, message: string) }
export function contentClient(origin: string, spaceId: string, token: string): {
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
  read(path: string, edition: string): Promise<{ edition: Edition }>;
  listAssignments(path: string, edition: string): Promise<{ assignments: Assignment[] }>;
  /** Adds 1–100 current workspace members, preserving existing assignments. */
  assign(path: string, edition: string, assignees: string[]): Promise<{ assignments: Assignment[] }>;
  acknowledge(path: string, edition: string, index: number): Promise<{ receipt: Receipt }>;
};
export type ContentClient = ReturnType<typeof contentClient>;
export function exportCourse(edition: Edition): TextPackage;
export function importCourse(client: ContentClient, pkg: TextPackage, requestId: string): Promise<Path>;
