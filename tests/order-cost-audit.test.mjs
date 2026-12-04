import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../assets/inplan-chain.js';
const C=globalThis.InplanChain;
const row=(extra={})=>({order_id:1,order_operation_id:'A',resource:'R1',update_date_time:'2026-12-01 00:00:00',
  demand_period:1,operation_type:'production',product:'FG',location:'Plant',
  order_operation_volume:100,cost_rate_of_operation:100,resource_consumption_operation:0,
  revenue:15000,cost_of_demand:10000,total_margin:5000,results_sale:100,cost_per_unit_order:100,...extra});

test('аудит: синтетические 602 / 532,7 млн могут объясняться модулем отрицательной ставки, но метод не меняется автоматически',()=>{
  const rows=[row({cost_of_demand:532700000,revenue:700000000,total_margin:167300000,cost_rate_of_operation:5673500}),
    row({order_operation_id:'B',cost_of_demand:532700000,revenue:700000000,total_margin:167300000,cost_rate_of_operation:-346500})];
  const before=JSON.stringify(rows),a=C.auditSourceCosts(rows);
  assert.equal(a.total,532700000);assert.equal(a.detail,602000000);assert.equal(a.residual,-69300000);
  assert.equal(a.candidates.find(c=>c.id==='signed').cost,532700000);
  assert.equal(a.candidates.find(c=>c.id==='signed').matches,true);
  assert.equal(a.negativeRateRows,1);assert.equal(a.financeGap,0);
  assert.equal(JSON.stringify(rows),before,'исходные данные не изменены');
});

test('аудит: одинаковые ставки нескольких ресурсов — гипотеза, разные ставки не выбрасываются',()=>{
  const a=C.auditSourceCosts([row(),row({resource:'R2'}),row({order_operation_id:'B',cost_rate_of_operation:50}),row({order_operation_id:'B',resource:'R2',cost_rate_of_operation:60})]);
  assert.equal(a.detail,31000);assert.equal(a.repeatedStepCount,1);assert.equal(a.resourceRepeatEffect,10000);
  assert.equal(a.candidates.find(c=>c.id==='resource-once').cost,21000);
  assert.equal(a.repeatedSteps[0].resources.length,2);
});

test('аудит: поля берутся из одной последней строки, тай-брейк не зависит от порядка строк, NULL не подменяется старым значением',()=>{
  const rows=[row(),row({order_operation_id:'B',revenue:0,cost_of_demand:null,total_margin:0})];
  const a=C.auditSourceCosts(rows),b=C.auditSourceCosts(rows.toReversed());
  assert.equal(a.total,null);assert.equal(a.financeGap,null);assert.equal(a.financeVariants,2);
  assert.deepEqual(a.candidates,b.candidates);
  assert.equal(a.candidates.some(c=>c.matches),false);
});

test('аудит: пустая выборка, неизвестные типы, заглушки, отрицательные объёмы и шаги без ID',()=>{
  assert.equal(C.auditSourceCosts([]).total,null);
  const a=C.auditSourceCosts([row({order_operation_id:'',resource:'R1'}),row({order_operation_id:'',resource:'R2'}),
    row({order_operation_id:'B',cost_rate_of_operation:1}),row({order_operation_id:'C',order_operation_volume:-10}),
    row({order_operation_id:'D',operation_type:'unknown'}),row({order_operation_id:'E',order_operation_volume:0}),
    row({order_operation_id:'F',cost_rate_of_operation:null})]);
  assert.equal(a.detail,19000);assert.equal(a.repeatedStepCount,0,'пустые ID не объединены');
  assert.equal(a.excludedCost,10000);assert.equal(a.missingRateOrVolume,1);
  assert.equal(a.byType.reduce((s,t)=>s+t.cost,0),a.detail);
});
