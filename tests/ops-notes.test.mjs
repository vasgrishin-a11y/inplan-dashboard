/* ─────────────────────────────────────────────────────────────────────────────
   Регрессия: полнота операционных данных версии поднята в заметки ⚠.

   Диагностика версии 3541 (2026-11-30): графики выглядели «неполными и
   уродливыми» не из-за фильтров, а из-за дефектов самих данных, которые
   дашборд показывал МОЛЧА:
     • в данных нет операций production — вкладка «Производство» пустая;
     • 54% операций — строки-заглушки (cost_rate ≤ 1) → cost = 0 в графиках;
     • bom_num пуст во всех 29 034 строках — «Рецепт или маршрут» всегда пуст;
     • неизвестный operation_type молча отбрасывается T2.
   Раньше ни один из этих дефектов не доходил до пользователя.

   Тест вызывает CHX.loadVersionAgg напрямую с моком ClickHouse и проверяет:
   1. дефектные данные порождают конкретные заметки (типы, заглушки, bom_num);
   2. неизвестный operation_type не теряется молча;
   3. чистые данные не порождают ложных заметок;
   4. пустой набор операций не роняет агрегат и не шумит;
   5. заметки складываются в значок ⚠ с заголовком и эффектом.

   Запуск:  npm test
   ───────────────────────────────────────────────────────────────────────────── */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jsdomPkg from 'jsdom';

const { JSDOM, VirtualConsole, requestInterceptor } = jsdomPkg;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = process.env.INPLAN_HTML
  ? path.resolve(process.env.INPLAN_HTML)
  : path.join(ROOT, 'index.html');
const BASE = 'http://localhost:8080';
const MIME = {
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
};

const localResources = requestInterceptor((request) => {
  const u = new URL(request.url);
  if (u.origin === BASE) {
    const file = path.join(ROOT, u.pathname);
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      return new Response(fs.readFileSync(file), {
        headers: { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' },
      });
    }
  }
  return new Response('', { headers: { 'Content-Type': 'text/css' } });
});

const COLS = [
  'order_id', 'order_operation_id', 'resource', 'demand_period', 'demand_product',
  'demand_client', 'demand_location', 'demand_volume', 'results_sale', 'unsatisfied_demand',
  'revenue', 'cost_of_demand', 'total_margin', 'margin_per_unit', 'price', 'cost_per_unit_order',
  'demand_demandtype', 'dmdstream', 'demand_demandtypepriority', 'margin_per_hour', 'operation_type',
  'location', 'product', 'loc_from', 'loc_to', 'transport_type', 'order_operation_volume',
  'cost_rate_of_operation', 'supplier', 'bom_num',
];

const ORDERS_TOT = {
  orders: 2, rev: 5380, cost: 3170, mar: 2210, dem: 50, sal: 48, unm: 2, lm: 90, full: 1,
  zeroSalOrders: 1, partCoveredOrders: 1, fullCoveredOrders: 0,
};
const DIM_P = [{ k: '1', mar: 760, sal: 19, unm: 1, rev: 1900 }];
const DIM_PR = [{ k: 'P1', mar: 760, sal: 19, unm: 1, rev: 1900 }];
const DIM_CL = [{ k: 'C1', mar: 760, sal: 19, unm: 1, rev: 1900 }];
const COV = { demUnc: 60, ff: 58, uf: 2, inTime: 56, late: 2, lostRev: 120, planRev: 6000, prop: 60 };
const COV_P = [{ k: '2026-09', demUnc: 60, ff: 58, uf: 2, late: 2 }];

/* Сценарий мока: какие операции «опубликованы» в marking_demand и чем
   заполнен bom_num. Меняется между тестами. */
let BY_OP = [];
let BOM = [];

/** Маршрутизация SQL → строки JSONEachRow. undefined = не маршрутизировано. */
function route(sql) {
  if (/FROM system\.columns/.test(sql)) return COLS.map((name) => ({ name }));
  /* bom_num-счётчик (внутри loadVersionAgg) — до общих паттернов, в нём
     count() AS n, а не AS orders, но паттерн держим явным */
  if (/countIf\(bom_num/.test(sql)) return BOM;
  if (/count\(\) AS orders/.test(sql)) return [ORDERS_TOT];
  if (/`margin_sales`/.test(sql)) return [];
  if (/`operation_type` AS t/.test(sql)) return BY_OP;
  if (/`o_p` AS k/.test(sql)) return DIM_P;
  if (/`o_prod` AS k/.test(sql)) return DIM_PR;
  if (/`o_cl` AS k/.test(sql)) return DIM_CL;
  if (/lostrevenue/.test(sql)) return [COV];
  if (/GROUP BY k ORDER BY k/.test(sql)) return [COV_P];
  if (/calcavailablebucketcapacity/.test(sql)) return [];
  if (/netavailbucketcapacity/.test(sql)) return [];
  if (/AS cpn/.test(sql)) return [];
  if (/`quota`/.test(sql)) return [];
  if (/nondelcostrate/.test(sql)) return [];
  if (/unfullfilleddemandqty/.test(sql)) return [];
  return undefined;
}

function installCHMock(window, log = []) {
  window.fetch = async (url, opts) => {
    const sql = String((opts && opts.body) || '');
    const rows = route(sql);
    log.push(sql);
    if (rows === undefined) log.missed = (log.missed || []).concat(sql);
    const text = (rows || []).map((r) => JSON.stringify(r)).join('\n');
    return { ok: true, status: 200, text: async () => text };
  };
}

async function loadApp() {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', () => {});
  const dom = new JSDOM(fs.readFileSync(HTML, 'utf8'), {
    url: BASE + '/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    resources: { interceptors: [localResources] },
  });
  await new Promise((resolve) => dom.window.addEventListener('load', resolve));
  await new Promise((resolve) => setTimeout(resolve, 400));
  return {
    dom,
    window: dom.window,
    document: dom.window.document,
    close() {
      try { dom.window.close(); } catch { /* jsdom: не суть */ }
    },
  };
}

/** Запуск агрегата версии: PG выключен (в тестах он не источник),
    ClickHouse замокан, все запросы должны быть маршрутизированы. */
async function runAgg(ctx, scenario) {
  BY_OP = scenario.byOp;
  BOM = scenario.bom;
  ctx.window.PGX.cfg.host = '';          // PGX.enabled() === false → pgTask = null
  const log = [];
  installCHMock(ctx.window, log);
  const agg = await ctx.window.CHX.loadVersionAgg('data_public_1', 4);
  assert.equal(log.missed, undefined,
    'все запросы агрегата обработаны моком, незамаршрутизированы: ' +
    JSON.stringify((log.missed || []).map((s) => s.slice(0, 120))));
  return agg;
}

test('дефектные данные подняты в заметки: нет production, заглушки, пустой bom_num', async (t) => {
  const ctx = await loadApp();
  t.after(ctx.close);

  /* Как 3541: production отсутствует, бо́льшая часть строк — заглушки
     (cost_rate ≤ 1), bom_num опубликован, но пуст. */
  const agg = await runAgg(ctx, {
    byOp: [
      { t: 'movement', c: 300, v: 40, n: 9, stubN: 8 },
      { t: 'stock', c: 40, v: 10, n: 4, stubN: 4 },
      { t: 'procurement', c: 120, v: 20, n: 7, stubN: 6 },
    ],
    bom: [{ filled: 0, n: 29034 }],
  });

  assert.ok(agg.notes.some((n) => /нет операций типа: production/.test(n)),
    'отсутствие production сказано вслух: ' + agg.notes.join(' | '));
  assert.ok(agg.notes.some((n) => /пустые вкладки: Производство/.test(n)),
    'названа конкретная пустая вкладка');
  assert.ok(agg.notes.some((n) => /тарифы-заглушки/.test(n)),
    'доля строк-заглушек сказана вслух: ' + agg.notes.join(' | '));
  assert.ok(agg.notes.some((n) => /затраты по ним в графиках равны нулю/.test(n)),
    'объяснён эффект для графиков');
  assert.ok(agg.notes.some((n) => /bom_num пуст во всех строках/.test(n)),
    'пустой рецепт сказан вслух: ' + agg.notes.join(' | '));
  assert.ok(agg.notes.some((n) => /Рецепт или маршрут/.test(n)),
    'названа колонка, которая будет пустой');
});

test('неизвестный operation_type не теряется молча', async (t) => {
  const ctx = await loadApp();
  t.after(ctx.close);

  const agg = await runAgg(ctx, {
    byOp: [
      { t: 'movement', c: 300, v: 40, n: 5, stubN: 0 },
      { t: 'production', c: 500, v: 48, n: 5, stubN: 0 },
      { t: 'procurement', c: 100, v: 20, n: 3, stubN: 0 },
      { t: 'stock', c: 40, v: 10, n: 2, stubN: 0 },
      { t: 'logistics', c: 70, v: 15, n: 4, stubN: 0 },
    ],
    bom: [{ filled: 120, n: 120 }],
  });

  assert.ok(agg.notes.some((n) => /неподдержанные типы операций: logistics/.test(n)),
    'неизвестный тип назван по имени: ' + agg.notes.join(' | '));
  assert.ok(agg.notes.some((n) => /не попали в графики/.test(n)),
    'объяснено, что со строками сталося');
  /* полный набор известных типов есть — ложной пометки об отсутствии нет */
  assert.ok(!agg.notes.some((n) => /нет операций типа/.test(n)),
    'все четыре типа на месте — пометки об отсутствии нет');
});

test('чистые операционные данные — без ложных заметок', async (t) => {
  const ctx = await loadApp();
  t.after(ctx.close);

  const agg = await runAgg(ctx, {
    byOp: [
      { t: 'movement', c: 300, v: 40, n: 10, stubN: 1 },
      { t: 'production', c: 500, v: 48, n: 10, stubN: 0 },
      { t: 'procurement', c: 120, v: 20, n: 5, stubN: 1 },
      { t: 'stock', c: 40, v: 10, n: 5, stubN: 0 },
    ],
    bom: [{ filled: 120, n: 120 }],
  });

  assert.ok(!agg.notes.some((n) => /нет операций типа/.test(n)), 'типы на месте');
  assert.ok(!agg.notes.some((n) => /неподдержанные типы/.test(n)), 'неизвестных нет');
  assert.ok(!agg.notes.some((n) => /тарифы-заглушки/.test(n)), 'заглушек мало');
  assert.ok(!agg.notes.some((n) => /bom_num пуст/.test(n)), 'рецепты заполнены');
});

test('пустой набор операций не роняет агрегат и не шумит', async (t) => {
  const ctx = await loadApp();
  t.after(ctx.close);

  /* Ни одной строки операций (например, версия только со спросом):
     это не «нет типа production», а просто пусто — заметки не нужны. */
  const agg = await runAgg(ctx, { byOp: [], bom: [{ filled: 0, n: 0 }] });

  assert.ok(!agg.notes.some((n) => /нет операций типа/.test(n)),
    'пустой набор не выдаётся за отсутствие конкретного типа');
  assert.ok(!agg.notes.some((n) => /тарифы-заглушки/.test(n)), 'нулевые операции не считаются заглушками');
  assert.ok(!agg.notes.some((n) => /bom_num пуст/.test(n)), 'нулевая таблица — не дефект колонки');
  assert.equal(agg.totals.orders, 2, 'итоги заказов при этом посчитаны');
});

test('заметки дефектов складываются в значок ⚠ с заголовком и эффектом', async (t) => {
  const ctx = await loadApp();
  t.after(ctx.close);

  const agg = await runAgg(ctx, {
    byOp: [
      { t: 'movement', c: 300, v: 40, n: 9, stubN: 8 },
      { t: 'stock', c: 40, v: 10, n: 4, stubN: 4 },
      { t: 'procurement', c: 120, v: 20, n: 7, stubN: 6 },
    ],
    bom: [{ filled: 0, n: 29034 }],
  });

  /* Как это делает loadAll: префикс «схема →» и передача в значок. */
  const notes = agg.notes.map((n) => 'data_public_1 → ' + n);
  const count = ctx.window.setLoadWarnings(notes);

  assert.ok(count >= 3, 'каждый дефект — своя группировка: ' + count);
  const wrap = ctx.document.getElementById('warnWrap');
  assert.ok(wrap.classList.contains('on'), 'значок предупреждения показан');
  assert.equal(ctx.document.getElementById('warnN').textContent,
    String(count > 9 ? '9+' : count), 'счётчик предупреждений');
  const pop = ctx.document.getElementById('warnPop');
  assert.match(pop.innerHTML, /нет операций типа: production/,
    'заголовок заметки виден в панели');
  assert.match(pop.innerHTML, /пустые вкладки: Производство/,
    'эффект заметки виден в панели');
  assert.match(pop.innerHTML, /data_public_1/, 'версия-источник подписана');
});
