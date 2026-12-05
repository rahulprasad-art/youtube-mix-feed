/* Firefox event page: session-only state, scoped to a single YouTube tab.
 * Messages are serialized; a new fill claims the tab and invalidates old writes.
 * No network requests are made here. */
'use strict';
const api=browser, E=globalThis.MixFeedEngine;
const prefix='mixfeed:tab:';
let queue=Promise.resolve();
function serial(fn){const job=queue.then(fn);queue=job.catch(()=>{});return job;}
async function clearAll(useHistory){
  const all=await api.storage.session.get(null);
  const keys=Object.keys(all).filter(k=>k.startsWith(prefix)&&(useHistory===undefined||all[k].useHistory!==useHistory));
  if(keys.length)await api.storage.session.remove(keys);
}
function fromYouTube(sender){
  try{return sender.id===api.runtime.id&&Number.isInteger(sender.tab?.id)&&sender.tab.id>=0&&sender.frameId===0&&new URL(sender.url).origin==='https://www.youtube.com';}catch{return false;}
}
api.runtime.onMessage.addListener((message,sender)=>{
  if(!fromYouTube(sender)||!['claim','save'].includes(message?.type)||typeof message.owner!=='string'||message.owner.length>80)return;
  return serial(async()=>{
    const key=prefix+sender.tab.id;
    const config=E.settings(await api.storage.local.get(E.DEFAULTS));
    if(!config.enabled||config.useHistory!==message.useHistory)return {ok:false};
    const stored=(await api.storage.session.get(key))[key];
    if(message.type==='claim'){
      const state=E.cleanState(stored?.useHistory===config.useHistory?stored.state:undefined,Date.now(),config.useHistory);
      await api.storage.session.set({[key]:{owner:message.owner,useHistory:config.useHistory,state}});
      return {ok:true,state};
    }
    if(stored?.owner!==message.owner||stored.useHistory!==config.useHistory)return {ok:false};
    await api.storage.session.set({[key]:{owner:message.owner,useHistory:config.useHistory,state:E.cleanState(message.state,Date.now(),config.useHistory)}});
    return {ok:true};
  });
});
api.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local')return;
  if(changes.enabled&&changes.enabled.newValue!==true)return serial(()=>clearAll()).catch(()=>{});
  if(changes.useHistory&&changes.useHistory.oldValue!==changes.useHistory.newValue)return serial(()=>clearAll(changes.useHistory.newValue===true)).catch(()=>{});
});
api.tabs.onRemoved.addListener(id=>serial(()=>api.storage.session.remove(prefix+id)).catch(()=>{}));
