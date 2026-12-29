import { useRef, useState, useLayoutEffect } from 'react';
import { getMarkRange, type Editor } from '@tiptap/core';
import { ArrowUpRight, Download, Unlink } from 'lucide-react';
import { Sheet } from './WorkspaceSheet';
import { safeLinkAddress } from '../lib/markdown';

export function selectedLink(editor: Editor, at?: number) {
  const { doc, selection, schema } = editor.state;
  const mark = schema.marks.link;
  const pos = at ?? selection.from;
  const range = getMarkRange(doc.resolve(pos), mark);
  const existing = range && (at !== undefined || selection.to <= range.to) ? range : undefined;
  const { from, to } = existing ?? selection;
  const href = existing
    ? doc.rangeHasMark(from, to, mark) &&
      doc.resolve(from).nodeAfter?.marks.find((m) => m.type === mark)?.attrs.href
    : '';
  return { doc, from, to, href: typeof href === 'string' ? href : '' };
}

export default function EditorLink({
  editor,
  link,
  close,
}: {
  editor: Editor;
  link: ReturnType<typeof selectedLink>;
  close: () => void;
}) {
  const [address, setAddress] = useState(link.href);
  const [label, setLabel] = useState('');
  const [error, fail] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const existing = !!link.href;
  const { from, to } = link;
  const candidate = address.trim();
  const destination = safeLinkAddress(
    /^[\w-]+(?:\.[\w-]+)+(?:\/|$)/.test(candidate)
      ? 'https://' + candidate
      : /^(?:[a-z]+:|[./#])/i.test(candidate) || candidate === link.href
        ? candidate
        : '',
  );
  const attachment = destination && /^\/api\/files\/notes\/[0-9a-f-]{36}$/.test(destination);
  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  function cancel() {
    close();
    if (!editor.isDestroyed) editor.commands.focus();
  }
  function apply(remove = false) {
    if (editor.isDestroyed || !editor.state.doc.eq(link.doc)) {
      fail('The text changed. Close this window and select the passage again.');
      return;
    }
    if (!remove && !destination) {
      fail('Enter a complete web address, an email link or a path in SET.');
      field.current?.focus();
      return;
    }
    // Markdown destinations end at a right parenthesis. Keep the full URL portable.
    const href = destination?.replaceAll('(', '%28').replaceAll(')', '%29') ?? '';
    const selection = editor.chain().setTextSelection({ from, to });
    const command = remove
      ? selection.unsetLink()
      : from !== to
        ? selection.setLink({ href })
        : selection.insertContent({
            type: 'text',
            text: label.trim() || href,
            marks: [{ type: 'link', attrs: { href } }],
          });
    // A confirmed link leaves a caret after its label. Otherwise the next
    // keystroke can replace the entire link when the dialog returns focus.
    if (from !== to) command.setTextSelection(to);
    command.unsetMark('link', { extendEmptyMarkRange: false });
    if (!command.run()) {
      fail('Select text outside a code block or a wiki link.');
      return;
    }
    cancel();
  }
  return (
    <Sheet title={existing ? 'Edit link' : 'Add link'} close={cancel}>
      <form
        className="set-sheet-form"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <label>
          Destination
          <input
            ref={field}
            className="set-input"
            value={address}
            placeholder="https://"
            autoComplete="off"
            inputMode="url"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={4096}
            onChange={(e) => {
              setAddress(e.target.value);
              fail('');
            }}
          />
        </label>
        {from === to && (
          <label>
            Link text
            <input
              className="set-input"
              value={label}
              maxLength={500}
              placeholder="Use the address"
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
        )}
        {existing && destination && (
          <a
            className="inline-flex min-h-11 items-center gap-2 text-set-accent"
            href={destination}
            download={attachment || undefined}
            target={attachment ? undefined : '_blank'}
            rel="noopener noreferrer"
          >
            {attachment ? (
              <>
                <Download size={17} aria-hidden />
                Download file
              </>
            ) : (
              <>
                <ArrowUpRight size={17} aria-hidden />
                Open {/^https?:/i.test(destination) ? new URL(destination).host : 'link'}
              </>
            )}
          </a>
        )}
        {error && (
          <p role="alert" className="text-set-err">
            {error}
          </p>
        )}
        <footer>
          {existing && (
            <button type="button" className="set-btn mr-auto" onClick={() => apply(true)}>
              <Unlink size={16} aria-hidden />
              Remove link
            </button>
          )}
          <button className="set-btn-primary" type="submit" disabled={!address.trim()}>
            {existing ? 'Save link' : 'Add link'}
          </button>
        </footer>
      </form>
    </Sheet>
  );
}
