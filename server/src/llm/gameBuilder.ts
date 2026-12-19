import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { one, q } from '../db.js';
import { requireSpace } from '../lib/http.js';
import { gameModels, gameOllama, type GameModel, type GameOllama } from './gameOllama.js';

// Anyone who registers can own a workspace. Only the operator can delegate
// disk/GPU use. Never take an inference endpoint from a provider or request.
export function gameHost(spaceId: string, env = process.env): Parameters<typeof gameOllama>[0] | undefined {
  if (env.SET_DEPLOYMENT_MODE !== 'self-hosted' || !z.string().uuid().safeParse(spaceId).success) return;
  if (!env.SET_LOCAL_GAME_SPACES?.split(',').some(id => id.trim().toLowerCase() === spaceId.toLowerCase())) return;
  const host = env.SET_GAME_OLLAMA ?? 'compose';
  if (host === 'compose' || host === 'host' || host === 'loopback') return host;
}

export function knownGameModel(value: unknown): value is GameModel {
  return gameModels.some(item => item.id === value);
}

export async function localBuilder(spaceId: string) {
  const host = gameHost(spaceId);
  if (!host) return;
  const row = await one<{ active_model: string }>(
    'SELECT active_model FROM local_game_builders WHERE space_id=$1 AND active_host=$2', [spaceId, host]);
  if (row && knownGameModel(row.active_model)) return { model: row.active_model, host } as const;
}

const input = z.object({ model: z.custom<GameModel>(knownGameModel).nullable() }).strict();
const fresh = "updated_at > now() - interval '60 seconds'";
const owning = "EXISTS (SELECT 1 FROM memberships WHERE space_id=$1 AND user_id=$3 AND role='owner')";
const clearJob = 'job_id=NULL,job_model=NULL,job_status=NULL,job_percent=NULL,job_error=NULL,updated_at=now()';
const interrupted = 'Setup stopped. Retry to resume the download.';
type Params = { Params: { spaceId: string } };
type Phase = 'downloading' | 'testing';
type State = {
  active_model: string | null; active_host: string | null; job_model: GameModel | null;
  job_status: Phase | 'failed' | null; job_percent: number | null; job_error: string | null; fresh: boolean;
};

// The browser can close while a model downloads. The job ID fences off late
// completions after a stop, retry, lost owner role, or another worker taking over.
export async function installGameModel(ollama: GameOllama, model: GameModel, signal: AbortSignal,
  progress: (status: Phase, percent: number | null) => void) {
  const inventory = () => ollama.installed(AbortSignal.any([signal, AbortSignal.timeout(5000)]));
  if (!(await inventory()).includes(model)) {
    await ollama.pull(model, signal, n => progress('downloading', n));
    if (!(await inventory()).includes(model)) throw Error('Missing download');
  }
  signal.throwIfAborted();
  progress('testing', null);
  // The first GPU load can spend several minutes compiling kernels. A warm
  // retry costs one small inference, never another multi-GB pull. Cancellation
  // and invalid responses must still terminate setup immediately.
  const coldStart = AbortSignal.timeout(240_000);
  try {
    await ollama.test(model, AbortSignal.any([signal, coldStart]));
  } catch (error) {
    if (signal.aborted || !coldStart.aborted) throw error;
    await ollama.test(model, AbortSignal.any([signal, AbortSignal.timeout(180_000)]));
  }
  signal.throwIfAborted();
}

export async function gameBuilderRoutes(app: FastifyInstance) {
  const path = '/spaces/:spaceId/ai/game-builder';
  const workers = new Map<string, AbortController>();
  app.addHook('onClose', async () => {
    for (const worker of workers.values()) worker.abort();
  });

  // Authors see only the selection. Inventory, progress and installation
  // controls belong to owners and never appear in learner views.
  app.get<Params>(path + '/selection', async (req, reply) => {
    const { spaceId } = req.params;
    if (!await requireSpace(req, reply, spaceId, 'editor', 'gameBuilder')) return;
    reply.header('Cache-Control', 'no-store');
    const builder = await localBuilder(spaceId);
    return { name: gameModels.find(m => m.id === builder?.model)?.name ?? null };
  });

  app.get<Params>(path, async (req, reply) => {
    const { spaceId } = req.params;
    if (!await requireSpace(req, reply, spaceId, 'owner')) return;
    reply.header('Cache-Control', 'no-store');
    const host = gameHost(spaceId);
    if (!host) return { access: 'disabled', models: [], active: null, job: null };
    const [state, installed] = await Promise.all([
      one<State>(`SELECT *,${fresh} AS fresh FROM local_game_builders WHERE space_id=$1`, [spaceId]),
      gameOllama(host).installed(AbortSignal.timeout(3500)).catch(() => null),
    ]);
    const active = state?.active_host === host && knownGameModel(state.active_model) ? state.active_model : null;
    const job = state?.job_status && state.job_model ? {
      model: state.job_model, status: state.fresh ? state.job_status : 'failed',
      percent: state.job_percent, error: state.job_error ?? (state.fresh ? undefined : interrupted),
    } : null;
    return { access: installed ? 'ready' : 'offline', active, job,
      models: gameModels.map(m => ({ ...m, installed: !!installed?.includes(m.id) })) };
  });

  async function stop(spaceId: string, disable: boolean) {
    // A separate Stop action preserves the last working choice.
    await q(`UPDATE local_game_builders SET ${clearJob}
      ${disable ? ',active_model=NULL,active_host=NULL' : ''} WHERE space_id=$1`, [spaceId]);
    workers.get(spaceId)?.abort();
  }

  app.post<Params>(path + '/cancel', async (req, reply) => {
    const { spaceId } = req.params;
    if (!await requireSpace(req, reply, spaceId, 'owner')) return;
    if (!gameHost(spaceId)) return reply.code(403).send({ error: 'Local setup is disabled for this workspace.' });
    await stop(spaceId, false);
    return { ok: true };
  });

  app.post<Params>(path, async (req, reply) => {
    const { spaceId } = req.params;
    if (!await requireSpace(req, reply, spaceId, 'owner')) return;
    const host = gameHost(spaceId);
    if (!host) return reply.code(403).send({ error: 'Local setup is disabled for this workspace.' });
    const parsed = input.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Choose a model from the list.' });
    const { model } = parsed.data;
    if (!model) {
      await stop(spaceId, true);
      return { ok: true };
    }

    const id = randomUUID();
    const key = [spaceId, id, req.user!.id];
    const claim = await one(`INSERT INTO local_game_builders (space_id,job_id,job_model,job_status)
      VALUES ($1,$2,$3,'downloading') ON CONFLICT (space_id) DO UPDATE SET
      job_id=$2,job_model=$3,job_status='downloading',job_percent=NULL,job_error=NULL,updated_at=now()
      WHERE local_game_builders.job_id IS NULL OR local_game_builders.updated_at <= now() - interval '60 seconds'
      RETURNING job_id`, [spaceId, id, model]);
    if (!claim) {
      const same = await one('SELECT 1 FROM local_game_builders WHERE space_id=$1 AND job_model=$2', [spaceId, model]);
      if (!same) return reply.code(409).send({ error: 'Stop the current installation before switching models.' });
      return { ok: true };
    }
    const controller = new AbortController();
    workers.set(spaceId, controller);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4 * 60 * 60 * 1000)]);
    const run = async () => {
      let phase: Phase = 'downloading', percent: number | null = null, writing = false;
      const report = async () => {
        if (writing) return;
        writing = true;
        try {
          const held = await one(`UPDATE local_game_builders SET job_status=$4,job_percent=$5,updated_at=now()
            WHERE space_id=$1 AND job_id=$2 AND ${owning} RETURNING job_id`, [...key, phase, percent]);
          if (!held) controller.abort();
        } catch { controller.abort(); }
        finally { writing = false; }
      };
      const heartbeat = setInterval(report, 2000);
      try {
        await installGameModel(gameOllama(host), model, signal, (status, n) => {
          phase = status;
          percent = n;
          if (phase === 'testing') void report();
        });
        const saved = await one(`UPDATE local_game_builders SET active_model=$4,active_host=$5,${clearJob}
          WHERE space_id=$1 AND job_id=$2 AND ${owning} RETURNING active_model`, [...key, model, host]);
        if (!saved) throw Error('Setup stopped');
      } catch {
        const message = signal.aborted ? interrupted : phase === 'downloading'
          ? 'Download failed. Check Ollama, free disk space and the network, then retry.'
          : 'The model failed its test. Check Ollama and available memory, or try a smaller model.';
        await q(`UPDATE local_game_builders SET job_id=NULL,job_status='failed',job_error=$3,updated_at=now()
          WHERE space_id=$1 AND job_id=$2`, [spaceId, id, message]);
      } finally {
        clearInterval(heartbeat);
        if (workers.get(spaceId) === controller) workers.delete(spaceId);
      }
    };
    void run().catch(() => app.log.warn('Could not save local game setup status'));
    return { ok: true };
  });
}
