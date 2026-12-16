/* Interactive layered SVG graph shared by order chains, BOM and logistics.
   No data allocation: projection retains every source node and source edge. */
(function(root){
  'use strict';
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const num=v=>Number.isFinite(Number(v))?Number(v):0;
  const fmt=v=>num(v).toLocaleString('ru-RU',{maximumFractionDigits:2});
  const states=new Map();
  function stateFor(key){
    if(!states.has(key)){
      if(states.size>=20)states.delete(states.keys().next().value);
      states.set(key,{expanded:new Set(),force:new Set(),selected:null,query:'',page:0,metric:'vol',camera:null,chainOnly:false,all:false,expandedEdges:new Set()});
    }
    return states.get(key);
  }
  // Iterative Kosaraju + condensation DAG: cycles do not push downstream sites
  // into a single arbitrary column, and deep BOMs do not overflow the stack.
  function levels(model){
    const adj=new Map(),rev=new Map();model.nodes.forEach(n=>{adj.set(n.key,[]);rev.set(n.key,[])});
    model.edges.forEach(e=>{if(adj.has(e.from)&&adj.has(e.to)){adj.get(e.from).push(e.to);rev.get(e.to).push(e.from)}});
    const seen=new Set(),order=[];
    for(const n of model.nodes){
      if(seen.has(n.key))continue;
      seen.add(n.key);const stack=[{key:n.key,i:0}];
      while(stack.length){const top=stack[stack.length-1],next=adj.get(top.key);
        if(top.i<next.length){const k=next[top.i++];if(!seen.has(k)){seen.add(k);stack.push({key:k,i:0})}}
        else{order.push(top.key);stack.pop()}
      }
    }
    const component=new Map(),groups=[];
    for(let i=order.length-1;i>=0;i--){
      const start=order[i];if(component.has(start))continue;
      const id=groups.length,group=[],stack=[start];component.set(start,id);
      while(stack.length){const k=stack.pop();group.push(k);for(const v of rev.get(k))if(!component.has(v)){component.set(v,id);stack.push(v)}}
      groups.push(group);
    }
    const dag=groups.map(()=>new Set()),degree=groups.map(()=>0),rank=groups.map(()=>0);
    model.edges.forEach(e=>{const a=component.get(e.from),b=component.get(e.to);if(a!==undefined&&b!==undefined&&a!==b&&!dag[a].has(b)){dag[a].add(b);degree[b]++}});
    const queue=[];degree.forEach((d,i)=>{if(!d)queue.push(i)});
    for(let i=0;i<queue.length;i++){const a=queue[i];for(const b of dag[a]){rank[b]=Math.max(rank[b],rank[a]+1);if(--degree[b]===0)queue.push(b)}}
    return new Map(model.nodes.map(n=>[n.key,rank[component.get(n.key)]]));
  }
  function lineage(model,selected){
    const nodes=new Set(),edges=new Set(),up=new Map(),down=new Map();
    model.nodes.forEach(n=>{up.set(n.key,[]);down.set(n.key,[])});
    model.edges.forEach(e=>{if(up.has(e.to)&&down.has(e.from)){up.get(e.to).push(e);down.get(e.from).push(e)}});
    const edge=model.edges.find(e=>e.key===selected);
    const start=edge?[edge.from,edge.to]:up.has(selected)?[selected]:[];
    for(const map of [up,down]){
      const seen=new Set(start),queue=start.slice();
      for(let i=0;i<queue.length;i++){const k=queue[i];nodes.add(k);for(const e of map.get(k)||[]){edges.add(e.key);const v=map===up?e.from:e.to;if(!seen.has(v)){seen.add(v);queue.push(v)}}}
    }
    if(edge)edges.add(edge.key);
    return {nodes,edges};
  }
  function project(model,state,options={}){
    // Classic order view groups by observed business role, not by an inferred
    // recipe or a fabricated customer-to-supplier relationship.
    const rank=options.classicStages?new Map(model.nodes.map(n=>[n.key,n.classicLevel??2])):levels(model),buckets=new Map(),mapping=new Map(),nodes=[];
    const path=state.chainOnly&&state.selected?lineage(model,state.selected):null;
    const active=path&&path.nodes.size?model.nodes.filter(n=>path.nodes.has(n.key)):model.nodes;
    let maxRank=0;active.forEach(n=>{maxRank=Math.max(maxRank,rank.get(n.key)||0)});
    // Extremely deep networks are partitioned into level ranges. The ranges are
    // visual groups only; original edges and their directions remain attached.
    const span=state.all?1:Math.max(1,Math.ceil((maxRank+1)/40));
    const level=n=>Math.floor((rank.get(n.key)||0)/span);
    active.forEach(n=>{const k=JSON.stringify([level(n),n.role||'Объекты']);if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(n)});
    const add=n=>{nodes.push({...n,level:level(n),members:[n.key]});mapping.set(n.key,n.key)};
    const emit=(list,bucket)=>{
      if(list.length<=6||state.all){list.forEach(add);return}
      // Search results and selected nodes remain visible even inside a group.
      const forced=list.filter(n=>state.force.has(n.key)||n.key===state.selected),rest=list.filter(n=>!state.force.has(n.key)&&n.key!==state.selected);
      forced.forEach(add);let offset=0;
      while(rest.length-offset>6){
        rest.slice(offset,offset+3).forEach(add);offset+=3;
        const key='GROUP:'+JSON.stringify([bucket,offset-3]);
        if(state.expanded.has(key))continue;
        const tail=rest.slice(offset),group={key,group:true,title:(tail[0].role||'Объекты')+' · ещё '+tail.length,role:'Раскрываемая группа',level:level(tail[0]),members:tail.map(n=>n.key),cost:tail.reduce((s,n)=>s+num(n.cost),0),details:[tail.length+' объектов скрыты только визуально. Клик раскрывает следующие объекты и их реальные связи.']};
        nodes.push(group);tail.forEach(n=>mapping.set(n.key,key));return;
      }
      rest.slice(offset).forEach(add);
    };
    buckets.forEach((list,key)=>emit(list.slice().sort((a,b)=>a.title.localeCompare(b.title,'ru',{numeric:true})),key));
    const edges=new Map(),projectedNodes=new Map(nodes.map(n=>[n.key,n]));
    model.edges.forEach(e=>{
      if(path&&path.nodes.size&&!path.edges.has(e.key))return;
      const from=mapping.get(e.from),to=mapping.get(e.to);if(!from||!to)return;
      const grouped=from!==e.from||to!==e.to;
      if(grouped&&from===to){const group=projectedNodes.get(from);if(group)group.internalEdges=(group.internalEdges||0)+1;return}
      const key=grouped?'BUNDLE:'+JSON.stringify([from,to,!!e.inferred]):e.key;
      if(!edges.has(key))edges.set(key,{...e,key,from,to,v:0,cost:0,originals:[],grouped});
      const edge=edges.get(key);edge.v+=num(e.v);edge.cost+=num(e.cost);edge.originals.push(e);
    });
    return {nodes,edges:[...edges.values()],mapping};
  }
  function projectBom(model,state,options={}){
    if((model.nodes.length<=25&&!state.bomCollapsed) || state.all)return project({...model,nodes:model.nodes.map(n=>({...n,role:n.role||'Состав'}))},{...state,all:true});
    const path=state.chainOnly&&state.selected?lineage(model,state.selected):null;
    const allowed=path&&path.nodes.size?path.nodes:null;
    const all=new Map(model.nodes.map(n=>[n.key,n])),children=new Map(),parents=new Map();
    model.edges.forEach(e=>{if(!children.has(e.from))children.set(e.from,[]);children.get(e.from).push(e.to);if(!parents.has(e.to))parents.set(e.to,[]);parents.get(e.to).push(e.from)});
    // A search match opens its actual ancestor path, not all peers.
    const forcedPath=new Set(state.force);
    state.force.forEach(key=>{const seen=new Set([key]),q=[key];for(let i=0;i<q.length;i++)for(const p of parents.get(q[i])||[])if(!seen.has(p)){seen.add(p);forcedPath.add(p);q.push(p);state.expanded.add('BOM_CHILD:'+p+':0')}});
    const roots=model.nodes.filter(n=>!parents.has(n.key)),queue=roots.map(n=>({key:n.key,level:0})),seen=new Set(),nodes=[],mapping=new Map();
    for(let i=0;i<queue.length;i++){
      const {key,level}=queue[i];if(seen.has(key)||!all.has(key)||(allowed&&!allowed.has(key)))continue;seen.add(key);
      const n=all.get(key);nodes.push({...n,level,members:[key]});mapping.set(key,key);
      const kids=(children.get(key)||[]).filter(k=>!allowed||allowed.has(k));if(!kids.length)continue;
      if(allowed){kids.forEach(k=>queue.push({key:k,level:level+1}));continue}
      let offset=options.previewBom&&!state.bomCollapsed&&level<2?Math.min(3,kids.length):0;
      while(offset<kids.length&&state.expanded.has('BOM_CHILD:'+key+':'+offset))offset+=3;
      const visible=new Set(kids.slice(0,offset));kids.forEach(k=>{if(forcedPath.has(k))visible.add(k)});
      kids.filter(k=>visible.has(k)).forEach(k=>queue.push({key:k,level:level+1}));
      const hidden=kids.filter(k=>!visible.has(k));if(!hidden.length)continue;
      const groupKey='BOM_CHILD:'+key+':'+offset;
      const members=[],todo=hidden.slice(),local=new Set();
      while(todo.length){const k=todo.pop();if(local.has(k)||seen.has(k)||!all.has(k))continue;local.add(k);members.push(k);for(const ch of children.get(k)||[])todo.push(ch)}
      nodes.push({key:groupKey,group:true,title:'Вложенный состав · '+members.length,role:'Ветвь состава',level:level+1,members,details:['Раскройте реальные вложенные операции; группировка не означает маршрут.']});
      members.forEach(k=>{if(!mapping.has(k))mapping.set(k,groupKey)});
    }
    // Orphans/cycles remain visible instead of silently disappearing.
    model.nodes.forEach(n=>{if(!mapping.has(n.key)&&(!allowed||allowed.has(n.key))){nodes.push({...n,level:0,members:[n.key]});mapping.set(n.key,n.key)}});
    const edges=new Map();model.edges.forEach(e=>{if(allowed&&!path.edges.has(e.key))return;const from=mapping.get(e.from),to=mapping.get(e.to);if(!from||!to||from===to)return;
      const grouped=from!==e.from||to!==e.to,key=grouped?'BUNDLE:'+JSON.stringify([from,to]):e.key;
      if(!edges.has(key))edges.set(key,{...e,key,from,to,v:0,cost:0,originals:[],grouped});
      const a=edges.get(key);a.v+=num(e.v);a.cost+=num(e.cost);a.originals.push(e);
    });
    return {nodes,edges:[...edges.values()],mapping};
  }
  function bundleParallel(projection,state){
    const byPair=new Map(),output=[];
    projection.edges.forEach(e=>{const pair=JSON.stringify([e.from,e.to,!!e.inferred]);if(!byPair.has(pair))byPair.set(pair,[]);byPair.get(pair).push(e)});
    byPair.forEach((edges,pair)=>{
      if(edges.length<=6){output.push(...edges);return}
      let offset=0;
      while(edges.length-offset>6){
        output.push(...edges.slice(offset,offset+3));offset+=3;
        const key='PARALLEL:'+JSON.stringify([pair,offset]);
        if(state.expandedEdges.has(key))continue;
        const rest=edges.slice(offset),originals=rest.flatMap(e=>e.originals);
        output.push({key,from:rest[0].from,to:rest[0].to,grouped:true,parallelGroup:true,inferred:!!rest[0].inferred,originals,
          v:rest.reduce((s,e)=>s+num(e.v),0),cost:rest.reduce((s,e)=>s+num(e.cost),0)});
        return;
      }
      output.push(...edges.slice(offset));
    });
    return {...projection,edges:output};
  }
  const flowColor=stage=>({client:'#0d9f6e',stock:'#7658c9',supplier:'#f09135',finished:'#1451ff',semi:'#a5246c',transport:'#6f74ff',other:'#6f74ff'}[stage]||'#6689d6');
  const flowWidth=(v,max)=>Math.max(2,18*(max>0?Math.min(1,Math.abs(num(v))/max):0));
  function layout(model,options={}){
    const cols=new Map();model.nodes.forEach(n=>{if(!cols.has(n.level))cols.set(n.level,[]);cols.get(n.level).push(n)});
    // The customer is context only, never an endpoint of a physical edge.
    if(options.classicStages&&!cols.has(0))cols.set(0,[]);
    if(options.businessOrder)for(let i=0;i<4;i++)if(!cols.has(i))cols.set(i,[]);
    const pairs=new Map();model.edges.forEach(e=>{const k=JSON.stringify([e.from,e.to]);if(!pairs.has(k))pairs.set(k,[]);pairs.get(k).push(e)});
    let parallel=1;pairs.forEach(es=>{parallel=Math.max(parallel,es.length);es.forEach((e,i)=>e.lane=i-(es.length-1)/2)});
    const result=model.nodes.map(n=>({...n})),byKey=new Map(result.map(n=>[n.key,n]));
    const ordered=[...cols].sort((a,b)=>a[0]-b[0]);
    if(options.objectLanes){
      const nodeW=184,nodeH=48,left=190,columnW=Math.max(220,((options.availableWidth||1100)-left-40-nodeW)/3),rowH=76;
      const sorted=result.slice().sort((a,b)=>(a.level-b.level)||(a.title||'').localeCompare(b.title||'','ru',{numeric:true}));
      sorted.forEach((n,i)=>Object.assign(n,{x:left+n.level*columnW,y:62+i*rowH,w:nodeW,h:nodeH}));
      const edges=model.edges.map(e=>({...e,source:byKey.get(e.from),target:byKey.get(e.to)}));
      let width=Math.max(options.availableWidth||1100,left+3*columnW+nodeW+45);
      edges.forEach(e=>{if(e.source.x===e.target.x)width=Math.max(width,e.source.x+nodeW+190+Math.abs(e.lane||0)*28)});
      return {...model,nodes:result,edges,width,height:Math.max(240,70+sorted.length*rowH),lanes:sorted.map(n=>({y:n.y-8,h:rowH,title:n.title})),columns:['Заказ','Производство ГП','Полуфабрикаты','Закупки сырья'].map((title,i)=>({x:left+i*columnW,center:nodeW/2,title}))};
    }
    if(options.classicStages||options.compactBom||options.flow){
      // Match the 30 November diagram: narrow cards, centered and evenly
      // distributed across the full height of each populated business column.
      const nodeW=options.compactBom?160:options.businessOrder?220:184,nodeH=48,canvasW=Math.max(340,options.availableWidth||1100);
      const columnW=ordered.length>1?Math.max(options.compactBom?225:272,(canvasW-80-nodeW)/(ordered.length-1)):272;
      const maxItems=ordered.reduce((max,[rank,list])=>Math.max(max,list.length+(options.classicStages&&!options.businessOrder&&rank===0?1:0)),1);
      const height=Math.max(620,100+maxItems*Math.max(72,parallel*18+54));
      const slotY=(i,count)=>65+(i+.5)*(height-110)/count-nodeH/2;
      let context=null;
      ordered.forEach(([rank,list],ci)=>{
        const x=40+ci*columnW,hasContext=options.classicStages&&!options.businessOrder&&rank===0,count=list.length+(hasContext?1:0);
        if(hasContext)context={x,y:slotY(0,count),w:nodeW,h:nodeH};
        list.forEach((n,i)=>Object.assign(byKey.get(n.key),{x,y:slotY(i+(hasContext?1:0),count),w:nodeW,h:nodeH}));
      });
      const titles=options.businessOrder?['Заказ','Производство ГП','Полуфабрикаты','Закупки сырья']:['Клиент и отгрузка','Выпуск / запасы','Другие объекты','Поставщики / закупка'];
      const edges=model.edges.map(e=>({...e,source:byKey.get(e.from),target:byKey.get(e.to)}));
      let graphWidth=Math.max(340,80+(ordered.length-1)*columnW+nodeW);
      // Keep same-column arcs and self-loops in the fitted view, including the
      // outermost column; no route should disappear beyond the SVG bounds.
      edges.forEach(e=>{if(e.source.x===e.target.x){const bend=e.source.x+nodeW+(e.from===e.to?190:80+Math.abs(e.lane||0)*28);graphWidth=Math.max(graphWidth,bend+35)}});
      return {...model,context,nodes:result,edges,width:graphWidth,height,
        columns:ordered.map(([level],i)=>({x:40+i*columnW,center:nodeW/2,title:options.classicStages?(level+1)+'. '+(titles[level]||'Объекты'):options.compactBom?'Уровень '+(level+1):'Шаг сети '+(level+1)}))};
    }
    const row=Math.max(148,parallel*30+100),nodeW=230,nodeH=108,columnW=options.decomposition?350:480;
    let maxHeight=280;
    ordered.forEach(([rank,list],ci)=>{if(options.decomposition)list.sort((a,b)=>(a.stageOrder??99)-(b.stageOrder??99));list.forEach((n,i)=>{const y=80+i*row;Object.assign(byKey.get(n.key),{x:40+(options.reverseLayout?cols.size-1-ci:ci)*columnW,y,w:nodeW,h:nodeH});maxHeight=Math.max(maxHeight,y+nodeH+70)})});
    return {...model,nodes:result,edges:model.edges.map(e=>({...e,source:byKey.get(e.from),target:byKey.get(e.to)})),width:Math.max(340,80+(cols.size-1)*columnW+nodeW),height:maxHeight,columns:ordered.map(([level,list],i)=>({x:40+(options.reverseLayout?cols.size-1-i:i)*columnW,title:options.decomposition?(['Клиент / заказ','Бизнес-эшелоны','Объекты и маршруты','Операции'][i]||'Состав'):options.bom?(i?'Вложенные операции':'Состав операций'):[...new Set(list.map(n=>n.role).filter(Boolean))].join(' / ')||'Объекты'}))};
  }
  function mount(host,model,options={}){
    if(!host)return;
    const state=stateFor(options.stateKey||host.id),width=()=>host.clientWidth||1100,height=options.compactBom||options.flow||options.classicStages||options.objectLanes?620:options.bom||options.decomposition?720:540;
    const compact=!!(options.classicStages||options.compactBom||options.flow||options.objectLanes);
    const orderContext=options.orderContext||{},originalNodes=new Map(model.nodes.map(n=>[n.key,n])),originalEdges=new Map(model.edges.map(e=>[e.key,e]));
    if(options.metric)state.metric=options.metric;
    if(Object.prototype.hasOwnProperty.call(options,'selectedKey'))state.selected=options.selectedKey||null;
    if(state.selected&&!originalNodes.has(state.selected)&&!originalEdges.has(state.selected))state.selected=null;
    let view,svg,world,drag=null;
    const money=v=>fmt(v)+' ₽',volume=v=>fmt(v)+' т';
    const edgeValue=e=>e.inferred?(e.v?volume(e.v):''):options.decomposition?'Состав заказа':options.bom?'Вложенность состава':state.metric==='cost'?money(e.cost):volume(e.v);
    const nodeValue=n=>state.metric==='cost'?(n.costMetric||(n.cost?money(n.cost)+(options.bom?' · вложенные / локальные':' · на объекте'):'Затраты не оценены / отсутствуют')):(n.metric||'Локальные операции — в деталях');
    const setTransform=()=>{if(world&&state.camera)world.setAttribute('transform',`translate(${state.camera.x} ${state.camera.y}) scale(${state.camera.k})`);const label=host.querySelector('[data-gv-scale]');if(label)label.textContent=Math.round((state.camera?.k||1)*100)+'%'};
    const fit=(readable=false)=>{const k=Math.min(1,(width()-24)/view.width,(height-24)/view.height);state.camera={k:readable?Math.max(.65,k):Math.max(.01,k),x:12,y:12};setTransform()};
    const zoom=(factor,cx=width()/2,cy=height/2)=>{const old=state.camera,k=Math.max(.02,Math.min(3,old.k*factor));state.camera={k,x:cx-(cx-old.x)*k/old.k,y:cy-(cy-old.y)*k/old.k};setTransform()};
    const center=key=>{const mapped=view.mapping.get(key)||key,n=view.nodes.find(n=>n.key===mapped);if(n){state.camera={k:1,x:width()/2-n.x-n.w/2,y:height/2-n.y-n.h/2};setTransform()}};
    function select(key){
      state.selected=state.selected===key?null:key;state.chainOnly=false;draw();
      if(!state.selected){options.onClear?.();return}
      const edge=originalEdges.get(key),node=originalNodes.get(key);
      if(edge)options.onEdge?.(edge);else if(node)options.onNode?.(node);
    }
    function draw(){
      view=layout(bundleParallel(model.bom?projectBom(model,state,{previewBom:options.compactBom}):project(model,state,options),state),{...options,availableWidth:width()});
      const path=state.selected?lineage(model,state.selected):null;
      const maxFlow=view.edges.reduce((max,e)=>Math.max(max,Math.abs(num(e.v))),0);
      const matches=state.query.trim()?model.nodes.filter(n=>[n.title,n.role,n.search,...(n.details||[])].join(' ').toLocaleLowerCase().includes(state.query.trim().toLocaleLowerCase())):[];
      const count=Math.max(1,Math.ceil(matches.length/40));state.page=Math.min(state.page,count-1);
      const results=matches.slice(state.page*40,state.page*40+40);
      host.innerHTML=`<div class="gv-toolbar"><div class="seg"><button type="button" class="btn ${state.metric==='vol'?'p':''}" data-gv-metric="vol">Объёмы</button><button type="button" class="btn ${state.metric==='cost'?'p':''}" data-gv-metric="cost">Затраты</button></div>
        <button type="button" class="btn" data-gv-fit>Вписать схему</button><button type="button" class="btn" data-gv-one>1:1</button><button type="button" class="btn" data-gv-zoom="1.25" aria-label="Приблизить">+</button><button type="button" class="btn" data-gv-zoom="0.8" aria-label="Отдалить">−</button><span data-gv-scale></span>
        <button type="button" class="btn" data-gv-chain ${state.selected?'':'disabled'}>${state.chainOnly?'Вся сеть':'Цепочка выбранного'}</button><button type="button" class="btn" data-gv-clear>Сбросить выбор</button>
        <button type="button" class="btn" data-gv-collapse>Свернуть группы</button><button type="button" class="btn" data-gv-all title="Все узлы; параллельные маршруты раскрываются отдельно">Раскрыть все узлы</button>
        ${options.hideSearch?'':`<label>${options.bom?'Найти ID / материал / объект':'Найти объект / материал'} <input type="search" data-gv-query value="${esc(state.query)}"></label><button type="button" class="btn" data-gv-find>Найти</button>`}</div>
        <div class="gv-status" aria-live="polite">${model.nodes.length} объектов / операций · ${model.edges.length} связей${model.nodes.length?'':' · нет данных для отображения'} · на схеме ${view.nodes.filter(n=>!n.group).length} объектов и ${view.nodes.filter(n=>n.group).length} групп. ${options.decomposition?'От клиента к группам операций: линии показывают состав, а не физический маршрут или материальный баланс.':options.bom?'Линии — вложенность состава, не физические поставки.':options.businessOrder||options.objectLanes?'Сплошные линии — перемещения; пунктир — предположительные связи по заказу, не подтверждающие рецептуру.':options.flow?'Толщина линии пропорциональна объёму плеча, с минимальной шириной; и линии, и стрелки показывают реальные маршруты. Вход и выход объекта не являются балансом.':options.classicStages?'Клиент и отгрузка — сведения о заказе, без выдуманной связи с объектами. Группы показывают роли, а стрелки — только фактическое направление перемещения. Пунктир и сплошные линии показывают реальные маршруты.':options.reverseLayout?'Схема от локации спроса к источникам; стрелки показывают фактическое направление перемещения. Роль объекта основана на данных операций.':'Стрелки — реальные перемещения. Эшелоны следуют направлениям, роли подписаны в узлах.'} ${view.edges.length>(compact?4:18)?'Подписи стрелок доступны по наведению и выбору; для читаемости общей сети они скрыты. ':''}${options.bom?'':'Объём нескольких плеч не равен уникальной отгрузке. '}Колесо — масштаб, фон — перемещение, Enter — выбор.</div>
        ${!options.hideSearch&&state.query?`<div class="gv-search" aria-live="polite">Найдено: ${matches.length} · страница ${state.page+1}/${count} ${results.map(n=>`<button type="button" class="btn" data-gv-result="${esc(n.key)}">${esc(n.title)}</button>`).join('')}<button type="button" class="btn" data-gv-prev ${state.page?'':'disabled'}>Предыдущие</button><button type="button" class="btn" data-gv-next ${state.page+1<count?'':'disabled'}>Следующие</button></div>`:''}
        <svg class="gv-svg ${compact?'gv-classic':''} ${options.flow?'gv-flow':''} ${options.businessOrder||options.objectLanes?'gv-order':''} ${options.bom||options.decomposition?'gv-bom':''}" viewBox="0 0 ${width()} ${height}" role="group" aria-label="${esc(options.title||'Интерактивное дерево цепочки')}" tabindex="0">
        <defs>${options.flow?view.edges.map((e,i)=>`<linearGradient id="${esc(host.id)}-flow-${i}" gradientUnits="userSpaceOnUse" x1="${e.source.x}" y1="${e.source.y}" x2="${e.from===e.to?e.target.x+100:e.target.x}" y2="${e.target.y}"><stop offset="0" stop-color="${flowColor(e.source.stage)}"/><stop offset="1" stop-color="${flowColor(e.target.stage)}"/></linearGradient>`).join(''):''}<marker id="${esc(host.id)}-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke"/></marker></defs>
        <g data-gv-world>${(view.lanes||[]).map((l,i)=>`<g class="gv-lane"><rect x="0" y="${l.y}" width="${view.width}" height="${l.h}" class="gv-lane-bg"/><text x="12" y="${l.y+30}" class="gv-lane-title"><title>${esc(l.title)}</title>${esc(l.title.length>23?l.title.slice(0,22)+'…':l.title)}</text></g>`).join('')}${view.columns.map(c=>`<text x="${c.x+(compact?(c.center||92):0)}" y="34" ${compact?'text-anchor="middle"':''} class="gv-column">${esc(c.title.slice(0,60))}</text>${compact&&!options.businessOrder&&!options.objectLanes?`<line x1="${c.x+(c.center||92)}" x2="${c.x+(c.center||92)}" y1="48" y2="${view.height-24}" class="gv-column-guide"/>`:''}`).join('')}
        ${options.classicStages&&!options.businessOrder&&!options.objectLanes?`<g class="gv-context"><title>${esc('Сведения о заказе, не физический объект и не маршрут')}</title><rect x="${view.context.x}" y="${view.context.y}" width="${view.context.w}" height="${view.context.h}" rx="4"/><rect class="gv-context-accent" x="${view.context.x+3}" y="${view.context.y+3}" width="4" height="${view.context.h-6}"/><foreignObject x="${view.context.x+10}" y="${view.context.y+5}" width="${view.context.w-18}" height="${view.context.h-10}"><div xmlns="http://www.w3.org/1999/xhtml" class="gv-card"><strong>${esc(orderContext.product||'Материал не указан')}</strong><span>${esc(orderContext.customer||'Клиент не указан')} · ${esc(state.metric==='cost'?money(orderContext.cost):volume(orderContext.shipment))}</span></div></foreignObject></g>`:''}
        ${view.edges.map((e,i)=>{
          const a=e.source,b=e.target,same=a.x===b.x,back=b.x<a.x;
          const sy=a.y+a.h/2,ty=b.y+b.h/2,sx=a.x+a.w,tx=b.x;
          let d,mx,my=(sy+ty)/2+(e.lane||0)*50;
          if(e.from===e.to){const top=compact?Math.max(50,sy-140):sy-140,bottom=compact?Math.min(view.height-35,sy+140):sy+140;d=`M ${sx} ${sy-20} C ${sx+190} ${top}, ${sx+190} ${bottom}, ${sx} ${sy+20}`;mx=sx+100;my=sy}
          else if(same){const bend=Math.max(sx,b.x+b.w)+80+Math.abs(e.lane||0)*28;d=`M ${sx} ${sy} C ${bend} ${sy}, ${bend} ${ty}, ${b.x+b.w} ${ty}`;mx=bend-30}
          else if(back){const start=a.x,end=b.x+b.w,mid=(start+end)/2;d=`M ${start} ${sy} C ${mid} ${sy+(e.lane||0)*80}, ${mid} ${ty+(e.lane||0)*80}, ${end} ${ty}`;mx=mid}
          else{d=`M ${sx} ${sy} C ${(sx+tx)/2} ${sy+(e.lane||0)*80}, ${(sx+tx)/2} ${ty+(e.lane||0)*80}, ${tx} ${ty}`;mx=(sx+tx)/2}
          const lit=!path||e.originals.some(o=>path.edges.has(o.key)),label=e.originals.length>1?(e.inferred?`${e.originals.length} предположительных связей`:`${e.originals.length} маршрутов`):e.leg?[e.leg.tm||'Перемещение',...e.leg.prods.slice(0,2)].join(' · '):e.label||e.tm||e.pr||'Перемещение';
          const selected=state.selected===e.key,showLabel=(!e.inferred||!!e.v)&&(options.flow?(selected||view.edges.length<=18):options.classicStages?(selected||(b.level===0&&view.edges.length<=18)):((!options.bom&&!options.decomposition&&view.edges.length<=18)||selected));
          return `<g class="gv-edge ${e.inferred?'gv-edge-inferred':''} ${options.classicStages&&!options.businessOrder&&!options.objectLanes&&b.level!==0?'gv-edge-intermediate':''} ${lit?'':'gv-dim'} ${selected?'gv-selected':''}" data-gv-edge="${i}" tabindex="0" role="button" aria-label="${esc(label+' · '+edgeValue(e))}"><path class="gv-link" ${options.flow?`style="stroke:url(#${esc(host.id)}-flow-${i});stroke-width:${flowWidth(e.v,maxFlow)}"`: ""} d="${d}" marker-end="url(#${esc(host.id)}-arrow)"/><path d="${d}" class="gv-hit"/>${showLabel?(options.flow?`<rect x="${mx-28}" y="${my-10}" width="56" height="20" rx="3" class="gv-edge-label"/><text x="${mx}" y="${my+4}" text-anchor="middle" class="gv-edge-value">${esc((e.tm||'Маршрут').slice(0,7))}</text>`:options.classicStages?`<rect x="${mx-45}" y="${my-10}" width="90" height="20" rx="3" class="gv-edge-label"/><text x="${mx}" y="${my+4}" text-anchor="middle" class="gv-edge-value">${esc(edgeValue(e))}</text>`:`<rect x="${mx-103}" y="${my-24}" width="206" height="44" rx="6" class="gv-edge-label"/><text x="${mx}" y="${my-6}" text-anchor="middle" class="gv-edge-text">${esc(label.slice(0,29))}</text><text x="${mx}" y="${my+12}" text-anchor="middle" class="gv-edge-value">${esc(edgeValue(e))}</text>`):''}</g>`;
        }).join('')}
        ${view.nodes.map((n,i)=>`<g data-gv-node="${i}" tabindex="0" role="button" aria-label="${esc(n.title+' · '+(n.role||'Объект')+(n.oid?' · ID '+n.oid:'')+(n.group?' · раскрыть группу':''))}" class="gv-node ${n.stage?'gv-stage-'+esc(n.stage):''} ${n.group?'gv-group':''} ${n.capacity?'gv-constrained':''} ${state.selected===n.key?'gv-selected':''} ${path&&!n.members.some(k=>path.nodes.has(k))?'gv-dim':''}"><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${compact?4:9}"/>${compact?`<rect class="gv-node-accent" x="${n.x+3}" y="${n.y+3}" width="4" height="${n.h-6}"/>`:''}<foreignObject x="${n.x+10}" y="${n.y+(compact?5:8)}" width="${n.w-(n.capAlert?89:(compact&&n.capacity?76:20))}" height="${n.h-(compact?10:16)}"><div xmlns="http://www.w3.org/1999/xhtml" class="gv-card">${compact?'':`<small>${esc(n.role||'Объект')}</small>`}<strong>${esc(options.compactBom||options.objectLanes?(n.shortTitle||n.title):n.title)}</strong><span>${esc(n.group?'Раскрыть '+n.members.length+' объектов'+(n.internalEdges?' · внутри '+n.internalEdges+' связей':''):nodeValue(n))}</span></div></foreignObject>${n.warning?`<g class="gv-mismatch"><title>Расхождение ${esc(fmt(n.warning.percent))}%: ${esc(fmt(n.warning.observed))} т и ${esc(fmt(n.warning.expected))} т${n.warning.material?' · '+esc(n.warning.material)+' · '+esc(n.warning.basis||'вход / выход'):' · выпуск и отгрузка'}; не материальный баланс</title><text x="${n.x+n.w-15}" y="${n.y+n.h-5}">⚠</text></g>`:''}${compact&&n.capacity?`<g class="gv-cap-badge" role="button" tabindex="0" data-gv-badge="${i}" aria-label="Открыть ограничение мощности"><rect x="${n.x+n.w-61-(n.capAlert?17:0)}" y="${n.y+5}" width="56" height="16" rx="3"/><text x="${n.x+n.w-33-(n.capAlert?17:0)}" y="${n.y+17}" text-anchor="middle">${n.capacity.isBlocked?'0':esc(fmt(n.capacity.util*100))+'%'}</text></g>`:''}${n.capAlert?`<g class="gv-cap-alert gv-cap-alert-${n.capAlert.level}" role="button" tabindex="0" data-gv-alert="${i}" aria-label="${esc('Предупреждение загрузки мощности: '+(n.capAlert.cap.isBlocked?'блокировка':fmt(n.capAlert.util*100)+'%')+'. Клик — открыть мощности '+(n.capAlert.cap.isLogistics?'складов':'цехов'))}"><title>${esc('Загрузка мощности '+(n.capAlert.cap.isBlocked?'блокировка':fmt(n.capAlert.util*100)+'%')+' · '+(n.capAlert.level==='crit'?'красный порог 99%':'жёлтый порог 95%')+' · клик — открыть мощности '+(n.capAlert.cap.isLogistics?'складов':'цехов'))}</title><path d="M ${n.x+n.w-17.5} ${n.y+20} L ${n.x+n.w-4.5} ${n.y+20} L ${n.x+n.w-11} ${n.y+5} Z"/></g>`:''}</g>`).join('')}</g></svg>
        <div class="gv-detail" aria-live="polite" hidden></div><div class="gv-tooltip" role="tooltip" hidden></div>`;
      svg=host.querySelector('svg');world=host.querySelector('[data-gv-world]');
      if(!state.camera){if(options.objectLanes){state.camera={k:1,x:12,y:12};setTransform()}else fit(model.nodes.length>25&&!options.compactBom&&!options.flow)}else setTransform();
      const detail=host.querySelector('.gv-detail'),selected=originalNodes.get(state.selected)||originalEdges.get(state.selected);
      if(selected){detail.hidden=false;const description=options.describe?.(selected)||selected;detail.innerHTML=`<b>${esc(description.title||description.label||'Маршрут')}</b><div>${(description.details||[]).map(t=>`<div>${esc(t)}</div>`).join('')}</div>${selected.capacity&&!options.badgeOnly?`<button type="button" class="btn" data-gv-capacity>${selected.capacity.isBlocked?'⛔ Блокировка': 'Ограничение'} · ${esc(selected.capacity.rsName||selected.capacity.rs)} — открыть мощности</button>`:''}`}

      host.querySelector('[data-gv-capacity]')?.addEventListener('click',()=>options.onAction?.(selected));
      const tooltip=host.querySelector('.gv-tooltip');
      const placeTip=(el,event)=>{const box=el.getBoundingClientRect(),x=event?.clientX??box.left,y=event?.clientY??box.bottom;tooltip.style.left=Math.max(8,Math.min(x+14,window.innerWidth-330))+'px';tooltip.style.top=Math.max(8,Math.min(y+14,window.innerHeight-220))+'px'};
      const tipFor=(el,item)=>{const desc=item;const rows=[desc.role,desc.metric,...(desc.details||[])].filter(Boolean).slice(0,12);tooltip.innerHTML=`<strong>${esc(desc.title||desc.label||'Связь')}</strong>${rows.map(t=>`<div>${esc(t)}</div>`).join('')}`;tooltip.hidden=false;el.setAttribute('aria-describedby',host.id+'-tooltip');tooltip.id=host.id+'-tooltip'};
      const bindTip=(selector,get)=>host.querySelectorAll(selector).forEach(el=>{const show=e=>{tipFor(el,get(el));placeTip(el,e.type==='focus'?null:e)};el.addEventListener('pointerenter',show);el.addEventListener('pointermove',e=>placeTip(el,e));el.addEventListener('pointerleave',()=>tooltip.hidden=true);el.addEventListener('focus',show);el.addEventListener('blur',()=>tooltip.hidden=true)});
      bindTip('[data-gv-node]',el=>{const node=view.nodes[Number(el.dataset.gvNode)];return !node.group&&options.describe?options.describe(node):node});
      bindTip('[data-gv-edge]',el=>{const e=view.edges[Number(el.dataset.gvEdge)];return e.originals.length===1?(options.describe?.(e.originals[0])||e.originals[0]):{title:e.source.title+' → '+e.target.title,details:[e.inferred?'Предположительные связи':'Маршруты',e.originals.length+' связей',edgeValue(e)]}});
      const activate=(selector,fn)=>host.querySelectorAll(selector).forEach(el=>{el.onclick=()=>fn(el);el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();fn(el)}}});
      host.querySelectorAll('[data-gv-badge]').forEach(el=>{const open=e=>{e.stopPropagation();if(e.type==='keydown'&&!['Enter',' '].includes(e.key))return;if(e.type==='keydown')e.preventDefault();const node=view.nodes[Number(el.dataset.gvBadge)],caps=node.capacities?.length?node.capacities:[node.capacity];const kinds=[...new Set(caps.map(c=>c.isLogistics))];if(kinds.length<2){options.onAction?.({...node,capacity:caps[0]});return}host.querySelector('.gv-cap-popover')?.remove();const pop=document.createElement('div');pop.className='gv-cap-popover';pop.setAttribute('role','dialog');pop.setAttribute('aria-label','Выбор типа мощности');pop.innerHTML='<b>Открыть ограничения объекта</b><div><button type="button" class="btn" data-gv-cap-kind="production">Мощности цехов</button> <button type="button" class="btn" data-gv-cap-kind="logistics">Мощности складов</button> <button type="button" class="btn" data-gv-cap-close aria-label="Закрыть">×</button></div>';host.appendChild(pop);const pos=el.getBoundingClientRect(),box=host.getBoundingClientRect();pop.style.left=Math.max(0,Math.min(pos.left-box.left,host.clientWidth-280))+'px';pop.style.top=(pos.bottom-box.top+6)+'px';pop.querySelector('[data-gv-cap-close]').onclick=()=>{pop.remove();el.focus()};pop.onkeydown=ev=>{if(ev.key==='Escape'){ev.stopPropagation();pop.remove();el.focus()}};pop.querySelectorAll('[data-gv-cap-kind]').forEach(b=>b.onclick=()=>options.onAction?.({...node,capacity:caps.find(c=>c.isLogistics===(b.dataset.gvCapKind==='logistics'))}));pop.querySelector('[data-gv-cap-kind]').focus()};el.onclick=open;el.onkeydown=open});
      /* Треугольник предупреждения: один клик — сразу в блок «Мощности цехов»
         или «Мощности складов» по виду худшего ресурса, без промежуточного
         выбора. stopPropagation — клик не должен выбирать саму карточку. */
      host.querySelectorAll('[data-gv-alert]').forEach(el=>{const open=e=>{e.stopPropagation();if(e.type==='keydown'&&!['Enter',' '].includes(e.key))return;if(e.type==='keydown')e.preventDefault();const node=view.nodes[Number(el.dataset.gvAlert)];if(node&&node.capAlert&&node.capAlert.cap)options.onAction?.({...node,capacity:node.capAlert.cap})};el.onclick=open;el.onkeydown=open});
      activate('[data-gv-node]',el=>{const n=view.nodes[Number(el.dataset.gvNode)];if(n.group){state.expanded.add(n.key);state.camera=null;draw()}else select(n.key)});
      activate('[data-gv-edge]',el=>{const e=view.edges[Number(el.dataset.gvEdge)];if(e.parallelGroup){state.expandedEdges.add(e.key);state.camera=null;draw()}else if(!e.grouped&&e.originals.length===1)select(e.originals[0].key);else{
        detail.innerHTML=`<b>Группа из ${e.originals.length} реальных связей · ${esc(edgeValue(e))}</b><p>Раскройте связанные группы объектов, чтобы увидеть отдельные стрелки.</p>`;
        [e.from,e.to].forEach(k=>{const n=view.nodes.find(n=>n.key===k);if(n?.group)state.expanded.add(k)});state.camera=null;draw();
      }});
      host.querySelector('[data-gv-fit]').onclick=()=>fit();
      host.querySelector('[data-gv-one]').onclick=()=>{if(state.selected)center(state.selected);else{state.camera={k:1,x:12,y:12};setTransform()}};
      host.querySelectorAll('[data-gv-zoom]').forEach(b=>b.onclick=()=>zoom(Number(b.dataset.gvZoom)));
      host.querySelectorAll('[data-gv-metric]').forEach(b=>b.onclick=()=>{state.metric=b.dataset.gvMetric;options.onMetric?.(state.metric);draw()});
      host.querySelector('[data-gv-collapse]').onclick=()=>{state.expanded.clear();state.expandedEdges.clear();state.force.clear();state.all=false;state.bomCollapsed=true;state.chainOnly=false;state.camera=null;draw()};
      host.querySelector('[data-gv-all]').onclick=()=>{if(model.nodes.length>300||model.edges.length>1500){detail.textContent='В этой сети более 300 объектов или 1500 связей. Раскрывайте группы поэтапно или найдите любой объект по названию / материалу. Данные не обрезаны.';return}state.all=true;state.expandedEdges.clear();state.camera=null;draw()};
      host.querySelector('[data-gv-chain]').onclick=()=>{state.chainOnly=!state.chainOnly;state.camera=null;draw()};
      host.querySelector('[data-gv-clear]').onclick=()=>{state.selected=null;state.chainOnly=false;draw();options.onClear?.()};
      const find=()=>{state.query=host.querySelector('[data-gv-query]').value;state.page=0;draw()};
      const findButton=host.querySelector('[data-gv-find]'),queryInput=host.querySelector('[data-gv-query]');if(findButton&&queryInput){findButton.onclick=find;queryInput.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();find()}};}
      host.querySelector('[data-gv-prev]')?.addEventListener('click',()=>{state.page--;draw()});
      host.querySelector('[data-gv-next]')?.addEventListener('click',()=>{state.page++;draw()});
      host.querySelectorAll('[data-gv-result]').forEach(b=>b.onclick=()=>{const key=b.dataset.gvResult;state.force.add(key);state.chainOnly=false;state.selected=key;draw();center(key);options.onNode?.(originalNodes.get(key))});
      const point=e=>{const r=svg.getBoundingClientRect();return {x:(e.clientX-r.left)*width()/(r.width||width()),y:(e.clientY-r.top)*height/(r.height||height)}};
      svg.onwheel=e=>{e.preventDefault();const p=point(e);zoom(e.deltaY>0?.9:1.1,p.x,p.y)};
      svg.onpointerdown=e=>{if(e.target.closest('[data-gv-node],[data-gv-edge]'))return;drag={...point(e),camera:{...state.camera}};svg.setPointerCapture?.(e.pointerId)};
      svg.onpointermove=e=>{if(!drag)return;const p=point(e);state.camera={...drag.camera,x:drag.camera.x+p.x-drag.x,y:drag.camera.y+p.y-drag.y};setTransform()};
      svg.onpointerup=svg.onpointercancel=()=>{drag=null};
      svg.onkeydown=e=>{if(e.target!==svg)return;if(e.key==='Home'){e.preventDefault();fit()}else if(e.key==='+'||e.key==='='){e.preventDefault();zoom(1.2)}else if(e.key==='-'){e.preventDefault();zoom(.8)}else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();state.camera.x+=e.key==='ArrowLeft'?50:e.key==='ArrowRight'?-50:0;state.camera.y+=e.key==='ArrowUp'?50:e.key==='ArrowDown'?-50:0;setTransform()}};
    }
    draw();return {state,model,get view(){return view},redraw:draw};
  }
  root.InplanGraph={levels,lineage,project,projectBom,bundleParallel,layout,flowWidth,mount,stateFor};
})(typeof globalThis!=='undefined'?globalThis:window);
