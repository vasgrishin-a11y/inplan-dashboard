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

test('4073: настоящий граф и клики по объекту/плечу показывают правильные строки, в том числе коды с подчёркиваниями',async t=>{
  const a=await app(t);await a.go('tree');
  const model=a.json('treeGraphModel(DS.ops,DS.orders[0])');
  assert.equal(model.nodes.length,3);assert.equal(model.edges.length,2);
  let hits=a.d.getElementById('treeCanvas')._h;
  assert.equal(hits.filter(h=>h.h===58).length,3);
  assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,6);
  const hit=hits.find(h=>h.html.includes('Объект: LI_OT_Ekat'));
  assert.ok(hit,'промежуточный склад действительно нарисован');
  hit.cb();await a.tick();
  assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,4,'склад: rail + stock + обе truck строки');
  await a.click('treeResetFocus');
  hits=a.d.getElementById('treeCanvas')._h;
  const truck=hits.find(h=>h.h===18&&h.html.includes('Транспорт: Truck'));
  assert.ok(truck,'подпись реального плеча доступна для выбора');truck.cb();await a.tick();
  assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,2);
  assert.ok(a.d.querySelector('.chain-cost-summary').textContent.includes('587'));
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('все режимы цепочки и фильтры, включая только movement/stock и отсутствие production, доходят до отрисовки',async t=>{
  const a=await app(t);await a.go('tree');
  for(const id of ['fltOpMv','fltOpSt','fltOpPc','fltOpPd','fltOpAll']){
    await a.click(id);
    const c=a.d.getElementById('treeCanvas');assert.equal(typeof c.onmousemove,'function',id);
    if(id==='fltOpSt')assert.equal(c._h.filter(h=>h.h===58).length,2);
    if(id==='fltOpPd')assert.ok(c.getContext('2d').texts.some(s=>s.includes('Нет операций')));
  }
  for(const id of ['vmSwim','vmBOM','vmWf','vmProdRes','vmLogRes','vmStages']){
    await a.click(id);assert.equal(typeof a.d.getElementById('treeCanvas').onmousemove,'function',id);
    if(id==='vmSwim')assert.equal(a.d.getElementById('treeCanvas')._h.filter(h=>h.h===58).length,6);
    if(id==='vmBOM'){
      assert.equal(a.json("treeGraphModel(DS.ops,DS.orders[0],'bom').nodes.filter(n=>!n.group)").length,6);
    }
  }
  await a.click('treeUnitCost');
  assert.ok(a.d.querySelector('.chain-cost-summary').textContent.includes('587'));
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

test('бейдж ограничения ведёт в мощности логистики, карточка по-прежнему выбирает исходные строки',async t=>{
  const a=await app(t);
  a.ev(`DS.capacity=[{rs:'TRUCK_LIMIT',rsName:'Лимит Truck',cat:'route',p:0,avail:0,load:210,free:0,util:1,isBlocked:true,isBottleneck:true,
    locFr:'LI_OT_Ekat',locTo:'LI_FS_66413',locFrList:['LI_OT_Ekat'],locToList:['LI_FS_66413'],prodList:['LI_DF'],unit:'т'}];DS.hasCap=true;`);
  await a.go('tree');
  const hits=a.d.getElementById('treeCanvas')._h;
  const badge=hits.find(h=>h.h===14&&h.html.includes('мощности логистики'));
  assert.ok(badge);badge.cb();await a.tick();
  assert.equal(a.ev('TREE_VIEW_MODE'),'log_res');assert.equal(a.ev('TREE_FOCUSED_KEY'),'TRUCK_LIMIT');
  await a.click('vmStages');
  const card=a.d.getElementById('treeCanvas')._h.find(h=>h.h===58&&h.html.includes('Объект: LI_OT_Ekat'));
  card.cb();await a.tick();assert.equal(a.ev('TREE_VIEW_MODE'),'stages');
  assert.equal(a.d.querySelectorAll('#treeTbl tbody tr').length,4);
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});

test('параллельные маршруты разных видов транспорта имеют отдельные неперекрывающиеся подписи',async t=>{
  const a=await app(t);
  a.ev("DS.ops.push({...DS.ops[3],oid:'A.3.A',tm:'Rail',v:1,cost:10});");
  await a.go('tree');
  const legs=a.d.getElementById('treeCanvas')._h.filter(h=>h.h===18&&h.html.includes('LI_OT_Ekat → LI_FS_66413'));
  assert.equal(legs.length,2);assert.ok(Math.abs(legs[0].y-legs[1].y)>=24);
  assert.equal(a.errors.length,0,a.errors.join('\n'));
});
