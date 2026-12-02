/* Общая операционная модель. Не предполагает наличие производства, префиксы
   объектов, хронологию по буквам ID или равенство суммы оборотов отгрузке.
   Не меняет исходные операции и финансовые итоги заказа. */
(function (root) {
  'use strict';
  const TYPES = ['procurement', 'production', 'movement', 'stock'];
  const LABELS = { procurement: 'Закупка', production: 'Производство', movement: 'Перемещение', stock: 'Запас (stock)' };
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
    const byType = TYPES.map(type => ({ type, label: LABELS[type], cost: sum(ops.filter(o => o.type === type), o => o.cost) }));
    const detail = sum(ops, o => o.cost);
    const unknown = detail - sum(byType, o => o.cost);
    if (Math.abs(unknown) > 0.005) byType.push({ type: 'other', label: 'Другие операции', cost: unknown });
    return { byType, detail, total: n(order.cost), residual: n(order.cost) - detail,
      financeGap: n(order.rev) - n(order.cost) - n(order.mar) };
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
  root.InplanChain = { TYPES, LABELS, steps, hasActivity, activeSteps, businessTitle, network, routeLayout, hierarchy, costs, roles, layer, breakdown };
})(typeof globalThis !== 'undefined' ? globalThis : window);
