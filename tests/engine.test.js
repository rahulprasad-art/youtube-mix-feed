const test=require('node:test');const assert=require('node:assert/strict');const E=require('../extension/engine');
const v=(i,channel='c'+i)=>({id:String(i).padStart(11,'0'),title:'Video '+i,channel});
const pool=(start,n)=>Array.from({length:n},(_,i)=>v(start+i));
const src={subs:pool(1,50),similar:pool(100,50),random:pool(200,50),history:[]};
const base=E.DEFAULTS;
test('default quota is exact',()=>assert.deepEqual(E.quotas(E.weights(base),24),{subs:10,similar:8,random:6}));
test('relative weights and rounding for all slider totals',()=>{for(let n=8;n<=48;n++)for(const w of [{subs:1,similar:1,random:1},{subs:90,similar:0,random:1},{subs:0,similar:1,random:0}]){const q=E.quotas(w,n);assert.equal(Object.values(q).reduce((a,b)=>a+b),n);for(const k of E.KEYS)if(!w[k])assert.equal(q[k],0);}});
test('all zero yields no items',()=>assert.equal(E.mix(src,{...base,subsPct:0,similarPct:0,randomPct:0}).items.length,0));
test('mix meets quotas, no duplicates',()=>{const r=E.mix(src,base);assert.deepEqual(r.counts,r.target);assert.equal(new Set(r.items.map(x=>x.id)).size,24);});
test('disabled source never used when enabled source runs out',()=>{const r=E.mix({...src,subs:[v(1)]},{...base,similarPct:0,randomPct:0});assert.equal(r.items.length,1);assert.equal(r.counts.subs,1);});
test('shortfalls redistributed',()=>{const r=E.mix({...src,subs:[v(1)]},base);assert.equal(r.items.length,24);assert.equal(r.counts.subs,1);});
test('cross-source duplicates and watched or excluded videos never appear twice',()=>{const r=E.mix({subs:pool(1,50),similar:pool(1,100),random:pool(1,150),history:[v(1)]},base,new Set([v(2).id]));const ids=r.items.map(x=>x.id);assert.equal(new Set(ids).size,24);assert(!ids.includes(v(1).id));assert(!ids.includes(v(2).id));});
test('recent items deprioritized if enough fresh videos',()=>{const recent=new Set(pool(1,10).map(x=>x.id));const r=E.mix(src,base,new Set(),recent);assert(r.items.every(x=>!recent.has(x.id)));});
test('recent items reused if needed',()=>{const r=E.mix({subs:[v(1)],similar:[],random:[],history:[]},base,new Set(),new Set([v(1).id]));assert.equal(r.items.length,1);});
test('invalid IDs ignored',()=>assert.equal(E.mix({subs:[{id:'bad',title:'bad'}]},base).items.length,0));
test('settings normalized',()=>{const s=E.settings({total:999,subsPct:-5,randomPct:'bad',enabled:'true'});assert.equal(s.total,48);assert.equal(s.subsPct,0);assert.equal(s.randomPct,25);assert.equal(s.enabled,false);});
test('parser handles braces and quotes inside JSON strings',()=>{const obj={a:{b:'} { \\" test'}};assert.deepEqual(E.initialData(`<script>var ytInitialData = ${JSON.stringify(obj)}; other();</script>`),obj);});
test('parser handles window assignments and missing data',()=>{assert.deepEqual(E.initialData('window["ytInitialData"] = {"a":1};'),{a:1});assert.throws(()=>E.initialData('consent screen'));});
test('subscription picks stay in newest band if enough recent uploads',()=>{const r=E.mix(src,{...base,total:8,subsPct:100,similarPct:0,randomPct:0},new Set(),new Set(),()=>0.5);assert(r.items.every(x=>Number(x.id)<=10));});
test('fresh alternate sources beat repeated videos even if quotas are missed',()=>{const s={...base,total:8,subsPct:50,similarPct:50,randomPct:0};const r=E.mix({subs:pool(1,4),similar:pool(100,20)},s,new Set(),new Set(pool(1,4).map(x=>x.id)));assert.equal(r.counts.similar,8);assert.equal(r.counts.subs,0);});
test('strict fresh mode allows a partial result',()=>{const r=E.mix({subs:[v(1)]},{...base,subsPct:100,similarPct:0,randomPct:0},new Set(),new Set([v(1).id]),Math.random,{allowRecent:false});assert.equal(r.items.length,0);});
test('new lockup duration badge extracted without matching unrelated metadata',()=>{assert.equal(E.thumbnailDuration({thumbnail:{badges:[{thumbnailBadgeViewModel:{text:' 1:02:03 '}}]},text:'9:59'}),'1:02:03');assert.equal(E.thumbnailDuration({thumbnail:{text:'3:22'},badge:{text:'99:99'}}),'');assert.equal(E.thumbnailDuration({badge:{text:{content:'LIVE'}}}),'LIVE');});
test('cache TTL and short empty TTL',()=>{const now=1000000;assert(E.cacheFresh({time:now-E.TTL+1,items:[v(1)]},now));assert(!E.cacheFresh({time:now-E.TTL,items:[v(1)]},now));assert(E.cacheFresh({time:now-E.EMPTY_TTL+1,items:[]},now));assert(!E.cacheFresh({time:now-E.EMPTY_TTL,items:[]},now));});
test('session state prunes expired cache and recent IDs and strips raw history metadata',()=>{const now=5000000;const state=E.cleanState({cache:{subs:{time:now-E.TTL,items:[v(1)]},history:{time:now-1,items:[v(2)]}},recent:[[v(1).id,now-E.RECENT_TTL],[v(2).id,now-1]],seeds:[v(2).id,v(3).id]},now,true);assert.equal(state.cache.subs,undefined);assert.deepEqual(state.cache.history.items,[{id:v(2).id}]);assert.deepEqual(state.recent,[[v(2).id,now-1]]);assert.deepEqual(state.seeds,[v(2).id]);assert.equal(E.cleanState(state,now,false).cache.history,undefined);});
test('session snapshot has bounded pools and recent IDs',()=>{const now=5000000;const state=E.cleanState({cache:{subs:{time:now,items:pool(1,200)}},recent:pool(1,600).map(x=>[x.id,now])},now);assert.equal(state.cache.subs.items.length,160);assert.equal(state.recent.length,500);});

const viewFixture=(now=Date.now(),items=pool(1,24).map(v=>({...v,src:'subs'})))=>({id:'view-a',key:E.viewKey(base),time:now,items,position:{anchor:items[0]?.id,offset:-25,y:100}});
test('view preserves exact order, source labels and anchor',()=>{const now=5000000,raw=viewFixture(now,[{...v(3),src:'similar'},{...v(1),src:'random'}]);assert.deepEqual(E.cleanView(raw,now).items.map(v=>[v.id,v.src]),raw.items.map(v=>[v.id,v.src]));assert.deepEqual(E.cleanView(raw,now).position,raw.position);});
test('view expires independently of candidate pools',()=>{const now=5000000;assert(E.cleanView(viewFixture(now-E.TTL-1),now));assert.equal(E.cleanView(viewFixture(now-E.VIEW_TTL),now),null);});
test('view sanitizes duplicates, invalid categories, fields and size',()=>{const now=5000000,items=[{...v(1),src:'subs',extra:'private'},{...v(1),src:'random'},{...v(2),src:'invalid'},...pool(3,300).map(v=>({...v,src:'random'}))];const result=E.cleanView(viewFixture(now,items),now);assert.equal(result.items.length,E.MAX_VIEW);assert.equal(new Set(result.items.map(x=>x.id)).size,E.MAX_VIEW);assert.equal(result.items[0].extra,undefined);});
test('view key changes on source/history settings but not original feed visibility',()=>{const now=Date.now(),view=E.cleanView(viewFixture(now),now),s={...base,enabled:true};assert(E.viewMatches(view,s,now));assert(E.viewMatches(view,{...s,hideOriginal:true},now));assert(!E.viewMatches(view,{...s,total:32},now));assert(!E.viewMatches(view,{...s,useHistory:true},now));assert(!E.viewMatches(view,{...s,enabled:false},now));});
test('avatar hint uses only known HTTPS avatar paths and ignores resize suffix',()=>{assert.equal(E.avatarHint('https://yt3.ggpht.com/a-/abc=s88-c-k-c0x00ffffff-no-rj'),'https://yt3.ggpht.com/a-/abc');assert.equal(E.avatarHint('https://lh3.googleusercontent.com/a/abc=s64?foo=bar'),'https://lh3.googleusercontent.com/a/abc');assert.equal(E.avatarHint('https://example.com/a/abc'),'');assert.equal(E.avatarHint('https://yt3.ggpht.com/default.jpg'),'');assert.equal(E.avatarHint('http://yt3.ggpht.com/a/abc'),'');});

test('custom categories are trimmed, unique and bounded',()=>{
  assert.deepEqual(E.customCategories(['  Classic   cars ','classic CARS','music','All','Discovery','',null,7,'x'.repeat(41),'bad\u0000label','y'.repeat(40)]),['Classic cars','y'.repeat(40)]);
  assert.equal(E.customCategories(Array.from({length:12},(_,i)=>'Topic '+i)).length,E.MAX_CUSTOM);assert.equal(E.MAX_CUSTOM,8);
  assert.deepEqual(E.customCategories('Cars'),[]);
});
test('category settings use discovery only and unknown names fall back to All',()=>{
  const raw={subsPct:50,similarPct:30,randomPct:20,customCategories:['Cars']};
  for(const name of ['Discovery','Gaming','Cars']){const s=E.categorySettings(raw,name);assert.equal(s.category,name);assert.deepEqual(E.weights(s),{subs:0,similar:0,random:100});}
  const all=E.categorySettings(raw,'Removed');assert.equal(all.category,'All');assert.deepEqual(E.weights(all),{subs:50,similar:30,random:20});
});
test('categories keep separate discovery pools but share the other sources',()=>{
  const cache=new Map(),gaming=E.scopedCache(cache,E.categorySettings({},'Gaming')),science=E.scopedCache(cache,E.categorySettings({},'Science'));
  gaming.set('random','games');gaming.set('subs','shared');
  assert.equal(gaming.get('random'),'games');assert.equal(science.get('random'),undefined);assert.equal(science.get('subs'),'shared');assert.equal(cache.has('random'),false);
});
test('saved state keeps only the eight newest category pools',()=>{
  const now=1e9,names=E.BUILTIN_CATEGORIES.slice(0,10),scope=n=>E.discoveryScope(E.categorySettings({},n)),cache={};
  names.forEach((n,i)=>{cache[scope(n)]={time:now-1000*(i+1),items:[{id:String(i).padStart(11,'0'),title:n}]};});
  assert.deepEqual(Object.keys(E.cleanState({cache},now).cache).sort(),names.slice(0,8).map(scope).sort());
});
test('discovery topics follow interests and the unexpected setting',()=>{
  const broad=['broad one','broad two'];
  const pick=(surprisePct,category='All')=>{const s=E.categorySettings({interests:['Cars'],customCategories:['Cars'],surprisePct},category),history=new Set();return Array.from({length:30},()=>E.discoveryTopic(s,broad,history));};
  assert(pick(0).every(t=>t.startsWith('Cars')));
  assert(pick(100).every(t=>broad.includes(t)));
  assert(pick(100,'Cars').every(t=>t.startsWith('Cars')));
  assert(pick(0,'Discovery').every(t=>broad.includes(t)));
});
test('music filter accepts recognizable songs and rejects filler',()=>{
  for(const v of [{title:'Artist - Song (Official Music Video)',duration:'3:40'},{title:'Song (Official Audio)'},{title:'Song',channel:'Artist - Topic'},{title:'Song',channel:'ArtistVEVO'},{title:'Song (Official Audio)',duration:'20:00'}])assert.equal(E.isSong(v),true,v.title);
  for(const v of [{title:'Song'},{title:''},{title:'Official Music Video reaction'},{title:'Best songs compilation (Official Audio)'},{title:'Song (Official Audio)',duration:'20:01'},{title:'Song (Official Audio)',duration:'1:00:00'}])assert.equal(E.isSong(v),false,v.title);
});

test('block lists are cleaned and bounded',()=>{
  const s=E.settings({blockedChannels:[' Some  Channel ','some channel',null,''],blockedWords:['x'.repeat(61),'prank'],hiddenVideos:[{id:'bad'},{...v(1),extra:1},v(1)]});
  assert.deepEqual(s.blockedChannels,['Some Channel']);assert.deepEqual(s.blockedWords,['prank']);assert.deepEqual(s.hiddenVideos,[{id:v(1).id,title:'Video 1'}]);
  const many=E.settings({hiddenVideos:pool(1,E.MAX_HIDDEN+5)}).hiddenVideos;assert.equal(many.length,E.MAX_HIDDEN);assert.equal(many.at(-1).id,v(E.MAX_HIDDEN+5).id);
});
test('blocked words match whole words, any case and special characters literally',()=>{
  const hit=(word,title)=>E.blockFilter(E.settings({blockedWords:[word]}))({id:v(1).id,title});
  assert(hit('art','Modern ART today'));assert(!hit('art','Party time'));assert(hit('gone wrong','Prank (gone  wrong)'));
  assert(hit('c++','Learn C++ now'));assert(!hit('a.c','abc'));assert(!hit('caf','café tour'));assert(hit('猫','かわいい猫の動画'));
});
test('blocked videos never appear from any source, even when the feed runs short',()=>{
  const s={...base,hiddenVideos:[v(1)],blockedChannels:['C2'],blockedWords:['video 3']};
  const r=E.mix({subs:pool(1,4),similar:pool(1,4),random:pool(1,4),history:[]},s);assert.deepEqual(r.items.map(x=>x.id),[v(4).id]);
  assert.equal(E.needsMore({subs:[],similar:[],random:pool(1,3),history:[]},E.settings({...s,total:8}),'random'),true);
});
test('length filter bounds are inclusive, drop livestreams and keep unknown lengths',()=>{
  const ok=(duration,raw)=>E.allowFilter(E.settings(raw))({...v(1),duration}),range={minMinutes:5,maxMinutes:10};
  assert(ok('5:00',range));assert(ok('10:00',range));assert(!ok('4:59',range));assert(!ok('10:01',range));assert(!ok('1:00:00',range));
  assert(!ok('LIVE',range));assert(ok('',range));assert(ok('LIVE',{}));
  assert.equal(E.settings({minMinutes:20,maxMinutes:10}).maxMinutes,0);
});
test('length limits are part of the saved feed key; default keys are unchanged',()=>{
  assert.equal(E.viewKey(base),'40:35:25:24:0');const s=E.categorySettings({...base,enabled:true,minMinutes:5},'Gaming'),now=Date.now();
  const view=E.cleanView({id:'x',key:E.viewKey(s),time:now,items:[{...v(1),src:'random'}]},now);
  assert(E.viewMatches(view,s,now));assert(!E.viewMatches(view,{...s,minMinutes:10},now));
});
test('opened videos are skipped by default, optional, validated and bounded',()=>{
  const r=raw=>E.mix({subs:[v(1),v(2)],similar:[],random:[],history:[]},{...base,openedVideos:[v(1).id],...raw}).items.map(x=>x.id).sort();
  assert.deepEqual(r(),[v(2).id]);assert.deepEqual(r({skipOpened:false}),[v(1).id,v(2).id]);
  const many=E.settings({openedVideos:['bad',...pool(1,E.MAX_OPENED+3).map(x=>x.id)]}).openedVideos;assert.equal(many.length,E.MAX_OPENED);assert.equal(many.at(-1),v(E.MAX_OPENED+3).id);
  assert.equal(E.blockFilter(E.settings({openedVideos:[v(1).id]}))(v(1)),false);
});
test('More like this needs only related videos and keeps its own pool',()=>{
  const s=E.categorySettings({...base,customCategories:['like:'+v(9).id]},'like:'+v(9).id);
  assert.deepEqual(E.weights(s),{subs:0,similar:100,random:0});assert.deepEqual(E.neededSources(s),['similar']);assert.deepEqual(s.customCategories,[]);
  const cache=new Map();E.scopedCache(cache,s).set('similar',{time:5,items:[v(1)]});assert.equal(cache.has('similar'),false);
  assert.equal(Object.keys(E.cleanState({cache:Object.fromEntries(cache)},6).cache).length,1);
  assert.equal(E.categorySettings(base,'like:bad').category,'All');
});
test('More like this widens through related videos without showing the original',async()=>{
  const s=E.categorySettings({...base,total:24},'like:'+v(9).id),visited=[];
  const {out}=await E.acquireSources(s,{cache:E.scopedCache(new Map(),s),recent:new Map(),seedHistory:new Set(),signal:new AbortController().signal,metrics:{cacheHits:0},read:()=>assert.fail('no other source'),readRelated:async id=>{visited.push(id);return [v(9),...pool(visited.length*20,10)];},discoveryQueries:()=>[],limited:()=>false});
  assert.equal(visited[0],v(9).id);assert(visited.length>1);assert(!out.similar.some(x=>x.id===v(9).id));assert.match(out.similar.at(-1).why+out.similar[0].why,/Because of “Video \d+”/);
});
test('channel IDs come only from valid channel links',()=>{
  const id='UC'+'a'.repeat(22);
  assert.equal(E.findChannelId({runs:[{navigationEndpoint:{browseEndpoint:{browseId:id}}}]}),id);assert.equal(E.findChannelId({browseEndpoint:{browseId:'FEhistory'}}),'');assert.equal(E.channelId('UC"><script>'),'');
});
test('searches are traced back to the interest that caused them',()=>{
  const s=E.settings({interests:['Science','Cars'],customCategories:['Cars']});
  assert.equal(E.queryInterest(s,'astronomy explained'),'Science');assert.equal(E.queryInterest(s,'Cars documentary'),'Cars');assert.equal(E.queryInterest(s,'bonsai'),'');
});

test('a large discovery quota requests its pages together and keeps both',async()=>{
  const s=E.categorySettings(base,'Gaming'),waiting=[];let n=0;
  const done=E.acquireSources(s,{cache:E.scopedCache(new Map(),s),recent:new Map(),seedHistory:new Set(),signal:new AbortController().signal,metrics:{cacheHits:0},read:()=>new Promise(r=>{const start=++n*100;waiting.push(()=>r(pool(start,20)));}),readRelated:()=>assert.fail('not needed'),discoveryQueries:()=>['q'],limited:()=>false});
  await new Promise(r=>setTimeout(r,5));assert.equal(waiting.length,2);waiting[1]();await new Promise(r=>setTimeout(r,5));waiting[0]();
  const {out}=await done;assert.equal(n,2);assert.equal(out.random.length,40);
});
