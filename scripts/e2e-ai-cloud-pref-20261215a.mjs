/* ============================================================
 * e2e-ai-cloud-pref-20261215a.mjs
 * 验证 20261215a（用户本次明确要求）：「保存设置以后，请在偏好设置中保存这些
 * 数据，方便一键填写这些数据」——AI 配置云端偏好 + 一键填入。
 *  ① 静态接线：CloudSync.saveAiConfig / loadAiConfig（独立 Gist 文件 snt-ai-config.json）、
 *     app.js 云端偏好函数与 setup 暴露、偏好弹窗两个按钮（☁️ 存到云端 / 📥 一键填入）；
 *  ② CloudSync 纯函数层：saveAiConfig 无 gistId 时走 POST 创建、有 gistId 走 PATCH，
 *     loadAiConfig 支持主 Gist 与独立 Gist 两种存放位置；
 *  ③ 浏览器层：mock GitHub Gist API → 存到云端（断言请求体含四项）→ 一键填入
 *     （断言表单四项被填回），并回归「保存设置」后本机仍自动回填。
 * 用法：node scripts/e2e-ai-cloud-pref-20261215a.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const VUE_LOCAL = path.join(ROOT, '_repo_tmp', 'vue.global.prod.js');
const VER = '20261215a';
const ADMIN_PW = 'Admin@2026';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [NG] ' + name + (extra ? '  -> ' + String(extra).slice(0, 300) : '')); }
}
function serveStatic(dir) {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (p === '/') p = '/index.html';
    const f = path.join(dir, p);
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('404'); return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ srv, port: srv.address().port })));
}
const json = obj => ({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(obj) });

/* ---- CloudSync 纯函数层沙箱（stub localStorage / fetch） ---- */
function loadCloudSync(fetchLog, fetchImpl) {
  const src = fs.readFileSync(path.join(ROOT, 'js/cloud-sync.js'), 'utf8');
  const sandbox = new Function('localStorage', 'fetch', 'window',
    src + '\nreturn CloudSync;');
  return sandbox(
    { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    fetchImpl || ((url, opt) => { fetchLog.push({ url, opt: opt || {} }); return Promise.resolve({ ok: true, status: 201, json: () => Promise.resolve({ id: 'gist-new' }), text: () => Promise.resolve('') }); }),
    {}
  );
}

async function main() {
  console.log('0) 静态接线检查');
  const appTxt = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const csTxt = fs.readFileSync(path.join(ROOT, 'js/cloud-sync.js'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('CloudSync 新增独立文件名 snt-ai-config.json', csTxt.includes("AI_CFG_FILENAME: 'snt-ai-config.json'"));
  check('CloudSync.saveAiConfig / loadAiConfig 已实现', csTxt.includes('async saveAiConfig(') && csTxt.includes('async loadAiConfig('));
  check('saveAiConfig 无 gistId 时创建独立 Gist', /async saveAiConfig[\s\S]*?public: false/.test(csTxt));
  check('app.js 新增云端偏好函数', appTxt.includes('async function saveAiCloudPref') && appTxt.includes('async function fillAiFromCloudPref') && appTxt.includes('function syncAiCloudPref'));
  check('saveSettings 保存后自动静默同步', appTxt.includes('syncAiCloudPref(true)'));
  check('一键填入只填表单（核对后手动保存）', /fillAiFromCloudPref[\s\S]*?aiEndpoint\.value = String\(cfg\.aiEndpoint \|\| ''\)/.test(appTxt));
  check('setup 暴露 aiCloudPref / saveAiCloudPref / fillAiFromCloudPref', appTxt.includes('aiCloudPref, saveAiCloudPref, fillAiFromCloudPref,'));
  check('偏好弹窗新增两个按钮', indexTxt.includes('☁️ 存到云端') && indexTxt.includes('📥 一键填入'));
  check('按钮按登录态禁用', indexTxt.includes(':disabled="aiCloudPref.saving || !cloud.loggedIn"') && indexTxt.includes(':disabled="aiCloudPref.loading || !cloud.loggedIn"'));
  check('旧保存逻辑未动（本机落盘 + 独立备份）', appTxt.includes('try { Store.saveNow(); } catch (e) { /* ignore */ }') && appTxt.includes('writePrefsMirror();'));

  console.log('\n1) CloudSync 纯函数层（请求体与存放位置）');
  const log = [];
  const CS = loadCloudSync(log);
  const cfg = { aiEndpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', aiKey: 'sk-test', aiModel: 'glm-4-flash', aiProxy: 'https://aiproxy.sichina.dpdns.org', savedAt: '2026/12/15 16:00:00' };
  // 无 gistId → POST 独立 Gist
  const id1 = await CS.saveAiConfig('tok', '', cfg);
  check('无 gistId → POST 创建独立 Gist，返回新 id', id1 === 'gist-new' && log[0].url.endsWith('/gists') && log[0].opt.method === 'POST');
  const body1 = JSON.parse(log[0].opt.body);
  check('请求体含独立文件 snt-ai-config.json', !!(body1.files && body1.files['snt-ai-config.json']));
  const saved = JSON.parse(body1.files['snt-ai-config.json'].content);
  check('快照四项完整（endpoint/key/model/proxy）', saved.aiEndpoint === cfg.aiEndpoint && saved.aiKey === cfg.aiKey && saved.aiModel === cfg.aiModel && saved.aiProxy === cfg.aiProxy);
  // 有 gistId → PATCH 主 Gist
  log.length = 0;
  const id2 = await CS.saveAiConfig('tok', 'g-main', cfg);
  check('有 gistId → PATCH 主 Gist（不新建）', id2 === 'g-main' && log[0].opt.method === 'PATCH' && log[0].url.endsWith('/gists/g-main'));
  // loadAiConfig：主 Gist 有文件
  const stubFetch = (url) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ files: { 'snt-ai-config.json': { content: JSON.stringify(cfg) } } }) });
  const CS2 = loadCloudSync([], stubFetch);
  const got = await CS2.loadAiConfig('tok', 'g-main');
  check('loadAiConfig 从主 Gist 读取成功', !!got && got.aiModel === 'glm-4-flash', JSON.stringify(got));
  // loadAiConfig：云端无文件 → null
  const CS3 = loadCloudSync([], () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ files: {} }) }));
  check('loadAiConfig 云端无配置 → 返回 null', await CS3.loadAiConfig('tok', 'g-x') === null);

  console.log('\n2) 浏览器：存到云端 + 一键填入全流程');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|news\.10jqka\.com\.cn|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn|sichina\.dpdns\.org|open\.bigmodel\.cn)/.test(u.href), r => r.abort());
  // mock GitHub Gist API
  let gistHasCfg = false;
  let captured = null;
  await page.route(u => u.href.startsWith('https://api.github.com/'), async r => {
    const h = r.request().url();
    if (h.endsWith('/user')) return r.fulfill(json({ login: 'tester', name: 'tester' }));
    if (h.endsWith('/gists') && r.request().method() === 'GET') {
      return r.fulfill(json(gistHasCfg ? [{ id: 'g1', files: { 'snt-ai-config.json': { content: JSON.stringify(captured) } } }] : []));
    }
    if ((h.endsWith('/gists') && r.request().method() === 'POST') || (h.includes('/gists/g1') && r.request().method() === 'PATCH')) {
      const body = JSON.parse(r.request().postData() || '{}');
      if (body.files && body.files['snt-ai-config.json']) {
        captured = JSON.parse(body.files['snt-ai-config.json'].content);
        gistHasCfg = true;
      }
      return r.fulfill(json({ id: 'g1' }));
    }
    if (h.includes('/gists/g1')) {
      return r.fulfill(json(gistHasCfg
        ? { id: 'g1', files: { 'stock-news-data.json': { content: '{}' }, 'snt-ai-config.json': { content: JSON.stringify(captured) } } }
        : { id: 'g1', files: { 'stock-news-data.json': { content: '{}' } } }));
    }
    return r.fulfill(json({}));
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async pw => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.saveAiCloudPref === 'function';
  }, null, { timeout: 60000 });

  // 登录云端（直接设置凭据，绕过真实 GitHub 登录 UI）
  await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.cloud.token = 'fake-token';
    p.cloud.loggedIn = true;
    p.cloud.user = 'tester';
    p.cloud.gistId = '';
  });

  // 步骤 A：填表单 → 保存设置 → 断言自动静默同步（请求体含四项）
  await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.aiEndpoint = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
    p.aiKey = 'sk-e2e-key';
    p.aiModel = 'glm-4-flash';
    p.aiProxy = 'https://aiproxy.sichina.dpdns.org';
    p.saveSettings();
  });
  await page.waitForTimeout(1500);
  check('保存设置后自动同步：请求体含独立文件与四项',
    !!captured && captured.aiEndpoint.includes('open.bigmodel.cn') && captured.aiKey === 'sk-e2e-key'
    && captured.aiModel === 'glm-4-flash' && captured.aiProxy.includes('aiproxy.sichina.dpdns.org'),
    JSON.stringify(captured));
  check('云端状态提示已存', (await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return p.aiCloudPref.note || '';
  })).includes('已存云端'));

  // 步骤 B：清空表单 → 一键填入 → 四项被填回
  await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.aiEndpoint = ''; p.aiKey = ''; p.aiModel = ''; p.aiProxy = '';
    return p.fillAiFromCloudPref();
  });
  await page.waitForTimeout(800);
  const filled = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return { e: p.aiEndpoint, k: p.aiKey, m: p.aiModel, x: p.aiProxy, note: p.aiCloudPref.note };
  });
  check('一键填入：API 地址填回', filled.e.includes('open.bigmodel.cn'), JSON.stringify(filled.e));
  check('一键填入：Key 填回', filled.k === 'sk-e2e-key');
  check('一键填入：模型名填回', filled.m === 'glm-4-flash');
  check('一键填入：代理地址填回', filled.x.includes('aiproxy.sichina.dpdns.org'));
  check('填入后提示需点保存设置', filled.note.includes('保存设置'), filled.note);

  // 步骤 C：点「保存设置」落本机 → prefs 状态「已保存」
  await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.showPrefs = true;
    p.saveSettings();
  });
  await page.waitForTimeout(600);
  const savedState = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return { dirty: p.prefsDirty, endpoint: p.D.settings.aiEndpoint };
  });
  check('核对后点保存设置：本机落盘（prefsDirty=false）', savedState.dirty === false, JSON.stringify(savedState));

  check('无未捕获 JS 异常', errors.length === 0, errors.slice(0, 3).join('; '));
  await browser.close();
  srv.close();

  console.log('\n========================================');
  console.log('[RESULT] ' + pass + '/' + (pass + fail) + ' 通过' + (fail === 0 ? '  ALL GREEN' : '  HAS FAILURES'));
  process.exitCode = fail === 0 ? 0 : 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
