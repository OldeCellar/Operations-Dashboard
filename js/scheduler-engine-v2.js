(window.OCD_V=window.OCD_V||{})['scheduler-engine-v2.js']='0.3.0';
/* Scheduling engine v2 (Module 2b). Runs BESIDE the old engine (js/scheduler-engine.js); nothing uses it except the "Engine Compare" tab.
   What is new:
   - Tanks come from the Tank Catalog (OCD.tanks.effective()): lane, optional category, capacity, Tank 05 + 06 combined or not.
   - Each lane (ipa, lager, flex, spirit) has its OWN rotation (rotationOrder 1,2,3...). Tanks of one lane share it.
   - Seasonals are placed first (Flex tanks first, then any tank except Spirit), then one brew per Saturday in the order IPA, Lager, Flex filler (Spirit is only offered as an extra brew).
   - A tank is a list of busy periods (brew date to keg date + minDaysAfterKeg). A brew is only placed where its whole period is clear.
   - Capacity: the beer's planned size = Brewfather batchSize of its latest batch, else the beer's plannedL (Beer Catalog), else not checked.
     A beer that fits no matching tank goes in the largest matching tank and is flagged.
   0.2.0 adds: extra-brew OFFERS (one per tank, the next one only; first ticked weekday on or after keg date + days after kegging; one brew per day,
   the tank idle longest gets a shared day; a card lists the beers that fit, same lane first then off-lane; Spirit beers only in Spirit tanks and
   Spirit tanks only offer Spirit beers; an undecided offer rolls forward and disappears when no beer fits the idle time left) and the IDLE-GAP summary
   (idle days per tank over the next 12 weeks). Nothing is placed automatically and nothing is saved by the engine.
   Not yet (next steps): Tank Timeline.
   Output shape follows the old engine: { today, schedule, tanksNow, tanks, warnings }. */
window.SchedulerEngineV2=(()=>{
  const DAY=86400000, FAR_FUTURE=new Date(2099,0,1);
  const LANE_ORDER=['ipa','lager','flex'];                    // Saturday waterfall (Dec 9). Spirit is NOT placed on Saturdays: it is offered as an extra brew on any ticked day (next step)
  const ROT_LANES=['ipa','lager','flex','spirit'];            // lanes that keep a rotation (Spirit's is used by the extra-brew offers)
  const SEASONAL_LANE_ORDER=['flex','lager','ipa','','spirit']; // Flex first, then any tank; Spirit never (see below)
  const BF_IN_TANK=new Set(['Brewing','Fermenting']), BF_ACTIVE=new Set(['Planning','Brewing','Fermenting','Conditioning']);
  let BEERS=[],HIST=[],OVERRIDES={},CACHE={},EXTRA={accepted:[],declined:[]},TODAY=null,MINDAYS=1,BREWDAYS=[6],WARN=[];

  const clone=x=>JSON.parse(JSON.stringify(x));
  const addDays=(d,n)=>{if(!d)return null;const r=new Date(d);r.setDate(r.getDate()+n);return r;};
  const parseDate=s=>{if(!s||typeof s!=='string'||!s.includes('-'))return null;const[y,m,d]=s.split('-').map(Number);return y?new Date(y,m-1,d):null;};
  const fmtISO=d=>d?d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'):'';
  const saturdayOf=d=>{if(!d)return null;const r=new Date(d);if(isNaN(r.getTime()))return null;r.setDate(r.getDate()+(r.getDay()===6?0:6-r.getDay()));r.setHours(0,0,0,0);return r;};
  const satOnOrBefore=d=>{const x=new Date(d);x.setHours(12,0,0,0);x.setDate(x.getDate()-(x.getDay()===6?0:x.getDay()+1));x.setHours(12,0,0,0);return x;};
  const warn=(kind,msg,info)=>WARN.push(Object.assign({kind,msg},info));

  function beerByName(name){
    if(!name)return null;const k=name.toLowerCase().trim();
    let m=BEERS.filter(b=>b.name.toLowerCase().trim()===k);
    if(!m.length)m=BEERS.filter(b=>b.name.toLowerCase().trim().startsWith(k));
    if(!m.length)m=BEERS.filter(b=>k.startsWith(b.name.toLowerCase().trim()));
    if(!m.length)return null;
    return m.length===1?m[0]:(m.filter(b=>b.enabled!==false).sort((a,b)=>(a.pri||9)-(b.pri||9))[0]||m[0]);
  }
  const beerFor=h=>(h.beerId!=null?(BEERS.find(b=>b.id===h.beerId)||beerByName(h.name)):beerByName(h.name));

  // Same rule as the old engine: a Brewfather date wins; otherwise brew date + tank days, rolled back to a Wednesday.
  function calcKegDate(brewDate,tankDays){
    const raw=addDays(brewDate,tankDays);if(!raw)return null;
    const dow=raw.getDay();return addDays(raw,-(dow>=3?dow-3:dow+4));
  }
  function isInTank(h){
    const bf=CACHE[h.batch];
    if(bf&&bf.status&&bf.status!=='Unknown')return BF_IN_TANK.has(bf.status);
    if(h.bfStatus&&h.bfStatus!=='Unknown')return BF_IN_TANK.has(h.bfStatus);
    const bd=parseDate(h.date);if(!bd||bd>TODAY)return false;
    const kd=h.kegDate?parseDate(h.kegDate):null;return kd?kd>TODAY:false;
  }

  // ---- planned batch size (L): Brewfather is the source of truth when it has a value ----
  function plannedSize(beer){
    const key=beer.name.toLowerCase().trim();let best=null;
    Object.keys(CACHE).forEach(k=>{const c=CACHE[k];
      if(!c||(c.recipeName||'').toLowerCase().trim()!==key||!(Number(c.batchSize)>0))return;
      const d=c.bfBrewDate||'';if(!best||d>best.d||(d===best.d&&Number(k)>best.k))best={d,k:Number(k),v:Number(c.batchSize)};});
    if(best)return{L:best.v,src:'Brewfather batch #'+best.k};
    if(Number(beer.plannedL)>0)return{L:Number(beer.plannedL),src:'Beer Catalog'};
    return{L:null,src:''};
  }

  // ---- tanks ----
  function makeTanks(list){
    return list.filter(t=>t.active!==false).map(t=>({name:t.name,lane:t.lane||'',cat:t.cat||'',capL:t.capL==null?null:Number(t.capL),
      parts:t.parts||[t.name],combinedWith:t.combinedWith||null,busy:[]}));
  }
  const tankByName=(tanks,n)=>tanks.find(t=>t.parts.includes(n))||null;
  const tankOk=(t,beer)=>!t.cat||t.cat===(beer.cat||'');            // category filter (blank = any)
  function clear(t,from,to){return !t.busy.some(p=>from<p.to&&to>p.from);}
  const occupy=(t,from,keg,tag,info)=>{t.busy.push(Object.assign({from,to:addDays(keg,MINDAYS),keg,shownTo:keg,tag},info||{}));};   // info (0.3.0) feeds the Tank Timeline

  // Pick a tank among candidates (already lane/category/clear filtered): prefer those the batch fits, earliest free first.
  function pickTank(cands,size,beer,brewDate,flags){
    if(!cands.length)return null;
    const fits=t=>size==null||t.capL==null||t.capL>=size;
    const freeAt=t=>t.busy.reduce((m,p)=>p.to<=brewDate&&p.to>m?p.to:m,new Date(0));
    const ok=cands.filter(fits);
    if(ok.length)return ok.sort((a,b)=>freeAt(a)-freeAt(b)||a.name.localeCompare(b.name))[0];
    const t=cands.slice().sort((a,b)=>(b.capL||0)-(a.capL||0))[0];
    flags.push({kind:'size',text:`Planned ${size} L is over ${t.name} (${t.capL} L) by ${Math.round((size-t.capL)*10)/10} L`});
    return t;
  }

  function build(d,effectiveTanks,opts){
    opts=opts||{};
    TODAY=opts.today?new Date(opts.today):new Date();TODAY.setHours(0,0,0,0);
    WARN=[];
    BEERS=clone(d.beers||[]);BEERS.forEach(b=>{if(!b.lane)b.lane=b.type==='IPA'?'ipa':(b.type==='Lager'?'lager':'flex');});
    HIST=clone(d.history||[]);OVERRIDES=clone(d.overrides||{});CACHE=clone(d.bfBatchCache||{});
    const x=d.extraBrews||{};EXTRA={accepted:Array.isArray(x.accepted)?clone(x.accepted):[],declined:Array.isArray(x.declined)?clone(x.declined):[]};
    const rules=d.scheduleRules||{};MINDAYS=Number.isInteger(rules.minDaysAfterKeg)&&rules.minDaysAfterKeg>=0?rules.minDaysAfterKeg:1;
    BREWDAYS=Array.isArray(rules.brewDays)?rules.brewDays.filter(n=>Number.isInteger(n)&&n>=0&&n<=6):[6];
    const tanks=makeTanks(effectiveTanks||[]);
    if(!tanks.length)warn('error','No active tanks (Tank Catalog is empty or all tanks are switched off).');

    // sequence counters (per beer) and next batch number, as in the old engine
    const seq={};HIST.forEach(h=>{seq[h.name]=Math.max(seq[h.name]||0,h.seq||0);});
    BEERS.forEach(b=>{if(b.seqStart&&b.seqStart>1&&(seq[b.name]||0)<b.seqStart-1)seq[b.name]=b.seqStart-1;});
    let nextBatch=Math.max(...HIST.map(h=>h.batch||0),552)+1;

    // ---- history replay: every recorded brew marks its tank busy ----
    const hist=HIST.filter(h=>{
      if(!h.date)return false;const bd=parseDate(h.date);if(!bd)return false;
      if(bd<=TODAY)return true;
      return (bd-TODAY)/DAY<=14&&h.bfStatus&&BF_ACTIVE.has(h.bfStatus);   // near-future brews Brewfather says are active
    }).sort((a,b)=>parseDate(a.date)-parseDate(b.date)||a.batch-b.batch);
    hist.forEach(h=>{
      const beer=beerFor(h);if(!beer)return;
      const bd=parseDate(h.date),kd=h.kegDate?parseDate(h.kegDate):calcKegDate(bd,beer.t);if(!kd)return;
      let t=h.tank?tankByName(tanks,h.tank):null;
      if(h.tank&&!t)return;                                  // Tank 00 / unknown tank: not a fermenter
      if(!t)t=tanks.find(x=>x.lane===beer.lane)||null;       // no tank recorded: the beer's lane tank
      if(!t)return;
      const stuck=kd<TODAY&&isInTank(h);
      if(stuck)warn('stale',`Batch #${h.batch} ${h.name} is in ${t.name} but its keg date (${fmtISO(kd)}) has passed and Brewfather still says it is in the tank. ${t.name} is treated as busy until the keg date is corrected.`,{batch:h.batch,beer:h.name,tank:t.name,keg:fmtISO(kd)});
      occupy(t,bd,stuck?FAR_FUTURE:kd,'#'+h.batch,{beer,batch:h.batch,src:h.tank||t.name,planned:bd>TODAY,overdue:stuck,keg:kd,shownTo:stuck?addDays(TODAY,1):kd});
    });
    const histSats=new Set(HIST.filter(h=>h.date).map(h=>parseDate(h.date)).filter(Boolean).map(dt=>fmtISO(saturdayOf(dt))));

    // ---- slots ----
    const startSat=saturdayOf(TODAY),WEEKS=60,slots=[];
    for(let w=0;w<WEEKS;w++){const sat=addDays(startSat,w*7);slots.push({sat,key:fmtISO(sat),brews:[],flags:{}});}
    const slotMap={};slots.forEach(s=>slotMap[s.key]=s);

    function place(slot,beer,t,brewDate,extra){
      const kd=calcKegDate(brewDate,beer.t);
      seq[beer.name]=(seq[beer.name]||0)+1;
      occupy(t,brewDate,kd,beer.name,{beer,planned:true});
      const b=Object.assign({beer,tank:t.name,brewDate,kegDate:kd,readyDate:addDays(brewDate,beer.total),batch:nextBatch++,seq:seq[beer.name],
        notes:'',manual:false,lane:t.lane,flags:[],parts:t.parts},extra||{});
      slot.brews.push(b);return b;
    }
    const periodFor=(beer,sat)=>{const kd=calcKegDate(sat,beer.t);return[sat,addDays(kd,MINDAYS)];};

    // ---- pass 1: manual overrides ----
    slots.forEach(slot=>{
      const ov=OVERRIDES[slot.key];if(!ov)return;
      if(ov.skip){slot.flags.skipped=true;slot.flags.skipReason=ov.reason||'';return;}
      if(!ov.beer)return;const beer=beerByName(ov.beer);if(!beer)return;
      let t=ov.tank?tankByName(tanks,ov.tank):null;
      if(!t){t=tanks.find(x=>x.lane===beer.lane)||tanks[0];}
      if(!t)return;
      const b=place(slot,beer,t,slot.sat);slot.flags.overridden=true;
      if(!clear({busy:t.busy.slice(0,-1)},...periodFor(beer,slot.sat)))b.flags.push({kind:'overlap',text:'Manual brew overlaps another batch in '+t.name});
    });

    // ---- pass 2: seasonals (back-calculated from serve dates) ----
    const seasonal=[];
    BEERS.forEach(beer=>{
      if(beer.enabled===false||(beer.cat||'').toLowerCase()!=='seasonal')return;
      const tl=(beer.targets&&beer.targets.length)?beer.targets:(beer.target?[beer.target]:[]);
      tl.forEach(tg=>{[startSat.getFullYear(),startSat.getFullYear()+1].forEach(yr=>{
        const mm=parseInt(tg[0],10),dd=parseInt(tg[1],10);if(!mm||!dd)return;
        const serve=new Date(yr,mm-1,dd,12,0,0,0);
        const ideal=satOnOrBefore(addDays(serve,-(Number(beer.t||0)+Number(beer.m||0))));
        if(ideal>slots[slots.length-1].sat)return;
        seasonal.push({beer,serve,ideal,mat:Number(beer.m||0)});});});
    });
    seasonal.sort((a,b)=>a.ideal-b.ideal||b.mat-a.mat);
    const seasonalLaneRank=t=>{const i=SEASONAL_LANE_ORDER.indexOf(t.lane);return i<0?9:i;};
    seasonal.forEach(item=>{
      const {beer}=item,size=plannedSize(beer).L;
      const cand=slots.filter(s=>!s.flags.skipped&&s.sat>=TODAY&&!histSats.has(s.key)&&s.brews.length===0
        &&addDays(s.sat,Number(beer.t||0)+Number(beer.m||0))<=item.serve)
        .sort((a,b)=>Math.abs(a.sat-item.ideal)-Math.abs(b.sat-item.ideal));
      for(const slot of cand){
        const [from,to]=periodFor(beer,slot.sat);
        const free=tanks.filter(t=>t.lane!=='spirit'&&t.lane!==''&&tankOk(t,beer)&&clear(t,from,to));
        if(!free.length)continue;
        // Flex tanks first, then the others in a fixed order (Lager, IPA); the first group that has a free tank is used.
        const rank=Math.min(...free.map(seasonalLaneRank));
        const group=free.filter(t=>seasonalLaneRank(t)===rank),flags=[];
        const t=pickTank(group,size,beer,slot.sat,flags);
        const b=place(slot,beer,t,slot.sat,{seasonal:true});b.flags=flags;
        if(rank>0)b.flags.push({kind:'lane',text:'Seasonal placed in a '+t.lane+' tank because no Flex tank was free'});
        return;
      }
      if(item.ideal>=TODAY)warn('seasonal',`Could not place ${beer.name} (serve ${fmtISO(item.serve)}): no tank is free early enough.`);
    });

    // ---- pass 4: one brew per Saturday, lane waterfall, each lane with its own rotation ----
    const lists={},idx={};
    ROT_LANES.forEach(L=>{
      lists[L]=BEERS.filter(b=>b.enabled!==false&&b.lane===L&&(b.cat||'').toLowerCase()!=='seasonal'&&b.rotationOrder!=null&&b.rotationOrder!=='')
        .sort((a,b)=>(a.rotationOrder||99)-(b.rotationOrder||99));
      const last=[...HIST].filter(h=>h.date&&parseDate(h.date)<=TODAY).sort((a,b)=>parseDate(a.date)-parseDate(b.date)||a.batch-b.batch)
        .reverse().find(h=>lists[L].some(b=>b.name===h.name));
      const i=last?lists[L].findIndex(b=>b.name===last.name):-1;idx[L]=i<0?0:(i+1)%lists[L].length;
      const dup=lists[L].filter((b,i2,a)=>a.some((c,j)=>j!==i2&&c.rotationOrder===b.rotationOrder));
      if(dup.length)warn('data',`Rotation order is shared in the ${L} lane: ${dup.map(b=>b.name+' ('+b.rotationOrder+')').join(', ')}. Order between them is arbitrary; give each a different number.`);
      const noRot=BEERS.filter(b=>b.enabled!==false&&b.lane===L&&(b.cat||'').toLowerCase()!=='seasonal'&&(b.rotationOrder==null||b.rotationOrder===''));
      if(noRot.length)warn('data',`No rotation order, so never scheduled automatically (${L} lane): ${noRot.map(b=>b.name).join(', ')}.`);
    });
    slots.forEach(slot=>{
      if(slot.flags.skipped||histSats.has(slot.key)||slot.brews.length)return;
      for(const L of LANE_ORDER){
        const list=lists[L];if(!list.length)continue;
        const lt=tanks.filter(t=>t.lane===L);if(!lt.length)continue;
        const beer=list[idx[L]%list.length],[from,to]=periodFor(beer,slot.sat);
        const free=lt.filter(t=>tankOk(t,beer)&&clear(t,from,to));
        if(!free.length)continue;
        const flags=[],size=plannedSize(beer).L,t=pickTank(free,size,beer,slot.sat,flags);
        const b=place(slot,beer,t,slot.sat);b.flags=flags;idx[L]++;
        return;
      }
    });

    // ---- accepted extra brews (carried over unchanged; reworked in a later step) ----
    EXTRA.accepted.forEach(xa=>{
      const dt=parseDate(xa.date);if(!dt||dt<TODAY)return;
      if(HIST.some(h=>h.date===xa.date&&(h.name||'').toLowerCase()===(xa.beer||'').toLowerCase()))return;
      const beer=beerByName(xa.beer),slot=slotMap[fmtISO(saturdayOf(dt))];if(!beer||!slot)return;
      const t=tankByName(tanks,xa.tank);if(t)occupy(t,dt,calcKegDate(dt,beer.t),'extra',{beer,planned:true});seq[beer.name]=(seq[beer.name]||0)+1;
      slot.brews.push({beer,tank:xa.tank,brewDate:dt,kegDate:calcKegDate(dt,beer.t),readyDate:addDays(dt,beer.total),batch:0,seq:seq[beer.name],
        notes:'Extra brew (accepted suggestion)',manual:false,extra:true,extraId:xa.id,lane:t?t.lane:beer.lane,flags:[],parts:t?t.parts:[xa.tank]});
    });

    // ---- extra-brew offers and idle-gap summary (0.2.0). Nothing here is placed or saved. ----
    if(!BREWDAYS.length)warn('data','No brew weekdays are ticked, so no extra brews can be offered.');
    const usedDays=new Map();   // ISO day -> {tank, offered}: who holds the day (0.2.1, for the offer note)
    slots.forEach(s=>s.brews.forEach(b=>usedDays.set(fmtISO(b.brewDate),{tank:b.tank||''})));
    HIST.forEach(h=>{if(h.date&&!usedDays.has(h.date))usedDays.set(h.date,{tank:h.tank||''});});
    const dayText=d=>d.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'});
    // Why the offered day is later than the first ticked day the tank could take.
    const offerNote=(first,date,free,skipped)=>{
      if(!first||fmtISO(first)===fmtISO(date))return'';
      if(first<TODAY)return'Offered since '+dayText(first)+', now '+dayText(date)+'.';
      const why=skipped.map((s,i)=>{
        const day=i===0&&fmtISO(s.date)===fmtISO(free)?'That day':dayText(s.date);
        if(s.declined)return day+' was declined';
        const tank=s.used.tank?' ('+s.used.tank+')':'';
        return day+(s.used.offered?' is offered to another tank':' already has a brew')+tank;
      });
      return'Tank is free from '+dayText(free)+'. '+why.join('. ')+(why.length?', so the first free brew day is ':'The first free brew day is ')+dayText(date)+'.';
    };
    const declinedKeys=new Set(EXTRA.declined.filter(x=>x&&typeof x==='object'&&x.tank&&x.date).map(x=>x.tank+'|'+x.date));
    const firstTicked=from=>{for(let i=0;i<14;i++){const dd=addDays(from,i);if(BREWDAYS.includes(dd.getDay()))return dd;}return null;};
    const freeInfo=t=>{
      let F=new Date(TODAY),ch=true;
      while(ch){ch=false;t.busy.forEach(p=>{if(p.from<=F&&F<p.to){F=new Date(p.to);ch=true;}});}
      let since=null,next=null;
      t.busy.forEach(p=>{if(p.to<=F&&(!since||p.to>since))since=p.to;if(p.from>F&&(!next||p.from<next))next=p.from;});
      return{F,since:since||new Date(TODAY),next};
    };
    // Spirit needs a tank big enough (Tank 05 + 06 combined)
    const spiritBeers=BEERS.filter(b=>b.enabled!==false&&b.lane==='spirit'&&(b.cat||'').toLowerCase()!=='seasonal');
    const spiritTanks=tanks.filter(t=>t.lane==='spirit');
    if(spiritBeers.length&&!spiritBeers.some(b=>{const z=plannedSize(b).L;return spiritTanks.some(t=>z==null||t.capL==null||t.capL>=z);}))
      warn('spirit','No Spirit extra brews can be offered: no Spirit tank is big enough for a Spirit batch. Tick "Combine with Tank 06" on the Tank 05 row of the Tank Catalog.');
    const rotPos=beer=>{const L=beer.lane,list=lists[L];if(!list||!list.length)return 999;const i=list.findIndex(b=>b.name===beer.name);
      return i<0?998:(i-(idx[L]%list.length)+list.length)%list.length;};
    const candidatesFor=(t,D)=>{
      const out=[];
      BEERS.forEach(beer=>{
        if(beer.enabled===false||(beer.cat||'').toLowerCase()==='seasonal'||!tankOk(t,beer))return;
        if((beer.lane==='spirit')!==(t.lane==='spirit'))return;                 // Spirit beers only in Spirit tanks, and Spirit tanks only take Spirit beers
        const size=plannedSize(beer).L;if(size!=null&&t.capL!=null&&t.capL<size)return;
        const kd=calcKegDate(D,beer.t);if(!kd)return;
        if(!clear(t,D,addDays(kd,MINDAYS)))return;                                // the whole brew must fit before the tank's next batch
        out.push({beer,offLane:beer.lane!==t.lane,size,brewDate:D,kegDate:kd,readyDate:addDays(D,beer.total)});
      });
      out.sort((a,b)=>(a.offLane-b.offLane)||(a.offLane?(a.beer.lane||'').localeCompare(b.beer.lane||'')||a.beer.name.localeCompare(b.beer.name):rotPos(a.beer)-rotPos(b.beer)||a.beer.name.localeCompare(b.beer.name)));
      return out;
    };
    const offers=[];
    tanks.map(t=>Object.assign({t},freeInfo(t))).filter(x=>x.F<addDays(TODAY,730))
      .sort((a,b)=>a.since-b.since||a.t.name.localeCompare(b.t.name))              // idle longest first: it gets a shared day
      .forEach(info=>{
        const t=info.t,D0=firstTicked(info.since),skipped=[];let D=firstTicked(info.F);
        for(let k=0;k<12&&D;k++){
          const iso=fmtISO(D);
          if(!usedDays.has(iso)&&!declinedKeys.has(t.name+'|'+iso)){
            const c=candidatesFor(t,D);
            if(!c.length)return;                                                   // nothing fits the idle time left: no offer
            usedDays.set(iso,{tank:t.name,offered:true});
            offers.push({id:'offer|'+t.name+'|'+iso,tank:t.name,parts:t.parts,lane:t.lane,capL:t.capL,date:D,firstDate:D0,rolled:!!D0&&fmtISO(D0)!==iso,
              idleSince:info.since,note:offerNote(D0,D,info.since,skipped),idleDays:Math.round((D-info.since)/DAY),windowEnd:info.next,candidates:c,pick:c[0].beer.name});
            return;
          }
          skipped.push({date:D,used:usedDays.get(iso),declined:!usedDays.has(iso)});
          D=firstTicked(addDays(D,1));
        }
      });
    offers.sort((a,b)=>a.date-b.date||a.tank.localeCompare(b.tank));
    const HOR=84,gaps=tanks.map(t=>{
      const idleFlags=[];for(let i=0;i<HOR;i++){const dd=addDays(TODAY,i);idleFlags.push(!t.busy.some(p=>p.from<=dd&&dd<p.to));}
      const runs=[];let st=null;
      idleFlags.forEach((idle,i)=>{if(idle&&st==null)st=i;if(st!=null&&(!idle||i===HOR-1)){const e=idle?i+1:i;runs.push({from:addDays(TODAY,st),to:addDays(TODAY,e),days:e-st});st=null;}});
      const idleDays=idleFlags.filter(Boolean).length;
      return{name:t.name,parts:t.parts,lane:t.lane,capL:t.capL,idleDays,busyDays:HOR-idleDays,gaps:runs};
    });

    // ---- renumber future brews chronologically ----
    const fut=[];slots.forEach(s=>s.brews.forEach(b=>{if(!b.manual)fut.push(b);}));
    fut.sort((a,b)=>a.brewDate-b.brewDate||(a.tank||'').localeCompare(b.tank||''));
    const start=Math.max(...HIST.map(h=>h.batch||0),552)+1;fut.forEach((b,i)=>{b.batch=start+i;});

    // ---- tanks right now: highest batch number wins each tank ----
    const now=tanks.map(t=>({name:t.name,parts:t.parts,lane:t.lane,capL:t.capL,combinedWith:t.combinedWith,beer:null,brewDate:null,endDate:null,batch:null,seq:null,bfStatus:null}));
    [...HIST].sort((a,b)=>b.batch-a.batch).forEach(h=>{
      if(!h.date||!isInTank(h))return;const beer=beerFor(h);if(!beer)return;
      const bd=parseDate(h.date);if(!bd)return;const slot=now.find(x=>x.parts.includes(h.tank));
      if(slot&&!slot.beer){slot.beer=beer;slot.brewDate=bd;slot.batch=h.batch;slot.seq=h.seq;
        slot.endDate=h.kegDate?parseDate(h.kegDate):calcKegDate(bd,beer.t);
        slot.bfStatus=(CACHE[h.batch]&&CACHE[h.batch].status)||h.bfStatus||'';slot.recordedIn=h.tank;}
    });
    const schedule=slots.map(s=>{const e={sat:s.sat,key:s.key,brews:s.brews};if(s.flags.skipped){e.skipped=true;e.skipReason=s.flags.skipReason;}if(s.flags.overridden)e.overridden=true;return e;});
    const sizes={};BEERS.forEach(b=>{sizes[b.name]=plannedSize(b);});
    return{today:TODAY,schedule,tanksNow:now,tanks,warnings:WARN,rotation:lists,sizes,minDaysAfterKeg:MINDAYS,brewDays:BREWDAYS.slice(),offers,gaps,gapDays:HOR};
  }
  return{build,fmtISO,saturdayOf,addDays,parseDate};
})();
