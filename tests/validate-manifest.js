const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
const root=path.join(__dirname,'../extension');const m=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
assert.equal(m.manifest_version,3);assert(/^\d+\.\d+\.\d+$/.test(m.version));assert(m.browser_specific_settings.gecko.id);assert(m.background.scripts.includes('background.js'));assert.equal(m.background.persistent,false);
for(const f of [...m.background.scripts,...Object.values(m.icons),m.action.default_popup,...Object.values(m.action.default_icon),...m.content_scripts.flatMap(s=>[...s.js,...s.css])])assert(fs.existsSync(path.join(root,f)),`Missing ${f}`);
console.log('Manifest references valid');
