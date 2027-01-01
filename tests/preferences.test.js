// Lasting feedback, taste, memory and their effect on ranking and discovery.
const test=require('node:test'),assert=require('node:assert/strict');
const P=require('../extension/preferences'),E=require('../extension/engine'),T=require('../extension/topics');
const DAY=86400000,NOW=Date.now(),id=i=>String(i).padStart(11,'0'),uc=c=>'UC'+c.repeat(22);
const seeded=s=>()=>{s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};
const WORDS='river engine castle garden circuit planet violin harbor marble lantern canyon ledger falcon bridge copper meadow puzzle harvest signal compass'.split(' ');
const v=(i,more={})=>({id:id(i),title:WORDS[i%20]+' '+WORDS[(i*7+3)%20]+' number '+i,channel:'creator '+i,...more});
const rate=(prefs,item,value,at=NOW)=>P.change(prefs,{kind:'rate',value,item,at},NOW);
const none=P.cleanPrefs();

test('records are cleaned, bounded and keep the newest entry',()=>{
  const p=P.cleanPrefs({ratings:[{id:'bad',value:1},{id:id(1),value:5},{id:id(1),value:1,title:'x'.repeat(500),channelId:'nope',topic:'seed:abc',extra:1},...Array.from({length:500},(_,i)=>({id:id(i+10),value:-1}))],favourites:[{channel:''},{channel:'A'},{channel:' a '}],topics:[{topic:'Gaming/RPGs',value:2},{topic:'nonsense',value:1},{topic:'Gaming/RPGs',value:0}]},NOW);
  assert.equal(p.ratings.length,P.LIMITS.ratings);assert(!p.ratings.some(x=>x.id===id(1)));assert.equal(p.favourites.length,1);assert.deepEqual(p.topics.map(x=>[x.topic,x.value]),[['Gaming/RPGs',0]]);
  const one=P.cleanPrefs({ratings:[{id:id(1),value:1,title:'x'.repeat(500),channelId:'nope',topic:'seed:abc',extra:1}]},NOW).ratings[0];assert.equal(one.title.length,120);assert(!('channelId' in one)&&!('topic' in one)&&!('extra' in one));
  assert.deepEqual(P.cleanPrefs(null),none);assert.deepEqual(P.cleanPrefs('x'),none);
});
test('each change can be undone exactly, and removing a rating removes its effect',()=>{
  const liked=rate(none,v(1,{topic:'Gaming/RPGs'}),1),item=v(2,{topic:'Gaming/RPGs'});
  assert(P.taste(liked,NOW).score(item)>0);
  const gone=P.change(liked,{kind:'rate',value:null,item:v(1)},NOW);assert.deepEqual(gone,none);assert.equal(P.taste(gone,NOW).score(item),0);
  const fav=P.change(none,{kind:'favourite',value:true,item:{channel:'A',channelId:uc('a')}},NOW);assert(P.isFavourite(fav,{channel:'Renamed',channelId:uc('a')}));assert(!P.isFavourite(fav,{channel:'A',channelId:uc('b')}));assert(P.isFavourite(fav,{channel:'a'}));
  assert(P.isEmpty(P.change(fav,{kind:'favourite',value:false,item:{channel:'A'}},NOW)));
  const forgotten=P.change(liked,{kind:'forgetTopic',topic:'Gaming/RPGs'},NOW);assert.equal(P.taste(forgotten,NOW).topicScore('Gaming/RPGs'),0);assert.equal(forgotten.ratings.length,1);
  assert(P.isEmpty(P.change(liked,{kind:'reset'},NOW)));assert.deepEqual(P.change(liked,{kind:'unknown'},NOW),liked);assert.deepEqual(P.change(liked,null,NOW),liked);
});
test('opening or being shown a video never changes taste',()=>{
  const m=P.addOpened(P.addShown(P.cleanMemory(),[id(1)],NOW),id(1),NOW);assert.deepEqual(Object.keys(m),['shown','opened']);assert(P.taste(none,NOW).empty);
});
test('one dislike lowers similar videos, more of them make them a last resort, and old opinions fade',()=>{
  const topic='Gaming/RPGs',other=v(50,{topic,title:'An unrelated headline'});let p=rate(none,v(1,{topic}),-1);
  const one=P.taste(p,NOW).score(other);assert(one<-0.1);assert(!P.taste(p,NOW).avoid(other),'one dislike does not rule out a topic');assert(P.taste(p,NOW).avoid(v(51,{topic,title:'Another headline',channel:'creator 1'})),'the same creator and topic is avoided');
  p=rate(rate(p,v(2,{topic}),-1),v(3,{topic}),-1);assert(P.taste(p,NOW).avoid(other));
  assert(P.taste(p,NOW).topicScore('Gaming/Strategy')<0&&P.taste(p,NOW).topicScore('Gaming/Strategy')>P.taste(p,NOW).topicScore(topic));assert.equal(P.taste(p,NOW).topicScore('Science/Astronomy'),0);
  const old=rate(none,v(1,{topic}),-1,NOW-720*DAY);assert(Math.abs(P.taste(old,NOW).score(other))<Math.abs(one)/4);
});
test('title similarity needs more than one shared word',()=>{
  const t=P.taste(rate(none,{id:id(1),title:'Restoring a rusty castle lantern',channel:'x'},-1),NOW);
  assert(t.score({id:id(2),title:'Restoring another rusty lantern',channel:'y'})<-0.3);assert.equal(t.score({id:id(3),title:'Castle tour in Scotland with friends',channel:'y'}),0);
});

const full={...E.DEFAULTS,enabled:true},only={...full,subsPct:0,similarPct:0,randomPct:100};
const pool=(start,n,more=()=>({}))=>Array.from({length:n},(_,i)=>v(start+i,{rank:i,...more(i)}));
test('disliked videos never return and similar ones appear only when nothing else is left',()=>{
  const topic='Finance/Investing',bad=pool(1,20,()=>({topic})),good=pool(100,40,i=>({topic:'Finance/T'+i%8}));
  let p=none;for(const x of bad.slice(0,3))p=rate(p,x,-1);
  const taste=P.taste(p,NOW),s={...only,taste};
  for(let seed=1;seed<9;seed++){
    const {items}=E.mix({random:[...bad,...good]},s,new Set(),new Set(),seeded(seed));assert.equal(items.length,24);assert(items.every(x=>x.topic!==topic));
    const scarce=E.mix({random:[...bad,...good.slice(0,10)]},s,new Set(),new Set(),seeded(seed)).items;assert.equal(scarce.length,24);assert(scarce.every(x=>!bad.slice(0,3).some(y=>y.id===x.id)));
  }
  assert(E.needsMore({random:bad},{...s,total:8},'random'),'avoided videos do not count as enough');
});
test('topics the user never wants are blocked in every path, and are not searched',()=>{
  const topic='Gaming/RPGs',taste=P.taste(P.change(none,{kind:'topic',topic,value:0},NOW),NOW),all=pool(1,30,()=>({topic}));
  const s={...only,taste};assert.equal(E.mix({random:all},s,new Set(),new Set(all.map(x=>x.id))).items.length,0);
  for(const interests of [[],['Gaming'],['Gaming','Science']])for(const surprisePct of [0,50,100]){const h=new Set(),rng=seeded(4);for(let i=0;i<200;i++)assert.notEqual(T.planSearch({interests,surprisePct,taste},h,rng).topic,topic);}
});
test('favourite creators rise, but never fill a feed',()=>{
  const p=P.change(none,{kind:'favourite',value:true,item:{channel:'Fav'}},NOW),count=(t,many)=>{const random=pool(1,80,i=>(many?i>=20&&i<60:i===30)?{channel:'Fav'}:{});let n=0;for(let seed=1;seed<21;seed++)n+=E.mix({random},{...only,taste:t},new Set(),new Set(),seeded(seed)).items.filter(x=>x.channel==='Fav').length;return n/20;};
  const fan=P.taste(p,NOW);assert(count(null)<0.5,'without '+count(null));assert(count(fan)>0.9,'with '+count(fan));assert(count(fan,true)<=2,'many '+count(fan,true));
});

test('memory keeps days, counts and limits, and expires',()=>{
  let m=P.cleanMemory();for(let i=0;i<3;i++)m=P.addShown(m,[id(1),id(1),'bad'],NOW);assert.deepEqual(m.shown,[[id(1),Math.floor(NOW/DAY),3]]);
  m=P.addShown(m,Array.from({length:P.LIMITS.shown},(_,i)=>id(i+10)),NOW);assert.equal(m.shown.length,P.LIMITS.shown);assert(!m.shown.some(x=>x[0]===id(1)));
  assert.equal(P.cleanMemory(m,NOW+P.RETENTION_DAYS.shown*DAY).shown.length,0);
  const seen=P.addShown(P.cleanMemory(),[id(1)],NOW);assert(P.shownWithin(seen,7,NOW+6*DAY).has(id(1)));assert(!P.shownWithin(seen,7,NOW+7*DAY).has(id(1)));assert.equal(P.shownWithin(seen,0,NOW).size,0);
});
test('unseen videos come first, then the ones shown longest ago',()=>{
  const random=pool(1,30).map(x=>({...x,rank:0})),day=Math.floor(NOW/DAY),memory=P.cleanMemory({shown:random.slice(8).map((x,i)=>[x.id,day-(i<11?28:1),1])},NOW),recent=P.shownWithin(memory,30,NOW);
  const {items}=E.mix({random},{...only,total:16},new Set(),recent,seeded(2)),ids=new Set(items.map(x=>x.id));
  assert(random.slice(0,8).every(x=>ids.has(x.id)));assert(items.filter(x=>recent.has(x.id)).every(x=>memory.shown.find(y=>y[0]===x.id)[1]===day-28));
  assert.equal(E.mix({random},{...only,total:16},new Set(),recent,seeded(2),{allowRecent:false}).items.length,8);
});

test('liked topics are searched more, without taking over; exploration and adjacent topics remain',()=>{
  let p=none;for(let i=0;i<12;i++)p=rate(p,v(i,{topic:'Gaming/RPGs'}),1);const taste=P.taste(p,NOW);
  const plan=(more,n=1000)=>{const h=new Set(),rng=seeded(7);return Array.from({length:n},()=>T.planSearch({taste,...more},h,rng));};
  const share=(list,f)=>list.filter(f).length/list.length,rpg=x=>x.topic==='Gaming/RPGs';
  const learned=plan({});assert(share(learned,rpg)>0.1&&share(learned,rpg)<0.3,'RPG share '+share(learned,rpg));assert(share(learned,x=>x.reason==='adjacent')>0.05);assert(new Set(learned.map(x=>x.category)).size>=12);
  assert(new Set(learned.filter(rpg).map(x=>x.query)).size>=10,'liked topics are searched in different ways');
  for(let i=3;i<learned.length;i++)if(learned[i].reason==='liked')assert(!learned.slice(i-3,i).some(rpg),'a liked topic rests between searches');
  const mixed=plan({interests:['Science']});assert(share(mixed,x=>x.interest==='Science')>0.5);assert(share(mixed,x=>!x.interest&&x.reason!=='liked')>0.12);
  assert.equal(share(plan({surprisePct:100}),x=>x.reason==='liked'),0);assert(plan({interests:['Cooking'],surprisePct:0}).every(x=>x.category==='Cooking'||x.reason==='liked'));
  const gone=P.taste(rate(none,v(1,{topic:'Cars/Reviews'}),1),NOW);assert(Array.from({length:200},()=>T.planSearch({taste:gone},new Set())).every(x=>x.category!=='Cars'),'removed custom categories are not searched');
});
test('disliked topics are searched less but the interest still works',()=>{
  let p=none;for(let i=0;i<4;i++)p=rate(p,v(i,{topic:'Gaming/RPGs'}),-1);const taste=P.taste(p,NOW),count=t=>{const h=new Set(),rng=seeded(3);return Array.from({length:500},()=>T.planSearch({interests:['Gaming'],surprisePct:0,taste:t},h,rng)).filter(x=>x.topic==='Gaming/RPGs').length;};
  assert(count(taste)<count(null)*0.6);
});
const refuse=(...names)=>P.taste(names.flatMap(c=>T.subtopics(c).map(t=>c+'/'+t.name)).reduce((p,topic)=>P.change(p,{kind:'topic',topic,value:0},NOW),none),NOW);
test('a fully blocked interest is never searched: another interest is used, or nothing',()=>{
  const taste=refuse('Gaming'),run=(more,n=300)=>{const h=new Set(),rng=seeded(5);return Array.from({length:n},()=>T.planSearch({taste,surprisePct:0,...more},h,rng));};
  assert(run({interests:['Gaming','Science']}).every(x=>x.category==='Science'&&x.interest==='Science'));
  assert(run({interests:['Gaming']}).every(x=>x===null),'no query rather than a blocked one');
  const h=new Set(['kept']);assert.equal(T.planSearch({interests:['Gaming'],surprisePct:0,taste},h),null);assert.deepEqual([...h],['kept'],'nothing is recorded as searched');
  // Unexpected searches stay possible, but never inside the blocked interest.
  const some=run({interests:['Gaming'],surprisePct:50}).filter(Boolean);assert(some.length>100);assert(some.every(x=>x.category!=='Gaming'));assert(run({interests:[],surprisePct:20}).every(x=>x&&x.category!=='Gaming'));
  const all=refuse(...T.CATEGORIES,T.BROAD);for(const surprisePct of [0,50,100])for(const interests of [[],['Science']])assert.equal(T.planSearch({interests,surprisePct,taste:all},new Set()),null);
});

// A month of daily use against a stand-in catalogue where each search has 60 fixed videos.
async function month(prefsFor,{memoryDays=30,surprisePct=20}={}){
  const rng=seeded(11),real=Math.random;Math.random=rng;
  try{
    let prefs=none,memory=P.cleanMemory(),requests=0;const feeds=[];
    for(let day=0;day<30;day++){
      const now=NOW+day*DAY,s=E.settings({...full,memoryDays,surprisePct}),taste=P.taste(prefs,now),seen=P.shownWithin(memory,memoryDays,now);Object.assign(s,{taste});
      const hash=q=>{let h=7;for(const c of q)h=(h*31+c.charCodeAt(0))%90000;return 1e6+h*100;},history=new Set();
      const read=async path=>{requests++;if(path.includes('subs'))return pool(5e5+day*20,160,i=>({channel:'sub '+i%30}));const q=decodeURIComponent(path.split('=')[1]);return pool(hash(q),20,i=>({title:q+' '+WORDS[i]+' '+hash(q)%977}));};
      const deps={cache:new Map(),recent:new Map(),seen,seedHistory:new Set(),likedSeeds:new Set(),signal:new AbortController().signal,metrics:{cacheHits:0},limited:()=>false,read,readRelated:async x=>{requests++;return pool(hash('rel'+x),20,()=>({title:'related '+x+' '+rng()}));},nextSearch:()=>T.planSearch(s,history,rng)};
      const {out}=await E.acquireSources(s,deps),{items}=E.mix(out,s,new Set(),seen,rng);
      memory=P.addShown(memory,items.map(x=>x.id),now);feeds.push(items);prefs=prefsFor(prefs,items,now);
    }
    const ids=feeds.flat().map(x=>x.id),disc=feeds.map(f=>f.filter(x=>x.src==='random'));
    return {requests:requests/30,repeat:1-new Set(ids).size/ids.length,topics:new Set(disc.flat().map(x=>x.topic)).size,feeds,disc,full:feeds.every(f=>f.length===24)};
  }finally{Math.random=real;}
}
test('a month of liking one topic raises it without narrowing the feed, and costs no extra requests',async()=>{
  const plain=await month(p=>p),forgetful=await month(p=>p,{memoryDays:0});
  const fan=await month((p,items,now)=>{if(P.isEmpty(p))p=P.change(p,{kind:'topic',topic:'Science/Astronomy',value:1,at:now},now);for(const x of items.filter(x=>x.topic==='Science/Astronomy').slice(0,2))p=P.change(p,{kind:'rate',value:1,item:x,at:now},now);return p;});
  for(const r of [plain,fan])assert(r.full);
  const space=r=>r.disc.flat().filter(x=>x.topic==='Science/Astronomy').length/r.disc.flat().length;
  assert(space(fan)>space(plain)+0.03,'liked topic '+space(fan)+' against '+space(plain));assert(space(fan)<0.35);
  assert(fan.topics>plain.topics*0.6,'different topics '+fan.topics+' of '+plain.topics);assert(fan.requests<=plain.requests*1.1);assert(plain.requests<=forgetful.requests*1.1);assert(plain.repeat<=forgetful.repeat);
});

test('channels are blocked by ID when known, and by name otherwise',()=>{
  const s=E.settings({...full,blockedChannels:['News','Plain'],blockedChannelIds:[{id:uc('a'),name:'News'},{id:'bad',name:'x'}]}),blocked=E.blockFilter(s);assert.equal(s.blockedChannelIds.length,1);
  assert(blocked(v(1,{channel:'News',channelId:uc('a')})));assert(blocked(v(1,{channel:'News, renamed',channelId:uc('a')})));assert(blocked(v(1,{channel:'news'})),'no ID: the name decides');
  assert(!blocked(v(1,{channel:'News',channelId:uc('b')})),'another channel with the same name');assert(blocked(v(1,{channel:'Plain',channelId:uc('c')})),'blocked before IDs were kept');
});
test('related pages can start from a liked video, never from a blocked one',async()=>{
  const p=rate(rate(none,v(900,{title:'Liked one',channel:'ok'}),1),v(901,{title:'Liked two',channel:'bad'}),1),s={...E.settings({...full,subsPct:0,similarPct:100,randomPct:0,blockedChannels:['bad']}),taste:P.taste(p,NOW)},real=Math.random;
  const run=async(subs,luck,likedSeeds=new Set())=>{const seeds=[];Math.random=()=>luck;try{const {out}=await E.acquireSources(s,{cache:new Map(),recent:new Map(),seedHistory:new Set(),likedSeeds,signal:new AbortController().signal,metrics:{cacheHits:0},limited:()=>false,read:async()=>subs,readRelated:async x=>{seeds.push(x);return pool(Number(x)*1000,20);},nextSearch:()=>({})});return {seeds,out};}finally{Math.random=real;}};
  const a=await run(pool(1,40),0.1);assert.deepEqual(a.seeds,[id(900)]);assert(a.out.similar.every(x=>x.why==='Because you liked “Liked one”'));assert(!(await run(pool(1,40),0.9)).seeds.includes(id(900)),'not every time');
  assert.deepEqual((await run([],0.9)).seeds[0],id(900),'works without subscriptions');assert(!(await run(pool(1,40),0.1,new Set([id(900)]))).seeds.includes(id(900)),'not reused');
  assert.deepEqual(E.cleanState({likedSeeds:[id(900),'bad']}).likedSeeds,[id(900)]);
});
test('a shared placeholder picture does not identify an account',()=>{assert.equal(E.avatarHint('https://yt3.ggpht.com/a/default-user=s88-c'),'');assert(E.avatarHint('https://yt3.ggpht.com/a/real=s88-c'));});
