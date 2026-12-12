(window.OCD_V=window.OCD_V||{})['engine-compare.js']='0.3.0';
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
  const dl=d=>d?d.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'}):'';
  function offersHtml(n){
    if(!n.offers.length)return '<p class="ec-note">No extra brews to offer right now (a tank is busy, no ticked weekday is free, or no beer fits the idle time left).</p>';
    return '<div class="tablewrap"><table><thead><tr><th>Tank</th><th>Brew day</th><th>Idle</th><th>Room until</th><th>Beers that fit (★ = rotation pick)</th></tr></thead><tbody>'+n.offers.map(o=>{
      const beers=o.candidates.map(c=>(c.beer.name===o.pick?'★ <b>'+esc(c.beer.name)+'</b>':esc(c.beer.name))+(c.offLane?' <span class="fl" style="display:inline">off-lane</span>':'')+' <span class="ok">· keg '+esc(dl(c.kegDate))+(c.size?' · '+c.size+' L':'')+'</span>').join('<br>');
      return '<tr><td>'+esc(o.tank)+(o.parts.length>1?' + '+esc(o.parts[1].replace('Tank ','')):'')+'</td><td class="d">'+esc(dl(o.date))+(o.rolled?'<span class="fl" style="color:#8a5a00">offered since '+esc(dl(o.firstDate))+', now '+esc(dl(o.date))+'</span>':'')+'</td><td class="d">'+o.idleDays+' day'+(o.idleDays===1?'':'s')+'</td><td class="d">'+(o.windowEnd?esc(dl(o.windowEnd)):'open-ended')+'</td><td>'+beers+'</td></tr>';}).join('')+'</tbody></table></div>';
  }
  function gapsHtml(n){
    const tot=n.gaps.reduce((s,g)=>s+g.idleDays,0);
    return '<div class="tablewrap" style="max-width:760px"><table><thead><tr><th>Tank</th><th>Idle days</th><th>Busy days</th><th>Idle stretches (first four)</th></tr></thead><tbody>'+n.gaps.map(g=>'<tr><td>'+esc(g.name)+(g.parts.length>1?' + '+esc(g.parts[1].replace('Tank ','')):'')+'</td><td class="d">'+g.idleDays+'</td><td class="d">'+g.busyDays+'</td><td class="d">'+(g.gaps.slice(0,4).map(x=>esc(dl(x.from))+' ('+x.days+'d)').join(' · ')||'none')+'</td></tr>').join('')+'<tr><td><b>All tanks</b></td><td class="d"><b>'+tot+'</b></td><td></td><td></td></tr></tbody></table></div>';
  }
  // Planned brews per beer inside a look-ahead window: what Purchasing counted with the old engine vs what it now counts (0.24.0)
  function brewCounts(r,weeks){const m={},cut=O_addDays(r.today,weeks*7);r.schedule.forEach(w=>{if(w.sat<r.today||w.sat>cut)return;(w.brews||[]).forEach(b=>{if(b.beer)m[b.beer.name]=(m[b.beer.name]||0)+1;});});return m;}
  const O_addDays=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x;};
  function demandHtml(o,n){
    const W=[12,26],c={};W.forEach(w=>{c[w]={o:brewCounts(o,w),n:brewCounts(n,w)};});
    const names=[...new Set(W.flatMap(w=>[...Object.keys(c[w].o),...Object.keys(c[w].n)]))].sort();
    const rows=names.map(nm=>{const d=W.some(w=>(c[w].o[nm]||0)!==(c[w].n[nm]||0));return '<tr'+(d?' class="diff"':'')+'><td>'+esc(nm)+'</td>'+W.map(w=>'<td class="d">'+(c[w].o[nm]||0)+'</td><td class="d nw">'+(c[w].n[nm]||0)+'</td>').join('')+'</tr>';}).join('');
    return '<div class="tablewrap" style="max-width:640px"><table><thead><tr><th>Beer</th><th>12 wk old</th><th>12 wk new</th><th>26 wk old</th><th>26 wk new</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
  }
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
<h3>Extra-brew offers (new engine, display only)</h3><p class="ec-note">One offer per tank, the next one only. Brew weekdays ticked: ${esc(n.brewDays.map(x=>['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][x]).join(', ')||'none')}. An offer stays until the tank is filled, rolls forward to the next ticked day, and disappears when no beer fits the idle time left. Accepting and declining go live with the switch (0.24.0); nothing is saved from this tab.</p>${offersHtml(n)}
<h3>Idle tank time, next ${n.gapDays/7} weeks (new engine)</h3>${gapsHtml(n)}
<h3>Planned brews per beer: what Purchasing counts (old engine vs new engine)</h3><p class="ec-note">Since 0.24.0 Purchasing and Production Schedule use the NEW engine. This table shows what that changed. Highlighted rows differ.</p>${demandHtml(o,n)}
<h3>Brews per tank, 60 weeks</h3><div class="tablewrap" style="max-width:520px"><table><thead><tr><th>Tank</th><th>Old</th><th>New</th></tr></thead><tbody>${names.map(t=>`<tr><td>${esc(t)}</td><td>${co[t]||0}</td><td>${cn[t]||0}</td></tr>`).join('')}</tbody></table></div>
<h3>Tanks right now (new engine)</h3><div class="tablewrap"><table><thead><tr><th>Tank</th><th>Lane</th><th>Capacity</th><th>Holds</th><th>Expected keg date</th></tr></thead><tbody>${n.tanksNow.map(t=>`<tr><td>${esc(t.name)}${t.combinedWith?' + '+esc(t.combinedWith.replace('Tank ','')):''}</td><td>${esc(OCD.tanks.laneName(t.lane))}</td><td>${t.capL==null?'':t.capL+' L'}</td><td>${t.beer?esc(t.beer.name)+' #'+t.batch+' ('+esc(t.bfStatus)+')':'<span class="ok">empty</span>'}</td><td class="d">${t.endDate?esc(O.fmtISO(t.endDate)):''}</td></tr>`).join('')}</tbody></table></div>
<h3>Saturday by Saturday</h3><div class="tablewrap"><table><thead><tr><th>Saturday</th><th>Old engine</th><th>New engine</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
    $('ec-weeks').onchange=draw;
  }
  async function mount(){css();if(!started){started=true;$('ec').innerHTML='<p class="ec-note">Loading…</p>';}await OCD.ready;draw();}
  return{mount,reload:async()=>{if(!started)return;await OCD.ready;draw();}};
})();
