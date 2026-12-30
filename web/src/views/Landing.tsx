import type { ReactNode } from 'react';
import { ArrowRight, ArrowUpRight, Bot, BookOpen, Files, Route, Settings2 } from 'lucide-react';
import { InstallCommands, pageWidth, PublicHeader, repository, textLink } from './PublicEntry';
import TrailPreview from './TrailPreview';

const modelProvider = 'https://llm.wandgx.com';
const capabilities = [
  {
    icon: Files, name: 'Write a shared handbook',
    description: 'Connect pages with wiki links, follow backlinks through the graph, and organize records in table, board, calendar or gallery views. Import and export pages as Markdown.',
  },
  {
    icon: Route, name: 'Build a learning path',
    description: 'Start with existing pages or import documents. Review the lessons and questions, assign a due date, and see which steps your team has completed. Learners can keep private study notes and revisit questions over time.',
  },
  {
    icon: BookOpen, name: 'Research with sources',
    description: 'Collect PDFs, web pages and transcripts in a notebook. With an AI provider connected, ask questions with citations and create flashcards, quizzes, study guides or audio overviews.',
  },
  {
    icon: Bot, name: 'Work with an agent',
    description: 'Ask Copilot to find a page or draft a change for your approval. Connect an MCP client such as Claude, ChatGPT or Cursor to your workspace.',
    link: <a href="/agents" className={textLink}>Connect an agent</a>,
  },
  {
    icon: Settings2, name: 'Choose your workspace tools',
    description: 'In Settings, choose which tools your team sees. Each workspace can enable Learning Paths, a code editor and terminal, a canvas, a dataset library, or a 3D and CAD viewer.',
  },
];

export default function Landing({ actions }: { actions?: ReactNode }) {
  return (
    <div className="min-h-screen bg-set-bg text-set-text pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <PublicHeader installation={!!actions} />
      <main>
        <div className={pageWidth + ' grid items-center justify-items-center gap-11 pb-16 pt-9 sm:pb-24 sm:pt-14 lg:grid-cols-[1.06fr_1fr] lg:justify-items-start lg:gap-14 lg:pb-28 lg:pt-20'}>
          <div className="w-full max-w-[38rem]">
            <h1 className="set-display text-balance text-[clamp(2.15rem,10.75vw,4.5rem)] !leading-[1.04] lg:text-[clamp(3rem,5.25vw,4.125rem)]">
              {actions ? 'Your knowledge workspace' : 'Teach what your team knows.'}
            </h1>
            <p className="mt-5 max-w-[28rem] text-[1.0625rem] leading-relaxed text-set-dim sm:text-lg">
              {actions
                ? 'Write a private note or start a shared page. Sketch a process on Canvas, track issues in Work and turn team knowledge into lessons.'
                : 'Turn handbooks, slides and spreadsheets into lessons and recall questions. SET runs on your own server.'}
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-2 sm:gap-3">
              {actions ?? <>
                <a href="/self-host" className="set-btn-primary inline-flex min-h-12 items-center gap-2.5 px-3 text-[.9375rem] sm:px-5">
                  Self-host SET <ArrowRight size={17} aria-hidden />
                </a>
                <a href="/docs" className="set-btn-ghost inline-flex min-h-12 items-center px-2 text-[.9375rem] text-set-text sm:px-3">Read the docs</a>
              </>}
            </div>
          </div>
          <div className="w-full min-w-0 max-w-[38rem]">
            <TrailPreview />
          </div>
        </div>

        <section className="border-y border-set-border bg-set-panel">
          <div className={pageWidth + ' grid gap-10 py-16 lg:grid-cols-[.85fr_1.15fr] lg:gap-20 lg:py-24'}>
            <div>
              <h2 className="set-display max-w-[14ch] text-[clamp(2.5rem,4vw,3.6rem)]">How teams use SET</h2>
              <p className="mt-4 max-w-[38ch] leading-relaxed text-set-dim">
                Give each team its own space with owners, editors and viewers. Discuss changes in page comments and mention a teammate when you need a second opinion.
              </p>
            </div>
            <dl className="divide-y divide-set-border">
              {capabilities.map(({ icon: Icon, name, description, link }) => (
                <div key={name} className="py-6 first:pt-0 last:pb-0">
                  <dt className="flex items-center gap-3.5 text-lg font-semibold tracking-tight">
                    <Icon size={20} strokeWidth={1.65} aria-hidden className="shrink-0 text-set-accent" /> {name}
                  </dt>
                  <dd className="mt-2 pl-[2.125rem] text-[.9375rem] leading-relaxed text-set-dim">
                    {description}{link && <div className="mt-2">{link}</div>}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {!actions && <section className={pageWidth + ' grid items-start gap-10 py-16 lg:grid-cols-2 lg:gap-20 lg:py-24'}>
          <div>
            <h2 className="set-display text-[clamp(2.5rem,4vw,3.6rem)]">Run your own copy.</h2>
            <p className="mt-4 max-w-[46ch] leading-relaxed text-set-dim">
              SET is free to self-host under AGPL-3.0. Docker Compose runs the app, API, PostgreSQL and Redis together. Create accounts on your installation.
            </p>
            <a href="/self-host" className="set-btn-primary mt-6 inline-flex min-h-11 items-center gap-2 px-4">
              Self-hosting instructions <ArrowRight size={16} aria-hidden />
            </a>
          </div>
          <div className="min-w-0 space-y-5">
            <InstallCommands />
            <p className="text-sm leading-relaxed text-set-dim">
              AI is optional. Connect Ollama, LM Studio, vLLM or an OpenAI-compatible service in Settings → AI Providers.
              For a paid hosted option, <a className={textLink} href={modelProvider} target="_blank" rel="noreferrer">get an API key at llm.wandgx.com</a>.
            </p>
          </div>
        </section>}
      </main>
      <footer className="border-t border-set-border">
        <div className={pageWidth + ' flex flex-wrap items-center justify-between gap-x-8 gap-y-3 py-7 text-sm text-set-dim'}>
          <div>
            <p className="font-semibold text-set-text">SET · Strategic Enablement Toolkit</p>
            <p className="mt-1 text-xs">Mascot concept inspired by the Apache-2.0 OpenMausBot project.</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-6">
            {actions && <a href="/self-host" className="py-3 hover:text-set-text">Self-hosting instructions</a>}
            <a href="/docs" className="py-3 hover:text-set-text">Docs</a>
            <a href="/agents" className="py-3 hover:text-set-text">Agents</a>
            <a className="inline-flex items-center gap-1 py-3 hover:text-set-text" href={repository} target="_blank" rel="noreferrer">
              GitHub <ArrowUpRight size={14} aria-hidden />
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
