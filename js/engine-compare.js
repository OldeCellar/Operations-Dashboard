(window.OCD_V=window.OCD_V||{})['engine-compare.js']='0.1.0';
/* Engine Compare tab (Module 2b dry run). Builds the schedule with the OLD engine (what Production Schedule shows today) and the NEW engine
   (SchedulerEngineV2, reads the Tank Catalog) and shows them side by side. Read-only: it saves nothing and changes nothing on the other tabs.
   Remove this tab once the Production Schedule has been switched to the new engine. */
window.EngineCompare=(()=>{
  let started=false;
  const $=id=>document.getElementById(id);
  const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  function css(){
    if($('ec-style'))return;const s=document.createElement('style');s.id='ec-style';
    s.textContent=`#ec .ec-note{font:12px var(--mono);color:var(--ink-2);margin:0 0 12px;max-width:980px;line-height:1.5}
#ec h3{font:700 13px var(--mono);letter-spacing:.06em;text-transform:uppercase;margin:18px 0 8px}
#ec .ec-bar{display:flex;gap:10px;align-items:center;margin-bottom:10px;font:12px var(--mono)}
#ec select{font:13px var(--mono);padding:6px 8px;border:1px solid var(--border);border-radius:3px;background:#fff}
#ec .tablewrap{overflow-x:auto;background:var(--panel);border:1px solid var(--border);border-radius:6px;max-width:1100px}
#ec table{border-collapse:collapse;width:100%;font-size:13px}
#ec th{background:#8a8478;color:#fff;font:11px var(--mono);letter-spacing:.06em;text-transform:uppercase;text-align:left;padding:8px 10px;white-space:nowrap}
#ec td{padding:7px 10px;border-top:1px solid var(--border);vertical-align:top}
#ec td.d{font:12px var(--mono);white-space:nowrap}
#ec tr.diff td.nw{background:#fff4d6}
#ec .fl{display:block;font:11px var(--mono);color:#a33}
#ec .ok{color:var(--ink-3)}
#ec ul{margin:0;padding-left:18px;font:12px var(--mono);line-height:1.6;max-width:1000px}
#ec li.stale,#ec li.error{color:#a33;font-weight:700}#ec li.data{color:#8a5a00}`;
    document.head.appendChild(s);
  }
  const cell=b=>b.map(x=>esc((x.tank||'').replace('Tank ','T')+' '+(x.beer?x.beer.name:'?'))+(x.extra?' (extra)':'')+(x.flags||[]).map(f=>`<span class="fl">⚑ ${esc(f.text)}</span>`).join('')).join('<br>')||'<span class="ok">no brew</span>';
  const plain=b=>b.map(x=>(x.tank||'')+'|'+(x.beer?x.beer.name:'')).join(';');
  function draw(){
    const d=OCD.get(),O=window.SchedulerEngine,N=window.SchedulerEngineV2,root=$('ec');
    if(!d||!O||!N){root.innerHTML='<p class="ec-note">Data not loaded yet. Press Refresh Data.</p>';return;}
    let o,n;
    try{o=O.build(d);n=N.build(d,OCD.tanks.effective());}catch(e){root.innerHTML='<p class="ec-note" style="color:#a33">Could not build the comparison: '+esc(e.message)+'</p>';console.error(e);return;}
    const weeks=Number(($('ec-weeks')||{value:26}).value)||26;
    const count=r=>{const m={};r.schedule.forEach(s=>s.brews.forEach(b=>{m[b.tank]=(m[b.tank]||0)+1;}));return m;};
    const co=count(o),cn=count(n),names=[...new Set([...Object.keys(co),...Object.keys(cn)])].sort();
    const rows=[];let diffs=0;
    for(let i=0;i<Math.min(weeks,n.schedule.length);i++){
      const a=o.schedule[i],b=n.schedule[i],ds=plain(a.brews)!==plain(b.brews);if(ds)diffs++;
      rows.push(`<tr class="${ds?'diff':''}"><td class="d">${esc(O.fmtISO(b.sat))}${b.skipped?'<br>skipped':''}</td><td>${cell(a.brews)}</td><td class="nw">${cell(b.brews)}</td></tr>`);
    }
    root.innerHTML=`<p class="ec-note">Dry run for the scheduling engine (Module 2b). <b>Old</b> is what the Production Schedule tab shows today (three tanks). <b>New</b> reads the Tank Catalog (${n.tanks.length} schedulable tanks), uses one rotation per lane and checks tank capacity. Nothing here is saved and no other tab uses the new engine yet. Rows that differ are highlighted. ⚑ marks a flag to look at.</p>
<div class="ec-bar"><label>Show</label><select id="ec-weeks">${[16,26,40,60].map(w=>`<option value="${w}"${w===weeks?' selected':''}>${w} weeks</option>`).join('')}</select><span>${diffs} of ${rows.length} weeks differ. Brews in the 60-week window: old ${Object.values(co).reduce((s,v)=>s+v,0)}, new ${Object.values(cn).reduce((s,v)=>s+v,0)}.</span></div>
<h3>Needs your attention (new engine)</h3>${n.warnings.length?'<ul>'+n.warnings.map(w=>`<li class="${esc(w.kind)}">${esc(w.msg)}</li>`).join('')+'</ul>':'<p class="ec-note">Nothing to report.</p>'}
<h3>Brews per tank, 60 weeks</h3><div class="tablewrap" style="max-width:520px"><table><thead><tr><th>Tank</th><th>Old</th><th>New</th></tr></thead><tbody>${names.map(t=>`<tr><td>${esc(t)}</td><td>${co[t]||0}</td><td>${cn[t]||0}</td></tr>`).join('')}</tbody></table></div>
<h3>Tanks right now (new engine)</h3><div class="tablewrap"><table><thead><tr><th>Tank</th><th>Lane</th><th>Capacity</th><th>Holds</th><th>Expected keg date</th></tr></thead><tbody>${n.tanksNow.map(t=>`<tr><td>${esc(t.name)}${t.combinedWith?' + '+esc(t.combinedWith.replace('Tank ','')):''}</td><td>${esc(OCD.tanks.laneName(t.lane))}</td><td>${t.capL==null?'':t.capL+' L'}</td><td>${t.beer?esc(t.beer.name)+' #'+t.batch+' ('+esc(t.bfStatus)+')':'<span class="ok">empty</span>'}</td><td class="d">${t.endDate?esc(O.fmtISO(t.endDate)):''}</td></tr>`).join('')}</tbody></table></div>
<h3>Saturday by Saturday</h3><div class="tablewrap"><table><thead><tr><th>Saturday</th><th>Old engine</th><th>New engine</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
    $('ec-weeks').onchange=draw;
  }
  async function mount(){css();if(!started){started=true;$('ec').innerHTML='<p class="ec-note">Loading…</p>';}await OCD.ready;draw();}
  return{mount,reload:async()=>{if(!started)return;await OCD.ready;draw();}};
})();
