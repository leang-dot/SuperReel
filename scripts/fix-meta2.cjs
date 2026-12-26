const fs=require('fs');
const p='src/main/services/metaService.ts';
let t=fs.readFileSync(p,'utf8');
const bad1="    throw new MetaApiError(Meta API returned an invalid response ().)";
const good1="    throw new MetaApiError(`Meta API returned an invalid response (${res.status}).`)";
const bad2="  if (!res.ok) throw new MetaApiError(Meta API request failed ().)";
const good2="  if (!res.ok) throw new MetaApiError(`Meta API request failed (${res.status}).`)";
if(!t.includes(bad1) || !t.includes(bad2)) { console.error('not found'); process.exit(1); }
t=t.replace(bad1,good1).replace(bad2,good2);
fs.writeFileSync(p,t);
console.log('ok');
