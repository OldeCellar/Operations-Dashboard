(window.OCD_V=window.OCD_V||{})['data.js']='0.7.0';
/* Shared data loader. ONE setting decides where brewery_data.json lives.
   Stage 2 (now): this repo's own copy, kept fresh by the nightly bf_sync.yml Action and by the Scheduler/dashboard saves. */
window.OCD=window.OCD||{};
OCD.config={dataFile:'brewery_data.json',dataUrl:'https://raw.githubusercontent.com/OldeCellar/Operations-Dashboard/main/brewery_data.json'};
OCD.status={ok:false,error:null,loadedAt:null};
OCD._data=null;
/* ---- GitHub access (token lives only in this browser's localStorage; never in the repo) ---- */
OCD.gh={
  cfg(){let c={};try{c=JSON.parse(localStorage.getItem('ocd_gh')||'{}')}catch(e){}return Object.assign({repo:'OldeCellar/Operations-Dashboard',branch:'main',token:''},c);},
  setCfg(c){localStorage.setItem('ocd_gh',JSON.stringify(c));},
  has(){return !!OCD.gh.cfg().token;},
  headers(raw){return{Authorization:'Bearer '+OCD.gh.cfg().token,Accept:raw?'application/vnd.github.raw+json':'application/vnd.github+json'};},
  url(){return 'https://api.github.com/repos/'+OCD.gh.cfg().repo+'/contents/'+OCD.config.dataFile;},
  async fetchRemote(){   // authenticated read: no CDN lag, returns the blob SHA needed for safe writes
    const ref='?ref='+encodeURIComponent(OCD.gh.cfg().branch)+'&t='+Date.now();
    const r=await fetch(OCD.gh.url()+ref,{headers:OCD.gh.headers()});
    if(!r.ok) throw new Error('GitHub read failed: HTTP '+r.status);
    const j=await r.json(); let text;
    if(j.content&&j.encoding==='base64'){const bin=atob(j.content.replace(/\n/g,''));text=new TextDecoder().decode(Uint8Array.from(bin,c=>c.charCodeAt(0)));}
    else{const rr=await fetch(OCD.gh.url()+ref,{headers:OCD.gh.headers(true)});if(!rr.ok)throw new Error('GitHub read failed: HTTP '+rr.status);text=await rr.text();}
    return{data:JSON.parse(text),sha:j.sha};
  },
  async test(){
    const c=OCD.gh.cfg(); const r=await fetch('https://api.github.com/repos/'+c.repo,{headers:OCD.gh.headers()});
    if(!r.ok) throw new Error('Cannot open repo '+c.repo+' (HTTP '+r.status+'). Check the repo name and that the token has access to it.');
    const j=await r.json(); const rem=await OCD.gh.fetchRemote();
    return{repo:c.repo,canPush:!j.permissions||j.permissions.push!==false,savedAt:rem.data.savedAt};
  }
};

/* ---- Bookkeeping repo (private): ledger.json / catalog.json / settings.json. Needs the same token, with access to that repo. ---- */
OCD.books={
  cfg(){ const c=OCD.gh.cfg(); return {repo:c.booksRepo||'OldeCellar/Olde-Cellar-Bookeeping',branch:c.booksBranch||'main'}; },
  url(file){ return 'https://api.github.com/repos/'+OCD.books.cfg().repo+'/contents/'+file; },
  async read(file){
    if(!OCD.gh.has()) throw new Error('Add your GitHub token in Settings to open the bookkeeping data.');
    const ref='?ref='+encodeURIComponent(OCD.books.cfg().branch)+'&t='+Date.now();
    const r=await fetch(OCD.books.url(file)+ref,{headers:OCD.gh.headers()});
    if(r.status===404) throw new Error(file+' was not found in '+OCD.books.cfg().repo+'. Upload it there first.');
    if(r.status===401||r.status===403) throw new Error('GitHub refused access to '+OCD.books.cfg().repo+' (HTTP '+r.status+'). Give your token access to that repository.');
    if(!r.ok) throw new Error('GitHub read failed: HTTP '+r.status);
    const j=await r.json(); let text;
    if(j.content&&j.encoding==='base64'){const bin=atob(j.content.replace(/\n/g,''));text=new TextDecoder().decode(Uint8Array.from(bin,c=>c.charCodeAt(0)));}
    else{const rr=await fetch(OCD.books.url(file)+ref,{headers:OCD.gh.headers(true)});if(!rr.ok)throw new Error('GitHub read failed: HTTP '+rr.status);text=await rr.text();}
    return {data:JSON.parse(text),sha:j.sha};
  },
  async save(file,mutator,message,init){     // conflict-safe: re-reads the latest file, applies your change, commits
    const c=OCD.books.cfg(); let lastErr='';
    for(let attempt=1;attempt<=3;attempt++){
      let remote;                          // init: starting content when the file does not exist yet
      try{ remote=await OCD.books.read(file); }catch(e){ if(!init||!/was not found/.test(e.message)) throw e; remote={data:JSON.parse(JSON.stringify(init))}; }
      const obj=remote.data;
      mutator(obj);
      const bytes=new TextEncoder().encode(JSON.stringify(obj,null,1)); let bin='';
      for(let i=0;i<bytes.length;i+=0x8000) bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
      const r=await fetch(OCD.books.url(file),{method:'PUT',headers:OCD.gh.headers(),body:JSON.stringify({message:message||'Dashboard save',content:btoa(bin),branch:c.branch,sha:remote.sha})});
      if(r.ok) return obj;
      const e=await r.json().catch(()=>({}));lastErr=e.message||('HTTP '+r.status);
      if((r.status===409||r.status===422)&&attempt<3){await new Promise(s=>setTimeout(s,800));continue;}
      break;
    }
    throw new Error('Save failed: '+lastErr);
  }
};
/* Conflict-safe save: re-reads the LATEST file, applies your change to it, writes back. Nightly sync changes are never overwritten. */
OCD.save=async function(mutator,message){
  if(!OCD.gh.has()) throw new Error('No GitHub token saved yet. Open Settings first.');
  const c=OCD.gh.cfg(); let lastErr='';
  for(let attempt=1;attempt<=3;attempt++){
    const remote=await OCD.gh.fetchRemote(), obj=remote.data;
    mutator(obj); obj.savedAt=new Date().toISOString();
    const bytes=new TextEncoder().encode(JSON.stringify(obj,null,2)); let bin='';
    for(let i=0;i<bytes.length;i+=0x8000) bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
    const r=await fetch(OCD.gh.url(),{method:'PUT',headers:OCD.gh.headers(),body:JSON.stringify({message:message||'Dashboard save',content:btoa(bin),branch:c.branch,sha:remote.sha})});
    if(r.ok){OCD._data=obj;OCD.status={ok:true,error:null,loadedAt:new Date()};return obj;}
    const e=await r.json().catch(()=>({}));lastErr=e.message||('HTTP '+r.status);
    if((r.status===409||r.status===422)&&attempt<3){await new Promise(s=>setTimeout(s,800));continue;}
    break;
  }
  throw new Error('Save failed: '+lastErr);
};

OCD.load=async function(){
  try{
    if(OCD.gh.has()){ try{ OCD._data=(await OCD.gh.fetchRemote()).data; OCD.status={ok:true,error:null,loadedAt:new Date()}; return OCD._data; }catch(e){ console.warn('Authenticated read failed, using public copy',e); } }
    const res=await fetch(OCD.config.dataUrl,{cache:'no-cache'});
    if(!res.ok) throw new Error('HTTP '+res.status+' loading '+OCD.config.dataUrl);
    OCD._data=await res.json();
    OCD.status={ok:true,error:null,loadedAt:new Date()};
  }catch(e){
    OCD.status={ok:false,error:String(e&&e.message||e),loadedAt:null};
    console.warn('OCD data load failed',e);
  }
  return OCD._data;
};
OCD.ready=OCD.load();                       // resolves (never rejects) once the first load attempt finishes
OCD.get=()=>OCD._data;
OCD.reload=()=>{OCD.ready=OCD.load();return OCD.ready;};
/* ---- Request unit sizes (Units tab). brewery_data.json "requestUnits" = [{id,name,volL,active,builtin}].
   No table yet -> built-in defaults: Growler 1.95 L, Six-pack 2.07 L (6 x 0.345). Everything that needs a unit size asks here. ---- */
OCD.requestUnits=(function(){
  const DEFAULTS=[{id:'unit-growler',name:'Growler',volL:1.95,active:true,builtin:true},{id:'unit-sixpack',name:'Six-pack',volL:2.07,active:true,builtin:true}];
  const ok=v=>typeof v==='number'&&isFinite(v)&&v>0&&v<=50;
  const table=()=>{const d=OCD._data;return d&&Array.isArray(d.requestUnits)&&d.requestUnits.length?d.requestUnits:null;};
  function list(){
    const t=table(); if(!t) return DEFAULTS.map(u=>Object.assign({},u));
    const out=t.map(u=>Object.assign({},u));
    DEFAULTS.slice().reverse().forEach(d=>{ if(!out.some(u=>u.id===d.id)) out.unshift(Object.assign({},d)); });
    return out;
  }
  const byId=id=>list().find(u=>u.id===id)||null;
  function volL(id){ const u=byId(id), d=DEFAULTS.find(x=>x.id===id), v=u?Number(u.volL):NaN; return ok(v)?v:(d?d.volL:null); }
  return{DEFAULTS,hasTable:()=>!!table(),list,byId,volL,growlerL:()=>volL('unit-growler'),sixpackL:()=>volL('unit-sixpack')};
})();
/* ---- Tank Catalog (Tank Catalog tab). brewery_data.json "tankCatalog" = [{id,name,lane,cat,capL,active,combined}].
   No table yet -> built-in defaults below (Tank 01-03 lanes as before, Tank 05 = 100 L, Tank 06 = 60 L Spirit; unknown values blank).
   lane: ipa | lager | flex | spirit (same values the Beer Catalog uses). cat: '' (any) | core brand | filler | seasonal.
   combined (Tank 05 row only): when true the scheduler sees Tank 05 alone, with Tank 05 + Tank 06 capacity, and ignores Tank 06.
   Everything that needs the tanks asks here: list() = every row as saved; effective() = what the scheduler may use. ---- */
OCD.tanks=(function(){
  const LANES=[['ipa','IPA'],['lager','Lager'],['flex','Flex'],['spirit','Spirit']];
  const CATS=[['','Any'],['core brand','Core Brand'],['filler','Filler'],['seasonal','Seasonal']];
  const COMBINE={host:'tank-05',partner:'tank-06'};
  const DEFAULTS=[
    {id:'tank-01',name:'Tank 01',lane:'ipa',cat:'',capL:null,active:true,combined:false},
    {id:'tank-02',name:'Tank 02',lane:'lager',cat:'',capL:null,active:true,combined:false},
    {id:'tank-03',name:'Tank 03',lane:'flex',cat:'',capL:null,active:true,combined:false},
    {id:'tank-04',name:'Tank 04',lane:'',cat:'',capL:null,active:true,combined:false},
    {id:'tank-05',name:'Tank 05',lane:'',cat:'',capL:100,active:true,combined:false},
    {id:'tank-06',name:'Tank 06',lane:'spirit',cat:'',capL:60,active:true,combined:false}];
  const num=v=>typeof v==='number'&&isFinite(v)&&v>0;
  const table=()=>{const d=OCD._data;return d&&Array.isArray(d.tankCatalog)&&d.tankCatalog.length?d.tankCatalog:null;};
  const copy=t=>Object.assign({},t,{capL:num(Number(t.capL))?Number(t.capL):null,active:t.active!==false,combined:!!t.combined,cat:t.cat||'',lane:t.lane||''});
  const list=()=>(table()||DEFAULTS).map(copy);
  const byName=n=>list().find(t=>t.name===n)||null;
  const laneName=v=>{const l=LANES.find(x=>x[0]===v);return l?l[1]:(v||'');};
  const catName=v=>{const c=CATS.find(x=>x[0]===(v||''));return c?c[1]:(v||'');};
  function combinedActive(){const a=list().filter(t=>t.active),h=a.find(t=>t.id===COMBINE.host),p=a.find(t=>t.id===COMBINE.partner);return !!(h&&p&&h.combined);}
  function effective(){
    const a=list().filter(t=>t.active),h=a.find(t=>t.id===COMBINE.host),p=a.find(t=>t.id===COMBINE.partner),comb=!!(h&&p&&h.combined);
    return a.filter(t=>!(comb&&t.id===COMBINE.partner)).map(t=>{
      const o=Object.assign({},t,{parts:[t.name],combinedWith:null});
      if(comb&&t.id===COMBINE.host){o.capL=(num(t.capL)&&num(p.capL))?t.capL+p.capL:null;o.parts=[t.name,p.name];o.combinedWith=p.name;}
      return o;});
  }
  return{LANES,CATS,COMBINE,DEFAULTS,hasTable:()=>!!table(),list,byName,laneName,catName,combinedActive,effective};
})();
/* Brew-day settings. brewery_data.json "scheduleRules" = {brewDays:[0=Sun..6=Sat], minDaysAfterKeg}. */
OCD.scheduleRules={get(){const r=(OCD._data&&OCD._data.scheduleRules)||{};
  return{brewDays:Array.isArray(r.brewDays)?r.brewDays:[6],minDaysAfterKeg:Number.isInteger(r.minDaysAfterKeg)&&r.minDaysAfterKeg>=0?r.minDaysAfterKeg:1};}};
/* Beer-name -> {primary, categories} in the Request Log's vocabulary, built from the catalog (enabled beers only). */
OCD.requestLogCatalog=function(){
  const d=OCD._data; if(!d||!Array.isArray(d.beers)) return null;
  const L={'core brand':'Core Brands','filler':'Fillers','seasonal':'Seasonal'}, out={};
  d.beers.filter(b=>b.enabled!==false&&L[b.cat]).forEach(b=>{
    const o=out[b.name]||(out[b.name]={primary:null,categories:[]});
    if(!o.categories.includes(L[b.cat])) o.categories.push(L[b.cat]);
  });
  Object.values(out).forEach(o=>o.primary=o.categories.includes('Seasonal')?'Seasonal':o.categories[0]);
  return out;
};
