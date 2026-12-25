import { Link } from 'react-router-dom';
import { BookOpen, Github, Wrench } from 'lucide-react';
import AgentSetup from '../components/connections/AgentSetup';
import AgentMemorySetup from '../components/AgentMemorySetup';

const TOOLS = [
  { group: 'Read', items: ['recall_memory', 'search_workspace', 'list_pages', 'read_page', 'read_page_backlinks', 'list_databases', 'query_database', 'list_notebooks', 'list_sources', 'search_knowledge', 'list_study_decks', 'get_deck', 'get_next_learning_step', 'list_my_tasks', 'list_activity', 'list_notifications', 'list_models_3d'] },
  { group: 'Write', items: ['create_page', 'append_to_page', 'update_page_properties', 'create_comment', 'create_database_row', 'update_database_row', 'create_notebook', 'add_notebook_source', 'generate_study_material', 'import_from_dataset', 'create_page_template'] },
];

/** Public setup uses the same discovery and copy flow as workspace settings. */
export default function AgentsLanding() {
  return (
    <div className="min-h-screen bg-set-bg text-set-text overflow-x-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <header className="border-b border-set-border/60 bg-set-panel/40 backdrop-blur sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center gap-3">
          <a href="/" className="font-bold text-set-text text-lg tracking-tight">SET</a>
          <span className="hidden sm:inline text-[10px] uppercase tracking-widest text-set-dim border border-set-border rounded-full px-2 py-0.5">MCP</span>
          <nav className="ml-auto flex items-center gap-1 sm:gap-2 text-sm">
            <a href="/docs" className="set-btn-ghost">Docs</a>
            <a href="https://github.com/GucciGross/SETv2" target="_blank" rel="noreferrer" aria-label="GitHub" className="set-btn-ghost flex items-center gap-1.5">
              <Github size={14} aria-hidden/> <span className="hidden sm:inline">GitHub</span>
            </a>
            <Link to="/self-host" className="set-btn">Self-host SET</Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6">
        <AgentSetup/>
        <section className="text-sm leading-relaxed">
          <h2 className="text-lg font-semibold">Access and activity</h2>
          <p className="mt-1 text-set-dim">The app can retain what it reads. Disconnect it in <strong>Connections → My access</strong>. Owners can review activity under <strong>Manage</strong>.</p>
          <div className="mt-2 flex flex-wrap gap-x-5 text-set-accent">
            <Link to="/docs?section=mcp" className="inline-flex min-h-11 items-center gap-2 underline">
              <BookOpen size={16} aria-hidden/>MCP setup and examples
            </Link>
            <a href="/api/mcp/docs.json" className="inline-flex min-h-11 items-center underline">MCP tool catalog</a>
            <a href="/api/v1/openapi.json" className="inline-flex min-h-11 items-center underline">Content API schema</a>
          </div>
          <AgentMemorySetup/>
        </section>
        <details className="border-t border-set-border text-sm">
          <summary className="w-fit cursor-pointer py-4 font-semibold">Common MCP tools</summary>
          <p className="mb-4 text-set-dim">Run <code>tools/list</code> in your client to see which tools your connection can use.</p>
          <div className="grid md:grid-cols-2 gap-4">
            {TOOLS.map((g) => (
              <div key={g.group} className="min-w-0 py-3">
                <div className="text-sm font-semibold mb-3 flex items-center gap-1.5">
                  {g.group === 'Read' ? <BookOpen size={12} /> : <Wrench size={12} />} {g.group} tools ({g.items.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {g.items.map((t) => (
                    <span key={t} className="text-xs font-mono [overflow-wrap:anywhere] border border-set-border bg-set-panel2 rounded px-1.5 py-0.5 text-set-text/80">{t}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </details>
      </main>

      <footer className="border-t border-set-border/60">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 text-xs text-set-dim flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>SET — Strategic Enablement Toolkit · AGPL-3.0</span>
          <span className="flex items-center gap-3">
            <a href="/docs" className="hover:text-set-text">Docs</a>
            <a href="https://github.com/GucciGross/SETv2" target="_blank" rel="noreferrer" className="hover:text-set-text">GitHub</a>
            <a href="https://llm.wandgx.com" target="_blank" rel="noreferrer" className="hover:text-set-text">Hosted LLM</a>
          </span>
        </div>
      </footer>
    </div>
  );
}
