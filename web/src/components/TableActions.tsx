import { useState } from 'react';
import type { Editor } from '@tiptap/core';
import { Ellipsis, Plus } from 'lucide-react';
import { Sheet } from './WorkspaceSheet';

export function TableActions({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const more = [
    ['Toggle header row', () => editor.chain().focus().toggleHeaderRow().run()],
    ['Delete row', () => editor.chain().focus().deleteRow().run()],
    ['Delete column', () => editor.chain().focus().deleteColumn().run()],
    ['Delete table', () => editor.chain().focus().deleteTable().run()],
  ] as const;
  return (
    <>
      <div
        role="group"
        aria-label="Table actions"
        onMouseDown={(e) => e.preventDefault()}
        className="set-table-actions set-card sticky bottom-2 z-10 mx-auto flex w-fit gap-1 bg-set-panel p-1"
      >
        <button
          type="button"
          aria-label="Add row"
          className="set-btn-ghost"
          onClick={() => editor.chain().focus().addRowAfter().run()}
        >
          <Plus size={16} aria-hidden />
          Row
        </button>
        <button
          type="button"
          aria-label="Add column"
          className="set-btn-ghost"
          onClick={() => editor.chain().focus().addColumnAfter().run()}
        >
          <Plus size={16} aria-hidden />
          Column
        </button>
        <button
          type="button"
          aria-label="Table options"
          className="set-btn-ghost"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <Ellipsis size={18} aria-hidden />
        </button>
      </div>
      {open && (
        <Sheet title="Table options" close={() => setOpen(false)}>
          <div className="grid gap-1 text-sm">
            {more.map(([label, action]) => (
              <button
                type="button"
                key={label}
                className="set-btn-ghost min-h-11 text-left last:text-set-err"
                onClick={() => {
                  setOpen(false);
                  action();
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}
