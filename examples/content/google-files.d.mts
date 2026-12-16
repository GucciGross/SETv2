type Request = <T>(url: string, body?: object) => Promise<T>;
type Kind = 'sheet' | 'slides';
type Snapshot = { id: string; title: string; text: string; warnings: string[] };
export function readGoogleFile(request: Request, kind: Kind, id: string, range?: string): Promise<Snapshot>;
export function createGoogleFile(request: Request, kind: Kind, title: string, text: string): Promise<{ url: string }>;
