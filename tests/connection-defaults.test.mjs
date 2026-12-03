import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jsdomPkg from 'jsdom';

const { JSDOM, VirtualConsole, requestInterceptor } = jsdomPkg;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const mime = { '.js':'application/javascript', '.css':'text/css', '.html':'text/html' };

async function boot(t, { url = 'http://localhost:8080/', storage = {} } = {}) {
  const origin = new URL(url).origin;
  const resources = requestInterceptor(request => {
    const u = new URL(request.url);
    const file = path.join(root, u.pathname);
    if (u.origin === origin && fs.existsSync(file) && fs.statSync(file).isFile())
      return new Response(fs.readFileSync(file), {headers:{'Content-Type':mime[path.extname(file)] || 'application/octet-stream'}});
    return new Response('');
  });
  const calls = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', () => {});
  const dom = new JSDOM(html, { url, runScripts:'dangerously', pretendToBeVisual:true,
    virtualConsole:vc, resources:{interceptors:[resources]},
    beforeParse(w){
      for(const [key,value] of Object.entries(storage)) w.localStorage.setItem(key, JSON.stringify(value));
      w.fetch = async (url, options = {}) => {
        calls.push({url:String(url), options});
        if(String(url).endsWith('/api/health')) return {ok:true, json:async()=>({ok:true,service:'inplan-dashboard',api:2})};
        if(String(url).includes('/api/pg/')) return {ok:true, json:async()=>({schemas:[],scenarios:[]})};
        return {ok:true, text:async()=>''};
      };
    }
  });
  t.after(()=>dom.window.close());
  await new Promise(resolve=>dom.window.addEventListener('load',resolve));
  await new Promise(resolve=>setTimeout(resolve,400));
  return { w:dom.window, d:dom.window.document, calls };
}

test('предзаполнение формы, редактирование, переключение и запросы', async t => {
  const {w,d,calls} = await boot(t);
  w.CHX.openModal();
  const value = id=>d.getElementById(id).value;
  assert.equal(value('chmMode'),'proxy');
  assert.equal(value('chmProxy'),'https://127.0.0.1:8443/api/clickhouse/proxy');
  for(const [id,v] of Object.entries({pgmBackend:'http://127.0.0.1:8082',pgmHost:'172.29.0.10',pgmPort:'5432',pgmDb:'pgs_app_data_db',pgmUser:'vasily_admin',pgmPass:'',pgmSsl:'off'})) assert.equal(value(id),v,id);
  await w.CHX.query('SELECT 1');
  assert.match(calls.at(-1).url, /^https:\/\/127\.0\.0\.1:8443\/api\/clickhouse\/proxy\/\?/);
  d.getElementById('chmProxy').value = 'https://proxy.example/ch';
  d.getElementById('pgmHost').value = 'custom-pg';
  d.getElementById('pgmPass').value = 'secret';
  const mode=d.getElementById('chmMode'); mode.value='direct'; mode.dispatchEvent(new w.Event('change'));
  assert.equal(value('pgmHost'),'custom-pg'); assert.equal(value('pgmPass'),'secret');
  d.getElementById('chmMode').value='proxy'; d.getElementById('chmMode').dispatchEvent(new w.Event('change'));
  assert.equal(value('chmProxy'),'https://proxy.example/ch');
  await w.CHX.query('SELECT 1');
  const ch=calls.at(-1); assert.match(ch.url,/^https:\/\/proxy\.example\/ch\/\?/);
  assert.equal(ch.options.headers['X-ClickHouse-User'],undefined);
  await w.PGX.ensureSchemas();
  const pg=calls.find(c=>c.url.endsWith('/api/pg/schemas'));
  assert.equal(pg.url,'http://127.0.0.1:8082/api/pg/schemas');
  assert.deepEqual(JSON.parse(pg.options.body),{host:'custom-pg',port:5432,database:'pgs_app_data_db',user:'vasily_admin',password:'secret',ssl:'off'});
});

test('сохранённые сессии и профили имеют приоритет', async t => {
  const rec=cfg=>({v:1,expiresAt:Date.now()+3600000,cfg});
  const pg={backend:'https://backend.example',host:'saved-host',port:7777,database:'saved-db',user:'saved-user',password:'saved-pass',ssl:'strict'};
  const ch={host:'saved-ch',port:8123,proto:'https',user:'ch-user',pass:'ch-pass',useProxy:false,proxyUrl:'/old',schemas:[],base:'',gran:4};
  const profile={name:'saved',...ch,host:'profile-host',proxyUrl:'/profile'};
  const {w}=await boot(t,{storage:{inplan_pg_session_v1:rec(pg),inplan_ch_session_v1:rec(ch),inplan_ch_profiles_v1:[profile]}});
  await w.CHX.restoreSession();
  for(const [k,v] of Object.entries(pg)) assert.equal(w.PGX.cfg[k],v,k);
  for(const [k,v] of Object.entries(ch)) if(k!=='schemas') assert.equal(w.CHX.cfg[k],v,k);
  assert.equal(w.CHX.profiles.apply('saved'),true);
  assert.equal(w.CHX.cfg.host,'profile-host'); assert.equal(w.CHX.cfg.useProxy,false); assert.equal(w.CHX.cfg.proxyUrl,'/profile');
});

test('удалённое превью не обращается к loopback и может использовать относительный backend', async t => {
  const {w,calls}=await boot(t,{url:'https://8082-sandbox.e2b.app/'});
  await assert.rejects(w.CHX.query('SELECT 1'),/локальный адрес ClickHouse недоступен/);
  await assert.rejects(w.PGX.ensureSchemas(),/локальный backend недоступен/);
  assert.equal(calls.length,0);
  w.PGX.cfg.backend=''; w.PGX.invalidate();
  await w.PGX.ensureSchemas();
  assert.ok(calls.some(c=>c.url==='/api/pg/schemas'));
});
