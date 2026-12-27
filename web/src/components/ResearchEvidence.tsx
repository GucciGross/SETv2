import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ExternalLink, LockKeyhole } from 'lucide-react';
import { api } from '../lib/api';

type Support = 'supported'|'conflicting'|'unsupported';
type Reference = { ordinal:number; passage?:string; page?:number; seconds?:number; verdict:Support; cited:boolean };
type Evidence = { revision:string; sources:{ ordinal:number; name:string; uri:string; retrievedAt:string }[];
  claims:{ text:string; verdict:Support; evidence:Reference[] }[] };
const label = {supported:'Supported',conflicting:'Conflicting',unsupported:'Unsupported'};
const color = {supported:'text-set-ok',conflicting:'text-set-warn',unsupported:'text-set-dim'};

export function sourceUrl(uri:string,ref?:Reference) {
  try {
    const url=new URL(uri);
    if (!['https:','http:'].includes(url.protocol) || url.username || url.password) return;
    if (ref?.page) url.hash='page='+ref.page;
    if (ref?.seconds!=null) url.hash='t='+ref.seconds;
    return url.href;
  } catch { return; }
}

// A stale response must not bring an old report back after revocation or a
// navigation. Hide evidence whenever the server cannot confirm access.
export function useResearchRun(id?:string) {
  const [item,setItem]=useState<any>(null);
  const [error,setError]=useState('');
  const generation=useRef(0);
  const [attempt, setAttempt] = useState(0);
  useEffect(()=>{
    let active=true;
    setError('');
    setItem(null);
    if (!id) return;
    const refresh=async () => {
      const n=++generation.current;
      try {
        const {run}=await api.get('/research/'+id);
        if (active && generation.current===n) {
          setItem((old:any)=>old?.id===id && old.status==='cancelled'?old:run);
          setError('');
        }
      } catch {
        if (active && generation.current===n) {setItem(null);setError('The report is unavailable. Check your access and connection.');}
      }
    };
    void refresh();
    const timer=window.setInterval(refresh,3000);
    window.addEventListener('focus',refresh);
    return ()=>{active=false;window.clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[id,attempt]);
  return {run:item?.id===id?item:null,error,retry:()=>setAttempt(n=>n+1),setRun:(next:any)=>{generation.current++;setItem(next);setError('');}};
}

export function ResearchEvidence({id,revision}:{id:string;revision:string}) {
  const [data,setData]=useState<Evidence>();
  const [error,setError]=useState(false);
  const [open,setOpen]=useState<number>();
  const [busy,setBusy]=useState(false);
  const request=useRef(0);
  const refresh=async (index?:number)=>{
    const n=++request.current;
    setOpen(undefined);
    setBusy(true);
    try {
      const result=await api.get<Evidence>('/research/'+id+'/citations');
      if (request.current!==n) return;
      if (result.revision!==revision) throw Error();
      setData(result);
      setOpen(index);
      setError(false);
    } catch {if (request.current===n) {setData(undefined);setError(true);}}
    finally {if(request.current===n) setBusy(false);}
  };
  useEffect(()=>{void refresh();return ()=>{request.current++;};},[id,revision]);
  if (error) return <p className="text-sm text-set-dim" role="status">Evidence unavailable. <button className="underline" onClick={()=>void refresh()}>Check access again</button></p>;
  if (!data || data.revision!==revision) return <p className="text-sm text-set-dim">Checking citations…</p>;
  return <section id="research-evidence" className="set-card mt-5 scroll-mt-16 p-4 sm:p-5" aria-label="Claim evidence">
    <h2 className="text-lg font-semibold">Claim evidence</h2>
    <p className="mb-3 mt-1 text-xs leading-relaxed text-set-dim">Exact wording counts as support. Check paraphrases and possible conflicts against the original passages.</p>
    <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium">
      {(['supported','conflicting','unsupported'] as const).map(key=><span className={color[key]} key={key}>
        {data.claims.filter(c=>c.verdict===key).length} {key}</span>)}
    </div>
    {data.claims.map((claim,index)=><div key={index} className="border-t border-set-border">
      <button className="flex min-h-12 w-full flex-wrap items-center gap-x-3 gap-y-1 py-3 text-left text-sm"
        onClick={()=>open===index?setOpen(undefined):void refresh(index)} aria-expanded={open===index} disabled={busy}>
        <span className="min-w-40 flex-1 break-words">{claim.text}</span>
        <span className={'text-xs font-medium '+color[claim.verdict]}>{label[claim.verdict]}</span>
        <ChevronDown size={15} aria-hidden className={open===index?'rotate-180':''}/>
      </button>
      {open===index && <div className="mb-4 space-y-3 text-sm">
        {!claim.evidence.length && <p className="text-set-dim">No source cited for this claim.</p>}
        {claim.evidence.map((ref,i)=>{
          const source=data.sources.find(s=>s.ordinal===ref.ordinal);
          if (!source) return <p key={i} className="text-set-dim">Source S{ref.ordinal} was not retrieved.</p>;
          const where=ref.page?'Page '+ref.page:ref.seconds!=null?Math.floor(ref.seconds/60)+':'+String(ref.seconds%60).padStart(2,'0'):'';
          return <div key={i} className="min-w-0 rounded-lg bg-set-panel2 p-3">
            <div className="flex flex-wrap items-baseline gap-2 text-xs">
              <strong>S{ref.ordinal} · {source.name}</strong>
              {where && <span>{where}</span>}
              <span className={color[ref.verdict]}>{ref.cited?label[ref.verdict]:'Conflicting source'}</span>
            </div>
            <blockquote className="my-2 whitespace-pre-wrap break-words border-l-2 border-set-border pl-3">{ref.passage || 'No matching passage found.'}</blockquote>
            <div className="text-xs text-set-dim">Retrieved {new Date(source.retrievedAt).toLocaleString()}</div>
            <a target="_blank" rel="noreferrer" href={sourceUrl(source.uri,ref)} className="mt-1 inline-flex max-w-full items-center gap-1 break-all text-xs text-set-accent underline underline-offset-2">
              {source.uri}<ExternalLink size={12} className="shrink-0" aria-hidden/>
            </a>
          </div>;
        })}
      </div>}
    </div>)}
    {!data.claims.length && <p>No checkable statements in this report.</p>}
  </section>;
}

export function SaveResearch({space,id,revision,onSave}:{space:string;id:string;revision:string;onSave:(run:any)=>void}) {
  const [choices,setChoices]=useState<{id:string;name:string;can_create:boolean}[]>([]);
  const [collection,setCollection]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    api.get('/spaces/'+space+'/collections').then(({collections})=>{
      if (active) setChoices(collections.filter((c:any)=>c.can_create));
    }).catch(()=>{});
    return ()=>{active=false;};
  },[space]);
  const save=async ()=>{
    setBusy(true); setError('');
    try {
      await api.post('/research/'+id+'/collection',{collectionId:collection,revision});
      onSave((await api.get('/research/'+id)).run);
    } catch {setError('Check your collection access and the report version before retrying.');}
    finally {setBusy(false);}
  };
  return <div className="mt-4 border-t border-set-border pt-3">
    <p className="flex items-center gap-2 text-sm"><LockKeyhole size={14} aria-hidden/> Private review</p>
    {choices.length>0 ? <>
      <p className="my-2 text-xs text-set-dim">Saving creates a note and gives collection readers access to this report and its evidence.</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Destination collection" className="set-input min-w-40 flex-1 text-sm" value={collection} onChange={e=>setCollection(e.target.value)}>
          <option value="">Choose a restricted collection</option>
          {choices.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button type="button" className="set-btn min-h-11 text-sm" disabled={!collection || busy} onClick={()=>void save()}>Save to collection</button>
      </div>
    </> : <p className="mt-1 text-xs text-set-dim">Saving requires permission to create notes in a restricted collection.</p>}
    {error && <p role="alert" className="mt-2 text-xs text-set-err">{error}</p>}
  </div>;
}
