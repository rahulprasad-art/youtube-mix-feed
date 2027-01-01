/* Pure feed selection helpers; shared by content script and tests. */
(() => {
  'use strict';
  const DEFAULTS = Object.freeze({enabled:false, total:24, subsPct:40, similarPct:35, randomPct:25, hideOriginal:false, useHistory:false, interests:[], customCategories:[], surprisePct:20, hiddenVideos:[], blockedChannels:[], blockedWords:[], minMinutes:0, maxMinutes:0, skipOpened:true, openedVideos:[], hideOffered:false});
  const KEYS = ['subs','similar','random'];
  const clamp = (v, min, max, fallback) => Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : fallback;
  function settings(raw = {}) {
    const s = {...DEFAULTS, ...raw};
    for (const k of ['subsPct','similarPct','randomPct']) s[k] = clamp(s[k],0,100,DEFAULTS[k]);
    s.total = clamp(s.total,8,48,24);
    for (const k of ['enabled','hideOriginal','useHistory','skipOpened','hideOffered']) s[k] = s[k] === true;
    s.customCategories=customCategories(s.customCategories);
    const allowed=[...BUILTIN_CATEGORIES,...s.customCategories];
    s.interests=allowed.filter(k=>Array.isArray(s.interests)&&s.interests.includes(k));
    s.surprisePct=clamp(s.surprisePct,0,100,20);
    s.category=categoryName(s,s.category);
    s.hiddenVideos=cleanHidden(s.hiddenVideos);
    s.openedVideos=cleanOpened(s.openedVideos);
    s.blockedChannels=cleanNames(s.blockedChannels,MAX_CHANNELS,200);
    s.blockedWords=cleanNames(s.blockedWords,MAX_WORDS,60);
    s.minMinutes=clamp(s.minMinutes,0,600,0);s.maxMinutes=clamp(s.maxMinutes,0,600,0);
    if(s.maxMinutes&&s.maxMinutes<=s.minMinutes)s.maxMinutes=0;
    return s;
  }
  // User blocks. Hidden videos keep a title only so the popup can list them.
  const MAX_HIDDEN=1000, MAX_CHANNELS=500, MAX_WORDS=100;
  const BLOCK_KEYS=Object.freeze(['hiddenVideos','blockedChannels','blockedWords']);
  const fold=v=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  function cleanNames(raw,max,length){
    const seen=new Set(),out=[];
    for(const value of Array.isArray(raw)?raw:[]){
      const v=cleanLabel(value),key=fold(v);
      if(!key||v.length>length||seen.has(key))continue;
      seen.add(key);out.push(v);if(out.length===max)break;
    }
    return out;
  }
  function cleanHidden(raw){
    const byId=new Map();
    for(const v of Array.isArray(raw)?raw:[])if(validId(v?.id)){byId.delete(v.id);byId.set(v.id,{id:v.id,title:typeof v.title==='string'?v.title.slice(0,120):''});}
    return [...byId.values()].slice(-MAX_HIDDEN);
  }
  // IDs only, oldest first, of videos opened from Mix Feed.
  const MAX_OPENED=2000;
  const cleanOpened=raw=>[...new Set((Array.isArray(raw)?raw:[]).filter(validId))].slice(-MAX_OPENED);
  // Whole words or phrases, so "art" does not block "party". Scripts written
  // without spaces between words match anywhere in the title.
  const UNSPACED='\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}';
  function wordPattern(word){
    const w=fold(word),escaped=w.replace(/[\\^$.*+?()[\]{}|]/g,'\\$&'),edge='[\\p{L}\\p{N}\\p{M}]';
    const spaced=new RegExp('^[\\p{L}\\p{N}\\p{M}]$','u'),unspaced=new RegExp('['+UNSPACED+']','u');
    const bound=c=>spaced.test(c)&&!unspaced.test(c),chars=[...w];
    return new RegExp((bound(chars[0])?'(?<!'+edge+')':'')+escaped+(bound(chars.at(-1))?'(?!'+edge+')':''),'u');
  }
  // True when the user has hidden this video, its channel or a word in its title.
  function blockFilter(s){
    const ids=new Set((s.hiddenVideos||[]).map(v=>v.id)),channels=new Set((s.blockedChannels||[]).map(fold)),words=(s.blockedWords||[]).map(wordPattern);
    return v=>ids.has(v.id)||channels.size>0&&!!v.channel&&channels.has(fold(v.channel))||words.length>0&&words.some(w=>w.test(fold(v.title)));
  }
  function durationSeconds(duration){
    const parts=String(duration||'').split(':');
    return parts.length>=2&&parts.every(x=>/^\d+$/.test(x))?parts.reduce((n,x)=>n*60+Number(x),0):null;
  }
  // Livestreams have no length, so a length limit hides them. Videos whose
  // length is unknown stay: a YouTube format change must not empty the feed.
  function allowFilter(s){
    const opened=new Set(s.skipOpened?s.openedVideos:[]);
    const blocked=blockFilter(s),min=(s.minMinutes||0)*60,max=(s.maxMinutes||0)*60;
    return v=>{
      if(blocked(v)||opened.has(v.id))return false;
      if(!min&&!max)return true;
      if(/^live$/i.test(v.duration||''))return false;
      const length=durationSeconds(v.duration);
      return length===null||length>=min&&(!max||length<=max);
    };
  }
  const CATEGORY_TOPICS = Object.freeze({
    Music:['indie pop official music video','alternative rock official music video','hip hop official audio','soul music official audio','electronic music official audio','acoustic song official music video','jazz song official audio','R&B official music video','world music official music video','independent artist lyric video','classical music official audio','folk song official music video','live acoustic song official video','pop official lyric video'],
    Gaming:['indie game review','RPG games','retro gaming','game design','gaming documentary','strategy games','speedrun','game development','hidden game gems','cozy games'],
    Technology:['open source software','computer hardware','robotics','software engineering','electronics repair','artificial intelligence','cybersecurity','mechanical keyboards','engineering','computer science'],
    Science:['astronomy','physics explained','marine biology','geology','science experiment','space exploration','chemistry','scientific discoveries','ecology','mathematics'],
    Movies:['film analysis','cinematography','film editing','movie retrospective','short film','animation filmmaking','behind the scenes cinema','independent cinema'],
    Sports:['sports analysis','athlete interview','sports documentary','football tactics','basketball analysis','tennis technique','cycling racing','Olympic sports'],
    Travel:['travel documentary','train journey','mountain hiking','local culture travel','hidden destinations','street food travel','urban exploration','national parks'],
    History:['ancient civilizations','archaeology documentary','history mystery','medieval history','history of science','historical architecture','world history','historical artifacts'],
    Fitness:['strength training','exercise science','mobility training','bodyweight workout','running technique','fitness documentary','resistance training','sports nutrition'],
    Cooking:['home cooking','baking bread','street food','regional cuisine','cooking technique','vegetarian recipes','food science','traditional recipes'],
    Art:['pottery','street photography','calligraphy','watercolor painting','origami','illustration','art history','sculpture'],
    Finance:['economics explained','financial literacy','economic history','personal budgeting','business documentary','behavioral economics'],
  });
  const BUILTIN_CATEGORIES=Object.freeze(Object.keys(CATEGORY_TOPICS));
  const MAX_CUSTOM=8;
  const cleanLabel=v=>typeof v==='string'?v.trim().replace(/\s+/g,' '):'';
  function customCategories(raw){
    const seen=new Set(['all','discovery',...BUILTIN_CATEGORIES.map(x=>x.toLowerCase())]),out=[];
    for(const value of Array.isArray(raw)?raw:[]){const v=cleanLabel(value),key=v.toLowerCase();if(!v||likeSeed(v)||v.length>40||/[\u0000-\u001f\u007f]/.test(v)||seen.has(key))continue;seen.add(key);out.push(v);if(out.length===MAX_CUSTOM)break;}
    return out;
  }
  function categories(raw){return ['All','Discovery',...BUILTIN_CATEGORIES,...customCategories(raw.customCategories)];}
  // A "More like this" feed is a temporary category named after its video ID.
  function likeSeed(category){const id=typeof category==='string'&&category.startsWith('like:')?category.slice(5):'';return validId(id)?id:'';}
  function categoryName(raw,value){if(likeSeed(value))return value;return categories(raw).includes(value)?value:'All';}
  function categorySettings(raw,category='All'){
    const s=settings(raw);s.category=categoryName(s,category);
    if(likeSeed(s.category))Object.assign(s,{subsPct:0,similarPct:100,randomPct:0});
    else if(s.category!=='All')Object.assign(s,{subsPct:0,similarPct:0,randomPct:100});
    return s;
  }
  function discoveryScope(s){
    if(s.category&&s.category!=='All')return 'random:category:'+encodeURIComponent(JSON.stringify(s.category==='Music'?'Music:songs-v1':s.category));
    if(!s.interests?.length)return 'random';
    return 'random:mix:'+encodeURIComponent(JSON.stringify([[...s.interests].sort(),s.surprisePct,...(s.interests.includes('Music')?['songs-v1']:[])]));
  }
  // Discovery pools are scoped by category, and related videos by "More like this"
  // video. Everything else keeps its original per-tab cache.
  function scopedCache(cache,s){const seed=likeSeed(s.category),key=k=>k==='random'?discoveryScope(s):k==='similar'&&seed?'similar:like:'+seed:k;return {get:k=>cache.get(key(k)),set:(k,v)=>cache.set(key(k),v),delete:k=>cache.delete(key(k))};}
  const isRandomScope=k=>typeof k==='string'&&k.length<=8192&&/^(random:(category|mix):[^\s]+|similar:like:[A-Za-z0-9_-]{11})$/.test(k);
  // The interest a search came from, if any, for explaining a pick.
  function queryInterest(s,query){
    if((s.category||'All')!=='All')return '';
    return (s.interests||[]).find(k=>(Object.hasOwn(CATEGORY_TOPICS,k)?CATEGORY_TOPICS[k]:[k]).some(t=>query===t||query.startsWith(t+' ')))||'';
  }
  function discoveryTopic(s,broad,history,rng=Math.random){
    const category=s.category||'All';let choices;
    if(category!=='All'&&category!=='Discovery')choices=(Object.hasOwn(CATEGORY_TOPICS,category)?CATEGORY_TOPICS[category]:null)||[category,category+' documentary',category+' tutorial',category+' interview',category+' history',category+' creative process',category+' beginner guide',category+' explained'];
    else if(category==='All'&&s.interests.length&&rng()*100>=s.surprisePct){
      const interest=s.interests[Math.floor(rng()*s.interests.length)];choices=(Object.hasOwn(CATEGORY_TOPICS,interest)?CATEGORY_TOPICS[interest]:null)||[interest,interest+' documentary',interest+' tutorial',interest+' interview',interest+' explained'];
    }else{
      const selected=new Set(s.interests.flatMap(k=>(Object.hasOwn(CATEGORY_TOPICS,k)?CATEGORY_TOPICS[k]:null)||[k]));
      choices=category==='All'&&s.interests.length?broad.filter(t=>!selected.has(t)):broad;
      if(!choices.length)choices=broad;
    }
    const unused=choices.filter(t=>!history.has(t));
    if(!unused.length)for(const t of choices)history.delete(t);
    const pool=unused.length?unused:choices,topic=pool[Math.floor(rng()*pool.length)];
    history.add(topic);while(history.size>100)history.delete(history.values().next().value);
    return topic;
  }
  // Conservative, metadata-only song recognition. Search rankings alone are
  // not evidence that a result is a song. Prefer fewer cards over filler.
  const isMusicQuery=topic=>CATEGORY_TOPICS.Music.includes(topic);
  function isSong(v){
    const title=String(v?.title||'').normalize('NFKC').toLowerCase();
    const channel=String(v?.channel||'').normalize('NFKC').trim();
    if(!title)return false;
    if(/\b(?:reaction|reacts? to|review|explained|tutorial|lesson|music theory|behind the scenes|interview|podcast|documentary|breakdown|analysis|how to|making of|vlog|karaoke|instrumental backing track|type beat|full album|album stream|playlist|compilation|megamix|dj set|nonstop|hours? of|top \d+|best songs|greatest hits)\b/i.test(title))return false;
    if(/\b(?:live stream|livestream|full concert|full show|mix of)\b/i.test(title))return false;
    if(durationSeconds(v?.duration)>20*60)return false;
    return /\s[-–—]\s*topic$/i.test(channel)||/vevo$/i.test(channel)||/\b(?:official music video|official video|official audio|official lyric(?:s)? video|lyric(?:s)? video|music video|visualizer|visualiser|audio only|official visualizer)\b/i.test(title);
  }
  const weights = s => ({subs:s.subsPct, similar:s.similarPct, random:s.randomPct});
  function quotas(w, total) {
    const sum = KEYS.reduce((n,k)=>n+w[k],0);
    const out = Object.fromEntries(KEYS.map(k=>[k,sum ? Math.floor(total*w[k]/sum):0]));
    if (!sum) return out;
    const order = KEYS.filter(k=>w[k]>0).sort((a,b)=>(total*w[b]/sum-out[b])-(total*w[a]/sum-out[a]));
    const left=total-KEYS.reduce((n,k)=>n+out[k],0);
    for(let i=0;i<left;i++) out[order[i]]++;
    return out;
  }
  function shuffle(arr, rng=Math.random) {
    const a=[...arr];
    for(let i=a.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[a[i],a[j]]=[a[j],a[i]];}
    return a;
  }
  const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
  // Subscription pages are normally in newest-first order. Shuffle in small
  // bands rather than randomizing a whole week of uploads.
  function freshSubscriptions(list,rng=Math.random){
    const out=[];
    for(let i=0;i<list.length;i+=10)out.push(...shuffle(list.slice(i,i+10),rng));
    return out;
  }
  function mix(src, raw, excluded=new Set(), recent=new Set(), rng=Math.random, {allowRecent=true,locked=[],limit,channelSeed=[]}={}) {
    const s=settings(raw);if(Number.isInteger(limit)&&limit>0)s.total=Math.min(s.total,limit);
    const w=weights(s), target=quotas(w,s.total), allowed=allowFilter(s);
    const blocked=new Set([...excluded,...(src.history||[]).map(v=>v.id)]);
    const used=new Set(blocked), channels=new Map(), result=[], counts={subs:0,similar:0,random:0};
    for(const v of channelSeed)if(v.channel)channels.set(v.channel,(channels.get(v.channel)||0)+1);
    // Already displayed progressive cards are immutable; fill only the remaining quota.
    for(const v of locked){
      if(result.length>=s.total||!KEYS.includes(v.src)||!w[v.src]||!validId(v.id)||!v.title||used.has(v.id))continue;
      used.add(v.id);result.push(v);counts[v.src]++;
      if(v.channel)channels.set(v.channel,(channels.get(v.channel)||0)+1);
    }
    const subIds=new Set((src.subs||[]).map(v=>v.id));
    const similarIds=new Set((src.similar||[]).map(v=>v.id));
    const pools=Object.fromEntries(KEYS.map(k=>{
      const seen=new Set();
      const list=(src[k]||[]).filter(v=>{
        if(!validId(v.id)||!v.title||seen.has(v.id)||blocked.has(v.id)||!allowed(v))return false;
        if(k!=='subs' && w.subs>0 && subIds.has(v.id))return false;
        if(k==='random' && w.similar>0 && similarIds.has(v.id))return false;
        seen.add(v.id);return true;
      });
      return [k,k==='subs'?freshSubscriptions(list,rng):shuffle(list,rng)];
    }));
    function take(k, allowRecent, cap) {
      const p=pools[k];
      const i=p.findIndex(v=>!used.has(v.id)&&(allowRecent||!recent.has(v.id))&&(!v.channel||(channels.get(v.channel)||0)<cap));
      if(i<0)return false;
      const [v]=p.splice(i,1); used.add(v.id); counts[k]++;
      if(v.channel)channels.set(v.channel,(channels.get(v.channel)||0)+1);
      result.push({...v,src:k});return true;
    }
    // Exhaust fresh candidates (including alternate enabled sources) before
    // repeating recommendations. Quotas are targets, not a reason to repeat.
    for(const repeat of allowRecent?[false,true]:[false]) {
      for(const cap of [2,Infinity])
        for(const k of KEYS)while(result.length<s.total&&counts[k]<target[k]&&take(k,repeat,cap)){}
      for(const cap of [2,Infinity])while(result.length<s.total){
        const order=KEYS.filter(k=>w[k]>0).sort((a,b)=>counts[a]/w[a]-counts[b]/w[b]);
        if(!order.some(k=>take(k,repeat,cap)))break;
      }
    }
    return {items:shuffle(result,rng),counts,target};
  }
  // Reserve slots once; never replace a card the user can already see.
  function progressiveSlots(raw,rng=Math.random){
    const s=settings(raw),q=quotas(weights(s),s.total);
    return shuffle(KEYS.flatMap(k=>Array.from({length:q[k]},()=>({source:k,item:null}))),rng);
  }
  function placeSlots(slots,items,overflow=false){
    const used=new Set(slots.filter(x=>x.item).map(x=>x.item.id)),added=[];
    function pass(allowOverflow){
      for(const v of items){
        if(used.has(v.id))continue;
        let i=slots.findIndex(x=>!x.item&&x.source===v.src);
        if(i<0&&allowOverflow)i=slots.findIndex(x=>!x.item);
        if(i<0)continue;
        slots[i].item=v;used.add(v.id);added.push(i);
      }
    }
    pass(false);if(overflow)pass(true);return added;
  }
  function progressivePick(out,raw,key,slots,recent,rng=Math.random){
    const s=settings(raw);
    // With history on, show nothing until the watched-video filter is available.
    if(s.useHistory&&!out.history?.length||!KEYS.includes(key))return [];
    const count=slots.filter(x=>x.source===key&&!x.item).length;
    if(!count)return [];
    const locked=slots.map(x=>x.item).filter(Boolean);
    const blocked=new Set(locked.map(v=>v.id));
    const earlier=KEYS.slice(0,KEYS.indexOf(key));
    for(const k of earlier)if(weights(s)[k])for(const v of out[k]||[])blocked.add(v.id);
    // Reuse the normal channel cap, freshness ordering and history exclusion.
    const solo={...s,subsPct:key==='subs'?100:0,similarPct:key==='similar'?100:0,randomPct:key==='random'?100:0};
    return mix(out,solo,blocked,recent,rng,{allowRecent:false,limit:count,channelSeed:locked}).items;
  }
  // Coalesce identical requests only within the same cancellation/privacy scope.
  function createDeduper(){
    const scopes=new WeakMap();
    return (signal,key,fn)=>{
      if(signal.aborted)return Promise.reject(new Error('Cancelled'));
      let pending=scopes.get(signal);if(!pending){pending=new Map();scopes.set(signal,pending);}
      if(pending.has(key))return pending.get(key);
      const work=Promise.resolve().then(()=>{if(signal.aborted)throw new Error('Cancelled');return fn();});
      pending.set(key,work);
      const clear=()=>{if(pending.get(key)===work)pending.delete(key);};work.then(clear,clear);
      return work;
    };
  }
  function intervalUnion(intervals){
    const sorted=intervals.filter(([a,b])=>Number.isFinite(a)&&Number.isFinite(b)&&b>=a).sort((a,b)=>a[0]-b[0]);
    let total=0,end=-Infinity;
    for(const [a,b] of sorted){total+=Math.max(0,b-Math.max(a,end));end=Math.max(end,b);}
    return total;
  }
  const TTL=10*60*1000, EMPTY_TTL=60*1000, RECENT_TTL=60*60*1000;
  const STALE_TTL=30*60*1000;
  const VIEW_TTL=60*60*1000, MAX_VIEW=240;
  const viewKey=raw=>{const s=settings(raw);const base=[s.subsPct,s.similarPct,s.randomPct,s.total,s.useHistory?1:0].join(':')+(s.minMinutes||s.maxMinutes?`:${s.minMinutes}-${s.maxMinutes}`:'');const scope=discoveryScope(s);return scope==='random'?base:base+'|'+scope;};
  function cleanPosition(pos){
    const number=(x,max)=>Number.isFinite(x)?Math.max(-max,Math.min(max,x)):0;
    return {anchor:validId(pos?.anchor)?pos.anchor:'',offset:number(pos?.offset,10000),y:Math.max(0,number(pos?.y,10000000))};
  }
  const channelId=id=>typeof id==='string'&&/^UC[A-Za-z0-9_-]{22}$/.test(id)?id:'';
  function extras(v){
    const out={},id=channelId(v.channelId);
    if(id)out.channelId=id;if(typeof v.why==='string'&&v.why)out.why=v.why.slice(0,160);
    return out;
  }
  // Channel links come from YouTube's own link data, never from the name.
  function findChannelId(node,depth=0){
    if(!node||typeof node!=='object'||depth>14)return '';
    const id=channelId(node.browseEndpoint?.browseId);if(id)return id;
    for(const child of Object.values(node)){const found=findChannelId(child,depth+1);if(found)return found;}
    return '';
  }
  function cleanLike(raw){return validId(raw?.id)?{id:raw.id,title:typeof raw.title==='string'?raw.title.slice(0,120):''}:null;}
  function cleanView(raw,now=Date.now()){
    if(!raw||typeof raw.id!=='string'||raw.id.length>80||typeof raw.key!=='string'||raw.key.length>8300||!/^\d+:\d+:\d+:\d+:[01](?::\d+-\d+)?(?:\|random:(?:category|mix):[^\s]+)?$/.test(raw.key)||!Number.isFinite(raw.time)||raw.time>now||now-raw.time>=VIEW_TTL||!Array.isArray(raw.items))return null;
    const seen=new Set(),items=[];
    for(const v of raw.items){
      if(!validId(v?.id)||typeof v.title!=='string'||!v.title||!KEYS.includes(v.src)||seen.has(v.id))continue;
      seen.add(v.id);
      const field=(k,n)=>typeof v[k]==='string'?v[k].slice(0,n):'';
      items.push({id:v.id,title:field('title',300),channel:field('channel',200),meta:field('meta',200),duration:field('duration',32),src:v.src,...extras(v)});
      if(items.length>=MAX_VIEW)break;
    }
    if(!items.length)return null;
    const position=cleanPosition(raw.position);
    if(!seen.has(position.anchor))position.anchor='';
    return {id:raw.id,key:raw.key,time:raw.time,items,position};
  }
  function viewMatches(view,s,now=Date.now()){
    return !!s.enabled&&!!view&&view.key===viewKey(s)&&!!cleanView(view,now);
  }
  const validAccountKey=k=>typeof k==='string'&&/^(guest|avatar:[a-f0-9]{64}|unknown:[a-f0-9-]{36})$/.test(k);
  // A local, best-effort account hint. Strip only Google's image size suffix.
  function avatarHint(src){
    try{const u=new URL(src);if(u.protocol!=='https:'||!/(^|\.)googleusercontent\.com$|(^|\.)ggpht\.com$/.test(u.hostname))return '';if(!/^\/(?:a|a-|ytc|yti)\//.test(u.pathname))return '';return u.origin+u.pathname.replace(/=s\d+[^/]*$/,'');}catch{return '';}
  }
  const CACHE_KEYS=['subs','history','similar','random'];
  function cacheFresh(entry,now=Date.now()){
    return !!entry&&Array.isArray(entry.items)&&Number.isFinite(entry.time)&&entry.time<=now&&now-entry.time<(entry.items.length?TTL:EMPTY_TTL);
  }
  // Stale data is allowed only for non-history sessions and nonempty pools.
  function cacheUsable(entry,key,useHistory,now=Date.now()){
    return cacheFresh(entry,now)||(!useHistory&&key!=='history'&&entry?.items?.length>0&&Array.isArray(entry.items)&&Number.isFinite(entry.time)&&entry.time<=now&&now-entry.time<STALE_TTL);
  }
  // Count fresh, unique candidates, preserving the mixer's source precedence.
  function needsMore(src,s,key,excluded=new Set(),recent=new Set()){
    const w=weights(s),target=quotas(w,s.total)[key];
    if(!w[key])return false;
    const blocked=new Set([...excluded,...recent,...(src.history||[]).map(v=>v.id)]);
    if(key!=='subs'&&w.subs>0)for(const v of src.subs||[])blocked.add(v.id);
    if(key==='random'&&w.similar>0)for(const v of src.similar||[])blocked.add(v.id);
    const allowed=allowFilter(s);
    const available=(src[key]||[]).filter(v=>validId(v.id)&&v.title&&!blocked.has(v.id)&&allowed(v));
    const unique=new Map(available.map(v=>[v.id,v]));
    const channels=new Set([...unique.values()].map(v=>v.channel).filter(Boolean));
    // Avoid unnecessary extra requests for a tiny quota, but prefer several creators.
    return unique.size<target||channels.size<Math.min(3,target);
  }
  // One limiter per content document, shared across overlapping generations.
  function createLimiter(max=2){
    let running=0;const queue=[];
    function pump(){while(running<max&&queue.length){
      const job=queue.shift();if(job.signal?.aborted){job.reject(new Error('Cancelled'));continue;}
      running++;Promise.resolve().then(()=>{if(job.signal?.aborted)throw new Error('Cancelled');return job.fn();}).then(job.resolve,job.reject).finally(()=>{running--;pump();});
    }}
    return (fn,signal)=>new Promise((resolve,reject)=>{queue.push({fn,signal,resolve,reject});pump();});
  }
  function neededSources(s){
    return ['subs','history','similar','random'].filter(k=>k==='subs'?s.subsPct>0||s.similarPct>0&&!likeSeed(s.category):k==='history'?s.useHistory&&(s.subsPct+s.similarPct+s.randomPct)>0:k==='similar'?s.similarPct>0:s.randomPct>0);
  }
  function cachedSources(cache,s,allowStale=false){
    const out={subs:[],history:[],similar:[],random:[]};
    for(const k of neededSources(s))if(allowStale?cacheUsable(cache.get(k),k,s.useHistory):cacheFresh(cache.get(k)))out[k]=cache.get(k).items;
    return out;
  }
  async function settle(tasks){
    const results=await Promise.allSettled(tasks);
    const failure=results.find(r=>r.status==='rejected');if(failure)throw failure.reason;
  }
  const pickN=(arr,n)=>shuffle(arr).slice(0,n);
  async function acquireSources(s,{cache,recent,seedHistory,signal,metrics,read,readRelated,discoveryQueries,limited,onSource=()=>{}}, {cachedOnly=false,allowStale=false,extend=false,targets=[],historyOnly=false,excluded=new Set()}={}) {
    const out=cachedSources(cache,s,cachedOnly&&allowStale), warnings=[],needed=neededSources(s), attempts={similar:0,random:0};
    const like=likeSeed(s.category);
    const failed=new Set(),isBlocked=blockFilter(s),allowed=allowFilter(s);
    const recentIds=new Set([...recent].filter(([,t])=>Date.now()-t<RECENT_TTL).map(([id])=>id));
    for(const k of needed){
      const fresh=cacheFresh(cache.get(k)),usable=cachedOnly&&allowStale&&cacheUsable(cache.get(k),k,s.useHistory);
      if(fresh||usable){metrics.cacheHits++;onSource(k,out,fresh?'cache':'stale');}
    }
    if(cachedOnly){for(const k of needed)if(!(allowStale?cacheUsable(cache.get(k),k,s.useHistory):cacheFresh(cache.get(k))))warnings.push(k+' not cached');return {out,warnings};}
    const wanted=k=>needed.includes(k)&&(!historyOnly||k==='history')&&(!extend||targets.includes(k)||(k==='subs'&&targets.includes('similar'))||(k==='history'&&targets.length>0));
    function merge(k,items,append){
      const old=append?out[k]:[],seen=new Set(),merged=[];
      for(const v of [...old.filter(v=>!excluded.has(v.id)),...items,...old])if(!seen.has(v.id)){seen.add(v.id);merged.push(v);}
      out[k]=merged.slice(0,k==='history'?40:160);
      cache.set(k,{items:out[k],time:append&&old.length?cache.get(k).time:Date.now()});
    }
    const wrote=new Set();
    async function get(k,fn,append=false){
      if(signal.aborted)throw new Error('Cancelled');
      let items;
      try{items=await fn();if(signal.aborted)throw new Error('Cancelled');}
      catch(err){if(!signal.aborted)onSource(k,out,'error');if(signal.aborted||limited(err))throw err;warnings.push(k+' unavailable');failed.add(k);return false;}
      // Parallel pages of one source add to each other, whichever arrives first.
      merge(k,items,append||wrote.has(k));wrote.add(k);onSource(k,out,'network');return true;
    }
    async function base(k,path,limit){if(wanted(k)&&!cacheFresh(cache.get(k)))await get(k,async()=>{const items=await read(path,limit,k);return k==='history'?items.map(v=>({id:v.id})):items;});}
    function seeds(){
      if(like){
        // Start from the chosen video, then widen through its own related videos.
        if(!attempts.similar&&(!extend||!out.similar.length))return [like];
        return pickN(out.similar.filter(v=>!isBlocked(v)&&!seedHistory.has(v.id)).slice(0,12),1).map(v=>v.id);
      }
      const history=out.history.slice(0,15).filter(v=>!seedHistory.has(v.id)&&!isBlocked(v));
      const subs=out.subs.filter(v=>!isBlocked(v)).slice(0,40).filter(v=>!seedHistory.has(v.id));
      const h=pickN(history,3),b=pickN(subs,4);
      return [...new Set((attempts.similar%2?[...b,...h]:[...h,...b]).map(v=>v.id))];
    }
    async function one(k){
      if(signal.aborted)throw new Error('Cancelled');
      const append=attempts[k]>0||extend||cacheFresh(cache.get(k));
      let id;
      if(k==='similar'){
        let pool=seeds();if(!pool.length&&!extend&&!attempts[k]){seedHistory.clear();pool=seeds();}
        id=pool[0];if(!id){if(!extend&&!attempts[k]){merge(k,[],false);onSource(k,out,'empty');}return false;}
        seedHistory.add(id);
      }
      attempts[k]++;
      return get(k,async()=>{
        if(k==='random'){const query=discoveryQueries(1)[0],interest=queryInterest(s,query),because=interest?'From your interest: '+interest:'From the search “'+query+'”',items=await read('/results?search_query='+encodeURIComponent(query),60,'random');return pickN((s.category==='Music'||isMusicQuery(query)?items.filter(isSong):items).filter(allowed),24).map(v=>({...v,why:because}));}
        const title=[...out.subs,...out.similar].find(v=>v.id===id)?.title;
        const why=id===like?'':title?'Because of “'+title+'”':out.history.some(v=>v.id===id)?'From your watch history':'';
        return (await readRelated(id)).filter(v=>v.id!==like).map(v=>({...v,why}));
      },append);
    }
    // Start independent requests together. Related videos only depend on seed pools.
    const bases=settle([s.subsPct>0||!cacheFresh(cache.get('similar'))||extend?base('subs','/feed/subscriptions',160):Promise.resolve(),base('history','/feed/history',40)]);
    // One page holds about 20 videos. Request the pages a large quota needs
    // together instead of discovering the shortfall one page at a time.
    const quota=quotas(weights(s),s.total);
    const pages=k=>k==='random'?(quota[k]<8?1:quota[k]<=24||extend?2:3):like||quota[k]<=14?1:2;
    const initial=k=>wanted(k)&&(extend||!cacheFresh(cache.get(k)))?settle(Array.from({length:pages(k)},()=>one(k))):Promise.resolve();
    const random=initial('random'), similar=bases.then(()=>initial('similar'));
    await settle([random,similar]);
    // Ask for another page only when the quota or creator diversity is short.
    // Fresh cached pools are not automatically expanded on an ordinary cache hit.
    const max=extend?2:4;
    for(let round=1;round<max;round++){
      const keys=['similar','random'].filter(k=>wanted(k)&&!failed.has(k)&&attempts[k]>0&&attempts[k]<max&&(needsMore(out,s,k,excluded,recentIds)||(!extend&&k==='random'&&attempts[k]<2&&quotas(weights(s),s.total).random>=8)));
      if(!keys.length)break;
      const results=await Promise.allSettled(keys.map(one));
      const failure=results.find(r=>r.status==='rejected');if(failure)throw failure.reason;
      if(results.every(r=>!r.value))break;
    }
    for(const k of needed)if(!out[k].length&&!warnings.some(w=>w.startsWith(k+' ')))warnings.push(k+' unavailable or empty');
    return {out,warnings:[...new Set(warnings)]};
  }
  function cleanState(raw={},now=Date.now(),useHistory=false){
    const cache={};
    const scoped=Object.keys(raw.cache||{}).filter(k=>isRandomScope(k)&&cacheUsable(raw.cache[k],k,useHistory,now)).sort((a,b)=>(raw.cache[b]?.time||0)-(raw.cache[a]?.time||0)).slice(0,8);
    for(const k of [...CACHE_KEYS,...scoped]){
      const entry=raw.cache?.[k];
      // Similar results may be derived from history. Purge on option changes
      // at the broker; never restore history IDs without opt-in.
      if(k==='history'&&!useHistory||!cacheUsable(entry,k,useHistory,now))continue;
      const seen=new Set(),items=[];
      for(const v of entry.items){
        if(!validId(v?.id)||seen.has(v.id)||k!=='history'&&!v.title)continue;
        seen.add(v.id);
        const field=(key,max)=>typeof v[key]==='string'?v[key].slice(0,max):'';
        items.push(k==='history'?{id:v.id}:{id:v.id,title:field('title',300),channel:field('channel',200),meta:field('meta',200),duration:field('duration',32),...extras(v)});
        if(items.length>=(k==='history'?40:160))break;
      }
      cache[k]={time:entry.time,items};
    }
    const recent=(Array.isArray(raw.recent)?raw.recent:[]).filter(pair=>Array.isArray(pair)&&validId(pair[0])&&Number.isFinite(pair[1])&&pair[1]<=now&&now-pair[1]<RECENT_TTL).sort((a,b)=>a[1]-b[1]).slice(-500);
    const strings=(a,n)=>Array.isArray(a)?[...new Set(a.filter(x=>typeof x==='string'&&x.length<=100))].slice(-n):[];
    const past=t=>Number.isFinite(t)&&t>=0&&t<=now?t:0;
    return {cache,recent,category:typeof raw.category==='string'&&raw.category.length<=40?raw.category:'All',view:cleanView(raw.view,now),like:cleanLike(raw.like),topics:strings(raw.topics,100),seeds:strings(raw.seeds,100).filter(id=>validId(id)&&[...(cache.subs?.items||[]),...(cache.history?.items||[])].some(v=>v.id===id)),refreshAt:past(raw.refreshAt),moreAt:past(raw.moreAt),blockedUntil:Number.isFinite(raw.blockedUntil)&&raw.blockedUntil>now?Math.min(raw.blockedUntil,now+60000):0};
  }
  // New lockup renderers put duration in thumbnail badges rather than metadata.
  // Only inspect thumbnail badge objects, never titles or view counts.
  function thumbnailDuration(image){
    let live='';
    function walk(node,inBadge=false){
      if(!node||typeof node!=='object')return '';
      if(Array.isArray(node)){for(const child of node){const v=walk(child,inBadge);if(v)return v;}return '';}
      for(const [key,val] of Object.entries(node)){
        const badge=inBadge||/badge/i.test(key);
        if(badge&&key==='text'){
          const t=typeof val==='string'?val:val?.content??val?.simpleText??val?.runs?.map(r=>r.text).join('')??'';
          if(/^\d+(?::[0-5]\d)+$/.test(t.trim()))return t.trim();
          if(/^live$/i.test(t.trim()))live='LIVE';
        }
        const found=walk(val,badge);if(found)return found;
      }
      return '';
    }
    return walk(image)||live;
  }
  // Extract a balanced JSON object without relying on script-tag formatting or executing remote code.
  function initialData(html) {
    const pattern=/(?:\b(?:var|let|const)\s+ytInitialData|window\s*\[\s*["']ytInitialData["']\s*\]|window\.ytInitialData|\bytInitialData)\s*=\s*(?=\{)/g;
    for(const match of html.matchAll(pattern)){
      const start=match.index+match[0].length; let depth=0,quoted=false,escaped=false;
      for(let i=start;i<html.length;i++){
        const c=html[i];
        if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue;}
        if(c==='"'){quoted=true;continue;}
        if(c==='{')depth++;
        else if(c==='}'&&--depth===0){try{return JSON.parse(html.slice(start,i+1));}catch{break;}}
      }
    }
    throw new Error('YouTube page data unavailable');
  }
  const api={MAX_OPENED,likeSeed,queryInterest,findChannelId,channelId,cleanLike,MAX_HIDDEN,MAX_CHANNELS,MAX_WORDS,BLOCK_KEYS,fold,blockFilter,allowFilter,BUILTIN_CATEGORIES,MAX_CUSTOM,customCategories,categories,categoryName,categorySettings,discoveryScope,scopedCache,discoveryTopic,isMusicQuery,isSong,progressiveSlots,placeSlots,progressivePick,createDeduper,intervalUnion,DEFAULTS,KEYS,settings,weights,quotas,shuffle,validId,mix,initialData,cacheFresh,cacheUsable,needsMore,createLimiter,neededSources,cachedSources,acquireSources,STALE_TTL,cleanState,thumbnailDuration,freshSubscriptions,TTL,EMPTY_TTL,RECENT_TTL,VIEW_TTL,MAX_VIEW,viewKey,cleanView,cleanPosition,viewMatches,validAccountKey,avatarHint};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else globalThis.MixFeedEngine=api;
})();
