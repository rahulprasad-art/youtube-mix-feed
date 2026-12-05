// Mix Feed for YouTube — independent, local-only recommendation controls.
(() => {
  'use strict';
  const E = globalThis.MixFeedEngine;
  const {DEFAULTS, shuffle, validId, initialData, mix, settings: normalize} = E;
  const pickN = (arr,n) => shuffle(arr).slice(0,n);
  const text = t => t?.simpleText ?? t?.runs?.map(r=>r.text).join('') ?? '';
  const HOME = 'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer';
  const REFRESH_MS = 30000;
  const cache = new Map(), recent = new Map(), topicHistory = new Set(), seedHistory = new Set();
  let generation=0, controller=null, activeBox=null, original=null, refreshAt=0, displayed=new Set(), config=DEFAULTS;
  let busy=false, mountTimer=null, storageGeneration=0, blockedUntil=0, moreAt=0, navigating=false, frame=0, observing=false;
  const api=browser;
  const getSettings=async()=>normalize(await api.storage.local.get(DEFAULTS));
  const saveSettings=values=>api.storage.local.set(values);
  function restoreState(raw){
    const state=E.cleanState(raw,Date.now(),config.useHistory);
    cache.clear();for(const [k,v] of Object.entries(state.cache))cache.set(k,v);
    recent.clear();for(const [id,t] of state.recent)recent.set(id,t);
    topicHistory.clear();for(const t of state.topics)topicHistory.add(t);
    seedHistory.clear();for(const id of state.seeds)seedHistory.add(id);
    ({refreshAt,moreAt,blockedUntil}=state);
  }
  function snapshot(){return E.cleanState({cache:Object.fromEntries(cache),recent:[...recent],topics:[...topicHistory],seeds:[...seedHistory],refreshAt,moreAt,blockedUntil},Date.now(),config.useHistory);}
  const clearPrivate=()=>{restoreState({});displayed.clear();};
  async function claim(owner,signal){
    try{
      const res=await api.runtime.sendMessage({type:'claim',owner,useHistory:config.useHistory});
      if(signal.aborted)return false;
      if(res?.ok){restoreState(res.state);return true;}
      if(res?.ok===false)return null;
    }catch{/* session storage unavailable; keep only this document's state */}
    if(!signal.aborted)restoreState(snapshot());return false;
  }
  async function persist(owner,signal){
    if(signal.aborted)return;
    try{await api.runtime.sendMessage({type:'save',owner,useHistory:config.useHistory,state:snapshot()});}catch{/* degrade to in-tab memory */}
  }
  const RANDOM_TOPICS = [
    'woodworking', 'jazz piano', 'street food', 'documentary', 'speedrun', 'origami',
    'astronomy', 'chess', 'pottery', 'synthwave', 'how it\'s made', 'live session',
    'drone footage', 'bouldering', 'home cooking', 'mechanical keyboard', 'retro gaming',
    'physics explained', 'tiny house', 'restoration', 'travel vlog', 'card magic', 'beatbox',
    'calligraphy', 'linguistics', 'urban exploration', 'aquascaping', 'bird watching',
    'stand up comedy', 'short film', 'animation', 'math puzzle', 'architecture', 'blacksmith',
    'electronics repair', 'fingerstyle guitar', 'history mystery', 'deep sea', 'volcano',
    'train journey', 'bonsai', 'baking bread', 'interview', 'street photography', 'robotics',
    'philosophy', 'board games', 'van life', 'film analysis', 'orchestra', 'gardening',
    'space exploration', 'skateboarding', 'language learning', 'engineering failure',
    'abandoned places', 'wildlife', 'coffee', 'knife making', 'game design', 'economics explained',
    'mountain hiking', 'cyberpunk', 'drum cover', 'science experiment', 'ancient civilizations',
  ];


  function h(tag, props={}, ...children) {
    const el=document.createElement(tag);
    for(const [k,v] of Object.entries(props)) {
      if(k==='class')el.className=v;
      else if(k.startsWith('on'))el.addEventListener(k.slice(2),v);
      else el.setAttribute(k,v);
    }
    for(const c of children.flat()) if(c!=null&&c!==false) el.append(c instanceof Node?c:document.createTextNode(String(c)));
    return el;
  }
  // Limit requests to two at a time; all paths are fixed YouTube paths.
  const pageFetch=fetch.bind(window); // Firefox Manifest V3: same-origin page requests.
  async function fetchInitialData(path, signal) {
    if(signal.aborted)throw new Error('Cancelled');
    const aborter=new AbortController();
    const abort=()=>aborter.abort(); signal.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,12000);
    try {
      const url=new URL(path,'https://www.youtube.com');
      if(url.origin!=='https://www.youtube.com')throw new Error('Invalid origin');
      const res=await pageFetch(url.href,{credentials:'include',signal:aborter.signal,redirect:'error'});
      if(!res.ok)throw new Error(`HTTP ${res.status}`);
      const html=await res.text();
      if(html.length>15000000)throw new Error('Page too large');
      return initialData(html);
    } finally {clearTimeout(timer);signal.removeEventListener('abort',abort);}
  }
  async function batch(tasks, signal) {
    const out=[];
    for(let i=0;i<tasks.length;i+=2){
      if(signal.aborted)throw new Error('Cancelled');
      const result=await Promise.allSettled(tasks.slice(i,i+2).map(fn=>fn()));
      out.push(...result);
      // Stop on rate limiting rather than attempting to bypass it.
      if(result.some(r=>r.status==='rejected'&&/HTTP (429|403)/.test(r.reason?.message)))throw new Error('YouTube limited requests; try again later');
    }
    return out;
  }
  // Turn one renderer object into {id, title, channel, meta, duration}, or null.
  // Handles the older *VideoRenderer shapes and the newer lockupViewModel shape.
  function parseRenderer(key, r) {
    if (!r || typeof r !== 'object') return null;

    if (['videoRenderer', 'compactVideoRenderer', 'gridVideoRenderer'].includes(key) && r.videoId) {
      const overlay = r.thumbnailOverlays?.find(o => o.thumbnailOverlayTimeStatusRenderer)
        ?.thumbnailOverlayTimeStatusRenderer;
      return {
        id: r.videoId,
        title: text(r.title) || text(r.headline),
        channel: text(r.ownerText) || text(r.shortBylineText) || text(r.longBylineText),
        meta: [text(r.viewCountText) || text(r.shortViewCountText), text(r.publishedTimeText)]
          .filter(Boolean).join(' • '),
        duration: text(r.lengthText) || text(overlay?.text),
      };
    }

    if (key === 'lockupViewModel' && r.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' && r.contentId) {
      const md = r.metadata?.lockupMetadataViewModel;
      const rows = md?.metadata?.contentMetadataViewModel?.metadataRows ?? [];
      // Rows differ by page (channel alone on row 1, or channel + views on one row),
      // so flatten every part: first one is the channel, the rest is views/date.
      const parts = rows.flatMap(row => (row.metadataParts ?? []).map(p => p.text?.content?.trim()).filter(Boolean));
      return {
        id: r.contentId,
        title: md?.title?.content ?? '',
        channel: parts[0] ?? '',
        meta: parts.slice(1).join(' • '),
        duration: E.thumbnailDuration(r.contentImage),
      };
    }
    return null;
  }

  // Walk the whole JSON tree in document order and collect every video it contains.
  // Walking generically (instead of hard-coding paths) survives most layout changes.
  // Shorts use different renderers, so they're skipped automatically.
  function collectVideos(node, out = [], seen = new Set()) {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
      for (const n of node) collectVideos(n, out, seen);
      return out;
    }
    for (const [key, val] of Object.entries(node)) {
      const v = parseRenderer(key, val);
      if (v) {
        if (validId(v.id) && v.title && !seen.has(v.id)) { seen.add(v.id); out.push(v); }
      } else {
        collectVideos(val, out, seen);
      }
    }
    return out;
  }

  const FORMATS=['explained','documentary','beginner guide','interview','behind the scenes','history','creative process','field notes','lecture','short film'];
  function discoveryQueries(n=4) {
    let choices=RANDOM_TOPICS.filter(t=>!topicHistory.has(t));
    if(choices.length<n){topicHistory.clear();choices=RANDOM_TOPICS;}
    return pickN(choices,n).map((topic,i)=>{
      topicHistory.add(topic);
      return i===0?topic:`${topic} ${pickN(FORMATS,1)[0]}${i===3?' '+(2008+Math.floor(Math.random()*18)):''}`;
    });
  }
  function cachedSources(s){
    const out={subs:[],history:[],similar:[],random:[]};
    for(const k of Object.keys(out))if((k!=='history'||s.useHistory)&&E.cacheFresh(cache.get(k)))out[k]=cache.get(k).items;
    return out;
  }
  function limited(err){return /HTTP (429|403)|limited requests/.test(err?.message);}
  async function sources(s,signal,persistState,{cachedOnly=false,extend=false,targets=[]}={}) {
    const out=cachedSources(s), warnings=[];
    const needed=['subs','history','similar','random'].filter(k=>k==='subs'?s.subsPct>0||s.similarPct>0:k==='history'?s.useHistory&&(s.subsPct+s.similarPct+s.randomPct)>0:k==='similar'?s.similarPct>0:s.randomPct>0);
    async function get(k,fn){
      if(signal.aborted)throw new Error('Cancelled');
      if(extend&&!targets.includes(k))return;
      if(!extend&&E.cacheFresh(cache.get(k)))return;
      if(cachedOnly){warnings.push(k+' not cached');return;}
      if(Date.now()<blockedUntil)throw new Error('YouTube limited requests; try again later');
      try{
        const items=await fn();if(signal.aborted)throw new Error('Cancelled');
        const old=extend?out[k]:[];
        // Preserve unused cached candidates and make space for genuinely new
        // videos when the bounded pool is already full.
        const seen=new Set(),merged=[];
        const ordered=extend?[...old.filter(v=>!displayed.has(v.id)),...items,...old]:items;
        for(const v of ordered)if(!seen.has(v.id)){seen.add(v.id);merged.push(v);}
        out[k]=merged.slice(0,k==='history'?40:160);
        // Keep original expiry when adding to an existing pool. An empty result
        // is cached briefly, but a failed request is not treated as an empty page.
        cache.set(k,{items:out[k],time:extend&&old.length?cache.get(k).time:Date.now()});
        if(!out[k].length)warnings.push(k+' unavailable or empty');
        await persistState();
      }catch(err){if(signal.aborted||limited(err))throw err;warnings.push(k+' unavailable');}
    }
    if(needed.includes('subs'))await get('subs',async()=>collectVideos(await fetchInitialData('/feed/subscriptions',signal)));
    if(needed.includes('history'))await get('history',async()=>collectVideos(await fetchInitialData('/feed/history',signal)).slice(0,40).map(v=>({id:v.id})));
    if(needed.includes('similar'))await get('similar',async()=>{
      const history=out.history.slice(0,15).filter(v=>!seedHistory.has(v.id));
      const subs=out.subs.slice(0,40).filter(v=>!seedHistory.has(v.id));
      // Initial request uses recent seeds; extension uses unused seeds only.
      const candidates=[...new Set([...pickN(history,extend?1:3),...pickN(subs,extend?2:history.length?1:3)].map(v=>v.id))].slice(0,extend?2:4);
      if(!candidates.length&&!extend){seedHistory.clear();candidates.push(...[...new Set([...pickN(out.history.slice(0,15),3),...pickN(out.subs.slice(0,20),out.history.length?1:3)].map(v=>v.id))].slice(0,4));}
      for(const id of candidates)seedHistory.add(id);await persistState();
      const results=await batch(candidates.map(id=>async()=>{
        const data=await fetchInitialData(`/watch?v=${encodeURIComponent(id)}`,signal);
        const side=data.contents?.twoColumnWatchNextResults?.secondaryResults;
        return side?collectVideos(side).filter(v=>v.id!==id):[];
      }),signal);
      if(results.length&&results.every(r=>r.status==='rejected'))throw new Error('Similar requests failed');
      return results.flatMap(r=>r.status==='fulfilled'?r.value:[]);
    });
    if(needed.includes('random'))await get('random',async()=>{
      const queries=discoveryQueries(extend?2:4);await persistState();
      const results=await batch(queries.map(q=>async()=>collectVideos(await fetchInitialData(`/results?search_query=${encodeURIComponent(q)}`,signal)).slice(0,60)),signal);
      if(results.every(r=>r.status==='rejected'))throw new Error('Discovery requests failed');
      return results.flatMap(r=>r.status==='fulfilled'?pickN(r.value,24):[]);
    });
    return {out,warnings};
  }
  const LABELS = { subs: 'Subscribed', similar: 'Similar', random: 'Random' };

  function card(v) {
    return h('div', { class: 'mf-card' },
      h('a', { href: `/watch?v=${encodeURIComponent(v.id)}` },
        h('div', { class: 'mf-thumb' },
          h('img', { src: `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg`, loading: 'lazy', alt: '', referrerpolicy: 'no-referrer' }),
          h('span', { class: `mf-tag mf-${v.src}` }, LABELS[v.src]),
          v.duration ? h('span', { class: 'mf-dur' }, v.duration) : null,
        ),
        h('div', { class: 'mf-title', title: v.title }, v.title),
        h('div', { class: 'mf-sub' }, v.channel),
        v.meta ? h('div', { class: 'mf-sub' }, v.meta) : null,
      ),
    );
  }


  function restoreOriginal(){if(original)original.classList.remove('mf-hidden-original');original=null;}
  function applyOriginal(box){
    const grid=document.querySelector(HOME);
    const target=config.enabled&&config.hideOriginal&&grid&&box.querySelector('.mf-card')?grid:null;
    if(original!==target){restoreOriginal();original=target;}
    if(original&&!original.classList.contains('mf-hidden-original'))original.classList.add('mf-hidden-original');
  }
  function invalidate(){generation++;controller?.abort();controller=null;busy=false;}
  function teardown(){invalidate();restoreOriginal();activeBox?.remove();activeBox=null;displayed.clear();}
  function remember(items){
    const now=Date.now(); for(const v of items){recent.delete(v.id);recent.set(v.id,now);}
    for(const [id,t] of recent)if(now-t>=E.RECENT_TTL)recent.delete(id);
    while(recent.size>500)recent.delete(recent.keys().next().value);
  }
  function controls(box,disabled){for(const b of box.querySelectorAll('button[data-action]'))b.disabled=disabled;}
  async function fill(box, mode='initial') {
    if(busy||!config.enabled||box!==activeBox||location.pathname!=='/')return;
    const grid=box.querySelector('.mf-grid'), status=box.querySelector('.mf-status');
    const append=mode==='more', force=mode==='refresh';
    const token=++generation, c=new AbortController(),owner=crypto.randomUUID();controller=c;busy=true;controls(box,true);
    status.textContent='Loading your mix…';box.setAttribute('aria-busy','true');
    const s=config, current=()=>token===generation&&!c.signal.aborted&&box===activeBox&&location.pathname==='/';
    let claimed=false;
    const persistState=()=>claimed&&current()?persist(owner,c.signal):Promise.resolve();
    try{
      claimed=await claim(owner,c.signal);if(!current()||claimed===null)return;
      if(force&&Date.now()<blockedUntil){status.textContent='YouTube limited requests. Try again later.';return;}
      if(force&&Date.now()-refreshAt<REFRESH_MS){status.textContent='Please wait 30 seconds between refreshes.';return;}
      if(force){cache.clear();seedHistory.clear();refreshAt=Date.now();await persistState();}
      if(!s.subsPct&&!s.similarPct&&!s.randomPct){grid.replaceChildren();displayed.clear();status.textContent='Enable at least one source in Mix Feed settings.';restoreOriginal();return;}
      const {out,warnings}=await sources(s,c.signal,persistState,{cachedOnly:mode==='shuffle'||append});
      if(!current())return;
      const excluded=append?displayed:new Set(), recentIds=new Set(recent.keys());
      let result=mix(out,s,excluded,recentIds,Math.random,{allowRecent:false});
      // Load more uses unused cached candidates first. Fetch at most two new
      // related pages and two discovery searches if the pool is too small.
      if(append&&result.items.length<s.total&&Date.now()>=blockedUntil&&Date.now()-moreAt>=REFRESH_MS){
        const targets=['similar','random'].filter(k=>E.weights(s)[k]>0&&result.counts[k]<result.target[k]);
        // If a pool was already exhausted by earlier batches, any enabled
        // expandable source can help fill a shortage in another source.
        if(!targets.length)targets.push(...['similar','random'].filter(k=>E.weights(s)[k]>0));
        if(targets.length){
          moreAt=Date.now();await persistState();
          const extra=await sources(s,c.signal,persistState,{extend:true,targets});if(!current())return;
          Object.assign(out,extra.out);warnings.push(...extra.warnings);
          result=mix(out,s,excluded,recentIds,Math.random,{allowRecent:false});
        }
      }
      // Prefer a complete mix when fresh candidates are insufficient, but
      // never repeat an already displayed card in the same feed.
      if(result.items.length<s.total)result=mix(out,s,excluded,recentIds);
      if(!current())return;
      if(!result.items.length){
        if(!append){grid.replaceChildren();displayed.clear();restoreOriginal();}
        status.textContent=append?'No more unique videos available. Try Refresh or Load more again in 30 seconds.':'No videos available. Try Refresh or change your sources.';
        if(warnings.length)status.textContent+=' ('+warnings.join('; ')+')';return;
      }
      remember(result.items);await persistState();if(!current())return;
      if(!append){grid.replaceChildren();displayed.clear();}
      grid.append(...result.items.map(card));result.items.forEach(v=>displayed.add(v.id));
      status.textContent=`${result.items.length} ${append?'more ':''}videos · ${result.counts.subs} subscribed · ${result.counts.similar} similar · ${result.counts.random} discovery`+(warnings.length?' · '+warnings.join('; '):'');
      applyOriginal(box);
    }catch(err){
      if(token!==generation)return;
      const rateLimited=limited(err);
      if(rateLimited){blockedUntil=Math.max(blockedUntil,Date.now()+60000);await persistState();}
      if(!current())return;
      status.textContent=rateLimited?'YouTube limited requests. Try again later.':'Could not load the mix. Try Refresh.';
      restoreOriginal();
    }finally{if(token===generation){busy=false;controller=null;box.setAttribute('aria-busy','false');controls(box,false);}}
  }
  function mount(){
    if(navigating||location.pathname!=='/'||!config.enabled){teardown();return;}
    const grid=document.querySelector(HOME);
    if(!grid||!grid.parentElement)return;
    if(activeBox?.isConnected&&activeBox.parentElement===grid.parentElement){applyOriginal(activeBox);return;}
    teardown();
    const button=(label,mode)=>h('button',{class:'mf-btn',type:'button','data-action':mode,onclick:()=>fill(box,mode)},label);
    const box=h('section',{id:'mixfeed','aria-label':'Mix Feed'},
      h('div',{class:'mf-head'},h('h2',{},'Mix Feed'),button('Shuffle','shuffle'),button('Refresh','refresh'),h('button',{class:'mf-btn',type:'button',onclick:()=>saveSettings({enabled:false})},'Turn off')),
      h('div',{class:'mf-status',role:'status','aria-live':'polite'}),h('div',{class:'mf-grid'}),
      h('div',{class:'mf-footer'},button('Load more','more')));
    activeBox=box;grid.parentElement.insertBefore(box,grid);fill(box);
  }
  function scheduleMount(){if(mountTimer===null)mountTimer=setTimeout(()=>{mountTimer=null;mount();},100);}
  const observer=new MutationObserver(()=>{
    if(frame||navigating||!config.enabled||location.pathname!=='/')return;
    frame=requestAnimationFrame(()=>{
      frame=0;if(navigating||!config.enabled||location.pathname!=='/')return;
      const grid=document.querySelector(HOME);
      if(!grid){if(activeBox)teardown();return;}
      if(!activeBox?.isConnected||activeBox.parentElement!==grid.parentElement||(config.hideOriginal&&original&&original!==grid))scheduleMount();
    });
  });
  function stopObserver(){observer.disconnect();observing=false;if(frame)cancelAnimationFrame(frame);frame=0;clearTimeout(mountTimer);mountTimer=null;}
  function startObserver(){
    if(observing||navigating||!config.enabled||location.pathname!=='/')return;
    observer.observe(document.querySelector('ytd-app')||document.documentElement,{childList:true,subtree:true});observing=true;
  }
  // SPA transitions keep session data, but cancel pending work and remove UI.
  document.addEventListener('yt-navigate-start',()=>{navigating=true;stopObserver();teardown();});
  document.addEventListener('yt-navigate-finish',()=>{navigating=false;startObserver();scheduleMount();});
  window.addEventListener('pagehide',()=>{stopObserver();teardown();});
  window.addEventListener('pageshow',event=>{if(event.persisted){navigating=false;startObserver();scheduleMount();}});
  api.storage.onChanged.addListener(async(changes,area)=>{
    if(area!=='local')return;
    const token=++storageGeneration;
    try{
      const next=await getSettings();if(token!==storageGeneration)return;
      const privacyChanged=next.enabled!==config.enabled||next.useHistory!==config.useHistory;
      if(privacyChanged){stopObserver();teardown();clearPrivate();}
      config=next;
      if(!config.enabled){stopObserver();teardown();return;}
      startObserver();
      if(activeBox){
        if(Object.keys(changes).every(k=>k==='hideOriginal'))applyOriginal(activeBox);
        else{invalidate();fill(activeBox,'settings');}
      }else scheduleMount();
    }catch{stopObserver();teardown();}
  });
  const initToken=storageGeneration;
  getSettings().then(s=>{if(initToken===storageGeneration){config=s;startObserver();mount();}}).catch(()=>{stopObserver();teardown();});
})();
