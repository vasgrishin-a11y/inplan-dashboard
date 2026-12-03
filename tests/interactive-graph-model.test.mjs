import {test} from 'node:test';
import assert from 'node:assert/strict';
import '../assets/inplan-graph.js';
const G=globalThis.InplanGraph;
const state=()=>({expanded:new Set(),expandedEdges:new Set(),force:new Set(),selected:null,chainOnly:false,all:false});
const graph=(names,edges)=>({nodes:names.map(key=>({key,title:key,role:'Склад'})),edges:edges.map(([from,to],i)=>({key:'e'+i,from,to,v:1,cost:3}))});

test('эшелоны строятся по маршрутам, циклы и обратные связи не теряются',()=>{
 const m=graph(['A','B','C','D','E'],[['A','B'],['B','C'],['C','B'],['C','D'],['D','E'],['E','E']]);
 const l=G.levels(m);
 assert.ok(l.get('A')<l.get('B'));assert.equal(l.get('B'),l.get('C'));
 assert.ok(l.get('C')<l.get('D'));assert.ok(l.get('D')<l.get('E'));
 const path=G.lineage(m,'B');assert.deepEqual([...path.nodes].sort(),['A','B','C','D','E']);assert.equal(path.edges.size,6);
 const view=G.layout(G.project(m,state()));assert.equal(view.nodes.length,5);assert.equal(view.edges.length,6);
});

test('большая сеть: группировка сохраняет все исходные узлы и маршруты, поиск раскрывает заданный узел',()=>{
 const m=graph([...Array.from({length:500},(_,i)=>'S'+i),'Hub'],Array.from({length:500},(_,i)=>['S'+i,'Hub']));
 const s=state();let v=G.project(m,s);
 assert.equal(v.mapping.size,501);assert.equal(v.edges.flatMap(e=>e.originals).length,500);
 const group=v.nodes.find(n=>n.group);assert.ok(group&&group.members.length===497);
 s.force.add('S499');v=G.project(m,s);assert.ok(v.nodes.some(n=>n.key==='S499'));
 let group2=v.nodes.find(n=>n.group);s.expanded.add(group2.key);v=G.project(m,s);
 assert.ok(v.nodes.filter(n=>!n.group).length>=7);assert.equal(v.edges.flatMap(e=>e.originals).length,500);
 s.selected='S499';s.chainOnly=true;v=G.project(m,s);assert.equal(v.nodes.length,2);assert.equal(v.edges.length,1);
});

test('BOM: каждая ветвь раскрывается структурно, поиск открывает предков, все узлы сохранены',()=>{
 const names=['root',...Array.from({length:70},(_,i)=>'part'+i)];
 const m={...graph(names,names.slice(1).map(k=>['root',k])),bom:true},s=state();
 let v=G.projectBom(m,s);assert.equal(v.mapping.size,71);assert.equal(v.nodes.filter(n=>n.group).length,1);assert.equal(v.edges.flatMap(e=>e.originals).length,70);
 s.expanded.add('BOM_CHILD:root:0');v=G.projectBom(m,s);assert.equal(v.nodes.length,5);assert.equal(v.edges.flatMap(e=>e.originals).length,70);
 s.expanded.clear();s.force.add('part69');v=G.projectBom(m,s);assert.ok(v.nodes.some(n=>n.key==='part69'));
});

test('параллельные маршруты сворачиваются без потери сумм и поэтапно раскрываются',()=>{
 const m=graph(['A','B'],Array.from({length:30},()=>['A','B'])),s=state();
 let v=G.bundleParallel(G.project(m,s),s);
 assert.equal(v.edges.length,4);assert.equal(v.edges.flatMap(e=>e.originals).length,30);
 const group=v.edges.find(e=>e.parallelGroup);assert.equal(group.v,27);s.expandedEdges.add(group.key);
 v=G.bundleParallel(G.project(m,s),s);assert.equal(v.edges.length,7);assert.equal(v.edges.flatMap(e=>e.originals).length,30);
});

test('длинная цепь не переполняет стек',()=>{
 const n=15000,m=graph(Array.from({length:n},(_,i)=>String(i)),Array.from({length:n-1},(_,i)=>[String(i),String(i+1)]));
 assert.equal(G.levels(m).get(String(n-1)),n-1);
});

test('глубокая сеть группируется по диапазонам и не превращает скрытые маршруты в вымышленные петли',()=>{
 const n=1000,m=graph(Array.from({length:n},(_,i)=>'N'+i),Array.from({length:n-1},(_,i)=>['N'+i,'N'+(i+1)]));
 const v=G.project(m,state());assert.equal(v.mapping.size,n);assert.ok(v.nodes.length<300);
 assert.ok(v.nodes.some(x=>x.group&&x.internalEdges>0));
 assert.ok(v.edges.every(e=>e.from!==e.to));
 assert.equal(v.edges.flatMap(e=>e.originals).length+v.nodes.reduce((sum,n)=>sum+(n.internalEdges||0),0),n-1);
});

test('цепочка от локации спроса: зеркальная раскладка не меняет направление реальных маршрутов',()=>{
 const m=graph(['A','B','C'],[['A','B'],['B','C']]);const p=G.project(m,state());
 const v=G.layout(p,{reverseLayout:true}),n=Object.fromEntries(v.nodes.map(n=>[n.key,n]));
 assert.ok(n.C.x<n.B.x&&n.B.x<n.A.x);assert.deepEqual(v.edges.map(e=>[e.source.key,e.target.key]),[['A','B'],['B','C']]);
 const normal=G.layout(p);assert.ok(normal.nodes.find(n=>n.key==='A').x<normal.nodes.find(n=>n.key==='C').x);
});

test('старые бизнес-колонки: реальная топология, циклы и направления не зависят от роли',()=>{
 const m=graph(['clientSite','factory','other','supplier'],[['supplier','factory'],['factory','clientSite'],['factory','other'],['other','factory'],['other','other']]);
 m.nodes.forEach((n,i)=>{n.classicLevel=[0,1,2,3][i]});
 const p=G.project(m,state(),{classicStages:true}),v=G.layout(p,{classicStages:true});
 const n=Object.fromEntries(v.nodes.map(x=>[x.key,x]));
 assert.ok(n.clientSite.x<n.factory.x&&n.factory.x<n.other.x&&n.other.x<n.supplier.x);
 assert.ok(n.clientSite.y>=v.context.y+v.context.h,'карточка клиента не перекрывает объект спроса');
 assert.deepEqual(v.columns.map(c=>c.title),['1. Клиент и отгрузка','2. Выпуск / запасы','3. Другие объекты','4. Поставщики / закупка']);
 assert.deepEqual(v.edges.map(e=>[e.source.key,e.target.key]),m.edges.map(e=>[e.from,e.to]));
 assert.equal(v.edges.flatMap(e=>e.originals).length,5);
});

test('клиент показан отдельно даже без объекта спроса, группировка не теряет реальные маршруты',()=>{
 const m=graph([...Array.from({length:30},(_,i)=>'S'+i),'target'],Array.from({length:30},(_,i)=>['S'+i,'target']));
 m.nodes.forEach(n=>n.classicLevel=n.key==='target'?1:3);
 const s=state(),p=G.project(m,s,{classicStages:true}),v=G.layout(p,{classicStages:true});
 assert.equal(v.columns[0].title,'1. Клиент и отгрузка');assert.equal(v.mapping.size,31);
 assert.equal(v.edges.flatMap(e=>e.originals).length,30);assert.ok(v.nodes.some(n=>n.group));
 assert.ok(v.nodes.every(n=>n.x>v.columns[0].x));
 s.force.add('S29');assert.ok(G.project(m,s,{classicStages:true}).nodes.some(n=>n.key==='S29'));
});

test('геометрия 30 ноября: узкие карточки распределяются по высоте без обрезания петель',()=>{
 const m=graph(['client','factoryA','factoryB','supplier'],[['supplier','supplier'],['factoryA','factoryB']]);
 m.nodes.forEach((n,i)=>{n.classicLevel=[0,1,1,3][i]});
 const v=G.layout(G.project(m,state(),{classicStages:true}),{classicStages:true,availableWidth:1100});
 assert.equal(v.context.w,184);assert.equal(v.context.h,48);assert.ok(v.height>=620);
 const [a,b]=v.nodes.filter(n=>n.classicLevel===1);assert.equal(a.x,b.x);assert.ok(b.y-a.y>150);
 assert.ok(Math.abs((a.y+b.y+a.h)/2-(v.height/2+10))<1);
 const supplier=v.nodes.find(n=>n.key==='supplier');assert.ok(v.width>=supplier.x+supplier.w+190);
 assert.equal(v.edges.length,2);
});

test('логистические ленты: толщина зависит от объёма, сохраняются нулевые и обратные потоки',()=>{
 assert.equal(G.flowWidth(0,100),2);assert.equal(G.flowWidth(100,100),18);
 assert.ok(G.flowWidth(10,100)<G.flowWidth(80,100));assert.equal(G.flowWidth(-50,100),9);
 assert.ok(Number.isFinite(G.flowWidth(0,0)));
 const m=graph(['A','B','C'],[['A','B'],['B','A'],['C','C']]);
 const v=G.layout(G.project(m,state()),{flow:true,availableWidth:1100});
 assert.deepEqual(v.edges.map(e=>[e.source.key,e.target.key]),[['A','B'],['B','A'],['C','C']]);
 assert.ok(v.width>=v.nodes.find(n=>n.key==='C').x+184+190);
});

test('BOM: первоначальный обзор раскрывает первые уровни, остальное сохраняется в ветвях',()=>{
 const names=['root',...Array.from({length:70},(_,i)=>'part'+i)],m={...graph(names,names.slice(1).map(k=>['root',k])),bom:true},s=state();
 let v=G.projectBom(m,s,{previewBom:true});assert.equal(v.mapping.size,71);
 assert.equal(v.nodes.filter(n=>!n.group).length,4);const group=v.nodes.find(n=>n.group);assert.ok(group&&group.members.length===67);
 s.expanded.add(group.key);v=G.projectBom(m,s,{previewBom:true});assert.equal(v.nodes.filter(n=>!n.group).length,7);
 s.expanded.clear();s.bomCollapsed=true;v=G.projectBom(m,s,{previewBom:true});assert.equal(v.nodes.filter(n=>!n.group).length,1);
});

test('группировка параллельных связей не смешивает реальные и предположительные',()=>{
 const edges=Array.from({length:14},(_,i)=>({key:'e'+i,from:'a',to:'b',inferred:i%2===0,v:1,cost:0,originals:[{key:'e'+i,inferred:i%2===0}]}));
 const r=G.bundleParallel({nodes:[],edges},{expandedEdges:new Set()});
 assert.ok(r.edges.some(e=>e.inferred&&e.parallelGroup));assert.ok(r.edges.some(e=>!e.inferred&&e.parallelGroup));
 assert.ok(r.edges.every(e=>e.originals.every(o=>!!o.inferred===!!e.inferred)));
});
