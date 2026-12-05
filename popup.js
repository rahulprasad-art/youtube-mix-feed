'use strict';
(async()=>{
  const api=browser, E=globalThis.MixFeedEngine;
  const $=id=>document.getElementById(id), status=$('status');
  const keys=['enabled','total','subsPct','similarPct','randomPct','hideOriginal','useHistory','surprisePct'];
  let interests=[],custom=[];
  function read(){return E.settings({...Object.fromEntries(keys.map(k=>[k,$(k).type==='checkbox'?$(k).checked:Number($(k).value)])),interests,customCategories:custom});}
  function preview(){const s=read(),counts=E.quotas(E.weights(s),s.total);for(const k of E.KEYS){$(k+'Count').textContent=counts[k]+' videos';$(k+'Bar').style.width=100*counts[k]/s.total+'%';}for(const k of ['subsPct','similarPct','randomPct','total'])$(k).parentElement.querySelector('output').textContent=$(k).value;$('surpriseValue').textContent=s.surprisePct+'%';$('surprisePct').disabled=!interests.length;$('hint').textContent=s.subsPct+s.similarPct+s.randomPct?'Target counts; actual counts depend on availability.':'Enable at least one source to show a mix. Category feeds remain available.';}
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
  function show(s){interests=[...s.interests];custom=[...s.customCategories];for(const k of keys){const el=$(k);if(el.type==='checkbox')el.checked=s[k];else el.value=s[k];}renderInterests();preview();}
  async function save(values){try{await api.storage.local.set(values);status.textContent='';}catch{status.textContent='Could not save settings. Please try again.';}}
  function addTopic(){
    const value=$('customTopic').value, next=E.customCategories([...custom,value]);
    if(next.length===custom.length){status.textContent='Enter a unique category of 1–40 characters (maximum 8).';return;}
    custom=next;interests=[...interests,custom.at(-1)];$('customTopic').value='';renderInterests();preview();save({customCategories:custom,interests:read().interests});
  }
  try{show(E.settings(await api.storage.local.get(E.DEFAULTS)));for(const k of keys){$(k).addEventListener('input',preview);$(k).addEventListener('change',()=>save({[k]:read()[k]}));}$('addTopic').addEventListener('click',addTopic);$('customTopic').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addTopic();}});$('reset').addEventListener('click',()=>{const {enabled,...defaults}=E.DEFAULTS;show(E.settings({...defaults,enabled:read().enabled}));save(defaults);});}catch{status.textContent='Could not load settings. Reopen this popup.';}
})();
