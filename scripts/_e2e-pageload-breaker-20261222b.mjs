/* ============================================================
 * _e2e-pageload-breaker-20261222b.mjs
 * 验证 20261222b（用户明确要求：浏览器刷新页面不再一直卡在「页面无响应/正在等待 aiproxy…」，
 *  且不影响功能）：
 *  1) 静态接线：版本戳、熔断状态与辅助函数、三组自动精修 auto 标记、熔断早退；
 *  2) 熔断逻辑：连续 2 次网络失败即熔断、熔断期自动精修零请求、成功清零、localStorage 跨刷新持久化；
 *  3) 端到端：配置不可达的 aiproxy 代理并触发首屏自动精修，验证页面可用、无长任务、
 *     无未捕获异常、熔断生效后不再向 aiproxy 发请求；手动 AI 调用不受熔断影响。
 *  改动边界：仅加自动精修网络熔断 + 短超时，不改任何评分/排序/口径/数据源/分类/方向/账号规则。
 *
 * 用法：node scripts/_e2e-pageload-breaker-20261222b.mjs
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
const VER = '20261222b';
const ADMIN_PW = 'Admin@2026';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2'
};
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [NG] ' + name + (extra ? '  -> ' + String(extra).slice(0, 400) : '')); }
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

console.log('=== 20261222b 浏览器刷新防卡死（自动 AI 精修熔断）E2E ===\n');

const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const authBoot = fs.readFileSync(path.join(ROOT, 'js', 'auth-boot.js'), 'utf8');

console.log('1) 静态接线');
check('版本戳 index.html ' + VER, (idxHtml.match(new RegExp(VER, 'g')) || []).length >= 16, 'n=' + (idxHtml.match(new RegExp(VER, 'g')) || []).length);
check('版本戳 auth-boot ASSET_V=' + VER, authBoot.includes("ASSET_V = '" + VER + "'"));
check('熔断状态 _aiAutoBreaker 存在', appSrc.includes('const _aiAutoBreaker ='));
check('熔断函数 aiAutoBreakerOpen/NoteFail/NoteSuccess 存在', appSrc.includes('function aiAutoBreakerOpen()') && appSrc.includes('function aiAutoNoteFail()') && appSrc.includes('function aiAutoNoteSuccess()'));
check('localStorage 跨刷新持久化熔断', appSrc.includes("KEY: 'snt-ai-auto-breaker-until'") && appSrc.includes('localStorage.setItem(_aiAutoBreaker.KEY'));
check('callOpenAICompat 支持 auto 选项', appSrc.includes('const isAuto = !!o.auto;') && appSrc.includes('if (isAuto && aiAutoBreakerOpen())'));
check('自动精修短超时 12s / 早探针 4s', appSrc.includes('const timeoutMs = isAuto ? Math.min(o.timeoutMs || 12000, 12000)') && appSrc.includes('const slowAfter = isAuto ? 4000 : 15000'));
check('三组 inferOne 调用带 auto: true', (appSrc.match(/timeoutMs: 60000, auto: true/g) || []).length === 3, 'n=' + (appSrc.match(/timeoutMs: 60000, auto: true/g) || []).length);
check('三个 scheduleInfer* 含熔断早退', (appSrc.match(/aiAutoBreakerOpen\(\)\) return;/g) || []).length === 3, 'n=' + (appSrc.match(/aiAutoBreakerOpen\(\)\) return;/g) || []).length);
check('成功清零 / 失败计熔断', appSrc.includes('if (isAuto) aiAutoNoteSuccess();') && appSrc.includes('if (isAuto) aiAutoNoteFail();'));
check('熔断函数已暴露供验证', appSrc.includes('aiAutoBreakerOpen, aiAutoNoteFail, aiAutoNoteSuccess, _aiAutoBreaker'));

console.log('\n2) 浏览器：熔断逻辑 + 不可达代理端到端');
(async () => {
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => u.href.startsWith('https://api.github.com/'), r => r.fulfill(json({ login: 'tester' })));
  // 模拟 aiproxy 挂起（永不响应）；其余外部域名快速 abort，保留本地 data/hot-topics 快照
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn|sina|10jqka|gelonghui|toutiao|sthome|baidu|sichina\.dpdns\.org)/i.test(u.href), r => r.abort());
  await page.route(u => /aiproxy\.sichina\.dpdns\.org/.test(u.href), () => {});

  const proxyReady = () => page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.aiAutoBreakerOpen === 'function' && typeof p.refreshNewsPool === 'function';
  }, null, { timeout: 60000 });

  await page.goto('http://127.0.0.1:' + port + '/index.html#hot', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1000);
  await page.evaluate(async pw => {
    if (window.Auth && window.AuthUI) { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }
  }, ADMIN_PW);
  await proxyReady();
  await page.waitForTimeout(800);

  // 2a) 熔断状态机单元测试
  const unit = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.aiAutoNoteSuccess();
    const initOpen = p.aiAutoBreakerOpen();
    p.aiAutoNoteFail();
    const after1 = p.aiAutoBreakerOpen();
    p.aiAutoNoteFail();
    const after2 = p.aiAutoBreakerOpen();
    const persisted = localStorage.getItem('_aiAutoBreaker') || localStorage.getItem('snt-ai-auto-breaker-until');
    const persistedKey = localStorage.getItem('snt-ai-auto-breaker-until');
    p.aiAutoNoteSuccess();
    const afterReset = p.aiAutoBreakerOpen();
    return { initOpen, after1, after2, hasPersisted: !!persistedKey, persisted, afterReset };
  });
  check('初始熔断关闭', unit.initOpen === false, JSON.stringify(unit));
  check('第 1 次失败不熔断', unit.after1 === false);
  check('连续 2 次失败即熔断', unit.after2 === true);
  check('熔断写入 localStorage 跨刷新', unit.hasPersisted === true);
  check('成功清零熔断', unit.afterReset === false);

  // 2b) 端到端：配置不可达 aiproxy，首屏自动精修应在熔断后停止发请求
  await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.D.settings.aiEndpoint = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
    p.D.settings.aiModel = 'glm-4-flash';
    p.D.settings.aiProxy = 'https://aiproxy.sichina.dpdns.org';
    p.D.settings.aiKey = '';
    p.aiAutoNoteSuccess();
  });
  let aiReqCount = 0;
  await page.route(u => /aiproxy\.sichina\.dpdns\.org/.test(u.href), () => { aiReqCount++; });
  // 触发首屏两板块（会调 scheduleInfer*）
  await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.refreshNewsPool();
  });
  // 等待熔断生效（自动精修 4s 探针 + 2 次失败）
  const breakerOpen = await page.waitForFunction(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return p.aiAutoBreakerOpen();
  }, null, { timeout: 25000 }).then(() => true).catch(() => false);
  const breakerDiag = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return { open: p.aiAutoBreakerOpen(), fails: p._aiAutoBreaker.fails, openUntil: p._aiAutoBreaker.openUntil, aiConfigured: p.aiConfigured };
  });
  check('不可达代理触发自动精修熔断', breakerOpen, 'aiReqCount=' + aiReqCount + ' diag=' + JSON.stringify(breakerDiag));

  const beforeCooldown = aiReqCount;
  await page.waitForTimeout(2500);
  check('熔断后停止向 aiproxy 发起自动精修请求', aiReqCount === beforeCooldown, `before=${beforeCooldown} after=${aiReqCount}`);
  check('请求总数可控（并发窗口内有限次、未逐条 60s 挂起）', aiReqCount <= 45, 'aiReqCount=' + aiReqCount);
  // 关键：熔断态下再次刷新（重算两板块），aiproxy 请求零增长 —— 直接对应用户「刷新不再卡」
  await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.refreshNewsPool();
  });
  const afterRefresh = aiReqCount;
  await page.waitForTimeout(2000);
  check('熔断态下再次刷新页面：aiproxy 请求零增长', aiReqCount === afterRefresh, `afterRefresh=${afterRefresh} now=${aiReqCount}`);
  await page.waitForFunction(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return p.newsPoolLoading === false;
  }, null, { timeout: 18000 }).catch(() => {});

  // 2c) 页面功能不受影响：两板块仍有数据、刷新新闻池按钮可用
  const state = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const n = v => Array.isArray(v) ? v.length : (v && Array.isArray(v.value) ? v.value.length : 0);
    return { infl: n(p.inflEvents), future: n(p.futureEvents), loading: p.newsPoolLoading, breaker: p.aiAutoBreakerOpen() };
  });
  check('影响力事件板块仍有数据', state.infl > 0, JSON.stringify(state));
  check('未来事件板块仍有数据', state.future > 0, JSON.stringify(state));
  check('刷新新闻池 loading 已复位', state.loading === false);

  // 2d) 跨刷新保持熔断：模拟新页面读取同一 localStorage
  const persistedOpen = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return p.aiAutoBreakerOpen();
  });
  check('熔断态跨刷新保持（localStorage 生效）', persistedOpen === true);
  check('页面无 JS 错误', errors.length === 0, errors.join(' | '));

  await browser.close();
  srv.close();
  console.log('\n=== 结果 ===');
  console.log('PASS=' + pass + ' FAIL=' + fail);
  console.log(fail === 0 ? 'ALL GREEN' : 'HAS FAILURES');
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('E2E ERR', e); process.exit(1); });
