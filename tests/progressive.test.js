const test=require('node:test');const assert=require('node:assert/strict');const E=require('../extension/engine');
const v=(i,c='c'+i)=>({id:String(i).padStart(11,'0'),title:'Video '+i,channel:c});
const pool=(i,n)=>Array.from({length:n},(_,j)=>v(i+j));
const s={...E.DEFAULTS,enabled:true};const ids=slots=>slots.map(x=>x.item?.id);
test('progressive selection fills reserved quotas without moving visible cards',()=>{
  const slots=E.progressiveSlots(s),out={subs:pool(1,40),similar:pool(100,30),random:pool(200,30),history:[]};
  E.placeSlots(slots,E.progressivePick(out,s,'random',slots,new Set()));const first=ids(slots);assert.equal(first.filter(Boolean).length,6);
  E.placeSlots(slots,E.progressivePick(out,s,'subs',slots,new Set()));assert(slots.filter(x=>x.item?.src==='subs').every(x=>Number(x.item.id)<=16));
  const locked=slots.map(x=>x.item).filter(Boolean);const final=E.mix(out,s,new Set(),new Set(),Math.random,{locked});
  E.placeSlots(slots,final.items,true);assert.equal(ids(slots).filter(Boolean).length,24);assert.equal(new Set(ids(slots)).size,24);
  assert(first.every((id,i)=>!id||id===ids(slots)[i]));assert.deepEqual(final.counts,final.target);
});
test('late duplicate stays at its first visible slot and final mix remains unique',()=>{
  const slots=E.progressiveSlots(s),out={subs:[],similar:[],random:pool(1,24)};
  E.placeSlots(slots,E.progressivePick(out,s,'random',slots,new Set()));const first=ids(slots);
  out.subs=pool(1,50);out.similar=pool(100,30);
  E.placeSlots(slots,E.progressivePick(out,s,'subs',slots,new Set()));
  const final=E.mix(out,s,new Set(),new Set(),Math.random,{locked:slots.map(x=>x.item).filter(Boolean)});E.placeSlots(slots,final.items,true);
  assert.equal(new Set(ids(slots)).size,24);assert(first.every((id,i)=>!id||id===ids(slots)[i]));assert.deepEqual(final.counts,final.target);
});
test('overflow fills remaining slots only after matching categories',()=>{
  const slots=[{source:'subs',item:null},{source:'random',item:null}];const a={...v(1),src:'similar'},b={...v(2),src:'subs'};
  E.placeSlots(slots,[a,b],true);assert.equal(slots[0].item.id,b.id);assert.equal(slots[1].item.id,a.id);
});
test('recent candidates and history-enabled sessions are not painted progressively',()=>{
  const out={subs:pool(1,40)},slots=E.progressiveSlots(s),recent=new Set(out.subs.map(v=>v.id));
  assert.deepEqual(E.progressivePick(out,s,'subs',slots,recent),[]);assert.deepEqual(E.progressivePick(out,{...s,useHistory:true},'subs',slots,new Set()),[]);
});
test('locked cards count towards quotas and channel caps; disabled sources are not used',()=>{
  const only={...s,total:8,subsPct:100,similarPct:0,randomPct:0};const lock={...v(1),src:'subs'};
  const r=E.mix({subs:pool(1,30),random:pool(100,30)},only,new Set(),new Set(),Math.random,{locked:[lock,lock,{...v(100),src:'random'}]});
  assert.equal(r.items.length,8);assert.equal(r.items.filter(x=>x.id===lock.id).length,1);assert(r.items.every(x=>x.src==='subs'));
});
test('request deduplication joins only overlapping work in the same cancellation scope',async()=>{
  const dedup=E.createDeduper(),a=new AbortController(),b=new AbortController();let calls=0,release;
  const gate=new Promise(r=>release=r),fn=async()=>{calls++;await gate;return calls;};
  const x=dedup(a.signal,'same',fn),y=dedup(a.signal,'same',fn),z=dedup(b.signal,'same',fn);assert.equal(x,y);assert.notEqual(x,z);release();await Promise.all([x,y,z]);assert.equal(calls,2);await dedup(a.signal,'same',fn);assert.equal(calls,3);a.abort();await assert.rejects(dedup(a.signal,'same',fn),/Cancelled/);
});
test('wall-clock network union excludes overlapping durations and gaps',()=>{
  assert.equal(E.intervalUnion([[0,100],[50,150],[200,250],[250,270]]),220);assert.equal(E.intervalUnion([]),0);assert.equal(E.intervalUnion([[50,20],[NaN,80],[0,20]]),20);
});
test('stale cached-only acquisition accepts eligible non-history pools and no network calls',async()=>{
  const now=Date.now(),cache=new Map([['subs',{time:now-E.TTL-1000,items:pool(1,40)}],['similar',{time:now-E.POOL_TTL-1000,items:pool(100,30)}],['random',{time:now-E.POOL_TTL-1000,items:pool(200,30)}]]),metrics={cacheHits:0},seen=[];
  const deps={cache,recent:new Map(),seedHistory:new Set(),signal:new AbortController().signal,metrics,read:()=>assert.fail('network'),readRelated:()=>assert.fail('network'),nextSearch:()=>assert.fail('search'),limited:()=>false,onSource:(k,o,kind)=>seen.push([k,kind])};
  const r=await E.acquireSources(s,deps,{cachedOnly:true,allowStale:true});assert.equal(metrics.cacheHits,3);assert.equal(r.warnings.length,0);assert.equal(E.mix(r.out,s).items.length,24);assert(seen.every(x=>x[1]==='stale'));
  const h=await E.acquireSources({...s,useHistory:true},deps,{cachedOnly:true,allowStale:true});assert.equal(h.out.subs.length,0);assert(h.warnings.includes('history not cached'));
});
test('source updates are emitted before slow related source resolves, without URL or seed data',async()=>{
  let release,started;const gate=new Promise(r=>release=r),entered=new Promise(r=>started=r);const updates=[];
  const work=E.acquireSources(s,{cache:new Map(),recent:new Map(),seedHistory:new Set(),signal:new AbortController().signal,metrics:{cacheHits:0},read:async(path,limit,key)=>key==='subs'?pool(1,40):pool(200,30),readRelated:async()=>{started();await gate;return pool(100,30);},nextSearch:()=>({query:'topic',topic:'Science/Topic',category:'Science',interest:''}),limited:()=>false,onSource:(k,out,kind)=>updates.push([k,kind])});
  await entered;assert(updates.some(x=>x[0]==='subs'));assert(updates.some(x=>x[0]==='random'));assert(!updates.some(x=>x[0]==='similar'));release();await work;assert(updates.some(x=>x[0]==='similar'));
});
