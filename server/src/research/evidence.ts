import type { PoolClient } from 'pg';
import { requestHash } from '../pages/writer.js';

export type Capture = { id:string; uri:string; title:string; ordinal:number; body:string; retrieved_at:Date };
type Verdict = 'supported' | 'conflicting' | 'unsupported';
type Passage = { text:string; page?:number; seconds?:number; terms:Set<string>; exact:string; topic:string };
type Reference = { ordinal:number; passage?:string; page?:number; seconds?:number; verdict:Verdict; cited:boolean };
export type Claim = { text:string; verdict:Verdict; evidence:Reference[] };

const citations = /\[S(\d{1,4})\]/gi;
const normalized = (s:string) => s.normalize('NFKC').toLowerCase().replace(/[*_`]/g,'')
  .replace(/[.!?]+$/u,'').replace(/\s+/g,' ').trim();
const terms = (s:string) => new Set((s.match(/[\p{L}\p{N}]+/gu) ?? [])
  .filter(t => !/^(?:a|an|the|and|in|to|of|is|for|at|on|it|are|be|this)$/.test(t)));
// Only compare the same wording around a quantity or explicit negation.
// Unmatched paraphrases need human review regardless of term overlap.
const topic = (s:string) => s.replace(/\b(?:(?:do\s+)?not|never)\s+/g,'').replace(/[+-]?\d+(?:[.,]\d+)?/g,'#');
const sentences = new Intl.Segmenter('en',{granularity:'sentence'});

function excerpts(body:string) {
  let page:number|undefined, seconds:number|undefined;
  const passages:Passage[]=[];
  for (const raw of body.slice(0,60_000).split(/\r?\n/)) {
    let line=raw.trim().replace(/^(?:#+|[-*>])\s+/,'');
    const label=line.match(/^(?:<!--\s*)?(?:\[)?page\s*:?\s*(\d{1,5})\b(?:\]|:|[ \t]*-->)?\s*/i);
    if (label) {page=Number(label[1]);seconds=undefined;line=line.slice(label[0].length);}
    const time=line.match(/^\[(?:(\d{1,3}):)?(\d{1,2}):([0-5]\d)\]\s*/);
    if (time) {seconds=Number(time[1] ?? 0)*3600+Number(time[2])*60+Number(time[3]);page=undefined;line=line.slice(time[0].length);}
    for (const {segment} of sentences.segment(line)) {
      const text=segment.trim().slice(0,900);
      const exact=normalized(text);
      if (exact.length < 2) continue;
      passages.push({text,page,seconds,exact,terms:terms(exact),topic:topic(exact)});
    }
  }
  return passages;
}

function verdict(claim:string, match:Passage):Verdict {
  if (claim===match.exact) return 'supported';
  const negated = (s:string) => /\b(?:not|never)\b/.test(s);
  const numbers = (s:string) => (s.match(/[+-]?\d+(?:[.,]\d+)?/g) ?? []).join('|');
  if (match.topic===topic(claim) && (negated(claim)!==negated(match.exact) || numbers(claim)!==numbers(match.exact))) return 'conflicting';
  return 'unsupported';
}

function reference(ordinal:number, match:Passage|undefined, claim:string, cited=true):Reference {
  return {ordinal, cited, passage:match?.text, page:match?.page, seconds:match?.seconds,
    verdict:match ? verdict(claim,match) : 'unsupported'};
}

export function checkClaims(markdown:string, captures:Pick<Capture,'ordinal'|'body'>[]):Claim[] {
  const sources=new Map(captures.map(c=>[c.ordinal,excerpts(c.body)]));
  const alternatives=new Map<string,Map<number,Passage[]>>();
  for (const [id,passages] of sources) for (const passage of passages) {
    if (passage.terms.size<2) continue;
    let group=alternatives.get(passage.topic);
    if (!group) alternatives.set(passage.topic,group=new Map());
    const list=group.get(id) ?? [];
    if (list.length<8) list.push(passage);
    group.set(id,list);
  }
  const result:Claim[]=[];
  let fenced=false;
  for (const raw of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(raw)) {fenced=!fenced;continue;}
    if (fenced || /^\s*(?:!\[|#{1,6}\s|[-:| ]+$)/.test(raw)) continue;
    // Attach trailing citations before segmenting, so "Fact. [S1]" stays one claim.
    const line=raw.trim().replace(/^([-*>]|\d+\.)\s+/,'').replace(/([.!?])\s*((?:\[S\d{1,4}\]\s*)+)/gi,(_,punct,refs)=>' '+refs.trim()+punct+' ');
    for (const {segment} of sentences.segment(line)) {
      const ids=[...new Set([...segment.matchAll(citations)].map(m=>Number(m[1])))];
      const text=segment.replace(citations,'').replace(/\s+([,.!?])/g,'$1').trim();
      const exact=normalized(text), words=terms(exact);
      if (!words.size) continue;
      const evidence=ids.map(id=>{
        let best:Passage|undefined, score=0;
        for (const item of sources.get(id) ?? []) {
          if (item.exact===exact) {best=item;break;}
          let common=0;
          for (const token of words) if (item.terms.has(token)) common++;
          const weight=common/Math.max(words.size,item.terms.size);
          if (common>=2 && weight>score) {score=weight;best=item;}
        }
        return reference(id,best,exact);
      });
      if (ids.length) for (const [id,items] of alternatives.get(topic(exact)) ?? []) {
        const contrary=items.find(p=>verdict(exact,p)==='conflicting');
        if (contrary && !evidence.some(r=>r.ordinal===id && r.passage===contrary.text)) {
          evidence.push(reference(id,contrary,exact,false));
        }
      }
      result.push({text,evidence,verdict:evidence.some(r=>r.verdict==='conflicting')?'conflicting'
        :evidence.length && evidence.every(r=>r.verdict==='supported')?'supported':'unsupported'});
    }
  }
  return result;
}

export async function review(db:PoolClient, run:string, report:string, sources:Capture[]) {
  const claims=checkClaims(report,sources);
  const revision=requestHash([report,sources.map(s=>[s.ordinal,s.id,s.uri,requestHash(s.body)])]);
  await db.query(`INSERT INTO research_reviews(run_id,revision,claims) VALUES($1,$2,$3)
    ON CONFLICT(run_id) DO UPDATE SET revision=excluded.revision,claims=excluded.claims`,[run,revision,JSON.stringify(claims)]);
}

// For a published notebook, check the current source, not just the old citation ID.
// Both URI and bytes are part of identity. A missing source fails closed.
export const evidenceChanged = `r.audience='workspace' AND EXISTS (
  SELECT 1 FROM research_origins o LEFT JOIN sources s ON s.id=o.source_id
  WHERE o.run_id=r.id AND (s.notebook_id IS DISTINCT FROM r.notebook_id
    OR s.status IS DISTINCT FROM 'ready' OR s.uri IS DISTINCT FROM o.uri
    OR s.meta->>'research_run_id' IS DISTINCT FROM r.id::text
    OR sha256(convert_to(s.text_content,'UTF8')) IS DISTINCT FROM o.digest))`;
