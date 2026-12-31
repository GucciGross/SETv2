import { ArrowUpRight } from 'lucide-react';
import { InstallCommands, PublicHeader, textLink } from './PublicEntry';

export default function SelfHost() {
  return (
    <div className="min-h-screen bg-set-bg pt-[env(safe-area-inset-top)] text-set-text">
      <PublicHeader installation />
      <main className="mx-auto max-w-[43rem] px-5 pb-20 pt-10 sm:px-9 sm:pt-16">
        <h1 className="set-display text-[clamp(2.8rem,8vw,4.5rem)]">Self-host SET</h1>
        <p className="mt-4 text-lg leading-relaxed text-set-dim">
          Run SET for free on your computer or server. You manage accounts, workspace data and backups.
        </p>

        <h2 className="set-display mb-3 mt-10 text-[2rem]">Start on your computer</h2>
        <p className="mb-5 leading-relaxed text-set-dim">
          Install Git, Bash and Docker with Docker Compose. Run these commands in a fresh directory. The setup script creates local secrets and keeps any existing <code>.env</code> file.
        </p>
        <InstallCommands />
        <p className="mt-5 leading-relaxed text-set-dim">
          Open <code className="break-words text-[.9em] text-set-text">http://localhost:8080/login</code> to create an account on your installation.
          To close registration, set <code className="text-[.9em] text-set-text">REGISTRATION_OPEN=0</code> in <code>.env</code> and run <code className="text-[.9em] text-set-text">docker compose up -d</code> again.
        </p>
        <h2 className="set-display mb-3 mt-10 text-[2rem]">Before inviting a team</h2>
        <p className="leading-relaxed text-set-dim">
          Use a private network, VPN or trusted HTTPS address. Check access controls and test a restore from your own encrypted backups.
        </p>
        <a className={textLink + ' mt-3 inline-flex min-h-11 items-center gap-2'}
          href="https://github.com/GucciGross/SETv2#readme" target="_blank" rel="noreferrer">
          Read the installation documentation <ArrowUpRight size={16} aria-hidden className="shrink-0" />
        </a>
        <h2 className="set-display mb-3 mt-10 text-[2rem]">Optional remote access</h2>
        <p className="leading-relaxed text-set-dim">
          A workspace owner can pair SET Cloud Relay in <strong>Settings → Remote access</strong>.
          Your server connects over outbound HTTPS and must stay online. Relay needs no inbound ports on your network or paid plan.
        </p>
        <a className={textLink + ' mt-3 inline-flex min-h-11 items-center gap-2'} href="/docs?section=self-hosting">
          Review relay access and data handling <ArrowUpRight size={16} aria-hidden />
        </a>
      </main>
    </div>
  );
}
