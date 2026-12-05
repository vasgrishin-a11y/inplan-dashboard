import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import '../assets/inplan-costs.js';
import '../assets/inplan-chain.js';
const A=globalThis.InplanCosts,C=globalThis.InplanChain;
const op=(x={})=>({o:1,p:11,type:'production',t:'pd',oid:'A',pr:'FG',pl:'P',rs:'R1',v:1,r:100,cost:100,allocated:'-100',compound:'-100',sourcePeriod:10,sid:'1',...x});
const order=(x={})=>({id:1,cost:100,sourceCostSigned:'-100',...x});
const cents=rows=>rows.reduce((s,o)=>s+BigInt(o.costCents),0n);

test('group allocation once, resource rows additive, source values and quantities untouched',()=>{
 const rows=[op(),op({sid:'2',rs:'R2',rc:8})],before=JSON.stringify(rows);
 const a=A.reconcile(rows,[order()]);
 assert.equal(cents(a.ops),10000n);assert.equal(a.summaries.get(1).basis,100);
 assert.equal(a.summaries.get(1).groups,1);assert.deepEqual(a.ops.map(o=>o.cost),[50,50]);
 assert.equal(a.ops[1].rc,8);assert.equal(a.ops[0].v,1);assert.equal(a.ops[0].allocated,'-100');
 assert.equal(JSON.stringify(rows),before);assert.equal(C.steps(a.ops)[0].v,1);
 assert.equal(C.costs(a.ops,order()).residual,0);
});

test('largest remainders: one cent, deterministic ties, no group inflated per resource',()=>{
 const rows=[op({sid:'1',oid:'A',allocated:'-1'}),op({sid:'2',oid:'B',allocated:'-1'}),op({sid:'3',oid:'C',allocated:'-1'})];
 const run=rows=>A.reconcile(rows,[order({cost:.01})]).ops.sort((a,b)=>a.sid.localeCompare(b.sid));
 assert.deepEqual(run(rows).map(o=>o.costCents),['1','0','0']);
 assert.deepEqual(run(rows.toReversed()).map(o=>o.costCents),['1','0','0']);
});

test('4899-sized target with source basis and 459 rouble adjustment reconciles exactly',()=>{
 const a=A.reconcile([op({allocated:'-500000000'}),op({sid:'2',oid:'B',allocated:'-32681182.10'})],[order({cost:532680723.10})]);
 assert.equal(cents(a.ops),53268072310n);assert.equal(a.summaries.get(1).basis,532681182.10);
 assert.ok(Math.abs(a.summaries.get(1).adjustment+459)<1e-6);
 assert.equal(C.costs(a.ops,order({cost:532680723.10})).detail,532680723.10);
});

test('same path with different products/periods/sites is not deduplicated',()=>{
 const rows=[op(),op({sid:'2',pr:'Other'}),op({sid:'3',sourcePeriod:9}),op({sid:'4',pl:'Other'})];
 const a=A.reconcile(rows,[order()]);assert.equal(a.summaries.get(1).groups,4);assert.equal(a.summaries.get(1).basis,400);
});

test('conflicting allocations are retained and flagged, not min() deduplicated',()=>{
 const a=A.reconcile([op(),op({sid:'2',rs:'R2',allocated:'-50'})],[order()]);
 assert.equal(a.summaries.get(1).conflicts,1);assert.equal(a.summaries.get(1).basis,150);assert.equal(cents(a.ops),10000n);
});

test('signed refunds are not converted into positive charges',()=>{
 const a=A.reconcile([op({allocated:'-120'}),op({oid:'B',sid:'2',allocated:'20'})],[order()]);
 assert.deepEqual(a.ops.map(o=>o.cost),[120,-20]);assert.equal(cents(a.ops),10000n);
 const b=A.reconcile([op({allocated:'-2'}),op({oid:'B',sid:'2',allocated:'1'})],[order({cost:.01})]);
 assert.deepEqual(b.ops.map(o=>o.costCents),['2','-1']);
});

test('zero volume with financial activity remains allocated; zero/missing basis is explicit',()=>{
 const a=A.reconcile([op({v:0,rc:0})],[order()]);assert.equal(a.ops[0].cost,100);assert.equal(a.ops[0].v,0);
 for(const rows of [[],[op({allocated:'0',cost:0})],[op({allocated:'10'})]]){
  const b=A.reconcile(rows,[order()]);assert.equal(cents(b.ops),10000n);
  assert.equal(b.ops.find(o=>o.unallocated).cost,100);assert.equal(b.summaries.get(1).status,'unallocated');
  assert.match(C.businessTitle(C.steps(b.ops).find(o=>o.unallocated)),/Нераспределённая/);
 }
});

test('missing allocation uses a labelled tariff fallback, multiple orders never share budgets',()=>{
 const a=A.reconcile([op({allocated:null,cost:20}),op({o:2,allocated:'-300'})],[order(),order({id:2,cost:200})]);
 assert.equal(a.summaries.get(1).fallbackGroups,1);assert.equal(a.summaries.get(1).basis,20);
 assert.equal(cents(a.ops.filter(o=>o.o===1)),10000n);assert.equal(cents(a.ops.filter(o=>o.o===2)),20000n);
});

test('allocation survives JSON snapshot and repeated reconciliation without drift',()=>{
 const orders=[order({cost:100.01})];const a=A.reconcile([op(),op({oid:'B',sid:'2',allocated:'-50'})],orders);
 const b=A.reconcile(JSON.parse(JSON.stringify(a.ops)),orders);
 assert.deepEqual(b.ops.map(o=>o.costCents),a.ops.map(o=>o.costCents));
 assert.throws(()=>A.units(Infinity,2)); // JSON contains no BigInt.
});

// Capture real SQL builders without a browser/network or production connection.
export function allocationQueries(){
 const source=fs.readFileSync(new URL('../assets/inplan-ch.js',import.meta.url),'utf8');
 const cols=['sys_id','mapper_run_id','order_id','order_operation_id','resource','update_date_time','operation_type','product','location','loc_from','loc_to','transport_type','bom_num','period','compound_cost','cost_of_allocated','resource_consumption_operation','order_operation_volume','cost_rate_of_operation','cost_of_demand'];
 const context={Set};vm.createContext(context);
 vm.runInContext(`const CHX={state:{mdColsByDb:{Data_public_4899:new Set(${JSON.stringify(cols)})}}};const TABLES={};
 ${source.slice(source.indexOf('const q = s =>'),source.indexOf('/* Кэшированный набор столбцов'))}
 ${source.slice(source.indexOf('function allocatedOpsSql('),source.indexOf('/* ─────────────── 8. АГРЕГАТЫ'))}
 const ords='(SELECT order_id, argMax(cost_of_demand,update_date_time) AS o_cost_signed, abs(argMax(cost_of_demand,update_date_time)) AS o_cost FROM '+src('Data_public_4899','marking_demand')+' GROUP BY order_id)';
 globalThis.queries={source:src('Data_public_4899','marking_demand'),aggregate:allocatedOpsSql('Data_public_4899',CHX.state.mdColsByDb.Data_public_4899,ords)};`,context);
 return context.queries;
}

test('physical CDC and publication SQL uses FINAL before latest mapper selection',()=>{
 const queries=allocationQueries();assert.match(queries.source,/FINAL WHERE is_deleted = 0/);
 assert.match(queries.source,/OVER \(PARTITION BY order_id\)/);
 assert.doesNotMatch(queries.source,/LIMIT 1 BY/);
 assert.match(queries.aggregate,/^SELECT\b/);assert.ok(!queries.aggregate.includes(';'));
 assert.match(queries.aggregate,/row_number\(\) OVER/);assert.match(queries.aggregate,/intDiv/);
});

test('optional ClickHouse: SQL allocations match JS, CDC tombstones, mixed publications', {skip:!process.env.INPLAN_CHDB_PATH},()=>{
 const result=spawnSync('python3',['tests/clickhouse-allocation.integration.py'],{input:JSON.stringify(allocationQueries()),encoding:'utf8',env:{...process.env,PYTHONPATH:process.env.INPLAN_CHDB_PATH},maxBuffer:2e6});
 assert.equal(result.status,0,result.stderr+'\n'+result.stdout);
});

test('rounding stress: positive and negative weights conserve every order cent',()=>{
 for(let seed=1;seed<=200;seed++){
  const entries=Array.from({length:1+seed%23},(_,i)=>({key:String(i).padStart(3,'0'),weight:BigInt((seed*(i+17))%97-30)}));
  if(entries.reduce((s,e)=>s+e.weight,0n)<=0n)entries[0].weight+=1000n;
  const target=BigInt(seed*9973),shares=A.apportion(target,entries);
  assert.equal(shares.reduce((s,x)=>s+x,0n),target);
  const reversed=A.apportion(target,entries.toReversed()).toReversed();
  assert.deepEqual(shares,reversed);
 }
});
