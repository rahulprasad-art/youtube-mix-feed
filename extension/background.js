/* Firefox event page. Keeps session-only state for each YouTube tab, and lasting
 * preferences and memory for each YouTube account, in Firefox only.
 * Messages are serialized per tab; privacy purges are global barriers.
 * A new fill claims the tab and invalidates old writes.
 * No network requests are made here. */
'use strict';
const api=browser, E=globalThis.MixFeedEngine, P=globalThis.MixFeedPreferences, N=globalThis.MixFeedNetwork;
/* Saved candidate videos belong to an account, so its tabs share them instead of
 * each requesting their own. Like all session state they are kept in memory only. */
const prefix='mixfeed:tab:', POOL='mixfeed:pool:', MAX_POOLS=4;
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
  const keys=Object.keys(all).filter(k=>(k.startsWith(prefix)||k.startsWith(POOL))&&(useHistory===undefined||all[k].useHistory!==useHistory));
  if(keys.length)await api.storage.session.remove(keys);
}
function fromYouTube(sender){
  try{return sender.id===api.runtime.id&&Number.isInteger(sender.tab?.id)&&sender.tab.id>=0&&sender.frameId===0&&new URL(sender.url).origin==='https://www.youtube.com';}catch{return false;}
}
let poolQueue=Promise.resolve();
function serialPools(fn){const job=poolQueue.then(fn);poolQueue=job.catch(()=>{});return job;}
async function readPool(account,useHistory){
  const saved=(await api.storage.session.get(POOL+account))[POOL+account];
  return saved?.useHistory===useHistory?saved:{};
}
// What another tab saved in the meantime is kept.
function writePool(account,useHistory,state){
  return serialPools(async()=>{
    const saved=await readPool(account,useHistory),join=(a=[],b=[])=>[...new Set([...a.filter(x=>!b.includes(x)),...b])];
    const merged=E.cleanState({cache:E.mergePools(saved.cache,state.cache),topics:join(saved.topics,state.topics),seeds:join(saved.seeds,state.seeds),likedSeeds:join(saved.likedSeeds,state.likedSeeds)},Date.now(),useHistory);
    const all=await api.storage.session.get(null),others=Object.keys(all).filter(k=>k.startsWith(POOL)&&k!==POOL+account).sort((a,b)=>(all[b].time||0)-(all[a].time||0));
    if(others.length>=MAX_POOLS)await api.storage.session.remove(others.slice(MAX_POOLS-1));
    await api.storage.session.set({[POOL+account]:{useHistory,time:Date.now(),cache:merged.cache,topics:merged.topics,seeds:merged.seeds,likedSeeds:merged.likedSeeds}});
  });
}
const withoutPool=state=>({...state,cache:{},topics:[],seeds:[],likedSeeds:[]});
/* Every request to YouTube needs permission from here, so the budget and cooldowns
 * hold for all tabs together. Cooldowns are saved, and outlast a restart. Tabs see
 * changes to the saved record and update what they show. */
const COOLDOWN='mixfeed:network', REQUESTS='mixfeed:requests';
let networkQueue=Promise.resolve();
function serialNetwork(fn){const job=networkQueue.then(fn);networkQueue=job.catch(()=>{});return job;}
function fromNetwork(message){
  return serialNetwork(async()=>{
    const saved=(await api.storage.local.get(COOLDOWN))[COOLDOWN],requests=(await api.storage.session.get(REQUESTS))[REQUESTS],now=Date.now();
    const before=N.clean({...saved,requests},now);let result={ok:true},state;
    if(message.type==='permit'){
      if((await api.storage.local.get({enabled:false})).enabled!==true)return {ok:false,reason:'off',wait:0};
      ({state,...result}=N.permit(before,now,{background:message.background===true}));
    }else state=message.outcome==='limited'?N.onLimit(before,now,message.retryAfter):N.onSuccess(before,now);
    const pick=({until,strikes,at,probing,probe})=>({until,strikes,at,probing,probe});
    if(JSON.stringify(pick(state))!==JSON.stringify(pick(before)))await api.storage.local.set({[COOLDOWN]:pick(state)});
    if(state.requests.length!==before.requests.length)await api.storage.session.set({[REQUESTS]:state.requests});
    return {...result,until:state.until};
  });
}
/* One profile per YouTube account. The only hint is a hash of the profile picture,
 * so it is hashed again with a random value that exists only in this Firefox
 * profile. Stored names therefore cannot be matched with a picture or another
 * computer. Changing the picture starts a new, empty profile: profiles are never
 * joined unless the user chooses to in the popup. */
const PREFS='mixfeed:prefs:', MEMORY='mixfeed:memory:', INDEX='mixfeed:profiles', SALT='mixfeed:salt';
const PROFILE_ID=/^(guest|[a-f0-9]{32})$/, MEMORY_IDLE_MS=180*86400000, MAX_PROFILES=20;
let profileQueue=Promise.resolve();
// Every change reads, edits and writes, so changes run one after another.
function serialProfiles(fn){const job=profileQueue.then(fn);profileQueue=job.catch(()=>{});return job;}
const hex=bytes=>Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
async function profileId(account){
  if(account==='guest')return 'guest';
  let salt=(await api.storage.local.get(SALT))[SALT];
  if(typeof salt!=='string'||!/^[a-f0-9]{32}$/.test(salt)){salt=hex(crypto.getRandomValues(new Uint8Array(16)));await api.storage.local.set({[SALT]:salt});}
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(salt+':'+account)))).slice(0,32);
}
async function readProfile(id){
  const found=await api.storage.local.get([PREFS+id,MEMORY+id]);
  return {id,prefs:P.cleanPrefs(found[PREFS+id]),memory:P.cleanMemory(found[MEMORY+id])};
}
async function readIndex(){
  const raw=(await api.storage.local.get(INDEX))[INDEX],out={};
  for(const [id,x] of Object.entries(raw&&typeof raw==='object'?raw:{}))if(PROFILE_ID.test(id)&&Number.isFinite(x?.used))out[id]={number:Number.isInteger(x.number)?x.number:1,used:x.used};
  return out;
}
// Saves a profile and notes that it was used. Nothing is stored for an account
// until there is something to remember.
async function writeProfile(id,values){
  const index=await readIndex(),now=Date.now(),remove=[];
  index[id]={number:index[id]?.number??(id==='guest'?0:Math.max(0,...Object.values(index).map(x=>x.number))+1),used:now};
  // Forget what was shown to accounts unused for six months. What they said stays.
  for(const [other,x] of Object.entries(index))if(other!==id&&now-x.used>MEMORY_IDLE_MS)remove.push(MEMORY+other);
  const old=Object.keys(index).filter(x=>x!==id).sort((a,b)=>index[a].used-index[b].used);
  for(const other of old){
    if(Object.keys(index).length<=MAX_PROFILES)break;
    // Only records without any feedback are dropped to make room.
    if(!P.isEmpty((await readProfile(other)).prefs))continue;
    delete index[other];remove.push(PREFS+other,MEMORY+other);
  }
  if(remove.length)await api.storage.local.remove(remove);
  const data={[INDEX]:index};
  if(values.prefs)data[PREFS+id]=values.prefs;
  if(values.memory)data[MEMORY+id]=values.memory;
  await api.storage.local.set(data);
}
const knownAccount=account=>E.validAccountKey(account)&&!account.startsWith('unknown:');
// Feedback, recommendations and opened videos from a YouTube page.
function fromPage(message,sender){
  const {type,account}=message;
  if(!knownAccount(account))return Promise.resolve({ok:false});
  return serialProfiles(async()=>{
    const config=E.settings(await api.storage.local.get(E.DEFAULTS)),key=prefix+sender.tab.id;
    // The tab must still belong to the account the message speaks for.
    if(!config.enabled||(await api.storage.session.get(key))[key]?.account!==account)return {ok:false};
    if(type==='shown'&&!config.memoryDays||type==='opened'&&!config.skipOpened)return {ok:false};
    const id=await profileId(account),{prefs,memory}=await readProfile(id);
    if(type==='feedback'){const next=P.change(prefs,message.change);await writeProfile(id,{prefs:next});return {ok:true,prefs:next};}
    if(type==='shown'){await writeProfile(id,{memory:P.addShown(memory,message.ids.filter(E.validId).slice(0,E.MAX_VIEW))});return {ok:true};}
    await writeProfile(id,{memory:P.addOpened(memory,message.id)});return {ok:true};
  });
}
/* Requests from the popup. "profiles" describes the account in the current tab, or
 * the one used last, and any others saved here. The rest edit one profile. */
async function activeProfile(tabId,index){
  const key=prefix+tabId,account=(await api.storage.session.get(key))[key]?.account;
  if(account)return profileId(account);
  return Object.keys(index).sort((a,b)=>index[b].used-index[a].used)[0]||null;
}
function fromPopup(message){
  return serialProfiles(async()=>{
    const index=await readIndex(),{id}=message;
    if(message.type==='profiles'){
      const active=await activeProfile(message.tabId,index),others=[];
      for(const [other,x] of Object.entries(index)){if(other===active)continue;const {prefs}=await readProfile(other);others.push({id:other,...x,ratings:prefs.ratings.length,favourites:prefs.favourites.length,topics:prefs.topics.length});}
      return {ok:true,active:active&&{...(await readProfile(active)),number:index[active]?.number??null},others:others.sort((a,b)=>b.used-a.used)};
    }
    if(!PROFILE_ID.test(id||''))return {ok:false};
    const {prefs,memory}=await readProfile(id);
    if(message.type==='edit'){await writeProfile(id,{prefs:P.change(prefs,message.change)});return {ok:true};}
    if(message.type==='forget'){
      if(message.what!=='shown'&&message.what!=='opened')return {ok:false};
      await writeProfile(id,{memory:{...memory,[message.what]:[]}});return {ok:true};
    }
    if(message.type==='delete'){delete index[id];await api.storage.local.remove([PREFS+id,MEMORY+id]);await api.storage.local.set({[INDEX]:index});return {ok:true};}
    // Move preferences to the current account. Refused if that would mix two sets.
    if(message.type==='adopt'&&PROFILE_ID.test(message.from||'')&&message.from!==id&&index[message.from]){
      if(!P.isEmpty(prefs))return {ok:false,reason:'not empty'};
      const old=await readProfile(message.from);
      await writeProfile(id,{prefs:old.prefs,memory:P.cleanMemory({shown:[...old.memory.shown,...memory.shown],opened:[...old.memory.opened,...memory.opened]})});
      const latest=await readIndex();delete latest[message.from];
      await api.storage.local.remove([PREFS+message.from,MEMORY+message.from]);await api.storage.local.set({[INDEX]:latest});return {ok:true};
    }
    return {ok:false};
  });
}
const isPopup=sender=>sender.id===api.runtime.id&&!!sender.url&&sender.url.startsWith(api.runtime.getURL('popup.html'));
/* Runs after an install or update, and is safe to repeat. The version is saved last,
 * so an upgrade that was interrupted runs again. */
function upgrade(){
  return serialAll(async()=>{
    const patch=E.migrate(await api.storage.local.get('schemaVersion'));
    if(!Object.keys(patch).length)return;
    const all=await api.storage.session.get(null),changed={};
    for(const [key,record] of Object.entries(all)){
      if(key.startsWith(POOL))changed[key]=E.migrateSession(record);
      else if(key.startsWith(prefix)&&record?.state)changed[key]={...record,state:E.migrateSession(record.state)};
    }
    if(Object.keys(changed).length)await api.storage.session.set(changed);
    await api.storage.local.set(patch);
  });
}
api.runtime.onInstalled.addListener(()=>upgrade().catch(()=>{}));
api.runtime.onMessage.addListener((message,sender)=>{
  if(['profiles','edit','forget','delete','adopt'].includes(message?.type))return isPopup(sender)?fromPopup(message):undefined;
  if(message?.type==='opened')return fromYouTube(sender)&&E.validId(message.id)?fromPage(message,sender):undefined;
  if(message?.type==='shown')return fromYouTube(sender)&&Array.isArray(message.ids)?fromPage(message,sender):undefined;
  if(message?.type==='feedback')return fromYouTube(sender)&&message.change&&typeof message.change==='object'?fromPage(message,sender):undefined;
  if(message?.type==='permit'||message?.type==='network'&&['ok','limited'].includes(message.outcome))return fromYouTube(sender)?fromNetwork(message):undefined;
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
      // Wait for pages another tab is saving.
      const pool=await serialPools(()=>readPool(message.account,config.useHistory));
      const {cache,topics,seeds,likedSeeds}=pool,own=stored?.useHistory===config.useHistory&&stored.account===message.account?stored.state:{};
      const state=E.cleanState({...own,cache,topics,seeds,likedSeeds},Date.now(),config.useHistory);
      if(!E.viewMatches(state.view,config))state.view=null;
      const id=await profileId(message.account);
      await api.storage.session.set({[key]:{owner:message.owner,account:message.account,useHistory:config.useHistory,state:withoutPool(state)}});
      // Wait for earlier feedback, so this page starts from the latest preferences.
      return {ok:true,state,profile:await serialProfiles(()=>readProfile(id))};
    }
    if(stored?.owner!==message.owner||stored.useHistory!==config.useHistory||stored.account!==message.account)return {ok:false};
    if(message.type==='reset'){await api.storage.session.remove(key);return {ok:true};}
    if(message.type==='position'){
      const state=E.cleanState(stored.state,Date.now(),config.useHistory);
      if(!E.viewMatches(state.view,config)||state.view.id!==message.viewId)return {ok:false};
      state.view=E.cleanView({...state.view,position:message.position});
      await api.storage.session.set({[key]:{...stored,state}});return {ok:true};
    }
    const state=E.cleanState(message.state,Date.now(),config.useHistory);
    if(!E.viewMatches(state.view,config))state.view=null;
    await writePool(message.account,config.useHistory,state);
    await api.storage.session.set({[key]:{owner:message.owner,account:message.account,useHistory:config.useHistory,state:withoutPool(state)}});
    return {ok:true};
  });
});
api.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local')return;
  if(changes.enabled&&changes.enabled.newValue!==true)return serialAll(()=>clearAll()).catch(()=>{});
  if(changes.useHistory&&changes.useHistory.oldValue!==changes.useHistory.newValue)return serialAll(()=>clearAll(changes.useHistory.newValue===true)).catch(()=>{});
});
api.tabs.onRemoved.addListener(id=>serialTab(id,()=>api.storage.session.remove(prefix+id)).catch(()=>{}));
