// The preview and writer use these same fictional examples. A kit only
// references its own pages and never includes data from the current workspace.
export const personas = ['personal', 'team', 'study', 'builder'] as const;
export type Persona = typeof personas[number];

type Page = { title: string; markdown: string };
type Column = { name: string; type: 'text' | 'date' | 'select'; options?: string[] };
type Starter = {
  pages: [Page, Page, Page];
  table?: { name: string; columns: Column[]; rows: Record<string, string>[] };
  notebook?: { title: string; text: string };
};
const name: Column = { name: 'Name', type: 'text' };

export const starters: Record<Persona, Starter> = {
  personal: {
    pages: [
      { title: 'Home', markdown: `## This week

I’m mapping the old footpaths around the station. The east path follows the canal past the mill.

- Add a sketch of the towpath to [[Reading Notes]]
- Pick a route from [[Ideas]] for the weekend` },
      { title: 'Reading Notes', markdown: `## A walker’s atlas

The first ferry crossed the canal beside the mill. A narrow iron bridge replaced it when the station opened.

## A clue on the map

The dotted line marks the former ferry route. I’ll look for the landing on my next walk.

[[Ideas]] · [[Home]]` },
      { title: 'Ideas', markdown: `## A pocket guide

Pair a sketch from [[Reading Notes]] with a photo taken from the same spot. A foldout map could show how the crossing changed.

- Photograph the bridge from the towpath
- Compare the riverbank with the old atlas

[[Home]]` },
    ],
    table: {
      name: 'Projects',
      columns: [name, { name: 'Status', type: 'select', options: ['Idea', 'Active', 'Done'] }, { name: 'Due', type: 'date' }],
      rows: [{ Name: 'Map the footpaths', Status: 'Active' }, { Name: 'Print a pocket guide', Status: 'Idea' }],
    },
  },
  team: {
    pages: [
      { title: 'Team Home', markdown: `## The print desk

Our team prints the neighborhood newsletter every Friday. We keep the approved proof in the blue folder by the press.

- First shift? Start with [[Onboarding Path]].
- For a print check, open the [[Team handbook]].` },
      { title: 'Onboarding Path', markdown: `## First shift

The shift lead pairs each new volunteer with a proofreader. Together they check the first copy against the approved proof.

- Find the blue folder at the print desk
- Check a sample with the [[Team handbook]]
- Add a shift note to [[Team Home]]` },
      { title: 'Team handbook', markdown: `## Before a print run

1. Compare the issue date with the proof in the blue folder.
2. Print one test copy and check the margins on both sides.
3. Ask the proofreader to initial the test copy before printing the batch.

If the date is wrong, return the proof to the shift lead.

[[Team Home]] · [[Onboarding Path]]` },
    ],
    table: {
      name: 'Team Tasks',
      columns: [name, { name: 'Owner', type: 'text' }, { name: 'Status', type: 'select', options: ['Todo', 'Doing', 'Done'] }],
      rows: [{ Name: 'Check Friday’s proof', Owner: 'Shift lead', Status: 'Doing' }, { Name: 'Print the newsletter', Status: 'Todo' }],
    },
  },
  study: {
    pages: [
      { title: 'Study Home', markdown: `## How does a book get back to its shelf?

The sample notebook follows a book from the return desk to the stacks. My first question is how a reservation changes the route.

- Try the recall exercise in [[How I Study]]
- Write down one correction in [[Learning Log]]` },
      { title: 'How I Study', markdown: `## Recall a process

1. Read one section of the sample notebook.
2. Close the text and sketch the route from memory.
3. Reopen the text and circle any step you missed.

I keep one question for tomorrow in my [[Learning Log]].

[[Study Home]]` },
      { title: 'Learning Log', markdown: `## Return desk

I thought all returns went straight to the sorting cart. Reserved books go to the pickup shelf first.

## Next session

Can I explain how the cart is sorted without looking at my notes?

[[How I Study]] · [[Study Home]]` },
    ],
    notebook: {
      title: 'Sample Notebook — Getting Started',
      text: `The neighborhood library

At the return desk, a volunteer scans the barcode inside each book. The catalog shows whether a reader has reserved the copy. Reserved books go to the pickup shelf with the reservation slip tucked inside.

Sorting the cart

The volunteer places unreserved books on the sorting cart. Each level of the cart corresponds to a section of the library. Within a section, the volunteer sorts books by the call number on the spine.

Back on the shelf

A second volunteer compares each call number with the shelf labels. The volunteer checks the neighboring books before sliding the copy into place. A book with a missing label goes to the catalog desk for a replacement.`,
    },
  },
  builder: {
    pages: [
      { title: 'Engineering Home', markdown: `## Gallery service

The gallery keeps a thumbnail for each image. A background worker builds the thumbnail when a new image arrives.

- Missing preview? Follow [[Runbook Template]].
- For the queue design, see [[Architecture Decisions]].` },
      { title: 'Runbook Template', markdown: `## Missing thumbnail

The gallery shows the original image but the preview stays blank.

1. Open the sample album and note the image ID.
2. Find the matching entry in the preview queue.
3. Record the job state and the last successful preview.

- Confirm the thumbnail appears in the album

[[Engineering Home]] · [[Architecture Decisions]]` },
      { title: 'Architecture Decisions', markdown: `## Build thumbnails in a queue

Large photos used to hold up the upload screen. The gallery now accepts the original file before the worker builds a preview.

The tradeoff is a short wait for the thumbnail. We show a placeholder while the job runs.

[[Runbook Template]] · [[Engineering Home]]` },
    ],
    table: {
      name: 'Services',
      columns: [name, { name: 'Tier', type: 'select', options: ['1', '2', '3'] }, { name: 'Repo', type: 'text' }],
      rows: [{ Name: 'Gallery', Tier: '1', Repo: 'gallery/web' }, { Name: 'Thumbnail worker', Tier: '2', Repo: 'gallery/worker' }],
    },
  },
};

// Each task has a matching passage on another page or in the study notebook.
export const taskSamples: Record<Persona, [string, string]> = {
  personal: ['Find the former ferry route', 'Check the foldout map'],
  team: ['Review the first copy', 'Check the issue date'],
  study: ['Review the recall process', 'Find the reservation slip'],
  builder: ['Find the preview queue', 'Check the placeholder'],
};

export function starterPages(persona: Persona, sampleTasks = false): Page[] {
  const pages = starters[persona].pages;
  if (!sampleTasks) return pages;
  const [first, ...others] = pages;
  const list = taskSamples[persona].map(label => '- [ ] ' + label).join('\n');
  return [{ ...first, markdown: first.markdown + '\n\n## Practice tasks\n\n' + list }, ...others];
}
