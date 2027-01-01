'use strict';
(async()=>{
  const api=browser, E=globalThis.MixFeedEngine;
  const $=id=>document.getElementById(id), status=$('status');
  const keys=['enabled','total','subsPct','similarPct','randomPct','hideOriginal','useHistory','surprisePct','minMinutes','maxMinutes','skipOpened'];
  let interests=[],custom=[],blocks={},channelIds=[];
  function read(){return E.settings({...Object.fromEntries(keys.map(k=>[k,$(k).type==='checkbox'?$(k).checked:Number($(k).value)])),interests,customCategories:custom,...blocks});}
  function preview(){const s=read(),counts=E.quotas(E.weights(s),s.total);for(const k of E.KEYS){$(k+'Count').textContent=counts[k]+' videos';$(k+'Bar').style.width=100*counts[k]/s.total+'%';}for(const k of ['subsPct','similarPct','randomPct','total'])$(k).parentElement.querySelector('output').textContent=$(k).value;$('surpriseValue').textContent=s.surprisePct+'%';$('hint').textContent=s.subsPct+s.similarPct+s.randomPct?'Target counts; actual counts depend on availability.':'Enable at least one source to show a mix. Category feeds remain available.';}
  function renderInterests(){
    const list=$('interest-list');list.replaceChildren();
    for(const name of [...E.BUILTIN_CATEGORIES,...custom]){
      const row=document.createElement('div');row.className='interest-row';
      const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=interests.includes(name);label.className='toggle';label.append(check,document.createTextNode(name));row.append(label);
      check.addEventListener('change',()=>{interests=check.checked?[...new Set([...interests,name])]:interests.filter(x=>x!==name);preview();save({interests:read().interests});});
      if(custom.includes(name)){const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','Remove '+name);remove.addEventListener('click',()=>{custom=custom.filter(x=>x!==name);interests=interests.filter(x=>x!==name);renderInterests();preview();save({customCategories:custom,interests:read().interests});});row.append(remove);}
      list.append(row);
    }
    $('addTopic').disabled=custom.length>=E.MAX_CUSTOM;$('customTopic').disabled=custom.length>=E.MAX_CUSTOM;
  }
  const blockName=(key,x)=>key==='hiddenVideos'?x.title||x.id:x;
  function renderBlocks(){
    for(const key of E.BLOCK_KEYS){
      const list=$(key),rows=[...blocks[key]].reverse().map(entry=>{
        const row=document.createElement('div'),name=document.createElement('span'),remove=document.createElement('button');
        row.className='block-row';name.textContent=blockName(key,entry);
        remove.type='button';remove.textContent='×';remove.setAttribute('aria-label',(key==='hiddenVideos'?'Unhide ':'Unblock ')+blockName(key,entry));
        remove.addEventListener('click',()=>setBlocks(key,blocks[key].filter(x=>x!==entry)));
        row.append(name,remove);return row;
      });
      if(!rows.length){const empty=document.createElement('p');empty.className='empty';empty.textContent='None';rows.push(empty);}
      list.replaceChildren(...rows);
    }
    $('unhideAll').hidden=!blocks.hiddenVideos.length;
  }
  function setBlocks(key,values){blocks={...blocks,[key]:values};blocks=pickBlocks(E.settings(blocks));renderBlocks();
    if(key!=='blockedChannels')return save({[key]:blocks[key]});
    // Unblocking a name also unblocks the channel ID saved with it.
    const names=new Set(blocks.blockedChannels.map(E.fold));channelIds=channelIds.filter(x=>names.has(E.fold(x.name)));
    return save({blockedChannels:blocks.blockedChannels,blockedChannelIds:channelIds});
  }
  const pickBlocks=s=>Object.fromEntries(E.BLOCK_KEYS.map(k=>[k,s[k]]));
  function addWord(){
    const words=blocks.blockedWords,next=E.settings({blockedWords:[...words,$('blockWord').value]}).blockedWords;
    if(next.length===words.length){status.textContent='Enter a new word or phrase of 1–60 characters (maximum '+E.MAX_WORDS+').';return;}
    $('blockWord').value='';setBlocks('blockedWords',next);
  }
  // A maximum at or below the minimum is not selectable.
  function syncLengths(){const min=Number($('minMinutes').value);for(const o of $('maxMinutes').options)o.disabled=Number(o.value)>0&&Number(o.value)<=min;$('maxMinutes').value=read().maxMinutes;}
  function saveLengths(){syncLengths();const {minMinutes,maxMinutes}=read();save({minMinutes,maxMinutes});}
  function show(s){blocks=pickBlocks(s);channelIds=[...s.blockedChannelIds];renderBlocks();interests=[...s.interests];custom=[...s.customCategories];for(const k of keys){const el=$(k);if(el.type==='checkbox')el.checked=s[k];else el.value=s[k];}syncLengths();renderInterests();preview();}
  async function save(values){try{await api.storage.local.set(values);status.textContent='';}catch{status.textContent='Could not save settings. Please try again.';}}
  function addTopic(){
    const value=$('customTopic').value, next=E.customCategories([...custom,value]);
    if(next.length===custom.length){status.textContent='Enter a unique category of 1–40 characters (maximum 8).';return;}
    custom=next;interests=[...interests,custom.at(-1)];$('customTopic').value='';renderInterests();preview();save({customCategories:custom,interests:read().interests});
  }
  try{show(E.settings(await api.storage.local.get(E.DEFAULTS)));for(const k of keys){$(k).addEventListener('input',preview);$(k).addEventListener('change',()=>k.endsWith('Minutes')?saveLengths():save({[k]:read()[k],...(k==='hideOriginal'?{hideOffered:true}:{})}));}$('addWord').addEventListener('click',addWord);$('blockWord').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addWord();}});$('unhideAll').addEventListener('click',()=>setBlocks('hiddenVideos',[]));$('addTopic').addEventListener('click',addTopic);$('customTopic').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addTopic();}});$('reset').addEventListener('click',async()=>{/* Block lists took effort to build, so a settings reset keeps them. */const {enabled,...defaults}=E.DEFAULTS;for(const k of [...E.BLOCK_KEYS,'blockedChannelIds','openedVideos','memoryDays','hideOffered'])delete defaults[k];show(E.settings({...defaults,...blocks,blockedChannelIds:channelIds,enabled:read().enabled}));save(defaults);});}catch{status.textContent='Could not load settings. Reopen this popup.';}
})();
