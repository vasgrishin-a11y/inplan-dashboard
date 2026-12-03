/* ═══════════════════════════════════════════════════════════════════════════
   In.Plan · PostgreSQL-коннектор (неограниченный спрос из independent_demand)
   Зачем отдельное подключение: таблица independent_demand физически лежит в
   PostgreSQL, а не в ClickHouse. Браузер не умеет открывать TCP к Postgres,
   поэтому запросы идут через backend-прокси (server.js этого репозитория,
   POST /api/pg/schemas, /api/pg/scenarios и /api/pg/unc) — как в дашборде opti.

   Соответствие версий: база ClickHouse «data_public_2» ↔ схема Postgres
   «public_2» (снимается префикс data_, регистр не важен; список схем, где
   есть independent_demand, приходит от backend и служит справочником имён).

   Зависимости: только fetch/localStorage. CHX (assets/inplan-ch.js) вызывает
   PGX.enabled() и PGX.uncFor() внутри loadVersionAgg.
   ВНИМАНИЕ: namespace PGX — не путать с CHX (ClickHouse) и CH (палитра).
   ═════════════════════════════════════════════════════════════════════════ */
(function(){
'use strict';

const LS_SESSION = 'inplan_pg_session_v1';
const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 часа с последней активности

/* ─────────────── 1. КОНФИГУРАЦИЯ ─────────────── */
const PGX = window.PGX = {
  cfg:{
    /* адрес backend-прокси: '' — тот же origin, что и страница (npm start).
       При открытии дашборда со статического хостинга/file:// здесь должен
       быть URL запущенного server.js (например http://host:8080). */
    backend:'http://127.0.0.1:8082',
    host:'172.29.0.10',
    port:5432,
    database:'pgs_app_data_db',
    user:'vasily_admin', password:'', ssl:'off',
    /* Ручное соответствие «база ClickHouse → схема PostgreSQL»:
       {'data_public_4899':'public_1494'}. Нужно, когда нумерация прогонов в
       ClickHouse и схем в Postgres не совпадает (а она совпадает не всегда:
       в CH выбраны data_public_4899/4941, а в PG — public_13…public_1726 и
       далее). Пустая запись = автоподбор по имени. Живёт в автосессии. */
    schemaMap:{}
  },
  state:{
    connected:false,          // backend ответил списком схем (креды валидны)
    checked:false,            // в этой загрузке уже пробовали (не дёргаем повторно)
    schemas:[],               // [{schema:'public_2', n:123}]
    scenarioNames:[],         // [{sys_id:'4899', name:'...'}] из pgs_app_metadata_db.scenario
    scenarioNamesLoaded:false,
    scenarioNamesKey:null,
    scenarioNamesPending:null,
    scenarioNamesGeneration:0,
    scenarioNamesError:null,  // необязательная загрузка подписей версий
    lastError:null,          // ошибка подключения (список схем)
    lastDataError:null,      // ошибка чтения конкретной схемы
    /* диагностика backend-прокси: без неё ошибка «Not found» от чужого
       статического хостинга выглядела как проблема Postgres */
    backend:null,             // фактически выбранный адрес ('' = свой origin)
    backendOk:null,           // true/false/null — отвечает ли /api/health
    backendInfo:null,         // {service, api, endpoints} из /api/health
    stage:null                // 'backend' | 'pg' — на чём именно сломалось
  }
};

/* ─────────────── 2. АВТОСЕССИЯ НА 4 ЧАСА ───────────────
   Тот же осознанный компромисс, что и автосессия ClickHouse: логин и пароль
   хранятся в localStorage этого origin, сессия истекает через 4 часа
   бездействия, кнопка «Забыть PG-сессию» стирает её досрочно. */
PGX.session = {
  disabled:false,
  read(){
    try{
      const raw = localStorage.getItem(LS_SESSION);
      if(!raw) return null;
      const rec = JSON.parse(raw);
      if(!rec || rec.v!==1 || !rec.cfg || !rec.expiresAt || rec.expiresAt<=Date.now()){
        localStorage.removeItem(LS_SESSION);
        return null;
      }
      return rec;
    }catch(e){ return null }
  },
  save(){
    if(this.disabled) return false;
    const c = PGX.cfg, now = Date.now();
    const rec = { v:1, savedAt:now, expiresAt:now+SESSION_TTL_MS,
      cfg:{ backend:c.backend, host:c.host, port:c.port, database:c.database,
            user:c.user, password:c.password, ssl:c.ssl,
            schemaMap:Object.assign({}, c.schemaMap||{}) } };
    try{ localStorage.setItem(LS_SESSION, JSON.stringify(rec)); return true }
    catch(e){ console.warn('PG-автосессия не сохранена:', e); return false }
  },
  touch(){ return this.save() },
  enable(){ this.disabled=false },
  clear(){ this.disabled=true; try{ localStorage.removeItem(LS_SESSION) }catch(e){} },
  exists(){ return !!this.read() }
};
PGX.forgetSession = ()=>{
  PGX.session.clear(); PGX.state.connected=false; PGX.state.checked=false; PGX.state.schemas=[];
  PGX.invalidateScenarioNames();
};
/* Восстановление без сети: креды подставляются в cfg, фактическое
   подключение произойдёт при первой загрузке версий (ensureSchemas). */
PGX.restoreSession = function(){
  const rec = PGX.session.read();
  if(!rec) return false;
  Object.assign(PGX.cfg, rec.cfg);
  if(!PGX.cfg.schemaMap || typeof PGX.cfg.schemaMap!=='object') PGX.cfg.schemaMap = {};
  PGX.state.sessionRestored = true;
  return true;
};

/* ─────────────── 3. API-КЛИЕНТ ─────────────── */
const LOCAL_BACKEND = 'http://localhost:8082';
// The browser in a remote preview cannot reach services on the sandbox loopback.
function isPreviewLoopback(base){
  if(!base||typeof location==='undefined'||!location.hostname.endsWith('.e2b.app'))return false;
  try{
    const host=new URL(base,location.href).hostname.toLowerCase();
    return host==='localhost'||host==='[::1]'||host==='0.0.0.0'||/^127\./.test(host);
  }catch(e){return false}
}
/* Адрес из настроек (пусто — свой origin). Если автопоиск нашёл рабочий
   backend, пользуемся им: пользователю не нужно знать про поле «Backend». */
PGX.backendBase = function(){
  const b = (PGX.cfg.backend||'').trim().replace(/\/+$/,'');
  if(b) return b;
  if(PGX.state.backend) return PGX.state.backend;
  /* страница открыта из файла: backend работает на той же машине локально */
  if(typeof location!=='undefined' && location.protocol==='file:') return LOCAL_BACKEND;
  return '';
};
PGX.backendLabel = function(base){
  const b = base===undefined ? PGX.backendBase() : base;
  if(b) return b;
  /* без скобок и тире: текст попадает внутрь «(PG: …)» в заметках загрузки */
  return (typeof location!=='undefined' && location.origin) ? location.origin : 'этот же origin';
};
/* Кандидаты автопоиска: заданный вручную адрес — единственный (пользователь
   знает лучше); иначе свой origin, а для http/file — ещё и локальный npm start.
   С https-страницы браузер всё равно заблокирует http://localhost (mixed
   content), поэтому туда не стучимся и честно пишем это в подсказке. */
PGX.backendCandidates = function(){
  const manual = (PGX.cfg.backend||'').trim().replace(/\/+$/,'');
  if(manual) return [manual];
  const proto = (typeof location!=='undefined' && location.protocol) || 'http:';
  if(proto==='file:') return [LOCAL_BACKEND, 'http://127.0.0.1:8082'];
  const list = [''];
  if(proto!=='https:') list.push(LOCAL_BACKEND, 'http://127.0.0.1:8082');
  return list;
};
/* GET /api/health: жив ли backend и какой он версии. Никогда не бросает. */
PGX.health = async function(base){
  if(isPreviewLoopback(base)) return null;
  const url = (base||'') + '/api/health';
  try{
    const resp = await fetch(url, {method:'GET', headers:{'Accept':'application/json'}});
    if(!resp || !resp.ok || typeof resp.json!=='function') return null;
    const data = await resp.json();
    if(!data || data.ok!==true) return null;
    return { base:base||'', service:data.service||'', api:Number(data.api)||0,
             endpoints:Array.isArray(data.endpoints)?data.endpoints:[] };
  }catch(e){ return null }
};
/* Автопоиск backend перед первым запросом: заполняет state.backend/backendOk.
   Ошибок не бросает — если ничего не нашли, запрос всё равно уйдёт по
   текущему адресу, а понятную причину соберёт PGX.api. */
PGX.detectBackend = async function(){
  const cands = PGX.backendCandidates();
  for(const base of cands){
    const info = await PGX.health(base);
    if(info){
      PGX.state.backend = base;
      PGX.state.backendOk = true;
      PGX.state.backendInfo = info;
      return info;
    }
  }
  PGX.state.backend = null;
  PGX.state.backendOk = false;
  PGX.state.backendInfo = null;
  return null;
};
/* Почему backend не отвечает — текст для модалки и значка предупреждения. */
PGX.backendHint = function(){
  const manual = (PGX.cfg.backend||'').trim();
  const https = typeof location!=='undefined' && location.protocol==='https:';
  if(manual) return 'Проверьте адрес backend «'+manual+'»: там должен отвечать server.js (npm start).';
  if(https) return 'Откройте дашборд по адресу запущенного server.js (npm start → http://localhost:8082) '+
    'или укажите его адрес в поле «Backend»: со страницы по HTTPS браузер не пустит запрос на http://localhost.';
  return 'Запустите backend: npm start в папке дашборда — и откройте страницу по адресу http://localhost:8082 '+
    '(или впишите адрес запущенного server.js в поле «Backend»).';
};
PGX.api = async function(pathName, body){
  const base = PGX.backendBase();
  if(isPreviewLoopback(base)){
    PGX.state.stage = 'backend';
    throw new Error('В удалённом предпросмотре локальный backend недоступен. Очистите поле Backend для использования сервера страницы или укажите доступный HTTPS-адрес.');
  }
  const url = base + pathName;
  let resp;
  try{
    resp = await fetch(url, {
      method:'POST',
      headers:{ 'Content-Type':'application/json' },
      body: JSON.stringify(body||{})
    });
  }catch(e){
    /* Текст короткий: «что делать» показывают модалка и значок ⚠ отдельной
       строкой (PGX.backendHint) — иначе заметка загрузки превращается в абзац. */
    PGX.state.stage = 'backend';
    throw new Error('backend-прокси не отвечает по адресу '+PGX.backendLabel(base));
  }
  let data=null;
  try{ if(typeof resp.json==='function') data = await resp.json() }
  catch(e){ /* не JSON — сообщим статусом */ }
  const ours = !!(data && data.service==='inplan-dashboard');
  if(resp.status===404 && !ours){
    /* Самая частая причина «PG: Not found»: страница открыта НЕ с server.js,
       и POST /api/pg/* упирается в статический хостинг, который отвечает
       своим 404. Так и пишем — вместо чужого «Not found». */
    PGX.state.stage = 'backend';
    throw new Error('по адресу '+PGX.backendLabel(base)+' нет backend-прокси: на '+pathName+
      ' пришёл ответ 404'+((data&&data.error)?' «'+data.error+'»':''));
  }
  if(resp.status===404 && ours){
    PGX.state.stage = 'backend';
    throw new Error('backend по адресу '+PGX.backendLabel(base)+' не знает эндпоинт '+pathName+
      ': версия устарела, обновите server.js и перезапустите npm start');
  }
  /* структурированная ошибка в теле — отвечал API (наш или совместимый):
     это проблема Postgres, а не отсутствие прокси */
  const apiErr = !!(data && data.error);
  if(!resp.ok){
    PGX.state.stage = (ours||apiErr) ? 'pg' : 'backend';
    throw new Error((data&&data.error)||('backend по адресу '+PGX.backendLabel(base)+
      ' ответил HTTP '+resp.status));
  }
  if(!data || data.ok===false){
    PGX.state.stage = (ours||apiErr) ? 'pg' : 'backend';
    throw new Error((data&&data.error)||'пустой ответ backend-прокси по адресу '+PGX.backendLabel(base));
  }
  PGX.state.stage = null;
  PGX.state.backendOk = true;          // запрос прошёл — backend точно на месте
  return data;
};
PGX.connBody = function(){
  const c = PGX.cfg;
  return { host:c.host, port:Number(c.port)||5432, database:c.database,
           user:c.user, password:c.password, ssl:c.ssl||'auto' };
};

/* Подписи версий — необязательный справочник. Ключ кеша не содержит сами
   креды: используем короткий отпечаток параметров, чтобы не повторять запрос
   при выборе нескольких версий и всё же сбрасывать кеш при смене подключения. */
function scenarioNamesKey(){
  const c=PGX.cfg;
  const raw=[c.backend,c.host,c.port,c.user,c.password,c.ssl].map(v=>String(v||'')).join('\u001f');
  let hash=2166136261;
  for(let i=0;i<raw.length;i++){
    hash^=raw.charCodeAt(i);
    hash=Math.imul(hash,16777619);
  }
  return raw.length+':'+(hash>>>0).toString(16);
}
PGX.invalidateScenarioNames = function(){
  const s=PGX.state;
  s.scenarioNamesGeneration=(s.scenarioNamesGeneration||0)+1;
  s.scenarioNames=[]; s.scenarioNamesLoaded=false; s.scenarioNamesKey=null;
  s.scenarioNamesPending=null; s.scenarioNamesError=null;
};
/* Сервер игнорирует database из тела и открывает ровно pgs_app_metadata_db.
   Ошибка этого справочника не должна ломать основную загрузку: возвращаем [] и
   оставляем фронтенду прежний scenario.xlsx/технический labelFor. */
PGX.scenarioNamesCurrent = function(){
  return !!(PGX.state.scenarioNamesLoaded && PGX.state.scenarioNamesKey===scenarioNamesKey());
};
PGX.scenarioNamesRequestKey = scenarioNamesKey;
PGX.loadScenarioNames = async function(options){
  const force=!!(options&&options.force), c=PGX.cfg, s=PGX.state;
  const key=scenarioNamesKey();
  if(!c.host || !c.user){
    PGX.invalidateScenarioNames();
    return [];
  }
  if(s.scenarioNamesPending && s.scenarioNamesPending.key===key)
    return s.scenarioNamesPending.promise;
  if(!force && s.scenarioNamesLoaded && s.scenarioNamesKey===key)
    return s.scenarioNames.slice();

  const generation=s.scenarioNamesGeneration||0;
  let pending;
  const promise=(async()=>{
    try{
      const body=PGX.connBody();
      body.database='pgs_app_metadata_db';
      const result=await PGX.api('/api/pg/scenarios',body);
      const rows=(result.scenarios||[]).map(r=>({
        sys_id:String(r&&r.sys_id!=null?r.sys_id:'').trim(),
        name:String(r&&r.name!=null?r.name:'').trim()
      })).filter(r=>r.sys_id&&r.name);
      if((s.scenarioNamesGeneration||0)===generation && key===scenarioNamesKey()){
        s.scenarioNames=rows; s.scenarioNamesLoaded=true;
        s.scenarioNamesKey=key; s.scenarioNamesError=null;
      }
      return rows;
    }catch(e){
      if((s.scenarioNamesGeneration||0)===generation && key===scenarioNamesKey()){
        s.scenarioNames=[]; s.scenarioNamesLoaded=true;
        s.scenarioNamesKey=key; s.scenarioNamesError=e.message;
      }
      return [];
    }finally{
      if(s.scenarioNamesPending===pending) s.scenarioNamesPending=null;
    }
  })();
  pending={key,promise};
  s.scenarioNamesPending=pending;
  return promise;
};

/* PG-подключение считается настроенным, когда заданы хост/база/логин —
   пароль может быть пустым (trust-аутентификация). Без этих полей
   загрузчик работает по ClickHouse/demand_coverage, как раньше. */
PGX.enabled = function(){
  const c = PGX.cfg;
  return !!(c.host && c.database && c.user);
};

/* ─────────────── 4. СХЕМЫ И АГРЕГАТ ─────────────── */
/* Первый вызов в рамках загрузки: получить список схем с independent_demand.
   Ошибка запоминается до смены кредов/переподключения — 10 версий не должны
   отправлять 10 одинаковых неудачных запросов. */
PGX.ensureSchemas = async function(){
  if(PGX.state.connected) return PGX.state.schemas;
  if(PGX.state.schemasPending) return PGX.state.schemasPending;
  if(PGX.state.checked && PGX.state.lastError) throw new Error(PGX.state.lastError);
  PGX.state.checked = true;
  const pending = (async ()=>{
    try{
      /* сначала ищем сам backend — чтобы отличить «нет прокси» от «ошибка PG» */
      if(PGX.state.backendOk===null) await PGX.detectBackend();
      const r = await PGX.api('/api/pg/schemas', PGX.connBody());
      PGX.state.schemas = (r.schemas||[]).map(s=>({schema:String(s.schema), n:Number(s.n)||0}));
      PGX.state.connected = true;
      PGX.state.lastError = null;
      PGX.session.enable();
      PGX.session.touch();
      return PGX.state.schemas;
    }catch(e){
      PGX.state.connected = false;
      PGX.state.lastError = e.message;
      throw e;
    }finally{
      if(PGX.state.schemasPending === pending) PGX.state.schemasPending = null;
    }
  })();
  PGX.state.schemasPending = pending;
  return pending;
};
/* Дисквалификация текущего подключения — при смене кредов в модалке.
   Адрес backend ищем заново: его могли поправить в том же окне. */
PGX.invalidate = function(){
  PGX.state.connected=false; PGX.state.checked=false; PGX.state.schemas=[];
  PGX.state.schemasPending=null;
  PGX.state.lastError=null; PGX.state.lastDataError=null; PGX.state.stage=null;
  PGX.state.backend=null; PGX.state.backendOk=null; PGX.state.backendInfo=null;
  PGX.invalidateScenarioNames();
};
/* Схема Postgres для базы ClickHouse: data_public_2 ↔ public_2.
   Список схем из backend — справочник: имя матчится без префикса в любом
   регистре («Data_public_2» → «public_2»), затем по номеру версии
   («public_4899» ↔ единственная схема, оканчивающаяся на 4899). Когда список
   ещё не получен, возвращаем снятое имя как есть — схему подберёт backend. */
PGX.pgSchemaFor = function(db){
  const stripped = String(db||'').replace(/^data_/i,'');
  /* ручное соответствие важнее любых догадок по имени */
  const ov = (PGX.cfg.schemaMap||{})[String(db||'').toLowerCase()];
  if(ov) return String(ov);
  const list = (PGX.state.schemas||[]).map(s=>String(s.schema));
  if(!list.length) return stripped;
  const cands = [stripped, String(db||''), 'data_'+stripped];
  for(const c of cands){
    const hit = list.find(s=>s.toLowerCase()===String(c).toLowerCase());
    if(hit) return hit;
  }
  const num = (stripped.match(/(\d+)\s*$/)||[])[1];
  if(num){
    const re = new RegExp('(^|[^0-9])'+num+'$');
    const hits = list.filter(s=>re.test(s));
    if(hits.length===1) return hits[0];
  }
  return stripped;
};
/* Сопоставление выбранных версий ClickHouse и схем Postgres — для модалки:
   [{db:'data_public_4899', schema:'public_4899', ok:true, manual:false, n:123}].
   ok=false — такой схемы в Postgres нет: версия уйдёт в фолбэк
   demand_coverage, пока пользователь не выберет схему руками. */
PGX.schemaPlan = function(dbs){
  const list = PGX.state.schemas||[];
  const man = PGX.cfg.schemaMap||{};
  return (dbs||[]).map(db=>{
    const schema = PGX.pgSchemaFor(db);
    const hit = list.find(s=>String(s.schema).toLowerCase()===String(schema).toLowerCase());
    return { db, schema, ok:!!hit, manual:!!man[String(db||'').toLowerCase()], n:hit?hit.n:0 };
  });
};
/* Ручная привязка версии к схеме (или сброс в автоподбор пустым значением).
   Сохраняется в автосессии: выбор переживает перезагрузку страницы. */
PGX.setSchemaOverride = function(db, schema){
  const key = String(db||'').toLowerCase();
  if(!key) return;
  if(!PGX.cfg.schemaMap || typeof PGX.cfg.schemaMap!=='object') PGX.cfg.schemaMap = {};
  const val = String(schema||'').trim();
  if(val) PGX.cfg.schemaMap[key] = val;
  else delete PGX.cfg.schemaMap[key];
  PGX.session.touch();
  return PGX.cfg.schemaMap;
};
/* Короткая диагностика для значка предупреждения в шапке:
   {stage:'backend'|'pg', title, detail, hint}. null — проблем нет. */
PGX.problem = function(){
  if(!PGX.enabled()) return null;
  const msg = PGX.state.lastError || PGX.state.lastDataError;
  if(!msg) return null;
  const backend = PGX.state.stage==='backend';
  return {
    stage: backend?'backend':'pg',
    title: backend?'Backend-прокси PostgreSQL недоступен':'PostgreSQL: таблица independent_demand недоступна',
    detail: msg,
    hint: backend?PGX.backendHint():''
  };
};
/* Числа в ответе обычно уже JSON-number: server.js нормализует PG numeric.
   Но совместимый/старый прокси может вернуть numeric строкой, в том числе с
   десятичной запятой. Не превращаем такое значение в ноль на границе API. */
function apiNumberOrNull(value){
  if(typeof value === 'number') return Number.isFinite(value)?value:null;
  if(value===undefined || value===null) return null;
  let s=String(value).trim().replace(/[\s\u00a0\u202f]/g,'');
  if(!s) return null;
  const comma=s.lastIndexOf(','), dot=s.lastIndexOf('.');
  if(comma>=0 && dot>=0){
    if(comma>dot) s=s.replace(/\./g,'').replace(',','.');
    else s=s.replace(/,/g,'');
  }else if(comma>=0){
    const p=s.split(',');
    s=p.length===2 && p[1].length<=2 ? p[0]+'.'+p[1] : s.replace(/,/g,'');
  }
  const n=Number(s);
  return Number.isFinite(n)?n:null;
}
function apiNumber(value){
  const n=apiNumberOrNull(value);
  return n===null?0:n;
}
/* Агрегат неограниченного спроса версии: {demUnc, n, periods:[{k,demUnc}], schema}.
   Бросает ошибку — вызывающий (loadVersionAgg) перейдёт к следующему источнику. */
PGX.uncFor = async function(db, gran){
  await PGX.ensureSchemas();
  const schema = PGX.pgSchemaFor(db);
  /* схему выбрал человек — backend не должен подбирать похожую */
  const exact = !!(PGX.cfg.schemaMap||{})[String(db||'').toLowerCase()];
  let r;
  try{
    r = await PGX.api('/api/pg/unc', Object.assign(PGX.connBody(), {schema, gran:Number(gran), exact}));
  }catch(e){
    /* ошибка данных версии не гасит подключение (другие версии могут
       прочитаться), но попадает в значок предупреждения */
    PGX.state.lastDataError = e.message;
    throw e;
  }
  PGX.state.lastDataError = null;
  const orderCount=apiNumberOrNull(r.n);
  const rawOrders = Array.isArray(r.orders) ? r.orders : [];
  const orders = [];
  for(let i=0; i<rawOrders.length; i++){
    const o = rawOrders[i] || {};
    const demandqty = apiNumber(o.demandqty);
    if(Math.abs(demandqty) <= 1e-9) continue;
    orders.push({
      sourceId:o.sourceId||orders.length+1, item:String(o.item||''),
      demandqty, periodid:String(o.periodid||''),
      dmdstream:String(o.dmdstream||''), periodtype:apiNumber(o.periodtype),
      demandtype:o.demandtype==null?'':String(o.demandtype),
      loc:String(o.loc||''), date:String(o.date||'')
    });
  }
  const rawN = orderCount===null ? 0 : Math.max(0,Math.trunc(orderCount));
  const effectiveN = (orderCount!==null && rawOrders.length===rawN && orders.length<rawOrders.length)
    ? orders.length : rawN;
  return { demUnc:apiNumber(r.demUnc), n:effectiveN,
           countAvailable:orderCount!==null,
           periods:(r.periods||[]).map(p=>({k:String(p.k), demUnc:apiNumber(p.demUnc)})),
           /* Построчный вход нужен для полного реестра RCA. Старый backend
              может не прислать orders — тогда загрузчик сохранит прежний
              агрегатный режим без выдуманных строк. */
           orders,
           schema:r.schema||schema, table:r.table||'independent_demand',
           qtySource:r.qtySource||((r.cols||{}).qty)||'demandqty',
           keyCols:Array.isArray(r.keyCols)?r.keyCols:[], distinct:!!r.distinct,
           diagnostics:r.diagnostics||null };
};

/* При загрузке страницы: подставить креды из автосессии (без сети). */
PGX.restoreSession();
})();
