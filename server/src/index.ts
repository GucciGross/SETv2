import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import websocket from '@fastify/websocket';
import { join } from 'node:path';
import { config } from './config.js';
import { pool } from './db.js';
import { deploymentSettings, validatePublicDeployment } from './deployment.js';
import { migrate } from './migrate.js';
import { bus } from './lib/events.js';
import { authRoutes } from './auth/routes.js';
import { oidcRoutes } from './auth/oidc.js';
import { installSessionGuard } from './auth/session.js';
import { currentCompany, installCompanyHost } from './billing/enterpriseHost.js';
import { enterpriseRoutes } from './billing/enterprise.js';
import { installRequestScope } from './security/request-scope.js';
import { installWriter } from './pages/writer.js';
import { installHealth } from './ops/health.js';
import { workspaceHealthRoutes } from './ops/workspaceHealth.js';
import { spaceRoutes } from './spaces/routes.js';
import { pageRoutes } from './pages/routes.js';
import { pageDraftRoutes } from './drafts/routes.js';
import { canvasRoutes } from './canvas/routes.js';
import { databaseRoutes, pathRoutes } from './databases/routes.js';
import { trainingRoutes } from './learning/import.js';
import { practiceRoutes } from './learning/practice.js';
import { procedureRoutes } from './learning/procedures.js';
import { alignmentRoutes } from './learning/alignment.js';
import { decisionRoutes } from './learning/decisions.js';
import { revisionRoutes } from './learning/revision.js';
import { contentRoutes } from './api/routes.js';
import { draftRoutes } from './learning/drafts.js';
import { studyNoteRoutes } from './learning/notes.js';
import { intelligenceRoutes } from './intelligence/routes.js';
import { ragRoutes } from './rag/routes.js';
import { subjectRoutes } from './subjects/routes.js';
import { researchRoutes } from './research/routes.js';
import { companionRoutes } from './companion/routes.js';
import { llmRoutes } from './llm/routes.js';
import { agentRoutes } from './agents/routes.js';
import { h5pRoutes } from './h5p/routes.js';
import { studyRoutes } from './study/routes.js';
import { modelsRoutes } from './models3d/routes.js';
import { collabRoutes } from './collab/routes.js';
import { fileRoutes } from './files/routes.js';
import { installAssetAccess } from './files/access.js';
import { libraryRoutes } from './library/routes.js';
import { codeRoutes, terminalRoutes } from './code/routes.js';
import { notificationRoutes, commentRoutes, pathProgressRoutes } from './team/routes.js';
import { pushRoutes } from './team/push.js';
import { myTasksRoutes, kitRoutes } from './team/mytasks.js';
import { waitlistRoutes } from './waitlist.js';
import { activityRoutes } from './team/activity.js';
import { importZipRoutes } from './team/importZip.js';
import { memoryLinkRoutes } from './spaces/memoryLinks.js';
import { noteRoutes } from './notes/routes.js';
import { memoryExportRoutes } from './observations/export.js';
import { startNotionSync } from './spaces/notionSync.js';
import { memoryConnectRoutes } from './spaces/memoryConnect.js';
import { startBackgroundPickup } from './operations/background.js';
import { startCloudSync } from './spaces/memoryCloudSync.js';
import { codegraphRoutes } from './team/codegraph.js';
import {slackRoutes} from './operations/slack.js';
import {schedule} from './operations/alerts.js';
import { mcpRoutes } from './mcp/routes.js';
import { mcpDiscovery } from './mcp/authorization.js';
import { skillsRoutes } from './skills/routes.js';
import { onboardingRoutes } from './onboarding/routes.js';
import { copilotKitRoutes } from './copilotkit/route.js';
import { copilotVoiceRoutes } from './copilotkit/voice.js';
import { codexRoutes } from './codex/routes.js';
import { channelRoutes } from './channels/routes.js';
import { wandgxRoutes } from './wandgx/routes.js';
import { clipRoutes } from './clip/routes.js';
import { billingRoutes } from './billing/routes.js';
import { seed } from './seed.js';

async function main() {
  validatePublicDeployment();
  const deployment = deploymentSettings();
  const app = Fastify({
    logger: {
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
      serializers: { req(req) { return { method: req.method, url: String(req.url || '').split('?')[0].replace(/(\/api\/(?:h5p\/runtime|share)\/)[^/]+/g, '$1[redacted]'), remoteAddress: req.ip }; } },
    },
    bodyLimit: 64 * 1024 * 1024, maxParamLength: 2048, trustProxy: deployment.trustProxy,
  });
  const health = installHealth(app);
  installCompanyHost(app);
  installSessionGuard(app);
  installWriter(app);
  installRequestScope(app);

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/clip')) return;
    reply.header('Access-Control-Allow-Origin', req.headers.origin ?? '*');
    reply.header('Access-Control-Allow-Methods', 'POST, OPTIONS');
    reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    reply.header('Vary', 'Origin');
    if (req.method === 'OPTIONS') return reply.code(204).send();
  });
  await app.register(cors, { origin: config.webOrigin === '*' ? true : config.webOrigin.split(',').map(s => s.trim()), credentials: true });
  await app.register(multipart, { limits: { fileSize: 100 * 1024 * 1024 } });
  await app.register(websocket);
  installAssetAccess(app);

  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    const text = body as string;
    (req as any).rawBody = text ?? '';
    if (!text?.trim()) return done(null, undefined);
    try { done(null, JSON.parse(text)); }
    catch (err: any) { err.statusCode = 400; done(err); }
  });
  await app.register(clipRoutes, { prefix: '/api' });
  await app.register(mcpDiscovery);
  await app.register(async (api) => {
    await authRoutes(api);
    if (deployment.edition === 'cloud') await api.register(enterpriseRoutes, { prefix: '/enterprise' });
    if(deployment.edition==='cloud') (await import('./relay/cloud.js')).cloudRelay(api);
    const hostedOnline = deployment.edition === 'cloud' ? undefined : (await import('./connect/routes.js')).connectRoutes(api);
    workspaceHealthRoutes(api, hostedOnline);
    await oidcRoutes(api);
    const mobilePush = process.env.SET_MOBILE_PUSH === '1';
    api.get('/meta', async (_req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const { oidcOptions } = await import('./auth/oidc.js');
      const { previewEnabled } = await import('./auth/preview.js');
      const { edition, exposure, revision } = deployment;
      return { version: '2.2.0-rc.1', deployment: { edition, exposure, revision }, privatePreview: previewEnabled(), mobilePush,
        ...(currentCompany() && { companyAddress: true }),
        resetEmail: !!(config.smtp.host || config.forwardEmail.apiKey), registrationOpen: config.registrationOpen && !previewEnabled() && !currentCompany(), sso: oidcOptions() };
    });
    await spaceRoutes(api);
    await (await import('./spaces/collections.js')).collectionRoutes(api);
    await onboardingRoutes(api);
    await pageRoutes(api);
    (await import('./team/mobile.js')).mobileRoutes(api, mobilePush);
    await pageDraftRoutes(api);
    await canvasRoutes(api);
    await databaseRoutes(api);
    await pathRoutes(api);
    await trainingRoutes(api);
    await practiceRoutes(api);
    procedureRoutes(api);
    alignmentRoutes(api);
    await decisionRoutes(api);
    await revisionRoutes(api);
    await api.register(contentRoutes, { prefix: '/v1' });
    await draftRoutes(api);
    await studyNoteRoutes(api);
    intelligenceRoutes(api);
    await ragRoutes(api);
    await subjectRoutes(api);
    if (deployment.edition !== 'cloud') await researchRoutes(api);
    await companionRoutes(api);
    await llmRoutes(api);
    await agentRoutes(api);
    await studyRoutes(api);
    await h5pRoutes(api);
    await modelsRoutes(api);
    await collabRoutes(api);
    await fileRoutes(api);
    await libraryRoutes(api);
    await codeRoutes(api);
    await terminalRoutes(api);
    await notificationRoutes(api);
    await pushRoutes(api);
    await commentRoutes(api);
    await pathProgressRoutes(api);
    await myTasksRoutes(api);
    await kitRoutes(api);
    await waitlistRoutes(api);
    await activityRoutes(api);
    await importZipRoutes(api);
    await api.register(memoryLinkRoutes);
    await api.register(noteRoutes);
    await api.register(memoryExportRoutes);
    await api.register(memoryConnectRoutes);
    await codegraphRoutes(api);
    await mcpRoutes(api);
    await slackRoutes(api);
    schedule(api);
    await billingRoutes(api);
    await skillsRoutes(api);
    await copilotKitRoutes(api);
    await copilotVoiceRoutes(api);
    await codexRoutes(api);
    await channelRoutes(api);
    await wandgxRoutes(api);
  }, { prefix: '/api' });

  await migrate();
  const stopPickup = startBackgroundPickup();
  app.addHook('onClose', async () => stopPickup());
  const stopMemorySync = startNotionSync();
  const stopCloudSync = startCloudSync();
  app.addHook('onClose', async () => stopCloudSync());
  app.addHook('onClose', async () => stopMemorySync());
  await bus.init();
  if (config.seedDemo) await seed();
  const { initBriefScheduler } = await import('./study/briefScheduler.js');
  initBriefScheduler();
  const { provisionBundledLibraries } = await import('./h5p/bundle.js');
  const bundle = await provisionBundledLibraries(join(config.dataDir, 'h5p', 'libraries'));
  console.log(`[H5P] ${bundle.contentTypes} bundled content types; ${bundle.changed.length} library versions installed or repaired`);
  await app.listen({ port: config.port, host: config.host });
  health.started();
  console.log(`[SET] server listening on :${config.port}`);

  const { telemetry } = await import('./telemetry/index.js');
  telemetry.init(config.dataDir);
  let stopping = false;
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, async () => {
    if (stopping) return;
    stopping = true;
    health.drain();
    telemetry.stop();
    const deadline = setTimeout(() => process.exit(1), 30_000);
    deadline.unref();
    try {
      await app.close(); // Drain requests and close WebSockets/Codex via existing hooks.
      await telemetry.flush();
      bus.close();
      await pool.end();
      clearTimeout(deadline);
      process.exit(0);
    } catch { process.exit(1); }
  });
}
main().catch((e) => { console.error(e); process.exit(1); });
