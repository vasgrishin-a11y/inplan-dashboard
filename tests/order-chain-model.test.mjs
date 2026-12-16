import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../assets/inplan-chain.js';
const C = globalThis.InplanChain;

import { fixture4073 } from './fixtures/order-4073.mjs';

const move = (fr,to,extra={}) => ({o:1,p:0,type:'movement',pr:'X',fr,to,tm:'Truck',v:10,cost:100,...extra});

test('4073: три реальных объекта, два плеча, все шесть строк и затраты без производства', () => {
  const graph=C.network(fixture4073);
  assert.deepEqual(graph.nodes.map(n=>n.loc).sort(), ['LI_FS_66413','LI_OT_Ekat','LI_PR1_PNOC']);
  assert.equal(graph.edges.length,2);
  const truck=graph.edges.find(e=>e.tm==='Truck');
  assert.equal(truck.v,210); assert.equal(truck.cost,99750); assert.equal(truck.rows.length,2);
  const rail=graph.edges.find(e=>e.tm==='Rail');
  assert.equal(rail.cost,488040);
  assert.equal(graph.nodes.reduce((s,n)=>s+n.cost,0)+graph.edges.reduce((s,e)=>s+e.cost,0),587790);
  const all=new Set(graph.nodes.flatMap(n=>n.rows));
  assert.equal(all.size,6);
  assert.ok(graph.nodes.find(n=>n.loc==='LI_OT_Ekat').local.some(s=>s.type==='stock'&&s.v===202));
  assert.ok(graph.nodes.find(n=>n.loc==='LI_FS_66413').local.some(s=>s.type==='stock'&&s.v===8));
  assert.equal(graph.cyclic,false);
});

test('каждый тип операций работает сам по себе, включая нулевые затраты и пустые выборки', () => {
  for (const type of C.TYPES) {
    const ops=fixture4073.filter(r=>r.type===type),graph=C.network(ops);
    assert.equal(new Set(graph.nodes.flatMap(n=>n.rows)).size,ops.length);
    assert.equal(graph.nodes.length===0,ops.length===0);
  }
  assert.deepEqual(C.network([]),{nodes:[],edges:[],cyclic:false});
});

test('прямой путь не удаляется при наличии обходного; транспорт и материал не смешиваются', () => {
  const graph=C.network([move('A','B'),move('B','C'),move('A','C'),move('A','C',{tm:'Rail'}),move('A','C',{pr:'Y'})]);
  assert.equal(graph.edges.length,5);
  assert.equal(graph.edges.reduce((s,e)=>s+e.v,0),50);
});

test('циклы, самоперемещения и неполные маршруты не теряются и не зависают', () => {
  const graph=C.network([move('A','B'),move('B','A'),move('A','A'),move('A',''),move('','B')]);
  assert.equal(graph.edges.length,5); assert.equal(graph.cyclic,true);
  assert.equal(graph.nodes.filter(n=>!n.loc).length,2,'неизвестные концы не сшиваются в фиктивный хаб');
  assert.ok(graph.nodes.every(n=>Number.isFinite(n.col)&&n.col<graph.nodes.length));
});

test('мультиресурсная операция: строки и затраты сохранены, объём не удвоен', () => {
  const ops=[{...move('',''),oid:'A.2.B',type:'production',pl:'Site_with_under_scores',rs:'R1',v:20,cost:200},
    {...move('',''),oid:'A.2.B',type:'production',pl:'Site_with_under_scores',rs:'R2',v:20,cost:300}];
  const steps=C.steps(ops);
  assert.equal(steps.length,1); assert.equal(steps[0].v,20);assert.equal(steps[0].cost,500);assert.equal(steps[0].rows.length,2);
  const tree=C.hierarchy(ops);
  assert.equal(tree.nodes.filter(n=>!n.group).length,1);
  assert.equal(tree.nodes.find(n=>!n.group).cost,500);
  assert.ok(tree.edges.length>0);
});

test('одинаковые ID разных операций/материалов не затираются; строки без ID не объединяются', () => {
  const ops=[move('A','B',{oid:'A.1'}),move('A','B',{oid:'A.1',pr:'Y'}),
    {...move('',''),oid:'A.1',type:'stock',pl:'B'},move('A','B'),move('A','B')];
  assert.equal(C.steps(ops).length,5);
  const tree=C.hierarchy(ops);
  assert.equal(tree.nodes.filter(n=>!n.group).length,5);
  assert.equal(new Set(tree.nodes.filter(n=>!n.group).flatMap(n=>n.rows)).size,5);
});

test('BOM при одинаковом dp=3 восстанавливает только структуру ID, не выдумывает маршрут или полную стоимость у каждого листа', () => {
  const tree=C.hierarchy(fixture4073);
  assert.equal(tree.nodes.filter(n=>!n.group).length,6);
  assert.ok(tree.nodes.filter(n=>n.group).some(n=>n.oid==='A.2'));
  assert.ok(tree.edges.length>=6);
  assert.equal(tree.nodes.filter(n=>!n.group).reduce((s,n)=>s+n.cost,0),587790);
  assert.ok(new Set(tree.nodes.map(n=>n.col)).size>1);
});

test('сворачивание мелких BOM-операций не смешивает типы/материалы и не теряет исходные строки', () => {
  const ops=[move('X','Y',{oid:'A.1.B',cost:0,v:1}),move('X','Y',{oid:'A.1.C',cost:0,v:1}),
    {...move('',''),oid:'A.1.D',type:'stock',pl:'Y',v:1,cost:0}];
  const tree=C.hierarchy(ops,5,'vol',100);
  const real=tree.nodes.filter(n=>!n.group);
  assert.equal(real.length,2);assert.ok(real.some(n=>n.micro&&n.type==='movement'));
  assert.equal(new Set(real.flatMap(n=>n.rows)).size,3);
  assert.equal(real.reduce((s,n)=>s+n.v,0),3);
});

test('сверка финансов: нули остаются нулями, положительный и отрицательный остаток показаны отдельно', () => {
  for (const residual of [0,100,-100]) {
    const order={cost:587790+residual,rev:700000,mar:112210-residual};
    const costs=C.costs(fixture4073,order);
    assert.equal(costs.detail,587790);assert.equal(costs.residual,residual);assert.equal(costs.financeGap,0);
    assert.equal(costs.byType.find(c=>c.type==='production').cost,0);
    assert.equal(costs.byType.find(c=>c.type==='procurement').cost,0);
  }
  assert.equal(C.costs([],{cost:20,rev:50,mar:25}).financeGap,5);
});

test('роли определяются фактами, а не префиксами; межскладское плечо не объявляется производством', () => {
  const roles=C.roles(fixture4073,[{loc:'LI_FS_66413'}]);
  assert.equal(C.layer({fr:'LI_PR1_PNOC',to:'LI_OT_Ekat'},roles),'inbound');
  assert.equal(C.layer({fr:'LI_OT_Ekat',to:'LI_FS_66413'},roles),'distrib');
  assert.equal(C.layer({fr:'Plant_fake',to:'WH_fake'},roles),'other');
  assert.equal(roles.plants.size,0);
});

test('ранжирование большой сети не требует копирования строк операций/ресурсов', () => {
  const legs=Array.from({length:100000},(_,i)=>({fr:'S'+(i%500),to:'D'+(i%300)}));
  const graph=C.routeLayout(legs);
  assert.equal(graph.nodes.length,800);
  assert.equal(graph.cyclic,false);
  assert.ok(graph.nodes.every(n=>n.col===0||n.col===1));
});

test('нулевые операции не создают объекты/плечи/BOM, но бесплатные потоки, затраты и часы сохранены',()=>{
  const empty=move('Empty A','Empty B',{oid:'Z.1',v:0,cost:0,r:500});
  assert.equal(C.network([empty]).nodes.length,0);
  assert.equal(C.hierarchy([empty]).nodes.length,0);
  const free=move('A','B',{oid:'F',v:10,cost:0});
  const charge=move('C','D',{oid:'C',v:0,cost:-10});
  const hours={...move('',''),oid:'H',type:'production',pl:'Factory',v:0,cost:0,rc:3};
  assert.equal(C.activeSteps([empty,free,charge,hours]).length,3);
  assert.equal(C.network([free,charge,hours]).edges.length,2);
  assert.equal(C.network([hours]).nodes.length,1);
  assert.equal(C.costs([empty,free,charge,hours],{cost:-10}).residual,0);
});

test('группы BOM названы по бизнес-составу, технический ID остаётся идентификатором',()=>{
  const tree=C.hierarchy(fixture4073);
  assert.ok(tree.nodes.filter(n=>n.group).length>0);
  for(const n of tree.nodes){
    assert.doesNotMatch(n.title,/Ветка |Без ID/);
    assert.ok(n.title.includes('LI_DF'));
    if(n.group)assert.ok(n.oid);
  }
  assert.ok(tree.nodes.some(n=>!n.group&&n.title.includes('Перемещение')));
});

test('эшелоны: себестоимость делится без повторного учёта; разные материалы не суммируются в отгрузку',()=>{
 const data=[{o:1,p:0,oid:'p',type:'procurement',pr:'сырьё',pl:'S',v:12,cost:120},{o:1,p:0,oid:'s',type:'production',pr:'полуфабрикат',pl:'F',v:11,cost:50},{o:1,p:0,oid:'f',type:'production',pr:'готовый',pl:'F',v:10,cost:80},{o:1,p:0,oid:'m',type:'movement',pr:'готовый',fr:'F',to:'W',v:10,cost:30},{o:1,p:0,oid:'st',type:'stock',pr:'готовый',pl:'W',v:10,cost:20}];
 const b=C.breakdown(data,{prod:'готовый',loc:'W',dem:10,sal:10,cost:310});
 assert.equal(b.stages.length,5);assert.equal(b.stages.reduce((s,x)=>s+x.cost,0),300);assert.equal(b.residual,10);
 assert.equal(b.stages.find(s=>s.id==='finished').steps.length,1);assert.equal(b.stages.find(s=>s.id==='semi').steps.length,1);
 assert.equal(b.demandFacts.incoming,10);assert.equal(b.demandFacts.stock,10);
 assert.ok(!('balance' in b.demandFacts));
});

test('эшелоны: мультиресурсный шаг, нулевой тариф и отрицательная корректировка',()=>{
 const a={o:1,p:0,oid:'x',type:'movement',fr:'A',to:'B',pr:'P',v:5,cost:20};
 const b=C.breakdown([a,{...a,cost:-3}, {...a,oid:'y',v:2,cost:0}],{prod:'P',loc:'B',cost:17});
 assert.equal(b.stages[0].steps.length,2);assert.equal(b.stages[0].cost,17);assert.equal(b.demandFacts.incoming,7);assert.equal(b.residual,0);
});

test('бизнес-цепочка соединяет компоненты, отделяет предположения от реальных маршрутов',()=>{
 const ops=[{o:1,p:0,type:'production',oid:'A.1',pl:'P1',pr:'F',v:40,cost:20},{o:1,p:0,type:'production',oid:'A.2',pl:'P2',pr:'F',v:60,cost:30},{o:1,p:0,type:'procurement',oid:'B.1',pl:'V',pr:'S',v:100,cost:10},move('P1','D',{oid:'C',pr:'F',v:40})];
 const m=C.businessNetwork(ops,{id:1,prod:'F',loc:'D',sal:100,cost:160});const root=m.nodes.find(n=>n.key.startsWith('ORDER:'));
 assert.equal(root.warning,undefined);assert.equal(m.edges.filter(e=>!e.inferred).length,1);
 const outputs=m.edges.filter(e=>e.to===root.key&&e.v>0);assert.deepEqual(outputs.map(e=>e.v).sort((a,b)=>a-b),[40,60]);
 assert.ok(m.edges.filter(e=>e.inferred).every(e=>e.details.join(' ').toLowerCase().includes('не подтверждает')));
 const adjacent=new Map(m.nodes.map(n=>[n.key,[]]));m.edges.forEach(e=>{adjacent.get(e.from).push(e.to);adjacent.get(e.to).push(e.from)});
 const seen=new Set([root.key]),q=[root.key];for(let i=0;i<q.length;i++)for(const k of adjacent.get(q[i]))if(!seen.has(k)){seen.add(k);q.push(k)}
 assert.equal(seen.size,m.nodes.length);
 const bad=C.businessNetwork(ops,{id:1,prod:'F',sal:90});assert.ok(bad.nodes.find(n=>n.key.startsWith('ORDER:')).warning.percent>5);
 const exact=C.businessNetwork(ops,{id:1,prod:'F',sal:100/1.05});assert.equal(exact.nodes.find(n=>n.key.startsWith('ORDER:')).warning,undefined);
});

test('Парето — минимум позиций до 80%, максимум 10, без отрицательных значений',()=>{
 assert.equal(C.pareto80([60,25,15].map((value,i)=>({name:String(i),value}))).items.length,2);
 const r=C.pareto80(Array.from({length:20},(_,i)=>({name:String(i),value:1})));assert.equal(r.items.length,10);assert.equal(r.share,.5);
 assert.equal(C.pareto80([{value:0},{value:-2}]).items.length,0);
});

test('расхождение на объекте сравнивается по одному материалу и только выше пяти процентов',()=>{
 const ops=[move('A','B',{v:100,pr:'M'}),move('B','C',{v:95,pr:'M'}),move('B','D',{v:1000,pr:'OTHER'})];
 let m=C.businessNetwork(ops,{id:1});assert.equal(m.nodes.find(n=>n.loc==='B').warning,undefined);
 ops[1].v=94;m=C.businessNetwork(ops,{id:1});assert.equal(m.nodes.find(n=>n.loc==='B').warning.percent,6);
});

test('выпуск и выход одного материала сравниваются локально, без предупреждений при отсутствии выхода',()=>{
 const produce={o:1,p:0,type:'production',oid:'P',pl:'A',pr:'M',v:100,cost:1};
 let model=C.businessNetwork([produce,move('A','B',{v:94,pr:'M'})],{id:1,prod:'M',sal:100});
 const a=model.nodes.find(n=>n.loc==='A');assert.equal(a.warning.percent,6);assert.match(a.warning.basis,/выпуск/);
 model=C.businessNetwork([produce],{id:1,prod:'M',sal:100});assert.equal(model.nodes.find(n=>n.loc==='A').warning,undefined);
});

test('терминальный транзит сворачивается, но ветвящиеся и смешанные маршруты не удаляются',()=>{
 const prod={o:1,p:0,type:'production',oid:'P',pl:'Factory',pr:'F',v:100,cost:1};
 const ord={id:1,prod:'F',loc:'Demand',sal:100};
 const transit=[move('Factory','Dispatch',{oid:'T1',pr:'F',v:100}),move('Dispatch','Demand',{oid:'T2',pr:'F',v:100})];
 let m=C.businessNetwork([prod,...transit],ord);assert.ok(!m.nodes.some(n=>['Dispatch','Demand'].includes(n.loc)));
 assert.equal(m.edges.filter(e=>e.inferred&&e.to.startsWith('ORDER:')).length,1);assert.equal(transit.length,2);
 m=C.businessNetwork([prod,...transit,move('Dispatch','Other',{oid:'T3',pr:'X'})],ord);
 assert.ok(m.nodes.some(n=>n.loc==='Dispatch'));assert.ok(m.edges.some(e=>e.pr==='X'));
 const direct=C.businessNetwork([prod,move('Factory','Demand',{oid:'D',pr:'F',v:100})],ord);
 assert.ok(direct.edges.some(e=>e.orderDestination&&!e.inferred&&e.v===100));
});

// Заказ №576: склад со складским остатком на пути ГП → клиент. Ранее
// терминальный транзит сворачивался только при пустых локальных операциях,
// поэтому плечо W_KA→C011 терялось, а вместо него рисовалась
// предположительная связь «производство → заказ».
 test('складская отгрузка последней милью привязывается к заказу, а не к производству',()=>{
 const prod={o:576,p:0,type:'production',oid:'P',pl:'UR',pr:'FSF',v:3385,cost:1};
 const ord={id:576,prod:'FSF',loc:'C011',sal:3385,cost:118899922.89,cl:'DIST-FSF'};
 const ops=[prod,
   move('UR','W_KA',{o:576,oid:'M',pr:'FSF',v:3385,tm:'RAIL'}),
   {...move('',''),o:576,oid:'S',type:'stock',pl:'W_KA',pr:'FSF',v:34.85,cost:1},
   move('W_KA','C011',{o:576,oid:'A',pr:'FSF',v:3385,tm:'TRUCK'})];
 const m=C.businessNetwork(ops,ord);
 const warehouse=m.nodes.find(n=>n.loc==='W_KA');
 assert.ok(warehouse,'склад остаётся видимым');
 assert.equal(warehouse.classicLevel,0,'склад — эшелон «Заказ и склад», а не «Полуфабрикаты»');
 assert.ok(!m.nodes.some(n=>n.loc==='C011'),'терминальный транзит к локации спроса свёрнут');
 const shipped=m.edges.find(e=>e.orderDestination);
 assert.ok(shipped,'последняя отгрузка привязана к карточке заказа');
 assert.equal(shipped.from,warehouse.key);
 assert.equal(shipped.to,'ORDER:576');
 assert.equal(shipped.inferred,false);
 assert.equal(shipped.v,3385);
 const rootLinks=m.edges.filter(e=>e.to==='ORDER:576');
 assert.equal(rootLinks.length,1,'ровно одна связь к заказу');
 assert.ok(!rootLinks.some(e=>e.inferred&&e.from.startsWith('SITE:')),'производство не выдаёт отгрузку: связь склад→заказ реальная');
 const factory=m.nodes.find(n=>n.loc==='UR');
 assert.equal(factory.classicLevel,1);
});
