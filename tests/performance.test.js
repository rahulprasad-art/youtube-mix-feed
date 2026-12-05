const test=require('node:test');const assert=require('node:assert/strict');const E=require('../extension/engine');
const v=(i,c='c'+i)=>({id:String(i).padStart(11,'0'),title:'Video '+i,channel:c});
const pool=(i,n)=>Array.from({length:n},(_,j)=>v(i+j));
function fixture(opts={}){
  const s={...E.DEFAULTS,enabled:true,...opts.settings},cache=new Map(opts.cache||[]),calls=[],metrics={cacheHits:0},controller=new AbortController();
  let searches=0,related=0,active=0,peak=0;const limiter=E.createLimiter(2);
  function request(name,fn){return limiter(async()=>{calls.push(name);active++;peak=Math.max(peak,active);try{await new Promise(r=>setImmediate(r));return fn();}finally{active--; }},controller.signal);}
  const deps={cache,recent:new Map(opts.recent||[]),seedHistory:new Set(),signal:controller.signal,metrics,
    read:(path)=>request(path.startsWith('/results')?'random':path,()=>{
      if(path==='/feed/subscriptions')return opts.subs??pool(1,40);
      if(path==='/feed/history')return pool(900,40);
      return opts.search?opts.search(++searches):pool(300+100*searches++,30);
    }),readRelated:id=>request('similar',()=>opts.related?opts.related(++related):pool(100+40*related++,30)),
    discoveryQueries:()=>['topic '+searches],limited:e=>/HTTP (429|403)|limited requests/.test(e.message)};
  return {s,cache,calls,metrics,controller,deps,run:options=>E.acquireSources(s,deps,options),peak:()=>peak};
}
test('adequate cold default feed needs three requests, two concurrent at most',async()=>{const f=fixture();const {out}=await f.run();assert.deepEqual(f.calls,['/feed/subscriptions','random','similar']);assert.equal(f.peak(),2);assert.deepEqual(E.mix(out,f.s).counts,E.quotas(E.weights(f.s),24));});
test('history opt-in adds one request; similar waits for seeds',async()=>{const f=fixture({settings:{useHistory:true}});const {out}=await f.run();assert.equal(f.calls.length,4);assert(f.calls.indexOf('similar')>f.calls.indexOf('/feed/history'));assert(out.history.every(x=>Object.keys(x).join()==='id'));assert.equal(f.peak(),2);});
test('fresh cache and shuffle do not fetch again',async()=>{const f=fixture();await f.run();f.calls.length=0;await f.run();await f.run({cachedOnly:true});assert.deepEqual(f.calls,[]);assert.equal(f.metrics.cacheHits,6);});
test('disabled categories are not fetched',async()=>{const f=fixture({settings:{subsPct:100,similarPct:0,randomPct:0}});await f.run();assert.deepEqual(f.calls,['/feed/subscriptions']);});
test('insufficient related candidates request additional pages only for that source',async()=>{const f=fixture({related:i=>i===1?pool(100,2):pool(150,25)});const {out}=await f.run();assert.equal(f.calls.filter(x=>x==='similar').length,2);assert.equal(f.calls.filter(x=>x==='random').length,1);assert.equal(E.mix(out,f.s).items.length,24);});
test('single-creator discovery triggers expansion up to four pages, no infinite retries',async()=>{const f=fixture({search:()=>Array.from({length:24},(_,i)=>v(300+i,'one'))});await f.run();assert.equal(f.calls.filter(x=>x==='random').length,4);});
test('large discovery batch uses at least two topics',async()=>{const f=fixture({settings:{subsPct:0,similarPct:0,randomPct:100,total:8}});await f.run();assert.deepEqual(f.calls,['random','random']);});
test('rate limit propagates and already started tasks settle before rejection',async()=>{const f=fixture({search:()=>{throw new Error('HTTP 429');}});await assert.rejects(f.run(),/HTTP 429/);const count=f.calls.length;await new Promise(r=>setImmediate(r));assert.equal(f.calls.length,count);});
test('ordinary failed source is not retried automatically',async()=>{const f=fixture({search:()=>{throw new Error('parse failure');}});const {warnings}=await f.run();assert.equal(f.calls.filter(x=>x==='random').length,1);assert(warnings.includes('random unavailable'));});
test('stale reuse only for nonempty pools with history disabled and expires at 30 minutes',()=>{const now=Date.now(),entry={time:now-E.TTL-1,items:pool(1,3)};assert(!E.cacheFresh(entry,now));assert(E.cacheUsable(entry,'subs',false,now));assert(!E.cacheUsable(entry,'subs',true,now));assert(!E.cacheUsable(entry,'history',false,now));assert(!E.cacheUsable({...entry,items:[]},'random',false,now));assert(!E.cacheUsable({...entry,time:now-E.STALE_TTL},'random',false,now));assert(E.cleanState({cache:{subs:entry}},now,false).cache.subs);assert(!E.cleanState({cache:{subs:entry}},now,true).cache.subs);});
test('stale candidate display is explicit and revalidation replaces only pool',async()=>{const now=Date.now(),f=fixture({cache:[['subs',{time:now-E.TTL-1,items:pool(700,20)}]]});assert.equal(E.cachedSources(f.cache,f.s,true).subs[0].id,v(700).id);assert.deepEqual(E.cachedSources(f.cache,f.s).subs,[]);await f.run();assert.equal(f.cache.get('subs').items[0].id,v(1).id);assert(E.cacheFresh(f.cache.get('subs')));});
test('adaptive quota checks account for history, repeats, duplicate source precedence and disabled sources',()=>{const s={...E.DEFAULTS,total:8,subsPct:50,similarPct:50,randomPct:0};const subs=pool(1,4),similar=pool(1,10);assert(!E.needsMore({subs,similar},s,'similar'));assert(E.needsMore({subs,similar,history:[v(5),v(6),v(7)]},s,'similar'));assert(!E.needsMore({subs,similar},s,'random'));});
test('limiter skips queued aborted work even when other generations are running',async()=>{const limit=E.createLimiter(2),c=new AbortController();let release;const gate=new Promise(r=>release=r);let invoked=false;const a=limit(()=>gate),b=limit(()=>gate),queued=limit(()=>{invoked=true;},c.signal);const check=assert.rejects(queued,/Cancelled/);c.abort();release();await Promise.all([a,b,check]);assert(!invoked);});
test('aborted acquisition does not cache a late response',async()=>{const f=fixture();const work=f.run();f.controller.abort();await assert.rejects(work,/Cancelled/);assert.equal(f.cache.size,0);});
test('history-only recovery makes just the opted-in history request',async()=>{const f=fixture({settings:{useHistory:true}});await f.run({historyOnly:true});assert.deepEqual(f.calls,['/feed/history']);});
test('load more can recover expired subscription seeds for related pages',async()=>{const f=fixture({settings:{subsPct:0,similarPct:100,randomPct:0}});await f.run({extend:true,targets:['similar']});assert(f.calls.includes('/feed/subscriptions'));assert(f.calls.includes('similar'));assert(f.calls.filter(x=>x==='similar').length<=2);});
