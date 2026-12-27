import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { SquareTerminal } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../stores/app';

interface Line {
  text: string;
  kind: 'in' | 'out' | 'err';
}

export default function TerminalView() {
  const { spaceId } = useParams();
  const user = useApp(s => s.user?.id);
  return user && spaceId ? <Console key={user + '/' + spaceId} spaceId={spaceId} /> : null;
}

function Console({ spaceId }: { spaceId: string }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [index, setIndex] = useState(-1);
  const [busy, setBusy] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const commandField = useRef<HTMLInputElement>(null);
  const draft = useRef('');

  useEffect(() => {
    const pane = log.current;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [lines, busy]);

  async function execute(command: string) {
    if (!command || busy) return;
    commandField.current?.focus({ preventScroll: true });
    setInput('');
    setHistory(items => [...items, command]);
    setIndex(-1);
    if (command === 'clear' || command === 'cls') {
      setLines([]);
      return;
    }
    setBusy(true);
    setLines(items => [...items, { text: 'set> ' + command, kind: 'in' }]);
    try {
      const { output } = await api.post<{ output: string }>('/terminal/exec', { spaceId, command });
      setLines(items => [...items, { text: output || 'No output.', kind: 'out' }]);
    } catch (error) {
      const text = error instanceof ApiError && error.status < 500
        ? error.message : 'No response. Check the workspace before repeating a command that makes changes.';
      setLines(items => [...items, { text, kind: 'err' }]);
    } finally { setBusy(false); }
  }

  function browse(direction: -1 | 1) {
    if (!history.length || (index === -1 && direction === 1)) return;
    if (index === -1) draft.current = input;
    const next = Math.max(0, (index < 0 ? history.length : index) + direction);
    setIndex(next < history.length ? next : -1);
    setInput(history[next] ?? draft.current);
  }

  return <div className="flex h-full min-h-0 flex-col">
    <header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-set-border bg-set-panel px-4 text-sm">
      <SquareTerminal size={16} className="text-set-accent" aria-hidden />
      <h1 className="mr-auto font-medium">Workspace console</h1>
      <button type="button" className="set-btn-ghost min-h-11" disabled={busy} onClick={() => execute('help')}>Commands</button>
    </header>
    <div ref={log} role="log" aria-label="Command output" tabIndex={0}
      className="min-h-20 flex-1 overflow-y-auto p-4 font-mono text-[13px] leading-relaxed sm:p-6">
      {lines.map((line, i) => <pre key={i} className={'whitespace-pre-wrap break-words ' +
        (line.kind === 'in' ? 'mb-1 mt-4 text-set-accent first:mt-0' : line.kind === 'err' ? 'text-set-err' : '')}>
        {line.text}
      </pre>)}
      {busy && <p className="text-set-dim">Running…</p>}
    </div>
    <form onSubmit={e => { e.preventDefault(); void execute(input.trim()); }}
      className="flex shrink-0 items-center gap-2 border-t border-set-border bg-set-panel p-3 font-mono focus-within:border-set-accent">
      <span aria-hidden className="text-sm text-set-accent">set&gt;</span>
      <input ref={commandField} aria-label="Workspace command" autoCapitalize="none" autoComplete="off" spellCheck={false}
        maxLength={4000} className="min-h-11 min-w-0 flex-1 rounded-md bg-transparent px-2 text-base sm:text-sm"
        value={input} placeholder="help" autoFocus
        onChange={e => { setInput(e.target.value); setIndex(-1); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
          e.preventDefault();
          browse(e.key === 'ArrowUp' ? -1 : 1);
        }} />
      <button className="set-btn min-h-11" disabled={busy || !input.trim()}>Run</button>
    </form>
  </div>;
}
