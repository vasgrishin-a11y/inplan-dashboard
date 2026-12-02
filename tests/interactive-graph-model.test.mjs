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
