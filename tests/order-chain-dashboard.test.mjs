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
  const host=a.d.getElementById('chainInteractiveGraph');assert.equal(host.querySelectorAll('[data-gv-node]').length,4);
  const site=[...host.querySelectorAll('[data-gv-node]')].find(n=>n.textContent.includes('LI_OT_Ekat'));site.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
  assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,4);await a.click('treeResetFocus');
  const edge=[...a.d.querySelectorAll('#chainInteractiveGraph [data-gv-edge]')].find(n=>(n.getAttribute('aria-label')||'').includes('Truck'));edge.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
  assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,2);assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('все режимы цепочки и фильтры доходят до отрисовки',async t=>{
  const a=await app(t);await a.go('tree');
  for(const id of ['fltOpMv','fltOpSt','fltOpPc','fltOpPd','fltOpAll']){await a.click(id);assert.ok(a.d.querySelector('#chainInteractiveGraph svg'),id)}
  for(const id of ['vmSwim','vmBOM','vmWf','vmProdRes','vmLogRes','vmStages']){await a.click(id);
    if(id==='vmSwim')assert.ok(a.d.querySelector('#chainInteractiveGraph .gv-lane'));
    else if(id==='vmBOM'||id==='vmStages')assert.ok(a.d.querySelector('#chainInteractiveGraph svg'));
    else assert.equal(typeof a.d.getElementById('treeCanvas').onmousemove,'function',id);
  }
  await a.click('vmSwim');await a.click('treeUnitCost');assert.ok(a.d.querySelector('.order-cost-strip').textContent.includes('0,6 млн'));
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
  assert.ok(!texts.includes('Нераспределено'));assert.ok(a.d.querySelector('.cost-warning'));assert.ok(texts.includes('Валовая маржа'));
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

test('бейдж мощности не подменяет выбор карточки и предлагает оба типа',async t=>{
 const a=await app(t);a.ev(`chainCapacityInfos=rows=>rows.length?[{rs:'PROD',rsName:'Цех',util:1.1,isLogistics:false},{rs:'LOG',rsName:'Склад',util:1.2,isLogistics:true}]:[]`);
 await a.go('tree');let host=a.d.getElementById('chainInteractiveGraph');const badge=host.querySelector('[data-gv-badge]');assert.ok(badge);
 badge.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));assert.ok(host.querySelector('[data-gv-cap-kind="production"]'));assert.ok(host.querySelector('[data-gv-cap-kind="logistics"]'));assert.equal(a.ev('TREE_VIEW_MODE'),'stages');
 host.querySelector('[data-gv-cap-kind="logistics"]').click();await a.tick();assert.equal(a.ev('TREE_VIEW_MODE'),'log_res');assert.equal(a.ev('TREE_FOCUSED_KEY'),'LOG');
 await a.click('vmStages');host=a.d.getElementById('chainInteractiveGraph');const card=host.querySelector('[data-gv-badge]').closest('[data-gv-node]');card.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();assert.equal(a.ev('TREE_VIEW_MODE'),'stages');assert.ok(!a.d.querySelector('[data-gv-capacity]'));
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('параллельные реальные маршруты сохранены в основной сети',async t=>{
 const a=await app(t);a.ev("DS.ops.push({...DS.ops[3],oid:'A.3.A',tm:'Rail',v:1,cost:10});");await a.go('tree');
 const host=a.d.getElementById('chainInteractiveGraph');const labels=[...host.querySelectorAll('[data-gv-edge]')].map(e=>e.getAttribute('aria-label'));
 assert.ok(labels.some(x=>x.includes('Truck')));assert.ok(labels.filter(x=>x.includes('Rail')).length>=2);assert.equal(host.querySelectorAll('[data-gv-edge]').length,4);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('сверка: расхождения до 1 ₽ не вызывают предупреждений, суммы не меняются',async t=>{
  const a=await app(t);
  for(const delta of [0,0.5,-0.5,1,-1,1.004,-1.004,1.01,-1.01,100]){
    a.ev(`DS.orders[0].cost=587790+(${delta});DS.orders[0].rev=700000;DS.orders[0].mar=112210;`);
    const html=a.ev('stageTotalsHTML(DS.ops,DS.orders[0])');
    const holder=a.d.createElement('div');holder.innerHTML=html;
    assert.equal(holder.querySelectorAll('.cost-warning').length,Math.abs(delta)>1.005?1:0,`разница ${delta}`);
    assert.ok(!holder.textContent.includes('Нераспределённая разница'));
    const costs=a.json('InplanChain.costs(DS.ops,DS.orders[0])');
    assert.equal(costs.detail,587790);
    assert.ok(Math.abs(costs.residual-delta)<1e-8);
    assert.ok(Math.abs(costs.financeGap+delta)<1e-8);
  }
  // Точный пример из обращения: 50 копеек при итоговой себестоимости 376835 ₽.
  const html=a.ev('stageTotalsHTML([{type:"movement",fr:"A",to:"B",cost:376834.5}],{cost:376835,rev:500000,mar:123165})');
  assert.ok(!html.includes('class="cost-warning"'));
  assert.equal(a.ev('InplanChain.costs([{type:"movement",fr:"A",to:"B",cost:376834.5}],{cost:376835,rev:500000,mar:123165}).residual'),0.5);
});


test('бизнес-итоги без вымышленного завода; реальные плечи в основной сети',async t=>{
 const a=await app(t);await a.go('tree');const model=a.json('businessChainModel(DS.ops,DS.orders[0])');
 assert.deepEqual(model.columns.map(c=>c.id),['supplier','warehouse']);assert.equal(model.nodes.length,3);
 assert.equal(model.nodes.reduce((s,n)=>s+n.cost,0)+model.edges.reduce((s,e)=>s+e.cost,0),587790);
 assert.equal(a.d.getElementById('materialBalance'),null);
 assert.match(a.d.querySelector('.order-cost-strip').textContent,/Производство ГП/);
 assert.equal(a.d.querySelectorAll('#chainInteractiveGraph [data-gv-edge]').length,3);assert.equal(a.errors.length,0,a.errors.join('\n'));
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

test('BOM: графическая структура и выбор исходных строк без таблицы и поиска',async t=>{
 const a=await app(t);await a.go('tree');await a.click('vmBOM');const host=a.d.getElementById('chainInteractiveGraph');
 assert.equal(a.d.querySelector('#businessBOM'),null);assert.equal(host.querySelector('[data-gv-query]'),null);assert.ok(host.querySelector('svg'));
 const hit=[...host.querySelectorAll('[data-gv-node]')].find(n=>(n.getAttribute('aria-label')||'').includes('A.2.B'));assert.ok(hit);hit.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,1);assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('большие заказы: группы сохраняют сеть и графический BOM без табличного дерева',async t=>{
 const a=await app(t);const ops=Array.from({length:650},(_,i)=>({o:4073,p:0,t:'pc',oid:'A.'+i,pl:'Vendor '+i,pr:'LI_DF',v:1,r:10}));
 a.ev(`DS=build({orders:DS.orders,ops:${JSON.stringify(ops)}});`);await a.go('tree');assert.ok(a.d.querySelector('#chainInteractiveGraph .gv-group'));
 await a.click('vmSwim');assert.ok(a.d.querySelector('#chainInteractiveGraph .gv-group'));assert.ok(a.d.querySelector('#chainInteractiveGraph [data-gv-edge]'));await a.click('vmBOM');
 const host=a.d.getElementById('chainInteractiveGraph');assert.ok(host.querySelector('.gv-group'));assert.equal(host.querySelector('[data-gv-query]'),null);
 assert.equal(a.d.querySelector('#businessBOM'),null);assert.equal(a.errors.length,0,a.errors.join('\n'));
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
  a.ev(`DS=build({orders:[{...DS.orders[0],cost:20}],ops:${JSON.stringify(ops)}});`);await a.go('lg');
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
  assert.doesNotMatch(a.d.getElementById('chainInteractiveGraph').textContent,/Ветка |EMPTY|Empty material/);
  assert.match(a.d.getElementById('chainInteractiveGraph').textContent,/LI_DF/);
  await a.click('vmSwim');
  assert.ok(!a.d.getElementById('chainInteractiveGraph').textContent.includes('Empty material'));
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
  assert.ok(texts.some(s=>s.includes('Перемещени')));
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
 assert.equal(host.querySelectorAll('[data-gv-node]').length,4);assert.equal(host.querySelectorAll('[data-gv-edge]').length,3);
 const node=[...host.querySelectorAll('[data-gv-node]')].find(n=>n.textContent.includes('LI_OT_Ekat'));
 assert.ok(node);node.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.match(a.d.querySelector('#chainInteractiveGraph .gv-detail').textContent,/LI_OT_Ekat/);
 assert.ok(a.d.querySelectorAll('#treeTbl tbody tr').length>0);
 assert.ok(a.d.querySelector('#chainInteractiveGraph [data-gv-chain]:not([disabled])'));
 a.d.querySelector('#chainInteractiveGraph [data-gv-chain]').click();
 assert.ok(a.d.querySelector('#chainInteractiveGraph .gv-node.gv-selected'));
 const edge=[...a.d.querySelectorAll('#chainInteractiveGraph [data-gv-edge]')][0];edge.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.ok(a.d.querySelector('#treeTbl tbody tr'));assert.ok(a.d.querySelector('#chainInteractiveGraph .gv-detail').textContent);
 assert.equal(a.d.querySelector('#chainInteractiveGraph [data-gv-query]'),null);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('BOM графически показывает вложенность и позволяет выбрать исходную операцию',async t=>{
 const a=await app(t);await a.go('tree');await a.click('vmBOM');
 const host=a.d.getElementById('chainInteractiveGraph');
 assert.ok(host.querySelectorAll('[data-gv-node]').length>=6);assert.ok(host.querySelectorAll('[data-gv-edge]').length>=6);
 assert.match(host.textContent,/вложенность состава/);assert.ok(a.d.querySelector('#chainInteractiveGraph svg'));
 const hit=[...host.querySelectorAll('[data-gv-node]')].find(n=>(n.getAttribute('aria-label')||'').includes('A.2.B'));assert.ok(hit);hit.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,1);assert.match(a.d.querySelector('#chainInteractiveGraph .gv-detail').textContent,/A.2.B/);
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
 assert.equal(host.querySelector('[data-gv-query]'),null);
 await a.click('vmBOM');host=a.d.getElementById('chainInteractiveGraph');assert.ok(host.querySelector('.gv-group'));
 host.querySelector('.gv-group').dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));assert.ok(host.querySelectorAll('.gv-node').length>=5);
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
 assert.equal(host.querySelectorAll('[data-gv-node]').length,4);assert.equal(host.querySelectorAll('[data-gv-edge]').length,3);
 assert.ok(host.querySelector('.gv-stage-supplier'));assert.ok(host.querySelector('.gv-stage-stock'));assert.match(host.textContent,/предположительные связи/);
 assert.doesNotMatch(a.d.getElementById('main').textContent,/Техническая схема маршрутов/);
 assert.equal(a.d.getElementById('materialBalance'),null);
 assert.match(a.d.querySelector('.order-cost-strip').textContent,/0,6 млн/);
 const site=[...host.querySelectorAll('[data-gv-node]')].find(n=>n.textContent.includes('LI_OT_Ekat'));
 assert.ok(site);site.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();assert.ok(a.d.querySelectorAll('#treeTbl tbody tr').length>0);
 await a.click('vmBOM');assert.ok(a.d.querySelector('#chainInteractiveGraph svg'));assert.match(a.d.querySelector('#chainInteractiveGraph').textContent,/вложенность состава/);
 await a.click('vmSwim');assert.equal(a.d.getElementById('treeCanvas').parentElement.hidden,true);assert.ok(a.d.querySelector('#chainInteractiveGraph .gv-lane'));
 const lane=[...a.d.querySelectorAll('#chainInteractiveGraph [data-gv-node]')].find(n=>n.textContent.includes('LI_DF'));lane.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();assert.ok(a.d.querySelectorAll('#treeTbl tbody tr').length>0);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('дорожка объединяет продукты объекта и сохраняет выбор и режим затрат',async t=>{
 const a=await app(t);const ops=Array.from({length:30},(_,i)=>({o:4073,p:0,t:'pc',oid:'A.'+i,pl:'Один поставщик',pr:'Материал '+i,v:1,r:10}));
 a.ev(`DS=build({orders:DS.orders,ops:${JSON.stringify(ops)}});`);await a.go('tree');a.d.querySelector('#chainInteractiveGraph [data-gv-metric="cost"]').click();
 await a.click('vmSwim');let host=a.d.querySelector('#chainInteractiveGraph');assert.match(host.querySelector('[data-gv-metric="cost"]').className,/\bp\b/);
 assert.equal(host.querySelectorAll('.gv-lane').length,2);assert.equal(host.querySelectorAll('[data-gv-edge]').length,1);
 const lane=[...host.querySelectorAll('[data-gv-node]')].find(n=>(n.getAttribute('aria-label')||'').includes('Один поставщик'));assert.ok(lane);lane.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,30);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('бизнес-цепочка: клиент, реальные и предположительные связи, сумма и предупреждение',async t=>{
 const a=await app(t);await a.go('tree');const m=a.json(`makeOrderGraph(DS.ops,DS.orders[0],'stages')`);
 assert.equal(m.nodes.length,4);assert.equal(m.edges.filter(e=>!e.inferred).length,2);assert.equal(m.edges.filter(e=>e.inferred).length,1);
 const host=a.d.getElementById('chainInteractiveGraph');assert.ok(host.querySelector('.gv-edge-inferred'));
 for(const title of ['Заказ','Производство ГП','Полуфабрикаты','Закупки сырья'])assert.match(host.textContent,new RegExp(title));
 assert.equal(a.d.querySelector('#businessBOM'),null);assert.equal(a.d.getElementById('materialBalance'),null);
 assert.match(a.d.querySelector('.order-cost-strip').textContent,/0,6 млн/);assert.equal(a.errors.length,0,a.errors.join('\n'));
});

// Заказ №576 (обращение пользователя): последняя отгрузка W_KA → C011
// (TRUCK, 3 385 т) должна привязываться к карточке заказа реальной связью,
// а не заменяться предположительной «производство → заказ». Склад со
// складским остатком остаётся видимым в эшелоне «Заказ и склад».
test('складская отгрузка №576: склад→заказ реальная связь, без выдуманной отгрузки с производства',async t=>{
 const a=await app(t);
 const ops=[
  {o:576,p:0,t:'pd',oid:'B.2.B.2.A',pl:'UR',rs:'UR_FSF',pr:'FSF',v:2807.55,r:10},
  {o:576,p:0,t:'pd',oid:'B.2.B.1.B',pl:'UR',rs:'UR_FSF',pr:'FSF',v:542.6,r:10},
  {o:576,p:0,t:'pd',oid:'B.1.C',pl:'UR',rs:'UR_FSF',pr:'FSF',v:34.85,r:10},
  {o:576,p:0,t:'mv',oid:'B.2.A',fr:'UR',to:'W_KA',tm:'RAIL',pr:'FSF',v:3350.15,r:2},
  {o:576,p:0,t:'mv',oid:'B.1.B',fr:'UR',to:'W_KA',tm:'RAIL',pr:'FSF',v:34.85,r:2},
  {o:576,p:0,t:'st',oid:'B.1.A',pl:'W_KA',pr:'FSF',v:34.85,r:5},
  {o:576,p:0,t:'mv',oid:'A',fr:'W_KA',to:'C011',tm:'TRUCK',pr:'FSF',v:3385,r:2},
  {o:576,p:0,t:'pc',oid:'B.2.B.2.A.1.E',pl:'S_UR_WOOD',vd:'S_UR_WOOD',pr:'WOOD',v:4386,r:20},
  {o:576,p:0,t:'mv',oid:'B.2.B.2.A.1.D',fr:'S_UR_WOOD',to:'UR',tm:'TRUCK',pr:'WOOD',v:4386,r:2}];
 const cost=ops.reduce((s,r)=>s+Math.abs(r.r)*r.v,0);
 const order={id:576,p:0,d:'',prod:'FSF',loc:'C011',cl:'DIST-FSF',dem:3385,sal:3385,unm:0,cost,rev:cost*2,mar:cost,price:2,cpt:1,mpt:1,pr:1};
 a.ev(`clearF();DS=build(${JSON.stringify({name:'Регрессия 576',orders:[order],ops})});SELECTED_ORDER_ID=576;`);
 await a.go('tree');
 const m=a.json(`makeOrderGraph(DS.ops,DS.orders[0],'stages')`);
 const warehouse=m.nodes.find(n=>n.loc==='W_KA');
 assert.ok(warehouse,'склад виден в схеме');
 assert.equal(warehouse.classicLevel,0,'склад в эшелоне «Заказ и склад», а не «Полуфабрикаты»');
 assert.ok(!m.nodes.some(n=>n.loc==='C011'),'терминальный транзит к локации спроса свёрнут');
 const toOrder=m.edges.filter(e=>e.to.startsWith('ORDER:'));
 assert.equal(toOrder.length,1,'ровно одна связь к заказу');
 assert.equal(toOrder[0].inferred,false,'последняя миля — наблюдаемое плечо, а не гипотеза');
 assert.equal(toOrder[0].orderDestination,true);
 assert.equal(toOrder[0].from,warehouse.key,'привязана отгрузка склада, а не производства');
 assert.equal(toOrder[0].v,3385);
 assert.equal(m.edges.filter(e=>e.inferred).length,0,'производство не получает выдуманную отгрузку');
 const host=a.d.getElementById('chainInteractiveGraph');
 assert.equal(host.querySelectorAll('[data-gv-node]').length,m.nodes.length);
 assert.equal(host.querySelectorAll('[data-gv-edge]').length,m.edges.length);
 assert.equal(host.querySelectorAll('.gv-edge-inferred').length,0);
 assert.ok([...host.querySelectorAll('[data-gv-node]')].some(n=>n.textContent.includes('W_KA')));
 assert.match(host.textContent,/Заказ/);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

// Треугольник предупреждения загрузки мощностей на карточках объектов:
// 95–98.99% — жёлтый, 99%+ и блокировка — красный; клик ведёт в блок
// «Мощности цехов» (prod_res) или «Мощности складов» (log_res) с фокусом
// на ресурсе. Плашка с % остаётся рядом (согласование 2026-12-15).
test('карточки: треугольник загрузки мощностей 95/99% и переход в блок мощностей',async t=>{
 const a=await app(t);
 const ops=[
  {o:4073,p:0,t:'pd',oid:'P96',pl:'PlantA',rs:'RS_96',pr:'LI_DF',v:10,r:10},
  {o:4073,p:0,t:'pd',oid:'P99',pl:'PlantB',rs:'RS_99',pr:'LI_DF',v:10,r:10},
  {o:4073,p:0,t:'pd',oid:'P93',pl:'PlantC',rs:'RS_93',pr:'LI_DF',v:10,r:10},
  {o:4073,p:0,t:'st',oid:'S97',pl:'WH1',pr:'LI_DF',v:10,r:10}];
 const capacity=[
  {rs:'RS_96',rsName:'Линия 96',pl:'PlantA',p:0,cat:'production',util:0.96,avail:100,load:96,free:4},
  {rs:'RS_99',rsName:'Линия 99',pl:'PlantB',p:0,cat:'production',util:0.995,avail:100,load:99.5,free:0.5},
  {rs:'RS_93',rsName:'Линия 93',pl:'PlantC',p:0,cat:'production',util:0.93,avail:100,load:93,free:7},
  {rs:'WH1',rsName:'Склад WH1',pl:'WH1',p:0,cat:'warehouse',util:0.97,avail:100,load:97,free:3}];
 const cost=ops.reduce((s,r)=>s+Math.abs(r.r)*r.v,0);
 const order={id:4073,p:0,d:'',prod:'LI_DF',loc:'LI_FS_66413',cl:'Тестовый клиент',dem:40,sal:40,unm:0,cost,rev:cost*2,mar:cost,price:2,cpt:1,mpt:1,pr:1};
 a.ev(`clearF();DS=build(${JSON.stringify({name:'Регрессия мощностей',orders:[order],ops,capacity})});SELECTED_ORDER_ID=4073;`);
 await a.go('tree');
 const m=a.json(`makeOrderGraph(DS.ops,DS.orders[0],'stages')`);
 const at=loc=>m.nodes.find(n=>n.loc===loc);
 assert.equal(at('PlantA').capAlert.level,'warn');
 assert.ok(Math.abs(at('PlantA').capAlert.util-0.96)<1e-9);
 assert.equal(at('PlantB').capAlert.level,'crit');
 assert.equal(at('PlantC').capAlert,null,'93% — ниже порога 95%, треугольника нет');
 assert.equal(at('PlantC').capacity.rs,'RS_93','плашка % при этом остаётся');
 assert.equal(at('WH1').capAlert.level,'warn');
 assert.equal(at('WH1').capAlert.cap.isLogistics,true);
 assert.equal(m.nodes.find(n=>n.key.startsWith('ORDER:')).capAlert,null);
 const host=a.d.getElementById('chainInteractiveGraph');
 assert.equal(host.querySelectorAll('.gv-cap-alert-warn').length,2,'жёлтые: PlantA и WH1');
 assert.equal(host.querySelectorAll('.gv-cap-alert-crit').length,1,'красный: PlantB');
 const nodeOf=loc=>[...host.querySelectorAll('[data-gv-node]')].find(n=>n.textContent.includes(loc));
 assert.ok(nodeOf('PlantA').querySelector('.gv-cap-badge'),'плашка % рядом с треугольником');
 assert.equal(nodeOf('PlantC').querySelector('[data-gv-alert]'),null);
 // Клик по жёлтому треугольнику производства → блок «Мощности цехов».
 nodeOf('PlantA').querySelector('[data-gv-alert]').dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));
 await a.tick();
 assert.equal(a.ev('TREE_VIEW_MODE'),'prod_res');
 assert.equal(a.ev('TREE_FOCUSED_KEY'),'RS_96');
 // Возврат в эшелоны и клик по складскому треугольнику → «Мощности складов».
 a.ev(`TREE_VIEW_MODE='stages';TREE_FOCUSED_KEY=null;render()`);await a.tick();
 const host2=a.d.getElementById('chainInteractiveGraph');
 const wh=[...host2.querySelectorAll('[data-gv-node]')].find(n=>n.textContent.includes('WH1'));
 wh.querySelector('[data-gv-alert]').dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));
 await a.tick();
 assert.equal(a.ev('TREE_VIEW_MODE'),'log_res');
 assert.equal(a.ev('TREE_FOCUSED_KEY'),'WH1');
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('дорожки: те же объекты и реальные и предположительные связи, переход к строкам',async t=>{
 const a=await app(t);await a.go('tree');const net=a.json(`makeOrderGraph(DS.ops,DS.orders[0],'stages')`);await a.click('vmSwim');
 const host=a.d.getElementById('chainInteractiveGraph');assert.equal(host.querySelectorAll('[data-gv-node]').length,net.nodes.length);assert.equal(host.querySelectorAll('[data-gv-edge]').length,net.edges.length);
 assert.equal(host.querySelectorAll('.gv-edge-inferred').length,net.edges.filter(e=>e.inferred).length);assert.equal(host.querySelectorAll('.gv-lane').length,net.nodes.length);
 const edge=[...host.querySelectorAll('[data-gv-edge]')].find(e=>(e.getAttribute('aria-label')||'').includes('Truck'));assert.ok(edge);edge.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,2);assert.match(a.d.querySelector('.order-cost-strip').textContent,/0,6 млн/);assert.equal(a.d.getElementById('materialBalance'),null);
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
 const edge=[...a.d.querySelectorAll('#chainInteractiveGraph [data-gv-edge]')].find(e=>(e.getAttribute('aria-label')||'').includes('Rail'));assert.ok(edge);edge.dispatchEvent(new a.w.MouseEvent('click',{bubbles:true}));await a.tick();
 assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,1);assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('водопад: топы выровнены по статьям, отрицательные корректировки подписаны, индикатор без ложной обрезки',async t=>{
 const a=await app(t);a.ev(`DS.ops=[
 {o:4073,p:0,type:'procurement',oid:'A',pl:'Supplier',vd:'Supplier',pr:'M',v:1,cost:90},
 {o:4073,p:0,type:'procurement',oid:'B',pl:'Supplier',vd:'Supplier',pr:'M',v:1,cost:-10},
 {o:4073,p:0,type:'procurement',oid:'C',pl:'Other',vd:'Other',pr:'N',v:1,cost:20},
 {o:4073,p:0,type:'production',oid:'D',pl:'Factory',pr:'M',v:1,cost:20},
 {o:4073,p:0,type:'movement',oid:'E',fr:'A',to:'B',tm:'Rail',pr:'M',v:1,cost:10}
 ];DS.orders[0].rev=200;DS.orders[0].cost=150;DS.orders[0].mar=50;`);
 await a.go('tree');await a.click('vmWf');const columns=[...a.d.querySelectorAll('.waterfall-column')];
 assert.equal(columns.length,5);assert.match(columns[1].textContent,/Продукты/);assert.match(columns[1].textContent,/Поставщики/);assert.match(columns[1].textContent,/отрицательных корректировок/);
 assert.match(columns[2].textContent,/Заводы/);assert.match(columns[3].textContent,/Транспорт/);assert.match(columns[3].textContent,/Маршруты/);
 assert.equal(a.d.getElementById('treeClipWarn').style.display,'none');assert.ok(a.d.querySelector('.cost-warning'));assert.equal(a.errors.length,0,a.errors.join('\\n'));
});

test('демо: согласованная цепь каждого заказа и человекочитаемые объекты',async t=>{
 const a=await app(t);a.ev('DS=demoDataset(); SELECTED_ORDER_ID=1;clearF()');await a.go('tree');
 const result=a.json(`(()=>{const ord=DS.orders.find(o=>o.id===1),ops=DS.ops.filter(r=>r.o===1),m=makeOrderGraph(ops,ord,'stages'),bom=makeOrderGraph(ops,ord,'bom');return {ord,ops,m,bom,all:DS.orders.map(o=>({o,ops:DS.ops.filter(r=>r.o===o.id),steps:InplanChain.steps(DS.ops.filter(r=>r.o===o.id)),warnings:InplanChain.businessNetwork(DS.ops.filter(r=>r.o===o.id),o).nodes.filter(n=>n.warning).length}))}})()`);
 assert.ok(result.ord.prod==='FPRL_5');assert.ok(Math.abs(result.ord.sal-5020.6)<.1);
 assert.equal(result.m.nodes.filter(n=>n.stage==='finished').length,2);
 assert.ok(result.m.nodes.every(n=>!/^(Plant|Vendor|Sale|Dispatch)_/.test(n.title)));
 assert.ok(result.m.nodes.every(n=>!n.warning));assert.ok(result.m.edges.filter(e=>e.to.startsWith('ORDER:')).every(e=>!e.inferred));
 assert.ok(result.bom.nodes.every(n=>result.bom.edges.some(e=>e.from===n.key||e.to===n.key)));
 for(const {o,ops,steps,warnings} of result.all){assert.equal(warnings,0,`заказ ${o.id}`);assert.ok(ops.length>0);assert.ok(Math.abs(ops.reduce((s,r)=>s+r.cost,0)-o.cost)<.01);assert.ok(Math.abs(o.rev-o.cost-o.mar)<.01);
   const production=steps.filter(r=>r.type==='production'&&r.pr===o.prod).reduce((s,r)=>s+r.v,0);assert.ok(Math.abs(production-o.sal)<1e-6);
   const shipped=ops.filter(r=>r.type==='movement'&&r.pr===o.prod&&r.to===o.loc).reduce((s,r)=>s+r.v,0);assert.ok(Math.abs(shipped-o.sal)<1e-6);
 }
 const host=a.d.getElementById('chainInteractiveGraph');assert.equal(a.d.getElementById('materialBalance'),null);assert.ok(!host.textContent.includes('оценка'));
 assert.ok([...host.querySelectorAll('.gv-link')].every(e=>e.getAttribute('marker-end')));assert.ok(host.querySelector('.gv-detail').hidden);
 const node=host.querySelector('[data-gv-node]');node.dispatchEvent(new a.w.Event('pointerenter',{bubbles:true}));assert.ok(!host.querySelector('.gv-tooltip').hidden);assert.ok(host.querySelector('.gv-tooltip strong').textContent);node.dispatchEvent(new a.w.Event('pointerleave',{bubbles:true}));assert.ok(host.querySelector('.gv-tooltip').hidden);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('логистика: итоги этапов совпадают с фильтром транспорта и не включают другие затраты',async t=>{
 const a=await app(t);await a.go('lg');let strip=a.d.querySelector('.logistics-stage-totals');assert.ok(strip);assert.match(strip.textContent,/420,00 т/);assert.match(strip.textContent,/587.790,00 ₽/);
 assert.ok(strip.querySelector('[data-logistics-stage="inbound"]'));assert.ok(strip.querySelector('[data-logistics-stage="distrib"]'));
 a.d.querySelector('[data-ltm="Truck"]').click();await a.tick();strip=a.d.querySelector('.logistics-stage-totals');assert.match(strip.textContent,/210,00 т/);assert.match(strip.textContent,/99.750,00 ₽/);
 assert.equal(strip.querySelector('[data-logistics-stage="inbound"]'),null);assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('согласованное распределение: 602 млн тарифной базы превращаются в 532,7 млн детализации без изменения заказа', async t=>{
  const a=await app(t);
  // Это НЕ выгрузка 4899: числа из сообщения иллюстрируют две разные базы.
  // Один физический шаг на двух ресурсах: объём max=100, затраты sum=602 млн.
  const source={name:'Синтетическая сверка',orders:[{id:1,p:0,prod:'FG',loc:'Client',cl:'Тест',dem:100,sal:100,unm:0,cost:532700000,rev:700000000,mar:167300000,cpt:5327000}],ops:[
    {o:1,p:0,t:'pd',oid:'A',pr:'FG',pl:'Plant',rs:'R1',v:100,r:4000000},
    {o:1,p:0,t:'pd',oid:'A',pr:'FG',pl:'Plant',rs:'R2',v:100,r:2020000},
    {o:1,p:0,t:'st',oid:'B',pr:'FG',pl:'Plant',v:100,r:1}
  ]};
  a.ev(`DS=build(${JSON.stringify(source)}); SELECTED_ORDER_ID=1; TREE_VIEW_MODE='stages'; TREE_OP_TYPE_FILTER='all';`);
  await a.go('tree');
  const costs=a.json('InplanChain.costs(DS.ops,DS.orders[0])');
  assert.equal(costs.total,532700000);
  assert.equal(costs.detail,532700000);
  assert.equal(costs.residual,0);
  assert.equal(a.ev('DS.orders[0].costAllocation.basis'),602000000);
  assert.equal(costs.financeGap,0);
  assert.equal(a.ev('InplanChain.steps(DS.ops).find(s=>s.type==="production").v'),100);
  const warn=a.d.querySelector('.order-cost-strip .cost-warning');
  assert.equal(warn,null,'распределённые операции совпадают с итогом');
  assert.match(a.d.getElementById('orderCostAudit').textContent,/База распределения/);
  assert.equal(a.ev('DS.orders[0].costAllocation.adjustment'),-69300000);
  assert.equal(a.ev('DS.orders[0].cost'),532700000,'граф не подменяет исходную себестоимость суммой операций');
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('проверка исходной себестоимости в цепочке: схема датасета, гипотезы без изменения сумм и безопасный вывод',async t=>{
  const a=await app(t);
  a.ev(`DS.src='clickhouse'; DS.schema='data_public_4899'; DS.orders[0].financeVariants=2; CHX.cfg.base='data_public_other';
    CHX.auditOrderCosts=async (id,db)=>({db,orderId:id,...InplanChain.auditSourceCosts([
      {order_id:id,order_operation_id:'<img src=x onerror=alert(1)>',resource:'R1',operation_type:'production',order_operation_volume:100,cost_rate_of_operation:3000,cost_of_demand:300000,revenue:400000,total_margin:100000},
      {order_id:id,order_operation_id:'<img src=x onerror=alert(1)>',resource:'R2',operation_type:'production',order_operation_volume:100,cost_rate_of_operation:3000,cost_of_demand:300000,revenue:400000,total_margin:100000}
    ])});`);
  await a.go('tree');
  assert.match(a.d.getElementById('orderCostAudit').textContent,/разных финансовых наборов: 2/);
  const original=a.json('DS.orders[0]'),costs=a.json('DS.ops.map(r=>r.cost)');
  await a.click('checkOrderCosts');
  const result=a.d.getElementById('orderCostAuditResult');
  assert.match(result.textContent,/data_public_4899/);assert.doesNotMatch(result.textContent,/data_public_other/);
  assert.match(result.textContent,/Гипотеза/);assert.match(result.textContent,/не доказанные дубли/);
  assert.match(result.textContent,/Для синхронизации повторно загрузите версию/);
  assert.equal(result.querySelector('img'),null,'ID исходной операции не исполняется как HTML');
  assert.deepEqual(a.json('DS.orders[0]'),original);assert.deepEqual(a.json('DS.ops.map(r=>r.cost)'),costs);
  assert.equal(a.d.getElementById('checkOrderCosts').disabled,false);
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('асинхронная проверка не переносит результат на другой заказ и честно сообщает об ошибке',async t=>{
  const a=await app(t);
  a.ev(`DS.src='clickhouse';DS.schema='data_public_4899';window.auditResolve=null;CHX.auditOrderCosts=()=>new Promise(resolve=>window.auditResolve=resolve);`);
  await a.go('tree');await a.click('checkOrderCosts');
  assert.equal(a.d.getElementById('checkOrderCosts').disabled,true);
  a.ev(`DS.orders.push({...DS.orders[0],id:4074});SELECTED_ORDER_ID=4074;render();`);await a.tick();
  a.ev(`window.auditResolve({db:'data_public_4899',orderId:4073,...InplanChain.auditSourceCosts([])});`);await a.tick();
  assert.equal(a.d.getElementById('orderCostAuditResult').textContent,'');
  a.ev(`CHX.auditOrderCosts=async()=>{throw new Error('ClickHouse 400: отказ')};`);
  await a.click('checkOrderCosts');
  assert.match(a.d.getElementById('orderCostAuditResult').textContent,/Проверка не выполнена: ClickHouse 400: отказ/);
  assert.equal(a.d.getElementById('checkOrderCosts').disabled,false);
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('единая денежная база: категории, водопад и фильтры используют уже распределённые копейки',async t=>{
 const a=await app(t);
 const ops=[
  {o:1,p:0,t:'pd',oid:'A',pr:'FG',pl:'Plant',rs:'R1',sid:'1',v:10,r:100,allocated:'-2',compound:'-3',sourcePeriod:1},
  {o:1,p:0,t:'pd',oid:'A',pr:'FG',pl:'Plant',rs:'R2',sid:'2',v:10,r:100,allocated:'-2',compound:'-3',sourcePeriod:1},
  {o:1,p:0,t:'mv',oid:'B',pr:'FG',fr:'Plant',to:'Client',sid:'3',v:0,rc:0,r:1,allocated:'-1',compound:'-1',sourcePeriod:1}
 ];
 a.ev(`DS=build(${JSON.stringify({orders:[{id:1,p:0,prod:'FG',loc:'Client',cl:'Test',dem:10,sal:10,unm:0,cost:100.01,rev:200.01,mar:100,sourceCostSigned:'-100.01'}],ops})}); SELECTED_ORDER_ID=1;TREE_OP_TYPE_FILTER='all';TREE_VIEW_MODE='stages';`);
 await a.go('tree');
 assert.equal(a.ev('InplanChain.costs(DS.ops,DS.orders[0]).residual'),0);
 assert.equal(a.ev('DS.ops.reduce((s,o)=>s+Number(o.costCents),0)'),10001);
 assert.equal(a.ev('Math.round(waterfallColumns(DS.ops,DS.orders[0]).filter(c=>!c.total).reduce((s,c)=>s-c.v,0)*100)'),10001);
 assert.match(a.d.getElementById('orderCostAudit').textContent,/База распределения/);
 assert.match(a.d.querySelector('.order-cost-strip').textContent,/Распределённая стоимость/);
 const before=a.json('DS.ops.map(o=>o.costCents)');
 await a.click('fltOpMv');
 assert.deepEqual(a.json('DS.ops.map(o=>o.costCents)'),before,'фильтр не распределяет полный итог заново');
 assert.equal(a.ev('DS.ops.find(o=>o.t==="mv").v'),0);
 assert.equal(a.d.querySelector('.cost-warning'),null);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('заказ без базы: нераспределённая стоимость видна и не создаёт физический поток',async t=>{
 const a=await app(t);
 a.ev(`DS=build({orders:[{id:1,p:0,prod:'FG',loc:'Client',cl:'Test',dem:1,sal:1,unm:0,cost:123.45,rev:200,mar:76.55}],ops:[]});SELECTED_ORDER_ID=1;TREE_VIEW_MODE='stages';TREE_OP_TYPE_FILTER='all';`);
 await a.go('tree');
 assert.equal(a.ev('InplanChain.costs(DS.ops,DS.orders[0]).detail'),123.45);
 assert.equal(a.ev('DS.ops[0].v'),0);assert.equal(a.ev('DS.ops[0].unallocated'),true);
 assert.match(a.d.getElementById('orderCostAudit').textContent,/Нет детализации операций/);
 assert.equal(a.d.querySelector('.cost-warning'),null);
 for(const tab of ['lg','pd','pc','st','tree'])await a.go(tab);
 assert.equal(a.errors.length,0,a.errors.join('\n'));
});
