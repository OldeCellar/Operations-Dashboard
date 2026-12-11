(window.OCD_V=window.OCD_V||{})['schedule-alerts.js']='0.1.0';
/* Production Schedule: red alerts (overdue batch blocking a tank; Brewfather date mismatch) and brew-day settings. */
window.ScheduleAlerts=(()=>{
  const WD=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], IN_TANK=['Brewing','Fermenting'];
  const FIELDS=[['date','bfRawBrewDate','brew date'],['kegDate','bfRawKegDate','keg date']];
  const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  let box=null,note='';
  function mismatches(d){
    const out=[];
    (d.history||[]).forEach(h=>{
      const c=(d.bfBatchCache||{})[h.batch]; if(!c||!IN_TANK.includes(c.status)) return;
      FIELDS.forEach(([f,key,label])=>{
        const bf=c[key], kept=(h.keptDates||{})[f];
        if(bf&&bf!==h[f]&&!(kept&&kept.bf===bf)) out.push({batch:h.batch,name:h.name,f,key,label,bf,mine:h[f]||''});
      });
    });
    return out;
  }
  function html(d){
    let stale=[],err='';
    try{ stale=SchedulerEngineV2.build(d,OCD.tanks.effective()).warnings.filter(w=>w.kind==='stale'); }
    catch(e){ console.error(e); err='Could not check for overdue batches: '+e.message; }
    const items=stale.map(w=>`<div class="al"><b>${esc(w.tank)} blocked:</b> ${esc(w.beer)} #${esc(w.batch)} was due to be kegged ${esc(w.keg)} and Brewfather still shows it in the tank. Correct the keg date in Brew History.</div>`)
      .concat(mismatches(d).map(m=>`<div class="al"><b>${esc(m.name)} #${esc(m.batch)}: ${m.label} out of sync.</b> Brewfather says ${esc(m.bf)}, Dashboard says ${esc(m.mine||'nothing')}. Which is correct?
        <span class="acts" data-batch="${esc(m.batch)}" data-f="${m.f}" data-bf="${esc(m.bf)}"><button class="ocd-btn" data-act="bf">Use Brewfather's</button> <button class="ocd-btn ghost" data-act="keep">Keep mine</button></span></div>`));
    if(err) items.push(`<div class="al">${esc(err)}</div>`);
    const r=OCD.scheduleRules.get();
    return items.join('')+`<div class="rules"><b>Extra brew days</b> ${WD.map((n,i)=>`<label><input type="checkbox" value="${i}" ${r.brewDays.includes(i)?'checked':''}> ${n}</label>`).join('')}
      <label>Days after kegging <input type="number" class="mind" min="0" max="30" value="${r.minDaysAfterKeg}"></label>
      <button class="ocd-btn" data-act="rules">Save</button> <span class="note">${esc(note)}</span></div>`;
  }
  async function click(e){
    const btn=e.target.closest('[data-act]'); if(!btn) return;
    if(!OCD.gh.has()){ OCDSettings.open('To save, paste your GitHub token and click Save & test.'); return; }
    const act=btn.dataset.act; let mutate,msg;
    if(act==='rules'){
      const days=[...box.querySelectorAll('.rules input[type=checkbox]:checked')].map(x=>Number(x.value));
      const raw=box.querySelector('.mind').value, min=Number(raw);
      if(raw===''||!Number.isInteger(min)||min<0||min>30){ box.querySelector('.note').textContent='Days after kegging must be 0 to 30.'; return; }
      mutate=o=>{o.scheduleRules=Object.assign({},o.scheduleRules,{brewDays:days,minDaysAfterKeg:min});}; msg='Save brew day settings (dashboard)';
    } else {
      const {batch,f,bf}=btn.parentElement.dataset, key=FIELDS.find(x=>x[0]===f)[1];
      mutate=o=>{
        const h=(o.history||[]).find(x=>String(x.batch)===batch), c=(o.bfBatchCache||{})[batch];
        if(!h||!c||c[key]!==bf) throw new Error('This batch changed since the page loaded. Reload and try again.');
        const kept=Object.assign({},h.keptDates);
        if(act==='bf'){ h[f]=bf; delete kept[f]; }
        else kept[f]={id:'kd'+Date.now().toString(36),bf,mine:h[f]||'',at:new Date().toISOString()};
        h.keptDates=kept;
      };
      msg=(act==='bf'?'Use Brewfather date':'Keep Dashboard date')+' for brew #'+batch+' (dashboard)';
    }
    btn.disabled=true;
    try{ await OCD.save(mutate,msg); note='Saved.'; ProductionSchedule.refresh(); if(window.BrewHistory) BrewHistory.refresh(); }
    catch(x){ btn.disabled=false; box.querySelector('.note').textContent=x.message; }
  }
  function render(){
    const d=OCD.get(), anchor=document.getElementById('sch-accepted'); if(!d||!anchor) return;
    if(!box){ box=document.createElement('div'); box.id='sch-alerts'; anchor.parentNode.insertBefore(box,anchor); box.addEventListener('click',click); }
    box.innerHTML=html(d); note='';
  }
  return{render,mismatches,html};
})();
