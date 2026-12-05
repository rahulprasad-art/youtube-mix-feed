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
  function mix(src, raw, excluded=new Set(), recent=new Set(), rng=Math.random) {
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
      return [k,shuffle(list,rng)];
    }));
    function take(k, allowRecent, cap) {
      const p=pools[k];
      const i=p.findIndex(v=>!used.has(v.id)&&(allowRecent||!recent.has(v.id))&&(!v.channel||(channels.get(v.channel)||0)<cap));
      if(i<0)return false;
      const [v]=p.splice(i,1); used.add(v.id); counts[k]++;
      if(v.channel)channels.set(v.channel,(channels.get(v.channel)||0)+1);
      result.push({...v,src:k});return true;
    }
    // Fill each quota first; relax channel diversity and recent-video preference if necessary.
    for(const [allowRecent,cap] of [[false,2],[false,Infinity],[true,2],[true,Infinity]])
      for(const k of KEYS) while(counts[k]<target[k]&&take(k,allowRecent,cap)){}
    // Redistribute only to enabled sources, favoring the most underrepresented weight.
    for(const [allowRecent,cap] of [[false,2],[false,Infinity],[true,2],[true,Infinity]]) {
      while(result.length<s.total){
        const order=KEYS.filter(k=>w[k]>0).sort((a,b)=>counts[a]/w[a]-counts[b]/w[b]);
        if(!order.some(k=>take(k,allowRecent,cap)))break;
      }
    }
    return {items:shuffle(result,rng),counts,target};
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
  const api={DEFAULTS,KEYS,settings,weights,quotas,shuffle,validId,mix,initialData};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else globalThis.MixFeedEngine=api;
})();
