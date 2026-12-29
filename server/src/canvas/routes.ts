import { presentedSession } from '../auth/session.js';
import type { FastifyInstance } from 'fastify';
import { requireUser } from '../lib/http.js';
import { illustrationRoutes } from './illustration.js';
import { application, proposal } from './model.js';
import { CanvasError, readCanvas, saveCanvas, preview, apply, versions, historical } from './service.js';

export async function canvasRoutes(app: FastifyInstance) {
  illustrationRoutes(app);
  // Interactive routes also serve members explicitly granted Canvas by a custom role.
  app.route<{ Params:{spaceId:string;action:string}; Querystring:{before?:string;version?:string} }>({
    method:['GET','POST'],url:'/spaces/:spaceId/canvas/:action',bodyLimit:2*1024*1024,
    async handler(req,reply) {
      reply.header('Cache-Control','private, no-store');
      const user=await requireUser(req,reply);
      if(!user) return;
      if(presentedSession(req)?.userId!==user.id) return reply.code(403).send({error:'Use a personal session.'});
      const {spaceId,action}=req.params;
      if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(spaceId)) return reply.code(400).send({error:'Invalid workspace ID.'});
      const actor={spaceId,userId:user.id,interactive:true};
      try {
        if(action==='history'&&req.method==='GET') {
          const n=Number(req.query.version??req.query.before??2147483647);
          if(Number.isInteger(n)&&n>0&&n<2147483648)
            return req.query.version ? await historical(actor,n) : await versions(actor,n);
        }
        if(req.method==='POST'&&action==='preview') {
          const input=proposal.safeParse(req.body);
          if(input.success) return await preview(actor,input.data);
        }
        if(req.method==='POST'&&action==='apply') {
          const input=application.safeParse(req.body);
          if(input.success) return await apply(actor,input.data);
        }
        return reply.code(400).send({error:'Check the canvas edit and version.'});
      } catch(error) {
        if(error instanceof CanvasError) return reply.code(error.status).send({error:error.message});
        throw error;
      }
    },
  });
  app.route<{ Params: { spaceId: string } }>({
    method: ['GET', 'PUT'], url: '/spaces/:spaceId/canvas', bodyLimit: 1024 * 1024 + 1024,
    async handler(req, reply) {
      reply.header('Cache-Control', 'private, no-store');
      const user = await requireUser(req, reply);
      if (!user) return;
      const { spaceId } = req.params;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(spaceId))
        return reply.code(400).send({ error: 'Invalid workspace ID.' });
      const actor = { spaceId, userId: user.id, interactive: presentedSession(req)?.userId === user.id };
      try {
        return req.method === 'PUT' ? await saveCanvas(actor, req.body) : await readCanvas(actor);
      } catch (error) {
        if (error instanceof CanvasError) return reply.code(error.status).send({ error: error.message });
        throw error;
      }
    },
  });
}
