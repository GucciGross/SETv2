import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApiResource } from '../../lib/useApiResource';
import Snippet from './Snippet';

export default function MemoScript({ spaceId, actions }: { spaceId: string; actions: boolean }) {
  const books = useApiResource<{ notebooks: { id: string; title: string }[] }>('/spaces/' + spaceId + '/notebooks');
  const [selected, choose] = useState('');
  const options = books.data?.notebooks ?? [];
  const id = options.find(n => n.id === selected)?.id ?? options[0]?.id;
  const root = 'node examples/content/voice-memo.mjs --origin ' + window.location.origin +
    ' --space ' + spaceId + ' --notebook ' + id;
  return <div className="mt-5 space-y-3 border-t border-set-border pt-4">
    <h4 className="font-semibold">Preview an import</h4>
    {books.loading ? <p role="status">Loading notebooks…</p> : books.error
      ? <p role="alert">Couldn’t load notebooks. <button className="set-btn min-h-11" onClick={books.reload}>Retry</button></p>
      : !id ? <Link className="inline-flex min-h-11 items-center text-set-accent underline" to={`/app/space/${spaceId}/notebooks`}>Create a notebook first</Link> : <>
        <label className="block font-medium">Destination notebook
          <select className="set-input mt-1 block min-h-11 w-full font-normal" value={id} onChange={e => choose(e.target.value)}>
            {options.map(book => <option key={book.id} value={book.id}>{book.title}</option>)}
          </select>
        </label>
        <p>In a SET checkout, set <code>SET_API_KEY</code> privately. Preview sends the transcript to SET without saving it.</p>
        <details>
          <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-set-accent">PLAUD recording</summary>
          <p>Sign in with <code>plaud login</code>. Replace <code>FILE_ID</code> with an ID from <code>plaud files</code> and edit the title.</p>
          <Snippet label="Copy PLAUD preview" value={root + ' --plaud FILE_ID --title "Shift handover"' + (actions ? ' --actions' : '')}/>
        </details>
        <details>
          <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-set-accent">Transcript file</summary>
          <Snippet label="Copy transcript preview" value={root + ' --file "transcript.txt"' + (actions ? ' --actions' : '')}/>
        </details>
        <p className="text-set-dim">Add <code>--show-tasks</code> in a private terminal to check the text. Add <code>--apply</code> to save {actions ? 'and run the selected actions' : 'the transcript and tasks'}.</p>
      </>}
  </div>;
}
