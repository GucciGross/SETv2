import AdmZip from 'adm-zip';
import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { q } from '../db.js';
import { digest } from '../files/storage.js';
import type { JwtUser } from '../lib/tokens.js';
import { contentId, libraryRef } from '../h5p/domain.js';
import { libraryInventory } from '../h5p/libraries.js';
import { contentRoot, forkContent, removeContent, runtime } from '../h5p/runtime.js';
import { DocumentError } from './documents.js';
import { fileSpec, matchesMedia, maxAssets, mediaBytes, validateAssets, type Asset } from './trainingSchema.js';

const supported = new Set([
  'H5P.Dialogcards 1.9', 'H5P.QuestionSet 1.20', 'H5P.MultiChoice 1.16', 'H5P.Blanks 1.14',
  'H5P.SortParagraphs 0.11', 'H5P.BranchingScenario 1.8', 'H5P.TrueFalse 1.8', 'H5P.AdvancedText 1.1',
]);
const assetPath = z.string().max(240).regex(/^(?:images|audios|videos|files)\/[A-Za-z0-9_-][A-Za-z0-9_. -]*\.(?:png|jpg|jpeg|gif|wav|mp3|m4a|ogg|webm|mp4)$/i);
const mediaTypes: Record<string,string[]> = {
  png:['image/png'],jpg:['image/jpeg'],jpeg:['image/jpeg'],gif:['image/gif'],
  wav:['audio/wav','audio/x-wav'],mp3:['audio/mpeg'],m4a:['audio/mp4'],ogg:['audio/ogg','video/ogg'],
  webm:['audio/webm','video/webm'],mp4:['video/mp4','audio/mp4'],
};
const activity = z.object({
  title:z.string().trim().min(1).max(255), library:z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,127} \d{1,3}\.\d{1,3}$/),
  license:z.string().min(1).max(40), language:z.string().max(32),
  licenseVersion:z.string().max(20).optional(),
  authors:z.array(z.object({name:z.string().max(255),role:z.string().max(40)}).strict()).max(100).optional(),
  dependencies:z.array(libraryRef.strict()).min(1).max(128),
  params:z.record(z.unknown()), media:z.array(z.object({path:assetPath,id:fileSpec.shape.id}).strict()).max(maxAssets),
  course:z.boolean(), lessons:z.array(z.number().int().min(0).max(39)).max(40),
}).strict();
export const practiceSchema = activity.array().min(1).max(20);
type Exercise = z.infer<typeof activity>;
export type Practice = { activities:Exercise[]; assets:Asset[] };
export type Transfer = Practice & { user:JwtUser; digest:string };
const library = (r:z.infer<typeof libraryRef>)=>r.machineName+' '+r.majorVersion+'.'+r.minorVersion;
const invalid = () => new DocumentError('Check the practice parameters, media files and lesson placements. Export a fresh author package.');

// Accept the same inert media formats on export and import. The course never
// contains a nested archive, launch token, runtime state or executable library.
function references(params:Exercise['params']) {
  const paths = new Map<string,string>();
  const nested = new Set<string>();
  let nodes=0;
  function visit(value:unknown,depth:number) {
    if (depth>32 || ++nodes>50000) throw invalid();
    if (typeof value==='string' && /\/api\/(?:h5p\/runtime|files|captures)\/|(?:javascript|data|file):\S|<(?:script|iframe|object|embed)\b/i.test(value))
      throw invalid();
    if (!value || typeof value!=='object') return;
    if (Array.isArray(value)) { for (const item of value) visit(item,depth+1); return; }
    const obj = value as Record<string,unknown>;
    if (typeof obj.library==='string') nested.add(obj.library);
    if (obj.path!==undefined) {
      const path=assetPath.safeParse(obj.path);
      if (!path.success) throw invalid();
      const allowed=mediaTypes[path.data.split('.').pop()!.toLowerCase()];
      const mime=typeof obj.mime==='string'?obj.mime:allowed[0];
      if (!allowed.includes(mime) || (paths.has(path.data) && paths.get(path.data)!==mime)) throw invalid();
      paths.set(path.data,mime);
    }
    for (const [key,child] of Object.entries(obj)) {
      if (/^(?:__proto__|constructor|prototype|launchToken|userData|userState|attempts|assignments|receipts|accessToken|approval)$/i.test(key)) throw invalid();
      visit(child,depth+1);
    }
  }
  visit(params,0);
  return {paths,nested};
}

export function validatePractice(practice:Practice,lessonCount:number) {
  const files=validateAssets(practice.assets);
  const used=new Set<string>();
  let expanded=0;
  for (const exercise of practice.activities) {
    const {paths}=references(exercise.params);
    const positions=new Set(exercise.lessons);
    if ((!exercise.course && !positions.size) || positions.size!==exercise.lessons.length ||
        exercise.lessons.some(n=>n>=lessonCount) || exercise.media.length!==paths.size) throw invalid();
    for (const item of exercise.media) {
      const file=files.get(item.id);
      if (!file || paths.get(item.path)!==file.mime) throw invalid();
      expanded+=file.data.length;
      if (expanded>mediaBytes) throw invalid();
      paths.delete(item.path);
      used.add(item.id);
    }
  }
  if (used.size!==files.size) throw invalid();
  return files;
}

type Source = {
  id:string; title:string; content_id:string|null; library:string|null; draft_revision:number;
  course:boolean; pages:string[]; retired:boolean;
};

async function sources(spaceId:string,pathId:string,pages:string[]) {
  const rows=await q<Source>(`SELECT a.id,a.title,a.draft_revision,r.content_id,r.library,
      bool_or(x.path_id IS NOT NULL) AS course,
      array_remove(array_agg(x.page_id ORDER BY x.page_id),NULL) AS pages,
      EXISTS(SELECT 1 FROM procedure_materials pm JOIN procedure_releases pr ON pr.id=pm.release_id
        WHERE pr.space_id=a.space_id AND pm.kind='activity' AND pm.target_id=a.id AND NOT pm.excluded
        AND split_part(pm.revision,':',1)::integer>=a.draft_revision) AS retired
    FROM h5p_placements x JOIN h5p_activities a ON a.id=x.activity_id AND a.space_id=x.space_id
    LEFT JOIN h5p_revisions r ON r.activity_id=a.id AND r.revision=a.draft_revision
    WHERE a.space_id=$1 AND NOT a.archived AND (x.path_id=$2 OR x.page_id=ANY($3::uuid[]))
    GROUP BY a.id,r.content_id,r.library ORDER BY a.id LIMIT 21`,[spaceId,pathId,pages]);
  if (!rows.length) throw new DocumentError('Attach a saved H5P practice draft to this path or a lesson first.');
  if (rows.length>20) throw new DocumentError('Transfer up to 20 attached activities at a time.');
  return rows;
}

export async function collectPractice(spaceId:string,user:JwtUser,pathId:string,pages:string[]) {
  const rows=await sources(spaceId,pathId,pages);
  const rt=await runtime({spaceId,user,role:'editor',mode:'preview',readable:rows.flatMap(r=>r.content_id?[r.content_id]:[])});
  const assets=new Map<string,Asset>();
  const activities:Exercise[]=[];
  let remaining=mediaBytes;
  for (const row of rows) {
    if (row.retired) throw new DocumentError('Review the procedure change and save a new practice draft before exporting '+row.title+'.');
    if (!row.content_id || !row.library) throw new DocumentError('Save a draft for '+row.title+' before exporting.');
    const id=contentId.parse(row.content_id);
    const payload=await rt.editor.getContent(id,rt.user);
    const meta=payload.h5p;
    const params=payload.params.params as Exercise['params'];
    const media:Exercise['media']=[];
    for (const [path,mime] of references(params).paths) {
      const root=await realpath(resolve(contentRoot(spaceId),id));
      const file=await realpath(resolve(root,path));
      if (!file.startsWith(root+sep) || (await stat(file)).size>remaining) throw invalid();
      const bytes=await readFile(file);
      remaining-=bytes.length;
      if (remaining<0 || !matchesMedia(bytes,mime)) throw invalid();
      const key=digest(bytes);
      assets.set(key,{id:key,mime,name:path.split('/').pop()!,data:bytes.toString('base64')});
      media.push({path,id:key});
    }
    activities.push(activity.parse({
      title:row.title,library:row.library,language:meta.language||'en',license:meta.license||'U',
      ...(meta.licenseVersion && {licenseVersion:meta.licenseVersion}),
      ...(meta.authors?.length && {authors:meta.authors.map(({name,role})=>({name,role}))}),
      dependencies:[...meta.preloadedDependencies??[],...meta.dynamicDependencies??[]].map(d=>libraryRef.parse(d)),
      params,media,course:row.course,lessons:pages.flatMap((page,n)=>row.pages.includes(page)?[n]:[]),
    }));
  }
  const result={activities,assets:[...assets.values()]};
  validatePractice(result,pages.length);
  return result;
}

export async function describePractice(spaceId:string,user:JwtUser,practice:Practice) {
  const rt=await runtime({spaceId,user,role:'editor',mode:'preview',readable:[]});
  const inventory=new Map((await libraryInventory(rt.libraryStorage)).map(item=>[library(item),item]));
  const issues=new Set<string>();
  const required=new Set<string>();
  const activities=practice.activities.map(item=>{
    const {nested}=references(item.params);
    const declared=new Set(item.dependencies.map(library));
    if (!supported.has(item.library)) issues.add('Unsupported practice type — '+item.library);
    for (const ref of [item.library,...nested]) {
      if (!declared.has(ref)) issues.add('Missing dependency declaration — '+ref);
    }
    for (const ref of declared) {
      required.add(ref);
      const installed=inventory.get(ref);
      if (!installed?.usable || installed.restricted || (ref===item.library && !installed.runnable))
        issues.add('Unavailable library — '+ref);
    }
    return {title:item.title,library:item.library,course:item.course,lessons:item.lessons,media:item.media.length};
  });
  return {activities,dependencies:[...required].sort(),issues:[...issues],assetCount:practice.assets.length};
}

export type StagedExercise = {target:string;item:Exercise};
export async function stagePractice(spaceId:string,transfer:Transfer,lessons:number,staged:StagedExercise[]) {
  const assets=validatePractice(transfer,lessons);
  const {issues}=await describePractice(spaceId,transfer.user,transfer);
  if (issues.length) throw new DocumentError(issues.join('. '));
  for (const item of transfer.activities) {
    const target=await forkContent(spaceId);
    staged.push({target,item});
    const rt=await runtime({spaceId,user:transfer.user,role:'editor',mode:'edit',readable:[target],writable:[target],allocate:target});
    // Reconstruct only the three validated components. Upload runs the native
    // H5P validators with library installation disabled, even for an owner.
    const zip=new AdmZip();
    const {title,language,license,licenseVersion,authors}=item;
    zip.addFile('h5p.json',Buffer.from(JSON.stringify({title,language,license,licenseVersion,authors,
      mainLibrary:item.library.split(' ')[0],preloadedDependencies:item.dependencies,embedTypes:['iframe']})));
    zip.addFile('content/content.json',Buffer.from(JSON.stringify(item.params)));
    for (const {path,id} of item.media) zip.addFile('content/'+path,assets.get(id)!.data);
    const uploaded=await rt.editor.uploadPackage(await zip.toBufferPromise(),rt.user);
    if (!uploaded.metadata || !uploaded.parameters) throw invalid();
    const saved=await rt.editor.saveOrUpdateContent(undefined!,uploaded.parameters,uploaded.metadata,item.library,rt.user);
    if (saved!==target) throw invalid();
  }
}

export async function discardPractice(spaceId:string,staged:StagedExercise[]) {
  for (const {target} of staged) await removeContent(spaceId,target).catch(()=>{});
}

export async function attachPractice(db:PoolClient,spaceId:string,userId:string,pathId:string,pages:string[],staged:StagedExercise[]) {
  if (!staged.length) return;
  const access=await db.query(`SELECT role FROM memberships WHERE space_id=$1 AND user_id=$2 AND
    (role IN ('owner','editor') OR ((access_rules->>'training')::boolean AND (access_rules->>'h5p')::boolean))
    FOR SHARE`,[spaceId,userId]);
  if (!access.rowCount) throw new DocumentError('Author access changed. Review your permissions before importing.');
  for (const {target,item} of staged) {
    const {rows:[row]}=await db.query(`INSERT INTO h5p_activities(space_id,title,created_by,draft_revision)
      VALUES($1,$2,$3,1) RETURNING id`,[spaceId,item.title,userId]);
    await db.query(`INSERT INTO h5p_revisions(activity_id,revision,content_id,title,library,created_by)
      VALUES($1,1,$2,$3,$4,$5)`,[row.id,target,item.title,item.library,userId]);
    if (item.course) await db.query('INSERT INTO h5p_placements(activity_id,space_id,path_id) VALUES($1,$2,$3)',
      [row.id,spaceId,pathId]);
    for (const i of item.lessons) await db.query('INSERT INTO h5p_placements(activity_id,space_id,page_id) VALUES($1,$2,$3)',
      [row.id,spaceId,pages[i]]);
  }
}
