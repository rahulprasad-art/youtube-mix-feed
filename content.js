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
  const unknownAccount='unknown:'+crypto.randomUUID();
  let view=null, visibleItems=[], lease=null, positionTimer=null, accountSignal=null, restoring=false, accountResetting=false,revalidating=false;
  // Never read cookies, email addresses, or account names. The visible avatar
  // URL is used only in this document; the broker receives a SHA-256 hint.
  function accountHint(){
    const masthead=document.querySelector('ytd-masthead');
    const avatar=masthead?.querySelector('#avatar-btn img');
    const hint=E.avatarHint(avatar?.getAttribute('src')||'');
    if(hint)return hint;
    if(masthead?.querySelector('a[href*="accounts.google.com/ServiceLogin"], a[href*="/signin"], a[href*="accounts.google.com/signin"]'))return 'guest';
    return unknownAccount;
  }
  async function accountKey(hint){
    if(hint==='guest'||hint===unknownAccount)return hint;
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(hint));
    return 'avatar:'+Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  }
  async function resetAccount(){
    if(accountResetting)return;
    const previous=lease;accountResetting=true;teardown();clearPrivate();
    try{if(previous)await api.runtime.sendMessage({type:'reset',...previous,useHistory:config.useHistory});}catch{}
    finally{accountResetting=false;accountSignal=accountHint();scheduleMount();}
  }
  function accountChanged(){
    if(accountResetting)return true;
    const next=accountHint();
    if(accountSignal!==null&&next!==accountSignal){void resetAccount();return true;}
    accountSignal=next;return false;
  }
  const getSettings=async()=>normalize(await api.storage.local.get(DEFAULTS));
  const saveSettings=values=>api.storage.local.set(values);
  function restoreState(raw){
    const state=E.cleanState(raw,Date.now(),config.useHistory);
    cache.clear();for(const [k,v] of Object.entries(state.cache))cache.set(k,v);
    recent.clear();for(const [id,t] of state.recent)recent.set(id,t);
    topicHistory.clear();for(const t of state.topics)topicHistory.add(t);
    seedHistory.clear();for(const id of state.seeds)seedHistory.add(id);
    ({refreshAt,moreAt,blockedUntil,view}=state);
  }
  function snapshot(){return E.cleanState({cache:Object.fromEntries(cache),recent:[...recent],topics:[...topicHistory],seeds:[...seedHistory],refreshAt,moreAt,blockedUntil,view},Date.now(),config.useHistory);}
  const clearPrivate=()=>{restoreState({});displayed.clear();};
  async function claim(owner,account,signal){
    try{
      const res=await api.runtime.sendMessage({type:'claim',owner,account,useHistory:config.useHistory});
      if(signal.aborted)return false;
      if(res?.ok){restoreState(res.state);return true;}
      if(res?.ok===false)return null;
    }catch{/* session storage unavailable; keep only this document's state */}
    if(!signal.aborted)restoreState(snapshot());return false;
  }
  async function persist(owner,account,signal){
    if(signal.aborted)return;
    try{await api.runtime.sendMessage({type:'save',owner,account,useHistory:config.useHistory,state:snapshot()});}catch{/* degrade to in-tab memory */}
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
  // At most two requests per document, including cancelled/overlapping fills.
  const pageFetch=fetch.bind(window), limitRequest=E.createLimiter(2);
  function fetchInitialData(path, signal, metrics) {
    return limitRequest(async()=>{
      if(signal.aborted)throw new Error('Cancelled');
      if(Date.now()<blockedUntil)throw new Error('YouTube limited requests; try again later');
      const aborter=new AbortController();
      const abort=()=>aborter.abort(); signal.addEventListener('abort',abort,{once:true});
      const timer=setTimeout(abort,12000), started=performance.now();
      try {
        const url=new URL(path,'https://www.youtube.com');
        if(url.origin!=='https://www.youtube.com')throw new Error('Invalid origin');
        metrics.requests++;
        const res=await pageFetch(url.href,{credentials:'include',signal:aborter.signal,redirect:'error'});
        if(!res.ok){
          if((res.status===429||res.status===403)&&!signal.aborted)blockedUntil=Math.max(blockedUntil,Date.now()+60000);
          throw new Error(`HTTP ${res.status}`);
        }
        const length=res.headers.get('content-length');if(length!==null&&/^\d+$/.test(length)){metrics.reportedResponseBytes+=Number(length);metrics.sizedResponses++;}
        const html=await res.text();metrics.htmlChars+=html.length;
        if(html.length>15000000)throw new Error('Page too large');
        const parsing=performance.now();
        try{return initialData(html);}finally{metrics.parseMs+=performance.now()-parsing;}
      } finally {metrics.requestMs+=performance.now()-started;clearTimeout(timer);signal.removeEventListener('abort',abort);}
    },signal);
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
  function collectVideos(node, limit=160, out = [], seen = new Set()) {
    if (out.length>=limit || !node || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
      for (const n of node) {if(out.length>=limit)break;collectVideos(n,limit,out,seen); }
      return out;
    }
    for (const [key, val] of Object.entries(node)) {
      if(out.length>=limit)break;
      const v = parseRenderer(key, val);
      if (v) {
        if (validId(v.id) && v.title && !seen.has(v.id)) { seen.add(v.id); out.push(v); }
      } else {
        collectVideos(val,limit,out,seen);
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
      return Math.random()<0.45?topic:`${topic} ${pickN(FORMATS,1)[0]}${Math.random()<0.2?' '+(2008+Math.floor(Math.random()*18)):''}`;
    });
  }
  const neededSources=E.neededSources;
  const cachedSources=(s,allowStale=false)=>E.cachedSources(cache,s,allowStale);
  function limited(err){return /HTTP (429|403)|limited requests/.test(err?.message);}
  function sources(s,signal,metrics,options){
    const read=async(path,limit)=>{const data=await fetchInitialData(path,signal,metrics),t=performance.now();try{return collectVideos(data,limit);}finally{metrics.parseMs+=performance.now()-t;}};
    const readRelated=async id=>{const data=await fetchInitialData('/watch?v='+encodeURIComponent(id),signal,metrics),t=performance.now();try{return collectVideos(data.contents?.twoColumnWatchNextResults?.secondaryResults,80).filter(v=>v.id!==id);}finally{metrics.parseMs+=performance.now()-t;}};
    return E.acquireSources(s,{cache,recent,seedHistory,signal,metrics,read,readRelated,discoveryQueries,limited},options);
  }
  const LABELS = { subs: 'Subscribed', similar: 'Similar', random: 'Random' };

  function card(v, index=Infinity) {
    return h('div', { class: 'mf-card', 'data-video-id':v.id },
      h('a', { href: `/watch?v=${encodeURIComponent(v.id)}` },
        h('div', { class: 'mf-thumb' },
          h('img', { src: `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg`, loading: index<4?'eager':'lazy', fetchpriority: index<4?'high':'auto', decoding:'async', alt: '', referrerpolicy: 'no-referrer' }),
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
  function invalidate(){generation++;controller?.abort();controller=null;busy=false;revalidating=false;lease=null;clearTimeout(positionTimer);positionTimer=null;restoring=false;}
  function capturePosition(){
    const anchor=[...(activeBox?.querySelectorAll('.mf-card')||[])].find(el=>el.getBoundingClientRect().bottom>64);
    return E.cleanPosition({anchor:anchor?.dataset.videoId,offset:anchor?.getBoundingClientRect().top,y:window.scrollY});
  }
  function savePosition(){
    clearTimeout(positionTimer);positionTimer=null;
    if(restoring||(busy&&!revalidating)||!view||!activeBox||!visibleItems.length||!E.viewMatches(view,config)||location.pathname!=='/')return;
    const position=capturePosition();
    if(view.position.anchor===position.anchor&&Math.abs(view.position.offset-position.offset)<2&&Math.abs(view.position.y-position.y)<2)return;
    view={...view,position};
    if(lease)api.runtime.sendMessage({type:'position',...lease,useHistory:config.useHistory,viewId:view.id,position:view.position}).catch(()=>{});
  }
  window.addEventListener('scroll',()=>{
    if(!activeBox||!view||restoring||positionTimer!==null)return;
    positionTimer=setTimeout(savePosition,500);
  },{passive:true});
  function restorePosition(box,position,token){
    restoring=true;
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(token!==generation||box!==activeBox)return;
      if(restoring){
        const anchor=[...box.querySelectorAll('.mf-card')].find(el=>el.dataset.videoId===position.anchor);
        const y=anchor?window.scrollY+anchor.getBoundingClientRect().top-position.offset:position.y;
        window.scrollTo({top:Math.max(0,y),behavior:'instant'});
      }
      restoring=false;savePosition();
    }));
  }
  for(const name of ['wheel','touchstart','keydown','pointerdown'])window.addEventListener(name,()=>{restoring=false;},{passive:true,capture:true});
  function skeleton(grid,count){
    if(grid.querySelector('.mf-card'))return;
    grid.replaceChildren(...Array.from({length:Math.min(count,12)},()=>h('div',{class:'mf-skeleton','aria-hidden':'true'},h('div',{class:'mf-thumb'}),h('div',{class:'mf-line'}),h('div',{class:'mf-line mf-short'}))));
  }
  function clearSkeleton(grid){for(const node of grid.querySelectorAll('.mf-skeleton'))node.remove();}
  function feedStatus(items){const counts={subs:0,similar:0,random:0};for(const v of items)counts[v.src]++;return `${items.length} videos · ${counts.subs} subscribed · ${counts.similar} similar · ${counts.random} discovery`;}
  function renderView(grid,items){grid.replaceChildren(...items.map(card));visibleItems=[...items];displayed=new Set(items.map(v=>v.id));}

  function teardown(){invalidate();restoreOriginal();activeBox?.remove();activeBox=null;displayed.clear();visibleItems=[];}
  function remember(items){
    const now=Date.now(); for(const v of items){recent.delete(v.id);recent.set(v.id,now);}
    for(const [id,t] of recent)if(now-t>=E.RECENT_TTL)recent.delete(id);
    while(recent.size>500)recent.delete(recent.keys().next().value);
  }
  function controls(box,disabled){for(const b of box.querySelectorAll('button[data-action]'))b.disabled=disabled;}
  async function fill(box, mode='initial') {
    if(busy||!config.enabled||box!==activeBox||location.pathname!=='/'||accountChanged())return;
    const grid=box.querySelector('.mf-grid'), status=box.querySelector('.mf-status');
    const append=mode==='more', force=mode==='refresh';
    const metrics={mode,requests:0,cacheHits:0,htmlChars:0,reportedResponseBytes:0,sizedResponses:0,parseMs:0,requestMs:0,renderMs:0,firstCardsMs:null};const started=performance.now();
    const paint=fn=>{const t=performance.now();fn();metrics.renderMs+=performance.now()-t;if(metrics.firstCardsMs===null&&grid.querySelector('.mf-card'))metrics.firstCardsMs=performance.now()-started;};
    savePosition();lease=null;
    const token=++generation, c=new AbortController(),owner=crypto.randomUUID();controller=c;busy=true;controls(box,true);
    status.textContent=append?'Loading more videos…':force?'Refreshing your mix…':'Loading your mix…';box.setAttribute('aria-busy','true');skeleton(grid,config.total);
    const s=config, hint=accountSignal, current=()=>token===generation&&!c.signal.aborted&&box===activeBox&&location.pathname==='/'&&hint===accountHint();
    let claimed=false,account;
    const stale=()=>neededSources(s).some(k=>E.cacheUsable(cache.get(k),k,s.useHistory)&&!E.cacheFresh(cache.get(k)));
    const revalidate=async()=>{
      if(!stale()||Date.now()<blockedUntil)return;
      revalidating=true;
      const previousStatus=status.textContent;status.textContent=previousStatus+' · Updating cache…';
      try{await sources(s,c.signal,metrics);if(current())await persistState();}
      catch(err){if(current()&&limited(err))await persistState();}
      finally{if(token===generation){revalidating=false;status.textContent=previousStatus;}}
    };
    const persistState=()=>claimed&&current()?persist(owner,account,c.signal):Promise.resolve();
    try{
      account=await accountKey(hint);if(!current())return;
      claimed=await claim(owner,account,c.signal);if(!current()||claimed===null)return;
      lease=claimed?{owner,account}:null;
      if(mode==='initial'&&E.viewMatches(view,s)){
        paint(()=>renderView(grid,view.items));status.textContent=feedStatus(view.items)+' · Restored';applyOriginal(box);
        restorePosition(box,view.position,token);
        await revalidate();return;
      }
      if(append&&displayed.size>=E.MAX_VIEW){status.textContent='Feed limit reached. Shuffle or Refresh to start a new mix.';return;}
      if(mode==='settings'&&!E.viewMatches(view,s)){view=null;grid.replaceChildren();displayed.clear();visibleItems=[];restoreOriginal();skeleton(grid,s.total);await persistState();}

      if(force&&Date.now()<blockedUntil){status.textContent='YouTube limited requests. Try again later.';return;}
      if(force&&Date.now()-refreshAt<REFRESH_MS){status.textContent='Please wait 30 seconds between refreshes.';return;}
      if(force){cache.clear();seedHistory.clear();refreshAt=Date.now();await persistState();}
      if(!s.subsPct&&!s.similarPct&&!s.randomPct){view=null;grid.replaceChildren();displayed.clear();visibleItems=[];status.textContent='Enable at least one source in Mix Feed settings.';restoreOriginal();await persistState();return;}
      if(mode==='initial'&&stale()&&!s.useHistory){
        const saved=mix(cachedSources(s,true),s,new Set(),new Set(recent.keys()));
        if(saved.items.length===s.total){
          remember(saved.items);view=E.cleanView({id:crypto.randomUUID(),key:E.viewKey(s),time:Date.now(),items:saved.items,position:{y:0}});
          await persistState();if(!current())return;
          paint(()=>renderView(grid,view.items));status.textContent=feedStatus(view.items)+' · Cached';applyOriginal(box);
          await revalidate();return;
        }
      }
      if(mode==='shuffle'&&s.useHistory&&!E.cacheFresh(cache.get('history'))){status.textContent='Watch-history cache expired. Use Refresh to update it.';return;}
      const historyExpired=s.useHistory&&!E.cacheFresh(cache.get('history'));
      const {out,warnings}=await sources(s,c.signal,metrics,{cachedOnly:mode==='shuffle'||(append&&!historyExpired),historyOnly:append&&historyExpired,excluded:append?displayed:new Set()});
      if(!current())return;
      if(s.useHistory&&!E.cacheFresh(cache.get('history'))){status.textContent='Could not refresh watch history. Try Refresh or disable history in settings.';await persistState();return;}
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
          const extra=await sources(s,c.signal,metrics,{extend:true,targets,excluded});if(!current())return;
          Object.assign(out,extra.out);warnings.push(...extra.warnings);
          result=mix(out,s,excluded,recentIds,Math.random,{allowRecent:false});
        }
      }
      // Prefer a complete mix when fresh candidates are insufficient, but
      // never repeat an already displayed card in the same feed.
      if(result.items.length<s.total)result=mix(out,s,excluded,recentIds);
      if(!current())return;
      if(!result.items.length){
        if(!append&&!grid.querySelector('.mf-card')){grid.replaceChildren();displayed.clear();restoreOriginal();}
        status.textContent=append?'No more unique videos available. Try Refresh or Load more again in 30 seconds.':'No videos available. Try Refresh or change your sources.';
        if(warnings.length)status.textContent+=' ('+warnings.join('; ')+')';await persistState();return;
      }
      const previous=append?visibleItems:[];
      const added=result.items.slice(0,E.MAX_VIEW-previous.length);
      if(!added.length){status.textContent='Feed limit reached. Shuffle or Refresh to start a new mix.';return;}
      remember(added);
      const position=capturePosition();
      view=E.cleanView({id:crypto.randomUUID(),key:E.viewKey(s),time:Date.now(),items:[...previous,...added],position});
      // Save the ordered view before showing it; subsequent position updates
      // are small messages and cannot replace a newer snapshot.
      await persistState();if(!current())return;
      paint(()=>{if(append&&previous.length){clearSkeleton(grid);grid.append(...added.map(v=>card(v)));added.forEach(v=>displayed.add(v.id));visibleItems=[...view.items];}
      else renderView(grid,view.items);});
      status.textContent=feedStatus(view.items)+(warnings.length?' · '+warnings.join('; '):'');
      applyOriginal(box);savePosition();
    }catch(err){
      if(token!==generation)return;
      const rateLimited=limited(err);
      if(rateLimited)blockedUntil=Math.max(blockedUntil,Date.now()+60000);
      await persistState();
      if(!current())return;
      status.textContent=rateLimited?'YouTube limited requests. Try again later.':'Could not load the mix. Try Refresh.';
      if(!grid.querySelector('.mf-card'))restoreOriginal();
    }finally{
      // Local aggregate diagnostics only; never log URLs, video IDs or account hints.
      console.debug('[Mix Feed performance]',{...metrics,parseMs:Math.round(metrics.parseMs),requestMs:Math.round(metrics.requestMs),renderMs:Math.round(metrics.renderMs),firstCardsMs:metrics.firstCardsMs===null?null:Math.round(metrics.firstCardsMs),elapsedMs:Math.round(performance.now()-started),cancelled:c.signal.aborted});
      if(token===generation){clearSkeleton(grid);busy=false;controller=null;box.setAttribute('aria-busy','false');controls(box,false);if(hint!==accountHint())void resetAccount();else if(!restoring)savePosition();}}
  }
  function mount(){
    if(navigating||location.pathname!=='/'||!config.enabled){teardown();return;}
    if(accountChanged())return;
    const grid=document.querySelector(HOME);
    if(!grid||!grid.parentElement)return;
    if(activeBox?.isConnected&&activeBox.parentElement===grid.parentElement){applyOriginal(activeBox);return;}
    teardown();
    const button=(label,mode)=>h('button',{class:'mf-btn',type:'button','data-action':mode,onclick:()=>fill(box,mode)},label);
    const box=h('section',{id:'mixfeed','aria-label':'Mix Feed'},
      h('div',{class:'mf-head'},h('h2',{},'Mix Feed'),button('Shuffle','shuffle'),button('Refresh','refresh'),h('button',{class:'mf-btn',type:'button',onclick:()=>saveSettings({enabled:false})},'Turn off')),
      h('div',{class:'mf-status',role:'status','aria-live':'polite'}),h('div',{class:'mf-grid'}),
      h('div',{class:'mf-footer'},button('Load more','more')));
    activeBox=box;box.addEventListener('click',e=>{if(e.target.closest('.mf-card a'))savePosition();},true);grid.parentElement.insertBefore(box,grid);fill(box);
  }
  function scheduleMount(){if(mountTimer===null)mountTimer=setTimeout(()=>{mountTimer=null;mount();},0);}
  const observer=new MutationObserver(()=>{
    if(frame||navigating||!config.enabled||location.pathname!=='/')return;
    frame=requestAnimationFrame(()=>{
      frame=0;if(navigating||!config.enabled||location.pathname!=='/')return;
      if(accountChanged())return;
      const grid=document.querySelector(HOME);
      if(!grid){if(activeBox)teardown();return;}
      if(!activeBox?.isConnected||activeBox.parentElement!==grid.parentElement||(config.hideOriginal&&original&&original!==grid))scheduleMount();
    });
  });
  function stopObserver(){observer.disconnect();observing=false;if(frame)cancelAnimationFrame(frame);frame=0;clearTimeout(mountTimer);mountTimer=null;}
  function startObserver(){
    if(observing||navigating||!config.enabled||location.pathname!=='/')return;
    observer.observe(document.querySelector('ytd-app')||document.documentElement,{childList:true,subtree:true});
    const masthead=document.querySelector('ytd-masthead');if(masthead)observer.observe(masthead,{childList:true,subtree:true,attributes:true,attributeFilter:['src','href']});observing=true;
  }
  // SPA transitions keep session data, but cancel pending work and remove UI.
  document.addEventListener('yt-navigate-start',()=>{savePosition();navigating=true;stopObserver();teardown();});
  document.addEventListener('yt-navigate-finish',()=>{navigating=false;startObserver();scheduleMount();});
  window.addEventListener('pagehide',()=>{savePosition();stopObserver();teardown();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)savePosition();else if(config.enabled&&location.pathname==='/')scheduleMount();});
  window.addEventListener('focus',()=>{if(config.enabled&&location.pathname==='/')scheduleMount();});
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
