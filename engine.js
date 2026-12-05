/* Pure feed selection helpers; shared by content script and tests. */
(() => {
  'use strict';
  const DEFAULTS = Object.freeze({enabled:false, total:24, subsPct:40, similarPct:35, randomPct:25, hideOriginal:false, useHistory:false});
  const KEYS = ['subs','similar','random'];
  const clamp = (v, min, max, fallback) => Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : fallback;
  function settings(raw = {}) {
    const s = {...DEFAULTS, ...raw};
    for (const k of ['subsPct','similarPct','randomPct']) s[k] = clamp(s[k],0,100,DEFAULTS[k]);
    s.total = clamp(s.total,8,48,24);
    for (const k of ['enabled','hideOriginal','useHistory']) s[k] = s[k] === true;
    return s;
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
  function mix(src, raw, excluded=new Set(), recent=new Set(), rng=Math.random, {allowRecent=true}={}) {
    const s=settings(raw), w=weights(s), target=quotas(w,s.total);
    const blocked=new Set([...excluded,...(src.history||[]).map(v=>v.id)]);
    const used=new Set(blocked), channels=new Map(), result=[], counts={subs:0,similar:0,random:0};
    const subIds=new Set((src.subs||[]).map(v=>v.id));
    const similarIds=new Set((src.similar||[]).map(v=>v.id));
    const pools=Object.fromEntries(KEYS.map(k=>{
      const seen=new Set();
      const list=(src[k]||[]).filter(v=>{
        if(!validId(v.id)||!v.title||seen.has(v.id)||blocked.has(v.id))return false;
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
  const TTL=10*60*1000, EMPTY_TTL=60*1000, RECENT_TTL=60*60*1000;
  const CACHE_KEYS=['subs','history','similar','random'];
  function cacheFresh(entry,now=Date.now()){
    return !!entry&&Array.isArray(entry.items)&&Number.isFinite(entry.time)&&entry.time<=now&&now-entry.time<(entry.items.length?TTL:EMPTY_TTL);
  }
  function cleanState(raw={},now=Date.now(),useHistory=false){
    const cache={};
    for(const k of CACHE_KEYS){
      const entry=raw.cache?.[k];
      // Similar results may be derived from history. Purge on option changes
      // at the broker; never restore history IDs without opt-in.
      if(k==='history'&&!useHistory||!cacheFresh(entry,now))continue;
      const seen=new Set(),items=[];
      for(const v of entry.items){
        if(!validId(v?.id)||seen.has(v.id)||k!=='history'&&!v.title)continue;
        seen.add(v.id);
        const field=(key,max)=>typeof v[key]==='string'?v[key].slice(0,max):'';
        items.push(k==='history'?{id:v.id}:{id:v.id,title:field('title',300),channel:field('channel',200),meta:field('meta',200),duration:field('duration',32)});
        if(items.length>=(k==='history'?40:160))break;
      }
      cache[k]={time:entry.time,items};
    }
    const recent=(Array.isArray(raw.recent)?raw.recent:[]).filter(pair=>Array.isArray(pair)&&validId(pair[0])&&Number.isFinite(pair[1])&&pair[1]<=now&&now-pair[1]<RECENT_TTL).sort((a,b)=>a[1]-b[1]).slice(-500);
    const strings=(a,n)=>Array.isArray(a)?[...new Set(a.filter(x=>typeof x==='string'&&x.length<=100))].slice(-n):[];
    const past=t=>Number.isFinite(t)&&t>=0&&t<=now?t:0;
    return {cache,recent,topics:strings(raw.topics,100),seeds:strings(raw.seeds,100).filter(id=>validId(id)&&[...(cache.subs?.items||[]),...(cache.history?.items||[])].some(v=>v.id===id)),refreshAt:past(raw.refreshAt),moreAt:past(raw.moreAt),blockedUntil:Number.isFinite(raw.blockedUntil)&&raw.blockedUntil>now?Math.min(raw.blockedUntil,now+60000):0};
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
  const api={DEFAULTS,KEYS,settings,weights,quotas,shuffle,validId,mix,initialData,cacheFresh,cleanState,thumbnailDuration,freshSubscriptions,TTL,EMPTY_TTL,RECENT_TTL};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else globalThis.MixFeedEngine=api;
})();
