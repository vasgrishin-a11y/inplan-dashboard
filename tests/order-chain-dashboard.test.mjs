import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jsdomPkg from 'jsdom';
import { fixture4073 } from './fixtures/order-4073.mjs';
const { JSDOM, VirtualConsole, requestInterceptor } = jsdomPkg;
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const BASE='http://localhost:8080';
const local=requestInterceptor(request=>{
  const url=new URL(request.url),file=path.join(ROOT,url.pathname);
  if(url.origin===BASE&&fs.existsSync(file)&&fs.statSync(file).isFile())
    return new Response(fs.readFileSync(file),{headers:{'Content-Type':file.endsWith('.js')?'application/javascript':'text/html'}});
  return new Response('',{headers:{'Content-Type':'text/css'}});
});
async function app(t){
  const errors=[],vc=new VirtualConsole();
  vc.on('jsdomError',e=>errors.push(String(e.message||e)));
  const dom=new JSDOM(fs.readFileSync(path.join(ROOT,'index.html'),'utf8'),{
    url:BASE+'/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,
    resources:{interceptors:[local]},beforeParse(w){
      Object.defineProperty(w.HTMLCanvasElement.prototype,'clientWidth',{configurable:true,get(){return 1240}});
      w.HTMLCanvasElement.prototype.getContext=function(){
        if(this.__ctx)return this.__ctx;
        const texts=[],state={},base={canvas:this,texts,
          fillText:t=>texts.push(String(t)),measureText:t=>({width:String(t).length*6.2}),getLineDash:()=>[],
          createLinearGradient:()=>({addColorStop(){}}),isPointInPath:()=>false};
        this.__ctx=new Proxy(base,{get:(o,k)=>k in o?o[k]:k in state?state[k]:()=>{},set:(o,k,v)=>(state[k]=v,true)});
        return this.__ctx;
      };
    }
  });
  t.after(()=>dom.window.close());
  await new Promise(r=>dom.window.addEventListener('load',r));
  await new Promise(r=>setTimeout(r,150));
  const w=dom.window,d=w.document,ev=s=>w.eval(s),tick=()=>new Promise(r=>setTimeout(r,35));
  const type={procurement:'pc',movement:'mv',stock:'st',production:'pd'};
  const ops=fixture4073.map(o=>({...o,t:type[o.type]}));
  ev(`clearF(); DS=build(${JSON.stringify({name:'Регрессия 4073 (реконструкция)',orders:[{id:4073,p:0,d:'',prod:'LI_DF',loc:'LI_FS_66413',cl:'Тестовый клиент',dem:210,sal:210,unm:0,cost:587790,rev:700000,mar:112210,price:700000/210,cpt:587790/210,mpt:112210/210,pr:1}],ops})}); SELECTED_ORDER_ID=4073;`);
  return {w,d,ev,tick,errors,async go(tab){ev(`go(${JSON.stringify(tab)})`);await tick()},async click(id){d.getElementById(id).click();await tick()},json(code){return JSON.parse(ev(`JSON.stringify(${code})`))}};
}

test('4073: фактические маршруты интерактивны и связаны с реестром',async t=>{
  const a=await app(t);await a.go('tree');const model=a.json('treeGraphModel(DS.ops,DS.orders[0])');
  assert.equal(model.nodes.length,3);assert.equal(model.edges.length,2);
  const host=a.d.getElementById('chainInteractiveGraph');assert.equal(host.querySelectorAll('[data-gv-node]').length,3);
  const site=[...host.querySelectorAll('[data-gv-node]')].find(n=>n.textContent.includes('LI_OT_Ekat'));site.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
  assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,4);await a.click('treeResetFocus');
  const edge=[...a.d.querySelectorAll('#chainInteractiveGraph [data-gv-edge]')].find(n=>n.textContent.includes('Truck'));edge.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
  assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,2);assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('все режимы цепочки и фильтры доходят до отрисовки',async t=>{
  const a=await app(t);await a.go('tree');
  for(const id of ['fltOpMv','fltOpSt','fltOpPc','fltOpPd','fltOpAll']){await a.click(id);assert.ok(a.d.querySelector('#chainInteractiveGraph svg'),id)}
  for(const id of ['vmSwim','vmBOM','vmWf','vmProdRes','vmLogRes','vmStages']){await a.click(id);
    if(id==='vmSwim')assert.ok(a.d.querySelector('#interactiveLanes .object-lane'));
    else if(id==='vmBOM'||id==='vmStages')assert.ok(a.d.querySelector('#chainInteractiveGraph svg'));
    else assert.equal(typeof a.d.getElementById('treeCanvas').onmousemove,'function',id);
  }
  await a.click('vmSwim');await a.click('treeUnitCost');assert.ok(a.d.querySelector('.chain-cost-summary').textContent.includes('587'));
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('весь дашборд открывается на закупочно-логистическом заказе, нулевые закупки и stock показывают объём',async t=>{
  const a=await app(t);
  for(const tab of ['ov','dm','tree','lg','pd','caps','pc','st','vs','dq']){
    await a.go(tab);
    assert.doesNotMatch(a.d.getElementById('main').textContent,/Ошибка отрисовки блока|NaN|Infinity/,tab);
    if(tab==='lg'){
      assert.equal(a.ev('LG_FLOW_LAYER'),'all');
      const tips=a.d.getElementById('l3')._h.map(h=>h.html).join(' ');
      for(const loc of ['LI_PR1_PNOC','LI_OT_Ekat','LI_FS_66413'])assert.ok(tips.includes(loc),loc);
      assert.ok(!a.d.getElementById('l3').getContext('2d').texts.some(s=>s.includes('Финишный прокат')));
      await a.click('lgLayerInbound');assert.equal(a.ev('LG_FLOW_LAYER'),'inbound');
      await a.click('lgLayerAll');
    }
    if(tab==='pc'){
      assert.match(a.d.getElementById('main').textContent,/Источники закупки по объёму/);
      assert.equal(typeof a.d.getElementById('c1').onmousemove,'function');
      assert.ok(a.d.getElementById('c2')._h.some(h=>h.html.includes('210')));
    }
    if(tab==='st'){
      assert.match(a.d.getElementById('main').textContent,/Число шагов не означает длительность/);
      assert.doesNotMatch(a.d.getElementById('main').textContent,/P11|P12|периодов подряд|Максимальное пролёживание/);
      assert.ok(a.d.getElementById('s1')._h.some(h=>h.html.includes('202')));
    }
  }
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('водопад без вымышленных переделов и стоимости, сверка финансов явная, отрицательная маржа поддержана',async t=>{
  const a=await app(t);await a.go('tree');
  a.ev('DS.orders[0].cost+=100;DS.orders[0].mar=-200;DS.orders[0].rev=50;');
  await a.click('vmWf');
  const texts=a.d.getElementById('treeCanvas').getContext('2d').texts;
  assert.ok(!texts.includes('Полуфабрикаты'));
  assert.ok(!texts.includes('Выпуск продукции'));
  assert.ok(texts.includes('Нераспределено'));assert.ok(texts.includes('Сверка итогов'));
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('неизвестный лимит не означает 20% загрузки или «маршрут открыт», два Truck шага дают 210 т',async t=>{
  const a=await app(t);await a.go('tree');await a.click('vmLogRes');
  const nodes=a.json('chainNodesFor(DS.ops,DS.orders[0],true).nodes');
  assert.ok(nodes.every(n=>!n.hasExplicitLimit&&n.util===0));
  assert.equal(nodes.find(n=>n.title==='LI_OT_Ekat → LI_FS_66413').load,210);
  const texts=a.d.getElementById('treeCanvas').getContext('2d').texts;
  assert.ok(texts.some(s=>s.includes('нет лимита')));assert.ok(!texts.includes('✓ ОК'));
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('сводные финансы и сравнение версий не требуют production; склады не считаются заводами',async t=>{
  const a=await app(t);
  const snapshot=a.json('snap(DS)');
  assert.equal(snapshot.rev,700000);assert.equal(snapshot.cost,587790);assert.equal(snapshot.mar,112210);
  assert.equal(snapshot.sal,210);assert.equal(snapshot.pd,0);assert.equal(snapshot.pc,0);assert.equal(snapshot.st,0);assert.equal(snapshot.mv,587790);
  assert.equal(snapshot.plants,0);assert.equal(snapshot.vendors,1);
  for(const tab of ['ov','dm']){
    await a.go(tab);
    const amounts=a.json('(function(){const B=covBasis(fOrders());return {rev:B.rev,cost:B.cost,mar:B.mar,sal:B.sal}})()');
    assert.deepEqual(amounts,{rev:700000,cost:587790,mar:112210,sal:210});
  }
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('мультиресурсное производство: объём не удваивается, складские лимиты не попадают в цеховую загрузку',async t=>{
  const a=await app(t);
  a.ev(`DS.ops=[1,2].map(i=>({...DS.ops[0],oid:'A.1',t:'pd',type:'production',pr:'LI_DF',pl:'Factory_A_B',rs:'R'+i,v:20,cost:i*100}));
    DS.capacity=[{rs:'Warehouse_1',rsName:'Склад',cat:'warehouse',p:0,avail:1,load:2,util:2,isBottleneck:true}];DS.hasCap=true;`);
  await a.go('pd');
  const card=[...a.d.querySelectorAll('.kpi')].find(c=>c.querySelector('.t')?.textContent==='Объём операций');
  assert.equal(card.querySelector('.v').textContent,'20 т');
  const capacity=[...a.d.querySelectorAll('.kpi')].find(c=>c.querySelector('.t')?.textContent==='Средняя загрузка мощностей');
  assert.equal(capacity.querySelector('.v').textContent,'Базовый режим');
  assert.equal(a.json('snap(DS)').plants,1);
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('ограничение на выбранном объекте ведёт в мощности логистики',async t=>{
 const a=await app(t);a.ev(`DS.capacity=[{rs:'TRUCK_LIMIT',rsName:'Лимит Truck',cat:'route',p:0,avail:0,load:210,free:0,util:1,isBlocked:true,isBottleneck:true,locFr:'LI_OT_Ekat',locTo:'LI_FS_66413',locFrList:['LI_OT_Ekat'],locToList:['LI_FS_66413'],prodList:['LI_DF'],unit:'т'}];DS.hasCap=true;`);
 await a.go('tree');const host=a.d.getElementById('chainInteractiveGraph');const card=[...host.querySelectorAll('[data-gv-edge]')].find(n=>n.textContent.includes('Truck'));
 card.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();assert.ok(a.d.querySelector('[data-gv-capacity]'));a.d.querySelector('[data-gv-capacity]').click();await a.tick();
 assert.equal(a.ev('TREE_VIEW_MODE'),'log_res');assert.equal(a.ev('TREE_FOCUSED_KEY'),'TRUCK_LIMIT');assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('параллельные реальные маршруты сохранены в основной сети',async t=>{
 const a=await app(t);a.ev("DS.ops.push({...DS.ops[3],oid:'A.3.A',tm:'Rail',v:1,cost:10});");await a.go('tree');
 const host=a.d.getElementById('chainInteractiveGraph');const labels=[...host.querySelectorAll('[data-gv-edge]')].map(e=>e.textContent);
 assert.ok(labels.some(x=>x.includes('Truck')));assert.ok(labels.filter(x=>x.includes('Rail')).length>=2);assert.equal(host.querySelectorAll('[data-gv-edge]').length,3);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('сверка: расхождения до 1 ₽ не вызывают предупреждений, суммы не меняются',async t=>{
  const a=await app(t);
  for(const delta of [0,0.5,-0.5,1,-1,1.004,-1.004,1.01,-1.01,100]){
    a.ev(`DS.orders[0].cost=587790+(${delta});DS.orders[0].rev=700000;DS.orders[0].mar=112210;`);
    const html=a.ev('chainCostSummary(DS.ops,DS.orders[0])');
    const holder=a.d.createElement('div');holder.innerHTML=html;
    assert.equal(holder.querySelectorAll('.dq.w').length,Math.abs(delta)>1.005?2:0,`разница ${delta}`);
    assert.ok(holder.textContent.includes('Нераспределённая разница'));
    const costs=a.json('InplanChain.costs(DS.ops,DS.orders[0])');
    assert.equal(costs.detail,587790);
    assert.ok(Math.abs(costs.residual-delta)<1e-8);
    assert.ok(Math.abs(costs.financeGap+delta)<1e-8);
  }
  // Точный пример из обращения: 50 копеек при итоговой себестоимости 376835 ₽.
  const html=a.ev('chainCostSummary([{type:"movement",fr:"A",to:"B",cost:376834.5}],{cost:376835,rev:500000,mar:123165})');
  assert.ok(!html.includes('class="dq w"'));
  assert.ok(html.includes('0,50'));
});


test('бизнес-итоги без вымышленного завода; реальные плечи в основной сети',async t=>{
 const a=await app(t);await a.go('tree');const model=a.json('businessChainModel(DS.ops,DS.orders[0])');
 assert.deepEqual(model.columns.map(c=>c.id),['supplier','warehouse']);assert.equal(model.nodes.length,3);
 assert.equal(model.nodes.reduce((s,n)=>s+n.cost,0)+model.edges.reduce((s,e)=>s+e.cost,0),587790);
 assert.match(a.d.getElementById('materialBalance').textContent,/отгрузка: 210,00 т/);
 assert.doesNotMatch(a.d.querySelector('.stage-summary').textContent,/Производство готовой продукции/);
 assert.equal(a.d.querySelectorAll('#chainInteractiveGraph [data-gv-edge]').length,2);assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('эшелоны: производство, смешанные роли, циклы и неизвестные локации не выдумывают материальный баланс',async t=>{
  const a=await app(t);
  const ops=[...fixture4073,{o:4073,p:0,type:'production',oid:'P',pl:'Factory',pr:'LI_DF',v:20,cost:500},
    {o:4073,p:0,type:'stock',oid:'S',pl:'Factory',pr:'LI_DF',v:5,cost:10},
    {o:4073,p:0,type:'movement',oid:'M',fr:'LI_FS_66413',to:'LI_OT_Ekat',pr:'LI_DF',v:1,cost:50},
    {o:4073,p:0,type:'movement',oid:'U',fr:'',to:'Transit',pr:'LI_DF',v:1,cost:30}];
  const m=a.json(`businessChainModel(${JSON.stringify(ops)},DS.orders[0])`);
  assert.ok(m.cyclic);
  assert.equal(m.columns.find(c=>c.id==='plant').nodes.length,1);
  assert.ok(m.columns.find(c=>c.id==='plant').nodes[0].roles.includes('Запас (stock)'));
  assert.equal(m.nodes.reduce((s,n)=>s+n.cost,0)+m.edges.reduce((s,e)=>s+e.cost,0),588380);
  assert.equal(m.nodes.filter(n=>n.loc==='Factory').length,1);
  assert.ok(m.columns.find(c=>c.id==='other').nodes.some(n=>!n.loc));
});

test('BOM: раскрытие, поиск с родителями и выбор исходных строк без canvas',async t=>{
  const a=await app(t);await a.go('tree');await a.click('vmBOM');
  assert.equal(a.d.querySelectorAll('#businessBOM tbody tr').length,1);
  let button=a.d.querySelector('#businessBOM .bom-toggle');assert.equal(button.getAttribute('aria-expanded'),'false');
  button.click();await a.tick();
  assert.ok(a.d.querySelectorAll('#businessBOM tbody tr').length>1);
  a.d.getElementById('chainBomSearch').value='A.2.B';await a.click('chainBomSearchApply');
  assert.ok(a.d.querySelector('#businessBOM [title="ID операции: A.2.B"]'));
  const row=[...a.d.querySelectorAll('#businessBOM .chain-select')].find(b=>b.title==='ID операции: A.2.B');
  assert.ok(row);row.click();await a.tick();
  assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,1);
  await a.click('chainBomCollapse');
  assert.equal(a.d.querySelectorAll('#businessBOM tbody tr').length,1);
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('большие заказы: обзор группирует объекты, BOM ограничен страницей, все строки доступны',async t=>{
  const a=await app(t);
  const ops=Array.from({length:650},(_,i)=>({o:4073,p:0,t:'pc',oid:'A.'+i,pl:'Vendor '+i,pr:'LI_DF',v:1,r:10}));
  a.ev(`DS=build({orders:DS.orders,ops:${JSON.stringify(ops)}});CHAIN_BOM_QUERY='';CHAIN_BOM_OPEN.clear();`);
  await a.go('tree');
  assert.ok(a.d.querySelector('#chainInteractiveGraph .gv-group'));
  assert.ok(!a.d.querySelector('#chainTechnical'));
  await a.click('vmSwim');
  assert.equal(a.d.querySelectorAll('#interactiveLanes details').length,650);
  assert.ok(a.d.getElementById('treeCanvas').parentElement.hidden);
  await a.click('vmBOM');
  assert.equal(a.d.querySelectorAll('#businessBOM tbody tr').length,1);
  a.d.querySelector('.bom-toggle').click();await a.tick();
  assert.equal(a.d.querySelectorAll('#businessBOM tbody tr').length,150);
  await a.click('chainBomNext');assert.equal(a.d.querySelectorAll('#businessBOM tbody tr').length,150);
  a.d.getElementById('chainBomSearch').value='A.649';await a.click('chainBomSearchApply');
  assert.equal(a.d.querySelectorAll('#businessBOM tbody tr').length,2);
  assert.match(a.d.getElementById('businessBOM').textContent,/Vendor 649/);
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('логистика: бизнес-эшелоны, маршрут до исходных строк, согласованный отбор транспорта и контура',async t=>{
  const a=await app(t);await a.go('lg');
  assert.match(a.d.getElementById('logisticsBusiness').textContent,/587.*790,00/);
  assert.equal(a.d.querySelectorAll('#logisticsBusiness .chain-echelon').length,2);
  assert.equal(a.d.querySelectorAll('#l6 tbody tr').length,2);
  const truckButton=[...a.d.querySelectorAll('[data-lg-route]')].find(b=>b.dataset.lgRoute.includes('Truck'));
  truckButton.click();await a.tick();
  assert.equal(a.d.querySelectorAll('#lgRouteRows tbody tr').length,2);
  assert.match(a.d.getElementById('lgRouteDetail').textContent,/99.*750,00/);
  await a.click('lgRouteClose');
  a.d.querySelector('[data-ltm="Truck"]').click();await a.tick();
  assert.equal(a.d.querySelectorAll('#l6 tbody tr').length,1);
  assert.match(a.d.getElementById('logisticsBusiness').textContent,/99.*750,00/);
  assert.match(a.d.getElementById('logisticsBusiness').textContent,/Оборот: 210,00 т/);
  assert.ok(!a.d.getElementById('lgRouteDetail'));
  const l1Tips=a.d.getElementById('l1')._h.map(h=>h.html).join(' ');
  assert.ok(l1Tips.includes('Truck'));assert.ok(!l1Tips.includes('Rail'));
  await a.click('lgLayerInbound');
  assert.equal(a.d.querySelectorAll('#l6 tbody tr').length,1);
  assert.match(a.d.getElementById('logisticsBusiness').textContent,/488.*040,00/);
  await a.click('lgLayerInter');
  assert.match(a.d.getElementById('logisticsBusiness').textContent,/нет маршрутов/);
  assert.doesNotMatch(a.d.getElementById('main').textContent,/NaN|Infinity|Ошибка отрисовки/);
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('логистика: выбор склада показывает сквозную цепочку заказов и снимается',async t=>{
  const a=await app(t);await a.go('lg');
  const button=[...a.d.querySelectorAll('[data-lg-node]')].find(b=>b.dataset.lgNode==='LI_OT_Ekat');
  assert.ok(button);button.click();await a.tick();
  assert.deepEqual(a.json('F.nd'),['LI_OT_Ekat']);
  assert.match(a.d.querySelector('.chain-note').textContent,/сквозная цепочка/);
  assert.equal(a.d.querySelectorAll('#l6 tbody tr').length,2);
  await a.click('lgChainClear');assert.deepEqual(a.json('F.nd'),[]);
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('логистика: мультиресурсное плечо не удваивает объём, частично оценённый шаг не теряет затраты',async t=>{
  const a=await app(t);
  const ops=[{o:4073,p:0,t:'mv',oid:'X',fr:'A',to:'B',tm:'Truck',pr:'LI_DF',v:0.2,r:0,rs:'free'},
    {o:4073,p:0,t:'mv',oid:'X',fr:'A',to:'B',tm:'Truck',pr:'LI_DF',v:0.2,r:100,rs:'paid'}];
  a.ev(`DS=build({orders:DS.orders,ops:${JSON.stringify(ops)}});`);await a.go('lg');
  const text=a.d.getElementById('logisticsBusiness').textContent;
  assert.match(text,/20,00 ₽/);assert.match(text,/Оборот: 0,20 т/);
  assert.match(a.d.getElementById('l6').textContent,/100,00/);
  a.d.querySelector('[data-lg-route]').click();await a.tick();
  assert.equal(a.d.querySelectorAll('#lgRouteRows tbody tr').length,2);
  assert.match(a.d.getElementById('lgRouteDetail').textContent,/физических шагов: 1/);
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('логистика: неизвестные концы, параллельный транспорт, циклы, нулевая стоимость и группировка объектов',async t=>{
  const a=await app(t);
  const ops=Array.from({length:125},(_,i)=>({o:4073,p:0,t:'mv',oid:'X.'+i,fr:'From '+i,to:'Hub',tm:'Truck',pr:'LI_DF',v:1,r:0}));
  ops.push({o:4073,p:0,t:'mv',oid:'U',fr:'',to:'Hub',tm:'Rail',pr:'LI_DF',v:2,r:0},
    {o:4073,p:0,t:'mv',oid:'P',fr:'From 0',to:'Hub',tm:'Rail',pr:'LI_DF',v:1,r:0},
    {o:4073,p:0,t:'mv',oid:'C',fr:'Hub',to:'From 0',tm:'Truck',pr:'LI_DF',v:1,r:0});
  a.ev(`DS=build({orders:DS.orders,ops:${JSON.stringify(ops)}});`);await a.go('lg');
  assert.equal(a.d.querySelectorAll('#l6 tbody tr').length,100,'реестр ограничен страницей, не теряет остальные плечи');
  assert.ok(a.d.querySelector('#logisticsBusiness details'));
  assert.match(a.d.getElementById('logisticsBusiness').textContent,/Локация не указана/);
  assert.match(a.d.getElementById('logisticsBusiness').textContent,/Оборот: 129,00 т/);
  assert.match(a.d.getElementById('logisticsBusiness').textContent,/плеч: 128/);
  assert.doesNotMatch(a.d.getElementById('main').textContent,/NaN|Infinity|бесплатн(ая|ые) перевозк/);
  assert.ok(a.d.getElementById('l1')._h.length>0,'нулевые затраты не скрывают объёмы');
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('бизнес-подписи и нулевые данные: BOM/эшелоны/дорожки/логистика скрывают пустые шаги, но не нулевые тарифы',async t=>{
  const a=await app(t);
  a.ev(`DS.ops.push({o:4073,p:0,type:'production',oid:'EMPTY.1',pl:'Empty factory',pr:'Empty material',v:0,cost:0,rc:0,r:100});`);
  await a.go('tree');
  assert.ok(!a.d.getElementById('chainInteractiveGraph').textContent.includes('Empty factory'));
  assert.ok(a.d.getElementById('chainInteractiveGraph').textContent.includes('LI_PR1_PNOC'),'реальная закупка с нулевыми затратами сохранена');
  await a.click('vmBOM');
  assert.doesNotMatch(a.d.getElementById('businessBOM').textContent,/Ветка |EMPTY|Empty material|Структурная группа ID/);
  assert.ok(a.d.querySelector('#businessBOM .chain-select').textContent.includes('LI_DF'));
  a.d.getElementById('chainBomSearch').value='EMPTY';await a.click('chainBomSearchApply');
  assert.match(a.d.getElementById('businessBOM').textContent,/Нет совпадений/);
  await a.click('vmSwim');
  assert.ok(!a.d.getElementById('interactiveLanes').textContent.includes('Empty material'));
  a.ev(`DS.ops.push({o:4073,p:0,type:'movement',oid:'NO',fr:'Empty source',to:'Empty destination',tm:'EMPTY_MODE',v:0,cost:0,rc:0,r:100});`);
  await a.go('lg');
  assert.doesNotMatch(a.d.getElementById('logisticsBusiness').textContent,/Empty source|Empty destination/);
  assert.ok(!a.d.querySelector('[data-ltm="EMPTY_MODE"]'));
  assert.equal(a.d.querySelectorAll('#l6 tbody tr').length,2);
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('водопад и категориальные графики не рисуют нулевые статьи и не теряют клики ненулевых',async t=>{
  const a=await app(t);await a.go('tree');await a.click('vmWf');
  const texts=a.d.getElementById('treeCanvas').getContext('2d').texts;
  assert.ok(!texts.includes('Производство'));
  assert.ok(a.d.getElementById('treeCanvas')._h.every(h=>!h.html.includes('<b>Закупка</b>')),'денежная статья с нулём скрыта; объёмы закупки остаются в верхней части');
  assert.ok(texts.some(s=>s.includes('Перемещение')));
  a.ev(`chH('#treeCanvas',240,[{k:'Zero',v:0},{k:'Flow',v:10}],nf,it=>{window.pickedBusinessItem=it.k});`);
  let hits=a.d.getElementById('treeCanvas')._h;
  assert.equal(hits.length,1);assert.ok(hits[0].html.includes('Flow'));hits[0].cb();assert.equal(a.w.pickedBusinessItem,'Flow');
  a.ev(`chDonut('#treeCanvas',240,[{k:'Zero',v:0},{k:'Flow',v:10}],'Доли',nf,null);`);
  hits=a.d.getElementById('treeCanvas')._h;assert.ok(hits.every(h=>!h.html.includes('Zero')));
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('основная схема заказа: узлы и стрелки интерактивны, выбор связан с реестром',async t=>{
 const a=await app(t);await a.go('tree');
 const host=a.d.getElementById('chainInteractiveGraph');assert.ok(host.querySelector('svg'));
 assert.equal(host.querySelectorAll('[data-gv-node]').length,3);assert.equal(host.querySelectorAll('[data-gv-edge]').length,2);
 const node=[...host.querySelectorAll('[data-gv-node]')].find(n=>n.textContent.includes('LI_OT_Ekat'));
 assert.ok(node);node.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.match(a.d.querySelector('#chainInteractiveGraph .gv-detail').textContent,/LI_OT_Ekat/);
 assert.ok(a.d.querySelectorAll('#treeTbl tbody tr').length>0);
 assert.ok(a.d.querySelector('#chainInteractiveGraph [data-gv-chain]:not([disabled])'));
 a.d.querySelector('#chainInteractiveGraph [data-gv-chain]').click();
 assert.ok(a.d.querySelector('#chainInteractiveGraph .gv-node.gv-selected'));
 const edge=[...a.d.querySelectorAll('#chainInteractiveGraph [data-gv-edge]')][0];edge.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.ok(a.d.querySelector('#treeTbl tbody tr'));assert.ok(a.d.querySelector('#chainInteractiveGraph .gv-detail').textContent);
 const input=a.d.querySelector('#chainInteractiveGraph [data-gv-query]');input.value='LI_PR1_PNOC';a.d.querySelector('#chainInteractiveGraph [data-gv-find]').click();
 assert.ok(a.d.querySelector('#chainInteractiveGraph [data-gv-result]'));
 a.d.querySelector('#chainInteractiveGraph [data-gv-result]').click();await a.tick();
 assert.match(a.d.querySelector('#chainInteractiveGraph .gv-detail').textContent,/LI_PR1_PNOC/);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('BOM графически показывает вложенность и позволяет выбрать исходную операцию',async t=>{
 const a=await app(t);await a.go('tree');await a.click('vmBOM');
 const host=a.d.getElementById('chainInteractiveGraph');
 assert.ok(host.querySelectorAll('[data-gv-node]').length>=6);assert.ok(host.querySelectorAll('[data-gv-edge]').length>=6);
 assert.match(host.textContent,/вложенность состава/);assert.ok(a.d.querySelector('#chainInteractiveGraph svg'));
 const input=host.querySelector('[data-gv-query]');input.value='A.2.B';host.querySelector('[data-gv-find]').click();
 const hit=[...host.querySelectorAll('[data-gv-result]')].find(b=>b.dataset.gvResult.startsWith('STEP:'));assert.ok(hit);hit.click();await a.tick();
 assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,1);
 assert.match(a.d.querySelector('#chainInteractiveGraph .gv-detail').textContent,/A.2.B/);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('логистическая сеть: каждый маршрут и объект ведёт к исходным строкам, фильтры сохраняются',async t=>{
 const a=await app(t);await a.go('lg');
 const host=a.d.getElementById('lgInteractiveGraph');assert.ok(host.querySelector('svg'));
 assert.equal(host.querySelectorAll('[data-gv-node]').length,3);assert.equal(host.querySelectorAll('[data-gv-edge]').length,2);
 const node=[...host.querySelectorAll('[data-gv-node]')].find(n=>n.textContent.includes('LI_OT_Ekat'));
 node.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.match(a.d.getElementById('lgNodeDetail').textContent,/LI_OT_Ekat/);
 assert.ok(a.d.querySelectorAll('#lgNodeRows tbody tr').length>=2);
 a.d.querySelector('#lgInteractiveGraph [data-gv-edge]').dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.ok(a.d.getElementById('lgRouteDetail'));assert.ok(a.d.querySelectorAll('#lgRouteRows tbody tr').length>0);
 a.d.querySelector('#lgInteractiveGraph [data-gv-metric="cost"]').click();
 assert.match(a.d.querySelector('#lgInteractiveGraph').textContent,/₽/);
 a.d.querySelector('[data-ltm="Truck"]').click();await a.tick();
 assert.equal(a.d.querySelectorAll('#lgInteractiveGraph [data-gv-edge]').length,1);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('большой BOM и сеть: группы раскрываются на графе и поиск открывает реальный объект',async t=>{
 const a=await app(t);const ops=Array.from({length:80},(_,i)=>({o:4073,p:0,t:'mv',oid:'A.'+i,fr:'From '+i,to:'Hub',tm:'Truck',pr:'LI_DF',v:1,r:2}));
 a.ev(`DS=build({orders:DS.orders,ops:${JSON.stringify(ops)}});`);await a.go('tree');
 let host=a.d.getElementById('chainInteractiveGraph');assert.ok(host.querySelector('.gv-group'));
 let before=host.querySelectorAll('.gv-node:not(.gv-group)').length;host.querySelector('.gv-group').dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));
 assert.ok(host.querySelectorAll('.gv-node:not(.gv-group)').length>before);
 host.querySelector('[data-gv-query]').value='From 79';host.querySelector('[data-gv-find]').click();host.querySelector('[data-gv-result]').click();await a.tick();
 assert.match(a.d.querySelector('#chainInteractiveGraph .gv-detail').textContent,/From 79/);
 await a.click('vmBOM');host=a.d.getElementById('chainInteractiveGraph');assert.ok(host.querySelector('.gv-group'));
 host.querySelector('.gv-group').dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));assert.ok(host.querySelectorAll('.gv-node').length>=5,host.querySelector('.gv-status').textContent);host.querySelector('[data-gv-query]').value='A.79';host.querySelector('[data-gv-find]').click();host.querySelector('[data-gv-result]').click();await a.tick();assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,1);
 await a.go('lg');host=a.d.getElementById('lgInteractiveGraph');assert.ok(host.querySelector('.gv-group'));
 host.querySelector('[data-gv-query]').value='From 79';host.querySelector('[data-gv-find]').click();host.querySelector('[data-gv-result]').click();await a.tick();
 assert.match(a.d.getElementById('lgNodeDetail').textContent,/From 79/);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('BOM: небольшое дерево можно свернуть и раскрыть, масштаб и клавиатурный выбор работают',async t=>{
 const a=await app(t);await a.go('tree');await a.click('vmBOM');const host=a.d.getElementById('chainInteractiveGraph');
 assert.equal(host.querySelectorAll('.gv-group').length,0);
 host.querySelector('[data-gv-collapse]').click();assert.ok(host.querySelector('.gv-group'));
 const group=host.querySelector('.gv-group');group.dispatchEvent(new a.w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
 assert.ok(host.querySelectorAll('.gv-node:not(.gv-group)').length>1);
 host.querySelector('[data-gv-all]').click();assert.equal(host.querySelectorAll('.gv-group').length,0);
 const before=host.querySelector('[data-gv-scale]').textContent;host.querySelector('[data-gv-zoom="1.25"]').click();assert.notEqual(host.querySelector('[data-gv-scale]').textContent,before);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('логистика: неполный маршрут и цикл не теряются из интерактивного графа',async t=>{
 const a=await app(t);const ops=[
 {o:4073,p:0,t:'mv',oid:'A',fr:'',to:'Hub',tm:'Rail',pr:'M',v:2,r:0},
 {o:4073,p:0,t:'mv',oid:'B',fr:'Hub',to:'Next',tm:'Truck',pr:'M',v:3,r:100},
 {o:4073,p:0,t:'mv',oid:'C',fr:'Next',to:'Hub',tm:'Rail',pr:'M',v:1,r:0}];
 a.ev(`DS=build({orders:DS.orders,ops:${JSON.stringify(ops)}});`);await a.go('lg');
 let host=a.d.getElementById('lgInteractiveGraph');assert.equal(host.querySelectorAll('[data-gv-node]').length,3);assert.equal(host.querySelectorAll('[data-gv-edge]').length,3);
 assert.match(host.textContent,/Локация не указана/);
 const unknown=[...host.querySelectorAll('[data-gv-node]')].find(n=>n.textContent.includes('Локация не указана'));unknown.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.match(a.d.getElementById('lgNodeDetail').textContent,/Локация не указана/);assert.equal(a.d.querySelectorAll('#lgNodeRows tbody tr').length,1);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('клиент отдельно от фактической сети, суммы затрат и честный статус материального баланса',async t=>{
 const a=await app(t);await a.go('tree');
 const host=a.d.getElementById('chainInteractiveGraph');assert.match(a.d.querySelector('.chain-order-total').textContent,/Тестовый клиент/);
 assert.equal(host.querySelectorAll('[data-gv-node]').length,3);assert.equal(host.querySelectorAll('[data-gv-edge]').length,2);
 assert.ok(host.querySelector('.gv-stage-supplier'));assert.ok(host.querySelector('.gv-stage-stock'));assert.match(host.textContent,/фактическое направление/);
 assert.doesNotMatch(a.d.getElementById('main').textContent,/Техническая схема маршрутов/);
 assert.match(a.d.getElementById('materialBalance').textContent,/недостаточно данных/);
 assert.match(a.d.querySelector('.stage-summary').textContent,/587/);
 const site=[...host.querySelectorAll('[data-gv-node]')].find(n=>n.textContent.includes('LI_OT_Ekat'));
 assert.ok(site);site.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();assert.ok(a.d.querySelectorAll('#treeTbl tbody tr').length>0);
 await a.click('vmBOM');assert.ok(a.d.querySelector('#chainInteractiveGraph svg'));assert.match(a.d.querySelector('#chainInteractiveGraph').textContent,/вложенность состава/);
 await a.click('vmSwim');assert.equal(a.d.getElementById('treeCanvas').parentElement.hidden,false);const hits=a.d.getElementById('treeCanvas')._h;assert.ok(hits.some(h=>h.html.includes('LI_DF')));hits.find(h=>h.html.includes('LI_DF')).cb();await a.tick();assert.ok(a.d.querySelectorAll('#treeTbl tbody tr').length>0);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('переключатель графа согласован с режимом, дорожка доступна страницами и сохраняет выбор',async t=>{
 const a=await app(t);const ops=Array.from({length:30},(_,i)=>({o:4073,p:0,t:'pc',oid:'A.'+i,pl:'Один поставщик',pr:'Материал '+i,v:1,r:10}));
 a.ev(`DS=build({orders:DS.orders,ops:${JSON.stringify(ops)}});`);await a.go('tree');
 a.d.querySelector('#chainInteractiveGraph [data-gv-metric="cost"]').click();assert.equal(a.ev('TREE_METRIC_MODE'),'cost');
 const first=a.d.querySelector('#chainInteractiveGraph [data-gv-node]');first.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.match(a.d.querySelector('#chainInteractiveGraph [data-gv-metric="cost"]').className,/\bp\b/);
 await a.click('vmSwim');let lane=a.d.querySelector('#interactiveLanes .object-lane');lane.open=true;await a.tick();assert.equal(lane.querySelectorAll('.lane-card').length,24);
 lane.querySelector('[data-page="1"]').click();await a.tick();lane=a.d.querySelector('#interactiveLanes .object-lane');assert.ok(lane.open);assert.equal(lane.querySelectorAll('.lane-card').length,6);
 lane.querySelector('.chain-select').click();await a.tick();assert.ok(a.d.querySelector('#interactiveLanes .object-lane').open);assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,1);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('возвращённая сеть: реальная топология основная, клиент отдельно, направление стрелок не выдумано',async t=>{
 const a=await app(t);await a.go('tree');
 const m=a.json(`makeOrderGraph(DS.ops,DS.orders[0],'stages')`);
 assert.equal(m.nodes.length,3);assert.equal(m.edges.length,2);
 assert.ok(m.nodes.every(n=>!n.key.startsWith('ORDER:')));
 assert.match(a.d.querySelector('.chain-order-total').textContent,/Тестовый клиент/);
 assert.match(a.d.querySelector('.chain-order-total').textContent,/587/);
 assert.equal(a.d.querySelectorAll('#chainInteractiveGraph [data-gv-edge]').length,2);
 const layout=a.json(`(()=>{const m=makeOrderGraph(DS.ops,DS.orders[0],'stages');const st={expanded:new Set(),expandedEdges:new Set(),force:new Set(),selected:null,chainOnly:false,all:false};return InplanGraph.layout(InplanGraph.project(m,st),{reverseLayout:true})})()`);
 const site=name=>layout.nodes.find(n=>n.loc===name);
 assert.ok(site('LI_FS_66413').x<site('LI_OT_Ekat').x);assert.ok(site('LI_OT_Ekat').x<site('LI_PR1_PNOC').x);
 for(const e of layout.edges){assert.ok(e.source.x>e.target.x);assert.ok(e.rows.length>0)}
 const first=a.d.querySelector('#chainInteractiveGraph .gv-link').getAttribute('d');
 const vals=first.match(/-?\d+(?:\.\d+)?/g).map(Number);assert.ok(vals[0]>vals.at(-2),'стрелка заканчивается левее источника');
 assert.match(a.d.getElementById('materialBalance').textContent,/недостаточно данных/);
 assert.match(a.d.querySelector('.stage-summary').textContent,/587/);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('табличное дерево сохраняет выбор исходных строк в основной сети, без вымышленного маршрута',async t=>{
 const a=await app(t);await a.go('tree');
 a.d.getElementById('chainBomSearch').value='A.2.B';await a.click('chainBomSearchApply');
 const row=[...a.d.querySelectorAll('#businessBOM .chain-select')].find(b=>b.title==='ID операции: A.2.B');
 assert.ok(row);row.click();await a.tick();assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,1);
 assert.match(a.d.getElementById('treeTbl').textContent,/A.2.B/);
 assert.equal(a.d.querySelectorAll('#chainInteractiveGraph [data-gv-edge]').length,2);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('старый вид от 1 декабря: клиент отдельно, реальные объекты и стрелки выбираются',async t=>{
 const a=await app(t);await a.go('tree');let host=a.d.getElementById('chainInteractiveGraph');
 assert.ok(host.querySelector('svg.gv-classic'));assert.equal(host.querySelectorAll('.gv-context').length,1);
 assert.match(host.querySelector('.gv-context').textContent,/Тестовый клиент/);
 assert.match(host.querySelector('.gv-context').textContent,/210 т/);
 assert.equal(host.querySelectorAll('[data-gv-node]').length,3);assert.equal(host.querySelectorAll('[data-gv-edge]').length,2);
 assert.match(host.textContent,/Клиент и отгрузка/);assert.match(host.textContent,/Поставщики \/ закупка/);
 assert.match(host.textContent,/без выдуманной связи/);assert.match(host.textContent,/фактическое направление/);
 const e=[...host.querySelectorAll('[data-gv-edge]')].find(el=>el.textContent.includes('Truck'));e.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,2);
 host=a.d.getElementById('chainInteractiveGraph');host.querySelector('[data-gv-metric="cost"]').click();
 assert.match(host.querySelector('.gv-context').textContent,/587.*790/);assert.match(a.d.querySelector('.stage-summary').textContent,/587/);
 assert.match(a.d.getElementById('materialBalance').textContent,/недостаточно данных/);
 await a.click('vmBOM');assert.ok(a.d.querySelector('#chainInteractiveGraph svg.gv-classic.gv-bom'));assert.ok(!a.d.querySelector('#chainInteractiveGraph .gv-context'));
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('исторические дорожки: операции по объектам, только реальные маршруты и переход к строкам',async t=>{
 const a=await app(t);await a.go('tree');await a.click('vmSwim');
 const model=a.json(`treeGraphModel(DS.ops,DS.orders[0],'swimlanes')`);
 const net=a.json(`makeOrderGraph(DS.ops,DS.orders[0],'stages')`);
 assert.equal(model.nodes.filter(n=>n._anchor).length,net.nodes.length);
 assert.deepEqual(model.edges.map(e=>[e.from,e.to]),net.edges.map(e=>[e.from,e.to]));
 const anchorKeys=new Set(model.nodes.filter(n=>n._anchor).map(n=>n.key));assert.ok(model.edges.every(e=>anchorKeys.has(e.from)&&anchorKeys.has(e.to)));
 assert.ok(model.nodes.some(n=>!n._anchor&&n.type==='stock'));assert.ok(model.nodes.some(n=>!n._anchor&&n.type==='procurement'));
 const canvas=a.d.getElementById('treeCanvas');assert.ok(canvas.getContext('2d').texts.includes('Поставщики / закупка'));
 const edge=canvas._h.find(h=>h.html.includes('Транспорт: Truck'));assert.ok(edge);edge.cb();await a.tick();
 assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,2);
 assert.match(a.d.querySelector('.stage-summary').textContent,/587/);assert.match(a.d.getElementById('materialBalance').textContent,/недостаточно данных/);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('логистическая сеть: ленты показывают объём, доступ к маршрутам и честные неизвестные концы',async t=>{
 const a=await app(t);const ops=[{o:4073,p:0,t:'mv',oid:'A',fr:'',to:'Hub',tm:'Rail',pr:'M',v:2,r:0},{o:4073,p:0,t:'mv',oid:'B',fr:'Hub',to:'Next',tm:'Truck',pr:'M',v:10,r:20}];
 a.ev(`DS=build({orders:DS.orders,ops:${JSON.stringify(ops)}});`);await a.go('lg');
 const host=a.d.getElementById('lgInteractiveGraph');assert.ok(host.querySelector('svg.gv-flow'));assert.equal(host.querySelectorAll('[data-gv-edge]').length,2);
 const links=[...host.querySelectorAll('.gv-link')];assert.ok(links.every(x=>x.getAttribute('style').includes('stroke-width')));
 const widths=links.map(x=>parseFloat(x.style.strokeWidth));assert.notEqual(widths[0],widths[1]);
 assert.match(host.textContent,/Толщина линии пропорциональна объёму/);assert.match(host.textContent,/Локация не указана/);
 host.querySelector('[data-gv-edge]').dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();assert.ok(a.d.querySelectorAll('#lgRouteRows tbody tr').length>0);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('дорожки: маршрут с нулевым объёмом и ненулевым потреблением доступен для выбора',async t=>{
 const a=await app(t);const ops=[{o:4073,p:0,t:'mv',oid:'Z.1',fr:'A',to:'B',tm:'Rail',pr:'M',v:0,r:0,rc:5}];
 a.ev(`DS=build({orders:DS.orders,ops:${JSON.stringify(ops)}});`);await a.go('tree');await a.click('vmSwim');
 const canvas=a.d.getElementById('treeCanvas');const edge=canvas._h.find(h=>h.html.includes('Транспорт: Rail'));assert.ok(edge);edge.cb();await a.tick();
 assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,1);assert.equal(a.errors.length,0,a.errors.join('\n'));
});
