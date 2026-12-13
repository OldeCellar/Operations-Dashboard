(window.OCD_V=window.OCD_V||{})['orders.js']='0.1.0';
/* Purchase orders: Draft -> Ordered -> Received, kept in orders.json (private bookkeeping repo).
   Receiving ADDS the delivered amount to Brewfather (inventory_adjust) and sets Lot# to the order number.
   Every order, line and receipt has a unique ID. A receipt is saved as "pending" before anything is written, so it is never written twice:
   if the outcome is unknown it stays pending until you say whether Brewfather has it. */
window.POrders=(()=>{
  const FILE='orders.json', EMPTY={orders:[]}, EP={Fermentable:'fermentables',Hop:'hops',Yeast:'yeasts',Misc:'miscs'};
  let X=null, O=null, open=new Set(), recv=null, busy=false, checks={}, loadErr='';
  const esc=s=>X.esc(s), uid=p=>p+'-'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
  const today=()=>{ const d=new Date(), p=n=>String(n).padStart(2,'0'); return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate()); };
  const r4=n=>Math.round(n*10000)/10000, q=n=>n==null||n===''?'—':String(r4(Number(n)));
  const day=s=>s?new Date(s).toLocaleDateString():'—';
  const item=id=>X.cat().items.find(i=>i.id===id);
  const lotOf=o=>o.vendorNo||o.num||'';
  const done=l=>(l.receipts||[]).filter(c=>c.state==='done').reduce((s,c)=>s+(Number(c.lineQty)||0),0);
  const pendingOf=l=>(l.receipts||[]).find(c=>c.state==='pending');
  const remaining=l=>l.closed?0:Math.max(0,r4(l.qty-done(l)));
  const isClosed=l=>l.closed||remaining(l)<=0.001;
  const find=(data,oid,lid)=>{ const o=(data.orders||[]).find(x=>x.id===oid); if(!o) throw new Error('That order no longer exists.'); return {o,l:lid?o.lines.find(x=>x.id===lid):null}; };
  const finish=o=>{ if(o.status==='ordered'&&o.lines.every(l=>isClosed(l)&&!pendingOf(l))){ o.status='received'; o.receivedAt=new Date().toISOString(); } };

  function init(ctx){ X=ctx; }
  async function load(){
    loadErr='';
    try{ O=(await OCD.books.read(FILE)).data; }
    catch(e){ if(/was not found/.test(e.message)) O={orders:[]}; else { O=null; loadErr=e.message; } }
    if(O) O.orders=O.orders||[];
  }
  async function save(fn,message){ O=await OCD.books.save(FILE,d=>{d.orders=d.orders||[];fn(d);},message,EMPTY); }
  async function act(fn,message,ok){
    if(busy) return false; busy=true; let good=false;
    try{ X.msg('Saving…'); await save(fn,message); X.msg(ok||'Saved.'); good=true; }catch(e){ X.msg(e.message,true); }
    busy=false; X.render(); return good;
  }

  // ---- what is coming: keyed like the Demand rows ('sup:<item>' for supply items, else the Brewfather group id) ----
  const keyFor=it=>it?(it.bfId?X.gid(it.bfId):'sup:'+it.id):null;
  const reflected=b=>Math.max(Date.parse(b.lastBFSync)||0,b._fresh||0);
  function onWay(){
    const way=new Map(), add=(k,v)=>{ if(k&&v>0) way.set(k,r4((way.get(k)||0)+v)); }, inv=new Map(X.rawInv().map(i=>[i.bf_id,i]));
    ((O&&O.orders)||[]).forEach(o=>o.lines.forEach(l=>{ const k=keyFor(item(l.itemId)); if(o.status==='ordered') add(k,remaining(l));
      // received, but the stock figures here are older than the delivery: still count it until the next sync or refresh
      (l.receipts||[]).forEach(c=>{ const b=c.state==='done'&&c.bfId&&inv.get(c.bfId); if(b&&reflected(b)<Date.parse(c.at)) add(k,Number(c.lineQty)||0); }); }));
    return way;
  }
  function draftKeys(){ const s=new Set(); ((O&&O.orders)||[]).filter(o=>o.status==='draft').forEach(o=>o.lines.forEach(l=>{ const k=keyFor(item(l.itemId)); if(k) s.add(k); })); return s; }

  // ---- creating ----
  const newOrder=(vendor,lines)=>({id:uid('po'),vendor:vendor||'',vendorNo:null,num:null,status:'draft',createdAt:new Date().toISOString(),lines:lines.map(l=>Object.assign({id:uid('ln'),receipts:[]},l))});
  async function createDraft(vendor,lines){
    if(!O){ X.msg(loadErr||'Orders are not loaded.',true); return; }
    if(((O.orders)||[]).some(o=>o.status==='draft'&&o.vendor===vendor&&vendor)&&!confirm('There is already a draft order for '+vendor+'. Make another one?')) return;
    const o=newOrder(vendor,lines);
    if(await act(d=>{ if(!d.orders.some(x=>x.id===o.id)) d.orders.push(o); },'New draft order (dashboard)','Draft saved. Open Order History to place it.')){ open.add(o.id); X.go('history'); }
  }

  // ---- Brewfather ----
  function auth(){ const u=localStorage.getItem('ontap_bf_userid'), k=localStorage.getItem('ontap_bf_apikey'); if(!u||!k) throw new Error('Save your Brewfather User ID and API key first (Operations & Cellar, then Settings).'); return 'Basic '+btoa(u+':'+k); }
  const url=(type,id)=>'https://api.brewfather.app/v2/inventory/'+EP[type]+'/'+encodeURIComponent(id);
  async function bfGet(type,id){ const r=await fetch(url(type,id)+'?t='+Date.now(),{headers:{Authorization:auth()},cache:'no-store'}); if(!r.ok) throw new Error('Brewfather returned HTTP '+r.status); return r.json(); }
  const bfUnit=(type,fresh,fallback)=>type==='Fermentable'?'kg':type==='Hop'?'g':(fresh.unit||fallback);

  async function loadRow(row){
    row.current=null; row.err='';
    try{ const f=await bfGet(row.type,row.bfId), b=X.rawInv().find(i=>i.bf_id===row.bfId)||{}; row.bfUnit=bfUnit(row.type,f,b.unit||row.lineUnit); row.current=Number(f.inventory)||0; row.oldLot=f.lotNumber||'';
      const a=DemandCalc.convert(row.remaining,row.lineUnit,row.bfUnit); row.arriving=a==null?'':r4(a); row.expected=row.arriving; row.complete=true;
    }catch(e){ row.err=e.message; row.include=false; }
  }
  async function startReceive(oid){
    if(busy) return; busy=true;
    try{
      const {o}=find(O,oid), rows=[], gone=DemandCalc.goneIds(X.rawInv()); X.msg('Reading current stock from Brewfather…');
      for(const l of o.lines){ if(isClosed(l)||pendingOf(l)) continue; const it=item(l.itemId), row={lineId:l.id,name:l.name,lineUnit:l.unit,remaining:remaining(l),include:true,complete:true};
        if(it&&it.bfId){ const v=X.bfById().get(it.bfId), ign=new Set(it.bfIgnore||[]); row.kind='bf'; row.type=it.type;
          row.targets=v?v.members.filter(m=>!ign.has(m.bf_id)&&!gone.has(m.bf_id)):[];
          if(!row.targets.length){ row.err='No Brewfather entry found for this item.'; row.include=false; }
          else{ row.bfId=(row.targets.find(m=>m.bf_id===v.bf_id)||row.targets[0]).bf_id; await loadRow(row); } }
        else{ row.kind=it?'supply':'free'; row.current=it?Number(it.onHand)||0:null; row.bfUnit=l.unit; row.arriving=row.remaining; row.expected=row.remaining; }
        rows.push(row); }
      recv={oid,rows}; X.msg('');
    }catch(e){ X.msg(e.message,true); }
    busy=false; X.render();
  }

  // Write one line. Returns '' on success or a short reason.
  async function writeLine(oid,row){
    const {o,l}=find(O,oid,row.lineId), lot=lotOf(o), qty=Number(row.arriving), rcid=uid('rc');
    const conv=DemandCalc.convert(qty,row.bfUnit,l.unit), rc={id:rcid,state:'pending',at:new Date().toISOString(),qty,unit:row.bfUnit,lineQty:r4(conv!=null?conv:(row.complete?remaining(l):0)),complete:!!row.complete,lot,bfId:row.kind==='bf'?row.bfId:null,kind:row.kind};
    let before=null;
    if(row.kind==='bf'){ const f=await bfGet(row.type,row.bfId); before=Number(f.inventory)||0; rc.before=before; rc.expected=r4(before+qty); }
    await save(d=>{ const x=find(d,oid,row.lineId); if(x.l.receipts.some(c=>c.id===rcid)) return;
      if(x.o.status!=='ordered'||pendingOf(x.l)||isClosed(x.l)) throw new Error(x.l.name+' is already received or being written elsewhere. Reload the page.');
      x.l.receipts.push(rc); },'Receiving '+l.name+' (dashboard)');
    const set=(patch)=>save(d=>{ const x=find(d,oid,row.lineId), c=x.l.receipts.find(y=>y.id===rcid); if(!c) return; Object.assign(c,patch); if(c.state==='done'&&c.complete) x.l.closed=true; finish(x.o); },'Received '+l.name+' (dashboard)');
    if(row.kind==='bf'){
      let res;
      try{ res=await fetch(url(row.type,row.bfId),{method:'PATCH',headers:{Authorization:auth(),'Content-Type':'application/json'},body:JSON.stringify(lot?{inventory_adjust:qty,lotNumber:lot}:{inventory_adjust:qty})}); }
      catch(e){ return 'no answer from Brewfather, check it below'; }
      if(!res.ok){ if(res.status>=500) return 'Brewfather error '+res.status+', check it below'; await set({state:'not-applied',error:'HTTP '+res.status}); return res.status===403?'your API key may not edit inventory':'refused (HTTP '+res.status+')'; }
      let after=null, lotNow=null; try{ const f=await bfGet(row.type,row.bfId); after=Number(f.inventory); lotNow=f.lotNumber||''; }catch(e){}
      const ok=after!=null&&Math.abs(after-rc.expected)<0.001&&(!lot||lotNow===lot);
      await set({state:'done',after,verified:ok});
      const b=X.rawInv().find(i=>i.bf_id===row.bfId); if(b&&after!=null){ b.onHand=after; b._fresh=Date.now(); b.lotNumber=lotNow; X.bump(); }
      return ok?'':'written, but the read-back differs: check it in Brewfather';
    }
    if(row.kind==='supply') await addSupply(find(O,oid,row.lineId).l.itemId,rc);
    await set({state:'done',after:row.kind==='supply'?(item(l.itemId)||{}).onHand:null});
    return '';
  }
  const addSupply=(itemId,rc)=>X.saveCatalog(c=>{ const it=c.items.find(i=>i.id===itemId); if(!it) return; it.applied=it.applied||[]; if(it.applied.includes(rc.id)) return; it.onHand=r4((Number(it.onHand)||0)+rc.qty); it.applied.push(rc.id); },'Receive supply item (dashboard)');

  async function confirmReceive(){
    if(busy||!recv) return;
    const rows=recv.rows.filter(r=>r.include&&!r.err&&Number(r.arriving)>0); if(!rows.length){ X.msg('Nothing to receive: tick a line and enter an amount.',true); return; }
    const {o}=find(O,recv.oid);
    if(!confirm('Add '+rows.length+' line'+(rows.length===1?'':'s')+' to stock'+(rows.some(r=>r.kind==='bf')?' in Brewfather':'')+' with Lot# '+lotOf(o)+'?')) return;
    busy=true; const bad=[]; let n=0;
    for(const row of rows){ X.msg('Writing '+(++n)+' of '+rows.length+': '+row.name+'…'); try{ const why=await writeLine(recv.oid,row); if(why) bad.push(row.name+' ('+why+')'); }catch(e){ bad.push(row.name+' ('+e.message+')'); } }
    busy=false; recv=null; X.msg(bad.length?'Check these: '+bad.join('; '):'Received '+n+' line'+(n===1?'':'s')+'.',bad.length>0); X.render();
  }
  async function resolve(oid,lid,applied){
    if(busy) return; const {l}=find(O,oid,lid), c=pendingOf(l); if(!c) return;
    if(!confirm(applied?'Record this as written? Nothing is sent to Brewfather.':'Record this as NOT written? You can then receive the line again.')) return;
    if(applied&&c.kind==='supply'){ try{ await addSupply(l.itemId,c); }catch(e){ X.msg(e.message,true); return; } }
    await act(d=>{ const x=find(d,oid,lid), y=x.l.receipts.find(z=>z.id===c.id); if(!y||y.state!=='pending') return; y.state=applied?'done':'not-applied'; y.resolvedByHand=true; if(applied&&y.complete) x.l.closed=true; finish(x.o); },'Settle an unconfirmed receipt (dashboard)');
  }

  // ---- views ----
  const TAG={draft:'Draft',ordered:'Ordered, on the way',received:'Received',cancelled:'Cancelled'};
  function receiveHtml(o){
    const rows=recv.rows;
    return `<div class="po-recv"><b>Receive delivery</b> <span class="pur-dim">Lot# ${esc(lotOf(o))} · amounts are added to the current stock. Untick anything that did not arrive.</span><div class="pur-wrap"><table><thead><tr><th></th><th>Item</th><th>Brewfather entry</th><th class="n">Now</th><th class="n">Arriving</th><th class="n">New total</th><th>Line complete</th></tr></thead><tbody>`+
      rows.map((r,i)=>{ const tot=r.current!=null&&r.arriving!==''?q(r.current+Number(r.arriving))+' '+esc(r.bfUnit):'—';
        const tgt=r.kind==='bf'?(r.targets.length>1?`<select class="po-tgt" data-i="${i}">${r.targets.map(m=>`<option value="${esc(m.bf_id)}" ${m.bf_id===r.bfId?'selected':''}>${esc(m.name+(m.bf_supplier?' · '+m.bf_supplier:'')+(m.lotNumber?' · lot '+m.lotNumber:''))}</option>`).join('')}</select>`:esc((r.targets[0]||{}).name||'—'))+(r.oldLot?`<div class="eq">replaces Lot# ${esc(r.oldLot)}</div>`:''):(r.kind==='supply'?'Supply item (counted here)':'Not tracked');
        return `<tr><td><input type="checkbox" class="po-inc" data-i="${i}" ${r.include?'checked':''} ${r.err?'disabled':''}></td><td class="nm">${esc(r.name)}${r.err?` <span class="pur-warn">${esc(r.err)}</span>`:''}</td><td>${tgt}</td><td class="n">${r.current==null?'—':q(r.current)+' '+esc(r.bfUnit)}</td>
          <td class="n"><input class="po-arr" data-i="${i}" type="number" step="any" min="0" value="${esc(String(r.arriving==null?'':r.arriving))}"> ${esc(r.bfUnit||'')}<div class="eq">ordered ${q(r.remaining)} ${esc(r.lineUnit)}</div></td><td class="n">${tot}</td><td><input type="checkbox" class="po-cmp" data-i="${i}" ${r.complete?'checked':''}></td></tr>`; }).join('')+
      `</tbody></table></div><div class="pur-tools"><button class="ocd-btn" data-po-confirm="1">Write to stock</button> <button class="ocd-btn ghost" data-po-cancelrecv="1">Not now</button></div></div>`;
  }
  function lineHtml(o,l){
    const done_=(l.receipts||[]).filter(c=>c.state==='done'), p=pendingOf(l), draft=o.status==='draft';
    let st=draft?'':done_.map(c=>`${q(c.qty)} ${esc(c.unit)} on ${day(c.at)}${c.before!=null&&c.after!=null?' (stock '+q(c.before)+' → '+q(c.after)+')':''}${c.verified===false?' <span class="pur-warn">check in Brewfather</span>':''}${c.resolvedByHand?' (confirmed by you)':''}`).join('<br>');
    (l.receipts||[]).filter(c=>c.state==='not-applied').forEach(c=>{ st+=`<div class="eq">not written${c.error?' ('+esc(c.error)+')':''}</div>`; });
    if(p) st+=`<div><span class="pur-warn">not confirmed</span> ${p.kind==='bf'?`Stock was ${q(p.before)}; it should now be ${q(p.expected)} ${esc(p.unit)}. <button class="lnk" data-po-check="${o.id}|${l.id}">check now</button>${checks[p.id]!=null?' <b>Brewfather says '+esc(String(checks[p.id]))+'</b>':''}`:''}<br><button class="lnk" data-po-yes="${o.id}|${l.id}">it was written</button> <button class="lnk" data-po-no="${o.id}|${l.id}">it was not written</button></div>`;
    else if(!draft&&l.closed&&done(l)<l.qty-0.001) st+=`<div class="eq">closed short</div>`;
    return `<tr><td class="nm">${esc(l.name)}${l.sku?` <span class="pur-dim">${esc(l.sku)}</span>`:''}</td><td class="n">${l.packs!=null?q(l.packs)+(l.packSize?' × '+esc(q(l.packSize)+' '+(l.packUnit||'')):''):'—'}</td>
      <td class="n">${draft?`<input class="po-qty" data-po="${o.id}|${l.id}" type="number" step="any" min="0" value="${q(l.qty)}">`:q(l.qty)} ${esc(l.unit)}</td><td class="n">${l.price!=null&&l.packs!=null?'$'+(l.price*l.packs).toFixed(2):'—'}</td>
      <td>${draft?`<button class="lnk" data-po-del="${o.id}|${l.id}">remove line</button>`:st||(o.status==='ordered'?'<span class="pur-dim">waiting</span>':'—')}</td></tr>`;
  }
  function cardHtml(o){
    const isOpen=open.has(o.id), total=o.lines.reduce((s,l)=>s+(l.price!=null&&l.packs!=null?l.price*l.packs:0),0), touched=o.lines.some(l=>(l.receipts||[]).some(c=>c.state!=='not-applied')), pend=o.lines.some(pendingOf);
    let h=`<div class="po ${o.status}"><div class="po-h" data-po-open="${o.id}"><span>${isOpen?'▾':'▸'}</span><b>${esc(o.vendor||'(no vendor)')}</b><span class="mono">${esc(lotOf(o)||'no number yet')}</span><span class="po-tag">${TAG[o.status]||o.status}</span>${pend?'<span class="pur-warn">needs checking</span>':''}<span class="pur-dim">${o.lines.length} line${o.lines.length===1?'':'s'}${total?' · est. $'+total.toFixed(2):''} · ${o.orderedAt?'ordered '+day(o.orderedAt):'created '+day(o.createdAt)}</span></div>`;
    if(!isOpen) return h+'</div>';
    h+=`<div class="po-b"><div class="pur-wrap"><table><thead><tr><th>Item</th><th class="n">Packs</th><th class="n">Quantity</th><th class="n">Est. cost</th><th>${o.status==='draft'?'':'Received'}</th></tr></thead><tbody>${o.lines.map(l=>lineHtml(o,l)).join('')||'<tr><td colspan="5" class="pur-dim">No lines yet.</td></tr>'}</tbody></table></div>`;
    if(o.status==='draft'){
      const items=X.cat().items.slice().sort((a,b)=>X.nameOf(a).localeCompare(X.nameOf(b)));
      h+=`<div class="pur-tools po-add"><label>Add line <select class="po-item"><option value="">Something else (type a name)</option>${items.map(i=>`<option value="${esc(i.id)}">${esc(X.nameOf(i))} (${esc(i.type)}, ${esc(X.unitOf(i))})</option>`).join('')}</select></label><input class="po-name" type="text" placeholder="name"><input class="po-n" type="number" step="any" min="0" placeholder="quantity" style="width:90px"><input class="po-unit" type="text" placeholder="unit" style="width:64px"><button class="ocd-btn ghost" data-po-addline="${o.id}">Add</button></div>
        <div class="pur-tools"><label>Vendor <input class="po-vendor" data-po="${o.id}" type="text" value="${esc(o.vendor)}"></label><label>Vendor order number <input class="po-no" type="text" placeholder="blank = ODB number"></label><button class="ocd-btn" data-po-place="${o.id}">Mark Ordered</button><button class="ocd-btn ghost" data-po-drop="${o.id}">Delete draft</button></div>`;
    } else if(o.status==='ordered'){
      h+=recv&&recv.oid===o.id?receiveHtml(o):`<div class="pur-tools"><button class="ocd-btn" data-po-receive="${o.id}">Receive…</button>${touched?(pend?'':`<button class="ocd-btn ghost" data-po-close="${o.id}">Close: the rest is not coming</button>`):`<button class="ocd-btn ghost" data-po-cancel="${o.id}">Cancel order</button>`}</div>`;
    }
    return h+'</div></div>';
  }
  function html(){
    if(!O) return `<div class="pur-empty">${esc(loadErr||'Loading orders…')}</div>`;
    const list=O.orders.slice().sort((a,b)=>(b.orderedAt||b.createdAt).localeCompare(a.orderedAt||a.createdAt));
    return `<div class="pur-note">Save a draft from the <b>Order List</b> (or start a blank one), <b>Mark Ordered</b> when you place it, and <b>Receive</b> when it arrives. Ordered quantities count as on the way.</div><div class="pur-tools"><button class="ocd-btn ghost" data-po-blank="1">+ Blank order</button></div>`+(list.map(cardHtml).join('')||'<div class="pur-empty">No orders yet.</div>');
  }

  // ---- events (return true when handled) ----
  const two=(b,a)=>b.getAttribute(a).split('|');
  function click(e){
    const t=e.target, hit=a=>t.closest('['+a+']'); let b;
    if((b=hit('data-po-open'))){ const id=b.getAttribute('data-po-open'); open.has(id)?open.delete(id):open.add(id); X.render(); return true; }
    if(hit('data-po-blank')){ createDraft('',[]); return true; }
    if((b=hit('data-po-del'))){ const [oid,lid]=two(b,'data-po-del'); act(d=>{ const {o}=find(d,oid); if(o.status==='draft') o.lines=o.lines.filter(l=>l.id!==lid); },'Remove order line (dashboard)'); return true; }
    if((b=hit('data-po-addline'))){ const oid=b.getAttribute('data-po-addline'), box=b.closest('.po-add'), g=c=>box.querySelector(c).value.trim(), it=item(g('.po-item')), n=parseFloat(g('.po-n')), name=it?X.nameOf(it):g('.po-name');
      if(!name||!(n>0)){ X.msg('Choose an item or type a name, and enter a quantity.',true); return true; }
      const line={id:uid('ln'),receipts:[],itemId:it?it.id:null,name,unit:it?X.unitOf(it):(g('.po-unit')||'each'),qty:n,packs:null};
      act(d=>{ const {o}=find(d,oid); if(o.status==='draft'&&!o.lines.some(l=>l.id===line.id)) o.lines.push(line); },'Add order line (dashboard)'); return true; }
    if((b=hit('data-po-place'))){ const oid=b.getAttribute('data-po-place'), card=b.closest('.po'), no=card.querySelector('.po-no').value.trim();
      const cur=find(O,oid).o; if(!cur.lines.length){ X.msg('Add at least one line first.',true); return true; }
      act(d=>{ const {o}=find(d,oid); if(o.status!=='draft') return; o.status='ordered'; o.orderedAt=new Date().toISOString(); o.vendorNo=no||null;
        if(!no){ const pre='ODB-'+today()+'-'; o.num=pre+String(Math.max(0,...d.orders.map(x=>x.num&&x.num.startsWith(pre)?parseInt(x.num.slice(pre.length))||0:0))+1).padStart(3,'0'); } },'Mark order as Ordered (dashboard)','Marked Ordered. Its quantities now count as on the way.'); return true; }
    if((b=hit('data-po-drop'))){ const oid=b.getAttribute('data-po-drop'); if(confirm('Delete this draft?')) act(d=>{ d.orders=d.orders.filter(o=>!(o.id===oid&&o.status==='draft')); },'Delete draft order (dashboard)','Draft deleted.'); return true; }
    if((b=hit('data-po-cancel'))){ const oid=b.getAttribute('data-po-cancel'); if(confirm('Cancel this order? Nothing will be written to Brewfather.')) act(d=>{ const {o}=find(d,oid); if(o.lines.some(l=>(l.receipts||[]).some(c=>c.state!=='not-applied'))) throw new Error('Part of this order is already received.'); o.status='cancelled'; },'Cancel order (dashboard)','Order cancelled.'); return true; }
    if((b=hit('data-po-close'))){ const oid=b.getAttribute('data-po-close'); if(confirm('Close this order? What has not arrived is no longer counted as on the way.')) { recv=null; act(d=>{ const {o}=find(d,oid); o.lines.forEach(l=>l.closed=true); finish(o); },'Close short order (dashboard)','Order closed.'); } return true; }
    if((b=hit('data-po-receive'))){ startReceive(b.getAttribute('data-po-receive')); return true; }
    if(hit('data-po-cancelrecv')){ recv=null; X.render(); return true; }
    if(hit('data-po-confirm')){ confirmReceive(); return true; }
    if((b=hit('data-po-yes'))){ resolve(...two(b,'data-po-yes'),true); return true; }
    if((b=hit('data-po-no'))){ resolve(...two(b,'data-po-no'),false); return true; }
    if((b=hit('data-po-check'))){ const [oid,lid]=two(b,'data-po-check'), c=pendingOf(find(O,oid,lid).l), it=item(find(O,oid,lid).l.itemId); if(c&&it) bfGet(it.type,c.bfId).then(f=>{ checks[c.id]=(f.inventory||0)+' '+c.unit+', lot '+(f.lotNumber||'none'); X.render(); }).catch(x=>X.msg(x.message,true)); return true; }
    return !!t.closest('.po'); // clicks inside an order card are never anything else
  }
  function change(e){
    const t=e.target, c=t.classList;
    if(c.contains('po-qty')){ const [oid,lid]=two(t,'data-po'), n=parseFloat(t.value); if(n>0) act(d=>{ const {o,l}=find(d,oid,lid); if(o.status!=='draft'||!l) return; if(l.packs!=null&&l.qty>0) l.packs=r4(l.packs*n/l.qty); l.qty=n; },'Change order quantity (dashboard)'); return true; }
    if(c.contains('po-vendor')){ const oid=t.getAttribute('data-po'), v=t.value.trim(), no=t.closest('.po').querySelector('.po-no').value; act(d=>{ find(d,oid).o.vendor=v; },'Change order vendor (dashboard)').then(()=>{ const x=document.querySelector('#pur .po-vendor[data-po="'+oid+'"]'); if(x) x.closest('.po').querySelector('.po-no').value=no; }); return true; }
    const row=recv&&recv.rows[t.dataset.i];
    if(row&&c.contains('po-inc')){ row.include=t.checked; return true; }
    if(row&&c.contains('po-cmp')){ row.complete=t.checked; return true; }
    if(row&&c.contains('po-arr')){ row.arriving=t.value===''?'':Math.max(0,parseFloat(t.value)||0); if(row.expected!==''&&row.arriving!=='') row.complete=row.arriving>=row.expected-0.001; X.render(); return true; }
    if(row&&c.contains('po-tgt')){ row.bfId=t.value; loadRow(row).then(X.render); return true; }
    return !!t.closest('.po');
  }
  return { init, load, error:()=>loadErr, html, click, change, onWay, draftKeys, createDraft };
})();
