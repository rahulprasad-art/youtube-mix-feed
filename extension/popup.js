'use strict';
(async()=>{
  const api=browser, E=globalThis.MixFeedEngine;
  const $=id=>document.getElementById(id), status=$('status');
  const keys=Object.keys(E.DEFAULTS);
  function read(){return E.settings(Object.fromEntries(keys.map(k=>[k,$(k).type==='checkbox'?$(k).checked:Number($(k).value)])));}
  function preview(){const s=read(),counts=E.quotas(E.weights(s),s.total);for(const k of E.KEYS){$(k+'Count').textContent=counts[k]+' videos';$(k+'Bar').style.width=100*counts[k]/s.total+'%';}for(const k of ['subsPct','similarPct','randomPct','total'])$(k).parentElement.querySelector('output').textContent=$(k).value;$('hint').textContent=s.subsPct+s.similarPct+s.randomPct?'Target counts; actual counts depend on availability.':'Enable at least one source to show a mix.';}
  function show(s){for(const k of keys){const el=$(k);if(el.type==='checkbox')el.checked=s[k];else el.value=s[k];}preview();}
  async function save(values){try{await api.storage.local.set(values);status.textContent='';}catch{status.textContent='Could not save settings. Please try again.';}}
  try{show(E.settings(await api.storage.local.get(E.DEFAULTS)));for(const k of keys){$(k).addEventListener('input',preview);$(k).addEventListener('change',()=>save({[k]:read()[k]}));}$('reset').addEventListener('click',()=>{const {enabled,...defaults}=E.DEFAULTS;show({...defaults,enabled:read().enabled});save(defaults);});}catch{status.textContent='Could not load settings. Reopen this popup.';}
})();
