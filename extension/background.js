/* Firefox event page: session-only state, scoped to a single YouTube tab.
 * Messages are serialized per tab; privacy purges are global barriers.
 * A new fill claims the tab and invalidates old writes.
 * No network requests are made here. */
'use strict';
const api=browser, E=globalThis.MixFeedEngine;
const prefix='mixfeed:tab:';
let barrier=Promise.resolve();
const queues=new Map();
function serialTab(id,fn){
  const job=Promise.all([barrier,queues.get(id)]).then(fn);
  const tail=job.catch(()=>{});queues.set(id,tail);
  tail.then(()=>{if(queues.get(id)===tail)queues.delete(id);});return job;
}
function serialAll(fn){
  const job=Promise.all([barrier,...queues.values()]).then(fn);
  barrier=job.catch(()=>{});return job;
}
async function clearAll(useHistory){
  const all=await api.storage.session.get(null);
  const keys=Object.keys(all).filter(k=>k.startsWith(prefix)&&(useHistory===undefined||all[k].useHistory!==useHistory));
  if(keys.length)await api.storage.session.remove(keys);
}
function fromYouTube(sender){
  try{return sender.id===api.runtime.id&&Number.isInteger(sender.tab?.id)&&sender.tab.id>=0&&sender.frameId===0&&new URL(sender.url).origin==='https://www.youtube.com';}catch{return false;}
}
// Opened videos are recorded here because the page may unload straight after a click.
let openedQueue=Promise.resolve();
function recordOpened(id){
  const job=openedQueue.then(async()=>{
    const config=E.settings(await api.storage.local.get(E.DEFAULTS));
    if(!config.enabled||!config.skipOpened)return {ok:false};
    await api.storage.local.set({openedVideos:E.settings({openedVideos:[...config.openedVideos.filter(x=>x!==id),id]}).openedVideos});
    return {ok:true};
  });
  openedQueue=job.catch(()=>{});return job;
}
api.runtime.onMessage.addListener((message,sender)=>{
  if(message?.type==='opened')return fromYouTube(sender)&&E.validId(message.id)?recordOpened(message.id):undefined;
  if(!fromYouTube(sender)||!['claim','save','position','reset'].includes(message?.type)||typeof message.owner!=='string'||message.owner.length>80)return;
  return serialTab(sender.tab.id,async()=>{
    const key=prefix+sender.tab.id;
    const config=E.settings(await api.storage.local.get(E.DEFAULTS));
    if(!config.enabled||config.useHistory!==message.useHistory)return {ok:false};
    if(!E.validAccountKey(message.account))return {ok:false};
    // An unrecognized document must never overwrite or read the last known account.
    // Its data is confined to content-script memory until a recognizable hint arrives.
    if(message.account.startsWith('unknown:'))return message.type==='claim'
      ?{ok:true,transient:true,state:E.cleanState(undefined,Date.now(),config.useHistory)}
      :{ok:true};
    const stored=(await api.storage.session.get(key))[key];
    if(message.type==='claim'){
      const state=E.cleanState(stored?.useHistory===config.useHistory&&stored.account===message.account?stored.state:undefined,Date.now(),config.useHistory);
      state.category=E.categoryName(config,state.category);
      if(!E.viewMatches(state.view,E.categorySettings(config,state.category)))state.view=null;
      await api.storage.session.set({[key]:{owner:message.owner,account:message.account,useHistory:config.useHistory,state}});
      return {ok:true,state};
    }
    if(stored?.owner!==message.owner||stored.useHistory!==config.useHistory||stored.account!==message.account)return {ok:false};
    if(message.type==='reset'){await api.storage.session.remove(key);return {ok:true};}
    if(message.type==='position'){
      const state=E.cleanState(stored.state,Date.now(),config.useHistory);
      if(!E.viewMatches(state.view,E.categorySettings(config,state.category))||state.view.id!==message.viewId)return {ok:false};
      state.view=E.cleanView({...state.view,position:message.position});
      await api.storage.session.set({[key]:{...stored,state}});return {ok:true};
    }
    const state=E.cleanState(message.state,Date.now(),config.useHistory);
    state.category=E.categoryName(config,state.category);
    if(!E.viewMatches(state.view,E.categorySettings(config,state.category)))state.view=null;
    await api.storage.session.set({[key]:{owner:message.owner,account:message.account,useHistory:config.useHistory,state}});
    return {ok:true};
  });
});
api.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local')return;
  if(changes.enabled&&changes.enabled.newValue!==true)return serialAll(()=>clearAll()).catch(()=>{});
  if(changes.useHistory&&changes.useHistory.oldValue!==changes.useHistory.newValue)return serialAll(()=>clearAll(changes.useHistory.newValue===true)).catch(()=>{});
});
api.tabs.onRemoved.addListener(id=>serialTab(id,()=>api.storage.session.remove(prefix+id)).catch(()=>{}));
