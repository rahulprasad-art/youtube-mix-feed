// Mix Feed for YouTube — independent, local-only recommendation controls.
(() => {
  'use strict';
  const E = globalThis.MixFeedEngine;
  const {DEFAULTS, shuffle, validId, initialData, mix, settings: normalize} = E;
  const pickN = (arr,n) => shuffle(arr).slice(0,n);
  const text = t => t?.simpleText ?? t?.runs?.map(r=>r.text).join('') ?? '';
  const HOME = 'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer';
  const TTL = 10*60*1000;
  const REFRESH_MS = 30000;
  const cache = new Map(), recent = new Map(), topicHistory = new Set();
  let generation=0, controller=null, activeBox=null, original=null, refreshAt=0, displayed=new Set(), config=DEFAULTS;
  let busy=false, mountTimer=null, storageGeneration=0, blockedUntil=0, navigating=false;
  const api=browser;
  const getSettings=async()=>normalize(await api.storage.local.get(DEFAULTS));
  const saveSettings=values=>api.storage.local.set(values);
  const clearPrivate=()=>{cache.clear();recent.clear();displayed.clear();};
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
        duration: '',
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
  function discoveryQueries() {
    let choices=RANDOM_TOPICS.filter(t=>!topicHistory.has(t));
    if(choices.length<4){topicHistory.clear();choices=RANDOM_TOPICS;}
    return pickN(choices,4).map((topic,i)=>{
      topicHistory.add(topic);
      return i===0?topic:`${topic} ${pickN(FORMATS,1)[0]}${i===3?' '+(2008+Math.floor(Math.random()*18)):''}`;
    });
  }
  async function sources(s,signal,cachedOnly=false) {
    const needed=['subs','history','similar','random'].filter(k=>k==='subs'?s.subsPct>0||s.similarPct>0:k==='history'?s.useHistory&&(s.subsPct+s.similarPct+s.randomPct)>0:k==='similar'?s.similarPct>0:s.randomPct>0);
    const out={subs:[],history:[],similar:[],random:[]}, warnings=[];
    const fresh=k=>cache.has(k)&&Date.now()-cache.get(k).time<TTL;
    async function get(k,fn){
      if(fresh(k)||cachedOnly&&cache.has(k)){out[k]=cache.get(k).items;return;}
      if(cachedOnly){warnings.push(k+' not cached');return;}
      if(Date.now()<blockedUntil)throw new Error('YouTube limited requests; try again later');
      try{const items=await fn();if(signal.aborted)return;out[k]=items;if(items.length)cache.set(k,{items,time:Date.now()});else warnings.push(k+' unavailable or empty');}
      catch(err){if(signal.aborted)throw err; if(/HTTP (429|403)|limited requests/.test(err.message))throw err;warnings.push(k+' unavailable');}
    }
    // Sequential sources, each with a small bounded request batch.
    if(needed.includes('subs'))await get('subs',async()=>collectVideos(await fetchInitialData('/feed/subscriptions',signal)));
    if(needed.includes('history'))await get('history',async()=>collectVideos(await fetchInitialData('/feed/history',signal)).slice(0,40));
    if(needed.includes('similar'))await get('similar',async()=>{
      const seeds=[...new Set([...pickN(out.history.slice(0,15),3),...pickN(out.subs.slice(0,20),out.history.length?1:3)].map(v=>v.id))];
      const results=await batch(seeds.map(id=>async()=>{
        const data=await fetchInitialData(`/watch?v=${encodeURIComponent(id)}`,signal);
        const side=data.contents?.twoColumnWatchNextResults?.secondaryResults;
        return side?collectVideos(side).filter(v=>v.id!==id):[];
      }),signal);
      return results.flatMap(r=>r.status==='fulfilled'?r.value:[]);
    });
    if(needed.includes('random'))await get('random',async()=>{
      const results=await batch(discoveryQueries().map(q=>async()=>collectVideos(await fetchInitialData(`/results?search_query=${encodeURIComponent(q)}`,signal)).slice(0,60)),signal);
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
    restoreOriginal();
    const grid=document.querySelector(HOME);
    if(config.enabled&&config.hideOriginal&&grid&&box.querySelector('.mf-card')){original=grid;grid.classList.add('mf-hidden-original');}
  }
  function invalidate(){generation++;controller?.abort();controller=null;busy=false;}
  function teardown(){invalidate();restoreOriginal();activeBox?.remove();activeBox=null;displayed.clear();}
  function remember(items){
    const now=Date.now(); for(const v of items)recent.set(v.id,now);
    for(const [id,t] of recent)if(now-t>60*60*1000)recent.delete(id);
    while(recent.size>500)recent.delete(recent.keys().next().value);
  }
  function controls(box,disabled){for(const b of box.querySelectorAll('button[data-action]'))b.disabled=disabled;}
  async function fill(box, mode='initial') {
    if(busy||!config.enabled||box!==activeBox||location.pathname!=='/')return;
    const grid=box.querySelector('.mf-grid'), status=box.querySelector('.mf-status');
    const append=mode==='more', force=mode==='refresh';
    if(force&&Date.now()<blockedUntil){status.textContent='YouTube limited requests. Try again later.';return;}
    if(force&&Date.now()-refreshAt<REFRESH_MS){status.textContent='Please wait 30 seconds between refreshes.';return;}
    if(force){cache.clear();refreshAt=Date.now();}
    const token=++generation, c=new AbortController();controller=c;busy=true;controls(box,true);
    status.textContent='Loading your mix…';box.setAttribute('aria-busy','true');
    const s=config;
    try{
      if(!s.subsPct&&!s.similarPct&&!s.randomPct){grid.replaceChildren();displayed.clear();status.textContent='Enable at least one source in Mix Feed settings.';restoreOriginal();return;}
      const {out,warnings}=await sources(s,c.signal,mode==='shuffle'||append);
      if(token!==generation||box!==activeBox||location.pathname!=='/')return;
      const result=mix(out,s,append?displayed:new Set(),new Set(recent.keys()));
      if(!result.items.length){
        if(!append){grid.replaceChildren();displayed.clear();restoreOriginal();}
        status.textContent=append?'No more unique videos in this batch. Use Refresh to discover more.':'No videos available. Try Refresh or change your sources.';
        if(warnings.length)status.textContent+=' ('+warnings.join('; ')+')';return;
      }
      if(!append){grid.replaceChildren();displayed.clear();}
      grid.append(...result.items.map(card));result.items.forEach(v=>displayed.add(v.id));remember(result.items);
      status.textContent=`${result.items.length} ${append?'more ':''}videos · ${result.counts.subs} subscribed · ${result.counts.similar} similar · ${result.counts.random} discovery`+(warnings.length?' · '+warnings.join('; '):'');
      applyOriginal(box);
    }catch(err){
      if(token!==generation)return;
      const limited=/limited requests|HTTP (429|403)/.test(err.message);
      if(limited)blockedUntil=Math.max(blockedUntil,Date.now()+60000);
      status.textContent=limited?'YouTube limited requests. Try again later.':'Could not load the mix. Try Refresh.';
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
  function scheduleMount(){clearTimeout(mountTimer);mountTimer=setTimeout(mount,100);}
  // Observe SPA navigation and delayed home-grid rendering without polling.
  document.addEventListener('yt-navigate-start',()=>{navigating=true;clearTimeout(mountTimer);teardown();clearPrivate();});
  document.addEventListener('yt-navigate-finish',()=>{navigating=false;scheduleMount();});
  const observer=new MutationObserver(()=>{
    if(!navigating&&config.enabled&&location.pathname==='/'){
      const grid=document.querySelector(HOME);
      if(grid&&(!activeBox?.isConnected||activeBox.parentElement!==grid.parentElement||(config.hideOriginal&&original&&original!==grid)))scheduleMount();
    }
  });
  observer.observe(document.documentElement,{childList:true,subtree:true});
  api.storage.onChanged.addListener(async(changes,area)=>{
    if(area!=='local')return;
    const token=++storageGeneration;
    try{
      const next=await getSettings();if(token!==storageGeneration)return;
      if(changes.enabled||changes.useHistory){clearPrivate();topicHistory.clear();teardown();}
      config=next;
      if(!config.enabled){teardown();return;}
      if(activeBox){
        if(Object.keys(changes).every(k=>k==='hideOriginal'))applyOriginal(activeBox);
        else{invalidate();fill(activeBox,'settings');}
      }else scheduleMount();
    }catch{teardown();}
  });
  const initToken=storageGeneration;
  getSettings().then(s=>{if(initToken===storageGeneration){config=s;mount();}}).catch(()=>teardown());
})();
