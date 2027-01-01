// A small DOM/network harness exercises the actual content-script orchestration.
// This is not a browser integration test; Firefox/YouTube still need smoke tests.
const test=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');const {webcrypto}=require('node:crypto');
const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'../extension/manifest.json'),'utf8'));
const scripts=manifest.content_scripts[0].js.map(f=>fs.readFileSync(path.join(__dirname,'../extension',f),'utf8'));
const wait=async(pred)=>{for(let i=0;i<200;i++){if(pred())return;await new Promise(r=>setTimeout(r,5));}assert.fail('timed out waiting for fixture');};
class FakeNode{
  constructor(tag='text'){this.tag=tag;this.children=[];this.parentElement=null;this.attrs={};this.className='';this.listeners={};this.textContent='';this.root=false;this.dataset={};this.classList={contains:c=>this.className.split(' ').includes(c),add:c=>{if(!this.classList.contains(c))this.className+=' '+c;},remove:c=>{this.className=this.className.split(' ').filter(x=>x!==c).join(' ');}};}
  get previousElementSibling(){const a=this.parentElement?.children;return a?.[a.indexOf(this)-1]||null;}
  get isConnected(){return this.root||!!this.parentElement?.isConnected;}
  append(...nodes){for(const node of nodes){node.remove();this.children.push(node);node.parentElement=this;}}
  replaceChildren(...nodes){for(const n of this.children)n.parentElement=null;this.children=[];this.append(...nodes);}
  insertBefore(node,ref){node.remove();const i=this.children.indexOf(ref);this.children.splice(i<0?this.children.length:i,0,node);node.parentElement=this;}
  replaceWith(node){this.parentElement?.insertBefore(node,this);this.remove();}
  remove(){if(this.parentElement){const a=this.parentElement.children,i=a.indexOf(this);if(i>=0)a.splice(i,1);this.parentElement=null;}}
  setAttribute(k,v){this.attrs[k]=String(v);if(k.startsWith('data-'))this.dataset[k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=String(v);}
  getAttribute(k){return this.attrs[k]??null;}
  addEventListener(k,fn){(this.listeners[k]??=[]).push(fn);}
  emit(k,event={}){for(const fn of this.listeners[k]||[])fn(event);}
  getBoundingClientRect(){return {top:100,bottom:400};}
  match(sel){if(sel.startsWith('.'))return this.classList.contains(sel.slice(1));if(sel==='button[data-mixfeed-action]')return this.tag==='button'&&this.attrs['data-mixfeed-action'];if(sel.startsWith('#'))return this.attrs.id===sel.slice(1);return this.tag===sel;}
  querySelectorAll(sel){const out=[];for(const c of this.children){if(c.match(sel))out.push(c);out.push(...c.querySelectorAll(sel));}return out;}
  querySelector(sel){return this.querySelectorAll(sel)[0]||null;}
}
function harness({mount=false,holdRelated=false,useHistory=false,enabled=true,knownAccount=true,initialState={},holdSubs=false,overlap=false,unique=false,extraSettings={}}={}){
  const root=new FakeNode('html');root.root=true;const app=new FakeNode('ytd-app');root.append(app);const parent=new FakeNode('home-parent');app.append(parent);const grid=new FakeNode('grid');if(mount)parent.append(grid);
  let observer,rateLimit=false,failSave=false,now=Date.now(),state=structuredClone(initialState),releaseRelated,relatedStarted=false,requests=[],logs=[],messages=[],releaseSubs;let gate=new Promise(r=>releaseRelated=r);const subsGate=new Promise(r=>releaseSubs=r);
  const settings={enabled,useHistory,...extraSettings},listeners=[];const change=async values=>{const changes=Object.fromEntries(Object.entries(values).map(([k,newValue])=>[k,{oldValue:settings[k],newValue}]));Object.assign(settings,structuredClone(values));for(const fn of listeners)fn(changes,'local');};const win=new FakeNode('window');win.scrollY=0;win.innerHeight=800;win.scrollTo=()=>{};
  const doc=new FakeNode('document');doc.documentElement=root;doc.hidden=false;doc.createElement=t=>new FakeNode(t);doc.createTextNode=t=>{const n=new FakeNode();n.textContent=t;return n;};
  const masthead={querySelector:s=>s==='#avatar-btn img'||!knownAccount?null:{}};
  doc.querySelector=s=>s==='ytd-app'?app:s==='ytd-masthead'?masthead:s.startsWith('ytd-browse')?(grid.isConnected?grid:null):root.querySelector(s);
  const browser={storage:{local:{get:async defaults=>({...defaults,...settings}),set:async values=>{if(failSave)throw new Error('full');await change(values);}},onChanged:{addListener:fn=>listeners.push(fn)}},runtime:{sendMessage:async msg=>{messages.push(msg);if(msg.account?.startsWith('unknown:'))return {ok:true,transient:true,state:{}};if(msg.type==='claim')return {ok:true,state:structuredClone(state)};if(msg.type==='save')state=structuredClone(msg.state);return {ok:true};}}};
  const renderers=(start,count)=>Array.from({length:count},(_,i)=>({videoRenderer:{videoId:String(start+i).padStart(11,'0'),title:{simpleText:'Video '+(start+i)},ownerText:{simpleText:'Creator '+(start+i)}}}));
  const fetch=async url=>{const u=new URL(url);requests.push(u.pathname);if(rateLimit)return {ok:false,status:429};let data;
    if(u.pathname==='/watch'){relatedStarted=true;if(holdRelated)await gate;data={contents:{twoColumnWatchNextResults:{secondaryResults:renderers(100,30)}}};}
    else if(u.pathname==='/feed/subscriptions'){if(holdSubs)await subsGate;data={contents:renderers(1,40)};}
    else if(u.pathname==='/feed/history')data={contents:renderers(900,40)};
    else data={contents:renderers(overlap?1:200,40)};
    if(unique)data=u.pathname==='/watch'?{contents:{twoColumnWatchNextResults:{secondaryResults:renderers(requests.length*100+5000,20)}}}:{contents:renderers(requests.length*100+5000,20)};
    const html='var ytInitialData = '+JSON.stringify(data)+';';return {ok:true,headers:{get:()=>null},text:async()=>html};
  };
  class DateMock extends Date{static now(){return now;}}
  const location={pathname:'/'};
  const ctx=vm.createContext({document:doc,window:win,Node:FakeNode,browser,location,crypto:webcrypto,Date:DateMock,URL,TextEncoder,AbortController,performance,fetch,console:{debug:(...args)=>logs.push(args[1])},setTimeout,clearTimeout,requestAnimationFrame:fn=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,MutationObserver:class{constructor(cb){observer=cb;}observe(){}disconnect(){}}});
  for(const script of scripts)vm.runInContext(script,ctx);
  return {requests,logs,messages,rateLimit:on=>{rateLimit=on;},failSaves:()=>{failSave=true;},settings,change,scroll:()=>win.emit('scroll'),now:()=>now,releaseRelated:()=>releaseRelated(),releaseSubs,holdRelated:()=>{holdRelated=true;relatedStarted=false;gate=new Promise(r=>releaseRelated=r);},recognize:()=>{knownAccount=true;observer();},relatedStarted:()=>relatedStarted,attach:()=>{parent.append(grid);observer();},moveGridBeforeBox:()=>{parent.insertBefore(grid,root.querySelector('#mixfeed'));observer();},isBoxBeforeGrid:()=>grid.previousElementSibling===root.querySelector('#mixfeed'),box:()=>root.querySelector('#mixfeed'),cards:()=>root.querySelectorAll('.mf-card'),state:()=>state,advance:ms=>{now+=ms;},close:()=>{location.pathname='/watch';doc.emit('yt-navigate-start');win.emit('pagehide');}};
}
test('content script fetches before grid mount and paints independent sources before related completes',async()=>{
  const f=harness({holdRelated:true});try{
    await wait(()=>f.relatedStarted());assert(!f.box());assert(f.requests.includes('/feed/subscriptions'));f.attach();
    await wait(()=>f.cards().length>0);const early=f.cards().slice();assert(early.length<24);assert.equal(f.logs.length,0);
    // Allow time for the measurement to distinguish partial and complete DOM insertion.
    await new Promise(r=>setTimeout(r,15));f.releaseRelated();await wait(()=>f.logs.length===1);
    const m=f.logs[0];assert.equal(f.cards().length,24);assert(early.every(c=>f.cards().includes(c)));assert.equal(new Set(f.cards().map(c=>c.dataset.videoId)).size,24);
    assert(m.firstCardsMs<m.completeFeedMs);assert(m.mountMs<=m.firstCardsMs);assert(m.networkActiveMs<=m.elapsedMs+1);assert.equal(m.requests,5);assert.equal(m.requestTimings.length,5);assert(m.sourceTimings.subs.lastSettledMs<m.sourceTimings.similar.lastSettledMs);assert(m.requestTimings.every(r=>r.networkMs>=0&&r.queueWaitMs>=0));assert(!('requestMs' in m));
    assert.equal(f.state().view.items.length,24);
  }finally{f.releaseRelated();f.close();}
});
test('stale Shuffle paints cached cards and reports revalidation separately',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);f.advance(11*60*1000);const shuffle=f.box().querySelectorAll('button[data-mixfeed-action]').find(b=>b.attrs['data-mixfeed-action']==='shuffle');shuffle.emit('click');await wait(()=>f.logs.some(m=>m.mode==='revalidation'));
    const m=f.logs.find(m=>m.mode==='shuffle'),bg=f.logs.find(m=>m.mode==='revalidation');assert.equal(m.requests,0);assert.equal(m.cacheHits,3);assert.equal(f.cards().length,24);assert(bg.requests>=3);assert.equal(bg.parentMode,'shuffle');assert.equal(m.firstCardsMs,m.completeFeedMs);assert.equal(m.sourceTimings.subs.lastResult,'stale');
  }finally{f.close();}
});
test('history-enabled feed waits for the full selection before painting cards',async()=>{
  const f=harness({mount:true,holdRelated:true,useHistory:true});try{
    await wait(()=>f.relatedStarted());assert.equal(f.cards().length,0);f.releaseRelated();await wait(()=>f.logs.length===1);assert.equal(f.cards().length,24);assert(f.requests.includes('/feed/history'));
  }finally{f.releaseRelated();f.close();}
});

test('early acquisition is cancelled on navigation and cannot mount stale cards',async()=>{
  const f=harness({holdRelated:true});try{await wait(()=>f.relatedStarted());f.close();f.releaseRelated();await wait(()=>f.logs.length===1);assert.equal(f.cards().length,0);assert.equal(f.logs[0].cancelled,true);assert.equal(f.logs[0].firstCardsMs,null);assert.equal(f.state().view,undefined);}finally{f.releaseRelated();f.close();}
});
test('disabled or unidentified early startup sends no requests before eligibility',async()=>{
  const disabled=harness({mount:true,enabled:false}),unknown=harness({knownAccount:false});try{await new Promise(r=>setTimeout(r,25));assert.equal(disabled.requests.length,0);assert.equal(unknown.requests.length,0);unknown.attach();await wait(()=>unknown.logs.length===1);assert.equal(unknown.cards().length,24);}finally{disabled.close();unknown.close();}
});

test('stale Shuffle releases controls while revalidation is pending and newer actions cancel old job',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);f.advance(11*60*1000);f.holdRelated();
    const buttons=f.box().querySelectorAll('button[data-mixfeed-action]'),shuffle=buttons.find(b=>b.attrs['data-mixfeed-action']==='shuffle');
    shuffle.emit('click');await wait(()=>f.relatedStarted());assert(f.logs.some(m=>m.mode==='shuffle'));assert(buttons.every(b=>!b.disabled));assert.equal(f.box().attrs['aria-busy'],'false');
    shuffle.emit('click');await wait(()=>f.logs.filter(m=>m.mode==='shuffle').length===2);const newView=f.state().view.id;assert(buttons.every(b=>!b.disabled));
    f.releaseRelated();await wait(()=>f.logs.some(m=>m.mode==='revalidation'&&m.cancelled));await wait(()=>f.logs.some(m=>m.mode==='revalidation'&&!m.cancelled));assert.equal(f.state().view.id,newView);assert(buttons.every(b=>!b.disabled));
  }finally{f.releaseRelated();f.close();}
});
test('delayed account marker restores known view without a transient claim or fetch',async()=>{
  const first=harness({mount:true});let state;try{await wait(()=>first.logs.length===1);state=first.state();}finally{first.close();}
  const f=harness({mount:true,knownAccount:false,initialState:state});try{
    await new Promise(r=>setTimeout(r,25));assert.equal(f.messages.length,0);assert.equal(f.requests.length,0);f.recognize();await wait(()=>f.logs.length===1);
    assert.equal(f.logs[0].restoredView,true);assert.equal(f.requests.length,0);assert.deepEqual(f.cards().map(c=>c.dataset.videoId),state.view.items.map(v=>v.id));
  }finally{f.close();}
});
test('unrecognized fallback uses document memory and never persists a lease',async()=>{
  const f=harness({mount:true,knownAccount:false});try{await wait(()=>f.logs.length===1);assert.equal(f.cards().length,24);assert(f.messages.every(m=>m.type==='claim'));assert.equal(f.state().view,undefined);const shuffle=f.box().querySelectorAll('button[data-mixfeed-action]').find(b=>b.attrs['data-mixfeed-action']==='shuffle');shuffle.emit('click');await wait(()=>f.logs.length===2);assert.equal(f.logs[1].requests,0);assert.equal(f.logs[1].cacheHits,3);assert(f.messages.every(m=>m.type==='claim'));}finally{f.close();}
});
test('discovery waits for pending subscriptions before painting overlapping IDs',async()=>{
  const f=harness({mount:true,holdSubs:true,overlap:true});try{await wait(()=>f.requests.includes('/results'));await new Promise(r=>setTimeout(r,25));assert.equal(f.cards().length,0);f.releaseSubs();await wait(()=>f.logs.length===1);assert(f.cards().length>0);assert(f.state().view.items.every(v=>v.src!=='random'||Number(v.id)>40));}finally{f.releaseSubs();f.close();}
});
test('restored and cached initial loads release buttons during revalidation',async()=>{
  const first=harness({mount:true});let state;try{await wait(()=>first.logs.length===1);state=first.state();}finally{first.close();}
  for(const restored of [true,false]){
    const old=structuredClone(state);for(const entry of Object.values(old.cache))entry.time-=11*60*1000;if(!restored)old.view=null;
    const f=harness({mount:true,holdRelated:true,initialState:old});try{await wait(()=>f.relatedStarted());assert(f.logs.some(m=>m.mode==='initial'&&m.restoredView===restored));assert.equal(f.cards().length,24);assert(f.box().querySelectorAll('button[data-mixfeed-action]').every(b=>!b.disabled));
      const saved=f.state().view.id;f.close();f.releaseRelated();await wait(()=>f.logs.some(m=>m.mode==='revalidation'&&m.cancelled));assert.equal(f.state().view.id,saved);
    }finally{f.releaseRelated();f.close();}
  }
});


test('cold reload mounts the toolbar before a delayed account marker without reading saved data',async()=>{
  const f=harness({mount:true,knownAccount:false,holdRelated:true});try{
    await wait(()=>!!f.box());const box=f.box();const buttons=box.querySelectorAll('button');assert.equal(buttons.length,18);assert.equal(box.querySelectorAll('button[data-mixfeed-action]').length,3);assert(box.querySelectorAll('button[data-mixfeed-action]').every(b=>b.disabled));assert.equal(f.messages.length,0);assert.equal(f.requests.length,0);
    f.recognize();await wait(()=>f.relatedStarted());assert.equal(f.box(),box);assert.equal(f.box().querySelectorAll('button').filter(b=>!b.classList.contains('mf-more')).length,18);f.releaseRelated();await wait(()=>f.logs.length===1);assert(f.box().querySelectorAll('button[data-mixfeed-action]').every(b=>!b.disabled));
  }finally{f.releaseRelated();f.close();}
});
test('toolbar reattaches before the grid when YouTube reorders siblings',async()=>{
  const f=harness({mount:true});try{await wait(()=>f.logs.length===1);const box=f.box();f.moveGridBeforeBox();await wait(()=>f.isBoxBeforeGrid());assert.equal(f.box(),box);assert.equal(f.logs.length,1);assert.equal(f.cards().length,24);}finally{f.close();}
});

const chip=(f,label)=>f.box().querySelectorAll('button').find(b=>b.attrs['data-category']===label);
test('category chip clears old cards, fetches only searches and saves the category',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);assert.equal(f.cards().length,24);const before=f.requests.length;
    chip(f,'Gaming').emit('click');
    assert.equal(f.cards().length,0);assert.equal(chip(f,'Gaming').attrs['aria-pressed'],'true');assert.equal(chip(f,'All').attrs['aria-pressed'],'false');
    await wait(()=>f.logs.length===2);
    const added=f.requests.slice(before);assert(added.length>0);assert(added.every(p=>p==='/results'));
    assert.equal(f.cards().length,24);assert.equal(f.state().category,'Gaming');assert(f.state().view.items.every(v=>v.src==='random'));
  }finally{f.close();}
});
test('switching category during a cooldown sends nothing and does not extend the cooldown',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);
    f.rateLimit(true);chip(f,'Gaming').emit('click');await wait(()=>f.logs.length===2);
    const until=f.state().blockedUntil,sent=f.requests.length;assert.equal(until,f.now()+60000);
    f.rateLimit(false);f.advance(20000);chip(f,'Science').emit('click');await wait(()=>f.logs.length===3);
    assert.equal(f.requests.length,sent);assert.equal(f.state().blockedUntil,until);
    // The original cooldown still ends on time.
    f.advance(40001);chip(f,'History').emit('click');await wait(()=>f.logs.length===4);
    assert(f.requests.length>sent);assert.equal(f.cards().length,24);
  }finally{f.close();}
});

const ids=f=>f.cards().map(c=>c.dataset.videoId);
const tick=()=>new Promise(r=>setTimeout(r,20));
const openCard=(f,i)=>{f.cards()[i].querySelector('.mf-more').emit('click');return name=>f.cards()[i].querySelectorAll('button').find(b=>b.attrs['data-block']===name);};
test('hiding a video removes only that card, saves it, and Undo puts it back in place',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const before=ids(f),sent=f.requests.length;
    openCard(f,5)('video').emit('click');await wait(()=>f.settings.hiddenVideos?.length===1);await tick();
    assert.deepEqual(ids(f),before.filter((_,i)=>i!==5));assert.equal(f.settings.hiddenVideos[0].id,before[5]);assert.equal(f.requests.length,sent);assert.equal(f.logs.length,1);
    f.box().querySelector('.mf-undo').emit('click');await wait(()=>f.cards().length===24);
    assert.deepEqual(ids(f),before);assert.equal(f.settings.hiddenVideos.length,0);
  }finally{f.close();}
});
test('blocked channels and words stay out of later batches, and a failed save restores the card',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const id=ids(f)[3],name='Creator '+Number(id);
    openCard(f,3)('channel').emit('click');await wait(()=>f.settings.blockedChannels?.length===1);await tick();
    assert.equal(f.settings.blockedChannels[0],name);assert(!ids(f).includes(id));
    const open=openCard(f,0),word=ids(f)[0];f.cards()[0].querySelector('input').value='Video '+Number(word);f.cards()[0].querySelector('form').emit('submit',{preventDefault(){}});
    await wait(()=>f.settings.blockedWords?.length===1);await tick();assert(!ids(f).includes(word));
    const shuffle=f.box().querySelectorAll('button[data-mixfeed-action]').find(b=>b.attrs['data-mixfeed-action']==='shuffle');
    shuffle.emit('click');await wait(()=>f.logs.length===2);assert.equal(f.cards().length,24);assert(!ids(f).includes(id)&&!ids(f).includes(word));
    const kept=ids(f);f.failSaves();openCard(f,2)('video').emit('click');await tick();assert.deepEqual(ids(f),kept);
  }finally{f.close();}
});
test('popup blocks prune the open feed without rebuilding it; Undo never touches a newer feed',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const before=ids(f);
    await f.change({hiddenVideos:[{id:before[0],title:''}]});await wait(()=>f.cards().length===23);assert.deepEqual(ids(f),before.slice(1));assert.equal(f.logs.length,1);
    openCard(f,0)('video').emit('click');await wait(()=>f.settings.hiddenVideos.length===2);await tick();
    const undo=f.box().querySelector('.mf-undo');chip(f,'Gaming').emit('click');await wait(()=>f.logs.length===2);const gaming=ids(f);
    undo.emit('click');await wait(()=>f.settings.hiddenVideos.length===1);await tick();assert.deepEqual(ids(f),gaming);
  }finally{f.close();}
});
test('blocking during a first load applies to the finished feed',async()=>{
  const f=harness({mount:true,holdRelated:true});try{
    await wait(()=>f.cards().length>0);const id=ids(f)[0];openCard(f,0)('video').emit('click');
    await wait(()=>f.settings.hiddenVideos?.length===1);f.releaseRelated();await wait(()=>f.cards().length===24&&f.box().attrs['aria-busy']==='false');assert(!ids(f).includes(id));
  }finally{f.releaseRelated();f.close();}
});
test('a saved feed is restored without videos blocked since',async()=>{
  const items=Array.from({length:24},(_,i)=>({id:String(i+1).padStart(11,'0'),title:'Saved '+i,src:'subs'}));
  const f=harness({mount:true,extraSettings:{hiddenVideos:[{id:items[4].id,title:''}]},initialState:{view:{id:'old',key:'40:35:25:24:0',time:Date.now()-1000,items,position:{y:0}}}});try{
    await wait(()=>f.logs.some(m=>m.restoredView));assert.deepEqual(ids(f),items.filter((_,i)=>i!==4).map(v=>v.id));
  }finally{f.close();}
});
const textOf=n=>n.textContent+n.children.map(textOf).join('');
test('More like this opens a feed from one video, survives a reload, and All returns to the mix',async()=>{
  const f=harness({mount:true});let saved;try{
    await wait(()=>f.logs.length===1);const id=ids(f)[2],title=textOf(f.cards()[2].querySelector('.mf-title')),sent=f.requests.length;
    openCard(f,2)('like').emit('click');await wait(()=>f.logs.length===2);
    assert(f.requests.slice(sent).every(p=>p==='/watch'));assert.equal(f.cards().length,24);assert(!ids(f).includes(id));
    assert.equal(f.state().category,'like:'+id);assert.deepEqual(f.state().like,{id,title});assert(textOf(chip(f,'like:'+id)).includes(title));assert.equal(chip(f,'like:'+id).attrs['aria-pressed'],'true');
    saved=structuredClone(f.state());
    chip(f,'All').emit('click');await wait(()=>f.logs.length===3);assert.equal(chip(f,'like:'+id),undefined);assert.equal(f.state().category,'All');
  }finally{f.close();}
  const g=harness({mount:true,initialState:saved});try{
    await wait(()=>g.logs.some(m=>m.restoredView));assert.deepEqual(ids(g),saved.view.items.map(v=>v.id));assert(textOf(chip(g,saved.category)).includes(saved.like.title));
  }finally{g.close();}
});
test('cards explain similar and discovery picks',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);
    for(const item of f.state().view.items){const el=f.cards().find(c=>c.dataset.videoId===item.id),why=el.querySelector('.mf-why');
      if(item.src==='subs')assert.equal(why,null);else assert.match(textOf(why),item.src==='similar'?/^Because of “Video \d+”$/:/^From the search “.+”$/);}
  }finally{f.close();}
});
test('opening a video is reported once and does not rebuild the feed',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const el=f.cards()[1],target={closest:s=>s==='.mf-video'?el.querySelector('.mf-video'):el},opened=()=>f.messages.filter(m=>m.type==='opened');
    f.box().emit('click',{button:0,target});f.box().emit('auxclick',{button:1,target});f.box().emit('auxclick',{button:2,target});
    assert.deepEqual(opened().map(m=>m.id),[el.dataset.videoId,el.dataset.videoId]);
    await f.change({openedVideos:[el.dataset.videoId]});await tick();assert.equal(f.cards().length,24);assert.equal(f.logs.length,1);
    await f.change({skipOpened:false});await wait(()=>f.logs.length===2);f.box().emit('click',{button:0,target});assert.equal(opened().length,2);
  }finally{f.close();}
});
test('the offer to hide the original feed is shown once and answered for good',async()=>{
  for(const [answer,hide] of [['hide',true],['keep',undefined]]){
    const f=harness({mount:true});try{
      await wait(()=>f.logs.length===1);f.box().querySelectorAll('button').find(b=>b.attrs['data-offer']===answer).emit('click');
      await wait(()=>f.settings.hideOffered===true);await tick();assert.equal(f.box().querySelector('.mf-offer'),null);assert.equal(f.settings.hideOriginal,hide);assert.equal(f.logs.length,1);
    }finally{f.close();}
  }
  const f=harness({mount:true,extraSettings:{hideOffered:true}});try{await wait(()=>f.logs.length===1);assert.equal(f.box().querySelector('.mf-offer'),null);}finally{f.close();}
});

const more=f=>f.box().querySelectorAll('button').find(b=>b.attrs['data-mixfeed-action']==='more');
test('nearing the end prepares the next batch once, and Load more then needs no request',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{total:48,subsPct:0,similarPct:100,randomPct:0}});try{
    await wait(()=>f.logs.length===1);f.advance(4000);const before=ids(f);
    f.scroll();await wait(()=>f.logs.some(m=>m.mode==='prefetch'));const sent=f.requests.length;assert.deepEqual(ids(f),before);
    f.advance(4000);f.scroll();await new Promise(r=>setTimeout(r,300));assert.equal(f.requests.length,sent);
    more(f).emit('click');await wait(()=>f.logs.some(m=>m.mode==='more'));
    assert.equal(f.requests.length,sent);assert(f.cards().length>=90);assert.equal(new Set(ids(f)).size,f.cards().length);assert.deepEqual(ids(f).slice(0,48),before);
  }finally{f.close();}
});
test('Load more joins a batch already being prepared; changing topic cancels it',async()=>{
  const open=()=>harness({mount:true,unique:true,extraSettings:{total:48,subsPct:0,similarPct:100,randomPct:0}});
  for(const action of ['more','topic']){
    const f=open();try{
      await wait(()=>f.logs.length===1);f.advance(4000);f.holdRelated();f.scroll();await wait(()=>f.relatedStarted());const sent=f.requests.length;
      if(action==='more'){more(f).emit('click');await tick();assert.equal(f.requests.length,sent);f.releaseRelated();await wait(()=>f.logs.some(m=>m.mode==='more'));assert(f.cards().length>48);}
      else{chip(f,'Gaming').emit('click');await wait(()=>f.logs.some(m=>m.mode==='category'));f.releaseRelated();await wait(()=>f.logs.some(m=>m.mode==='prefetch'));assert(f.logs.find(m=>m.mode==='prefetch').cancelled);assert.equal(f.state().category,'Gaming');}
    }finally{f.releaseRelated();f.close();}
  }
});
