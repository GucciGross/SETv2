// Independent of the regular sign-in app. No inline scripts, raw HTML from
// workspace content, credential URLs, third-party requests or service workers.
export const portal = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SET · Remote workspace</title><link rel="stylesheet" href="/relay.css"><script defer src="/relay.js"></script></head>
<body><header><a href="#home"><svg width="30" height="30" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <rect x="-64" y="-64" width="384" height="384" fill="#f3efdf"/>
  <path fill="#ff935e" d="M92 55A67 67 0 0 1 176 30V43L126 69L133 95Z"/>
  <path fill="#282a24" fill-rule="evenodd" d="M12 144L74 48L143 130L173 119V111H153V81H142V72L192 48V16H226L218 29L226 40H208V48L252 72V81H242V111H226L238 145A113 113 0 0 1 22 173H132L96 198L188 150H13ZM49 119L74 92L101 119L74 68ZM177 80V96H218V80Z"/>
</svg>SET <span>Cloud Relay</span></a><button id="exit" hidden>Disconnect browser</button></header>
<main><div id="alert" role="alert"></div><section id="content" aria-live="polite"></section></main></body></html>`;
export const styles = `
*{box-sizing:border-box}body{margin:0;background:#131518;color:#f5f5f6;font:16px/1.5 system-ui,sans-serif}
header,main{width:min(100% - 36px,800px);margin:auto}header,.row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
header{padding:20px 0;border-bottom:1px solid #35383f}header svg{border-radius:5px}header a{display:inline-flex;align-items:center;gap:8px;font-weight:750;font-size:20px}header span{font-size:15px;color:#ffac7e}
main{padding:24px 0 80px}a{color:inherit;text-decoration:none}a:hover{text-decoration:underline}
h1,h2,h3,p,pre,a,section{overflow-wrap:anywhere}h1{font-size:28px;line-height:1.2;letter-spacing:-.6px}h2{font-size:19px;margin:32px 0 12px}
p,small{color:#bfc3ca}button,input,textarea,.link{border:1px solid #42464f;border-radius:11px;background:#1d2025;color:inherit;font:inherit;padding:11px 14px;min-height:46px}
input,textarea,.link{display:block;width:100%;margin:9px 0}textarea{min-height:50vh}button,.link{cursor:pointer}button:disabled{opacity:.55}
button:hover,.link:hover{border-color:#ffac7e}.primary{background:#ff9e67;color:#18100b;font-weight:650;border-color:transparent}
pre{font:inherit;white-space:pre-wrap;line-height:1.65}#alert{color:#ffb492}form{max-width:460px;margin:10vh auto}
nav{display:flex;gap:20px;flex-wrap:wrap;color:#ffac7e;margin:18px 0}nav a{padding:8px 0}label{display:block;margin:24px 0 12px}
`;
export const script = String.raw`
'use strict';
const main=document.querySelector('#content'),error=document.querySelector('#alert'),exit=document.querySelector('#exit');
let key=sessionStorage.getItem('relay'),generation=0;
function tag(name,text,parent=main){
  const el=document.createElement(name);
  if(text!==undefined)el.textContent=text;
  parent.append(el);
  return el;
}
function link(label,hash,parent=main){
  const a=tag('a',label,parent);a.href='#'+hash;
  if(parent===main)a.className='link';
  return a;
}
function button(label,run,parent=main,primary=false){
  const b=tag('button',label,parent);
  if(primary)b.className='primary';
  b.onclick=async()=>{b.disabled=true;try{await run()}catch(e){show(e)}finally{b.disabled=false}};
  return b;
}
function show(e){error.textContent=e.message;error.scrollIntoView()}
function clear(){key=null;sessionStorage.removeItem('relay');pair()}
async function api(action,args={},auth=key){
  error.textContent='';
  const response=await fetch('/remote',{method:'POST',redirect:'error',credentials:'omit',
    headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:JSON.stringify({action,...args})});
  const result=await response.json().catch(()=>({}));
  if(response.status===401)clear();
  if(!response.ok)throw Error(result.error||'Connection interrupted. Check the current state before retrying.');
  return result;
}
exit.onclick=async()=>{
  try{await api('logout');clear()}catch(e){clear();show(Error('Signed out here. Revoke this browser in local settings to finish disconnecting.'))}
};
function pair(){
  generation++;exit.hidden=true;main.replaceChildren();
  const form=tag('form');
  tag('h1','Connect this browser',form);
  tag('p','On your local SET device, open Settings → Remote access and create a browser code. This tab keeps access until you disconnect, close it or the pairing expires.',form);
  const input=tag('input',undefined,tag('label','One-time browser code',form));
  input.type='password';input.autocomplete='off';input.required=true;
  const submit=tag('button','Connect',form);submit.className='primary';
  form.onsubmit=async e=>{
    e.preventDefault();submit.disabled=true;
    try{
      const result=await api('pair',{},input.value.trim());
      key=result.key;sessionStorage.setItem('relay',key);await render();
    }catch(e){show(e)}finally{submit.disabled=false}
  };
}
async function render(){
  if(!key)return pair();
  const current=++generation;
  exit.hidden=false;
  main.replaceChildren();tag('p','Opening workspace…');
  const [screen,id]=location.hash.slice(1).split('/');
  try{
    const home=await api('home');
    if(current!==generation)return;
    main.replaceChildren();
    tag('small',home.name+' · '+home.member);
    const nav=tag('nav');link('Workspace','home',nav);link('Learning paths','paths',nav);link('Notebooks','notebooks',nav);
    if(screen==='authorize'){
      const info=await api('consent',{request:id});
      if(current!==generation)return;
      tag('h1','Connect an MCP client?');
      tag('p','Only continue if you started this request and trust the callback address.');
      tag('h2',info.client);
      tag('pre',info.redirect);
      tag('p','Requested permissions · '+info.scope);
      tag('p','This client can access your workspace for 30 days. You can revoke it in Remote access.');
      const row=tag('div');row.className='row';
      const decide=async choice=>{
        const result=await api('consent',{request:id,choice});
        location.replace(result.redirect_to);
      };
      button('Deny',()=>decide('deny'),row);
      button('Allow read only',()=>decide('read'),row,true);
      if(info.write)button('Allow reads and writes',()=>decide('write'),row);
    }else if(screen==='page'){
      const {page}=await api('page',{id});
      if(current!==generation)return;
      if(!page)throw Error('Page unavailable.');
      tag('h1',page.title);
      const text=tag('pre',page.markdown||'Empty page');
      if(home.edit&&page.revision)button('Edit Markdown',()=>{
        const edit=tag('textarea');edit.value=page.markdown||'';edit.setAttribute('aria-label','Page Markdown');
        text.nextSibling.remove();text.remove();
        button('Save changes',async()=>{await api('save',{id,revision:page.revision,markdown:edit.value});await render()},main,true);
        button('Cancel',render);
      });
      for(const lesson of page.lessons||[]){
        tag('h2',lesson.title);
        button(lesson.done?'Mark incomplete':'Mark complete',async()=>{
          await api('progress',{id:lesson.pathId,itemIndex:lesson.index,pageId:id,done:!lesson.done});await render();
        });
      }
    }else if(screen==='work'){
      const {work,buttons}=await api('work',{id});
      if(current!==generation)return;
      tag('h1',work.summary);
      tag('p',work.kind+' · '+work.state+' · Version '+work.version+' · Due '+new Date(work.due_at).toLocaleString());
      tag('h2','Full request');tag('pre',JSON.stringify(work.detail,null,2));
      const row=tag('div');row.className='row';
      for(const verb of buttons)button(verb[0].toUpperCase()+verb.slice(1),async()=>{
        if(!confirm('Confirm '+verb+' for version '+work.version+'?'))return;
        await api('respond',{id,version:work.version,verb});await render();
      },row,verb==='approve');
    }else if(screen==='paths'){
      const {paths}=await api('paths');if(current!==generation)return;
      tag('h1','Learning paths');
      if(!paths.length)tag('p','No live paths yet.');
      for(const path of paths){
        tag('h2',path.title);
        path.items.forEach((item,i)=>{
          const page=home.pages.find(p=>p.id===item.pageId);
          if(page)link((path.done_indices.includes(i)?'Done · ':'')+page.title,'page/'+page.id);
        });
      }
    }else if(screen==='notebooks'){
      const books=await api('notebooks');if(current!==generation)return;
      tag('h1','Notebooks');
      if(!books.length)tag('p','No notebooks yet.');
      for(const book of books){tag('h2',book.title);tag('p',book.description||'')}
    }else{
      tag('h1','Agent inbox');
      if(!home.work.length)tag('p','No pending requests.');
      for(const work of home.work)link(work.summary+' · '+work.state,'work/'+work.id);
      tag('h2','Workspace pages');
      const input=tag('input');input.type='search';input.placeholder='Find a page';input.setAttribute('aria-label','Find a page');
      const list=tag('div');
      input.oninput=()=>{
        list.replaceChildren();
        const rows=home.pages.filter(p=>p.title.toLowerCase().includes(input.value.toLowerCase()));
        if(!rows.length)tag('p','No matching pages.',list);
        for(const page of rows.slice(0,100))link(page.title||'Untitled','page/'+page.id,list).className='link';
        if(rows.length>100)tag('p','Showing the first 100 results. Refine your search to see more.',list);
      };
      input.oninput();
    }
  }catch(e){if(current===generation){show(e);button('Try again',render)}}
}
window.addEventListener('hashchange',render);render();
`;
