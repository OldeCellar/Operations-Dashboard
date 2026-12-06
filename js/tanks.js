(window.OCD_V=window.OCD_V||{})['tanks.js']='0.1.0';
/* Tank Catalog tab: one row per fermentation tank (lane, optional category, capacity in liters, active, and the Tank 05 + Tank 06 combine box).
   Saved to brewery_data.json as "tankCatalog" through OCD.save (re-reads the latest file, applies the change, commits).
   Everything else reads the tanks from OCD.tanks (js/data.js). No table yet = the built-in defaults are shown until you press Save tanks.
   This tab changes no schedule by itself: the Production Schedule keeps its current three-tank logic until the scheduling engine is switched to the catalog. */
window.Tanks=(()=>{
  let started=false,wired=false,draft=[];
  const $=id=>document.getElementById(id);
  const MAXL=2000, C=()=>OCD.tanks.COMBINE;
  const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const fmt=v=>v==null||v===''?'':String(Math.round(Number(v)*100)/100);

  function injectStyle(){
    if(document.getElementById('tk-style')) return;
    const s=document.createElement('style'); s.id='tk-style';
    s.textContent=`#tk .tk-note{font:12px var(--mono);color:var(--ink-2);margin:0 0 12px;max-width:900px;line-height:1.5}
#tk .tk-status{font:12px var(--mono);color:var(--ink-3);margin:0 0 10px}
#tk .tk-status.err{color:var(--red);font-weight:700}
#tk .tablewrap{overflow-x:auto;background:var(--panel);border:1px solid var(--border);border-radius:6px;max-width:900px}
#tk table{border-collapse:collapse;width:100%;font-size:13px}
#tk th{background:#8a8478;color:#fff;font:11px var(--mono);letter-spacing:.08em;text-transform:uppercase;text-align:left;padding:9px 10px;white-space:nowrap}
#tk th.n{text-align:right}
#tk td{padding:8px 10px;border-top:1px solid var(--border);vertical-align:middle}
#tk select,#tk input[type=text]{font:13px var(--mono);padding:6px 8px;border:1px solid var(--border);border-radius:3px;background:#fff;color:var(--ink);box-sizing:border-box}
#tk input.cap{text-align:right;width:90px}
#tk input.nm{width:110px}
#tk td.nmro{font:600 14px var(--mono)}
#tk td.id{font:11px var(--mono);color:var(--ink-3)}
#tk td.tag{font:11px var(--mono);color:var(--ink-2)}
#tk tr.off{opacity:.55}
#tk tr.need td.need{background:#fbe9e7}
#tk .tk-sum{font:12px var(--mono);color:var(--ink-2);margin:14px 0 0;max-width:900px;line-height:1.6}
#tk .tk-actions{display:flex;gap:10px;align-items:center;margin-top:12px;max-width:900px}
#tk .rm{font:11px var(--mono);padding:3px 9px;border:1px solid var(--btn-hover);background:var(--btn);border-radius:3px;cursor:pointer;color:var(--ink)}`;
    document.head.appendChild(s);
  }
  function build(){
    $('tk').innerHTML=`<p class="tk-note">One row per fermentation tank. <b>Lane</b> says which beers the tank takes (the lane is set on each beer in the Beer Catalog). <b>Category</b> is optional: leave it on Any, or limit the tank to Core Brand, Filler or Seasonal beers. <b>Capacity</b> is used to check that a batch fits. Tick <b>Combine with Tank 06</b> on the Tank 05 row to schedule Tank 05 and Tank 06 as one tank (Tank 06 is then ignored). Tanks are switched off with Active, not deleted, so past batches keep their tank. Names cannot be changed once saved.</p>
<p class="tk-status" id="tk-status"></p>
<div class="tablewrap"><table><thead><tr><th>Tank</th><th>Lane</th><th>Category</th><th class="n">Capacity (L)</th><th>Active</th><th>Combine</th><th>ID</th><th></th></tr></thead><tbody id="tk-body"></tbody></table></div>
<p class="tk-sum" id="tk-sum"></p>
<div class="tk-actions"><button class="ocd-btn ghost" id="tk-add">+ Add tank</button><span style="flex:1"></span><button class="ocd-btn ghost" id="tk-revert">Discard changes</button><button class="ocd-btn" id="tk-save">Save tanks</button></div>`;
  }
  const slug=n=>String(n).trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  function wire(){
    if(wired) return; wired=true;
    $('tk-add').onclick=()=>{
      const nums=draft.map(r=>parseInt(String(r.name).replace(/\D/g,''),10)||0), n=Math.max(0,...nums)+1, name='Tank '+String(n).padStart(2,'0');
      draft.push({id:'tank-'+slug(name),name,lane:'',cat:'',capL:'',active:true,combined:false,isNew:true}); render();
    };
    $('tk-revert').onclick=()=>{loadDraft();render();status('Changes discarded.');};
    $('tk-save').onclick=save;
    const body=$('tk-body');
    body.addEventListener('input',e=>{const t=e.target,r=draft.find(x=>x.id===t.dataset.id);if(!r)return;if(t.dataset.f==='name'||t.dataset.f==='capL')r[t.dataset.f]=t.value;});
    body.addEventListener('change',e=>{
      const t=e.target,r=draft.find(x=>x.id===t.dataset.id); if(!r) return; const f=t.dataset.f;
      if(f==='lane'||f==='cat') r[f]=t.value;
      else if(f==='active'||f==='combined'){ r[f]=t.checked; }
      render();
    });
    body.addEventListener('click',e=>{const b=e.target.closest('[data-rm]');if(b){draft=draft.filter(x=>x.id!==b.dataset.rm);render();}});
  }
  function loadDraft(){draft=OCD.tanks.list().map(t=>({id:t.id,name:t.name,lane:t.lane||'',cat:t.cat||'',capL:fmt(t.capL),active:t.active!==false,combined:!!t.combined,isNew:false}));}
  function status(text,err){const s=$('tk-status');if(!s)return;s.className='tk-status'+(err?' err':'');s.textContent=text;}
  function baseStatus(){
    const d=OCD.get();
    if(!d){status('Could not load the data file'+(OCD.status.error?': '+OCD.status.error:'.'),true);return;}
    status((OCD.tanks.hasTable()?'Saved tank catalog in use':'No tank catalog saved yet: the built-in defaults are shown, with blanks where the value is not known. Fill them in and press Save tanks')+' · data saved '+(d.savedAt?new Date(d.savedAt).toLocaleString():'unknown')+(OCD.gh.has()?'':' · add your GitHub token in Settings to save'));
  }
  const missing=r=>r.active&&(!r.lane||String(r.capL).trim()==='');
  function summary(){
    const a=draft.filter(r=>r.active), host=a.find(r=>r.id===C().host), partner=a.find(r=>r.id===C().partner), comb=!!(host&&partner&&host.combined);
    const capOf=r=>{const v=Number(String(r.capL).replace(',','.'));return isFinite(v)&&v>0?v:null;};
    const parts=a.filter(r=>!(comb&&r.id===C().partner)).map(r=>{
      let cap=capOf(r), nm=r.name;
      if(comb&&r.id===C().host){cap=(capOf(r)&&capOf(partner))?capOf(r)+capOf(partner):null;nm=r.name+' + '+partner.name;}
      return nm+' · '+(OCD.tanks.laneName(r.lane)||'no lane')+(r.cat?' · '+OCD.tanks.catName(r.cat):'')+' · '+(cap?fmt(cap)+' L':'capacity not set');
    });
    $('tk-sum').innerHTML='<b>What the scheduler will see once it uses this catalog:</b><br>'+(parts.length?parts.map(esc).join('<br>'):'No active tanks.');
  }
  function render(){
    const L=OCD.tanks.LANES, K=OCD.tanks.CATS, host=C().host;
    $('tk-body').innerHTML=draft.map(r=>{
      const comb=r.id===host?`<label><input type="checkbox" data-f="combined" data-id="${esc(r.id)}" ${r.combined?'checked':''}> with ${esc((draft.find(x=>x.id===C().partner)||{name:'Tank 06'}).name)}</label>`:'';
      return `<tr class="${r.active?'':'off'} ${missing(r)?'need':''}">
      <td class="${r.isNew?'':'nmro'}">${r.isNew?`<input type="text" class="nm" data-f="name" data-id="${esc(r.id)}" value="${esc(r.name)}" autocomplete="off">`:esc(r.name)}</td>
      <td class="need"><select data-f="lane" data-id="${esc(r.id)}"><option value="">(choose)</option>${L.map(l=>`<option value="${l[0]}" ${l[0]===r.lane?'selected':''}>${l[1]}</option>`).join('')}</select></td>
      <td><select data-f="cat" data-id="${esc(r.id)}">${K.map(k=>`<option value="${k[0]}" ${k[0]===r.cat?'selected':''}>${k[1]}</option>`).join('')}</select></td>
      <td class="n need"><input type="text" class="cap" inputmode="decimal" data-f="capL" data-id="${esc(r.id)}" value="${esc(r.capL)}" placeholder="liters" autocomplete="off"></td>
      <td><input type="checkbox" data-f="active" data-id="${esc(r.id)}" ${r.active?'checked':''}></td>
      <td class="tag">${comb}</td>
      <td class="id">${esc(r.id)}</td>
      <td class="tag">${r.isNew?`<button class="rm" data-rm="${esc(r.id)}">Remove</button>`:''}</td></tr>`;}).join('')||'<tr><td colspan="8">No tanks.</td></tr>';
    summary();
  }
  function collect(){
    const out=[],names=new Set(),ids=new Set();
    for(const r of draft){
      const name=String(r.name).trim(); if(!name) throw new Error('Every tank needs a name.');
      const k=name.toLowerCase(); if(names.has(k)) throw new Error('Two tanks are called "'+name+'". Names must be different.'); names.add(k);
      if(ids.has(r.id)) throw new Error('Two tanks share the ID '+r.id+'. Change one name.'); ids.add(r.id);
      if(r.active&&!r.lane) throw new Error('"'+name+'": choose a lane, or switch the tank off with Active.');
      const raw=String(r.capL).trim().replace(',','.'); let cap=null;
      if(raw!==''){ cap=Number(raw); if(!isFinite(cap)||cap<=0||cap>MAXL) throw new Error('"'+name+'": capacity must be a number above 0 and at most '+MAXL+' liters (or leave it blank for now).'); cap=Math.round(cap*100)/100; }
      out.push({id:r.id,name,lane:r.lane||'',cat:r.cat||'',capL:cap,active:!!r.active,combined:r.id===C().host?!!r.combined:false});
    }
    return out;
  }
  async function save(){
    if(!OCD.gh.has()){OCDSettings.open('To save, paste your GitHub token and click Save & test.');return;}
    let out; try{out=collect();}catch(e){status(e.message,true);return;}
    const blanks=out.filter(t=>t.active&&t.capL==null).map(t=>t.name);
    if(blanks.length&&!confirm('No capacity is set for: '+blanks.join(', ')+'.\n\nThe scheduler cannot check that a batch fits those tanks until a capacity is entered. Save anyway?')) return;
    $('tk-save').disabled=true; status('Saving to GitHub…');
    try{
      await OCD.save(o=>{o.tankCatalog=out;},'Save tank catalog (dashboard)');
      loadDraft(); render(); baseStatus(); status('Saved '+out.length+' tanks at '+new Date().toLocaleTimeString()+'.');
    }catch(e){status(e.message,true);}
    finally{ $('tk-save').disabled=false; }
  }
  async function load(){ await OCD.reload(); loadDraft(); render(); baseStatus(); }
  return{ mount(){ if(started) return; started=true; injectStyle(); build(); wire(); OCD.ready.then(()=>{loadDraft();render();baseStatus();}); }, reload(){ if(started) load(); } };
})();
