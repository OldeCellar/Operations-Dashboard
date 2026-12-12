(window.OCD_V=window.OCD_V||{})['tank-timeline.js']='0.1.0';
/* Tank Timeline (Module 2c). Bars by actual day from SchedulerEngineV2 tanks[].busy. Solid = batch in the tank, outlined = planned brew, stripes = empty.
   While Tank 05 + 06 are combined, Tank 06 gets its own row only when a recorded Tank 06 batch falls in the visible dates. */
window.TankTimeline=(()=>{
  const WEEKS=12,DAYS=WEEKS*7,DAY=86400000;
  const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const D=d=>d.toLocaleDateString('en-US',{month:'short',day:'numeric'});
  function draw(R,offset,clr){
    const V=window.SchedulerEngineV2,add=V.addDays;
    const start=add(V.saturdayOf(R.today),offset*7),end=add(start,DAYS);
    const pos=d=>Math.round((d-start)/DAY)/DAYS*100;
    const span=(a,b)=>{const l=Math.max(0,pos(a)),r=Math.min(100,pos(b));return r>l?`left:${l}%;width:${r-l}%`:null;};
    const rows=[];
    R.tanks.forEach(t=>{
      const label=t.name+(t.parts.length>1?' + '+t.parts[1].replace('Tank ',''):'');
      const partner=t.parts.length>1?t.parts[1]:null;
      const vis=t.busy.filter(p=>span(p.from,p.shownTo));
      const own=vis.filter(p=>!partner||p.src!==partner),other=vis.filter(p=>partner&&p.src===partner);
      rows.push({name:label,tank:t.name,lane:t.lane,capL:t.capL,segs:own});
      if(other.length){const x=OCD.tanks.byName(partner)||{};rows.push({name:partner,lane:x.lane,capL:x.capL,segs:other});}
    });
    let ticks='';
    for(let w=0;w<WEEKS;w++){const s=add(start,w*7),sk=R.schedule.find(e=>e.skipped&&e.key===V.fmtISO(s));
      ticks+=`<span class="tt-tick${sk?' skip':''}" style="left:${w/WEEKS*100}%"${sk?` title="${esc(sk.skipReason||'No brew')}"`:''}>${D(s)}</span>`;}
    const today=R.today>=start&&R.today<end?`<i class="tt-today" style="left:${pos(R.today)}%"></i>`:'';
    let h=`<div class="tt"><div class="tt-row tt-head"><div></div><div class="tt-track">${ticks}</div></div>`;
    rows.forEach(r=>{
      let bars='';
      R.offers.forEach((o,i)=>{if(o.tank!==r.tank)return;const s=span(o.date,o.windowEnd||end);
        if(s)bars+=`<button class="tt-offer" data-slot="${i}" style="${s}" title="Extra brew offered from ${D(o.date)} (click)">+ offer ${D(o.date)}</button>`;});
      r.segs.forEach(p=>{
        const name=p.beer?p.beer.name:'',c=p.beer?clr(p.beer):'#6a6050';
        const tip=`${name} ${p.planned?'(planned)':'#'+p.batch} · brew ${D(p.from)} → keg ${D(p.keg)}${p.overdue?' · OVERDUE, correct the keg date':''}`;
        bars+=`<div class="tt-bar${p.planned?' plan':''}${p.overdue?' over':''}" style="${span(p.from,p.shownTo)};--c:${c}" title="${esc(tip)}">${esc(name)}</div>`;
      });
      h+=`<div class="tt-row"><div class="tt-label"><b>${esc(r.name)}</b><small>${esc(OCD.tanks.laneName(r.lane)||'No lane')}${r.capL?' · '+r.capL+' L':''}</small></div><div class="tt-track empty">${bars}${today}</div></div>`;
    });
    h+='<div class="legend"><span><i class="tt-k solid"></i>holds a batch</span><span><i class="tt-k stripes"></i>empty</span><span><i class="tt-k plan"></i>planned brew</span><span><i class="tt-k over"></i>overdue</span><span><i class="tt-k offer"></i>extra brew offered</span></div></div>';
    return{label:D(start)+' – '+D(add(end,-1)),html:h};
  }
  return{draw};
})();
