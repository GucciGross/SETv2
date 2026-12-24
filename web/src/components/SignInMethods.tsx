import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { KeyRound, Loader2 } from 'lucide-react';
import { api, clearToken } from '../lib/api';
import { useApp } from '../stores/app';

type Identity = {id:string;issuer:string;email:string};
type Methods = {
  linked:Identity[];providers:{id:string;issuer:string;name:string}[];
  recent:string|null;pending:Identity|null;
};

export function SignInMethods() {
  const [params,setParams]=useSearchParams();
  const review=params.get('review');
  const scope=useApp(s=>s.currentSpaceId);
  const user=useApp(s=>s.user);
  const [methods,setMethods]=useState<Methods>();
  const [remove,setRemove]=useState<Identity>();
  const [password,setPassword]=useState('');
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    setMethods(undefined);setPassword('');setRemove(undefined);
    api.get<Methods>('/auth/identities'+(review?'?review='+encodeURIComponent(review):'')).then(result=>{
      if (!active) return;
      setMethods(result);
      if (review && !result.pending) setError('The link request expired or belongs to a different sign-in. Start again.');
      if (params.has('sso_error')) setError('The identity provider could not confirm the account. Start again.');
    }).catch(()=>{if (active && review) setError('Could not load this link request. Check your sign-in.');});
    return ()=>{active=false;};
  },[user?.id,review,scope]);

  const begin=async (provider:string)=>{
    setBusy(true);setError('');setMessage('');
    try {
      const {url}=await api.post('/auth/identities/start',{provider,spaceId:scope});
      window.location.assign(url);
    } catch (err:any) {setError(err.message);setBusy(false);}
  };
  const decide=async (action:'link'|'decline'|'unlink',id:string)=>{
    if (busy) return;
    setBusy(true);setError('');setMessage('');
    try {
      const result=await api.post('/auth/identities',{id,action,...(password && action!=='decline'?{password}:{})});
      if (result.signOut) {clearToken();window.location.replace('/login');return;}
      setMessage(action==='link'?'Sign-in method linked.':action==='unlink'?'Sign-in method removed.':'Link declined. Your sign-in methods are unchanged.');
      setRemove(undefined);
      const next=new URLSearchParams(params);
      next.delete('review');next.delete('sso_error');setParams(next,{replace:true});
      setMethods(await api.get<Methods>('/auth/identities'));
    } catch (err:any) {setError(err.message);}
    finally {setBusy(false);setPassword('');}
  };
  const selected=methods?.pending ?? remove;
  const needPassword=!methods?.recent || methods.recent===remove?.id;
  const label=(issuer:string)=>methods?.providers.find(p=>p.issuer===issuer)?.name ?? issuer;
  if (!methods?.providers.length && !methods?.linked.length && !selected && !error) return null;
  return <section className="set-card mb-6 max-w-xl p-4 text-sm" aria-label="Sign-in methods">
    <h3 className="mb-2 flex items-center gap-2 font-semibold"><KeyRound size={16}/>Sign-in methods</h3>
    {selected ? <form onSubmit={e=>{e.preventDefault();void decide(remove?'unlink':'link',selected.id);}}>
      <p className="break-words">{remove?'Remove':'Link'} <strong>{label(selected.issuer)}</strong> for {selected.email}?</p>
      <p className="my-2 break-all text-xs text-set-dim">{selected.issuer}</p>
      <p className="mb-3 text-set-dim">{remove?'Sessions from this provider will end. Workspace memberships stay in place.'
        :'This provider will be able to sign in to '+user?.email+' across all of your SET workspaces.'}</p>
      {needPassword ? <label className="block font-medium">SET password
        <input type="password" className="set-input mt-1 min-h-11" autoComplete="current-password" required maxLength={200}
          disabled={busy} value={password} onChange={e=>setPassword(e.target.value)}/>
        <span className="mt-1 block text-xs font-normal text-set-dim">You can also sign in again with a different linked provider and restart this step within five minutes.</span>
      </label>:<p className="text-xs text-set-dim">Confirmed by your recent sign-in with {label(methods!.linked.find(i=>i.id===methods!.recent)?.issuer ?? '')}.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="set-btn-primary min-h-11" disabled={busy}>{remove?'Confirm removal':'Confirm link'}</button>
        <button type="button" className="set-btn min-h-11" disabled={busy} onClick={()=>{
          if (remove) {setRemove(undefined);setPassword('');setError('');}
          else void decide('decline',selected.id);
        }}>{remove?'Cancel':'Decline'}</button>
      </div>
    </form> : <>
      {methods?.linked.map(item=><div className="flex flex-wrap items-center gap-2 border-t border-set-border py-2" key={item.id}>
        <div className="min-w-36 flex-1 break-words"><strong>{label(item.issuer)}</strong><p className="text-xs text-set-dim">{item.email}</p></div>
        <button type="button" className="set-btn min-h-11" disabled={busy} onClick={()=>{setRemove(item);setMessage('');setError('');}}>Remove {label(item.issuer)}</button>
      </div>)}
      <div className="flex flex-wrap gap-2">
        {methods?.providers.filter(p=>!methods.linked.some(l=>l.issuer===p.issuer)).map(p=>
          <button type="button" disabled={busy || !scope} className="set-btn min-h-11" key={p.id} onClick={()=>void begin(p.id)}>
            {busy && <Loader2 size={14} className="animate-spin"/>}Link {p.name}
          </button>)}
      </div>
    </>}
    {message && <p role="status" className="mt-2">{message}</p>}
    {error && <p role="alert" className="mt-2 text-set-err">{error}</p>}
  </section>;
}
