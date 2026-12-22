/* ============================================================
 * _e2e-news-pool-cap-20261222a.mjs
 * 验证 20261222a（用户明确要求：点刷新后不再一直卡在「抓取中…」，且不影响功能）：
 *  1) 静态接线：版本戳、_inflWithCap 逐源超时、看门狗、按钮 loading 态保留；
 *  2) _inflWithCap 单元行为：超时返回 fallback / 正常返回真值 / reject 返回 fallback / 定时器清理；
 *  3) 端到端慢源挂起场景：三路外部实时源永不响应，点「刷新新闻池」，
 *     验证 newsPoolLoading 在 <=18s 内复位、按钮可再次点击、四源落盘快照照常加载、
 *     两板块照常重算、无 JS 错误。
 *  改动边界：仅加超时保护，不改任何评分/排序/口径/数据源/分类/方向/账号规则。
 *
 * 用法：node scripts/_e2e-news-pool-cap-20261222a.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = fs.existsSync(path.join(__dirname, '..', 'js', 'app.js'))
  ? path.resolve(__dirname, '..')
  : 'E:/WorkBuddy/2026-10-14-15-58-01/stock-news-tracker';
const VUE_LOCAL = path.join(ROOT, '_repo_tmp', 'vue.global.prod.js');
const VER = '20261222a';
const ADMIN_PW = 'Admin@2026';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2'
};
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [NG] ' + name + (extra ? '  -> ' + String(extra).slice(0, 500) : '')); }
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

console.log('=== 20261222a 刷新新闻池防卡死 E2E ===\n');

const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const authBoot = fs.readFileSync(path.join(ROOT, 'js', 'auth-boot.js'), 'utf8');

console.log('1) 静态接线');
check('版本戳 index.html ' + VER, (idxHtml.match(new RegExp(VER, 'g')) || []).length >= 16, 'n=' + (idxHtml.match(new RegExp(VER, 'g')) || []).length);
check('版本戳 auth-boot ASSET_V=' + VER, authBoot.includes("ASSET_V = '" + VER + "'"));
check('超时保护函数 _inflWithCap 存在', appSrc.includes('function _inflWithCap(p, ms, fallback)'));
check('_inflWithCap 含 clearTimeout（清理定时器）', /function _inflWithCap[\s\S]{0,600}clearTimeout\(timer\)/.test(appSrc));
check('inflEnsureNews 9 路全部包 _inflWithCap', (appSrc.match(/_inflWithCap\((dailyPromise|toutiaoPromise|thsPromise|hotBoardPromise|thsBriefPromise|emBriefPromise|ghBriefPromise|emLivePromise|ghLivePromise)/g) || []).length === 9,
  'n=' + (appSrc.match(/_inflWithCap\((dailyPromise|toutiaoPromise|thsPromise|hotBoardPromise|thsBriefPromise|emBriefPromise|ghBriefPromise|emLivePromise|ghLivePromise)/g) || []).length);
check('外部实时源 8s 上限', /_inflWithCap\(thsPromise, 8000, \[\]\)/.test(appSrc) && /_inflWithCap\(emLivePromise, 8000, \[\]\)/.test(appSrc) && /_inflWithCap\(ghLivePromise, 8000, \[\]\)/.test(appSrc));
check('落盘快照 15s 上限', /_inflWithCap\(dailyPromise, 15000, \[\]\)/.test(appSrc) && /_inflWithCap\(ghBriefPromise, 15000, \[\]\)/.test(appSrc));
check('refreshNewsPool 含 22s 看门狗', /const watchdog = new Promise\(r => \{ wdTimer = setTimeout\(\(\) => r\('__timeout__'\), 22000\); \}\)/.test(appSrc));
check('refreshNewsPool 用 Promise.race([job, watchdog])', /Promise\.race\(\[job, watchdog\]\)/.test(appSrc));
check('超时分支释放 loading 且后台 job 静默 catch', /res === '__timeout__'[\s\S]{0,220}job\.catch\(\(\) => \{\}\)/.test(appSrc));
check('finally 必定清定时器并复位 loading', /finally \{[\s\S]{0,80}clearTimeout\(wdTimer\);[\s\S]{0,40}newsPoolLoading\.value = false;/.test(appSrc));
check('按钮 loading 态文案保留', idxHtml.includes("newsPoolLoading ? '⏳ 抓取中…' : '📰 刷新新闻池'"));
check('按钮仍在隐藏板块左侧', /📰 刷新新闻池[\s\S]{0,400}隐藏板块/.test(idxHtml));
check('_inflWithCap 已暴露供验证', appSrc.includes('refreshNewsPool, newsPoolLoading, resolveInfluence, _inflWithCap'));

console.log('\n2) 浏览器：_inflWithCap 单元行为 + 慢源挂起端到端');
(async () => {
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => u.href.startsWith('https://api.github.com/'), r => r.fulfill(json({ login: 'tester' })));

  // 关键：三路外部实时源「永不响应」（模拟慢网/限流挂起），而非快速 abort
  const HANG_RE = /^(https?:)?\/\/(news\.10jqka\.com\.cn|newsapi\.eastmoney\.com|www\.gelonghui\.com|push2\.eastmoney\.com|82\.push\.eastmoney\.com)/i;
  let hungReqs = 0;
  await page.route(u => HANG_RE.test(u.href), () => { hungReqs++; /* 故意不 fulfill/abort → 挂起 */ });
  // 其余行情/搜索域名快速 abort，避免真实网络拖慢
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn|sina|sthome|baidu|toutiao)/i.test(u.href), r => r.abort());

  const proxyReady = () => page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p._inflWithCap === 'function' && typeof p.refreshNewsPool === 'function';
  }, null, { timeout: 60000 });

  await page.goto('http://127.0.0.1:' + port + '/index.html#hot', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1200);
  await page.evaluate(async pw => {
    if (window.Auth && window.AuthUI) { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }
  }, ADMIN_PW);
  await proxyReady();
  await page.waitForTimeout(1200);

  // 2a) _inflWithCap 单元测试
  const unit = await page.evaluate(async () => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const cap = p._inflWithCap;
    const t0 = Date.now();
    const timeoutRes = await cap(new Promise(() => {}), 200, 'FB');
    const timeoutMs = Date.now() - t0;
    const okRes = await cap(Promise.resolve('REAL'), 1000, 'FB');
    let rejRes = null;
    try { rejRes = await cap(Promise.reject(new Error('boom')), 1000, 'FB'); } catch (e) { rejRes = 'THREW'; }
    return { timeoutRes, timeoutMs, okRes, rejRes };
  });
  check('永不 resolve 的 Promise 超时返回 fallback', unit.timeoutRes === 'FB', JSON.stringify(unit));
  check('超时时间在合理范围（150~1200ms）', unit.timeoutMs >= 150 && unit.timeoutMs <= 1200, 'ms=' + unit.timeoutMs);
  check('正常 Promise 返回真值', unit.okRes === 'REAL');
  check('reject 的 Promise 返回 fallback 不抛错', unit.rejRes === 'FB');

  // 2b) 端到端：外部实时源挂起时点刷新，按钮不得长期卡在「抓取中…」
  let hotTopicReqs = 0;
  await page.route(u => /\/data\/hot-topics\//.test(u.href), async r => { hotTopicReqs++; await r.continue(); });
  const before = hotTopicReqs;
  const tStart = Date.now();
  await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.refreshNewsPool();
  });
  // 立即确认进入 loading 态或很快完成
  let settled = false;
  try {
    await page.waitForFunction(() => {
      const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
      return p.newsPoolLoading === false;
    }, null, { timeout: 18000 });
    settled = true;
  } catch (e) { /* 超时则判失败 */ }
  const elapsed = Date.now() - tStart;
  check('慢源挂起时 loading 在 <=18s 内复位（不再卡数分钟）', settled, 'elapsed=' + elapsed + 'ms');
  check('确实触发了外部实时源挂起', hungReqs > 0, 'hungReqs=' + hungReqs);
  check('四源落盘快照照常请求（功能不受影响）', hotTopicReqs > before, `before=${before} after=${hotTopicReqs}`);

  // 按钮可再次点击（不永久 disabled）
  const btnEnabled = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return p.newsPoolLoading === false;
  });
  check('刷新按钮恢复可点击状态', btnEnabled);

  // 再次点击仍能正常完成（验证可重复触发、无残留定时器/状态锁）
  const before2 = hotTopicReqs;
  await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.refreshNewsPool();
  });
  let settled2 = false;
  try {
    await page.waitForFunction(() => {
      const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
      return p.newsPoolLoading === false;
    }, null, { timeout: 18000 });
    settled2 = true;
  } catch (e) { /* 超时则判失败 */ }
  check('二次点击刷新同样完成并复位', settled2);
  check('二次点击同样重新请求新闻池数据', hotTopicReqs > before2, `before2=${before2} after2=${hotTopicReqs}`);

  // 两板块仍有事件（功能完整）：轮询等 Vue 响应式更新与异步收尾完成
  let panels = { infl: 0, future: 0 };
  try {
    await page.waitForFunction(() => {
      const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
      const n = v => Array.isArray(v) ? v.length : (v && Array.isArray(v.value) ? v.value.length : 0);
      return n(p.inflEvents) > 0 && n(p.futureEvents) > 0;
    }, null, { timeout: 8000 });
  } catch (e) { /* 未达成则下方断言判失败 */ }
  panels = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const n = v => Array.isArray(v) ? v.length : (v && Array.isArray(v.value) ? v.value.length : 0);
    return { infl: n(p.inflEvents), future: n(p.futureEvents) };
  });
  check('影响力事件板块仍有数据', panels.infl > 0, JSON.stringify(panels));
  check('未来事件板块仍有数据', panels.future > 0, JSON.stringify(panels));
  check('页面无 JS 错误', errors.length === 0, errors.join(' | '));

  await browser.close();
  srv.close();
  console.log('\n=== 结果 ===');
  console.log('PASS=' + pass + ' FAIL=' + fail);
  console.log(fail === 0 ? 'ALL GREEN' : 'HAS FAILURES');
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('E2E ERR', e); process.exit(1); });
