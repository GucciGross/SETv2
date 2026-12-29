import type { PoolClient } from 'pg';
import { z } from 'zod';
import { hash, tx } from '../operations/core.js';
import { recordSurfaceChange } from '../operations/surfaceEvents.js';
import { pageActor } from '../mcp/actor.js';
import { ContentError as CanvasError } from '../learning/editions.js';
import { sealSecret, openSecret } from '../spaces/memorySecrets.js';
import { changes, propose, reconcile, validate } from './reconcile.js';
import { application, canvasWrite, proposal, references, type Canvas } from './model.js';
import { hasGrant } from '../spaces/permissions.js';
import { one, q } from '../db.js';
import { bus } from '../lib/events.js';
import { getRole } from '../lib/http.js';
import { getSurfaces } from '../surfaces.js';
import { recordActivity } from '../team/activity.js';
import { inspectLinks, lookup, planLinks, recordLinks, type Updates } from './sources.js';

export { CanvasError };
type Actor = { spaceId:string; userId:string; interactive?:boolean };
// Re-check current membership for both HTTP sessions and delegated grants.
async function authorize({ userId, spaceId, interactive }: Actor, write: boolean) {
  const role = await getRole(userId, spaceId);
  if (!role) throw new CanvasError(404, 'Workspace not found.');
  if (write && role !== 'owner' && role !== 'editor' && !(interactive && await hasGrant(spaceId, userId, 'canvas'))) throw new CanvasError(403, 'Canvas requires editor access.');
  if ((await getSurfaces(spaceId)).canvas !== true)
    throw new CanvasError(403, 'An owner can enable Canvas in Settings under Work surfaces.');
}

export async function readCanvas(actor: Actor): Promise<Canvas> {
  await authorize(actor, false);
  return await one<Canvas>('SELECT version, board FROM workspace_canvases WHERE space_id=$1', [actor.spaceId])
    ?? { version: 0, board: { format: 1, objects: [], links: [], frames: [] } };
}


type Board = Canvas['board'];
type Plan = z.output<typeof proposal>;
const empty = ():Board => ({ format:1, objects:[], frames:[], links:[] });
const installation = (a:Actor) => pageActor(a.spaceId,a.userId)?.id;
const signature = (a:Actor, p:Plan) => hash([a.spaceId,a.userId,installation(a),p.version,p.patch]);

async function checkReferences(db:PoolClient,spaceId:string,board:Board) {
  const {pages,images,activities}=references(board);
  const linked=(kind:string)=>[...new Set(board.objects.flatMap(o=>o.resource?.kind===kind ? [o.resource.id] : []))];
  const {rows:[row]}=await db.query(`SELECT
    (SELECT count(*) FROM pages WHERE space_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL AND NOT is_template) = cardinality($2)
    AND (SELECT count(*) FROM files WHERE space_id=$1 AND id=ANY($3::uuid[]) AND pending_until IS NULL AND mime IN
      ('image/png','image/jpeg','image/webp','image/gif','image/avif')) = cardinality($3)
    AND (SELECT count(*) FROM h5p_activities WHERE space_id=$1 AND id=ANY($4::uuid[])
      AND published_revision IS NOT NULL AND NOT archived) = cardinality($4)
    AND (SELECT count(*) FROM guidance_pages WHERE space_id=$1 AND id=ANY($5::uuid[])
      AND NOT superseded AND NOT is_template AND (release_id IS NULL OR edition_url IS NOT NULL)) = cardinality($5)
    AND (SELECT count(*) FROM workspace_issues WHERE space_id=$1 AND id=ANY($6::uuid[])) = cardinality($6) AS ok`,
    [spaceId,pages,images,activities,linked('page'),linked('issue')]);
  if (!row.ok) throw new CanvasError(422,'Use available pages, shared issues, images and published activities in this workspace.');
}

export async function versions(a:Actor,before:number) {
  await authorize(a,false);
  const rows=await q(`SELECT v.version,v.created_at AS "createdAt",v.agent_id AS "agentId",
    u.name AS author,jsonb_array_length(v.changes) AS count
    FROM canvas_versions v LEFT JOIN users u ON u.id=v.user_id WHERE v.space_id=$1 AND v.version<$2
    ORDER BY v.version DESC LIMIT 21`,[a.spaceId,before]);
  return {versions:rows.slice(0,20),nextBefore:rows.length>20 ? rows[19].version : null};
}
export async function historical(a:Actor,version:number):Promise<Canvas> {
  await authorize(a,false);
  const result=await one<Canvas>('SELECT version,board FROM canvas_versions WHERE space_id=$1 AND version=$2',[a.spaceId,version]);
  if(!result) throw new CanvasError(404,'This canvas version is unavailable.');
  return result;
}

export async function canvasSources(a:Actor, input:z.output<typeof lookup>) {
  const {board}=await historical(a,input.version);
  return tx(db=>inspectLinks(db,a.spaceId,input,board));
}

function edits(current:Canvas,board:Board,update:Updates) {
  const delta=changes(current.board,board);
  for (const id of new Set(update.reviewed)) delta.push({id,action:'edited',fields:['source']});
  return delta;
}

const sourceDigest=(update:Updates)=>hash(update.open.map(r=>JSON.stringify(r)).sort());

async function head(db:PoolClient,a:Actor,write:boolean):Promise<Canvas> {
  if (write) await db.query("SELECT pg_advisory_xact_lock(hashtextextended('canvas:'||$1,0))",[a.spaceId]);
  const {rows:[row]}=await db.query(`SELECT w.version,w.board FROM memberships m
    JOIN settings s USING(space_id) LEFT JOIN workspace_canvases w USING(space_id)
    WHERE m.space_id=$1 AND m.user_id=$2 AND s.data @> '{"surfaces":{"canvas":true}}'
    AND ($3::boolean OR m.role IN ('owner','editor'))`,[a.spaceId,a.userId,!!a.interactive]);
  if(!row) throw new CanvasError(403,'Check your canvas access.');
  return row.board ? row : {version:0,board:empty()};
}
async function plan(db:PoolClient,a:Actor,p:Plan,current:Canvas) {
  const base:Board|undefined = p.version===current.version ? current.board : !p.version ? empty() :
    (await db.query('SELECT board FROM canvas_versions WHERE space_id=$1 AND version=$2',[a.spaceId,p.version])).rows[0]?.board;
  if(!base) throw new CanvasError(409,'The base version is unavailable. Read the latest canvas.');
  const board=reconcile(base,propose(base,p.patch),current.board);
  await checkReferences(db,a.spaceId,board);
  const update=await planLinks(db,a.spaceId,current,board,p.patch.confirmSources,p.version);
  return {version:current.version,board,changes:edits(current,board,update),update};
}

export async function preview(a:Actor,p:Plan) {
  await authorize(a,true);
  const {update,...result}=await tx(async db=>plan(db,a,p,await head(db,a,false)));
  return {...result,preview:sealSecret('canvas-preview',signature(a,p),{
    expires:Date.now()+15*60_000, sources:sourceDigest(update),
  })};
}

async function commit(db:PoolClient,a:Actor,current:Canvas,board:Board,update:Updates,requestId?:string,fingerprint?:string) {
  const version=current.version+1;
  const delta=edits(current,board,update);
  const values=[a.spaceId,version,board,a.userId];
  await db.query(`INSERT INTO workspace_canvases (space_id,version,board,updated_by)
    VALUES ($1,$2,$3,$4) ON CONFLICT (space_id) DO UPDATE
    SET board=excluded.board,version=excluded.version,updated_by=excluded.updated_by,updated_at=now()`,values);
  const {rows:[event]}=await db.query(`INSERT INTO canvas_versions
    (space_id,version,board,user_id,agent_id,changes,request_id,fingerprint)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING event_id AS "eventId"`,
    [...values,installation(a),JSON.stringify(delta),requestId,fingerprint]);
  await recordLinks(db,a.spaceId,version,update);
  await recordSurfaceChange(db,a.spaceId,'canvas',a.spaceId,installation(a),version===1?'create':'edit',event.eventId);
  return {version,changes:delta,eventId:event.eventId};
}
function announce(a:Actor,version:number) {
  bus.publish({spaceId:a.spaceId,type:'canvas_updated',payload:{version}});
  void recordActivity(a.spaceId,a.userId,'canvas_updated',{version});
}

export async function apply(a:Actor,input:z.output<typeof application>) {
  await authorize(a,true);
  const fingerprint=signature(a,input);
  const result=await tx(async db=>{
    const current=await head(db,a,true);
    const {rows:[prior]}=await db.query(`SELECT fingerprint,version,changes,event_id AS "eventId" FROM canvas_versions
      WHERE space_id=$1 AND user_id=$2 AND request_id=$3`,[a.spaceId,a.userId,input.requestId]);
    if(prior) {
      if(prior.fingerprint!==fingerprint) throw new CanvasError(409,'Choose a new request ID for a different edit.');
      return {receipt:{version:prior.version,changes:prior.changes,eventId:prior.eventId},fresh:false};
    }
    let token:{expires:number;sources:string};
    try {
      token=openSecret('canvas-preview',fingerprint,input.preview) as typeof token;
      if(!(token.expires>Date.now())) throw new Error();
    } catch { throw new CanvasError(409,'Preview this exact patch again before saving.'); }
    const {board,changes,update}=await plan(db,a,input,current);
    if(token.sources!==sourceDigest(update)) throw new CanvasError(409,'A linked source changed. Preview the current sources again.');
    if(!changes.length) throw new CanvasError(409,'The canvas already matches these changes. Read the latest version.');
    return {receipt:await commit(db,a,current,board,update,input.requestId,fingerprint),fresh:true};
  });
  if(result.fresh) announce(a,result.receipt.version);
  return result.receipt;
}

// Existing full-board clients keep strict compare-and-swap and exact retries.
export async function saveCanvas(a:Actor,input:unknown) {
  await authorize(a,true);
  const parsed=canvasWrite.safeParse(input);
  if(!parsed.success) throw new CanvasError(422,'Check the canvas field '+(parsed.error.issues[0].path.join('.')||'board')+'.');
  const {board,version}=parsed.data;
  validate(board);
  const result=await tx(async db=>{
    const current=await head(db,a,true);
    if(current.version!==version) {
      // The original full-board API allows the same member to confirm an
      // exact MCP save over HTTP. This only returns the live version. Patch
      // previews and their receipts remain bound to a single installation.
      const retry=await db.query(`SELECT 1 FROM workspace_canvases WHERE space_id=$1 AND version=$2
        AND board=$3::jsonb AND updated_by=$4`,[a.spaceId,version+1,board,a.userId]);
      if(current.version===version+1&&retry.rowCount) return {fresh:false,version:current.version};
      throw new CanvasError(409,'The workspace canvas changed. Review the latest version before saving.');
    }
    await checkReferences(db,a.spaceId,board);
    const update=await planLinks(db,a.spaceId,current,board);
    return {fresh:true,version:(await commit(db,a,current,board,update)).version};
  });
  if(result.fresh) announce(a,result.version);
  return {version:result.version};
}
