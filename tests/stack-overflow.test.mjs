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

function installCanvasStub(window) {
  Object.defineProperty(window.HTMLCanvasElement.prototype, 'clientWidth', {
    configurable: true,
    get() { return 1240; },
  });
  window.HTMLCanvasElement.prototype.getContext = function () {
    if (this.__ctx) return this.__ctx;
    const state = { arcs: 0, texts: [] };
    const base = {
      canvas: this,
      __state: state,
      measureText: (t) => ({ width: String(t == null ? '' : t).length * 6.2 }),
      getLineDash: () => [],
      createLinearGradient: () => ({
        addColorStop(_pos, col) {
          if (typeof col !== 'string' || !col || col.includes('NaN') || col.includes('undefined')) {
            throw new TypeError('Invalid gradient color: ' + col);
          }
        },
      }),
      arc: () => { state.arcs++; },
      fillText: (t) => { state.texts.push(String(t)); },
      createPattern: () => null,
      isPointInPath: () => false,
    };
    this.__ctx = new Proxy(base, {
      get(t, k) {
        if (k in t) return t[k];
        if (k in state) return state[k];
        const noop = () => {};
        state[k] = noop;
        return noop;
      },
      set(t, k, v) { state[k] = v; return true; },
      has(t, k) { return k in t || k in state; },
    });
    return this.__ctx;
  };
}

async function loadApp() {
  const virtualConsole = new VirtualConsole();
  const consoleErrors = [];
  virtualConsole.on('jsdomError', () => {});
  virtualConsole.on('error', (...args) => consoleErrors.push(args.map(String).join(' ')));
  const dom = new JSDOM(fs.readFileSync(HTML, 'utf8'), {
    url: BASE + '/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    resources: { interceptors: [localResources] },
    beforeParse(window) {
      installCanvasStub(window);
    },
  });
  await new Promise((resolve) => dom.window.addEventListener('load', resolve));
  await new Promise((resolve) => setTimeout(resolve, 400));
  return {
    dom, window: dom.window, document: dom.window.document,
    consoleErrors,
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

test('огромная сеть плеч и произвольные коды узлов: все графики и матрица «Логистики» рисуются', async (t) => {
  const ctx = await loadApp();
  t.after(ctx.close);
  const { window: w, document: d, consoleErrors } = ctx;

  /* 150 000 операций перемещения + реальные коды площадок/терминалов без
     префиксов Plant_/Sale_/Vendor_:
     1) узлы категории 'other' раньше получали col = CH.ctrl === undefined,
        и rgba(src.color) падал с TypeError на первом же плече, обрывая весь
        setTimeout (пустыми оставались все 5 канвасов и #l6 «Матрица плеч»);
     2) Math.max(...legsList.map(...)) на сотнях тысяч плеч переполнял стек. */
  w.eval(`(function(){
    const rows = ${JSON.stringify([row(1, { 'Локация спроса': 'MOW_DC_01', 'Локация производства': '1001' })])};
    DS = build(parseRows(rows, 'test.xlsx'));
    const base = DS.ops[0];
    const big = new Array(150000);
    for(let i=0;i<150000;i++){
      const mid = (i % 3 === 0);
      big[i] = Object.assign({}, base, {
        o: 1, t: 'mv', type: 'movement', tm: (i % 2 ? 'RAIL' : 'TRUCK'), tclass: 'Транспорт',
        fr: mid ? ('NODE_' + (i % 500)) : ('10' + (i % 500)),
        to: mid ? ('HUB_' + (Math.floor(i / 500) % 300)) : ('MOW_' + (Math.floor(i / 500) % 300)),
        oid: '1.' + (i + 1), dp: 2, v: 10, r: 100, cost: 1000, rc: 0, stub: false
      });
    }
    DS.ops = big;
  })()`);

  w.go('lg');
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(consoleErrors.length, 0, 'нет ошибок в console.error: ' + consoleErrors.join('; '));
  const main = d.getElementById('main');
  assert.ok(!main.textContent.includes('Ошибка отрисовки блока'),
    'вкладка «Логистика» отрисована без ошибки');
  assert.ok(!main.textContent.includes('Нет операций перемещения'),
    'операции перемещения на месте');

  for (const id of ['l3', 'l1', 'l2', 'l4', 'l5']) {
    const c = d.getElementById(id);
    assert.ok(c && typeof c.onmousemove === 'function',
      'график #' + id + ' дошёл до конца отрисовки (bind вызван)');
  }
  assert.ok(d.querySelectorAll('#l6 table tbody tr').length > 0,
    'таблица #l6 «Матрица плеч» отрисована');

  /* Проверяем и тёмную тему (CH.brandBg — rgba(...), CH.ctrl в тёмной палитре) */
  d.getElementById('bThemeToggle').click();
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(consoleErrors.length, 0, 'нет ошибок в тёмной теме: ' + consoleErrors.join('; '));
});

test('логистика со 100% строками-заглушками (cost=0): графики показывают объём вместо пустых полей', async (t) => {
  const ctx = await loadApp();
  t.after(ctx.close);
  const { window: w, document: d, consoleErrors } = ctx;

  w.eval(`(function(){
    const rows = ${JSON.stringify([row(1)])};
    DS = build(parseRows(rows, 'test.xlsx'));
    const base = DS.ops[0];
    DS.ops = [
      Object.assign({}, base, { o: 1, t: 'mv', type: 'movement', tm: 'RAIL', tclass: 'Транспорт',
        fr: '1001', to: 'TERM_A', oid: '1.1', dp: 2, v: 500, r: 0, cost: 0, stub: true }),
      Object.assign({}, base, { o: 1, t: 'mv', type: 'movement', tm: 'TRUCK', tclass: 'Транспорт',
        fr: 'TERM_A', to: 'Sale_RU_1', oid: '1.2', dp: 3, v: 500, r: 0, cost: 0, stub: true })
    ];
  })()`);

  w.go('lg');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(consoleErrors.length, 0, 'нет ошибок отрисовки: ' + consoleErrors.join('; '));
  for (const id of ['l3', 'l1', 'l2', 'l4', 'l5']) {
    const c = d.getElementById(id);
    assert.ok(c && typeof c.onmousemove === 'function', 'график #' + id + ' отрисован');
  }
  const l2Ctx = d.getElementById('l2').getContext('2d');
  assert.ok(l2Ctx.__state.arcs > 0, 'кольцевая диаграмма #l2 рисует дуги по объёму');
  const l5Ctx = d.getElementById('l5').getContext('2d');
  assert.ok(l5Ctx.__state.texts.some((s) => s.includes('строки-заглушки')),
    'на #l5 показано пояснение про строки-заглушки вместо пустой сетки');
});
