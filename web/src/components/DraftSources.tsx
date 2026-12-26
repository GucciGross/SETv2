import { useRef, type ReactNode } from 'react';
import { BookOpen, CalendarDays, ClipboardPaste, File, Files, FileSpreadsheet, FileText, Info, Mail, Presentation, Upload } from 'lucide-react';
import { maxSources, sourceLimit, sourceSize } from '../lib/draftReview';
import SelectedSources from './connections/SelectedSources';
import type { DraftConfig, Draft, Source } from '../lib/pageDrafts';
import { GoogleSources, type DriveSource } from './DraftGoogle';

const kinds = {
  page: { label: 'SET page', Icon: BookOpen },
  google: { label: 'Google Docs', Icon: FileText },
  sheet: { label: 'Google Sheets', Icon: FileSpreadsheet },
  slides: { label: 'Google Slides', Icon: Presentation },
  calendar: { label: 'Google Calendar', Icon: CalendarDays },
  gmail: { label: 'Gmail', Icon: Mail },
  upload: { label: 'File', Icon: File },
  paste: { label: 'Pasted text', Icon: ClipboardPaste },
};

type Props = {
  draft: Draft; reviewing: boolean; config: DraftConfig | null;
  inspect: (source: Source) => void; append: (sources: Source[]) => void;
  upload: (files: File[]) => void; pages: () => void; paste: () => void;
  pick: (kind: DriveSource, range?: string) => void; browse: (service: 'gmail' | 'calendar') => void;
  disconnect: ReactNode;
};

export function DraftSources({ draft, reviewing, config, inspect, append, upload, pages, paste, pick, browse, disconnect }: Props) {
  const file = useRef<HTMLInputElement>(null);
  const { sources, replyLinks } = draft;
  const full = sources.length >= maxSources;
  const missing = sources.filter(s => s.text.trim() && !draft.text.includes(s.text));
  const size = sourceSize(sources);
  return <>
    <SelectedSources sources={replyLinks} label="Assignment sources"/>
    <header className="draft-rail-heading">
      <h3>{replyLinks?.length ? 'Added copies' : 'Sources'}</h3>
      <span aria-label={sources.length + ' of ' + maxSources + ' sources'}>{sources.length} / {maxSources}</span>
    </header>
    {sources.length > 0 ? <>
      <ol className="draft-index">
        {sources.map((source, i) => {
          const { Icon, label } = kinds[source.kind];
          return <li key={source.kind + ':' + source.id}>
            <button type="button" className="draft-index-row" onClick={() => inspect(source)} aria-haspopup="dialog">
              <span className="draft-number">{i + 1}</span>
              <span className="min-w-0">
                <span className="line-clamp-2">{source.title || 'Untitled'}</span>
                <span className="draft-kind"><Icon size={13} aria-hidden />{label}</span>
              </span>
              {!!source.warnings.length && <Info className="ml-auto" size={14} aria-label="Review import notes" />}
            </button>
          </li>;
        })}
      </ol>
      <div className="draft-limit">
        <meter aria-label="Source characters" min={0} max={sourceLimit} value={size} />
        <span>{size.toLocaleString()} / {sourceLimit.toLocaleString()} characters</span>
      </div>
    </> : null}
    {!reviewing && <>
      {!!missing.length && <button className="set-btn w-full" onClick={() => append(missing)}>
        <Files size={15} aria-hidden />Append {missing.length} {missing.length === 1 ? 'source' : 'sources'}</button>}
      <div className="draft-source-actions">
        <button className="draft-source" disabled={full} onClick={pages} aria-haspopup="dialog"><BookOpen size={16} />Add SET pages</button>
        <button className="draft-source" disabled={full} onClick={() => file.current?.click()} aria-describedby="draft-file-help">
          <Upload size={16} />Upload files</button>
        <input type="file" multiple hidden ref={file} aria-label="Upload files" accept=".docx,.pptx,.pdf,.md,.markdown,.txt"
          onChange={e => { upload(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''; }} />
        <p id="draft-file-help" className="draft-help">PDF, DOCX, PPTX, TXT or Markdown<br />Up to 10 MiB each</p>
        <button className="draft-source" disabled={full} onClick={paste} aria-haspopup="dialog"><ClipboardPaste size={16} />Paste text</button>
      </div>
      {config?.google ? <div className="draft-google">
        <GoogleSources config={config} disabled={full} pick={pick} browse={browse} />
        {disconnect}
      </div> : config?.googleConfigured && <p className="draft-help">An owner can enable Google Drive in Settings → Workspace.</p>}
    </>}
  </>;
}
