import { z } from 'zod';
import { saveSchema } from '../learning/drafts.js';
import { save as saveNote } from '../learning/notes.js';
import type { Action } from './actions.js';

const course = '/spaces/:spaceId/training/drafts';
const notes = '/spaces/:spaceId/study-notes';
export const privateActions: Action[] = [
  { name: 'list_course_drafts', title: 'List my private training drafts', path: course, method: 'GET' },
  { name: 'read_course_draft', title: 'Read my private training draft', path: course + '/:requestId', method: 'GET' },
  { name: 'save_course_draft', title: 'Save my private training draft', path: course + '/:requestId',
    method: 'PUT', input: saveSchema, description: 'Omit version for a new draft. Supply the current version to edit.' },
  { name: 'discard_course_draft', title: 'Discard my training draft', path: course + '/:requestId',
    method: 'DELETE', query: z.object({version: z.number().int().positive()}).strict() },
  { name: 'read_study_notes', title: 'Read my private study notes', path: notes, method: 'GET',
    query: z.object({ path: z.string().uuid(), page: z.string().uuid(), index: z.number().int().min(0) }).strict().optional() },
  { name: 'save_study_note', title: 'Save my private study note', path: notes, method: 'PUT',
    input: saveNote, destructive: true, description: 'Supply the current version, or null for the first save. Empty text clears the note.' },
];
