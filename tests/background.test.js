const test=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const E=require('../extension/engine'),P=require('../extension/preferences');const {webcrypto}=require('node:crypto');
const source=fs.readFileSync(require.resolve('../extension/background.js'),'utf8');
function fixture(beforeGet=async()=>{}){
  const data={};const config={...E.DEFAULTS,enabled:true};let onInstalled,onMessage,onChange,onRemoved;
  const clone=x=>structuredClone(x);
  const session={async get(k){await beforeGet(k);return clone(k===null?data:{[k]:data[k]});},async set(d){Object.assign(data,clone(d));},async remove(keys){for(const k of [].concat(keys))delete data[k];}};
  const browser={runtime:{id:'test',getURL:p=>'moz-extension://x/'+p,onInstalled:{addListener(fn){onInstalled=fn;}},onMessage:{addListener(fn){onMessage=fn;}}},storage:{session,local:{async get(k){return clone(typeof k==='string'||Array.isArray(k)?Object.fromEntries([].concat(k).filter(x=>x in config).map(x=>[x,config[x]])):{...k,...config});},async set(v){Object.assign(config,clone(v));},async remove(keys){for(const k of [].concat(keys))delete config[k];}},onChanged:{addListener(fn){onChange=fn;}}},tabs:{onRemoved:{addListener(fn){onRemoved=fn;}}}};
  vm.runInNewContext(source,{browser,MixFeedEngine:E,MixFeedPreferences:P,MixFeedNetwork:require('../extension/network'),crypto:webcrypto,TextEncoder,URL,Date,Promise});
  const send=(type,owner,tab=1,state={},useHistory=config.useHistory,account='guest',extra={})=>onMessage({type,owner,useHistory,state,account,...extra},{id:'test',tab:{id:tab},frameId:0,url:'https://www.youtube.com/'});
  return {install:()=>onInstalled({}),send,config,data,onMessage,onChange,onRemoved};
}
const video={id:'abcdefghijk',title:'Example'};
test('state survives a new document claim and stale owner cannot overwrite it',async()=>{const f=fixture();await f.send('claim','first');await f.send('save','first',1,{cache:{subs:{time:Date.now(),items:[video]}},recent:[[video.id,Date.now()]],topics:['science']});const r=await f.send('claim','second');assert(r.ok);assert.equal(r.state.cache.subs.items[0].id,video.id);assert.equal(r.state.recent[0][0],video.id);assert.deepEqual(r.state.topics,['science']);assert.equal((await f.send('save','first')).ok,false);});
test('tab isolation and cleanup on close',async()=>{const f=fixture();await f.send('claim','first',1);await f.send('save','first',1,{recent:[[video.id,Date.now()]]});assert.equal((await f.send('claim','other',2)).state.recent.length,0);await f.onRemoved(1);assert.equal(f.data['mixfeed:tab:1'],undefined);});
test('disable clears all session data and rejects new writes',async()=>{const f=fixture();await f.send('claim','first');f.config.enabled=false;await f.onChange({enabled:{oldValue:true,newValue:false}},'local');assert.equal(Object.keys(f.data).length,0);assert.equal((await f.send('save','first')).ok,false);});
test('changing history consent purges previous history-derived state',async()=>{const f=fixture();f.config.useHistory=true;await f.send('claim','first');await f.send('save','first',1,{cache:{history:{time:Date.now(),items:[video]},similar:{time:Date.now(),items:[video]}}});f.config.useHistory=false;await f.onChange({useHistory:{oldValue:true,newValue:false}},'local');const r=await f.send('claim','next');assert.equal(r.state.cache.history,undefined);assert.equal(r.state.cache.similar,undefined);assert.equal((await f.send('save','first',1,{},true)).ok,false);});
test('broker ignores messages from other origins or frames',()=>{const f=fixture();const msg={type:'claim',owner:'first',useHistory:false};assert.equal(f.onMessage(msg,{id:'test',tab:{id:1},frameId:0,url:'https://example.com/'}),undefined);assert.equal(f.onMessage(msg,{id:'test',tab:{id:1},frameId:1,url:'https://www.youtube.com/'}),undefined);});

const avatar='avatar:'+'a'.repeat(64), otherAvatar='avatar:'+'b'.repeat(64);
const view=(id='view-1')=>({id,key:E.viewKey({...E.DEFAULTS,enabled:true}),time:Date.now(),items:[{...video,src:'subs'}],position:{anchor:video.id,offset:12,y:300}});
test('ordered feed snapshot and scroll survive a document claim',async()=>{const f=fixture();await f.send('claim','first',1,{},false,avatar);await f.send('save','first',1,{view:view()},false,avatar);assert((await f.send('position','first',1,{},false,avatar,{viewId:'view-1',position:{anchor:video.id,offset:42,y:800}})).ok);const r=await f.send('claim','second',1,{},false,avatar);assert.equal(r.state.view.items[0].id,video.id);assert.equal(r.state.view.position.y,800);});
test('account hint change clears previous view, cache and cooldowns',async()=>{const f=fixture();await f.send('claim','first',1,{},false,avatar);await f.send('save','first',1,{view:view(),cache:{subs:{time:Date.now(),items:[video]}},moreAt:Date.now()},false,avatar);const r=await f.send('claim','second',1,{},false,otherAvatar);assert.equal(r.state.view,null);assert.deepEqual(r.state.cache,{});assert.equal(r.state.moreAt,0);assert.equal((await f.send('save','first',1,{view:view()},false,avatar)).ok,false);});
test('unknown account documents never share state',async()=>{const f=fixture(),a='unknown:11111111-1111-4111-8111-111111111111',b='unknown:22222222-2222-4222-8222-222222222222';await f.send('claim','first',1,{},false,a);await f.send('save','first',1,{view:view()},false,a);assert.equal((await f.send('claim','second',1,{},false,b)).state.view,null);});
test('old view position updates cannot modify a replacement view',async()=>{const f=fixture();await f.send('claim','first');await f.send('save','first',1,{view:view('new')});assert.equal((await f.send('position','first',1,{},false,'guest',{viewId:'old',position:{y:1000}})).ok,false);assert.equal((await f.send('claim','next')).state.view.position.y,300);});
test('view from old settings is discarded, cached pools survive',async()=>{const f=fixture();await f.send('claim','first');await f.send('save','first',1,{view:view(),cache:{subs:{time:Date.now(),items:[video]}}});f.config.total=32;const r=await f.send('claim','next');assert.equal(r.state.view,null);assert(r.state.cache.subs);});
test('account reset clears state and invalidates previous owner',async()=>{const f=fixture();await f.send('claim','first');await f.send('save','first',1,{view:view()});assert.equal((await f.send('reset','stale')).ok,false);await f.send('reset','first');assert(!Object.keys(f.data).some(k=>k.startsWith('mixfeed:tab:')));assert.equal((await f.send('save','first',1,{view:view()})).ok,false);});

test('a slow tab does not block another tab, but disable waits and purges both',async()=>{let release,entered;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);let once=true;const f=fixture(async key=>{if(key==='mixfeed:tab:1'&&once){once=false;entered();await gate;}});const first=f.send('claim','a',1);await started;const other=await f.send('claim','b',2);assert(other.ok);f.config.enabled=false;const purge=f.onChange({enabled:{oldValue:true,newValue:false}},'local');const later=f.send('claim','c',2);release();await first;await purge;assert.equal((await later).ok,false);assert.deepEqual(Object.keys(f.data),[]);});

test('unknown claim, save, position and reset leave the known account record untouched',async()=>{
  const f=fixture(),unknown='unknown:11111111-1111-4111-8111-111111111111';await f.send('claim','first',1,{},false,avatar);await f.send('save','first',1,{view:view(),cache:{subs:{time:Date.now(),items:[video]}},recent:[[video.id,Date.now()]],moreAt:Date.now()},false,avatar);
  const before=structuredClone(f.data);const r=await f.send('claim','unknown',1,{},false,unknown);assert(r.ok&&r.transient);assert.equal(r.state.view,null);assert.deepEqual(r.state.cache,{});
  await f.send('save','unknown',1,{view:view('bad')},false,unknown);await f.send('position','unknown',1,{},false,unknown,{viewId:'view-1',position:{y:999}});await f.send('reset','unknown',1,{},false,unknown);assert.deepEqual(f.data,before);
  const restored=await f.send('claim','next',1,{},false,avatar);assert.equal(restored.state.view.id,'view-1');assert(restored.state.cache.subs);assert.equal(restored.state.recent.length,1);assert(restored.state.moreAt>0);
});
// --- Lasting preferences and memory, one profile per account ---------------
const page={id:'test',tab:{id:1},frameId:0,url:'https://www.youtube.com/'},popup={id:'test',url:'moz-extension://x/popup.html'};
const ask=(f,message,sender=page)=>f.onMessage(message,sender),item=(id='aaaaaaaaaaa')=>({id,title:'A title',channel:'Someone',topic:'Gaming/RPGs'});
const like=(f,account,id,extra={})=>ask(f,{type:'feedback',account,change:{kind:'rate',value:1,item:item(id),...extra}});
const profiles=f=>Object.keys(f.config).filter(k=>k.startsWith('mixfeed:prefs:'));
const claim=(f,account,owner='o',tab=1)=>f.send('claim',owner,tab,{},false,account);
test('feedback is kept per account and never crosses over',async()=>{
  const f=fixture();assert((await claim(f,avatar)).profile.prefs.ratings.length===0);assert((await like(f,avatar,'aaaaaaaaaaa')).ok);
  const other=await claim(f,otherAvatar,'p');assert.equal(other.profile.prefs.ratings.length,0);assert((await like(f,otherAvatar,'bbbbbbbbbbb')).ok);
  const guest=await claim(f,'guest','q');assert.equal(guest.profile.prefs.ratings.length,0);
  assert.deepEqual([...(await claim(f,avatar,'r')).profile.prefs.ratings].map(x=>x.id),['aaaaaaaaaaa']);assert.equal(profiles(f).length,2);
  // A late message for an account that no longer owns the tab is refused.
  assert.equal((await like(f,otherAvatar,'ccccccccccc')).ok,false);assert.deepEqual([...(await claim(f,otherAvatar,'s')).profile.prefs.ratings].map(x=>x.id),['bbbbbbbbbbb']);
});
test('profiles are not stored under a recognizable name, and differ between installations',async()=>{
  const a=fixture(),b=fixture();for(const f of [a,b]){await claim(f,avatar);await like(f,avatar);}
  const text=JSON.stringify(a.config);assert(!text.includes('a'.repeat(64))&&!/ggpht|googleusercontent/.test(text));assert.match(profiles(a)[0],/^mixfeed:prefs:[a-f0-9]{32}$/);assert.notEqual(profiles(a)[0],profiles(b)[0]);
});
test('an unrecognized account saves nothing',async()=>{
  const f=fixture(),unknown='unknown:11111111-1111-4111-8111-111111111111',before=JSON.stringify(f.config);await claim(f,unknown);
  for(const m of [{type:'shown',ids:['aaaaaaaaaaa']},{type:'opened',id:'aaaaaaaaaaa'},{type:'feedback',change:{kind:'rate',value:1,item:item()}}])assert.equal((await ask(f,{...m,account:unknown})).ok,false);
  assert.equal(JSON.stringify(f.config),before);
});
test('recommended and opened videos are remembered without lost updates, only when allowed',async()=>{
  const f=fixture();await claim(f,avatar);const shown=ids=>ask(f,{type:'shown',account:avatar,ids}),open=(id,sender=page)=>ask(f,{type:'opened',account:avatar,id},sender);
  await Promise.all([shown(['aaaaaaaaaaa','bbbbbbbbbbb']),shown(['aaaaaaaaaaa']),open('aaaaaaaaaaa'),open('bbbbbbbbbbb'),open('aaaaaaaaaaa'),like(f,avatar,'ccccccccccc')]);
  const memory=async()=>(await claim(f,avatar,'n')).profile.memory;let m=await memory();
  assert.deepEqual([...m.shown].map(x=>[x[0],x[2]]),[['bbbbbbbbbbb',1],['aaaaaaaaaaa',2]]);assert.deepEqual([...m.opened].map(x=>x[0]),['bbbbbbbbbbb','aaaaaaaaaaa']);assert.equal(f.config.openedVideos.length,0);
  assert.equal(open('bad'),undefined);assert.equal(open('ddddddddddd',{...page,url:'https://example.com/'}),undefined);assert.equal(ask(f,{type:'shown',account:avatar,ids:'x'}),undefined);
  f.config.skipOpened=false;f.config.memoryDays=0;await open('ddddddddddd');await shown(['ddddddddddd']);assert.deepEqual(await memory(),m);
  f.config.enabled=false;assert.equal((await like(f,avatar,'eeeeeeeeeee')).ok,false);
});
test('the popup lists, edits, forgets and deletes; YouTube pages cannot',async()=>{
  const f=fixture();await claim(f,avatar);await like(f,avatar);await ask(f,{type:'shown',account:avatar,ids:['aaaaaaaaaaa']});
  for(const type of ['profiles','edit','forget','delete','adopt'])assert.equal(ask(f,{type,id:'guest'}),undefined);
  const list=()=>ask(f,{type:'profiles',tabId:1},popup);let p=await list();assert.equal(p.active.prefs.ratings.length,1);assert.equal(p.active.number,1);assert.equal(p.others.length,0);const id=p.active.id;
  await ask(f,{type:'forget',id,what:'shown'},popup);p=await list();assert.equal(p.active.memory.shown.length,0);assert.equal(p.active.prefs.ratings.length,1);
  await ask(f,{type:'edit',id,change:{kind:'reset'}},popup);assert((await list()).active.prefs.ratings.length===0);
  // From another tab the popup falls back to the account used last.
  assert.equal((await ask(f,{type:'profiles',tabId:9},popup)).active.id,id);
  await ask(f,{type:'delete',id},popup);assert.equal(profiles(f).length,0);assert.equal((await ask(f,{type:'edit',id:'../x',change:{kind:'reset'}},popup)).ok,false);
});
test('a changed picture starts empty; moving preferences needs an explicit, non-mixing choice',async()=>{
  const f=fixture();await claim(f,avatar);await like(f,avatar);await ask(f,{type:'opened',account:avatar,id:'bbbbbbbbbbb'});
  const fresh=await claim(f,otherAvatar,'p');assert.equal(fresh.profile.prefs.ratings.length,0);
  let p=await ask(f,{type:'profiles',tabId:1},popup);assert.equal(p.active.id,fresh.profile.id);assert.equal(p.others.length,1);assert.equal(p.others[0].ratings,1);
  assert((await ask(f,{type:'adopt',id:p.active.id,from:p.others[0].id},popup)).ok);p=await ask(f,{type:'profiles',tabId:1},popup);
  assert.equal(p.active.prefs.ratings.length,1);assert.equal(p.active.memory.opened.length,1);assert.equal(p.others.length,0);assert.equal(profiles(f).length,1);
  await claim(f,'guest','g');await like(f,'guest','ddddddddddd');p=await ask(f,{type:'profiles',tabId:1},popup);
  assert.deepEqual({...(await ask(f,{type:'adopt',id:'guest',from:p.others[0].id},popup))},{ok:false,reason:'not empty'});assert.equal(profiles(f).length,2);
});
test('upgrading keeps every existing setting, list and consent choice',async()=>{
  const old={enabled:true,useHistory:false,hideOriginal:true,subsPct:0,similarPct:60,randomPct:40,customCategories:['Cars'],interests:['Cars','Science'],hiddenVideos:[{id:'aaaaaaaaaaa',title:'T'}],blockedChannels:['Someone'],blockedWords:['prank'],openedVideos:['bbbbbbbbbbb'],minMinutes:5};
  const f=fixture();for(const k of Object.keys(f.config))delete f.config[k];Object.assign(f.config,structuredClone(old));
  f.install();await new Promise(r=>setTimeout(r,5));f.install();await new Promise(r=>setTimeout(r,5));assert.deepEqual(f.config,{...old,schemaVersion:E.SCHEMA});
  const s=E.settings(f.config);for(const [k,value] of Object.entries(old))assert.deepEqual(k==='interests'?[...s[k]].sort():s[k],value,k);
  assert(!E.allowFilter(s)({id:'bbbbbbbbbbb',title:'x'}),'videos opened before the upgrade are still skipped');assert.equal((await claim(f,avatar)).profile.memory.opened.length,0,'and are not copied into an account');
  f.config.schemaVersion=99;f.install();await new Promise(r=>setTimeout(r,5));assert.equal(f.config.schemaVersion,99);
});
test('upgrading turns saved category feeds of open tabs into the single feed, and keeps the rest',async()=>{
  const f=fixture(),now=Date.now(),entry=id=>({time:now,items:[{...video,id}]}),pool={subs:entry('aaaaaaaaaaa'),'random:mix:x':entry('bbbbbbbbbbb'),'random:category:Gaming':entry('ccccccccccc')};
  f.config.schemaVersion=2;f.config.customCategories=['Cars'];f.config.interests=['Cars'];await claim(f,avatar);await like(f,avatar);const kept=JSON.stringify([f.config.interests,f.config.customCategories,f.config[profiles(f)[0]]]);
  const tabState=(category,key)=>({owner:'o',account:avatar,useHistory:false,state:{category,like:null,refreshAt:now,recent:[[video.id,now]],view:{...view(),key}}}),key=view().key;
  Object.assign(f.data,{'mixfeed:tab:1':tabState('All',key+'|random:mix:x'),'mixfeed:tab:2':tabState('Gaming',key+'|random:category:Gaming'),['mixfeed:pool:'+avatar]:{useHistory:false,time:now,cache:pool,topics:['q'],seeds:[],likedSeeds:[]}});
  f.install();const first=await claim(f,avatar,'n',1);assert.equal(f.config.schemaVersion,3);assert(!/category|refreshAt|random:/.test(JSON.stringify(f.data)));const once=structuredClone(f.data);
  assert.equal(first.state.view.id,'view-1');assert.equal(first.state.cache.random.items[0].id,'bbbbbbbbbbb');assert.equal(first.state.cache.subs.items[0].id,'aaaaaaaaaaa');assert.deepEqual([...first.state.topics],['q']);assert.equal(first.state.recent.length,1);
  const second=await claim(f,avatar,'m',2);assert.equal(second.state.view,null);assert.equal(JSON.stringify([f.config.interests,f.config.customCategories,f.config[profiles(f)[0]]]),kept);
  f.install();await new Promise(r=>setTimeout(r,5));assert.deepEqual(f.data['mixfeed:tab:1'],once['mixfeed:tab:1']);
});
test('turning Mix Feed off keeps preferences',async()=>{
  const f=fixture();await claim(f,avatar);await like(f,avatar);f.config.enabled=false;await f.onChange({enabled:{oldValue:true,newValue:false}},'local');assert.equal(Object.keys(f.data).length,0);assert.equal(profiles(f).length,1);
});

// --- Shared requests and saved videos -----------------------------------------
const tab=n=>({...page,tab:{id:n}});
test('one budget and one cooldown cover all tabs, and survive a restart',async()=>{
  const f=fixture(),permit=(n,background=false)=>ask(f,{type:'permit',background},tab(n));
  const answers=await Promise.all(Array.from({length:14},(_,i)=>permit(1+i%4)));assert.equal(answers.filter(x=>x.ok).length,10);assert.equal(answers.at(-1).reason,'budget');
  const limit=await Promise.all([1,2].map(n=>ask(f,{type:'network',outcome:'limited',retryAfter:0},tab(n))));assert.equal(limit[0].until,limit[1].until);assert.equal(f.config['mixfeed:network'].strikes,1);assert.equal((await permit(3)).reason,'cooldown');
  for(const k of Object.keys(f.data))delete f.data[k];assert.equal((await permit(1)).reason,'cooldown','kept after a restart');assert(!JSON.stringify(f.config['mixfeed:network']).includes('http'));
  f.config.enabled=false;assert.equal((await permit(1)).ok,false);assert.equal(ask(f,{type:'permit'},{...page,url:'https://example.com/'}),undefined);assert.equal(ask(f,{type:'network',outcome:'other'}),undefined);
});
test('tabs of one account share saved videos; other accounts do not see them',async()=>{
  const f=fixture(),pool=(id,t=Date.now())=>({random:{time:t,items:[{...video,id}]}});
  await claim(f,avatar,'a',1);await claim(f,avatar,'b',2);await f.send('save','a',1,{cache:pool('aaaaaaaaaaa'),topics:['q1']},false,avatar);await f.send('save','b',2,{cache:pool('bbbbbbbbbbb'),topics:['q2'],view:view()},false,avatar);
  const third=(await claim(f,avatar,'c',3)).state;assert.deepEqual([...third.cache.random.items].map(x=>x.id).sort(),['aaaaaaaaaaa','bbbbbbbbbbb']);assert.deepEqual([...third.topics],['q1','q2']);assert.equal(third.view,null);assert.equal(third.recent.length,0);
  assert.equal((await claim(f,otherAvatar,'d',4)).state.cache.random,undefined);await f.onRemoved(1);await f.onRemoved(2);assert((await claim(f,avatar,'e',5)).state.cache.random,'kept after the tabs close');
});
