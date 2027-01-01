// A small DOM/network harness exercises the actual content-script orchestration.
// This is not a browser integration test; Firefox/YouTube still need smoke tests.
const test=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');const {webcrypto}=require('node:crypto');
const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'../extension/manifest.json'),'utf8'));
const scripts=manifest.content_scripts[0].js.map(f=>fs.readFileSync(path.join(__dirname,'../extension',f),'utf8'));
const P=require('../extension/preferences'),N=require('../extension/network');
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
function harness({mount=false,holdRelated=false,useHistory=false,enabled=true,knownAccount=true,initialState={},holdSubs=false,overlap=false,unique=false,extraSettings={},prefs={},memory={},signedOut=false,cooldown=null,network={},shared=null}={}){
  const profile={prefs:P.cleanPrefs(prefs),memory:P.cleanMemory(memory)};
  const root=new FakeNode('html');root.root=true;const app=new FakeNode('ytd-app');root.append(app);const parent=new FakeNode('home-parent');app.append(parent);const grid=new FakeNode('grid');if(mount)parent.append(grid);
  let failHeld=false,observer,rateLimit=false,failSave=false,redirect=false,hangClaim=false,offline=false,now=Date.now(),state=structuredClone(initialState),releaseRelated,relatedStarted=false,requests=[],queries=[],deaf=null,logs=[],messages=[],releaseSubs;const refused=[],watched=[];let challenge=false,headers={};let gate=new Promise(r=>releaseRelated=r);const subsGate=new Promise(r=>releaseSubs=r);
  const broker=shared||{net:N.clean({...network,...cooldown},now)};const settings={enabled,useHistory,...(cooldown?{'mixfeed:network':cooldown}:{}),...extraSettings},listeners=[];const change=async values=>{const changes=Object.fromEntries(Object.entries(values).map(([k,newValue])=>[k,{oldValue:settings[k],newValue}]));Object.assign(settings,structuredClone(values));for(const fn of listeners)fn(changes,'local');};const win=new FakeNode('window');win.scrollY=0;win.innerHeight=800;win.scrollTo=()=>{};
  const doc=new FakeNode('document');doc.documentElement=root;doc.hidden=false;doc.createElement=t=>new FakeNode(t);doc.createTextNode=t=>{const n=new FakeNode();n.textContent=t;return n;};
  const masthead={querySelector:s=>s==='#avatar-btn img'?signedOut?null:{getAttribute:()=>knownAccount===null?null:knownAccount?'https://yt3.ggpht.com/a-/tester=s88':'https://example.com/picture'}:signedOut?{}:null};
  doc.querySelector=s=>s==='ytd-app'?app:s==='ytd-masthead'?masthead:s.startsWith('ytd-browse')?(grid.isConnected?grid:null):root.querySelector(s);
  const browser={storage:{local:{get:async defaults=>({...defaults,...settings}),set:async values=>{if(failSave)throw new Error('full');await change(values);}},onChanged:{addListener:fn=>listeners.push(fn)}},runtime:{sendMessage:async msg=>{messages.push(msg);if(hangClaim)return new Promise(()=>{});if(deaf&&(msg.type==='permit'||msg.type==='network')){if(deaf==='hang')return new Promise(()=>{});if(deaf==='error')throw new Error('Could not establish connection');return undefined;}if(msg.type==='permit'){if(!settings.enabled)return {ok:false,reason:'off',wait:0};const {state:next,...answer}=N.permit(broker.net,now,{background:msg.background});broker.net=next;if(!answer.ok)refused.push(answer.reason);return answer;}if(msg.type==='network'){broker.net=msg.outcome==='limited'?N.onLimit(broker.net,now,msg.retryAfter):N.onSuccess(broker.net,now);const {requests:_,...saved}=broker.net;await change({'mixfeed:network':saved});return {ok:true,until:broker.net.until};}if(msg.account?.startsWith('unknown:'))return {ok:true,transient:true,state:{}};if(msg.type==='claim')return {ok:true,state:structuredClone(state),profile:{id:'guest',prefs:structuredClone(profile.prefs),memory:structuredClone(profile.memory)}};if(msg.type==='feedback'){if(failSave)return {ok:false};profile.prefs=P.change(profile.prefs,structuredClone(msg.change));return {ok:true,prefs:structuredClone(profile.prefs)};}if(msg.type==='shown')profile.memory=P.addShown(profile.memory,msg.ids);if(msg.type==='opened')profile.memory=P.addOpened(profile.memory,msg.id);if(msg.type==='save')state=structuredClone(msg.state);return {ok:true};}}};
  // Channels ending in "- Topic" pass the Music filter, whichever search is drawn.
  const renderers=(start,count)=>Array.from({length:count},(_,i)=>({videoRenderer:{videoId:String(start+i).padStart(11,'0'),title:{simpleText:'Video '+(start+i)},ownerText:{simpleText:'Creator '+(start+i)+' - Topic'}}}));
  const fetch=async url=>{const u=new URL(url);requests.push(u.pathname);if(u.pathname==='/results')queries.push(u.searchParams.get('search_query'));if(u.pathname==='/watch')watched.push(u.searchParams.get('v'));if(offline)throw new TypeError('NetworkError');if(rateLimit)return {ok:false,status:429,headers:{get:k=>headers[k]??null}};if(challenge)return {ok:true,status:200,headers:{get:()=>null},text:async()=>'<html><body>Our systems have detected unusual traffic from your computer network.<form id="captcha-form"></form></body></html>'};if(redirect&&u.pathname!=='/feed/subscriptions')return {ok:false,status:0,type:'opaqueredirect'};let data;
    if(u.pathname==='/watch'){relatedStarted=true;if(holdRelated)await gate;if(failHeld)throw new TypeError('NetworkError');data={contents:{twoColumnWatchNextResults:{secondaryResults:renderers(100,30)}}};}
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
  return {refused,queries,watched,broker,deaf:mode=>{deaf=mode;},net:()=>broker.net,challenges:on=>{challenge=on;},retryAfter:v=>{headers={'retry-after':v};},hide:on=>{doc.hidden=on;doc.emit('visibilitychange');},profile,requests,logs,messages,rateLimit:on=>{rateLimit=on;},failSaves:()=>{failSave=true;},redirects:on=>{redirect=on;},hang:on=>{hangClaim=on;},offline:on=>{offline=on;},settings,change,scroll:()=>win.emit('scroll'),now:()=>now,releaseRelated:()=>releaseRelated(),failRelated:()=>{failHeld=true;releaseRelated();},releaseSubs,holdRelated:()=>{holdRelated=true;relatedStarted=false;gate=new Promise(r=>releaseRelated=r);},recognize:()=>{knownAccount=true;observer();},relatedStarted:()=>relatedStarted,attach:()=>{parent.append(grid);observer();},moveGridBeforeBox:()=>{parent.insertBefore(grid,root.querySelector('#mixfeed'));observer();},isBoxBeforeGrid:()=>grid.previousElementSibling===root.querySelector('#mixfeed'),box:()=>root.querySelector('#mixfeed'),cards:()=>root.querySelectorAll('.mf-card'),state:()=>state,advance:ms=>{now+=ms;},close:()=>{location.pathname='/watch';doc.emit('yt-navigate-start');win.emit('pagehide');}};
}
test('content script fetches before grid mount and paints independent sources before related completes',async()=>{
  const f=harness({holdRelated:true});try{
    await wait(()=>f.relatedStarted());assert(!f.box());assert(f.requests.includes('/feed/subscriptions'));f.attach();
    await wait(()=>f.cards().length>0);const early=f.cards().slice();assert(early.length<24);assert.equal(f.logs.length,0);
    // Allow time for the measurement to distinguish partial and complete DOM insertion.
    await new Promise(r=>setTimeout(r,15));f.releaseRelated();await wait(()=>f.logs.length===1);
    const m=f.logs[0];assert.equal(f.cards().length,24);assert(early.every(c=>f.cards().includes(c)));assert.equal(new Set(f.cards().map(c=>c.dataset.videoId)).size,24);
    assert(m.firstCardsMs<m.completeFeedMs);assert(m.mountMs<=m.firstCardsMs);assert(m.networkActiveMs<=m.elapsedMs+1);assert.equal(m.requests,3);assert.equal(m.requestTimings.length,3);assert(m.sourceTimings.subs.lastSettledMs<m.sourceTimings.similar.lastSettledMs);assert(m.requestTimings.every(r=>r.networkMs>=0&&r.queueWaitMs>=0));assert(!('requestMs' in m));
    assert.equal(f.state().view.items.length,24);
  }finally{f.releaseRelated();f.close();}
});
test('Fresh feed replaces the feed with saved videos that were not shown, and requests nothing',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const sent=f.requests.length,before=ids(f);button(f,'fresh').emit('click');await wait(()=>f.logs.length===2);await tick();
    const m=f.logs[1];assert.equal(m.mode,'fresh');assert.equal(m.requests,0);assert.equal(m.cacheHits,3);assert.equal(f.cards().length,24);assert(ids(f).every(x=>!before.includes(x)),'nothing is repeated');assert.equal(f.requests.length,sent);assert.equal(f.logs.length,2);assert.deepEqual(f.state().view.items.map(v=>v.id),ids(f));
  }finally{f.close();}
});
test('Fresh feed shows older saved videos at once, then renews only the expired subscription list',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const sent=f.requests.length;f.advance(31*60*1000);button(f,'fresh').emit('click');await wait(()=>f.logs.length===3);
    assert.equal(f.logs[1].requests,0);assert.equal(f.logs[1].sourceTimings.subs.lastResult,'stale');assert.equal(f.logs[2].mode,'revalidation');assert.deepEqual(f.requests.slice(sent),['/feed/subscriptions']);
  }finally{f.close();}
});
test('history-enabled feed waits for the full selection before painting cards',async()=>{
  const f=harness({mount:true,holdRelated:true,useHistory:true});try{
    await wait(()=>f.relatedStarted());assert.equal(f.cards().length,0);f.releaseRelated();await wait(()=>f.logs.length===1);assert.equal(f.cards().length,24);assert(f.requests.includes('/feed/history'));
  }finally{f.releaseRelated();f.close();}
});

test('early acquisition is cancelled on navigation and cannot mount stale cards',async()=>{
  const f=harness({holdRelated:true});try{await wait(()=>f.relatedStarted());f.close();f.releaseRelated();await wait(()=>f.logs.length===1);assert.equal(f.cards().length,0);assert.equal(f.logs[0].cancelled,true);assert.equal(f.logs[0].firstCardsMs,null);assert(!f.state().view);assert(f.state().cache.subs,'pages that arrived are kept');}finally{f.releaseRelated();f.close();}
});
test('disabled or unidentified early startup sends no requests before eligibility',async()=>{
  const disabled=harness({mount:true,enabled:false}),unknown=harness({knownAccount:false});try{await new Promise(r=>setTimeout(r,25));assert.equal(disabled.requests.length,0);assert.equal(unknown.requests.length,0);unknown.attach();await wait(()=>unknown.logs.length===1);assert.equal(unknown.cards().length,24);}finally{disabled.close();unknown.close();}
});

test('an old subscription list is shown at once and renewed with one request that never holds up the controls',async()=>{
  const first=harness({mount:true});let state;try{await wait(()=>first.logs.length===1);state=structuredClone(first.state());}finally{first.close();}
  state.cache.subs.time-=31*60*1000;state.view=null;
  const f=harness({mount:true,holdSubs:true,initialState:state});try{
    await wait(()=>f.requests.length===1);assert.deepEqual(f.requests,['/feed/subscriptions']);assert.equal(f.cards().length,24);assert(!button(f,'fresh').disabled);assert.equal(f.box().attrs['aria-busy'],'false');
    button(f,'fresh').emit('click');await wait(()=>f.logs.some(m=>m.mode==='fresh'));f.releaseSubs();await wait(()=>f.logs.some(m=>m.mode==='revalidation'&&m.cancelled));assert(!button(f,'fresh').disabled);
  }finally{f.releaseSubs();f.close();}
});
test('delayed account marker restores known view without a transient claim or fetch',async()=>{
  const first=harness({mount:true});let state;try{await wait(()=>first.logs.length===1);state=first.state();}finally{first.close();}
  const f=harness({mount:true,knownAccount:null,initialState:state});try{
    await new Promise(r=>setTimeout(r,25));assert.equal(f.messages.length,0);assert.equal(f.requests.length,0);f.recognize();await wait(()=>f.logs.length===1);
    assert.equal(f.logs[0].restoredView,true);assert.equal(f.requests.length,0);assert.deepEqual(f.cards().map(c=>c.dataset.videoId),state.view.items.map(v=>v.id));
  }finally{f.close();}
});
test('unrecognized fallback uses document memory and never persists a lease',async()=>{
  const f=harness({mount:true,knownAccount:false});try{await wait(()=>f.logs.length===1);assert.equal(f.cards().length,24);assert(f.messages.every(m=>m.type==='claim'||m.type==='permit'));assert.equal(f.state().view,undefined);button(f,'fresh').emit('click');await wait(()=>f.logs.length===2);assert.equal(f.logs[1].requests,0);assert.equal(f.logs[1].cacheHits,3);assert(f.messages.every(m=>m.type==='claim'||m.type==='permit'));}finally{f.close();}
});
test('discovery waits for pending subscriptions before painting overlapping IDs',async()=>{
  const f=harness({mount:true,holdSubs:true,overlap:true});try{await wait(()=>f.requests.includes('/results'));await new Promise(r=>setTimeout(r,25));assert.equal(f.cards().length,0);f.releaseSubs();await wait(()=>f.logs.length===1);assert(f.cards().length>0);assert(f.state().view.items.every(v=>v.src!=='random'||Number(v.id)>40));}finally{f.releaseSubs();f.close();}
});
test('returning to a feed, and opening another tab, request nothing',async()=>{
  const first=harness({mount:true});let state;try{await wait(()=>first.logs.length===1);state=first.state();}finally{first.close();}
  for(const restored of [true,false]){
    const old=structuredClone(state);if(!restored)old.view=null;
    const f=harness({mount:true,initialState:old});try{await wait(()=>f.logs.length===1);await tick();assert.equal(f.logs[0].restoredView,restored);assert.equal(f.cards().length,24);assert.equal(f.requests.length,0);}finally{f.close();}
  }
});


test('cold reload mounts the toolbar before a delayed account marker without reading saved data',async()=>{
  const f=harness({mount:true,knownAccount:null,holdRelated:true});try{
    await wait(()=>!!f.box());const box=f.box();const buttons=box.querySelectorAll('button');assert.equal(buttons.length,4);assert.equal(box.querySelectorAll('button[data-mixfeed-action]').length,2);assert(box.querySelectorAll('button[data-mixfeed-action]').every(b=>b.disabled));assert.equal(f.messages.length,0);assert.equal(f.requests.length,0);
    f.recognize();await wait(()=>f.relatedStarted());assert.equal(f.box(),box);assert.equal(f.box().querySelectorAll('button').filter(b=>!b.classList.contains('mf-more')).length,4);f.releaseRelated();await wait(()=>f.logs.length===1);assert(f.box().querySelectorAll('button[data-mixfeed-action]').every(b=>!b.disabled));
  }finally{f.releaseRelated();f.close();}
});
test('toolbar reattaches before the grid when YouTube reorders siblings',async()=>{
  const f=harness({mount:true});try{await wait(()=>f.logs.length===1);const box=f.box();f.moveGridBeforeBox();await wait(()=>f.isBoxBeforeGrid());assert.equal(f.box(),box);assert.equal(f.logs.length,1);assert.equal(f.cards().length,24);}finally{f.close();}
});

test('there is one feed, with Fresh feed and Load more',async()=>{
  const f=harness({mount:true,extraSettings:{interests:['Gaming'],customCategories:['Cars'],hideOffered:true}});try{
    await wait(()=>f.logs.length===1);assert.deepEqual(f.box().querySelectorAll('button').filter(b=>!b.classList.contains('mf-more')&&!b.hidden).map(textOf).filter(Boolean),['Fresh feed','Turn off','Load more']);
    assert.equal(f.box().querySelector('.mf-categories'),null);assert.deepEqual(Object.keys(f.state().cache).sort(),['random','similar','subs']);assert(!('category' in f.state())&&!('like' in f.state()));
  }finally{f.close();}
});
test('a limit met while settings change brings back the previous feed and pauses everything',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{subsPct:100,similarPct:0,randomPct:0}});try{
    await wait(()=>f.logs.length===1);const before=ids(f);assert(before.length>=16);
    f.rateLimit(true);await f.change({subsPct:0,randomPct:100});await wait(()=>f.logs.length===2);
    const until=f.net().until,sent=f.requests.length;assert.equal(until,f.now()+N.COOLDOWNS[0]);assert.deepEqual(ids(f),before);assert.match(textOf(f.box().querySelector('.mf-toast')),/^YouTube is limiting requests/);
    f.rateLimit(false);f.advance(60000);await f.change({total:20});await wait(()=>f.logs.length===3);await tick();assert.equal(f.requests.length,sent);assert.equal(f.net().until,until,'asking again does not extend it');assert.deepEqual(ids(f),before);
    assert(button(f,'fresh').disabled,'nothing else is saved');assert.match(textOf(f.box().querySelector('.mf-cooldown')),/YouTube is limiting requests\. New videos in 4:00\. Your saved videos still work/);
    f.advance(N.COOLDOWNS[0]);await longWait(()=>!button(f,'fresh').disabled);button(f,'fresh').emit('click');await wait(()=>f.logs.length===4);assert(f.requests.length>sent);assert(f.cards().length>=14);assert(f.state().view.items.every(v=>v.src==='random'));assert.equal(f.net().probing,false);
  }finally{f.close();}
});

const button=(f,action)=>f.box().querySelectorAll('button').find(b=>b.attrs['data-mixfeed-action']===action);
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
    await wait(()=>f.logs.length===1);const id=ids(f)[3],name='Creator '+Number(id)+' - Topic';
    openCard(f,3)('channel').emit('click');await wait(()=>f.settings.blockedChannels?.length===1);await tick();
    assert.equal(f.settings.blockedChannels[0],name);assert(!ids(f).includes(id));
    openCard(f,0);const word=ids(f)[0];f.cards()[0].querySelector('input').value='Video '+Number(word);f.cards()[0].querySelector('form').emit('submit',{preventDefault(){}});
    await wait(()=>f.settings.blockedWords?.length===1);await tick();assert(!ids(f).includes(word));
    button(f,'fresh').emit('click');await wait(()=>f.logs.length===2);assert.equal(f.cards().length,24);assert(!ids(f).includes(id)&&!ids(f).includes(word));
    const kept=ids(f);f.failSaves();openCard(f,2)('video').emit('click');await tick();assert.deepEqual(ids(f),kept);
  }finally{f.close();}
});
test('popup blocks prune the open feed without rebuilding it; Undo never touches a newer feed',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const before=ids(f);
    await f.change({hiddenVideos:[{id:before[0],title:''}]});await wait(()=>f.cards().length===23);assert.deepEqual(ids(f),before.slice(1));assert.equal(f.logs.length,1);
    openCard(f,0)('video').emit('click');await wait(()=>f.settings.hiddenVideos.length===2);await tick();
    const undo=f.box().querySelector('.mf-undo');button(f,'fresh').emit('click');await wait(()=>f.logs.length===2);const fresh=ids(f);
    undo.emit('click');await wait(()=>f.settings.hiddenVideos.length===1);await tick();assert.deepEqual(ids(f),fresh);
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
test('More like this is lasting feedback: the feed stays, and later related videos start from it',async()=>{
  const f=harness({mount:true,unique:true});let id;try{
    await wait(()=>f.logs.length===1);const before=ids(f),sent=f.requests.length;id=before[2];assert.equal(textOf(openCard(f,2)('liked')),'More like this');assert.equal(openCard(f,3)('like'),undefined);
    openCard(f,2)('liked').emit('click');await wait(()=>f.profile.prefs.ratings.length===1);await tick();
    assert.deepEqual(ids(f),before);assert.equal(f.requests.length,sent,'no request');assert.equal(f.logs.length,1,'no other feed');assert.match(textOf(f.box().querySelector('.mf-toast')),/will appear more often/);assert.equal(textOf(openCard(f,2)('liked')),'✓ More like this');
    for(let i=0;i<4&&!f.watched.includes(id);i++){const n=f.logs.length;button(f,'more').emit('click');await wait(()=>f.logs.length>n);}
    assert(f.watched.includes(id),'the next related page starts from the liked video');assert(f.cards().some(c=>/^Because you liked/.test(textOf(c.querySelector('.mf-why')||c))));
  }finally{f.close();}
  // It is still known after the browser restarts, when nothing else is.
  const g=harness({mount:true,unique:true,prefs:f.profile.prefs});try{await wait(()=>g.logs.length===1);assert.equal(g.watched[0],id);}finally{g.close();}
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
test('nearing the end requests nothing by default',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{subsPct:0,similarPct:100,randomPct:0}});try{
    await wait(()=>f.logs.length===1);const sent=f.requests.length;f.advance(4000);f.scroll();await new Promise(r=>setTimeout(r,320));assert.equal(f.requests.length,sent);assert.equal(f.logs.length,1);
  }finally{f.close();}
});
// The rest of this group turns on preparation, which is off by default.
test('nearing the end prepares the next batch once, and Load more then needs no request',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{prepareAhead:true,total:24,subsPct:0,similarPct:100,randomPct:0}});try{
    await wait(()=>f.logs.length===1);f.advance(4000);const before=ids(f);
    f.scroll();await wait(()=>f.logs.some(m=>m.mode==='prefetch'));const sent=f.requests.length;assert.deepEqual(ids(f),before);
    f.advance(4000);f.scroll();await new Promise(r=>setTimeout(r,300));assert.equal(f.requests.length,sent);
    more(f).emit('click');await wait(()=>f.logs.some(m=>m.mode==='more'));
    assert.equal(f.requests.length,sent);assert(f.cards().length>=before.length+16);assert.equal(new Set(ids(f)).size,f.cards().length);assert.deepEqual(ids(f).slice(0,before.length),before);
  }finally{f.close();}
});
test('Load more joins a batch already being prepared; changing settings cancels it',async()=>{
  const open=()=>harness({mount:true,unique:true,extraSettings:{prepareAhead:true,total:48,subsPct:0,similarPct:100,randomPct:0}});
  for(const action of ['more','settings']){
    const f=open();try{
      await wait(()=>f.logs.length===1);f.advance(4000);f.holdRelated();f.scroll();await wait(()=>f.relatedStarted());const sent=f.requests.length;
      if(action==='more'){more(f).emit('click');await tick();assert.equal(f.requests.length,sent);f.releaseRelated();await wait(()=>f.logs.some(m=>m.mode==='more'));assert(f.cards().length>48);}
      else{await f.change({total:40});f.releaseRelated();await wait(()=>f.logs.some(m=>m.mode==='prefetch')&&f.logs.some(m=>m.mode==='settings'));assert(f.logs.find(m=>m.mode==='prefetch').cancelled);}
    }finally{f.releaseRelated();f.close();}
  }
});

// Load more: every click must react at once, do something, and give the button back.
const note=f=>textOf(f.box().querySelector('.mf-more-status')),usable=f=>!more(f).disabled&&textOf(more(f))==='Load more'&&f.box().attrs['aria-busy']==='false';
const longWait=async pred=>{for(let i=0;i<1200;i++){if(pred())return;await new Promise(r=>setTimeout(r,5));}assert.fail('timed out');};
test('repeated Load more clicks each append, with at most three pages each, prepared or not',async()=>{
  for(const prepareAhead of [false,true]){const f=harness({mount:true,unique:true,extraSettings:{prepareAhead,total:48,subsPct:0,similarPct:0,randomPct:100}});try{
    await wait(()=>f.logs.length===1);f.advance(4000);f.scroll();await new Promise(r=>setTimeout(r,300));
    // No time passes on the mocked clock between these clicks.
    for(let i=1;i<=3;i++){const before=ids(f),sent=f.requests.length,done=f.logs.filter(m=>m.mode==='more').length;more(f).emit('click');more(f).emit('click');
      assert.equal(textOf(more(f)),'Loading…');assert(more(f).disabled);
      await wait(()=>f.logs.filter(m=>m.mode==='more').length===done+1);assert(f.cards().length>before.length,'click '+i);assert.deepEqual(ids(f).slice(0,before.length),before);assert.equal(new Set(ids(f)).size,f.cards().length);assert(f.requests.length-sent<=3);assert(f.requests.length<=10,'within the budget');assert(usable(f)||f.net().requests.length>=10);assert.match(note(f),/^\d+ videos? added\./);}
  }finally{f.close();}}
});
// A feed from related videos, with ten more saved that were never shown.
async function withTenSaved(){
  const f=harness({mount:true,unique:true,extraSettings:{subsPct:0,similarPct:100,randomPct:0}});try{
    await wait(()=>f.logs.length===1);const state=structuredClone(f.state());state.cache.similar.items.push(...Array.from({length:10},(_,i)=>({id:String(800000+i).padStart(11,'0'),title:'Saved '+i,channel:'Saver '+i,topic:'seed:'+(i%5)})));return state;
  }finally{f.close();}
}
test('Load more shows saved videos at once, before YouTube answers',async()=>{
  const f=harness({mount:true,unique:true,initialState:await withTenSaved(),extraSettings:{subsPct:0,similarPct:100,randomPct:0}});try{
    await wait(()=>f.logs.length===1);const before=ids(f);assert.equal(f.requests.length,0);
    f.holdRelated();more(f).emit('click');await wait(()=>f.relatedStarted());assert.equal(f.cards().length,before.length+10,'shown while the request is running');assert.match(note(f),/^\d+ videos? added\. Looking for more…$/);const early=ids(f);
    f.releaseRelated();await wait(()=>f.logs.some(m=>m.mode==='more'));assert(f.cards().length>early.length);assert.deepEqual(ids(f).slice(0,early.length),early);assert(usable(f));assert.equal(note(f),f.cards().length-before.length+' videos added.');assert.deepEqual(f.state().view.items.map(v=>v.id),ids(f));
  }finally{f.releaseRelated();f.close();}
});
test('a redirected search counts as a limit, is explained beside the button, and recovers',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{subsPct:0,similarPct:0,randomPct:100}});try{
    await wait(()=>f.logs.length===1);f.redirects(true);
    for(let i=0;i<6&&!/limiting/.test(note(f));i++){const n=f.logs.length;more(f).emit('click');await wait(()=>f.logs.length>n);}
    assert.match(note(f),/^YouTube is limiting requests\. Try again in about 5 minutes\.$/);assert(more(f).disabled);assert.match(textOf(more(f)),/^More in \d:\d\d$/);assert(f.cards().length>=24);
    f.redirects(false);f.advance(N.COOLDOWNS[0]+1);await longWait(()=>usable(f));const sent=f.requests.length;await tick();assert.equal(f.requests.length,sent,'nothing is requested when the wait ends');
    const cards=f.cards().length,n=f.logs.length;more(f).emit('click');await wait(()=>f.logs.length>n);assert(f.cards().length>cards);
  }finally{f.close();}
});
test('Load more asks for a page when the saved videos are only repeats of titles already shown',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{subsPct:0,similarPct:0,randomPct:100}});let state;try{await wait(()=>f.logs.length===1);state=structuredClone(f.state());}finally{f.close();}
  // Plenty of unseen videos are saved, but each repeats a title on screen.
  const shown=state.view.items;
  state.cache.random.items=shown.flatMap((v,i)=>[0,1].map(n=>({...v,id:String(900000+i*2+n).padStart(11,'0'),title:v.title+' upload of a longer shared title for comparison',channel:'Other '+i+n})));
  state.view.items=shown.map(v=>({...v,title:v.title+' upload of a longer shared title for comparison'}));
  const g=harness({mount:true,unique:true,initialState:state,extraSettings:{subsPct:0,similarPct:0,randomPct:100}});try{
    await wait(()=>g.logs.length===1);assert.equal(g.requests.length,0);const n=g.cards().length;more(g).emit('click');await wait(()=>g.logs.length>1);
    assert(g.requests.length>=1,'a page was requested');assert(g.cards().length>n,note(g));
  }finally{g.close();}
});
test('without a connection Load more says so, does not repeat failed preparation, and recovers',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{prepareAhead:true,total:48,subsPct:0,similarPct:100,randomPct:0}});try{
    await wait(()=>f.logs.length===1);f.advance(4000);f.offline(true);f.scroll();await wait(()=>f.logs.some(m=>m.mode==='prefetch'));
    // Use up what was already loaded, until nothing is left to show.
    for(let i=0;i<8&&!/did not respond/.test(note(f));i++){const n=f.logs.length;more(f).emit('click');await wait(()=>f.logs.length>n);assert(usable(f));}
    assert.match(note(f),/did not respond/);
    f.offline(false);const cards=f.cards().length,n=f.logs.length;more(f).emit('click');await wait(()=>f.logs.length>n);assert(f.cards().length>cards);assert(usable(f));
  }finally{f.close();}
});
test('a click that waited for failed preparation does not send the same requests again',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{prepareAhead:true,total:48,subsPct:0,similarPct:100,randomPct:0}});try{
    await wait(()=>f.logs.length===1);f.advance(4000);f.holdRelated();f.scroll();await wait(()=>f.relatedStarted());await tick();const sent=f.requests.length;
    more(f).emit('click');f.failRelated();await wait(()=>f.logs.some(m=>m.mode==='more'));assert.equal(f.requests.length,sent);assert(usable(f));assert(note(f));
  }finally{f.releaseRelated();f.close();}
});
test('a silent background page cannot leave Load more stuck',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{subsPct:0,similarPct:0,randomPct:100}});try{
    await wait(()=>f.logs.length===1);const cards=f.cards().length,sent=f.requests.length;f.hang(true);more(f).emit('click');await longWait(()=>f.cards().length>cards);await longWait(()=>f.box().attrs['aria-busy']==='false');assert.equal(f.requests.length,sent,'nothing is requested without permission');
  }finally{f.hang(false);f.close();}
});
test('an unexpected error is reported and the button is restored',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{subsPct:0,similarPct:0,randomPct:100}});try{
    await wait(()=>f.logs.length===1);const grid=f.box().querySelector('.mf-grid'),append=grid.append;grid.append=()=>{throw new Error('YouTube changed the page');};
    more(f).emit('click');await wait(()=>/Could not load more/.test(note(f)));assert(usable(f));
    grid.append=append;const cards=f.cards().length;more(f).emit('click');await wait(()=>f.cards().length>cards);assert(usable(f));
  }finally{f.close();}
});
test('changing settings during Load more gives back a working button',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{total:48,subsPct:0,similarPct:100,randomPct:0}});try{
    await wait(()=>f.logs.length===1);f.holdRelated();more(f).emit('click');await f.change({randomPct:100,similarPct:0});await wait(()=>f.logs.some(m=>m.mode==='settings'));f.releaseRelated();assert(usable(f));assert.equal(note(f),'');
    const cards=f.cards().length,n=f.logs.length;more(f).emit('click');await wait(()=>f.logs.length>n&&f.cards().length>cards);assert(usable(f));
  }finally{f.releaseRelated();f.close();}
});

// --- Lasting feedback ------------------------------------------------------
const feedbackSent=f=>f.messages.filter(m=>m.type==='feedback');
test('a like is saved, shown in the menu and undone without changing the feed',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const before=ids(f),sent=f.requests.length;
    openCard(f,2)('liked').emit('click');await wait(()=>f.profile.prefs.ratings.length===1);await tick();assert.equal(f.profile.prefs.ratings[0].id,before[2]);assert.equal(f.profile.prefs.ratings[0].value,1);
    assert.deepEqual(ids(f),before);assert.equal(f.requests.length,sent);assert.equal(f.logs.length,1);
    assert.equal(openCard(f,2)('liked').attrs['aria-pressed'],'true');f.cards()[2].querySelector('.mf-more').emit('click');
    f.box().querySelector('.mf-undo').emit('click');await wait(()=>f.profile.prefs.ratings.length===0);assert.equal(feedbackSent(f).length,2);assert(feedbackSent(f).every(m=>/^avatar:/.test(m.account)));
  }finally{f.close();}
});
test('less like this removes the card, Undo restores it in place, and a failed save changes nothing',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const before=ids(f);
    openCard(f,4)('less').emit('click');await wait(()=>f.profile.prefs.ratings.length===1);await tick();assert.deepEqual(ids(f),before.filter((_,i)=>i!==4));
    f.box().querySelector('.mf-undo').emit('click');await wait(()=>f.cards().length===24);assert.deepEqual(ids(f),before);assert.equal(f.profile.prefs.ratings.length,0);
    f.failSaves();openCard(f,4)('less').emit('click');await wait(()=>/Could not save/.test(textOf(f.box().querySelector('.mf-toast'))));assert.deepEqual(ids(f),before);
  }finally{f.close();}
});
test('a topic can be refused from the menu and stays out of Fresh feed, Load more and a restored feed',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{subsPct:0,similarPct:0,randomPct:100}});let state,prefs,topic;try{
    await wait(()=>f.logs.length===1);const topics=()=>f.state().view.items.map(v=>v.topic);topic=f.state().view.items[0].topic;
    const shownTopic=i=>f.state().view.items.find(v=>v.id===ids(f)[i]).topic;topic=shownTopic(0);openCard(f,0)('topic').emit('click');await wait(()=>f.profile.prefs.topics.length===1);await tick();assert.equal(f.profile.prefs.topics[0].topic,topic);
    state=structuredClone(f.state());prefs=structuredClone(f.profile.prefs);assert(topics().length>f.cards().length);
    for(const b of ['fresh','more'])for(let i=0;i<2;i++){const n=f.logs.length;f.box().querySelectorAll('button').find(x=>x.attrs['data-mixfeed-action']===b).emit('click');await wait(()=>f.logs.length>n);assert(!topics().includes(topic),b);}
  }finally{f.close();}
  const g=harness({mount:true,initialState:state,prefs,extraSettings:{subsPct:0,similarPct:0,randomPct:100}});try{await wait(()=>g.logs.length===1);const left=new Set(state.view.items.filter(v=>v.topic===topic).map(v=>v.id));assert(g.cards().length>0);assert(ids(g).every(x=>!left.has(x)));}finally{g.close();}
});
test('favourites are marked, and Why explains a pick',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const channel=f.state().view.items.find(v=>v.id===ids(f)[1]).channel;
    openCard(f,1)('favourite').emit('click');await wait(()=>f.profile.prefs.favourites.length===1);await tick();assert.equal(f.profile.prefs.favourites[0].channel,channel);
    openCard(f,1)('why').emit('click');const text=textOf(f.cards()[1].querySelector('.mf-reasons'));assert(text.includes('You marked '+channel+' as a favourite.'),text);
  }finally{f.close();}
});
test('recommendations and opens are remembered for the account; videos remembered earlier wait their turn',async()=>{
  const f=harness({mount:true});let first;try{await wait(()=>f.logs.length===1);first=ids(f);await tick();assert.deepEqual(f.profile.memory.shown.map(x=>x[0]).sort(),[...first].sort());}finally{f.close();}
  const g=harness({mount:true,unique:true,memory:f.profile.memory});try{await wait(()=>g.logs.length===1);assert.equal(g.cards().length,24);}finally{g.close();}
  const again=harness({mount:true,memory:f.profile.memory});try{await wait(()=>again.logs.length===1);const overlap=ids(again).filter(x=>first.includes(x)).length;assert.equal(again.cards().length,24);assert(overlap<12,'repeats '+overlap);}finally{again.close();}
  const off=harness({mount:true,extraSettings:{memoryDays:0}});try{await wait(()=>off.logs.length===1);await tick();assert.equal(off.profile.memory.shown.length,0);assert(!off.messages.some(m=>m.type==='shown'));}finally{off.close();}
});
test('without a recognized account feedback works in this page but is never sent',async()=>{
  const f=harness({mount:true,knownAccount:false});try{
    await wait(()=>f.logs.length===1);const before=ids(f);openCard(f,0)('less').emit('click');await tick();assert.deepEqual(ids(f),before.slice(1));
    assert.match(textOf(f.box().querySelector('.mf-toast')),/not recognized/);assert(f.messages.every(m=>m.type==='claim'||m.type==='permit'));
    // Once the account is known, nothing from before is carried into it.
    f.recognize();await wait(()=>f.logs.length>1&&f.messages.some(m=>m.type==='save'));assert.equal(f.profile.prefs.ratings.length,0);
  }finally{f.close();}
});
test('edits from the popup apply at once without rebuilding the feed or reacting to memory writes',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const before=ids(f),sent=f.requests.length,rated=P.change(P.cleanPrefs(),{kind:'rate',value:-1,item:{id:before[3],title:'x'}});
    await f.change({'mixfeed:prefs:guest':rated});await tick();assert.deepEqual(ids(f),before.filter((_,i)=>i!==3));
    await f.change({'mixfeed:memory:guest':{shown:[],opened:[]},'mixfeed:profiles':{}});await f.change({'mixfeed:prefs:other':rated});await tick();assert.equal(f.logs.length,1);assert.equal(f.requests.length,sent);
  }finally{f.close();}
});

// --- Request efficiency and limits ------------------------------------------
const T=require('../extension/topics');
const note2=f=>textOf(f.box().querySelector('.mf-empty'));
test('moving a slider quickly requests only what the last position needs',async()=>{
  const f=harness({mount:true,unique:true});try{
    await wait(()=>f.logs.length===1);const sent=f.requests.length;
    for(const total of [28,32,36,40,44]){await f.change({total});await new Promise(r=>setTimeout(r,60));}
    await longWait(()=>f.box().attrs['aria-busy']==='false'&&f.logs.at(-1).mode==='settings');assert(f.requests.length-sent<=3,'requests '+(f.requests.length-sent));assert(f.cards().length>24);
  }finally{f.close();}
});
test('changing interests requests nothing; the next Fresh feed searches for them only if none are saved',async()=>{
  for(const known of [false,true]){const f=harness({mount:true,extraSettings:known?{interests:['Art'],surprisePct:0}:{}});try{
    await wait(()=>f.logs.length===1);const before=ids(f),sent=f.requests.length,chosen=known?'Art':['Cooking','Travel'].find(c=>!searchesOf(c).includes(f.queries[0]));
    for(const interests of [['Gaming'],['Gaming','Science'],known?[chosen,'Science']:[chosen]])await f.change({interests});await f.change({surprisePct:0});await tick();
    assert.equal(f.requests.length,sent);assert.deepEqual(ids(f),before);assert.equal(f.logs.length,1);assert.match(textOf(f.box().querySelector('.mf-toast')),/Fresh feed will use your new interests/);
    button(f,'fresh').emit('click');await wait(()=>f.logs.length===2);assert.deepEqual(f.requests.slice(sent),known?[]:['/results']);assert(searchesOf(chosen).includes(f.queries.at(-1)),f.queries.at(-1));assert.equal(f.cards().length,24);
  }finally{f.close();}}
});
const searchesOf=c=>T.subtopics(c).flatMap(x=>x.queries),refuse=(...names)=>({topics:names.flatMap(c=>T.subtopics(c).map(x=>({topic:c+'/'+x.name,value:0})))});
test('blocked topics are never searched, on any path',async()=>{
  // One interest is fully blocked, so the other one is used.
  const only={subsPct:0,similarPct:0,randomPct:100,surprisePct:0,total:24},f=harness({mount:true,unique:true,prefs:refuse('Gaming'),extraSettings:{...only,interests:['Gaming','Science']}});try{
    await wait(()=>f.logs.length===1);for(const b of ['more','fresh','more']){const n=f.logs.length;button(f,b).emit('click');await wait(()=>f.logs.length>n);}
    assert(f.queries.length>=3);assert(f.queries.every(q=>searchesOf('Science').includes(q)),f.queries.join());
  }finally{f.close();}
  // Every chosen interest is blocked: no search at all, and the reason is given.
  const g=harness({mount:true,prefs:refuse('Gaming'),extraSettings:{...only,interests:['Gaming']}});try{
    await wait(()=>g.logs.length===1);button(g,'fresh').emit('click');await wait(()=>g.logs.length===2);assert.equal(g.requests.length,0);assert.equal(g.cards().length,0);assert.match(note2(g),/Every topic you chose for Discovery is blocked\. Change your interests/);
  }finally{g.close();}
  // Other sources still fill the feed.
  const h=harness({mount:true,prefs:refuse('Gaming'),extraSettings:{surprisePct:0,interests:['Gaming']}});try{await wait(()=>h.logs.length===1);assert.equal(h.queries.length,0);assert.equal(h.cards().length,24);}finally{h.close();}
});
test('a tab opened in the background requests nothing until it is looked at',async()=>{
  const f=harness();f.hide(true);try{f.attach();await new Promise(r=>setTimeout(r,60));assert.equal(f.requests.length,0);f.hide(false);await wait(()=>f.logs.length===1);assert(f.cards().length>0);}finally{f.close();}
});
test('a limit on the first visit explains itself, hides Load more, and retries only when asked',async()=>{
  const f=harness({mount:true,extraSettings:{hideOriginal:true}});f.challenges(true);try{
    await wait(()=>f.logs.length===1);assert.equal(f.cards().length,0);assert(f.requests.length<=2,'the other requests were not sent');
    assert.equal(f.box().querySelector('.mf-footer').hidden,true);assert.equal(f.box().querySelector('.mf-empty').hidden,false);assert.match(note2(f),/YouTube is limiting requests/);assert.match(note2(f),/own homepage is available below/);
    const retry=()=>button(f,'retry');assert(retry().disabled);assert.match(textOf(retry()),/^Try again in \d+:\d\d$/);retry().emit('click');await tick();assert(f.requests.length<=2);
    f.challenges(false);f.advance(N.COOLDOWNS[0]+1);await longWait(()=>!retry().disabled);const sent=f.requests.length;await tick();assert.equal(f.requests.length,sent);
    retry().emit('click');await wait(()=>f.cards().length===24);assert.equal(f.box().querySelector('.mf-empty').hidden,true);assert.equal(f.box().querySelector('.mf-footer').hidden,false);
  }finally{f.close();}
});
test('a cooldown from another tab or an earlier session is respected, and ends prefetching',async()=>{
  const now=Date.now(),cooldown={until:now+600000,strikes:2,at:now-1000,probing:true},f=harness({mount:true,cooldown});try{
    await wait(()=>f.logs.length===1);assert.equal(f.requests.length,0);assert.match(note2(f),/limiting requests/);
  }finally{f.close();}
  const g=harness({mount:true,unique:true,initialState:await withTenSaved(),extraSettings:{prepareAhead:true,subsPct:0,similarPct:100,randomPct:0}});try{
    await wait(()=>g.logs.length===1);await tick();g.advance(4000);g.holdRelated();g.scroll();await wait(()=>g.relatedStarted());await g.change({'mixfeed:network':cooldown});g.releaseRelated();await wait(()=>g.logs.some(m=>m.mode==='prefetch'));assert(g.logs.find(m=>m.mode==='prefetch').cancelled);
    const sent=g.requests.length;g.advance(4000);g.scroll();await new Promise(r=>setTimeout(r,300));assert.equal(g.requests.length,sent);assert(!button(g,'fresh').disabled,'saved videos are left');const n=g.logs.length,old=ids(g);button(g,'fresh').emit('click');await wait(()=>g.logs.length>n);assert.equal(g.requests.length,sent);assert(ids(g).length>=8&&ids(g).every(x=>!old.includes(x)));assert(button(g,'fresh').disabled,'now they are used up');
  }finally{g.releaseRelated();g.close();}
});
test('Retry-After is respected when it is longer, and a Fresh feed that fails keeps the feed',async()=>{
  const f=harness({mount:true,unique:true,extraSettings:{total:48,subsPct:0,similarPct:0,randomPct:100}});try{
    await wait(()=>f.logs.length===1);const before=ids(f);f.advance(6000);f.retryAfter('1800');f.rateLimit(true);button(f,'fresh').emit('click');await wait(()=>f.logs.length===2);
    assert.equal(f.net().until,f.now()+1800000);assert.deepEqual(ids(f),before);assert(button(f,'fresh').disabled);assert.match(textOf(f.box().querySelector('.mf-status')),/Try again in about 30 minutes/);
  }finally{f.close();}
});
test('a used-up budget pauses requests briefly and says so',async()=>{
  const now=Date.now(),f=harness({mount:true,network:{requests:Array.from({length:10},(_,i)=>now-30000-i)}});try{
    await wait(()=>f.logs.length===1);assert.equal(f.requests.length,0);assert.match(note2(f),/Mix Feed is pausing to keep its requests low/);assert.equal(f.net().strikes,0);assert(button(f,'retry').disabled);
    f.advance(61000);await longWait(()=>!button(f,'retry').disabled);button(f,'retry').emit('click');await wait(()=>f.cards().length===24);
  }finally{f.close();}
});
test('YouTube’s own homepage can be shown during a cooldown',async()=>{
  const f=harness({mount:true,extraSettings:{hideOriginal:true}});try{
    await wait(()=>f.logs.length===1);const grid=f.box().parentElement.children.find(x=>x.tag==='grid');assert(grid.classList.contains('mf-hidden-original'));
    await f.change({'mixfeed:network':{until:f.now()+300000,strikes:1,at:f.now(),probing:true}});const b=f.box().querySelector('.mf-cooldown').querySelector('button');assert.equal(b.hidden,false);b.emit('click');assert(!grid.classList.contains('mf-hidden-original'));b.emit('click');assert(grid.classList.contains('mf-hidden-original'));
  }finally{f.close();}
});

test('Fresh feed never brings back a feed it replaced, and says so when nothing is left',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const all=new Set(ids(f));let kept;
    // The stand-in always returns the same videos, so they run out.
    for(let i=0;i<5;i++){const n=f.logs.length,before=ids(f),sent=f.requests.length;button(f,'fresh').emit('click');await wait(()=>f.logs.length>n);assert(f.requests.length-sent<=3);
      if(ids(f).join()===before.join()){kept=true;break;}for(const x of ids(f)){assert(!all.has(x));all.add(x);}}
    assert(kept,'the last feed stays');assert.match(textOf(f.box().querySelector('.mf-status')),/^No new videos found\. Try again later/);assert(!button(f,'fresh').disabled);
  }finally{f.close();}
});
// --- Permission to request ---------------------------------------------------
test('without an answer from the background script no tab requests anything, and saved videos are used',async()=>{
  const first=harness({mount:true});let state;try{await wait(()=>first.logs.length===1);state=structuredClone(first.state());state.view=null;}finally{first.close();}
  for(const mode of ['error','undefined']){
    const tabs=Array.from({length:4},()=>harness({mount:true,unique:true,enabled:true}));for(const f of tabs)f.deaf(mode);try{
      await Promise.all(tabs.map(f=>wait(()=>f.logs.length===1)));for(const f of tabs){assert.equal(f.requests.length,0,mode);assert(f.messages.filter(m=>m.type==='permit').length<=6);assert.match(note2(f),/cannot check its request limit right now\. Try again in about 15 seconds/);}
      const f=tabs[0];f.deaf(null);f.advance(15001);await longWait(()=>!button(f,'retry').disabled);button(f,'retry').emit('click');await wait(()=>f.cards().length>=16);
    }finally{for(const f of tabs)f.close();}
    const g=harness({mount:true,initialState:state});g.deaf(mode);try{
      await wait(()=>g.logs.length===1);assert.equal(g.cards().length,24);let n=g.cards().length;more(g).emit('click');await wait(()=>g.cards().length>n);n=g.logs.length;await wait(()=>g.box().attrs['aria-busy']==='false');button(g,'fresh').emit('click');await wait(()=>g.logs.length>n);assert.equal(g.requests.length,0);assert(g.cards().length>0);
    }finally{g.close();}
  }
});
test('several tabs stay within one budget while the background script comes and goes',async()=>{
  const shared={net:N.clean({},Date.now())},tabs=Array.from({length:4},()=>harness({mount:true,unique:true,shared,extraSettings:{subsPct:0,similarPct:0,randomPct:100,total:48}}));try{
    for(let round=0;round<4;round++){
      tabs.forEach((f,i)=>f.deaf((round+i)%3===0?'error':null));
      await Promise.all(tabs.map(f=>wait(()=>f.box()?.attrs['aria-busy']==='false')));
      for(const f of tabs){const b=button(f,f.cards().length?'more':'retry');if(b&&!b.disabled)b.emit('click');}
      await Promise.all(tabs.map(f=>wait(()=>f.box()?.attrs['aria-busy']==='false')));
    }
    const total=tabs.reduce((n,f)=>n+f.requests.length,0);assert(total>0&&total<=10,'requests '+total);
  }finally{for(const f of tabs)f.close();}
});
test('a limit that cannot be reported is saved directly, so other tabs stop too',async()=>{
  const f=harness({mount:true});try{
    await wait(()=>f.logs.length===1);const permit=f.deaf;f.rateLimit(true);const real=f.change;
    // The permission arrives, and then the background script stops.
    await real({subsPct:0,similarPct:0,total:48});await wait(()=>f.messages.filter(m=>m.type==='permit').length>3);permit('error');
    await wait(()=>f.logs.length>1);const saved=f.settings['mixfeed:network'];assert(saved.until>f.now());assert.equal(saved.strikes,1);assert(!('requests' in saved));const sent=f.requests.length;
    const other=harness({mount:true,cooldown:saved});try{await wait(()=>other.logs.length===1);assert.equal(other.requests.length,0);}finally{other.close();}
    assert.equal(f.requests.length,sent);
  }finally{f.close();}
});
test('a feed after Fresh feed and Load more is restored exactly after watching a video',async()=>{
  const f=harness({mount:true,unique:true});let state,shown;try{
    await wait(()=>f.logs.length===1);for(const b of ['fresh','more']){const n=f.logs.length;button(f,b).emit('click');await wait(()=>f.logs.length>n);}shown=ids(f);state=structuredClone(f.state());
  }finally{f.close();}
  const g=harness({mount:true,initialState:state});try{await wait(()=>g.logs.length===1);await tick();assert.equal(g.logs[0].restoredView,true);assert.deepEqual(ids(g),shown);assert.equal(g.requests.length,0);}finally{g.close();}
});
