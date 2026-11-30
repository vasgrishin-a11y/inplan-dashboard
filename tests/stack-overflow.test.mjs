/* ─────────────────────────────────────────────────────────────────────────────
   Регрессия: Maximum call stack size exceeded на больших версиях.

   В tabDQ и блоке «Производство» глубина BOM считалась через
   Math.max(...ops.map(...)) — спред сотен тысяч операций в аргументы
   функции роняет стек (RangeError), и вкладка «Данные и качество»
   целиком заменялась на «Ошибка отрисовки блока». На малых фикстурах
   баг не виден — нужен большой массив операций.

   Проверяется: с 300 000 операций вкладки «Данные и качество» и
   «Производство» рисуются без ошибки.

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
const MIME = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };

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
    dom, window: dom.window, document: dom.window.document,
    ev: (code) => dom.window.eval(code),
    close() { try { dom.window.close(); } catch { /* jsdom */ } },
  };
}

const row = (id, extra = {}) => Object.assign({
  'order_id': id,
  'Период спроса': 'P0',
  'Локация спроса': 'Sale_RU_1',
  'Продукт спроса': 'FPRL_5',
  'Клиент спроса': 'Клиент',
  'План спроса': 1000,
  'План продаж': 800,
  'Неудовлетворенный спрос': 200,
  'Цена за тонну': 100000,
  'Cебестоимость на тонну': 40000,
  'Маржинальность на тонну': 60000,
  'Валовая выручка (план продаж)': 80000000,
  'Суммарная себестоимость': 32000000,
  'Валовая маржа (план продаж), руб': 48000000,
  'Тип операции': 'production',
  'Локация производства': 'Plant_1',
  'Продукт производства': 'FPRL_5',
  'Ресурс': 'RES_1',
  'Размеченный объем операции': 800,
  'Затраты на тонну': 40000,
  'order_operation_id': String(id) + '.1',
  'resource_consumption_operation': 0,
}, extra);

test('большой объём операций: вкладки «Данные и качество» и «Производство» не падают со стеком', async (t) => {
  const ctx = await loadApp();
  t.after(ctx.close);
  const { window: w, document: d } = ctx;

  /* базовый DS из одного заказа, затем раздуваем ops до 300 000 строк */
  w.eval(`(function(){
    const rows = ${JSON.stringify([row(1)])};
    DS = build(parseRows(rows, 'test.xlsx'));
    const base = DS.ops[0];
    const types = ['production','movement','procurement','stock'];
    const big = new Array(300000);
    for(let i=0;i<300000;i++){
      big[i] = Object.assign({}, base, {
        o: 1, t: types[i%4], type: types[i%4],
        oid: '1.'+(i+1), dp: 2 + (i%5), v: 10, r: 100, cost: 1000, rc: 0, stub: false
      });
    }
    DS.ops = big;
  })()`);

  w.go('dq');
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!d.getElementById('main').textContent.includes('Ошибка отрисовки блока'),
    'вкладка «Данные и качество» отрисована без ошибки стека');
  assert.ok(d.getElementById('main').textContent.includes('Индекс качества данных'),
    'KPI качества на месте');

  w.go('pd');
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!d.getElementById('main').textContent.includes('Ошибка отрисовки блока'),
    'вкладка «Производство» отрисована без ошибки стека');
});
