// Reuse the three synthetic sessions but keep this new workflow out of the
// frozen North corpus and its 40-material scoring denominator.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function checkAlignment({ api, owner, editor, learner }) {
  const spaceId = (await api(owner, '/spaces', { name: 'Crate inspection fixture' })).space.id;
  const space = '/spaces/' + spaceId;
  const v1 = '/v1' + space;
  const overview = space + '/alignment';
  const tasks = space + '/procedure-tasks';
  const invite = (who, role) => api(owner, space + '/invite', { email: who.user.email, role });
  await api(owner, space + '/settings', { settings: { surfaces: { paths: true } } }, 'PATCH');
  await invite(editor, 'editor');
  const page = (title, markdown) => api(editor, v1 + '/documents', { title, markdown });
  const path = async (title, doc, extra = {}) => (await api(editor, space + '/paths',
    { title, items: [{ pageId:doc.id, ...extra }] })).path.id;
  const edit = async (doc, markdown) => {
    const url = v1 + '/documents/' + doc.id;
    const {revision} = await api(editor,url);
    await api(editor,url,{revision,markdown},'PATCH');
  };
  const plan = markdown => ({ markdown, assignees:[], excludeIds:[] });
  const route = id => '/paths/' + id + '/procedure';
  const prepare = async (id,plan) => {
    const preview = await api(owner,route(id)+'/preview',plan);
    return {preview, command:{ plan,digest:preview.digest,requestId:randomUUID() }};
  };
  const activate = (id,command,status=200) => api(owner,route(id)+'/activate',command,'POST',status);
  const before = 'Inspect amber crates every 12 hours.';
  const after = 'Inspect amber crates every 6 hours.';
  const source = await page('Warehouse inspections',before);
  const root = await path('Receiving',source);
  const copy = await page('Night shift desk card',before);
  const secondary = await path('Night shift',copy,{recall:{question:'How often?',answer:'Every 12 hours'}});
  const course = v1 + '/courses/' + secondary;
  const initial = await api(editor,course+'/review');
  const history = (await api(editor,course+'/editions',{digest:initial.digest})).edition;
  const old = course+'/editions/'+history.id;
  const receipt = await api(editor,old+'/receipts',{index:0},'PUT');
  const exam = (await api(editor, v1+'/tools/create_training_exam', {arguments:{
    title:'Inspection times',pageId:source.id,items:[{type:'mcq',question:'When should amber crates be checked?',
      options:['Every 12 hours','Every 6 hours'],answerIndex:0}]}})).result;
  const options=['Inspect now','Wait another six hours'];
  const forms={
    immediate:[{question:'Amber crate last checked six hours ago.',options,answerIndex:0,explanation:'Six hours have elapsed.'}],
    delayed:[{question:'The inspection record says noon and it is now 19:00.',options,answerIndex:0,explanation:'The next check was due at 18:00.'}],
  };
  const change = await prepare(root,{...plan(after),forms,onboardViewers:true});
  const {command}=change;
  assert(change.preview.materials.some(m=>m.id===copy.id));
  await activate(root,{...command,plan:{...command.plan,onboardViewers:false}},409);
  const release = await activate(root,command);
  const peer = await page('Packing checks','Match the printed manifest.');
  const other = await path('Packing',peer);
  const conflict = await prepare(other,plan('Inspect amber crates every 8 hours.'));
  assert.deepEqual(conflict.preview.dependencies.filter(d=>d.conflict).map(d=>d.releaseId),[release.id]);
  await activate(other,conflict.command,409);
  await api(editor,route(other)+'/submit',conflict.command,'POST',409);
  const aligned = await prepare(other,plan('Inspect amber crates every 360 minutes.'));
  assert.equal(aligned.preview.dependencies[0].conflict,false);
  await activate(other,aligned.command);
  const none = await api(editor,tasks);
  assert.equal(none.tasks.length,0);
  await api(learner,overview,undefined,'GET',404);
  await invite(learner,'viewer');
  await api(learner,overview,undefined,'GET',403);
  const [first,second] = await Promise.all([api(learner,tasks),api(learner,tasks)]);
  const enrolled = (await api(learner,tasks)).tasks;
  assert.equal(enrolled.length,1);
  assert.equal(enrolled[0].releaseId,release.id);
  assert(first.tasks.length<=1 && second.tasks.length<=1);
  const notices = (await api(learner,'/notifications')).notifications.filter(n=>n.payload.releaseId===release.id);
  assert.equal(notices.length,1);
  const current = (await api(owner,route(root))).active;
  assert(current.onboardViewers && Date.parse(enrolled[0].assignedAt) >= Date.parse(current.approvedAt));
  assert((await api(editor,route(root))).eligible.find(m=>m.id===learner.user.id).assigned);
  const task=tasks+'/'+release.id;
  await api(learner,task,{stage:'ack'},'PUT');
  await api(learner,task,{stage:'immediate',answers:[1]},'PUT');
  const info = await api(editor,overview);
  assert(!info.canApprove && !info.truncated && !info.conflicts.length);
  assert(!JSON.stringify(info).includes('answerIndex') && !JSON.stringify(info).includes(forms.delayed[0].question));
  const lookup = overview + '/' + release.id + '/guidance';
  await api(learner,lookup,undefined,'GET',403);
  await api(editor,overview + '/' + randomUUID() + '/guidance',undefined,'GET',404);
  assert.deepEqual(await api(editor,lookup),{byId:true,byTitle:true});
  const row=info.procedures.find(r=>r.releaseId===release.id);
  assert.equal(row.assigned,1);
  assert.equal(row.acknowledged,1);
  assert(row.agentReady && row.assessed && row.onboardViewers);
  assert.deepEqual(row.immediate,{eligible:1,submitted:1,total:1,correct:0,missed:0});
  assert.deepEqual(row.delayed,{eligible:0,submitted:0,total:0,correct:0,missed:0});
  const held = (kind,id) => overview+'/'+release.id+'/'+kind+'/'+id;
  const job = held('page',copy.id), pathReview=held('path',secondary), quiz=held('quiz',exam.id);
  await api(editor,quiz,undefined,'GET',403);
  assert.equal((await api(owner,job)).action,null);
  assert.equal((await api(owner,pathReview)).action,null);
  await edit(copy,before+' Sign after inspection.');
  assert.equal((await api(owner,job)).action,null);
  await edit(copy,after+' Sign after inspection.');
  const reviewed=await api(owner,job);
  assert.equal(reviewed.action,'restore');
  const approve = (digest,extra={})=>({digest,action:'restore',...extra});
  await api(editor,job,approve(reviewed.digest),'POST',403);
  await edit(copy,after+' Initial the shift log.');
  await api(owner,job,approve(reviewed.digest),'POST',409);
  const corrected=await api(owner,job);
  const restored=await api(owner,job,approve(corrected.digest));
  assert.deepEqual(await api(owner,job,approve(corrected.digest)),restored);
  assert(!(await api(learner,'/pages/'+copy.id)).page.superseded);
  const resume=await api(owner,pathReview);
  assert.equal(resume.action,'restore');
  await api(owner,pathReview,approve(resume.digest));
  const reopened = (await api(learner,'/paths/'+secondary)).path;
  assert(!reopened.procedure && !reopened.items[0].recall);
  const original=(await api(editor,old)).edition;
  assert.equal(original.procedureState,'superseded');
  assert.deepEqual(original.receipts,[receipt.receipt]);
  await api(editor,old+'/assignments',{assignees:[learner.user.id]},'PUT',409);
  const key=await api(owner,quiz);
  await api(owner,quiz,approve(key.digest,{quiz:key.quiz}),'POST',400);
  const replacement=approve(key.digest,{quiz:[{...key.quiz[0],answerIndex:1}]});
  const result=await api(owner,quiz,replacement);
  assert(result.replacementId && result.replacementId!==exam.id);
  assert.deepEqual(await api(owner,quiz,replacement),result);
  await api(learner,'/decks/'+exam.id+'/attempts',{},'POST',409);
  const {attempt}=await api(learner,'/decks/'+result.replacementId+'/attempts',{});
  assert(!('answerIndex' in attempt.items[0]));
  const graded=await api(learner,'/attempts/'+attempt.id+'/submit',{answers:{0:1}});
  assert.equal(graded.attempt.final_score,1);
  const done=await api(owner,overview);
  assert(!done.materials.some(m=>[copy.id,secondary,exam.id].includes(m.id)));
  assert.deepEqual(done.procedures.find(r=>r.releaseId===release.id),row);
  await edit(copy,before);
  assert((await api(learner,'/pages/'+copy.id)).page.superseded);
  const paused=(await api(owner,overview)).materials;
  assert(paused.some(m=>m.id===copy.id) && paused.some(m=>m.id===secondary));
  assert.equal((await api(owner,pathReview)).action,null);
  assert((await api(learner,'/paths/'+secondary)).path.procedure);
  assert.deepEqual((await api(learner,tasks)).tasks.map(t=>t.releaseId),[release.id]);
  // The active reader must keep returning the approved wording even with a newer live draft.
  await edit(source,before);
  assert((await api(owner,overview)).procedures.find(r=>r.releaseId===release.id).workingCopy);
  assert.deepEqual(await api(owner,lookup),{byId:true,byTitle:true});

  // Follow-up is a personal manager read. Adding an omitted member must
  // preserve the first learner's evidence and the active release.
  const roster = overview + '/' + release.id + '/learners';
  await api(learner,roster,undefined,'GET',403);
  const visible = await api(editor,roster);
  assert.equal(visible.canAssign,false);
  assert.deepEqual(visible.learners.map(row=>row.userId),[learner.user.id]);
  assert.equal(visible.learners[0].checks[0].correct,0);
  assert.doesNotMatch(JSON.stringify(visible),/answers|answerIndex|options|question|email|markdown|version/);
  const status = (await api(learner,space+'/mastery')).mastery[source.id];
  assert.equal(status.source,'procedure');
  assert.equal(status.signals.procedure.releaseId,release.id);
  assert.notEqual(status.state,'mastered');
  const beforeAdd = (await api(learner,task)).task;
  const omitted = (await api(owner,roster)).learners.find(m=>m.userId===editor.user.id);
  const members = [{userId:omitted.userId,version:omitted.version}];
  await api(editor,roster,{members},'POST',403);
  await api(owner,roster,{members:[...members,{userId:randomUUID(),version:randomUUID()}]},'POST',409);
  assert.deepEqual((await api(editor,tasks)).tasks,[]);
  assert.deepEqual(await api(owner,roster,{members}),{added:1,unchanged:0});
  assert.deepEqual(await api(owner,roster,{members}),{added:0,unchanged:1});
  assert.equal((await api(editor,task)).task.checks[0].state,'open');
  assert.deepEqual((await api(learner,task)).task,beforeAdd);
  assert.equal((await api(editor,'/notifications')).notifications.filter(n=>n.payload.releaseId===release.id).length,1);
  return true;
}
