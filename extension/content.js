// Mix Feed for YouTube — independent, local-only recommendation controls.
(() => {
  'use strict';
  const E = globalThis.MixFeedEngine, T = globalThis.MixFeedTopics, P = globalThis.MixFeedPreferences, N = globalThis.MixFeedNetwork;
  const {DEFAULTS, validId, initialData, mix, settings: normalize} = E;
  const text = t => t?.simpleText ?? t?.runs?.map(r=>r.text).join('') ?? '';
  const HOME = 'ytd-browse[page-subtype="home"]:not([hidden]) ytd-rich-grid-renderer';
  // Wait for the user to settle before requesting anything for a changed setting.
  const SETTLE_MS = 1000;
  // Spacing for background preparation only. A click on Load more is never refused.
  // Saved videos appear at once. Only when they run out does a click wait for
  // YouTube, and then at most MORE_WAIT_MS.
  const PREPARE_GAP_MS = 3000, MORE_WAIT_MS = 12000, MESSAGE_MS = 4000;
  const cache = new Map(), recent = new Map(), topicHistory = new Set(), seedHistory = new Set(), likedSeeds = new Set();
  let generation=0, controller=null, activeBox=null, original=null, displayed=new Set(), config=DEFAULTS;
  let busy=false, mountTimer=null, storageGeneration=0, blockedUntil=0, moreAt=0, navigating=false, frame=0, observing=false;
  // pacedUntil: Mix Feed's own budget is used up. blockedUntil: YouTube asked to wait.
  // silentUntil: the background script, which must allow every request, did not answer.
  let pacedUntil=0, silentUntil=0, networkTimer=null, hasMore=false, hasFresh=false, showOriginal=false, previousFeed=null;
  const api=browser, PLANNING=['interests','customCategories','surprisePct'];
  const unknownAccount='unknown:'+crypto.randomUUID();
  // Changes whenever the feed is replaced, so an old Undo cannot add cards to a new one.
  let feedId=0;
  let view=null, visibleItems=[], lease=null, positionTimer=null, accountSignal=null, restoring=false, accountResetting=false;
  let revalidationJob=null,unknownTimer=null,unknownSince=null;
  // Long enough that a slowly appearing account is not mistaken for an unknown one,
  // which would load everything twice.
  const ACCOUNT_WAIT_MS=3000;
  // Lasting preferences and memory of the recognized account. For an account that
  // is not recognized they live only in this page and are never saved.
  let prefs=P.cleanPrefs(),memory=P.cleanMemory(),taste=P.taste(prefs),profileId=null,savedAccount=null;
  const setPrefs=next=>{prefs=P.cleanPrefs(next);taste=P.taste(prefs);};
  function loadProfile(profile){profileId=profile?.id||null;setPrefs(profile?.prefs);memory=P.cleanMemory(profile?.memory);}
  const personal=s=>Object.assign(s,{taste,signedOut:accountSignal==='guest',openedIds:memory.opened.map(x=>x[0])});
  const effective=()=>personal({...config});
  const isBlocked=()=>E.blockFilter({...config,taste});
  // Videos to leave out while there are others: this hour's, and those recommended
  // within the chosen number of days. The value orders them if they are needed.
  function seen(){
    const out=P.shownWithin(memory,config.memoryDays);
    for(const [id,t] of recent)if(Date.now()-t<E.RECENT_TTL)out.set(id,0.4);
    return out;
  }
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
    const previous=lease,next=accountHint();accountResetting=true;teardown(true);clearPrivate();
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
    likedSeeds.clear();for(const id of state.likedSeeds)likedSeeds.add(id);
    ({moreAt,view}=state);
  }
  function snapshot(){return E.cleanState({cache:Object.fromEntries(cache),recent:[...recent],topics:[...topicHistory],seeds:[...seedHistory],likedSeeds:[...likedSeeds],moreAt,view},Date.now(),config.useHistory);}
  const clearPrivate=()=>{restoreState({});displayed.clear();savedAccount=null;loadProfile(null);};
  // The background page normally answers in milliseconds. Never wait on it forever.
  function within(promise,ms){let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Timed out')),ms);})]).finally(()=>clearTimeout(timer));}
  const ask=message=>within(api.runtime.sendMessage(message),MESSAGE_MS);
  async function claim(owner,account,signal){
    try{
      const res=await ask({type:'claim',owner,account,useHistory:config.useHistory});
      if(signal.aborted)return false;
      if(res?.ok){if(res.transient){restoreState(snapshot());return false;}
        const localMore=moreAt;
        restoreState(res.state);savedAccount=account;loadProfile(res.profile);moreAt=Math.max(moreAt,localMore);return true;}
      if(res?.ok===false)return null;
    }catch{/* session storage unavailable; keep only this document's state */}
    if(!signal.aborted)restoreState(snapshot());return false;
  }
  async function persist(owner,account,signal){
    if(signal.aborted)return;
    try{await ask({type:'save',owner,account,useHistory:config.useHistory,state:snapshot()});}catch{/* degrade to in-tab memory */}
  }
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
  // At most two requests at a time in this page. The background script also counts
  // the requests of every other tab.
  const pageFetch=fetch.bind(window), limitRequest=E.createLimiter(2), dedupRequest=E.createDeduper();
  const clock=()=>performance.now();
  const round=n=>Math.round(n);
  function newMetrics(mode){
    const started=clock();
    return {mode,background:mode==='prefetch'||mode==='revalidation',started,requests:0,cacheHits:0,htmlChars:0,reportedResponseBytes:0,sizedResponses:0,parseMs:0,renderMs:0,firstCardsMs:null,completeFeedMs:null,mountMs:null,accountKeyMs:null,claimMs:null,sourceTimings:{},requestTimings:[],restoredView:false,revalidation:null};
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
  const networkWait=()=>Math.max(blockedUntil,pacedUntil,silentUntil)-Date.now();
  function refusal(reason,wait,background=false){
    // Background work has a smaller share. Running out of it does not hold up the user.
    if(reason==='budget'&&background);
    else if(reason==='budget')pacedUntil=Math.max(pacedUntil,Date.now()+wait);
    else if(reason==='silent')silentUntil=Date.now()+wait;
    else blockedUntil=Math.max(blockedUntil,Date.now()+wait);
    return Object.assign(new Error(reason==='budget'?'Mix Feed is pacing its requests':reason==='silent'?'No permission to request':'YouTube limited requests'),{limited:true});
  }
  /* Only the background script can allow a request, because it counts them for every
   * tab. A tab that gets no answer must not decide alone: several tabs would then
   * exceed the shared budget together. Nothing is sent, and saved videos are used. */
  const SILENT_WAIT_MS=15000;
  async function askPermission(background,signal){
    for(let tries=0,unanswered=0;tries<50;tries++){
      if(signal.aborted)throw new Error('Cancelled');
      let answer=null,slow=false;
      try{answer=await ask({type:'permit',background});}catch(err){slow=err?.message==='Timed out';}
      if(typeof answer?.ok!=='boolean'){
        // It may be starting up, so ask once more, unless this already took long.
        if(slow||++unanswered>1)throw refusal('silent',SILENT_WAIT_MS);
        await pause(300,signal);continue;
      }
      silentUntil=0;
      if(answer.ok)return answer;
      if(answer.reason==='off')throw new Error('Cancelled');
      // Another request is testing whether the limit is over. Wait for its result.
      if(answer.reason!=='probe')throw refusal(answer.reason,answer.wait,background);
      await pause(300,signal);
    }
    throw refusal('budget',5000);
  }
  const pause=(ms,signal)=>new Promise((resolve,reject)=>{
    const stop=()=>{clearTimeout(timer);reject(new Error('Cancelled'));},timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},ms);
    if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});
  });
  // YouTube asked to slow down. Every tab stops, and the wait grows each time.
  async function reportLimit(retryAfter=0){
    let until;
    try{until=(await ask({type:'network',outcome:'limited',retryAfter}))?.until;}catch{/* record it here instead */}
    if(!until){
      // Save the cooldown directly, so that every other tab stops as well.
      let saved;try{saved=(await api.storage.local.get({'mixfeed:network':null}))['mixfeed:network'];}catch{/* start a new record */}
      const {until:end,strikes,at,probing,probe}=N.onLimit(saved||{},Date.now(),retryAfter);until=end;
      try{await api.storage.local.set({'mixfeed:network':{until,strikes,at,probing,probe}});}catch{/* this tab still waits */}
    }
    return refusal('cooldown',until-Date.now());
  }
  function fetchInitialData(path, source, signal, metrics) {
    return dedupRequest(signal,path,()=>{
      const record={source,queuedAt:clock()-metrics.started,startedAt:null,bodyEnd:null,parseEnd:null,htmlChars:0,reportedResponseBytes:null,outcome:'queued'};
      metrics.requestTimings.push(record);
      return limitRequest(async()=>{
        if(signal.aborted)throw new Error('Cancelled');
        if(Date.now()<blockedUntil)throw refusal('cooldown',blockedUntil-Date.now());
        const permission=await askPermission(metrics.background===true,signal);
        if(signal.aborted)throw new Error('Cancelled');
        const aborter=new AbortController();
        const abort=()=>aborter.abort(); signal.addEventListener('abort',abort,{once:true});
        const timer=setTimeout(abort,12000);
        try {
          const url=new URL(path,'https://www.youtube.com');
          if(url.origin!=='https://www.youtube.com')throw new Error('Invalid origin');
          metrics.requests++;record.startedAt=clock()-metrics.started;record.outcome='network';
          const res=await pageFetch(url.href,{credentials:'include',signal:aborter.signal,redirect:'manual'});
          // After many requests YouTube redirects searches and video pages to a page
          // that checks for unusual traffic. Signed-out feeds redirect too.
          if(res.type==='opaqueredirect'){
            record.outcome='redirect';
            if(source!=='similar'&&source!=='random')throw new Error('Page not available');
            throw await reportLimit();
          }
          if(!res.ok){
            record.outcome='HTTP '+res.status;
            if(N.isLimitStatus(res.status))throw await reportLimit(N.retryAfterMs(res.headers?.get('retry-after')));
            throw new Error(`HTTP ${res.status}`);
          }
          const length=res.headers.get('content-length');if(length!==null&&/^\d+$/.test(length)){record.reportedResponseBytes=Number(length);metrics.reportedResponseBytes+=Number(length);metrics.sizedResponses++;}
          const html=await res.text();record.bodyEnd=clock()-metrics.started;record.htmlChars=html.length;metrics.htmlChars+=html.length;
          if(html.length>15000000)throw new Error('Page too large');
          if(N.isChallenge(html)){record.outcome='challenge';throw await reportLimit(N.retryAfterMs(res.headers.get('retry-after')));}
          const parsing=clock();
          try{const data=initialData(html);record.outcome='ok';if(permission.probe){api.runtime.sendMessage({type:'network',outcome:'ok'}).catch(()=>{});}return data;}finally{record.parseEnd=clock()-metrics.started;metrics.parseMs+=clock()-parsing;}
        } finally {
          if(record.startedAt!==null&&record.bodyEnd===null)record.bodyEnd=clock()-metrics.started;
          clearTimeout(timer);signal.removeEventListener('abort',abort);
        }
      },signal).catch(err=>{if(!record.outcome.startsWith('HTTP ')&&!['redirect','challenge'].includes(record.outcome))record.outcome=signal.aborted?'cancelled':'error';throw err;});
    });
  }
  const pageLanguage=()=>document.documentElement?.getAttribute('lang')||'en';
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
        age: E.ageDays(text(r.publishedTimeText), pageLanguage()),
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
        age: E.ageDays(parts.slice(1).join(' • '), pageLanguage()),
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

  const neededSources=E.neededSources;
  const cachedSources=(s,allowStale=false)=>E.cachedSources(cache,s,allowStale);
  const limited=err=>err?.limited===true;
  function sources(s,signal,metrics,options,onProgress){
    const read=async(path,limit,source)=>{const data=await fetchInitialData(path,source,signal,metrics),t=clock();try{return collectVideos(data,limit);}finally{metrics.parseMs+=clock()-t;}};
    const readRelated=async id=>{const data=await fetchInitialData('/watch?v='+encodeURIComponent(id),'similar',signal,metrics),t=clock();try{return collectVideos(data.contents?.twoColumnWatchNextResults?.secondaryResults,80).filter(v=>v.id!==id);}finally{metrics.parseMs+=clock()-t;}};
    return E.acquireSources(s,{cache,recent,seen:new Set(seen().keys()),seedHistory,likedSeeds,signal,metrics,read,readRelated,nextSearch:()=>T.planSearch(s,topicHistory),limited,onSource:(k,out,kind)=>{markSource(metrics,k,out,kind);onProgress?.(k,out,kind);}},options);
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
    // A first load fills reserved slots by index, so restart that instead.
    if(busy&&!['more','fresh'].includes(fillMode)){invalidate();fill(box,'settings');return [];}
    const blocked=isBlocked(),removed=[],kept=[];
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
    const blocked=isBlocked(),items=[...visibleItems],shown=new Set(items.map(v=>v.id)),grid=activeBox.querySelector('.mf-grid');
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
  function block(key,entry,message,limit){
    closeMenu();
    const same=key==='hiddenVideos'?x=>x.id===entry.id:x=>E.fold(x)===E.fold(entry);
    return saveBlock(s=>s[key].some(same)?null:limit&&s[key].length>=limit?'full':{[key]:[...s[key],entry]},s=>({[key]:s[key].filter(x=>!same(x))}),message);
  }
  async function saveBlock(add,remove,message){
    try{
      let full=false;
      const removed=await changeBlocks(s=>{const change=add(s);full=change==='full';return full?null:change;});
      if(full){toast('Your block list is full. Remove an entry in the Mix Feed popup.');return;}
      if(!removed){toast('Already blocked.');return;}
      const shownFeed=feedId;
      toast(message,async()=>{
        hideToast();
        try{await changeBlocks(remove);if(shownFeed===feedId)restoreCards(removed);}
        catch{toast('Could not undo. Try the Mix Feed popup.');}
      });
    }catch{toast('Could not save. Please try again.');}
  }
  /* Lasting feedback. The change shows at once and is undone if saving fails.
   * Without a recognized account it lasts only until this page closes. */
  async function feedback(change,undoChange,message){
    closeMenu();
    change={...change,at:Date.now()};
    const before=prefs,account=savedAccount,hides=change.kind==='rate'&&change.value===-1||change.kind==='topic'&&change.value===0;
    setPrefs(P.change(prefs,change));
    const removed=hides?applyBlocks():[],shownFeed=feedId;
    const send=async op=>{
      if(!account)return;
      if(account!==savedAccount)throw new Error('Account changed');
      const res=await ask({type:'feedback',account,change:op});
      if(!res?.ok)throw new Error('Not saved');
      setPrefs(res.prefs);
    };
    try{await send(change);}
    catch{if(account!==savedAccount)return;setPrefs(before);if(shownFeed===feedId)restoreCards(removed);toast('Could not save. Please try again.');return;}
    toast(message+(account?'':' Not saved: YouTube account not recognized.'),async()=>{
      hideToast();
      if(account!==savedAccount)return;
      const after=prefs,undo={...undoChange,at:undoChange.at??Date.now()};setPrefs(P.change(prefs,undo));
      try{await send(undo);if(shownFeed===feedId)restoreCards(removed);}
      catch{if(account!==savedAccount)return;setPrefs(after);if(hides)applyBlocks();toast('Could not undo. Try the Mix Feed popup.');}
    });
  }
  const about=v=>({id:v.id,title:v.title,channel:v.channel,channelId:v.channelId,topic:v.topic});
  function rate(v,value){
    const old=P.ratingOf(prefs,v.id),item=about(v);
    return feedback({kind:'rate',value:old?.value===value?null:value,item},{kind:'rate',value:old?.value??null,item:old||item,at:old?.at},
      old?.value===value?'This video no longer shapes your feed.':value>0?'Videos like this will appear more often.':'You will see less like this.');
  }
  function favourite(v){
    const was=P.isFavourite(prefs,v),item=about(v);
    return feedback({kind:'favourite',value:!was,item},{kind:'favourite',value:was,item},was?shorten(v.channel)+' is no longer a favourite.':shorten(v.channel)+' is now a favourite.');
  }
  function neverTopic(v){
    const old=P.topicSetting(prefs,v.topic);
    return feedback({kind:'topic',value:0,topic:v.topic},{kind:'topic',value:old?.value??null,topic:v.topic,at:old?.at},'No more '+P.topicLabel(v.topic)+' searches.');
  }
  // Blocks by name and, when YouTube gives one, by channel ID.
  function blockChannel(v){
    closeMenu();
    const id=E.channelId(v.channelId),same=x=>E.fold(x)===E.fold(v.channel);let addedName=false;
    return saveBlock(s=>{
      if(E.blockFilter({blockedChannels:s.blockedChannels,blockedChannelIds:s.blockedChannelIds})(v))return null;
      addedName=!s.blockedChannels.some(same);
      if(addedName&&s.blockedChannels.length>=E.MAX_CHANNELS)return 'full';
      return {blockedChannels:addedName?[...s.blockedChannels,v.channel]:s.blockedChannels,...(id?{blockedChannelIds:[...s.blockedChannelIds,{id,name:v.channel}]}:{})};
    },s=>({blockedChannels:addedName?s.blockedChannels.filter(x=>!same(x)):s.blockedChannels,...(id?{blockedChannelIds:s.blockedChannelIds.filter(x=>x.id!==id)}:{})}),`Blocking ${shorten(v.channel)}`);
  }
  function why(v){
    const source=v.src==='subs'?'It is from a channel you subscribe to.':v.why?(/[.”]$/.test(v.why)?v.why:v.why+'.'):'It is related to a video Mix Feed started from.';
    const fresh=Number.isFinite(v.age)&&v.age<=7?['It was uploaded this week.']:[];
    return [source,...taste.reasons(v),...fresh];
  }
  function toggleMenu(v,button,holder){
    const wasOpen=openMenu?.button===button;closeMenu();if(wasOpen)return;
    const input=h('input',{class:'mf-word',type:'text',maxlength:'60',placeholder:'Word or phrase','aria-label':'Word or phrase to block in titles'});
    const submit=e=>{e?.preventDefault?.();const word=input.value.trim();if(word)block('blockedWords',word,`Blocking titles with “${shorten(word)}”`,E.MAX_WORDS);else input.focus();};
    const option=(name,label,action,pressed)=>h('button',{type:'button','data-block':name,...(pressed===undefined?{}:{'aria-pressed':String(pressed)}),onclick:action},label);
    const liked=P.ratingOf(prefs,v.id)?.value===1,topic=P.realTopic(v.topic);
    const reasons=h('div',{class:'mf-reasons',role:'status'});
    const menu=h('div',{class:'mf-menu',role:'group','aria-label':'Video options'},
      // Lasting feedback: it raises similar videos in this feed from now on, and the
      // next page of related videos starts from this one.
      option('liked',liked?'✓ More like this':'More like this',()=>rate(v,1),liked),
      option('less','Less like this',()=>rate(v,-1)),
      v.channel?option('favourite',(P.isFavourite(prefs,v)?'✓ Favourite: ':'Favourite ')+shorten(v.channel),()=>favourite(v),P.isFavourite(prefs,v)):null,
      topic?option('topic','Not interested in '+P.topicLabel(topic),()=>neverTopic(v)):null,
      h('button',{type:'button','data-block':'video',onclick:()=>block('hiddenVideos',{id:v.id,title:v.title},'Video hidden')},'Hide this video'),
      v.channel?h('button',{type:'button','data-block':'channel',onclick:()=>blockChannel(v)},'Never show '+shorten(v.channel)):null,
      option('why','Why this video?',()=>reasons.replaceChildren(...why(v).map(text=>h('p',{},text)))),reasons,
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
    const more=h('button',{class:'mf-more',type:'button','aria-label':'Options for '+v.title,title:'Give feedback or hide','aria-expanded':'false',onclick:()=>toggleMenu(v,more,holder)},'⋮');
    const holder=h('div',{class:'mf-actions'},more);
    return h('div', { class: 'mf-card', 'data-video-id':v.id },
      h('a', { class: 'mf-video', href: `/watch?v=${encodeURIComponent(v.id)}` },
        h('div', { class: 'mf-thumb' },
          h('img', { src: `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg`, loading: index<4?'eager':'lazy', fetchpriority: index<4?'high':'auto', decoding:'async', alt: '', referrerpolicy: 'no-referrer' }),
          h('span', { class: `mf-tag mf-${v.src}` }, LABELS[v.src]),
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
    const target=config.enabled&&config.hideOriginal&&!showOriginal&&grid&&box.isConnected&&box.querySelector('.mf-card')?grid:null;
    if(original!==target){restoreOriginal();original=target;}
    if(original&&!original.classList.contains('mf-hidden-original'))original.classList.add('mf-hidden-original');
    syncOffer(box);
  }
  /* Near the end of the feed, if the saved videos cannot supply another batch,
   * request one page in advance. Off by default ("prepareAhead") until it is known
   * how many requests YouTube tolerates. */
  const plenty=s=>Math.ceil(s.total*2/3), few=s=>Math.ceil(s.total/3);
  const NO_HISTORY='Could not refresh watch history. Try again, or turn off watch history in settings.';
  let prefetchJob=null,prefetchedView=null;
  function stopPrefetch(){prefetchJob?.controller.abort();prefetchJob=null;}
  function prefetchMore(){
    if(!config.prepareAhead)return;
    const box=activeBox,s=effective(),now=Date.now();
    if(!box||busy||prefetchJob||revalidationJob||!view||view.id===prefetchedView||displayed.size>=E.MAX_VIEW||document.hidden||networkWait()>0||now-moreAt<PREPARE_GAP_MS)return;
    if(s.useHistory&&!E.cacheFresh(cache.get('history'),'history'))return;
    const targets=['similar','random'].filter(k=>E.weights(s)[k]>0);if(!targets.length)return;
    prefetchedView=view.id;
    if(mix(cachedSources(s,!s.useHistory),s,displayed,seen(),Math.random,{allowRecent:false,previous:visibleItems}).items.length>=plenty(s))return;
    const job={controller:new AbortController()},signal=job.controller.signal,held=lease,hint=accountSignal,metrics=newMetrics('prefetch');
    const valid=()=>!signal.aborted&&box===activeBox&&hint===accountHint();
    prefetchJob=job;moreAt=now;
    job.done=(async()=>{
      try{job.failed=(await sources(s,signal,metrics,{extend:true,targets,excluded:displayed,most:1,satisfied:()=>false})).warnings;}catch{/* Load more reports any lasting problem */}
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
  function invalidate(){closeMenu();stopPrefetch();stopRevalidation();clearAccountWait();mountNotice=null;mountTiming=null;generation++;controller?.abort();controller=null;busy=false;if(activeBox)release(activeBox);lease=null;clearTimeout(positionTimer);positionTimer=null;restoring=false;}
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
  function feedStatus(items){const counts={subs:0,similar:0,random:0};for(const v of items)counts[v.src]++;return `${items.length} videos · ${counts.subs} subscribed · ${counts.similar} similar · ${counts.random} discovery`;}
  function renderView(grid,items){grid.replaceChildren(...items.map(card));visibleItems=[...items];displayed=new Set(items.map(v=>v.id));}

  function teardown(keepShell=false){
    invalidate();hideToast();feedId++;previousFeed=null;restoreOriginal();displayed.clear();visibleItems=[];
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
    if(!config.memoryDays||!items.length)return;
    const ids=items.map(v=>v.id);memory=P.addShown(memory,ids);
    if(savedAccount)api.runtime.sendMessage({type:'shown',account:savedAccount,ids}).catch(()=>{});
  }
  let locked=false;
  function controls(box,disabled){locked=disabled;syncState(box);}
  const setLabel=(b,label)=>{if(b.dataset.label!==label){b.setAttribute('data-label',label);b.replaceChildren(document.createTextNode(label));}};
  /* Show only what can be used now. Actions that need YouTube are off while
   * requests are paused; Load more stays on while saved videos are left. */
  function syncState(box){
    const has=!!box.querySelector('.mf-card'),wait=networkWait(),off=wait>0,left=N.countdown(wait);
    for(const b of box.querySelectorAll('button[data-mixfeed-action]')){
      const action=b.getAttribute('data-mixfeed-action');
      b.disabled=locked||off&&(action==='fresh'&&!hasFresh||action==='retry'||action==='more'&&!hasMore);
      if(action==='more')setLabel(b,locked&&fillMode==='more'?'Loading…':off&&!hasMore?'More in '+left:'Load more');
      if(action==='retry')setLabel(b,off?'Try again in '+left:'Try again');
    }
    const footer=box.querySelector('.mf-footer'),empty=box.querySelector('.mf-empty'),line=box.querySelector('.mf-cooldown');
    if(footer)footer.hidden=!has;
    // The button counts down, so the reason beside it does not repeat the time.
    const reason=box.querySelector('.mf-more-status');if(reason&&has&&off&&!hasMore&&!locked&&!reason.textContent)reason.textContent=limitReason();
    if(empty)empty.hidden=has||locked;
    if(line){
      // An empty feed explains itself in its own box.
      line.hidden=!off||!has;
      line.querySelector('.mf-cooldown-text').textContent=off?limitReason()+' New videos in '+left+'.'+(has?' Your saved videos still work.':''):'';
      const reveal=line.querySelector('button');reveal.hidden=!config.hideOriginal||!has;setLabel(reveal,showOriginal?'Hide YouTube’s homepage':'Show YouTube’s homepage');
    }
    watchNetwork();
  }
  function watchNetwork(){
    if(networkTimer!==null||!activeBox||networkWait()<=0)return;
    networkTimer=setTimeout(()=>{
      networkTimer=null;if(!activeBox)return;
      // Nothing is requested when the wait ends. That is left to the user.
      if(networkWait()<=0){footNote(activeBox,'');if(activeBox.querySelector('.mf-card')&&!busy)footNote(activeBox,'You can load new videos again.');}
      syncState(activeBox);
    },1000);
  }
  // Fresh feed never brings back what this tab showed within the last hour.
  const replaced=()=>new Set([...displayed,...recent.keys()]);
  // What saved videos can still offer. Only matters while requests are paused.
  function checkSaved(){
    hasMore=hasFresh=false;
    if(networkWait()<=0||!view)return;
    const s=effective(),saved=cachedSources(s,!s.useHistory),count=(shown,previous)=>mix(saved,s,shown,seen(),Math.random,{previous}).items.length;
    hasMore=displayed.size<E.MAX_VIEW&&count(displayed,visibleItems)>0;hasFresh=count(replaced(),[])>=few(s);
  }
  // The cooldown is shared: a limit met in one tab pauses them all.
  function setNetwork(raw){
    blockedUntil=N.clean(raw||{}).until;
    if(networkWait()>0)stopPrefetch();
    if(activeBox){if(!busy)checkSaved();syncState(activeBox);}
  }
  function showEmpty(box,message){
    const el=box.querySelector('.mf-empty');if(!el)return;
    const limitedNow=Date.now()<blockedUntil;
    el.replaceChildren(h('strong',{},limitedNow?'YouTube is limiting requests':'No videos to show yet'),h('p',{},limitedNow?'It does this when many pages are requested from one connection. Nothing is requested until the wait is over.':message),
      h('div',{class:'mf-empty-actions'},
        h('button',{class:'mf-btn',type:'button','data-mixfeed-action':'retry',onclick:()=>press(box,'retry')})),
      h('p',{},'YouTube’s own homepage is available below.',limitedNow?[' If this keeps happening, ',h('a',{href:'/results?search_query=music'},'open a YouTube search'),' and see whether YouTube asks you to confirm something.']:null));
  }
  // Every way an operation can end passes through here.
  function release(box){box.setAttribute('aria-busy','false');checkSaved();controls(box,false);}
  const footNote=(box,message)=>{const el=box.querySelector('.mf-more-status');if(el)el.textContent=message;};
  const limitReason=()=>Date.now()<blockedUntil?'YouTube is limiting requests.':Date.now()<silentUntil?'Mix Feed cannot check its request limit right now.':'Mix Feed is pausing to keep its requests low.';
  const limitNote=()=>{const seconds=Math.max(1,Math.ceil(networkWait()/1000)),wait=seconds>=90?Math.ceil(seconds/60)+' minutes':seconds+(seconds===1?' second':' seconds');return limitReason()+` Try again in about ${wait}.`;};
  function press(box,mode){
    if(busy)return;
    // With nothing on screen there is nothing to replace, so load from the start.
    if(mode==='fresh'&&!visibleItems.length)mode='retry';
    fill(box,mode).catch(()=>{
      // Nothing should reach this point, but a failure must not disable the feed.
      if(box!==activeBox)return;
      invalidate();box.querySelector('.mf-status').textContent='Something went wrong. Please try again.';footNote(box,'Something went wrong. Please try again.');
    });
  }
  async function fill(box, mode='initial') {
    if(busy||!config.enabled||box!==activeBox||location.pathname!=='/'||accountChanged())return;
    const grid=box.querySelector('.mf-grid'), status=box.querySelector('.mf-status');
    // Load more adds to the feed, and Fresh feed replaces it.
    const append=mode==='more', renew=mode==='fresh', first=mode==='initial'||mode==='retry';
    // The button is at the end of the feed, far from the status line at the top.
    const tell=message=>{status.textContent=message;if(append)footNote(box,message);};
    const metrics=newMetrics(mode),started=metrics.started;let foregroundEnd=null,slots=null,painted=false,requestRevalidation=false,subsSettled=false,pendingRandom=null;
    const firstCards=()=>{if(painted&&box.isConnected&&metrics.firstCardsMs===null&&grid.querySelector('.mf-card'))metrics.firstCardsMs=clock()-started;};
    const paint=fn=>{const t=clock();fn();painted=true;metrics.renderMs+=clock()-t;firstCards();};
    const finishForeground=()=>{if(foregroundEnd===null)foregroundEnd=clock()-started;};
    const complete=()=>{firstCards();metrics.completeFeedMs??=metrics.firstCardsMs??clock()-started;finishForeground();};
    const ready=append||renew?prefetchJob:null;if(!ready)stopPrefetch();
    stopRevalidation();savePosition();lease=null;
    const token=++generation, c=new AbortController(),owner=crypto.randomUUID();controller=c;busy=true;fillMode=mode;if(!append){closeMenu();feedId++;}controls(box,true);
    footNote(box,'');
    status.textContent=append?'Loading more videos…':renew?'Finding fresh videos…':'Loading your mix…';box.setAttribute('aria-busy','true');skeleton(grid,config.total);
    let s=effective();const hint=accountSignal, current=()=>token===generation&&!c.signal.aborted&&box===activeBox&&location.pathname==='/'&&hint===accountHint();
    mountTiming=()=>{if(current()){metrics.mountMs??=round(clock()-started);firstCards();}};
    if(box.isConnected)mountTiming();
    const mounted=async()=>{
      if(!await waitForMount(box,c.signal)||!current()){
        if(current()){grid.replaceChildren();status.textContent='Homepage not ready. Choose Fresh feed when it loads.';restoreOriginal();}
        return false;
      }
      mountTiming?.();return true;
    };
    const paintSource=(k,out)=>{
      const items=E.progressivePick(out,s,k,slots,seen());
      if(!items.length)return;
      paint(()=>paintSlots(grid,slots,items));
      status.textContent=feedStatus(slotItems(slots))+' · Loading more sources…';
    };
    const progress=(k,out,kind)=>{
      // Save each page at once. If the user leaves now, it is not requested again.
      if(kind==='network')void persistState();
      if(!slots||!current())return;
      // Do not label a subscribed video as discovery just because search won the race.
      if(k==='random'&&s.subsPct>0&&!subsSettled){if(kind!=='error')pendingRandom=out;return;}
      if(k==='subs')subsSettled=true;
      if(kind!=='error')paintSource(k,out);
      if(k==='subs'&&pendingRandom){paintSource('random',pendingRandom);pendingRandom=null;}
    };
    let claimed=false,account;
    const old=k=>neededSources(s).includes(k)&&E.cacheUsable(cache.get(k),k,s.useHistory)&&!E.cacheFresh(cache.get(k),k);
    // Renews an expired subscription list, and nothing else, so that new uploads
    // appear. Schedule after the foreground finally releases controls. The job has
    // its own cancellation scope; a newer fill, navigation or consent change
    // aborts it before it can commit stale session data or touch the UI.
    const revalidate=()=>{requestRevalidation=true;};
    const startRevalidation=()=>{
      if(!current()||!old('subs')||networkWait()>0)return;
      const job={controller:new AbortController()};revalidationJob=job;
      const signal=job.controller.signal,background=newMetrics('revalidation');
      const valid=()=>revalidationJob===job&&!signal.aborted&&current();
      const save=()=>valid()&&claimed?persist(owner,account,signal):Promise.resolve();
      void (async()=>{
        try{await sources(s,signal,background,{most:0});await save();}catch{/* the saved videos stay as they are */}
        finally{
          console.debug('[Mix Feed performance]',{...report(background,clock()-background.started,signal.aborted),parentMode:mode,offsetMs:round(background.started-started)});
          if(revalidationJob===job)revalidationJob=null;
        }
      })();
    };
    // Nothing could be added. Keep or bring back a feed if there is one.
    const nothing=async message=>{
      if(!grid.querySelector('.mf-card')){
        grid.replaceChildren();displayed.clear();visibleItems=[];view=null;restoreOriginal();
        const back=previousFeed,blocked=isBlocked(),items=(back?.items||[]).filter(v=>!blocked(v));previousFeed=null;
        if(items.length){
          view={...back.view,key:E.viewKey(effective()),items};renderView(grid,items);applyOriginal(box);restorePosition(box,back.view.position,token);
          status.textContent=feedStatus(items);toast(message);await persistState();return;
        }
        showEmpty(box,message);status.textContent='';await persistState();return;
      }
      tell(message);await persistState();
    };
    const persistState=()=>claimed&&current()?persist(owner,account,c.signal):Promise.resolve();
    const shortage=warnings=>networkWait()>0?limitNote():warnings.some(w=>/^(subs|similar|random) unavailable$/.test(w))?'YouTube did not respond. Please try again.'
      :warnings.includes(E.ALL_BLOCKED)?'Every topic you chose for Discovery is blocked. Change your interests or topics in the Mix Feed popup.'
      :append?'No new videos found. Try Fresh feed.':renew?'No new videos found. Try again later, or change your sources.':'No videos found. Try again, or change your sources.';
    /* Load more and Fresh feed. Videos that were saved but never shown come first and
     * need no request. Only if they cannot fill most of a batch is YouTube asked, for
     * one page at a time, until they can. */
    const extend=async()=>{
      const shown=append?new Set(displayed):replaced(),already=seen(),previous=append?[...visibleItems]:[],warnings=[];let count=0,part=[];
      const pick=(pool,repeats=false)=>mix(pool,s,shown,already,Math.random,{allowRecent:repeats,previous,locked:part});
      const expired=()=>s.useHistory&&!E.cacheFresh(cache.get('history'),'history');
      const show=async items=>{
        // A block added while this batch was loading must also apply to it.
        const blocked=isBlocked(),added=items.filter(v=>!blocked(v)).slice(0,append?E.MAX_VIEW-visibleItems.length:E.MAX_VIEW);
        if(!added.length)return true;
        remember(added);
        view=E.cleanView({id:crypto.randomUUID(),key:E.viewKey(s),time:Date.now(),items:[...append?visibleItems:[],...added],position:append?capturePosition():{y:0}});
        await persistState();if(!current())return false;
        paint(()=>{
          clearSkeleton(grid);
          if(append&&visibleItems.length){grid.append(...added.map(v=>card(v)));added.forEach(v=>displayed.add(v.id));visibleItems=[...visibleItems,...added];view={...view,items:[...visibleItems]};}
          else renderView(grid,view.items);
        });
        count+=added.length;return true;
      };
      if(expired()){await sources(s,c.signal,metrics,{historyOnly:true},progress);if(!current())return;}
      if(expired()){await nothing(networkWait()>0?limitNote():NO_HISTORY);return;}
      const {out}=await sources(s,c.signal,metrics,{cachedOnly:true,allowStale:!s.useHistory},progress);if(!current())return;
      let result=pick(out);
      // Interests chosen since the last search have no videos yet. Ask once for them.
      const curious=renew&&s.randomPct>0&&s.interests.length>0&&!out.random.some(v=>s.interests.includes(T.categoryOf(v.topic)));
      const lacking=()=>result.items.length<plenty(s);
      if(lacking()||curious){
        if(append&&result.items.length){
          part=result.items;if(!await show(part))return;
          tell(`${count} video${count===1?'':'s'} added. Looking for more…`);
        }
        let asked=false;
        // A page that is on its way, or has just failed, is not requested again.
        if(ready){
          asked=true;await within(ready.done,MORE_WAIT_MS).catch(()=>{ready.failed=['random unavailable'];if(current()&&prefetchJob===ready)stopPrefetch();});if(!current())return;
          warnings.push(...ready.failed||[]);Object.assign(out,cachedSources(s,!s.useHistory));result=pick(out);
        }
        const wants=E.KEYS.filter(k=>E.weights(s)[k]>0&&(k!=='subs'||renew)),lack=k=>result.target[k]-result.counts[k];
        const targets=lacking()?wants.sort((a,b)=>lack(b)-lack(a)):curious?['random']:[];
        if(targets.length&&!(asked&&warnings.length)&&networkWait()<=0){
          moreAt=Date.now();await persistState();if(!current())return;
          const options=lacking()?{satisfied:saved=>pick({...out,...saved}).items.length>=plenty(s)}:{most:1,satisfied:()=>false};
          const stop=new AbortController(),abort=()=>stop.abort();c.signal.addEventListener('abort',abort,{once:true});
          let extra;
          try{extra=await within(sources(s,stop.signal,metrics,{extend:true,targets,excluded:shown,...options},progress),Math.max(4000,MORE_WAIT_MS-(clock()-started)));}
          catch(err){
            // Some pages may have arrived before the deadline. Use them.
            if(!current()||err?.message!=='Timed out')throw err;
            abort();extra={out:cachedSources(s,!s.useHistory),warnings:targets.map(k=>k+' unavailable')};
          }finally{c.signal.removeEventListener('abort',abort);}
          if(!current())return;
          Object.assign(out,extra.out);warnings.push(...extra.warnings);result=pick(out);
        }
      }
      // Then videos recommended on an earlier day, but never one already in this feed.
      if(lacking())result=pick(out,true);
      // A handful of videos is not worth losing the feed on screen for.
      if(renew&&result.items.length<few(s)){await nothing(shortage(warnings));return;}
      const ids=new Set(part.map(v=>v.id));
      if(!await show(result.items.filter(v=>!ids.has(v.id))))return;
      if(!count){await nothing(shortage(warnings));return;}
      previousFeed=null;complete();status.textContent=feedStatus(visibleItems)+(warnings.length?' · '+warnings.join('; '):'');
      if(append){
        // Say why the button is about to wait, if it is.
        checkSaved();footNote(box,`${count} video${count===1?'':'s'} added.`+(networkWait()>0&&!hasMore?' '+limitReason():warnings.some(w=>/ unavailable$/.test(w))?' YouTube did not respond to a request for more.':''));
      }else{window.scrollTo({top:0,behavior:'instant'});revalidate();}
      applyOriginal(box);savePosition();
    };
    try{
      const hashing=clock();account=await accountKey(hint);metrics.accountKeyMs=round(clock()-hashing);if(!current())return;
      const claiming=clock();claimed=await claim(owner,account,c.signal);metrics.claimMs=round(clock()-claiming);if(!current())return;
      if(claimed===null){tell('Mix Feed settings changed. Please try again.');return;}
      lease=claimed?{owner,account}:null;
      s=effective();
      // Blocks may have changed since this view was saved.
      if(view){const blocked=isBlocked(),items=view.items.filter(v=>!blocked(v));view=items.length?{...view,items}:null;}
      if(mode==='retry'){
        view=null;await persistState();if(!current())return;
      }
      if(mode==='initial'&&E.viewMatches(view,s)){
        if(!await mounted())return;metrics.restoredView=true;paint(()=>renderView(grid,view.items));complete();status.textContent=feedStatus(view.items)+' · Restored';applyOriginal(box);
        restorePosition(box,view.position,token);return;
      }
      if(append&&displayed.size>=E.MAX_VIEW){tell(`That is ${E.MAX_VIEW} videos. Choose Fresh feed to start again.`);return;}
      if(mode==='settings'&&!E.viewMatches(view,s)){
        if(visibleItems.length&&view)previousFeed={view,items:[...visibleItems]};
        view=null;grid.replaceChildren();displayed.clear();visibleItems=[];restoreOriginal();skeleton(grid,s.total);await persistState();}

      if(!s.subsPct&&!s.similarPct&&!s.randomPct){view=null;grid.replaceChildren();displayed.clear();visibleItems=[];status.textContent='Enable at least one source in Mix Feed settings.';restoreOriginal();await persistState();return;}
      if(append||renew){await extend();return;}
      if(first&&neededSources(s).some(old)&&!s.useHistory){
        const saved=mix(cachedSources(s,true),s,new Set(),seen());
        if(saved.items.length>=plenty(s)){previousFeed=null;
          const pools=cachedSources(s,true);for(const k of neededSources(s))if(E.cacheUsable(cache.get(k),k,s.useHistory)){metrics.cacheHits++;markSource(metrics,k,pools,E.cacheFresh(cache.get(k),k)?'cache':'stale');}
          remember(saved.items);view=E.cleanView({id:crypto.randomUUID(),key:E.viewKey(s),time:Date.now(),items:saved.items,position:{y:0}});
          await persistState();if(!current())return;
          if(!await mounted())return;paint(()=>renderView(grid,view.items));complete();status.textContent=feedStatus(view.items)+' · Cached';applyOriginal(box);
          revalidate();return;
        }
      }
      // Quick changes of settings end here, before anything is requested.
      if(mode==='settings'&&networkWait()<=0){
        const saved=cachedSources(s),used=new Set(seen().keys());
        if(neededSources(s).some(k=>!E.cacheFresh(cache.get(k),k)||E.needsMore(saved,s,k,new Set(),used)))await pause(SETTLE_MS,c.signal);
        if(!current())return;
      }
      if(first&&(!s.useHistory||E.cacheFresh(cache.get('history'),'history'))&&!grid.querySelector('.mf-card')){
        slots=E.progressiveSlots(s);grid.replaceChildren(...slots.map(placeholder));
      }
      const {out,warnings,limited:hit}=await sources(s,c.signal,metrics,{},progress);
      if(!current())return;
      if(s.useHistory&&!E.cacheFresh(cache.get('history'),'history')){await nothing(hit?limitNote():NO_HISTORY);return;}
      const recentIds=seen(),locked=slots?slotItems(slots):[];
      let result=mix(out,s,new Set(),recentIds,Math.random,{allowRecent:false,locked});
      // Prefer a complete mix when unseen candidates are insufficient.
      if(result.items.length<s.total)result=mix(out,s,new Set(),recentIds,Math.random,{locked});
      if(!result.items.length){await nothing(shortage(warnings));return;}
      if(!await mounted())return;
      if(slots){paint(()=>{paintSlots(grid,slots,result.items,true);clearSkeleton(grid);});metrics.completeFeedMs=clock()-started;result.items=slotItems(slots);}
      remember(result.items);
      view=E.cleanView({id:crypto.randomUUID(),key:E.viewKey(s),time:Date.now(),items:result.items,position:capturePosition()});
      // Save the final ordered view; progressive cards already on screen keep
      // their positions. Subsequent position updates cannot replace a newer snapshot.
      await persistState();if(!current())return;
      paint(()=>{if(slots){visibleItems=[...view.items];displayed=new Set(visibleItems.map(v=>v.id));}else renderView(grid,view.items);});
      previousFeed=null;complete();status.textContent=feedStatus(view.items)+(warnings.length?' · '+warnings.join('; '):'');
      applyOriginal(box);savePosition();
    }catch(err){
      if(token!==generation||!current())return;
      if(slots&&slotItems(slots).length){
        const items=slotItems(slots);remember(items);visibleItems=items;displayed=new Set(items.map(v=>v.id));
        view=E.cleanView({id:crypto.randomUUID(),key:E.viewKey(s),time:Date.now(),items,position:capturePosition()});
      }
      clearSkeleton(grid);await nothing(limited(err)?limitNote():append?'Could not load more videos. Please try again.':'Could not load videos. Please try again.');
    }finally{
      // Restore the controls first, so nothing below can leave them disabled.
      if(token===generation){busy=false;controller=null;mountTiming=null;release(box);clearSkeleton(grid);}
      // Local aggregate diagnostics only; never log URLs, video IDs or account hints.
      console.debug('[Mix Feed performance]',{...report(metrics,foregroundEnd??clock()-started,c.signal.aborted),operationMs:round(clock()-started)});
      if(token===generation){if(hint!==accountHint())void resetAccount();else {if(!restoring)savePosition();if(requestRevalidation)startRevalidation();}}}
  }
  function mount(){
    if(navigating||location.pathname!=='/'||!config.enabled){teardown();return;}
    if(accountChanged())return;
    const grid=document.querySelector(HOME);
    if(!activeBox){
      // Mount the controls as soon as the homepage is ready, independently
      // of the account check. No candidate data is exposed before claiming.
      if(accountSignal===unknownAccount&&!grid?.parentElement)return;
      const button=(label,mode)=>h('button',{class:'mf-btn',type:'button','data-mixfeed-action':mode,onclick:()=>press(box,mode)},label);
      const box=h('section',{id:'mixfeed','aria-label':'Mix Feed','aria-busy':'true'},
        h('div',{class:'mf-toolbar'},h('div',{class:'mf-head'},h('h2',{},'Mix Feed'),button('Fresh feed','fresh'),h('button',{class:'mf-btn',type:'button',onclick:()=>saveSettings({enabled:false})},'Turn off'))),
        h('div',{class:'mf-status',role:'status','aria-live':'polite'},'Checking YouTube session…'),h('div',{class:'mf-cooldown'},h('span',{class:'mf-cooldown-text'}),h('button',{class:'mf-btn',type:'button',onclick:()=>{showOriginal=!showOriginal;applyOriginal(box);syncState(box);}})),h('div',{class:'mf-empty',role:'status'}),h('div',{class:'mf-grid'}),
        h('div',{class:'mf-footer',onpointerenter:prefetchMore},button('Load more','more'),h('div',{class:'mf-more-status',role:'status','aria-live':'polite'})),h('div',{class:'mf-toast',role:'status','aria-live':'polite'}));
      activeBox=box;needsInitialFill=true;controls(box,true);skeleton(box.querySelector('.mf-grid'),config.total);
      box.addEventListener('click',e=>{if(e.target.closest('.mf-card a'))savePosition();},true);
      // Left and middle clicks both open the video.
      const opened=e=>{
        const id=e.button<2&&config.skipOpened&&e.target.closest('.mf-video')?.parentElement?.dataset.videoId;
        if(!id)return;
        memory=P.addOpened(memory,id);
        if(savedAccount)api.runtime.sendMessage({type:'opened',account:savedAccount,id}).catch(()=>{});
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
        // A picture that is there but not usable will not become usable by waiting.
        const remaining=document.querySelector('ytd-masthead').querySelector('#avatar-btn img')?.getAttribute('src')?0:ACCOUNT_WAIT_MS-(clock()-unknownSince);
        if(remaining>0){if(unknownTimer===null)unknownTimer=setTimeout(()=>{unknownTimer=null;scheduleMount();},remaining);return;}
      }
    }else clearAccountWait();
    // Tabs opened in the background load when they are first looked at.
    if(document.hidden)return;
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
    // Preferences edited in the popup or another tab. The feed stays as it is,
    // apart from cards that are no longer wanted.
    const own=profileId&&changes['mixfeed:prefs:'+profileId];
    if(own&&JSON.stringify(P.cleanPrefs(own.newValue))!==JSON.stringify(prefs)){setPrefs(own.newValue);applyBlocks();}
    if(changes['mixfeed:network'])setNetwork(changes['mixfeed:network'].newValue);
    if(profileId&&changes['mixfeed:memory:'+profileId])memory=P.cleanMemory(changes['mixfeed:memory:'+profileId].newValue);
    if(Object.keys(changes).every(k=>k.startsWith('mixfeed:')||k==='schemaVersion'))return;
    const token=++storageGeneration;
    try{
      const next=await getSettings();if(token!==storageGeneration)return;
      // Firefox may also report keys whose value did not change.
      const changed=Object.keys(E.DEFAULTS).filter(k=>JSON.stringify(next[k])!==JSON.stringify(config[k]));
      const privacyChanged=next.enabled!==config.enabled||next.useHistory!==config.useHistory;
      const blockKeys=[...E.BLOCK_KEYS,'blockedChannelIds'],blocksChanged=JSON.stringify(blockKeys.map(k=>next[k]))!==JSON.stringify(blockKeys.map(k=>config[k]));
      if(privacyChanged){stopObserver();teardown();clearPrivate();}
      config=next;
      if(!config.enabled){stopObserver();teardown();return;}
      startObserver();
      if(activeBox&&!needsInitialFill){
        // Interests steer later searches. Changing them requests nothing by itself.
        const planning=changed.some(k=>PLANNING.includes(k));
        if(changed.every(k=>['hideOriginal','hideOffered','openedVideos','memoryDays','prepareAhead',...PLANNING].includes(k)||blockKeys.includes(k))){applyOriginal(activeBox);if(blocksChanged)applyBlocks();if(planning)toast('Saved. Fresh feed will use your new interests.');}
        else{invalidate();fill(activeBox,'settings');}
      }else scheduleMount();
    }catch{stopObserver();teardown();}
  });
  const initToken=storageGeneration;
  Promise.all([getSettings(),api.storage.local.get({'mixfeed:network':null})]).then(([s,saved])=>{if(initToken===storageGeneration){config=s;setNetwork(saved['mixfeed:network']);startObserver();mount();}}).catch(()=>{stopObserver();teardown();});
})();
