type GoogleFetch = (url: string, init: RequestInit) => Promise<Response>;
export type GooglePersonalKind = 'gmail' | 'calendar';
export type GoogleItem = { id: string; title: string; detail: string };
export type GoogleItemSource = { kind: GooglePersonalKind; id: string; title: string; text: string; warnings: string[] };
export function listGoogleItems(googleFetch: GoogleFetch, kind: GooglePersonalKind, query?: string): Promise<GoogleItem[]>;
export function readGoogleItem(googleFetch: GoogleFetch, kind: GooglePersonalKind, id: string): Promise<GoogleItemSource>;
export function createGmailDraft(googleFetch: GoogleFetch, title: string, text: string): Promise<{url: string}>;
export function createCalendarEvent(googleFetch: GoogleFetch, title: string, text: string,
  startISO: string, endISO: string): Promise<{url: string}>;
