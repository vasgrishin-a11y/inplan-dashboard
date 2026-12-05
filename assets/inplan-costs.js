/* Agreed presentation allocation, NOT a correction of source financial data.
   All apportionment uses integer arithmetic; JSON-visible amounts stay strings
   (minor units) or Numbers (roubles). Physical volumes/resources are unchanged. */
(function(root){
  'use strict';
  const VERSION = 'order-allocation-v1';
  const present = x => x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x));
  function units(value, scale){
    if(!present(value)) throw new Error('Missing/non-finite financial amount');
    let s=String(value).trim(), sign=1n;
    if(s[0]==='-'){sign=-1n;s=s.slice(1)}else if(s[0]==='+')s=s.slice(1);
    if(/[eE]/.test(s))s=Number(s).toFixed(scale+1);
    if(!/^\d*(\.\d*)?$/.test(s)||!/[0-9]/.test(s))throw new Error('Invalid financial decimal');
    const [whole='',fraction='']=s.split('.');
    const digits=fraction.padEnd(scale+1,'0');
    return sign*(BigInt((whole||'0')+digits.slice(0,scale))+(digits[scale]>='5'?1n:0n));
  }
  const abs = x => x<0n?-x:x;
  const money = x => {
    if(abs(x)>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('Financial amount exceeds safe minor-unit range');
    return Number(x)/100;
  };
  // Signed weights supported: negative expenses/refunds remain negative.
  function apportion(total, entries){
    const denominator=entries.reduce((s,e)=>s+e.weight,0n);
    if(denominator<=0n)throw new Error('Non-positive allocation basis');
    const shares=entries.map((e,index)=>{
      const numerator=total*e.weight;
      let cents=numerator/denominator, remainder=numerator%denominator;
      if(remainder<0n){cents--;remainder+=denominator}
      return {index,key:e.key,cents,remainder};
    });
    let remaining=total-shares.reduce((s,e)=>s+e.cents,0n);
    const ranked=shares.slice().sort((a,b)=>a.remainder!==b.remainder?(a.remainder>b.remainder?-1:1):a.key<b.key?-1:a.key>b.key?1:a.index-b.index);
    for(let i=0;remaining>0n;i++,remaining--)ranked[i].cents++;
    return shares.map(e=>e.cents);
  }
  function reconcile(operations, orders){
    const ops=operations.filter(o=>!o.unallocated).map(o=>({...o})), byOrder=new Map(), summaries=new Map();
    for(const op of ops){if(!byOrder.has(op.o))byOrder.set(op.o,[]);byOrder.get(op.o).push(op)}
    for(const order of orders){
      const rows=byOrder.get(order.id)||[];
      if(!present(order.cost)){summaries.set(order.id,{version:VERSION,status:'missing-total'});continue}
      const target=abs(units(order.cost,2)), groups=new Map();
      for(let i=0;i<rows.length;i++){
        const op=rows[i];
        if(op.sourceTariffCost===undefined)op.sourceTariffCost=present(op.cost)?Number(op.cost):0;
        const key=JSON.stringify([op.o,op.oid||['row',op.sid||i],op.type,op.pr,op.pl,op.fr,op.to,op.tm,op.rt,
          op.sourcePeriod??op.p,op.compound??null]);
        if(!groups.has(key))groups.set(key,{key,rows:[]});groups.get(key).rows.push(op);
      }
      const raw=rows.filter(o=>present(o.allocated)).map(o=>units(o.allocated,6));
      const rawNet=raw.reduce((s,x)=>s+x,0n);
      // Prefer the explicit source sign convention. Otherwise infer the net
      // expense direction; never take abs() separately on mixed-sign rows.
      const direction=present(order.sourceCostSigned)&&Number(order.sourceCostSigned)!==0
        ?(Number(order.sourceCostSigned)<0?-1n:1n):(rawNet<0n?-1n:1n);
      let conflicts=0,fallbackGroups=0;
      const entries=[...groups.values()].map(group=>{
        const amounts=group.rows.map(o=>present(o.allocated)?units(o.allocated,6):null);
        const variants=new Set(amounts.filter(x=>x!==null).map(String));
        const consistent=variants.size===1&&amounts.every(x=>x!==null);
        if(variants.size>1)conflicts++;
        if(!consistent)fallbackGroups++;
        // Conflicting/missing groups are NOT deduplicated as equal allocations.
        const weight=consistent?amounts[0]*direction:group.rows.reduce((s,o)=>s+
          (present(o.allocated)?units(o.allocated,6)*direction:units(o.sourceTariffCost,6)),0n);
        return {...group,weight,key:group.rows.map(o=>o.sid==null?'':String(o.sid)).filter(Boolean).sort()[0]||group.key};
      });
      const base=entries.reduce((s,e)=>s+e.weight,0n);
      const summary={version:VERSION,status:'allocated',target:money(target),targetCents:String(target),
        basis:Number(base)/1e6,adjustment:money(target)-Number(base)/1e6,
        coefficient:base>0n?Number(target)*10000/Number(base):null,
        sourceTariffTotal:rows.reduce((s,o)=>s+Number(o.sourceTariffCost||0),0),
        sourceRows:rows.length,groups:entries.length,conflicts,fallbackGroups,
        method:'Пропорциональное распределение итога заказа; копейки — по наибольшим остаткам'};
      if(base<=0n){
        summary.status=target===0n?'zero':'unallocated';
        summary.reason=rows.length?'Нулевая или неположительная база распределения':'Нет детализации операций';
        for(const op of rows){op.cost=0;op.costCents='0';op.costAllocationVersion=VERSION}
        if(target!==0n)ops.push({o:order.id,p:order.p,d:order.d||'',t:'other',type:'other',oid:'UNALLOCATED',
          pr:order.prod||'',pl:'',fr:'',to:'',tm:'',rs:'',rt:'',v:0,r:0,rc:0,
          cost:money(target),costCents:String(target),unallocated:true,costAllocationVersion:VERSION});
      }else{
        const budgets=apportion(target,entries);
        entries.forEach((entry,i)=>{
          // Equal attribution inside a resource group is for additive display
          // only. It is not a measured resource cost or a capacity weighting.
          const rowShares=apportion(budgets[i],entry.rows.map((op,j)=>({weight:1n,key:JSON.stringify([op.rs,op.sid||'',j])})));
          entry.rows.forEach((op,j)=>{op.cost=money(rowShares[j]);op.costCents=String(rowShares[j]);op.costAllocationVersion=VERSION;op.allocationGroup=entry.key});
        });
      }
      summaries.set(order.id,summary);
    }
    return {ops,summaries};
  }
  root.InplanCosts={VERSION,units,apportion,reconcile};
})(typeof window!=='undefined'?window:globalThis);
