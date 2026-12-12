(window.OCD_V=window.OCD_V||{})['schedule.js']='0.6.0';
/* Production Schedule tab. 0.6.0: the schedule, tanks, extra-brew offers and idle summary come from SchedulerEngineV2 (reads the Tank Catalog).
   The old SchedulerEngine is still run once per draw because its scheduleRows()/timelineWeeks()/clr() read its state; it is handed the new schedule through useSchedule(). Rollback = schedule.js 0.5.0. */
window.ProductionSchedule=(()=>{
  let started=false,wired=false,R=null,tlOffset=0;
  const $=id=>document.getElementById(id), E=()=>window.SchedulerEngine;
  const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const D=d=>d?d.toLocaleDateString('en-US',{month:'short',day:'numeric'}):'—';
  const DW=d=>d?d.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'}):'—';
  const DAY=86400000, V=()=>window.SchedulerEngineV2;
  const tlabel=t=>t.name+(t.parts&&t.parts.length>1?' + '+t.parts[1].replace('Tank ',''):'');

  function tanksHtml(){
    return R.tanksNow.map(t=>{
      if(!t.beer) return `<div class="tankcard empty"><div class="tn">${tlabel(t)}</div><div class="tb">Empty</div><div class="tm">Ready for the next brew</div></div>`;
      const left=t.endDate?Math.round((t.endDate-R.today)/DAY):null;
      return `<div class="tankcard" style="--c:${E().clr(t.beer)}"><div class="tn">${tlabel(t)}</div>
        <div class="tb">${esc(t.beer.name)} <small>#${esc(t.batch)}${t.seq?' · brew '+t.seq:''}</small></div>
        <div class="tm">${esc(t.bfStatus||'')}</div>
        <div class="tm">Brewed ${D(t.brewDate)} → keg ${D(t.endDate)}${left!==null?' ('+(left>=0?left+' d left':Math.abs(left)+' d past')+')':''}</div></div>`;
    }).join('');
  }
  function idleGap(t,sat){
    const g=R.gaps.find(x=>x.name===t.name); if(!g) return null; const end=E().addDays(sat,7);
    const run=g.gaps.find(x=>x.from<end&&x.to>sat); if(!run) return null;
    const i=R.offers.findIndex(o=>o.tank===t.name&&o.date>=sat&&o.date<end);
    return {run,open:i>=0,i};
  }
  function timelineHtml(){
    const W=12,COL=80,LABEL=90,weeks=E().timelineWeeks(tlOffset,W);
    $('sch-tl-label').textContent=D(weeks[0].sat)+' – '+D(weeks[W-1].sat);
    const grid=`display:grid;grid-template-columns:${LABEL}px repeat(${W},${COL}px);`;
    let h=`<div style="min-width:${LABEL+COL*W}px"><div style="${grid}margin-bottom:6px"><div></div>`;
    weeks.forEach(w=>{const now=w.sat<=R.today&&E().addDays(w.sat,7)>R.today;h+=`<div class="tlh${now?' now':''}">${D(w.sat)}${now?' ▼':''}</div>`;});
    h+='</div>';
    R.tanks.forEach(t=>{
      h+=`<div style="${grid}margin-bottom:3px;align-items:center"><div class="tlt" title="${esc(OCD.tanks.laneName(t.lane))}${t.capL?' · '+t.capL+' L':''}">${esc(tlabel(t))}</div>`;
      weeks.forEach(w=>{
        if(w.skipped){h+=`<div class="tle skip" title="${esc(w.skipReason||'No brew')}"></div>`;return;}
        const b=(w.brews||[]).find(x=>t.parts.includes(x.tank));
        if(b&&b.beer) h+=`<div class="tlc" style="background:${E().clr(b.beer)}" title="${esc(b.beer.name)} #${b.seq||''} · keg ${D(b.kegDate)}">${esc(b.beer.name.split(' ').slice(0,2).join(' '))}</div>`;
        else if(b) h+=`<div class="tlc" style="background:#6a6050" title="Batch ${esc(b.batch)}">#${esc(b.batch)}</div>`;
        else { const g=idleGap(t,w.sat); h+=g?`<div class="tle idle${g.open?' open':''}" ${g.open?`data-slot="${g.i}"`:''} title="${g.open?'Idle — an extra brew is offered here (click)':'Idle tank time'} · ${D(g.run.from)} → ${D(g.run.to)} (${g.run.days} d)"></div>`:'<div class="tle"></div>'; }
      });
      h+='</div>';
    });
    const used=new Set(); weeks.forEach(w=>(w.brews||[]).forEach(b=>b.beer&&used.add(b.beer.type||b.beer.style)));
    h+='<div class="legend">'+[...used].map(s=>`<span><i style="background:${E().STYLE_CLR[s]||'#6a6050'}"></i>${esc(s)}</span>`).join('')+'</div></div>';
    return h;
  }
  // ---- Extra-brew offers (engine v2): one card per tank, the next offer only. Accept / Not now saved via OCD.save ----
  const dayName=d=>d.toLocaleDateString('en-US',{weekday:'long'});
  const normX=o=>{const x=o.extraBrews||{};o.extraBrews=Object.assign({},x,{accepted:Array.isArray(x.accepted)?x.accepted:[],declined:Array.isArray(x.declined)?x.declined:[]});return o.extraBrews;};
  const newId=p=>p+'-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,6);
  function needToken(){ if(OCD.gh.has()) return false; OCDSettings.open('To accept or decline extra brews, paste your GitHub token and click Save & test.'); return true; }
  function flash(t,err){ const el=$('sch-flash'); if(!el) return; el.textContent=t; el.className='sch-flash'+(err?' err':''); setTimeout(()=>{el.textContent='';},6000); }
  async function act(mutator,msg,done){
    if(needToken()) return;
    try{ await OCD.save(mutator,msg); render(); flash(done); }catch(e){ flash(e.message,true); }
  }
  const acceptedList=()=>{const x=(OCD.get()||{}).extraBrews||{};return (Array.isArray(x.accepted)?x.accepted:[]).map(a=>({a,date:V().parseDate(a.date)})).filter(r=>r.date&&r.date>=R.today);};
  function acceptedHtml(){
    const list=acceptedList(); if(!list.length) return '';
    return '<div class="acc"><b>Accepted extra brews</b>'+list.map(({a,date})=>`<div class="accrow" data-id="${esc(a.id)}"><span class="nm">${esc(a.beer)}</span> <span class="dim">${esc(a.tank)}</span>
        <input type="date" class="a-date" value="${esc(a.date)}"> <span class="dim">${dayName(date)}</span> <button class="ocd-btn ghost a-remove">Remove</button></div>`).join('')+'</div>';
  }
  function slotsHtml(){
    const offers=R.offers, notes=R.warnings.filter(w=>['spirit','data','seasonal','error'].includes(w.kind));
    let h=`<div class="slotshead"><h3>Extra-brew offers <small>${offers.length} tank${offers.length===1?'':'s'} could take an extra brew</small></h3></div>`;
    if(!offers.length) h+='<div class="slotnone">No extra brew fits the idle tank time right now.</div>';
    else h+='<div class="slotgrid">'+offers.map((o,i)=>`<div class="slot" id="sch-slot-${i}" data-i="${i}" data-id="${esc(o.id)}">
        <div class="sh"><b>${esc(tlabel({name:o.tank,parts:o.parts}))}</b> idle since ${D(o.idleSince)} <span class="idl">${o.idleDays} day${o.idleDays===1?'':'s'}</span></div>
        <div class="sm">${o.rolled?'Offered since '+DW(o.firstDate)+', now '+DW(o.date)+'. ':''}${o.windowEnd?'Room until the next brew on '+DW(o.windowEnd)+'.':'No brew is scheduled after this one.'}</div>
        <div class="lbl">Brew day <b>${dash(o.date)}</b></div>
        <div class="fits">${o.candidates.map(c=>`<label class="fitrow"><input type="radio" name="fit-${i}" value="${esc(c.beer.name)}" ${c.beer.name===o.pick?'checked':''}> <b>${esc(c.beer.name)}</b>
          <span class="dim">${c.beer.t} d in tank · kegs ${dash(c.kegDate)}${c.size?' · '+c.size+' L':''}${c.offLane?' · off-lane':''}${c.beer.name===o.pick?' · rotation pick':''}</span></label>`).join('')}</div>
        <div class="sa"><button class="ocd-btn s-accept">Yes, add to Schedule</button> <button class="ocd-btn ghost s-decline">No, don't schedule</button></div></div>`).join('')+'</div>';
    h+='<div class="slotfoot">';
    const dec=((OCD.get()||{}).extraBrews||{}).declined||[], decN=dec.filter(x=>x&&typeof x==='object').length;
    if(decN) h+=`<div class="dim">${decN} declined offer${decN===1?'':'s'} · <a href="#" class="s-restore">show again</a></div>`;
    notes.forEach(w=>{h+=`<div class="dim">${esc(w.msg)}</div>`;});
    const days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    return h+`<div class="dim rule">Rule: one brew per day, on a ticked brew weekday (${esc(R.brewDays.map(x=>days[x]).join(', ')||'none')}); the offer is the first such day on or after keg date + ${R.minDaysAfterKeg} day${R.minDaysAfterKeg===1?'':'s'}. An offer stays until the tank is filled and disappears when no beer fits the idle time left.</div></div>`;
  }
  function wireSlots(){
    [$('sch-accepted'),$('sch-slots')].forEach(box=>{
    box.addEventListener('change',e=>{
      const ad=e.target.closest('.a-date'); if(ad&&ad.value){ const id=ad.closest('.accrow').dataset.id, iso=ad.value;
        act(o=>{const ax=normX(o).accepted, x=ax.find(y=>y.id===id); if(!x) throw new Error('That extra brew no longer exists.');
          if(ax.some(y=>y.id!==id&&y.date===iso)) throw new Error('Another extra brew is already accepted on that day (limit: one brew per day).');
          x.date=iso;},'Change extra brew date to '+iso+' (dashboard)','Extra brew moved to '+iso+'.'); } });
    box.addEventListener('click',e=>{
      const card=e.target.closest('.slot');
      if(e.target.closest('.s-accept')&&card){
        const o0=R.offers[+card.dataset.i], pick=card.querySelector('input[type=radio]:checked');
        if(!o0||!pick) return; const beer=pick.value, iso=V().fmtISO(o0.date);
        act(o=>{ const x=normX(o);
          if(x.accepted.some(y=>y.date===iso)) throw new Error('An extra brew is already accepted on that day (limit: one brew per day).');
          x.accepted.push({id:newId('xb'),tank:o0.tank,date:iso,beer}); },
          'Accept extra brew: '+beer+' in '+o0.tank+' on '+iso+' (dashboard)', 'Accepted: '+beer+' in '+o0.tank+' on '+dash(o0.date)+'.');
      } else if(e.target.closest('.s-decline')&&card){
        const o0=R.offers[+card.dataset.i]; if(!o0) return; const iso=V().fmtISO(o0.date);
        act(o=>{const x=normX(o); if(!x.declined.some(y=>y&&typeof y==='object'&&y.tank===o0.tank&&y.date===iso)) x.declined.push({id:newId('xd'),tank:o0.tank,date:iso});},
          'Decline extra brew offer '+o0.tank+' '+iso+' (dashboard)','Offer hidden. Use "show again" to bring declined offers back.');
      } else if(e.target.closest('.a-remove')){
        const id=e.target.closest('.accrow').dataset.id;
        act(o=>{const x=normX(o); x.accepted=x.accepted.filter(y=>y.id!==id);},'Remove extra brew (dashboard)','Extra brew removed.');
      } else if(e.target.closest('.s-restore')){
        e.preventDefault(); act(o=>{normX(o).declined=[];},'Restore declined extra brew offers (dashboard)','Declined offers restored.');
      }
    });
    });
  }
  // ---- Schedule table: same columns, order and behaviour as the Scheduler's Schedule tab ----
  let sort={col:'date',dir:1},filter='';
  const WD=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],MO=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const dash=d=>d?WD[d.getDay()]+'-'+MO[d.getMonth()]+'/'+String(d.getDate()).padStart(2,'0')+'/'+d.getFullYear():'—';
  const SC={'var(--blue2)':'#2c5aa0','var(--amber)':'#a05a0c','var(--gold2)':'#a05a0c','var(--hops)':'#2f7d4f','var(--muted)':'#8a7458','var(--green)':'#2f7d4f','var(--red2)':'#b3392e','#c47000':'#c47000','var(green)':'#2f7d4f'};
  function fillViewFrom(){
    const sel=$('sch-from'), prev=sel.value; sel.innerHTML='';
    for(let i=-8;i<52;i++){ const sat=E().addDays(E().saturdayOf(R.today),i*7); const o=document.createElement('option'); o.value=i; o.textContent=D(sat)+(i===0?' ← this week':''); sel.appendChild(o); }
    sel.value=prev!==''&&sel.querySelector('option[value="'+prev+'"]')?prev:'0';
  }
  function scheduleTable(){
    const start=parseInt($('sch-from').value)||0, wks=parseInt($('sch-show').value)||16;
    let rows=E().scheduleRows(start,wks);
    const q=filter.toLowerCase().trim();
    if(q) rows=rows.filter(r=>!r.b||(r._name.toLowerCase().includes(q)||String(r._batch).includes(q)||r._style.toLowerCase().includes(q)||r._tank.toLowerCase().includes(q)));
    const col=sort.col,dir=sort.dir; let out;
    if(col&&col!=='date'){
      const br=rows.filter(r=>r.type==='brew').sort((a,b)=>{let av=a['_'+col],bv=b['_'+col];if(col==='batch'||col==='seq'){av=Number(av)||0;bv=Number(bv)||0;}return av<bv?-dir:av>bv?dir:0;});
      let bi=0; out=rows.map(r=>r.type!=='brew'?r:br[bi++]);
    } else out=dir===1?rows:[...rows].reverse();
    const ar=c=>sort.col!==c?'<span class="ar">⇅</span>':'<span class="ar on">'+(sort.dir===1?'↑':'↓')+'</span>';
    const th=(c,l)=>`<th class="sortable" data-sort="${c}">${l}${ar(c)}</th>`;
    let h=`<thead><tr>${th('date','Brew Day')}${th('tank','Tank')}${th('batch','Batch#')}${th('name','Beer')}${th('seq','Seq#')}${th('style','Style')}<th>Cat</th>${th('kegDate','Scheduled Keg Date')}<th>Serve-Ready</th><th>Status</th></tr></thead><tbody>`;
    out.forEach(r=>{
      const now=r.isNow?'<span class="now">NOW</span>':'';
      if(r.type==='skip'){ h+=`<tr class="nb"><td class="mono nw">${dash(r.sat)}${now}</td><td colspan="9">⊘ Skipped — ${esc(r.skipReason)}</td></tr>`; return; }
      if(r.type==='nobrew'){ h+=`<tr class="nb ${r.isPast?'past':''}"><td class="mono nw">${dash(r.sat)}${now}</td><td colspan="9">${r.isPast?'No brew recorded':'No brew — all tanks busy'}</td></tr>`; return; }
      const b=r.b, fl=(b.manual?'<span class="fl man">MANUAL</span>':'')+(b.extra?'<span class="fl extra">EXTRA</span>':'');
      h+=`<tr class="${r.isPast?'past':''}${r.overridden?' ov':''}"><td class="mono nw">${dash(r.showDate)}${now}</td><td class="mono dim">${esc(b.tank||'')}</td><td class="bn">#${esc(b.batch)}</td>
        <td class="nm">${b.beer?esc(b.beer.name):'?'}${fl}</td><td class="mono dim">#${esc(b.seq)}</td><td>${b.beer?`<span class="pill">${esc(b.beer.style)}</span>`:''}</td>
        <td>${b.beer?`<span class="pill ${esc(b.beer.cat.replace(' ','-'))}">${esc(b.beer.cat)}</span>`:''}</td><td class="mono nw">${D(b.kegDate)}</td><td class="mono nw">${D(b.readyDate)}</td>
        <td class="mono" style="color:${SC[r.statusColor]||'#8a7458'}">${esc(r.statusLabel)}</td></tr>`;
    });
    return `<div class="tablewrap"><table>${h}</tbody></table></div>`;
  }
  function gapsHtml(){
    const min=E().GAP_DETAIL_MIN, total=R.gaps.reduce((s,g)=>s+g.idleDays,0);
    return `<div class="dim" style="margin-bottom:8px">Idle days per tank over the next ${R.gapDays/7} weeks. All tanks together: <b>${total}</b> idle days.</div><div class="gapgrid">`+R.gaps.map(t=>{
      const big=t.gaps.filter(x=>x.days>=min), small=t.gaps.length-big.length;
      const items=big.map(x=>`<li><b>${D(x.from)} → ${D(E().addDays(x.to,-1))}</b> · ${x.days} d idle${x.from<=R.today?' (empty now)':''}</li>`).join('');
      return `<div class="gapcard"><h4>${esc(tlabel(t))} <small>${t.idleDays} idle days · ${t.busyDays} busy</small></h4><ul>${items||'<li class="none">No idle stretch of '+min+'+ days.</li>'}</ul>${small?`<div class="dim">${small} shorter stretch${small===1?'':'es'} not listed.</div>`:''}</div>`;
    }).join('')+'</div>';
  }
  function render(){
    const st=$('sch-status'), eng=E();
    const d=OCD.get();
    if(!d||!eng){st.className='sch-status err';st.textContent='Could not load schedule data'+(OCD.status.error?': '+OCD.status.error:'.');return;}
    try{ eng.build(d); R=V().build(d,OCD.tanks.effective()); eng.useSchedule(R); }catch(e){ console.error(e); st.className='sch-status err'; st.textContent='Schedule engine error: '+e.message; return; }
    st.className='sch-status';
    st.textContent='Data saved '+(d.savedAt?new Date(d.savedAt).toLocaleString():'unknown')+(d.bfSyncTime?' · Brewfather synced '+new Date(d.bfSyncTime).toLocaleString():'')+' · schedule from the new engine (Tank Catalog)';
    $('sch-tanks').innerHTML=tanksHtml(); $('sch-timeline').innerHTML=timelineHtml();
    $('sch-accepted').innerHTML=acceptedHtml(); $('sch-slots').innerHTML=slotsHtml(); fillViewFrom(); $('sch-table').innerHTML=scheduleTable(); $('sch-times').innerHTML='BF sync: <b>'+(d.bfSyncTime?new Date(d.bfSyncTime).toLocaleString():'not synced')+'</b> · Schedule built: <b>'+new Date().toLocaleString()+'</b>'; $('sch-gaps').innerHTML=gapsHtml();
    if(window.ScheduleAlerts) ScheduleAlerts.render();
  }
  function wire(){
    if(wired)return; wired=true;
    $('sch-prev').onclick=()=>{tlOffset-=4;if(R)$('sch-timeline').innerHTML=timelineHtml();};
    $('sch-next').onclick=()=>{tlOffset+=4;if(R)$('sch-timeline').innerHTML=timelineHtml();};
    wireSlots();
    const redraw=()=>{ if(R) $('sch-table').innerHTML=scheduleTable(); };
    $('sch-from').onchange=redraw; $('sch-show').onchange=redraw; $('sch-search').oninput=e=>{filter=e.target.value;redraw();};
    $('sch-table').addEventListener('click',e=>{const h=e.target.closest('[data-sort]');if(!h)return;const c=h.dataset.sort;if(sort.col===c)sort.dir*=-1;else{sort.col=c;sort.dir=1;}redraw();});
    $('sch-timeline').addEventListener('click',e=>{const c=e.target.closest('[data-slot]'); if(c){const el=$('sch-slot-'+c.dataset.slot); if(el){if(el.scrollIntoView) el.scrollIntoView({behavior:'smooth',block:'center'}); el.classList.add('hl'); setTimeout(()=>el.classList.remove('hl'),1800);}}});
    $('sch-today').onclick=()=>{tlOffset=0;if(R)$('sch-timeline').innerHTML=timelineHtml();};
  }
  return{
    mount(){ if(started)return; started=true; wire(); OCD.ready.then(render); },
    reload(){ if(started) OCD.reload().then(render); },
    refresh(){ if(started) render(); }
  };
})();
