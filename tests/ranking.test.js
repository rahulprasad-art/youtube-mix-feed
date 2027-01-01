// Recommendation quality, with seeded randomness and synthetic pages. No network.
const test=require('node:test');const assert=require('node:assert/strict');
const E=require('../extension/engine'),R=require('../extension/ranking'),T=require('../extension/topics');
function seeded(seed){return ()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};}
const SEEDS=Array.from({length:25},(_,i)=>i+1);
const id=i=>String(i).padStart(11,'0');
const v=(i,extra={})=>({id:id(i),title:'Video '+i,channel:'c'+i,...extra});
const pool=(start,n,extra=()=>({}))=>Array.from({length:n},(_,i)=>v(start+i,extra(i)));
const base={...E.DEFAULTS,enabled:true,customCategories:['Cars']};
// A feed of discovery videos from one interest.
const only=interest=>({...base,subsPct:0,similarPct:0,randomPct:100,interests:[interest],surprisePct:0});
const onePage={extend:true,targets:['random'],most:1,satisfied:()=>false};
const count=(items,key)=>{const m=new Map();for(const x of items){const k=key(x);if(k)m.set(k,(m.get(k)||0)+1);}return m;};
const most=(items,key)=>Math.max(0,...count(items,key).values());
// A search page: 20 results, a few prolific channels, ids unique to the query.
function searchPage(query,n){return Array.from({length:20},(_,i)=>v(n*1000+i,{title:query+' item '+n+'x'+i+' '+String.fromCharCode(97+i).repeat(3),channel:i%4===0?query+' network':query+' creator '+i}));}
async function acquire(s,{history=new Set(),cache=new Map(),recent=new Map(),rng=Math.random,options,page=searchPage}={}){
  const queries=[];
  const {out}=await E.acquireSources(s,{cache,recent,seedHistory:new Set(),signal:new AbortController().signal,metrics:{cacheHits:0},limited:()=>false,
    read:async path=>{if(path==='/feed/subscriptions')return pool(1,60);const q=decodeURIComponent(path.split('=')[1]);queries.push(q);return page(q,1000+history.size*10+queries.length);},
    readRelated:async seed=>pool(200000+Number(seed)*100,20),nextSearch:()=>T.planSearch(s,history,rng)},options);
  return {out,queries};
}

test('catalogue covers each category with enough distinct subtopics and searches',()=>{
  const all=[];
  for(const c of T.CATEGORIES){const subs=T.subtopics(c);assert(subs.length>=10,c);for(const x of subs){assert(x.queries.length>=3,c+'/'+x.name);all.push(...x.queries);}}
  for(const x of T.subtopics(T.BROAD))all.push(...x.queries);
  assert.equal(new Set(all).size,all.length,'a search belongs to one subtopic');
  for(const name of ['Corporate failures','Financial scams','Macroeconomics','Entrepreneurship'])assert(T.subtopics('Finance').some(x=>x.name===name));
});
test('searches rotate through every subtopic before repeating one',()=>{
  for(const category of [...T.CATEGORIES,'Cars']){
    const history=new Set(),n=T.subtopics(category).length,plans=Array.from({length:n},()=>T.planSearch(only(category),history,seeded(3)));
    assert.equal(new Set(plans.map(p=>p.topic)).size,n,category);assert(plans.every(p=>p.category===category&&p.interest===category));
    const next=T.planSearch(only(category),history,seeded(4));assert.equal(next.topic,plans[0].topic,'oldest subtopic returns first');if(T.CATEGORIES.includes(category))assert.notEqual(next.query,plans[0].query);
  }
});
test('discovery plans follow interests evenly and the unexpected setting',()=>{
  const plans=(surprisePct,interests=['Science','Cars'])=>{const history=new Set(),rng=seeded(9);return Array.from({length:20},()=>T.planSearch({interests,customCategories:['Cars'],surprisePct},history,rng));};
  const focused=plans(0);assert.equal(focused.filter(p=>p.interest==='Science').length,10);assert.equal(focused.filter(p=>p.interest==='Cars').length,10);
  assert(plans(100).every(p=>!p.interest&&!['Science','Cars'].includes(p.category)));
  assert(new Set(plans(20,[]).map(p=>p.category)).size>=10);
});
test('search history stays bounded',()=>{const history=new Set(Array.from({length:T.MAX_SEARCH_HISTORY},(_,i)=>'q'+i));T.planSearch({interests:['Art']},history);assert.equal(history.size,T.MAX_SEARCH_HISTORY);assert(!history.has('q0'));});

test('a feed from one interest covers two subtopics, and more as saved videos add up',async()=>{
  for(const category of ['Finance','Gaming','Cars'])for(const seed of SEEDS){
    const rng=seeded(seed),s=only(category),history=new Set(),cache=new Map(),first=await acquire(s,{rng,history,cache}),items=E.mix(first.out,s,new Set(),new Set(),rng).items;
    assert.equal(items.length,24);assert.equal(first.queries.length,2);assert.equal(count(items,x=>x.topic).size,2);assert(most(items,x=>x.topic)<=13);assert(most(items,x=>x.channel)<=2);
    for(let i=0;i+4<=20;i+=4)assert(most(items.slice(i,i+4),x=>x.topic)<=3,'row '+i/4);
    const more=await acquire(s,{rng,history,cache,options:onePage}),third=await acquire(s,{rng,history,cache,options:onePage}),later=E.mix(third.out,s,new Set(),new Set(),rng).items;
    assert.equal(more.queries.length,1);assert(count(later,x=>x.topic).size>=4);assert(most(later,x=>x.topic)<=7);
  }
});
test('new pages move to other subtopics',async()=>{
  const s=only('Finance'),history=new Set(),rng=seeded(1);
  const first=await acquire(s,{history,rng}),second=await acquire(s,{history,rng}),topics=r=>new Set(r.out.random.map(x=>x.topic));
  assert([...topics(second)].every(t=>!topics(first).has(t)));
});
test('the first search to arrive cannot fill the feed',()=>{
  const s=only('Finance'),slots=E.progressiveSlots(s),random=pool(1,24,rank=>({topic:'Finance/A',rank}));
  const paint=()=>{E.placeSlots(slots,E.progressivePick({random},s,'random',slots,new Set()));return slots.map(x=>x.item).filter(Boolean);};
  assert.equal(paint().length,R.topicCap('random',24));assert.equal(paint().length,R.topicCap('random',24),'repainting adds nothing');
  random.push(...pool(100,24,rank=>({topic:'Finance/B',rank})));assert.equal(paint().length,24);
  const one=random.slice(0,24);assert.equal(E.mix({random:one},s,new Set(),new Set()).items.length,24,'limits relax once nothing else is coming');
});
test('source percentages are met and shortfalls are shared sensibly',()=>{
  const src={subs:pool(1,60),similar:pool(1000,60),random:pool(2000,60)};
  for(const [subsPct,similarPct,randomPct] of [[40,35,25],[80,15,5],[10,25,65],[0,60,40]]){const r=E.mix(src,{...base,subsPct,similarPct,randomPct});assert.deepEqual(r.counts,E.quotas({subs:subsPct,similar:similarPct,random:randomPct},24));}
  const short=E.mix({...src,random:pool(2000,2)},base);assert.equal(short.items.length,24);assert.equal(short.counts.random,2);
  const none=E.mix({subs:[],similar:[],random:[]},base);assert.deepEqual(none.items,[]);
});

test('ranking prefers better candidates; chance only varies close calls',()=>{
  let top=0,bottom=0;const s={...base,total:8,subsPct:0,similarPct:0,randomPct:100},random=pool(1,24,rank=>({rank}));const feeds=new Set();
  for(const seed of SEEDS){const {items}=E.mix({random},s,new Set(),new Set(),seeded(seed));feeds.add(items.map(x=>x.id).join());top+=items.filter(x=>x.rank<8).length;bottom+=items.filter(x=>x.rank>=16).length;}
  assert(top>2*bottom,top+' vs '+bottom);assert(feeds.size>20,'feeds still vary');
});
test('score uses freshness, interests and new creators, and never view counts',()=>{
  const ctx=R.rankingContext({interests:['Science','Cars'],knownCreators:['Known'],rng:()=>0.5}),at=(extra,source='random')=>R.score(v(1,extra),source,0,ctx);
  assert(at({age:1},'subs')>at({age:730},'subs'));
  assert.equal(at({meta:'5 views',age:1}),at({meta:'900M views',age:1}));
  assert(at({topic:'Science/Physics'})>at({topic:'Art/Drawing'}));assert(at({title:'Fast cars compared'})>at({title:'Fast boats compared'}));assert.equal(at({title:'Scars healed'}),at({title:'Boats healed'}));
  assert(at({channel:'New'})>at({channel:'known'}));
  for(const w of Object.values(R.WEIGHTS))assert(Math.abs(Object.values(w).reduce((a,b)=>a+b)-1)<1e-9);
});
test('incomplete metadata is neutral, never an error',()=>{
  assert.equal(R.ageDays('3 weeks ago'),21);assert.equal(R.ageDays('Streamed 2 years ago'),730);assert.equal(R.ageDays('vor 3 Wochen'),null);assert.equal(R.ageDays(undefined),null);
  for(const [language,text,days] of [['de','12.345 Aufrufe • vor 3 Wochen',21],['de-DE','Vor 9 Std. gestreamt',9/24],['de','vor 1 Jahr',365],['fr','il y a 2 mois',60],['es','hace 5 días',5],['ja','3 週間前',21],['ru','5 лет назад',1825],['ru','2 года назад',730],['de','3 weeks ago',21],['not a language','2 days ago',2],['en','12 days of cooking',null],['en','1,234 years ago',null]])assert.equal(R.ageDays(text,language),days,language+' '+text);
  const ctx=R.rankingContext({rng:()=>0});for(const bad of [{},{title:undefined,channel:undefined,age:NaN},{rank:'x',topic:7}])for(const k of R.SOURCES)assert(Number.isFinite(R.score({id:id(1),...bad},k,0,ctx)));
  const {items}=E.mix({random:[{id:id(1),title:'Only a title'},{id:id(2),title:'Another bare entry'}]},{...base,total:8});assert.equal(items.length,2);
});

test('near-duplicate titles are recognised without merging different videos',()=>{
  const same=(a,b)=>R.nearDuplicate({title:a},{title:b});
  assert(same('The Rise and Fall of Enron','the rise & fall of ENRON (Full Documentary)'));assert(!same("Let's Play Elden Ring Part 12 Boss Fight","Let's Play Elden Ring Part 13 Boss Fight"));
  assert(same('How Enron Fooled Wall Street','How ENRON fooled Wall Street!'));assert(same('The 2008 Financial Crisis Explained Simply','2008 financial crisis explained simply [HD]'));
  assert(same('失われた三十年の日本経済','失われた三十年の日本経済 HD'));
  assert(!same('How to bake bread','How to bake cookies'));assert(!same('Budgeting basics','Investing basics'));assert(!same('Intro','Intro'));assert(!same('!!!','???'));
});
test('a feed never holds two versions of one video, even when short or loading more',()=>{
  const copies=[1,2,3].map(i=>v(i,{title:'How Enron Fooled Wall Street '+'!'.repeat(i)})),only={...base,total:8,subsPct:0,similarPct:0,randomPct:100};
  assert.equal(E.mix({random:copies},only).items.length,1);
  assert.equal(E.mix({random:copies.slice(1)},only,new Set(),new Set(),Math.random,{previous:[copies[0]]}).items.length,0);
  assert.equal(E.mix({subs:[copies[0]],similar:[copies[1]],random:[copies[2]]},{...base,total:8}).items.length,1);
});
test('blocks hold through every fallback, including repeats and locked neighbours',()=>{
  const random=pool(1,6,()=>({topic:'Finance/A'})),s={...only('Finance'),hiddenVideos:[v(1)],blockedChannels:['c2'],blockedWords:['video 3'],openedVideos:[id(4)]};
  for(const seed of SEEDS){const {items}=E.mix({random},s,new Set(),new Set(random.map(x=>x.id)),seeded(seed));assert.deepEqual(items.map(x=>x.id).sort(),[id(5),id(6)]);}
});
test('ranking provenance survives saving and is cleaned',()=>{
  const now=Date.now(),item=v(1,{topic:'Finance/Macroeconomics',rank:3}),state=E.cleanState({cache:{random:{time:now,items:[item,v(2,{topic:5,rank:-1})]}}},now);
  assert.equal(state.cache.random.items[0].topic,item.topic);assert.equal(state.cache.random.items[0].rank,3);assert(!('topic' in state.cache.random.items[1])&&!('rank' in state.cache.random.items[1]));
});
test('unused videos supply the next batch without a request',async()=>{
  const s=only('Finance'),rng=seeded(5),{out}=await acquire(s,{rng}),first=E.mix(out,s,new Set(),new Set(),rng,{allowRecent:false}).items,ids=new Set(first.map(x=>x.id)),next=E.mix(out,s,ids,new Set(),rng,{allowRecent:false,previous:first}).items;
  assert.equal(first.length,24);assert(next.length>=12);assert(next.every(x=>!ids.has(x.id)));assert(E.enough(out,s,new Set(),new Set()));
});
test('ranking a full set of pools is fast',()=>{
  const topic=i=>({topic:'Finance/'+i%6,rank:i%24,title:'A reasonably long title about subject '+i+' and more '+i*7}),src={subs:pool(1,160,topic),similar:pool(1000,160,topic),random:pool(2000,160,topic)},previous=pool(9000,192,topic);
  E.mix(src,{...base,total:48});let ms=Infinity;for(let i=0;i<40;i++){const t=performance.now();E.mix(src,{...base,total:48},new Set(),new Set(),Math.random,{previous});ms=Math.min(ms,performance.now()-t);}
  assert(ms<60,ms.toFixed(1)+' ms per batch');
});
test('cards that arrive one page at a time still give varied rows',()=>{
  const rows=slots=>Array.from({length:slots.length/4},(_,i)=>slots.slice(i*4,i*4+4).map(x=>x.item));
  for(const seed of SEEDS){
    const rng=seeded(seed),load=(s,pages)=>{const out={subs:[],similar:[],random:[]},slots=E.progressiveSlots(s,rng);for(const [k,items] of pages){out[k].push(...items);E.placeSlots(slots,E.progressivePick(out,s,k,slots,new Set(),rng));}E.placeSlots(slots,E.mix(out,s,new Set(),new Set(),rng,{locked:slots.map(x=>x.item).filter(Boolean)}).items,true);return rows(slots);};
    const page=(start,topic)=>pool(start,20,rank=>({topic,rank}));
    for(const row of load(only('Finance'),[0,1].map(i=>['random',page(1000*(i+1),'Finance/'+i)])))assert(most(row,x=>x.topic)<=3);
    for(const row of load(base,[['subs',pool(1,40)],['random',page(1000,'Art/A')],['similar',page(3000,'seed:a')],['random',page(2000,'Art/B')],['similar',page(4000,'seed:b')]])){assert(most(row,x=>x.src)<=3);assert(most(row,x=>x.topic)<=2);}
  }
});
