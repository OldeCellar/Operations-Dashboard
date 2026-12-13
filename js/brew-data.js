(window.OCD_V=window.OCD_V||{})['brew-data.js']='0.1.0';
/* Table and date helpers for Brew History and Production Schedule. These parts were moved unchanged out of the old scheduler-engine.js.
   Nothing here plans brews: the schedule comes from SchedulerEngineV2 and is handed in through load(). */
window.BrewData=(()=>{
let BEERS = [], BREW_HISTORY = [], OVERRIDES = {}, KEG_SETTINGS = {}, USAGE_LOG = [], BF_CREDS = {userId:'',apiKey:''};

let SCHEDULE = [], _nextBatchId = 553, _dirty = false;

let EXTRA_BREWS = { dow:1, accepted:[], declined:[] };

let TODAY = (() => { const d = new Date(); d.setHours(0,0,0,0); return d; })();

function addDays(d,n){ if(!d) return null; const r=new Date(d); r.setDate(r.getDate()+n); return r; }

function parseDate(s){ if(!s||typeof s!=='string'||!s.includes('-')) return null; const [y,m,d]=s.split('-').map(Number); if(!y) return null; return new Date(y,m-1,d); }

function fmtISO(d){ if(!d) return ''; return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }

function saturdayOf(d){ if(!d) return null; const r=new Date(d); if(isNaN(r.getTime())) return null; const day=r.getDay(); r.setDate(r.getDate()+(day===6?0:6-day)); r.setHours(0,0,0,0); return r; }

function wkKey(sat){ return sat ? fmtISO(sat) : ''; }

function isExtraHistory(h){
  if(!h || !h.date) return false;
  const d = parseDate(h.date); if(!d) return false;
  const iso = fmtISO(d), nm = (h.name || '').toLowerCase();
  return (EXTRA_BREWS.accepted || []).some(x => x.date === iso && (x.beer || '').toLowerCase() === nm);
}

function getExtraWeekKeys(){
  const k = new Set();
  BREW_HISTORY.forEach(h => { if(isExtraHistory(h)) k.add(wkKey(saturdayOf(parseDate(h.date)))); });
  return k;
}

function calcKegDate(bfBottlingDate, brewDate, tankDays, allKegDates) {
  // Rule 1: BF date wins unconditionally
  if (bfBottlingDate) return new Date(bfBottlingDate);

  // Rule 2: brewDate + tankDays, rounded back to Wednesday
  const raw = addDays(brewDate, tankDays);
  if (!raw) return null;
  const dow = raw.getDay(); // 0=Sun,1=Mon,...,3=Wed,6=Sat
  const daysToWed = dow >= 3 ? dow - 3 : dow + 4; // days to roll back to Wed
  const wed = addDays(raw, -daysToWed);

  // Rule 3: collision — if another batch already has this Wednesday, bump to Tuesday
  if (allKegDates && allKegDates.some(d => d && fmtISO(d) === fmtISO(wed))) {
    return addDays(wed, -1); // Tuesday
  }
  return wed;
}

function beerByName(name, t, m){
  // t and m are optional — passed by BF sync to pick the right variant by timing
  if(!name) return null;
  const k = name.toLowerCase().trim();

  // Collect all name matches
  let matches = BEERS.filter(b => b.name.toLowerCase().trim() === k);
  if(!matches.length) matches = BEERS.filter(b => b.name.toLowerCase().trim().startsWith(k));
  if(!matches.length) matches = BEERS.filter(b => k.startsWith(b.name.toLowerCase().trim()));
  if(!matches.length) return null;

  // Single match — return directly
  if(matches.length === 1) return matches[0];

  // Multiple variants: if t+m provided (BF sync), prefer the variant whose timing matches
  if(t != null && m != null){
    const exact = matches.find(b => b.t === t && b.m === m);
    if(exact) return exact;
  }

  // Tiebreak: prefer enabled, then lowest pri, then first
  return matches.filter(b => b.enabled !== false).sort((a,b) => (a.pri||9)-(b.pri||9))[0] || matches[0];
}

const STYLE_CLR = {IPA:'#2a6abf',Lager:'#c49010',Kolsch:'#4a8c2a',Ale:'#3a7a20',Bock:'#b03820',Porter:'#7a5840',Stout:'#504030','Spruce Ale':'#3a6048',Spirit:'#c47800',Other:'#6a6050'};

function clr(beer){ return STYLE_CLR[beer.type||beer.style]||'#6a6050'; }

const GAP_DETAIL_MIN  = 3;

let BF_BATCH_CACHE = {};

const BF_STATUS_MAP = {
  'Planning':     { label:'BF Planning',  color:'var(--blue2)',  desc:'Planned in Brewfather — not yet brewed' },
  'Brewing':      { label:'Brewing',      color:'var(--amber)',  desc:'Brew day in progress' },
  'Fermenting':   { label:'Fermenting',   color:'var(--blue2)',  desc:'In a fermenter tank' },
  'Conditioning': { label:'Conditioning', color:'var(--gold2)',  desc:'Kegged or bottled, conditioning' },
  'Completed':    { label:'Completed',    color:'var(--hops)',   desc:'Packaging complete' },
  'Serving':      { label:'Serving',      color:'#c47000',       desc:'Currently on tap and being served' },
  'Archived':     { label:'Archived',     color:'var(--muted)',  desc:'All packaging consumed/empty' },
  'Kegerator':	  { label:'Kegerator', color:'var(green)', desc: 'Keg serving in Kegerator'},
};

function fmtMDY(d){
  if(!d || isNaN(new Date(d).getTime())) return '—';
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return months[d.getMonth()] + ' ' + String(d.getDate()).padStart(2,'0') + ' ' + d.getFullYear();
}

function getBatchStatus(h, brewDateOverride){
  // ── Source 1: Live BF cache (most current) ──
  const cached = BF_BATCH_CACHE[h.batch];
  if(cached && cached.status && cached.status !== 'Unknown'){
    const map = BF_STATUS_MAP[cached.status];
    if(map) return { label:map.label, color:map.color, source:'bf', desc:map.desc };
    return { label:cached.status, color:'var(--muted)', source:'bf', desc:'' };
  }

  // ── Source 2: bfStatus stored at import time ──
  if(h.bfStatus && h.bfStatus !== 'Unknown'){
    const map = BF_STATUS_MAP[h.bfStatus];
    if(map) return { label:map.label, color:map.color, source:'bf-stored', desc:map.desc+'  (from last import)' };
    return { label:h.bfStatus, color:'var(--muted)', source:'bf-stored', desc:'' };
  }

  // ── Source 3: Date math fallback — no BF data ──
  const beer = beerByName(h.name);
  const bd   = brewDateOverride || (h.date ? parseDate(h.date) : null);

  // No brew date → batch is planned but not yet scheduled to brew
  if(!bd) return { label:'BF Planning', color:'var(--blue2)', source:'calc',
    desc:'Planned in Brewfather — no brew date set yet' };

  // Future brew date → planned/scheduled
  if(bd > TODAY) return { label:'BF Planning', color:'var(--blue2)', source:'calc',
    desc:'Brew date in the future — not yet started' };

  const kd = h.kegDate ? parseDate(h.kegDate) : (beer ? calcKegDate(null,bd,beer.t,[]) : null);
  const rd = beer ? addDays(bd, beer.total) : null;

  if(rd && rd <= TODAY) return { label:'Completed',    color:'var(--hops)',   source:'calc', desc:'Estimated complete' };
  if(kd && kd <= TODAY) return { label:'Conditioning', color:'var(--gold2)',  source:'calc', desc:'Estimated conditioning' };
  return                       { label:'Fermenting',   color:'var(--blue2)',  source:'calc', desc:'Estimated fermenting' };
}

const clone = x => JSON.parse(JSON.stringify(x));

function setData(d){
    BEERS = clone(d.beers || []);
    BEERS.forEach(b => { if(!b.lane){ b.lane = b.type === 'IPA' ? 'ipa' : (b.type === 'Lager' ? 'lager' : 'flex'); } });
    BREW_HISTORY = clone(d.history || []);
    OVERRIDES = clone(d.overrides || {});
    KEG_SETTINGS = clone(d.kegSettings || {});
    const x = d.extraBrews || {};
    EXTRA_BREWS = { dow: Number.isInteger(x.dow) ? x.dow : 1,
                    accepted: Array.isArray(x.accepted) ? clone(x.accepted) : [],
                    declined: Array.isArray(x.declined) ? clone(x.declined) : [] };
    BF_BATCH_CACHE = clone(d.bfBatchCache || {});
    const histKeys = new Set(BREW_HISTORY.filter(h => h.date).map(h => { const dd = parseDate(h.date); return dd ? wkKey(saturdayOf(dd)) : null; }).filter(Boolean));
    Object.keys(OVERRIDES).forEach(k => { if(histKeys.has(k) && OVERRIDES[k].skip) delete OVERRIDES[k]; });
  }

function scheduleRows(startIdx, wks){
    const pastByKey = {};
    BREW_HISTORY.forEach(h => {
      if(!h.date) return;
      const sat = saturdayOf(parseDate(h.date)); if(!sat) return;
      const k = wkKey(sat);
      if(!pastByKey[k]) pastByKey[k] = { sat, key:k, brews:[], past:true };
      const beer = beerByName(h.name);
      pastByKey[k].brews.push({ beer, tank:h.tank, brewDate:parseDate(h.date),
        kegDate: h.kegDate ? parseDate(h.kegDate) : (h.date && beer ? calcKegDate(null, parseDate(h.date), beer.t, []) : null),
        readyDate: beer ? addDays(parseDate(h.date), beer.total) : null, batch:h.batch, seq:h.seq, notes:h.notes || '', bfStatus:h.bfStatus || '' });
    });
    const extraWeeks = getExtraWeekKeys(), rows = [];
    for(let w = startIdx; w < startIdx + wks; w++){
      const sat = addDays(saturdayOf(TODAY), w*7), k = wkKey(sat);
      let week;
      if(pastByKey[k]){
        week = pastByKey[k];
        const sw = SCHEDULE.find(x => x.key === k);
        if(sw && sw.brews && sw.brews.length){
          const add = sw.brews.filter(b => b.extra || extraWeeks.has(k)).map(b => Object.assign({}, b, { _sched:true }));
          if(add.length) week = Object.assign({}, week, { brews: week.brews.concat(add) });
        }
      }
      else if(sat > TODAY) week = SCHEDULE.find(x => x.key === k) || { sat, key:k, brews:[] };
      else week = { sat, key:k, brews:[], past:true, empty:true };
      const isPast = !!(week.past || week.empty) || (week.sat < TODAY && !week.brews.length);
      const isNow = week.sat <= TODAY && addDays(week.sat, 7) > TODAY;
      if(week.skipped){ rows.push({ type:'skip', sat:week.sat, key:week.key, skipReason:week.skipReason || '', isPast, isNow }); continue; }
      if(!week.brews.length){ rows.push({ type:'nobrew', sat:week.sat, key:week.key, isPast, isNow, overridden:week.overridden }); continue; }
      week.brews.slice().sort((a,b) => (a.brewDate || week.sat) - (b.brewDate || week.sat)).forEach(b => {
        const bPast = isPast && !b._sched;
        let status = b.extra ? { label:'Extra (accepted)', color:'var(--amber)' } : { label:'Scheduled', color:'var(--muted)' };
        if(bPast){ const s = getBatchStatus({ batch:b.batch, name:b.beer ? b.beer.name : '', date:fmtISO(week.sat), kegDate:b.kegDate ? fmtISO(b.kegDate) : '' }, week.sat); status = { label:s.label, color:s.color }; }
        else if(week.overridden) status = { label:'Manual', color:'var(--red2)' };
        rows.push({ type:'brew', sat:week.sat, key:week.key, b, isPast:bPast, isNow, overridden:week.overridden || false,
          showDate: b.extra && b.brewDate ? b.brewDate : week.sat, statusLabel:status.label, statusColor:status.color,
          _date: fmtISO(b.extra && b.brewDate ? b.brewDate : week.sat), _batch:b.batch || 0, _name:b.beer ? b.beer.name : '', _seq:b.seq || 0,
          _style:b.beer ? b.beer.style : '', _tank:b.tank || '', _kegDate:b.kegDate ? fmtISO(b.kegDate) : '' });
      });
    }
    return rows;
  }

function historyRows(d){
    const t = new Date(); t.setHours(0,0,0,0); TODAY = t;
    setData(d);
    const list = BREW_HISTORY.map(h => {
      const beer = beerByName(h.name), bd = h.date ? parseDate(h.date) : null;
      const kd = h.kegDate ? parseDate(h.kegDate) : (beer && bd ? calcKegDate(null, bd, beer.t, []) : null);
      const rd = beer && bd ? addDays(bd, beer.total) : null;
      const tappedActual = h.dateTapped ? parseDate(h.dateTapped) : null, tappedDate = tappedActual || rd;
      const kickedDate = h.dateKicked ? parseDate(h.dateKicked) : null;
      const daysOnTap = (tappedActual && kickedDate) ? Math.round((kickedDate - tappedActual) / 86400000) : null;
      const st = getBatchStatus(h, bd);
      return { h, beer, bd, kd, rd, tappedDate, tappedActual, kickedDate, daysOnTap,
        statusLabel: st.label, statusColor: st.color, source: st.source, statusDesc: st.desc || '' };
    });
    const by = {};
    list.forEach(r => { if(r.daysOnTap == null) return; (by[r.h.name] = by[r.h.name] || []).push(r.daysOnTap); });
    list.forEach(r => { const a = by[r.h.name]; r.avgDaysOnTap = a ? Math.round(a.reduce((s,v) => s+v, 0) / a.length) : null; });
    return list;
  }

  function load(d,schedule){ const t=new Date(); t.setHours(0,0,0,0); TODAY=t; setData(d); SCHEDULE=schedule||[]; }
  return { load, scheduleRows, historyRows, fmtMDY, clr, addDays, saturdayOf, parseDate, fmtISO, GAP_DETAIL_MIN };
})();
