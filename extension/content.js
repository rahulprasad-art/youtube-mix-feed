// Mix Feed for YouTube — independent, local-only recommendation controls.
(() => {
  'use strict';
  const E = globalThis.MixFeedEngine;
  const {DEFAULTS, shuffle, validId, initialData, mix, settings: normalize} = E;
  const pickN = (arr,n) => shuffle(arr).slice(0,n);
  const text = t => t?.simpleText ?? t?.runs?.map(r=>r.text).join('') ?? '';
  const HOME = 'ytd-browse[page-subtype="home"]:not([hidden]) ytd-rich-grid-renderer';
  const REFRESH_MS = 5000;
  const MORE_FETCH_MS = 3000;
  const cache = new Map(), recent = new Map(), topicHistory = new Set(), seedHistory = new Set();
  let generation=0, controller=null, activeBox=null, original=null, refreshAt=0, displayed=new Set(), config=DEFAULTS;
  let busy=false, mountTimer=null, storageGeneration=0, blockedUntil=0, moreAt=0, navigating=false, frame=0, observing=false;
  const api=browser;
  const unknownAccount='unknown:'+crypto.randomUUID();
  // Changes whenever the feed is replaced, so an old Undo cannot add cards to a new one.
  let feedId=0;
  let view=null, visibleItems=[], lease=null, positionTimer=null, accountSignal=null, restoring=false, accountResetting=false;
  let revalidationJob=null,unknownTimer=null,unknownSince=null;
  const ACCOUNT_WAIT_MS=600;
  let activeCategory='All',savedCategory='All',like=null;
  const effective=()=>E.categorySettings(config,activeCategory);
  let mountNotice=null,mountTiming=null,observedMasthead=null,needsInitialFill=false;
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
    const previous=lease,next=accountHint();accountResetting=true;teardown(true);clearPrivate();activeCategory='All';
    try{if(previous&&next!==unknownAccount)await api.runtime.sendMessage({type:'reset',...previous,useHistory:config.useHistory});}catch{}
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
    ({refreshAt,moreAt,blockedUntil,view}=state);savedCategory=E.categoryName(config,state.category);like=state.like;
  }
  function snapshot(){return E.cleanState({cache:Object.fromEntries(cache),recent:[...recent],topics:[...topicHistory],seeds:[...seedHistory],refreshAt,moreAt,blockedUntil,view,category:activeCategory,like},Date.now(),config.useHistory);}
  const clearPrivate=()=>{restoreState({});displayed.clear();};
  async function claim(owner,account,signal){
    try{
      const res=await api.runtime.sendMessage({type:'claim',owner,account,useHistory:config.useHistory});
      if(signal.aborted)return false;
      if(res?.ok){if(res.transient){restoreState(snapshot());return false;}
        // A cancelled request can have observed a server backoff before it was
        // able to save. Keep the local cooldown when reclaiming this session.
        const localBlocked=blockedUntil,localRefresh=refreshAt,localMore=moreAt;
        restoreState(res.state);blockedUntil=Math.max(blockedUntil,localBlocked);refreshAt=Math.max(refreshAt,localRefresh);moreAt=Math.max(moreAt,localMore);return true;}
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
  // At most four requests per document, including cancelled/overlapping fills.
  const pageFetch=fetch.bind(window), limitRequest=E.createLimiter(4), dedupRequest=E.createDeduper();
  const clock=()=>performance.now();
  const round=n=>Math.round(n);
  function newMetrics(mode){
    const started=clock();
    return {mode,started,requests:0,cacheHits:0,htmlChars:0,reportedResponseBytes:0,sizedResponses:0,parseMs:0,renderMs:0,firstCardsMs:null,completeFeedMs:null,mountMs:null,accountKeyMs:null,claimMs:null,sourceTimings:{},requestTimings:[],restoredView:false,revalidation:null};
  }
  function markSource(m,k,out,kind){
    const t=clock()-m.started,entry=m.sourceTimings[k]||{firstReadyMs:null,lastSettledMs:null,updates:0};
    if(out[k]?.length&&entry.firstReadyMs===null)entry.firstReadyMs=round(t);
    Object.assign(entry,{lastSettledMs:round(t),updates:entry.updates+1,lastResult:kind,candidates:out[k]?.length||0});m.sourceTimings[k]=entry;
  }
  function report(m,elapsed,aborted){
    const rows=m.requestTimings.map(({queuedAt,startedAt,bodyEnd,parseEnd,...rest})=>({...rest,queuedAtMs:round(queuedAt),startedAtMs:startedAt===null?null:round(startedAt),queueWaitMs:startedAt===null?null:round(startedAt-queuedAt),networkMs:bodyEnd===null?null:round(bodyEnd-startedAt),bodyEndMs:bodyEnd===null?null:round(bodyEnd),parseEndMs:parseEnd===null?null:round(parseEnd)}));
    const active=m.requestTimings.filter(r=>r.bodyEnd!==null).map(r=>[r.startedAt,r.bodyEnd]);
    const {started,requestTimings,revalidation,...values}=m;
    return {...values,parseMs:round(m.parseMs),renderMs:round(m.renderMs),firstCardsMs:m.firstCardsMs===null?null:round(m.firstCardsMs),completeFeedMs:m.completeFeedMs===null?null:round(m.completeFeedMs),networkActiveMs:round(E.intervalUnion(active)),queueWaitTotalMs:rows.reduce((n,r)=>n+(r.queueWaitMs||0),0),requestTimings:rows,elapsedMs:round(elapsed),cancelled:aborted,...(revalidation?{revalidation}: {})};
  }
  function fetchInitialData(path, source, signal, metrics) {
    return dedupRequest(signal,path,()=>{
      const record={source,queuedAt:clock()-metrics.started,startedAt:null,bodyEnd:null,parseEnd:null,htmlChars:0,reportedResponseBytes:null,outcome:'queued'};
      metrics.requestTimings.push(record);
      return limitRequest(async()=>{
        if(signal.aborted)throw new Error('Cancelled');
        if(Date.now()<blockedUntil)throw new Error('YouTube limited requests; try again later');
        const aborter=new AbortController();
        const abort=()=>aborter.abort(); signal.addEventListener('abort',abort,{once:true});
        const timer=setTimeout(abort,12000);
        try {
          const url=new URL(path,'https://www.youtube.com');
          if(url.origin!=='https://www.youtube.com')throw new Error('Invalid origin');
          metrics.requests++;record.startedAt=clock()-metrics.started;record.outcome='network';
          const res=await pageFetch(url.href,{credentials:'include',signal:aborter.signal,redirect:'error'});
          if(!res.ok){
            if((res.status===429||res.status===403)&&!signal.aborted)blockedUntil=Math.max(blockedUntil,Date.now()+60000);
            record.outcome='HTTP '+res.status;throw new Error(`HTTP ${res.status}`);
          }
          const length=res.headers.get('content-length');if(length!==null&&/^\d+$/.test(length)){record.reportedResponseBytes=Number(length);metrics.reportedResponseBytes+=Number(length);metrics.sizedResponses++;}
          const html=await res.text();record.bodyEnd=clock()-metrics.started;record.htmlChars=html.length;metrics.htmlChars+=html.length;
          if(html.length>15000000)throw new Error('Page too large');
          const parsing=clock();
          try{const data=initialData(html);record.outcome='ok';return data;}finally{record.parseEnd=clock()-metrics.started;metrics.parseMs+=clock()-parsing;}
        } finally {
          if(record.startedAt!==null&&record.bodyEnd===null)record.bodyEnd=clock()-metrics.started;
          clearTimeout(timer);signal.removeEventListener('abort',abort);
        }
      },signal).catch(err=>{if(!record.outcome.startsWith('HTTP '))record.outcome=signal.aborted?'cancelled':'error';throw err;});
    });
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
        channelId: E.findChannelId([r.ownerText, r.shortBylineText, r.longBylineText]),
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
        channelId: E.findChannelId([rows, md?.image]),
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
  function discoveryQueries(s,n=4) {
    return Array.from({length:n},()=>{
      const topic=E.discoveryTopic(s,RANDOM_TOPICS,topicHistory);
      // Dedicated category queries are anchored in their topic; avoid adding
      // unrelated years or generic formats to a category-specific search.
      if(E.isMusicQuery(topic)||s.category!=='All'&&s.category!=='Discovery')return topic;
      return Math.random()<0.45?topic:`${topic} ${pickN(FORMATS,1)[0]}${Math.random()<0.2?' '+(2008+Math.floor(Math.random()*18)):''}`;
    });
  }
  const neededSources=E.neededSources;
  const cachedSources=(s,allowStale=false)=>E.cachedSources(E.scopedCache(cache,s),s,allowStale);
  function limited(err){return /HTTP (429|403)|limited requests/.test(err?.message);}
  function sources(s,signal,metrics,options,onProgress){
    const read=async(path,limit,source)=>{const data=await fetchInitialData(path,source,signal,metrics),t=clock();try{return collectVideos(data,limit);}finally{metrics.parseMs+=clock()-t;}};
    const readRelated=async id=>{const data=await fetchInitialData('/watch?v='+encodeURIComponent(id),'similar',signal,metrics),t=clock();try{return collectVideos(data.contents?.twoColumnWatchNextResults?.secondaryResults,80).filter(v=>v.id!==id);}finally{metrics.parseMs+=clock()-t;}};
    return E.acquireSources(s,{cache:E.scopedCache(cache,s),recent,seedHistory,signal,metrics,read,readRelated,discoveryQueries:n=>discoveryQueries(s,n),limited,onSource:(k,out,kind)=>{markSource(metrics,k,out,kind);onProgress?.(k,out,kind);}},options);
  }
  // Blocks are saved one at a time so quick clicks cannot overwrite each other.
  let blockQueue=Promise.resolve(),fillMode=null,openMenu=null,toastTimer=null;
  function changeBlocks(edit){
    const job=blockQueue.then(async()=>{
      const latest=await getSettings(),change=edit(latest);
      if(!change)return null;
      const before=config;config=normalize({...config,...change});
      const removed=applyBlocks();
      try{await saveSettings(Object.fromEntries(Object.keys(change).map(k=>[k,config[k]])));}
      catch(err){config=before;restoreCards(removed);throw err;}
      return removed;
    });
    blockQueue=job.catch(()=>{});return job;
  }
  // Remove newly blocked cards in place, keeping the rest of the feed as it is.
  function applyBlocks(){
    const box=activeBox;if(!box||needsInitialFill)return [];
    // Other operations fill reserved slots by index, so restart those instead.
    if(busy&&fillMode!=='more'){invalidate();fill(box,'settings');return [];}
    const blocked=E.blockFilter(config),removed=[],kept=[];
    visibleItems.forEach((item,index)=>{if(blocked(item))removed.push({item,index});else kept.push(item);});
    if(!removed.length)return [];
    const ids=new Set(removed.map(x=>x.item.id));
    for(const el of box.querySelectorAll('.mf-card'))if(ids.has(el.dataset.videoId))el.remove();
    visibleItems=kept;if(view)view={...view,items:[...kept]};
    if(!kept.length&&!busy){fill(box,'settings');return [];}
    if(!busy)box.querySelector('.mf-status').textContent=feedStatus(kept);
    applyOriginal(box);return removed;
  }
  function restoreCards(removed){
    if(!activeBox||!removed?.length)return;
    const blocked=E.blockFilter(config),items=[...visibleItems],shown=new Set(items.map(v=>v.id)),grid=activeBox.querySelector('.mf-grid');
    for(const {item,index} of removed){
      if(shown.has(item.id)||blocked(item))continue;
      const next=items[index];items.splice(index,0,item);
      const before=next&&[...grid.querySelectorAll('.mf-card')].find(el=>el.dataset.videoId===next.id);
      if(before)grid.insertBefore(card(item),before);else grid.append(card(item));
    }
    visibleItems=items;displayed=new Set([...displayed,...items.map(v=>v.id)]);if(view)view={...view,items:[...items]};
    if(!busy)activeBox.querySelector('.mf-status').textContent=feedStatus(items);
  }
  function closeMenu(focus=false){
    if(!openMenu)return;
    const {menu,button}=openMenu;openMenu=null;menu.remove();button.setAttribute('aria-expanded','false');if(focus)button.focus();
  }
  function hideToast(){clearTimeout(toastTimer);toastTimer=null;const el=activeBox?.querySelector('.mf-toast');el?.replaceChildren();el?.classList.remove('mf-show');}
  function toast(message,undo){
    const el=activeBox?.querySelector('.mf-toast');if(!el)return;
    clearTimeout(toastTimer);
    el.replaceChildren(h('span',{},message),...(undo?[h('button',{class:'mf-undo',type:'button',onclick:undo},'Undo')]:[]));
    el.classList.add('mf-show');toastTimer=setTimeout(hideToast,8000);
  }
  const shorten=value=>value.length>40?value.slice(0,39)+'…':value;
  async function block(key,entry,message,limit){
    closeMenu();
    const same=key==='hiddenVideos'?x=>x.id===entry.id:x=>E.fold(x)===E.fold(entry);
    try{
      let full=false;
      const removed=await changeBlocks(s=>{
        if(s[key].some(same))return null;
        if(limit&&s[key].length>=limit){full=true;return null;}
        return {[key]:[...s[key],entry]};
      });
      if(full){toast('Your block list is full. Remove an entry in the Mix Feed popup.');return;}
      if(!removed){toast('Already blocked.');return;}
      const shownFeed=feedId;
      toast(message,async()=>{
        hideToast();
        try{await changeBlocks(s=>({[key]:s[key].filter(x=>!same(x))}));if(shownFeed===feedId)restoreCards(removed);}
        catch{toast('Could not undo. Try the Mix Feed popup.');}
      });
    }catch{toast('Could not save. Please try again.');}
  }
  function moreLike(v){
    const box=activeBox;closeMenu();if(!box)return;
    hideToast();like={id:v.id,title:v.title};
    selectCategory(box,'like:'+v.id);window.scrollTo({top:0,behavior:'instant'});
  }
  const categoryLabel=name=>E.likeSeed(name)?'More like '+(like?.title?'“'+shorten(like.title)+'”':'this'):name;
  function toggleMenu(v,button,holder){
    const wasOpen=openMenu?.button===button;closeMenu();if(wasOpen)return;
    const input=h('input',{class:'mf-word',type:'text',maxlength:'60',placeholder:'Word or phrase','aria-label':'Word or phrase to block in titles'});
    const submit=e=>{e?.preventDefault?.();const word=input.value.trim();if(word)block('blockedWords',word,`Blocking titles with “${shorten(word)}”`,E.MAX_WORDS);else input.focus();};
    const menu=h('div',{class:'mf-menu',role:'group','aria-label':'Video options'},
      h('button',{type:'button','data-block':'like',onclick:()=>moreLike(v)},'More like this'),
      h('button',{type:'button','data-block':'video',onclick:()=>block('hiddenVideos',{id:v.id,title:v.title},'Video hidden')},'Hide this video'),
      v.channel?h('button',{type:'button','data-block':'channel',onclick:()=>block('blockedChannels',v.channel,`Blocking ${shorten(v.channel)}`,E.MAX_CHANNELS)},'Never show '+shorten(v.channel)):null,
      h('form',{onsubmit:submit},input,h('button',{type:'submit','data-block':'word'},'Block')));
    // Keep typing away from YouTube's keyboard shortcuts.
    for(const name of ['keydown','keypress','keyup'])menu.addEventListener(name,e=>{e.stopPropagation();if(name==='keydown'&&e.key==='Escape')closeMenu(true);});
    holder.append(menu);button.setAttribute('aria-expanded','true');openMenu={menu,button,holder};
    menu.querySelector('button')?.focus?.();
  }
  document.addEventListener('click',e=>{if(openMenu&&!openMenu.holder.contains(e.target))closeMenu();},true);
  document.addEventListener('keydown',e=>{if(openMenu&&e.key==='Escape')closeMenu(true);});

  const LABELS = { subs: 'Subscribed', similar: 'Similar', random: 'Discovery' };

  function card(v, index=Infinity) {
    const more=h('button',{class:'mf-more',type:'button','aria-label':'Options for '+v.title,title:'More like this or hide','aria-expanded':'false',onclick:()=>toggleMenu(v,more,holder)},'⋮');
    const holder=h('div',{class:'mf-actions'},more);
    return h('div', { class: 'mf-card', 'data-video-id':v.id },
      h('a', { class: 'mf-video', href: `/watch?v=${encodeURIComponent(v.id)}` },
        h('div', { class: 'mf-thumb' },
          h('img', { src: `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg`, loading: index<4?'eager':'lazy', fetchpriority: index<4?'high':'auto', decoding:'async', alt: '', referrerpolicy: 'no-referrer' }),
          h('span', { class: `mf-tag mf-${v.src}` }, v.src==='random'&&activeCategory!=='All'?activeCategory:LABELS[v.src]),
          v.duration ? h('span', { class: 'mf-dur' }, v.duration) : null,
        ),
        h('div', { class: 'mf-title', title: v.title }, v.title),
      ),
      h('div', { class: 'mf-sub' }, E.channelId(v.channelId) ? h('a', { class: 'mf-channel', href: '/channel/' + v.channelId }, v.channel) : v.channel),
      v.meta ? h('div', { class: 'mf-sub' }, v.meta) : null,
      v.why ? h('div', { class: 'mf-sub mf-why', title: v.why }, v.why) : null,
      holder,
    );
  }


  function restoreOriginal(){if(original)original.classList.remove('mf-hidden-original');original=null;}
  // Ask once whether to hide YouTube's feed, after there is a mix to compare it with.
  function syncOffer(box){
    const shown=box.querySelector('.mf-offer');
    if(config.hideOriginal||config.hideOffered){shown?.remove();return;}
    if(shown||!box.querySelector('.mf-card'))return;
    const answer=values=>saveSettings({...values,hideOffered:true}).catch(()=>toast('Could not save. Please try again.'));
    box.insertBefore(h('div',{class:'mf-offer'},
      h('span',{},"Hide YouTube's own recommendations below this feed?"),
      h('button',{class:'mf-btn',type:'button','data-offer':'hide',onclick:()=>answer({hideOriginal:true})},'Hide them'),
      h('button',{class:'mf-btn',type:'button','data-offer':'keep',onclick:()=>answer({})},'Keep both')),box.querySelector('.mf-status'));
  }
  function applyOriginal(box){
    const grid=document.querySelector(HOME);
    const target=config.enabled&&config.hideOriginal&&grid&&box.isConnected&&box.querySelector('.mf-card')?grid:null;
    if(original!==target){restoreOriginal();original=target;}
    if(original&&!original.classList.contains('mf-hidden-original'))original.classList.add('mf-hidden-original');
    syncOffer(box);
  }
  // Fetch the next batch while the user is still reading this one. Load more
  // then waits for this job instead of starting over. At most once per batch.
  let prefetchJob=null,prefetchedView=null;
  function stopPrefetch(){prefetchJob?.controller.abort();prefetchJob=null;}
  function prefetchMore(){
    const box=activeBox,s=effective(),now=Date.now();
    if(!box||busy||prefetchJob||revalidationJob||!view||view.id===prefetchedView||displayed.size>=E.MAX_VIEW||document.hidden||now<blockedUntil||now-moreAt<MORE_FETCH_MS)return;
    if(s.useHistory&&!E.cacheFresh(cache.get('history')))return;
    const targets=['similar','random'].filter(k=>E.weights(s)[k]>0);if(!targets.length)return;
    prefetchedView=view.id;
    if(mix(cachedSources(s,!s.useHistory),s,displayed,new Set(recent.keys()),Math.random,{allowRecent:false}).items.length>=s.total)return;
    const job={controller:new AbortController()},signal=job.controller.signal,held=lease,hint=accountSignal,metrics=newMetrics('prefetch');
    const valid=()=>!signal.aborted&&box===activeBox&&hint===accountHint();
    prefetchJob=job;moreAt=now;
    job.done=(async()=>{
      try{await sources(s,signal,metrics,{extend:true,targets,excluded:displayed});}catch{/* Load more reports any lasting problem */}
      finally{
        if(held&&valid())await persist(held.owner,held.account,signal);
        console.debug('[Mix Feed performance]',report(metrics,clock()-metrics.started,signal.aborted));
        if(prefetchJob===job)prefetchJob=null;
      }
    })();
  }
  const nearEnd=()=>activeBox?.querySelector('.mf-footer')?.getBoundingClientRect().top<window.innerHeight*3;
  function stopRevalidation(){revalidationJob?.controller.abort();revalidationJob=null;}
  function clearAccountWait(){clearTimeout(unknownTimer);unknownTimer=null;unknownSince=null;}
  function invalidate(){closeMenu();stopPrefetch();stopRevalidation();clearAccountWait();mountNotice=null;mountTiming=null;generation++;controller?.abort();controller=null;busy=false;lease=null;clearTimeout(positionTimer);positionTimer=null;restoring=false;}
  function capturePosition(){
    const anchor=[...(activeBox?.querySelectorAll('.mf-card')||[])].find(el=>el.getBoundingClientRect().bottom>64);
    return E.cleanPosition({anchor:anchor?.dataset.videoId,offset:anchor?.getBoundingClientRect().top,y:window.scrollY});
  }
  function savePosition(){
    clearTimeout(positionTimer);positionTimer=null;
    if(restoring||busy||!view||!activeBox||!visibleItems.length||!E.viewMatches(view,effective())||location.pathname!=='/')return;
    const position=capturePosition();
    if(view.position.anchor===position.anchor&&Math.abs(view.position.offset-position.offset)<2&&Math.abs(view.position.y-position.y)<2)return;
    view={...view,position};
    if(lease)api.runtime.sendMessage({type:'position',...lease,useHistory:config.useHistory,viewId:view.id,position:view.position}).catch(()=>{});
  }
  window.addEventListener('scroll',()=>{
    if(!activeBox||!view||restoring||positionTimer!==null)return;
    positionTimer=setTimeout(()=>{savePosition();if(nearEnd())prefetchMore();},250);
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
  function placeholder(){return h('div',{class:'mf-skeleton','aria-hidden':'true'},h('div',{class:'mf-thumb'}),h('div',{class:'mf-line'}),h('div',{class:'mf-line mf-short'}));}
  function skeleton(grid,count){
    if(grid.querySelector('.mf-card'))return;
    grid.replaceChildren(...Array.from({length:Math.min(count,12)},placeholder));
  }
  function slotItems(slots){return slots.map(x=>x.item).filter(Boolean);}
  function paintSlots(grid,slots,items,overflow=false){
    const changed=E.placeSlots(slots,items,overflow);
    for(const i of changed)grid.children[i]?.replaceWith(card(slots[i].item,i));
    return changed.length;
  }
  function waitForMount(box,signal){
    if(box.isConnected)return Promise.resolve(true);
    return new Promise(resolve=>{
      let timer;
      const done=ok=>{clearTimeout(timer);signal.removeEventListener('abort',abort);if(mountNotice===notice)mountNotice=null;resolve(ok);};
      const abort=()=>done(false),notice=()=>done(true);
      mountNotice=notice;signal.addEventListener('abort',abort,{once:true});timer=setTimeout(abort,15000);
      if(signal.aborted)abort();else if(box.isConnected)notice();
    });
  }
  function clearSkeleton(grid){for(const node of grid.querySelectorAll('.mf-skeleton'))node.remove();}
  function feedStatus(items){if(activeCategory!=='All')return `${items.length} videos · ${categoryLabel(activeCategory)}`;const counts={subs:0,similar:0,random:0};for(const v of items)counts[v.src]++;return `${items.length} videos · ${counts.subs} subscribed · ${counts.similar} similar · ${counts.random} discovery`;}
  function renderView(grid,items){grid.replaceChildren(...items.map(card));visibleItems=[...items];displayed=new Set(items.map(v=>v.id));}

  function teardown(keepShell=false){
    invalidate();hideToast();feedId++;restoreOriginal();displayed.clear();visibleItems=[];
    if(keepShell&&activeBox?.isConnected&&config.enabled&&!navigating&&location.pathname==='/'){
      needsInitialFill=true;activeBox.querySelector('.mf-grid').replaceChildren();
      activeBox.querySelector('.mf-status').textContent='Checking YouTube session…';
      activeBox.setAttribute('aria-busy','true');controls(activeBox,true);
    }else{activeBox?.remove();activeBox=null;needsInitialFill=false;}
  }
  function remember(items){
    const now=Date.now(); for(const v of items){recent.delete(v.id);recent.set(v.id,now);}
    for(const [id,t] of recent)if(now-t>=E.RECENT_TTL)recent.delete(id);
    while(recent.size>500)recent.delete(recent.keys().next().value);
  }
  function syncCategories(box){
    const bar=box.querySelector('.mf-categories');if(!bar)return;
    // Avoid replacing the focused chip during ordinary refreshes.
    const labels=E.categories(config);if(E.likeSeed(activeCategory))labels.splice(1,0,activeCategory);
    const signature=JSON.stringify(labels.map(categoryLabel));
    if(bar.getAttribute('data-category-list')!==signature){
      bar.setAttribute('data-category-list',signature);
      bar.replaceChildren(...labels.map(label=>h('button',{class:'mf-category',type:'button','data-category':label,'aria-pressed':String(label===activeCategory),onclick:()=>selectCategory(box,label)},categoryLabel(label))));
    }
    for(const chip of bar.querySelectorAll('button'))chip.setAttribute('aria-pressed',String(chip.getAttribute('data-category')===activeCategory));
  }
  function selectCategory(box,label){
    if(box!==activeBox||!config.enabled||accountResetting||needsInitialFill||label===activeCategory)return;
    if(accountChanged())return;
    savePosition();invalidate();activeCategory=E.categoryName(config,label);syncCategories(box);
    // Never leave cards from a different category visible during acquisition.
    view=null;visibleItems=[];displayed.clear();box.querySelector('.mf-grid').replaceChildren();restoreOriginal();
    fill(box,'category');
  }
  function controls(box,disabled){for(const b of box.querySelectorAll('button[data-mixfeed-action]'))b.disabled=disabled;}
  async function fill(box, mode='initial') {
    if(busy||!config.enabled||box!==activeBox||location.pathname!=='/'||accountChanged())return;
    const grid=box.querySelector('.mf-grid'), status=box.querySelector('.mf-status');
    const append=mode==='more', force=mode==='refresh';
    const metrics=newMetrics(mode),started=metrics.started;let foregroundEnd=null,slots=null,painted=false,requestRevalidation=false,subsSettled=false,pendingRandom=null;
    const first=()=>{if(painted&&box.isConnected&&metrics.firstCardsMs===null&&grid.querySelector('.mf-card'))metrics.firstCardsMs=clock()-started;};
    const paint=fn=>{const t=clock();fn();painted=true;metrics.renderMs+=clock()-t;first();};
    const finishForeground=()=>{if(foregroundEnd===null)foregroundEnd=clock()-started;};
    const complete=()=>{first();metrics.completeFeedMs??=metrics.firstCardsMs??clock()-started;finishForeground();};
    const ready=append?prefetchJob?.done:null;if(!append)stopPrefetch();
    stopRevalidation();savePosition();lease=null;
    const token=++generation, c=new AbortController(),owner=crypto.randomUUID();controller=c;busy=true;fillMode=mode;if(!append){closeMenu();feedId++;}controls(box,true);
    status.textContent=append?'Loading more videos…':force?'Refreshing your mix…':'Loading your mix…';box.setAttribute('aria-busy','true');skeleton(grid,config.total);
    let s=effective(), pool=E.scopedCache(cache,s);const hint=accountSignal, current=()=>token===generation&&!c.signal.aborted&&box===activeBox&&location.pathname==='/'&&hint===accountHint();
    mountTiming=()=>{if(current()){metrics.mountMs??=round(clock()-started);first();}};
    if(box.isConnected)mountTiming();
    const mounted=async()=>{
      if(!await waitForMount(box,c.signal)||!current()){
        if(current()){grid.replaceChildren();status.textContent='Homepage not ready. Try Refresh when it loads.';restoreOriginal();}
        return false;
      }
      mountTiming?.();return true;
    };
    const paintSource=(k,out)=>{
      const items=E.progressivePick(out,s,k,slots,new Set([...recent].filter(([,t])=>Date.now()-t<E.RECENT_TTL).map(([id])=>id)));
      if(!items.length)return;
      paint(()=>paintSlots(grid,slots,items));
      status.textContent=feedStatus(slotItems(slots))+' · Loading more sources…';
    };
    const progress=(k,out,kind)=>{
      if(!slots||!current())return;
      // Do not label a subscribed video as discovery just because search won the race.
      if(k==='random'&&s.subsPct>0&&!subsSettled){if(kind!=='error')pendingRandom=out;return;}
      if(k==='subs')subsSettled=true;
      if(kind!=='error')paintSource(k,out);
      if(k==='subs'&&pendingRandom){paintSource('random',pendingRandom);pendingRandom=null;}
    };
    let claimed=false,account;
    const stale=()=>neededSources(s).some(k=>E.cacheUsable(pool.get(k),k,s.useHistory)&&!E.cacheFresh(pool.get(k)));
    // Schedule after the foreground finally releases controls. The new job has
    // its own cancellation scope; a newer fill, navigation or consent change
    // aborts it before it can commit stale session data or touch the UI.
    const revalidate=()=>{requestRevalidation=true;};
    const startRevalidation=()=>{
      if(!current()||!stale()||Date.now()<blockedUntil)return;
      const job={controller:new AbortController()};revalidationJob=job;
      const signal=job.controller.signal,background=newMetrics('revalidation');
      const valid=()=>revalidationJob===job&&!signal.aborted&&current();
      const save=()=>valid()&&claimed?persist(owner,account,signal):Promise.resolve();
      void (async()=>{
        try{await sources(s,signal,background);await save();}
        catch(err){if(valid()&&limited(err))await save();}
        finally{
          console.debug('[Mix Feed performance]',{...report(background,clock()-background.started,signal.aborted),parentMode:mode,offsetMs:round(background.started-started)});
          if(revalidationJob===job)revalidationJob=null;
        }
      })();
    };
    const persistState=()=>claimed&&current()?persist(owner,account,c.signal):Promise.resolve();
    try{
      // Finish before claiming: the claim reloads the saved pools.
      if(ready){await ready;if(!current())return;}
      const hashing=clock();account=await accountKey(hint);metrics.accountKeyMs=round(clock()-hashing);if(!current())return;
      const chosenLike=like,claiming=clock();claimed=await claim(owner,account,c.signal);metrics.claimMs=round(clock()-claiming);if(!current()||claimed===null)return;
      lease=claimed?{owner,account}:null;
      // Claiming loads the saved session, which may hold an older choice.
      if(mode!=='initial'||!claimed)like=chosenLike;
      if(mode==='initial'&&claimed)activeCategory=savedCategory;
      activeCategory=E.categoryName(config,activeCategory);s=effective();pool=E.scopedCache(cache,s);syncCategories(box);
      // Blocks may have changed since this view was saved.
      if(view){const blocked=E.blockFilter(s),items=view.items.filter(v=>!blocked(v));view=items.length?{...view,items}:null;}
      if(mode==='category'){
        view=null;await persistState();if(!current())return;
      }
      if(mode==='initial'&&E.viewMatches(view,s)){
        if(!await mounted())return;metrics.restoredView=true;paint(()=>renderView(grid,view.items));complete();status.textContent=feedStatus(view.items)+' · Restored';applyOriginal(box);
        restorePosition(box,view.position,token);
        revalidate();return;
      }
      if(append&&displayed.size>=E.MAX_VIEW){status.textContent='Feed limit reached. Shuffle or Refresh to start a new mix.';return;}
      if(mode==='settings'&&!E.viewMatches(view,s)){view=null;grid.replaceChildren();displayed.clear();visibleItems=[];restoreOriginal();skeleton(grid,s.total);await persistState();}

      if(force&&Date.now()<blockedUntil){status.textContent='YouTube limited requests. Try again later.';return;}
      if(force&&Date.now()-refreshAt<REFRESH_MS){const seconds=Math.ceil((REFRESH_MS-(Date.now()-refreshAt))/1000);status.textContent=`Refresh available in ${seconds} second${seconds===1?'':'s'}. Shuffle is available now.`;return;}
      if(force){for(const k of neededSources(s))pool.delete(k);if(activeCategory==='All')seedHistory.clear();refreshAt=Date.now();await persistState();}
      if(!s.subsPct&&!s.similarPct&&!s.randomPct){view=null;grid.replaceChildren();displayed.clear();visibleItems=[];status.textContent='Enable at least one source in Mix Feed settings.';restoreOriginal();await persistState();return;}
      if((mode==='initial'||mode==='category')&&stale()&&!s.useHistory){
        const saved=mix(cachedSources(s,true),s,new Set(),new Set(recent.keys()));
        if(saved.items.length===s.total){
          const pools=cachedSources(s,true);for(const k of neededSources(s))if(E.cacheUsable(pool.get(k),k,s.useHistory)){metrics.cacheHits++;markSource(metrics,k,pools,E.cacheFresh(pool.get(k))?'cache':'stale');}
          remember(saved.items);view=E.cleanView({id:crypto.randomUUID(),key:E.viewKey(s),time:Date.now(),items:saved.items,position:{y:0}});
          await persistState();if(!current())return;
          if(!await mounted())return;paint(()=>renderView(grid,view.items));complete();status.textContent=feedStatus(view.items)+' · Cached';applyOriginal(box);
          revalidate();return;
        }
      }
      if(mode==='shuffle'&&s.useHistory&&!E.cacheFresh(cache.get('history'))){status.textContent='Watch-history cache expired. Use Refresh to update it.';return;}
      const historyExpired=s.useHistory&&!E.cacheFresh(cache.get('history'));
      if((mode==='initial'||mode==='category')&&(!s.useHistory||E.cacheFresh(cache.get('history')))&&!grid.querySelector('.mf-card')){
        slots=E.progressiveSlots(s);grid.replaceChildren(...slots.map(placeholder));
      }
      const {out,warnings}=await sources(s,c.signal,metrics,{cachedOnly:mode==='shuffle'||(append&&!historyExpired),allowStale:(mode==='shuffle'||append)&&!s.useHistory,historyOnly:append&&historyExpired,excluded:append?displayed:new Set()},progress);
      if(!current())return;
      if(s.useHistory&&!E.cacheFresh(cache.get('history'))){status.textContent='Could not refresh watch history. Try Refresh or disable history in settings.';await persistState();return;}
      const excluded=append?displayed:new Set(), recentIds=new Set(recent.keys());
      let result=mix(out,s,excluded,recentIds,Math.random,{allowRecent:false,locked:slots?slotItems(slots):[]});
      // Load more uses unused cached candidates first. Fetch at most two new
      // related pages and two discovery searches if the pool is too small.
      if(append&&result.items.length<s.total&&Date.now()>=blockedUntil&&Date.now()-moreAt>=MORE_FETCH_MS){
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
      if(result.items.length<s.total)result=mix(out,s,excluded,recentIds,Math.random,{locked:slots?slotItems(slots):[]});
      if(!current())return;
      // A block added while this batch was loading must also apply to it.
      if(append){const blocked=E.blockFilter(config);result.items=result.items.filter(v=>!blocked(v));}
      if(!result.items.length){
        if(!append&&!grid.querySelector('.mf-card')){grid.replaceChildren();displayed.clear();restoreOriginal();}
        status.textContent=append?'No more unique videos available. Try Refresh or Load more again in a few seconds.':'No videos available. Try Refresh or change your sources.';
        if(warnings.length)status.textContent+=' ('+warnings.join('; ')+')';await persistState();if(mode==='shuffle'&&!s.useHistory)revalidate();return;
      }
      if(!await mounted())return;
      const previous=append?visibleItems:[];
      if(slots){paint(()=>{paintSlots(grid,slots,result.items,true);clearSkeleton(grid);});metrics.completeFeedMs=clock()-started;result.items=slotItems(slots);}
      const added=result.items.slice(0,E.MAX_VIEW-previous.length);
      if(!added.length){status.textContent='Feed limit reached. Shuffle or Refresh to start a new mix.';return;}
      remember(added);
      const position=capturePosition();
      view=E.cleanView({id:crypto.randomUUID(),key:E.viewKey(s),time:Date.now(),items:[...previous,...added],position});
      // Save the final ordered view; progressive cards already on screen keep
      // their positions. Subsequent position updates cannot replace a newer snapshot.
      await persistState();if(!current())return;
      paint(()=>{if(slots){visibleItems=[...view.items];displayed=new Set(visibleItems.map(v=>v.id));}
      else if(append&&previous.length){clearSkeleton(grid);grid.append(...added.map(v=>card(v)));added.forEach(v=>displayed.add(v.id));visibleItems=[...view.items];}
      else renderView(grid,view.items);});
      complete();status.textContent=feedStatus(view.items)+(warnings.length?' · '+warnings.join('; '):'');
      applyOriginal(box);savePosition();
      if(mode==='shuffle'&&!s.useHistory)revalidate();
    }catch(err){
      if(token!==generation||!current())return;
      if(slots&&slotItems(slots).length){
        const items=slotItems(slots);remember(items);visibleItems=items;displayed=new Set(items.map(v=>v.id));
        view=E.cleanView({id:crypto.randomUUID(),key:E.viewKey(s),time:Date.now(),items,position:capturePosition()});
      }
      const rateLimited=limited(err);
      await persistState();
      if(!current())return;
      status.textContent=rateLimited?'YouTube limited requests. Try again later.':'Could not load the mix. Try Refresh.';
      if(!grid.querySelector('.mf-card'))restoreOriginal();
    }finally{
      // Local aggregate diagnostics only; never log URLs, video IDs or account hints.
      console.debug('[Mix Feed performance]',{...report(metrics,foregroundEnd??clock()-started,c.signal.aborted),operationMs:round(clock()-started)});
      if(token===generation){mountTiming=null;clearSkeleton(grid);busy=false;controller=null;box.setAttribute('aria-busy','false');controls(box,false);if(hint!==accountHint())void resetAccount();else {if(!restoring)savePosition();if(requestRevalidation)startRevalidation();}}}
  }
  function mount(){
    if(navigating||location.pathname!=='/'||!config.enabled){teardown();return;}
    if(accountChanged())return;
    const grid=document.querySelector(HOME);
    if(!activeBox){
      // Mount the controls as soon as the homepage is ready, independently
      // of the account check. No candidate data is exposed before claiming.
      if(accountSignal===unknownAccount&&!grid?.parentElement)return;
      const button=(label,mode)=>h('button',{class:'mf-btn',type:'button','data-mixfeed-action':mode,onclick:()=>fill(box,mode)},label);
      const box=h('section',{id:'mixfeed','aria-label':'Mix Feed','aria-busy':'true'},
        h('div',{class:'mf-toolbar'},h('div',{class:'mf-head'},h('h2',{},'Mix Feed'),button('Shuffle','shuffle'),button('Refresh','refresh'),h('button',{class:'mf-btn',type:'button',onclick:()=>saveSettings({enabled:false})},'Turn off')),
        h('div',{class:'mf-categories',role:'group','aria-label':'Discovery categories'})),
        h('div',{class:'mf-status',role:'status','aria-live':'polite'},'Checking YouTube session…'),h('div',{class:'mf-grid'}),
        h('div',{class:'mf-footer',onpointerenter:prefetchMore},button('Load more','more')),h('div',{class:'mf-toast',role:'status','aria-live':'polite'}));
      activeBox=box;syncCategories(box);needsInitialFill=true;controls(box,true);skeleton(box.querySelector('.mf-grid'),config.total);
      box.addEventListener('click',e=>{if(e.target.closest('.mf-card a'))savePosition();},true);
      // Left and middle clicks both open the video.
      const opened=e=>{
        const id=e.button<2&&config.skipOpened&&e.target.closest('.mf-video')?.parentElement?.dataset.videoId;
        if(id)api.runtime.sendMessage({type:'opened',id}).catch(()=>{});
      };
      box.addEventListener('click',opened,true);box.addEventListener('auxclick',opened,true);
    }
    if(grid?.parentElement&&(!activeBox.isConnected||activeBox.parentElement!==grid.parentElement||grid.previousElementSibling!==activeBox)){
      grid.parentElement.insertBefore(activeBox,grid);mountTiming?.();mountNotice?.();
    }
    if(activeBox.isConnected)applyOriginal(activeBox);
    if(!needsInitialFill)return;
    if(accountSignal===unknownAccount){
      if(!grid?.parentElement)return;
      if(document.querySelector('ytd-masthead')){
        unknownSince??=clock();
        const remaining=ACCOUNT_WAIT_MS-(clock()-unknownSince);
        if(remaining>0){if(unknownTimer===null)unknownTimer=setTimeout(()=>{unknownTimer=null;scheduleMount();},remaining);return;}
      }
    }else clearAccountWait();
    needsInitialFill=false;
    // Recognized sessions may still acquire candidates before the grid exists.
    fill(activeBox);
  }
  function scheduleMount(){if(mountTimer===null)mountTimer=setTimeout(()=>{mountTimer=null;mount();},0);}
  const observer=new MutationObserver(()=>{
    if(frame||navigating||!config.enabled||location.pathname!=='/')return;
    frame=requestAnimationFrame(()=>{
      frame=0;if(navigating||!config.enabled||location.pathname!=='/')return;
      observeMasthead();if(accountChanged())return;
      const grid=document.querySelector(HOME);
      if(!grid){if(!activeBox&&accountSignal!==unknownAccount)scheduleMount();return;}
      if(!activeBox?.isConnected||activeBox.parentElement!==grid.parentElement||grid.previousElementSibling!==activeBox||(config.hideOriginal&&original&&original!==grid))scheduleMount();
    });
  });
  function stopObserver(){clearAccountWait();observer.disconnect();observedMasthead=null;observing=false;if(frame)cancelAnimationFrame(frame);frame=0;clearTimeout(mountTimer);mountTimer=null;}
  function observeMasthead(){
    const masthead=document.querySelector('ytd-masthead');
    if(masthead&&masthead!==observedMasthead){observer.observe(masthead,{childList:true,subtree:true,attributes:true,attributeFilter:['src','href']});observedMasthead=masthead;}
  }
  function startObserver(){
    if(observing||navigating||!config.enabled||location.pathname!=='/')return;
    observer.observe(document.querySelector('ytd-app')||document.documentElement,{childList:true,subtree:true});
    observeMasthead();observing=true;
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
      const blocksChanged=JSON.stringify(E.BLOCK_KEYS.map(k=>next[k]))!==JSON.stringify(E.BLOCK_KEYS.map(k=>config[k]));
      if(privacyChanged){stopObserver();teardown();clearPrivate();}
      config=next;activeCategory=E.categoryName(config,activeCategory);if(activeBox)syncCategories(activeBox);
      if(!config.enabled){activeCategory='All';stopObserver();teardown();return;}
      startObserver();
      if(activeBox&&!needsInitialFill){
        if(Object.keys(changes).every(k=>['hideOriginal','hideOffered','openedVideos'].includes(k)||E.BLOCK_KEYS.includes(k))){applyOriginal(activeBox);if(blocksChanged)applyBlocks();}
        else{invalidate();fill(activeBox,'settings');}
      }else scheduleMount();
    }catch{stopObserver();teardown();}
  });
  const initToken=storageGeneration;
  getSettings().then(s=>{if(initToken===storageGeneration){config=s;startObserver();mount();}}).catch(()=>{stopObserver();teardown();});
})();
