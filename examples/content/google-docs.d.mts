import type { DraftSource } from './set.mjs';

type GoogleFetch = (url: string, init: RequestInit) => Promise<Response>;
type Kind = 'sheet' | 'slides';
export function readGoogleDocs(googleFetch: GoogleFetch, selectedIds: string[]): Promise<DraftSource[]>;
export function createGoogleDoc(googleFetch: GoogleFetch, reviewed: { title: string; text: string }): Promise<{ url: string }>;
export function readGoogleFile(googleFetch: GoogleFetch, kind: Kind, id: string, range?: string): Promise<DraftSource>;
export function createGoogleFile(googleFetch: GoogleFetch, kind: Kind, reviewed: { title: string; text: string }): Promise<{ url: string }>;
