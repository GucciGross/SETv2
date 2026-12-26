import { expect, it } from 'vitest';
import { homeAgenda } from './homeAgenda';
import type { TaskList } from './learningPaths';
import { followUpGroups, type Learner } from './learnerFollowUp';
import { nextTransition, type ProcedureCheck, type ProcedureTask } from './procedureSchedule';

const now = new Date('2026-12-01T12:00:00Z');
const at = (hours: number) => new Date(now.getTime() + hours * 3600000).toISOString();
const first: ProcedureCheck = { stage:'immediate',state:'open',opensAt:at(-40),closesAt:at(8) };
const practice: ProcedureCheck = { stage:'practice',state:'upcoming',opensAt:at(8),closesAt:at(116) };
const later: ProcedureCheck = { stage:'delayed',state:'upcoming',opensAt:at(116),closesAt:at(140) };
const task: ProcedureTask = { releaseId:'r',active:true,assignedAt:at(-40),pathId:'p',editionId:'e',title:'Returns',checks:[first,practice,later] };
const path = { id:'live',title:'Welcome',total:2,done:0,due_date:null,nextPageId:'page',nextIndex:0,nextPageTitle:'Safety' };
const list: TaskList = { tasks:[],completedToday:0,paths:[path],started:[{ ...path,id:'optional' }] };

it('resumes the first unread lesson, preserving the check deadline',()=>{
  const release={...task,lessonsDone:2,lessonCount:3};
  const view=(t:ProcedureTask)=>homeAgenda('s',undefined,[t],now).required[0];
  expect(view(release)).toMatchObject({progress:[2,3],action:'Resume lesson 3',when:at(8)});
  expect(view({...release,lessonsDone:0}).action).toBe('Start lesson 1');
  expect(view({...release,acknowledgedAt:at(-1),lessonsDone:3}).action).toBe('Start check');
});
const cycle = {
  rule:'course',cycle:1,due:at(2),pathId:'p',editionId:'course-edition',number:4,title:'Course',
  quiz:'exam',pass:80,score:null,passed:false,lessonsDone:2,lessonCount:2,
};

it('sorts all required work by actual deadline and opens the right assignment, even before acknowledgement', () => {
  const result = homeAgenda('s',{ ...list,training:[cycle],paths:[...list.paths,{ ...path,id:'due',due_date:'2026-11-30' }] },
    [task,{ ...task,releaseId:'previous',active:false }],now);
  expect(result.required.map(r => r.id)).toEqual(['due','course','r','live']);
  expect(result.required[0].late).toBe(true);
  // No brief on a recurring exam or procedure decision.
  expect(result.required.filter(r => r.brief).map(r => r.id)).toEqual(['due', 'live']);
  expect(result.required[1].url).toBe('/app/space/s/notebook/none/deck/exam');
  expect(result.required[2]).toMatchObject({ url:'/app/space/s/tasks?release=r',action:'Read and acknowledge',when:at(8) });
  expect(result.required[3].url).toBe('/app/space/s/page/page?path=live&step=0');
  expect(result.upcoming.map(r => r.when)).toEqual([at(8)]);
  expect(result.total).toBe(4);
});

it('a completed stage leads to the next opening, a missed check stays separate and historical work never reopens', () => {
  const waiting = { ...task,acknowledgedAt:at(-16),checks:[{ ...first,state:'done' as const },practice,later] };
  const result = homeAgenda('s',undefined,[waiting,{ ...task,active:false }],now);
  expect(result.required).toHaveLength(0);
  expect(result.upcoming[0].kind).toBe('Day two practice');
  expect(nextTransition([waiting],now.toISOString())).toBe(8 * 3600000);
  const open = homeAgenda('s',undefined,[{ ...waiting,checks:[{ ...first,state:'missed' },{ ...practice,state:'open' },later] }],now);
  expect(open.required[0].action).toBe('Start practice');
  expect(open.missed[0].detail).toBe('First decisions');
  expect(open.total).toBe(1);
  expect(homeAgenda('s',undefined,[{ ...waiting,checks:[] }]).finished).toBe(1);
  expect(homeAgenda('s',undefined,[{ ...task,checks:[] }]).required[0].action).toBe('Read and acknowledge');
});

it('shows one course deadline per training cycle and offers the edition while lessons remain', () => {
  const result = homeAgenda('s',{ ...list,training:[{ ...cycle,lessonsDone:1 }],editionAssignments:[{
    ...cycle,total:2,done:1,assignedAt:at(-30),nextIndex:1,nextPageTitle:'Lesson',
  }] },[],now);
  expect(result.required.map(item => item.id)).toEqual(['course','live']);
  expect(result.required[0].url).toBe('/app/space/s/paths?path=p&edition=course-edition');
  expect(result.required[0].action).toBe('Resume course');
});

it('separates a low score from a missed window, a practice attempt and a missing acknowledgement', () => {
  const row: Learner = { userId:'1',name:'Reader',role:'viewer',assignedAt:at(-40),acknowledgedAt:null,checks:[first] };
  const pending = { ...row,userId:'2',checks:[{ ...first,state:'missed' as const }] };
  const low: Learner = { ...row,userId:'3',acknowledgedAt:at(-33),checks:[
    { ...first,state:'done',correct:0,total:1 },{ ...practice,state:'done' },later] };
  const completed: Learner = { ...row,userId:'4',acknowledgedAt:at(-10),checks:[] };
  const unassigned = { ...row,userId:'5',assignedAt:null,version:'v' };
  const groups = followUpGroups([completed,low,row,pending,unassigned]);
  expect(groups.assigned[0]).toBe(pending);
  expect(groups.pending).toEqual([row,pending]);
  expect(groups.open).toEqual([row]);
  expect(groups.missed).toEqual([pending]);
  expect(groups.review).toEqual([low]);
  expect(groups.complete).toEqual([completed]);
  expect(groups.available).toEqual([unassigned]);
});
