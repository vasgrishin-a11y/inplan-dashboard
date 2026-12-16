/* Общая операционная модель. Не предполагает наличие производства, префиксы
   объектов, хронологию по буквам ID или равенство суммы оборотов отгрузке.
   Не меняет исходные операции и финансовые итоги заказа. */
(function (root) {
  'use strict';
  const TYPES = ['procurement', 'production', 'movement', 'stock'];
  const LABELS = { procurement: 'Закупка', production: 'Производство', movement: 'Перемещение', stock: 'Запас (stock)', other: 'Прочие / нераспределённые' };
  const n = v => Number.isFinite(Number(v)) ? Number(v) : 0;
  const sum = (rows, f) => rows.reduce((s, r) => s + n(f(r)), 0);
  const key = (prefix, parts) => prefix + JSON.stringify(parts);

  function steps(ops) {
    const groups = new Map();
    ops.forEach((op, i) => {
      // Один ID может повторяться на разных ресурсах. Затраты складываются,
      // физический объём такой операции не умножается на число ресурсов.
      // Без ID нет оснований считать две строки одной операцией.
      const k = key('STEP:', [op.o, op.p, op.oid || ['row', i], op.type, op.pr, op.pl, op.fr, op.to, op.tm, op.rt]);
      if (!groups.has(k)) groups.set(k, { ...op, key: k, rows: [], v: 0, cost: 0, rc: 0 });
      const step = groups.get(k);
      step.rows.push(op);
      step.v = Math.max(step.v, n(op.v));
      step.cost += n(op.cost);
      step.rc += n(op.rc);
    });
    return [...groups.values()];
  }

  // Только визуальный отбор: тариф/ID без объёма, затрат или потребления — не поток.
  // Финансовые итоги и исходный реестр при этом не пересчитываются.
  const hasActivity = op => [op.v, op.cost, op.rc].some(v => n(v) !== 0);
  const activeSteps = ops => steps(ops).filter(hasActivity);
  function businessTitle(step) {
    if(step.unallocated)return 'Нераспределённая стоимость';
    const action = LABELS[step.type] || step.type || 'Операции';
    const place = step.type === 'movement'
      ? [step.fr || 'Отправитель не указан', step.to || 'Получатель не указан'].join(' → ')
      : step.pl || step.vd || '';
    return [action, step.pr, place].filter(Boolean).join(' · ');
  }

  // Ранги по реальным маршрутам, а не по длине BOM-ID или имени объекта.
  // Циклы и самоперемещения сохраняются; алгоритм всегда завершается.
  function rank(nodes, edges) {
    const adj = new Map(nodes.map(v => [v.key, new Set()]));
    const degree = new Map(nodes.map(v => [v.key, 0]));
    const ranks = new Map(nodes.map(v => [v.key, 0]));
    edges.forEach(e => {
      if (e.from === e.to || adj.get(e.from).has(e.to)) return;
      adj.get(e.from).add(e.to);
      degree.set(e.to, degree.get(e.to) + 1);
    });
    const queue = nodes.filter(v => !degree.get(v.key)).map(v => v.key);
    for (let i = 0; i < queue.length; i++) {
      const u = queue[i];
      adj.get(u).forEach(v => {
        ranks.set(v, Math.max(ranks.get(v), ranks.get(u) + 1));
        degree.set(v, degree.get(v) - 1);
        if (!degree.get(v)) queue.push(v);
      });
    }
    const cyclic = nodes.filter(v => degree.get(v.key) > 0);
    const cycleRank = queue.reduce((m, k) => Math.max(m, ranks.get(k) + 1), 0);
    cyclic.forEach(v => ranks.set(v.key, cycleRank));
    const max = nodes.reduce((m, v) => Math.max(m, ranks.get(v.key)), 0);
    nodes.forEach(v => { v.col = max - ranks.get(v.key); });
    return cyclic.length > 0 || edges.some(e => e.from === e.to);
  }

  function routeLayout(legs) {
    const names = new Set();
    legs.forEach(l => { names.add(l.fr); names.add(l.to); });
    const nodes = [...names].map(loc => ({ key: loc, loc, col: 0 }));
    const cyclic = rank(nodes, legs.map(l => ({ from: l.fr, to: l.to })));
    return { nodes, cyclic };
  }

  function network(ops) {
    const nodes = new Map(), legs = new Map();
    const getSite = (loc, missingKey) => {
      const k = loc ? key('SITE:', [loc]) : key('UNKNOWN:', [missingKey]);
      if (!nodes.has(k)) nodes.set(k, { key: k, loc: loc || '', title: loc || 'Локация не указана', rows: new Set(), local: [], cost: 0, col: 0 });
      return nodes.get(k);
    };
    activeSteps(ops).forEach(step => {
      if (step.type === 'movement') {
        const from = getSite(step.fr, step.key + ':from'), to = getSite(step.to, step.key + ':to');
        step.rows.forEach(r => { from.rows.add(r); to.rows.add(r); });
        const k = key('LEG:', [from.key, to.key, step.pr, step.tm]);
        if (!legs.has(k)) legs.set(k, { key: k, from: from.key, to: to.key, pr: step.pr, tm: step.tm, v: 0, cost: 0, rows: [], steps: [] });
        const leg = legs.get(k);
        leg.v += step.v; leg.cost += step.cost;
        step.rows.forEach(r => leg.rows.push(r)); leg.steps.push(step);
      } else {
        const site = getSite(step.pl || (step.type === 'procurement' ? step.vd : ''), step.key);
        step.rows.forEach(r => site.rows.add(r));
        site.local.push(step); site.cost += step.cost;
      }
    });
    const ns = [...nodes.values()].map(v => ({ ...v, rows: [...v.rows] }));
    const edges = [...legs.values()];
    return { nodes: ns, edges, cyclic: rank(ns, edges) };
  }

  function hierarchy(ops, pct = 0, metric = 'vol', basis = 0) {
    const all = activeSteps(ops), byOid = new Map(), nodes = new Map(), edges = [];
    all.forEach(s => { if (s.oid) { if (!byOid.has(s.oid)) byOid.set(s.oid, []); byOid.get(s.oid).push(s); } });
    all.forEach(s => nodes.set(s.key, { ...s, title: businessTitle(s), group: false }));
    const resolve = oid => {
      const found = byOid.get(oid) || [];
      if (found.length === 1) return found[0].key;
      const k = key('BOM:', [oid]);
      if (!nodes.has(k)) nodes.set(k, { key: k, oid, title: 'Состав цепочки', group: true, rows: [], cost: 0, v: 0 });
      return k;
    };
    all.forEach(s => {
      if (!s.oid) return;
      let child = s.key, parts = s.oid.split('.');
      if (byOid.get(s.oid).length > 1) {
        const parent = resolve(s.oid); edges.push({ from: child, to: parent }); child = parent;
      }
      while (parts.length > 1) {
        parts.pop();
        const parent = resolve(parts.join('.'));
        edges.push({ from: child, to: parent }); child = parent;
      }
    });
    // Все группы — только структура идентификатора, НЕ доказанная поставка.
    const unique = new Map(edges.map(e => [key('', [e.from, e.to]), e]));
    const links = [...unique.values()];
    const groupRows = new Map([...nodes.values()].filter(v => v.group).map(v => [v.key, new Set()]));
    all.forEach(s => {
      if (!s.oid) return;
      const parts = s.oid.split('.');
      while (parts.length) {
        const k = key('BOM:', [parts.join('.')]);
        if (groupRows.has(k)) s.rows.forEach(r => groupRows.get(k).add(r));
        parts.pop();
      }
    });
    groupRows.forEach((rows, k) => {
      const v = nodes.get(k); v.rows = [...rows]; v.cost = sum(v.rows, r => r.cost);
      const materials = [...new Set(v.rows.map(r => r.pr).filter(Boolean))].sort();
      const types = [...new Set(v.rows.map(r => r.type).filter(Boolean))];
      const label = types.length === 1 ? (LABELS[types[0]] || types[0]) : 'Состав цепочки';
      v.title = label + (materials.length ? ' · ' + materials.slice(0, 2).join(', ') + (materials.length > 2 ? ` и ещё ${materials.length - 2}` : '') : ' · материалы не указаны');
    });
    // Сворачиваем только операции одного типа и одного родителя. Их исходные
    // строки остаются доступны по клику; транзитные узлы не удаляются.
    if (pct > 0 && basis > 0) {
      const parents = new Map(links.map(e => [e.from, e.to]));
      const hasChildren = new Set(links.map(e => e.to));
      const micro = new Map();
      all.forEach(s => {
        if (hasChildren.has(s.key) || !parents.has(s.key) || (metric === 'cost' ? Math.abs(s.cost) : Math.abs(s.v)) > basis * pct / 100) return;
        const k = key('MICRO:', [parents.get(s.key), s.type, s.pr]);
        if (!micro.has(k)) micro.set(k, []);
        micro.get(k).push(s);
      });
      micro.forEach((list, k) => {
        if (list.length < 2) return;
        const parent = parents.get(list[0].key), removed = new Set(list.map(s => s.key));
        removed.forEach(k => nodes.delete(k));
        for (let i = links.length - 1; i >= 0; i--) if (removed.has(links[i].from)) links.splice(i, 1);
        nodes.set(k, { key: k, title: `${LABELS[list[0].type] || list[0].type} · ${list[0].pr || 'Материал не указан'} · ${list.length} операций`,
          type: list[0].type, oid: '', group: false, micro: true, rows: list.flatMap(s => s.rows),
          cost: sum(list, s => s.cost), v: sum(list, s => s.v) });
        links.push({ from: k, to: parent });
      });
    }
    const ns = [...nodes.values()];
    rank(ns, links);
    return { nodes: ns, edges: links };
  }

  function costs(ops, order = {}) {
    const financialSum=rows=>rows.every(o=>o.costAllocationVersion)
      ?rows.reduce((s,o)=>s+Math.round(n(o.cost)*100),0)/100:sum(rows,o=>o.cost);
    const byType = TYPES.map(type => ({ type, label: LABELS[type], cost: financialSum(ops.filter(o => o.type === type)) }));
    const detail = financialSum(ops);
    const unknown = detail - sum(byType, o => o.cost);
    if (Math.abs(unknown) > 0.005) byType.push({ type: 'other', label: 'Другие операции', cost: unknown });
    return { byType, detail, total: n(order.cost), residual: n(order.cost) - detail,
      financeGap: n(order.rev) - n(order.cost) - n(order.mar) };
  }

  // Диагностика СЫРЫХ актуальных marking_demand, до abs()/нормализации.
  // Альтернативные суммы — проверяемые гипотезы, не автоматическая подгонка.
  function auditSourceCosts(rows) {
    const present = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
    const val = v => present(v) ? Number(v) : null;
    const rowKey = r => [String(r.update_date_time || ''), String(r.order_operation_id ?? ''), String(r.resource ?? '')];
    const cmp = (a,b) => { const x=rowKey(a),y=rowKey(b);for(let i=0;i<x.length;i++){if(x[i]<y[i])return -1;if(x[i]>y[i])return 1}return 0 };
    let latest = null;
    const variants = new Set(), orderCosts = new Set();
    for(const r of rows){
      if(!latest || cmp(r,latest)>0)latest=r;
      variants.add(JSON.stringify(['revenue','cost_of_demand','total_margin','results_sale','cost_per_unit_order'].map(k=>val(r[k]))));
      orderCosts.add(val(r.cost_of_demand));
    }
    const reported = latest ? val(latest.cost_of_demand) : null;
    const total = reported === null ? null : Math.abs(reported);
    const ops = rows.map(r=>({o:r.order_id,p:r.demand_period,oid:r.order_operation_id,type:String(r.operation_type||'').toLowerCase(),
      pr:r.product,pl:r.location,fr:r.loc_from,to:r.loc_to,tm:r.transport_type,rt:r.bom_num,rs:r.resource,
      v:n(r.order_operation_volume),r:n(r.cost_rate_of_operation),rc:n(r.resource_consumption_operation)}));
    const included = o => TYPES.includes(o.type) && (Math.abs(o.v)>1e-9 || Math.abs(o.rc)>1e-9);
    const price = o => Math.abs(o.r)<=1 ? 0 : Math.abs(o.r)*o.v;
    const detailOps = ops.filter(included).map(o=>({...o,cost:price(o)}));
    const detail = sum(detailOps,o=>o.cost);
    const signedNet = Math.abs(sum(detailOps,o=>Math.abs(o.r)<=1?0:o.r*o.v));
    const multi = steps(detailOps).filter(s=>s.rows.length>1);
    const repeated = multi.filter(s=>s.oid && s.rows.every(r=>r.r===s.rows[0].r && r.v===s.rows[0].v));
    const resourceRepeatEffect = sum(repeated,s=>s.cost-s.rows[0].cost);
    const resourceOnce = detail-resourceRepeatEffect;
    const candidates = [{id:'current',label:'Исходная тарифная оценка: Σ |тариф| × объём',cost:detail},
      {id:'signed',label:'Гипотеза: |Σ тариф × объём| (знаки сохранены)',cost:signedNet},
      {id:'resource-once',label:'Гипотеза: одинаковая ставка шага учтена один раз',cost:resourceOnce}]
      .map(c=>({...c,gap:total===null?null:c.cost-total,matches:total!==null&&Math.abs(c.cost-total)<=1.005}));
    const rev=latest?val(latest.revenue):null,mar=latest?val(latest.total_margin):null;
    return {rows:rows.length,operationRows:detailOps.length,financeVariants:variants.size,orderCosts:[...orderCosts],total,
      financeGap:total===null||rev===null||mar===null?null:rev-total-mar,
      detail,residual:total===null?null:total-detail,candidates,
      missingRateOrVolume:rows.filter(r=>!present(r.cost_rate_of_operation)||!present(r.order_operation_volume)).length,
      negativeRateRows:detailOps.filter(o=>o.r < -1).length,
      excludedCost:sum(ops.filter(o=>!included(o)),price),
      byType:TYPES.map(type=>({type,cost:sum(detailOps.filter(o=>o.type===type),o=>o.cost)})),
      repeatedStepCount:repeated.length,resourceRepeatEffect,
      repeatedSteps:repeated.slice().sort((a,b)=>Math.abs(b.cost)-Math.abs(a.cost)).slice(0,20).map(s=>({
        oid:s.oid,type:s.type,product:s.pr,resources:s.rows.map(r=>r.rs),rows:s.rows.length,rate:s.r,volume:s.v,cost:s.cost})),
      note:'Численное совпадение гипотезы не доказывает её бизнес-корректность. Значения заказа и операций не изменены.'};
  }

  function roles(ops, orders = []) {
    const suppliers = new Set(), plants = new Set(), warehouses = new Set();
    ops.filter(hasActivity).forEach(o => {
      if (o.type === 'procurement') { if (o.vd) suppliers.add(o.vd); if (o.pl) suppliers.add(o.pl); }
      if (o.type === 'production' && o.pl) plants.add(o.pl);
      if (o.type === 'stock' && o.pl) warehouses.add(o.pl);
    });
    return { suppliers, plants, warehouses, demand: new Set(orders.map(o => o.loc).filter(Boolean)) };
  }
  function layer(leg, r) {
    if (r.suppliers.has(leg.fr)) return 'inbound';
    if (r.plants.has(leg.fr) && r.plants.has(leg.to)) return 'interplant';
    // Неизвестное назначение не объявляется дистрибуцией клиентам.
    if (r.demand.has(leg.to)) return 'distrib';
    return 'other';
  }
  // Financial stages form a disjoint partition of source operation costs.
  // Material volumes at different stages are never added into shipment volume.
  function breakdown(ops, order = {}) {
    const defs=[['stock','Запасы и склады'],['transport','Перемещения'],['finished','Производство готовой продукции'],['semi','Производство других материалов / полуфабрикатов'],['supplier','Поставщики / закупка'],['other','Прочие операции']];
    const stepsAll=activeSteps(ops), stages=defs.map(([id,title])=>({id,title,steps:[],cost:0,materials:new Map()}));
    const byId=new Map(stages.map(x=>[x.id,x]));
    for(const step of stepsAll){
      const id=step.type==='stock'?'stock':step.type==='movement'?'transport':step.type==='production'?(!order.prod||!step.pr?'other':step.pr===order.prod?'finished':'semi'):step.type==='procurement'?'supplier':'other';
      const stage=byId.get(id);stage.steps.push(step);stage.cost+=step.cost;
      const name=step.pr||'Материал не указан';stage.materials.set(name,(stage.materials.get(name)||0)+step.v);
    }
    const detail=sum(ops,o=>o.cost), residual=n(order.cost)-detail;
    return {stages:stages.filter(x=>x.steps.length),detail,residual,orderCost:n(order.cost),
      // These are separate reported facts, not an equation or inferred allocation.
      demandFacts:order.prod&&order.loc?{
        incoming:sum(stepsAll.filter(s=>s.type==='movement'&&s.pr===order.prod&&s.to===order.loc),s=>s.v),
        production:sum(stepsAll.filter(s=>s.type==='production'&&s.pr===order.prod&&s.pl===order.loc),s=>s.v),
        procurement:sum(stepsAll.filter(s=>s.type==='procurement'&&s.pr===order.prod&&(s.pl||s.vd)===order.loc),s=>s.v),
        stock:sum(stepsAll.filter(s=>s.type==='stock'&&s.pr===order.prod&&s.pl===order.loc),s=>s.v)
      }:null};
  }
  // Business overview: real movement legs first, conceptual links only to join
  // otherwise disconnected components. Such links are never counted as flow.
  function businessNetwork(ops,order={}) {
    const graph=network(ops),orderKey='ORDER:'+JSON.stringify(order.id??'');
    let nodes=graph.nodes.slice(),edges=graph.edges.map(e=>({...e,inferred:false}));
    // Collapse only terminal transit nodes on the finished-product path to
    // the demand location. Source rows and route facts remain in the registry.
    const finishedSites=new Set(nodes.filter(x=>x.local.some(s=>s.type==='production'&&order.prod&&s.pr===order.prod)).map(x=>x.key));
    const byKey=new Map(nodes.map(x=>[x.key,x]));
    const demand=nodes.find(x=>x.loc&&x.loc===order.loc&&!x.local.length);
    const hidden=new Set();
    if(demand&&finishedSites.size){
      const incoming=new Map(),outgoing=new Map();
      for(const e of edges){if(!incoming.has(e.to))incoming.set(e.to,[]);incoming.get(e.to).push(e);if(!outgoing.has(e.from))outgoing.set(e.from,[]);outgoing.get(e.from).push(e)}
      // Only a terminal corridor exclusively carrying the order product is
      // collapsed. Mixed-material and branching transit nodes remain visible.
      const safe=n=>(incoming.get(n)||[]).every(e=>e.pr===order.prod)&&(outgoing.get(n)||[]).every(e=>e.pr===order.prod&&hidden.has(e.to));
      if(safe(demand.key)){
        const q=[demand.key];hidden.add(demand.key);
        for(let i=0;i<q.length;i++)for(const e of incoming.get(q[i])||[]){const n=byKey.get(e.from);if(n&&!n.local.length&&!hidden.has(n.key)&&safe(n.key)){hidden.add(n.key);q.push(n.key)}}
        // Any observed direct leg to the demand location is mapped onto the
        // order card — including the last shipment from a warehouse (stock)
        // to the client. Restricting this to finished-production sites lost
        // the warehouse→client leg (e.g. W_KA→C011) and replaced it with an
        // inferred production→order link. Other collapsed paths get a
        // separately labelled inferred relationship.
        edges=edges.filter(e=>!hidden.has(e.from)).flatMap(e=>hidden.has(e.to)?(e.to===demand.key?[{...e,to:orderKey,orderDestination:true}]:[]):[e]);
        nodes=nodes.filter(n=>!hidden.has(n.key));
      }
    }
    const root={key:orderKey,title:order.prod||'Заказ',loc:'',role:'Заказ',stage:'client',classicLevel:0,rows:[],local:[],v:n(order.sal),cost:n(order.cost),metric:n(order.sal).toLocaleString('ru-RU',{maximumFractionDigits:2})+' т',details:['Клиент: '+(order.cl||'не указан'),'Отгрузка: '+n(order.sal)+' т','Себестоимость заказа: '+n(order.cost)+' ₽']};
    const stage=site=>site.local.some(s=>s.type==='production'&&order.prod&&s.pr===order.prod)?1:site.local.some(s=>s.type==='production')?2:site.local.some(s=>s.type==='procurement')?3:site.local.some(s=>s.type==='stock')?0:site.loc===order.loc?1:2;
    nodes.forEach(site=>{site.classicLevel=stage(site)});
    const all=[root,...nodes],parent=new Map(all.map(x=>[x.key,x.key]));
    const find=k=>{let v=k;while(parent.get(v)!==v)v=parent.get(v);while(parent.get(k)!==k){const p=parent.get(k);parent.set(k,v);k=p}return v};
    const join=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent.set(a,b)};
    edges.forEach(e=>join(e.from,e.to));
    const add=(from,to,reason)=>{const key='INFERRED:'+JSON.stringify([from.key,to.key]);edges.push({key,from:from.key,to:to.key,inferred:true,v:0,cost:0,rows:[],label:'Предположительная связь',title:from.title+' → '+to.title,details:['Предположительная бизнес-связь: '+reason,'Не подтверждает физическое перемещение, объём или расход компонентов.']});join(from.key,to.key)};
    const visibleDemand=nodes.find(x=>x.loc&&order.loc&&x.loc===order.loc);
    const finished=nodes.filter(x=>x.local.some(s=>s.type==='production'&&order.prod&&s.pr===order.prod));
    const directToOrder=new Set(edges.filter(e=>e.to===root.key&&!e.inferred).map(e=>e.from));
    // A finished site whose output already reaches the order through a real
    // chain (e.g. production → warehouse → client) must not get a second,
    // misleading "production ships to order" link.
    const reachesOrder=from=>{const seen=new Set([from]),q=[from];while(q.length){const k=q.shift();if(k===root.key)return true;for(const e of edges)if(!e.inferred&&e.from===k&&!seen.has(e.to)){seen.add(e.to);q.push(e.to)}}return false};
    if(finished.length){for(const site of finished){if(directToOrder.has(site.key)||reachesOrder(site.key))continue;add(site,root,'выпуск продукта заказа; распределение отгрузки не подтверждено');const edge=edges[edges.length-1];edge.v=sum(site.local.filter(s=>s.type==='production'&&s.pr===order.prod),s=>s.v);edge.details.push('Выпуск продукта: '+edge.v+' т. Это не доказательство отгрузки с завода.')}}
    else if(visibleDemand)add(visibleDemand,root,'локация спроса и заказ');
    const candidates=finished.length?finished:nodes.filter(x=>x.local.some(s=>s.type==='procurement'&&order.prod&&s.pr===order.prod));
    const steps=candidates.flatMap(x=>x.local.filter(s=>s.pr===order.prod&&(s.type==='production'||s.type==='procurement')));
    const total=sum(steps,s=>s.v),expected=n(order.sal);
    if(steps.length&&expected>0&&Math.abs(total-expected)/expected>0.05+1e-12){root.warning={expected,observed:total,percent:Math.abs(total-expected)/expected*100};root.details.push('Выпуск / закупка продукта: '+total+' т; отгрузка: '+expected+' т. Расхождение более 5%; это не материальный баланс.');}
    // Index attached components by operation-ID prefixes, avoiding a quadratic
    // scan on large versions. Matching is suggestive, never proof of a recipe.
    const components=new Map();for(const site of nodes){const k=find(site.key);if(!components.has(k))components.set(k,[]);components.get(k).push(site)}
    const rootComponent=find(root.key),prefixIndex=new Map(),byLevel=new Map();
    const eachPrefix=(site,fn)=>{for(const r of site.rows){const parts=String(r.oid||'').split('.');if(!parts[0])continue;for(let i=1;i<=parts.length;i++)fn(parts.slice(0,i).join('.'),i)}};
    const remember=site=>{if(!byLevel.has(site.classicLevel))byLevel.set(site.classicLevel,site);eachPrefix(site,p=>{if(!prefixIndex.has(p))prefixIndex.set(p,site)})};
    (components.get(rootComponent)||[]).forEach(remember);
    const remaining=[...components].filter(([k])=>k!==rootComponent).map(([,v])=>v).sort((a,b)=>a.reduce((m,x)=>Math.min(m,x.classicLevel),3)-b.reduce((m,x)=>Math.min(m,x.classicLevel),3));
    for(const component of remaining){
      let source=component[0],target=null,matchDepth=0;
      for(const site of component)eachPrefix(site,(prefix,depth)=>{if(depth>matchDepth&&prefixIndex.has(prefix)){matchDepth=depth;source=site;target=prefixIndex.get(prefix)}});
      if(!target){const level=source.classicLevel;target=byLevel.get(level-1)||byLevel.get(level)||byLevel.get(1)||byLevel.get(2)||byLevel.get(3)}
      add(source,target||root,matchDepth?'общий префикс ID операций':target?'группировка по ролям заказа':'операция относится к заказу');
      component.forEach(remember);
    }
    // Comparable movements must describe the same material; do not compare
    // inputs with finished output or imply that turnover is inventory balance.
    const ins=new Map(),outs=new Map();for(const e of graph.edges){if(!e.pr)continue;const ki=JSON.stringify([e.to,e.pr]),ko=JSON.stringify([e.from,e.pr]);ins.set(ki,(ins.get(ki)||0)+e.v);outs.set(ko,(outs.get(ko)||0)+e.v)}
    for(const site of nodes){const producedByProduct=new Map();for(const step of site.local)if(step.type==='production'&&step.pr)producedByProduct.set(step.pr,(producedByProduct.get(step.pr)||0)+n(step.v));
      for(const pr of new Set(site.rows.map(r=>r.pr).filter(Boolean))){
      const k=JSON.stringify([site.key,pr]),incoming=ins.get(k)||0,outgoing=outs.get(k)||0;
      const produced=producedByProduct.get(pr)||0;
      // Compare outgoing turnover with known incoming and production of the same
      // product. No comparison if there is no outgoing or no comparable source.
      const a=incoming+produced,b=outgoing;
      if(a>0&&b>0&&Math.abs(a-b)/a>0.05+1e-12){site.warning={expected:a,observed:b,percent:Math.abs(a-b)/a*100,material:pr,basis:'входящие перемещения + выпуск / исходящие перемещения'};break}
    }}
    return {nodes:all,edges};
  }
  function pareto80(items) {
    const sorted=items.filter(x=>n(x.value)>0).slice().sort((a,b)=>n(b.value)-n(a.value));
    const total=sum(sorted,x=>x.value);let cumulative=0;const selected=[];
    for(const item of sorted){if(selected.length>=10||cumulative>=total*.8)break;selected.push(item);cumulative+=n(item.value)}
    return {items:selected,total,cumulative,share:total?cumulative/total:0};
  }
  root.InplanChain = { TYPES, LABELS, steps, hasActivity, activeSteps, businessTitle, network, routeLayout, hierarchy, costs, auditSourceCosts, roles, layer, breakdown, businessNetwork, pareto80 };
})(typeof globalThis !== 'undefined' ? globalThis : window);
