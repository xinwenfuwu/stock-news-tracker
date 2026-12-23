/* ============================================================
 * _e2e-refresh-20261222g.mjs
 * 验证 20261222g「刷新新闻池」三条新规则，口径零变化：
 *   ① 外部实时源全部被禁 → 只用快照完成刷新 + 提示「外部实时源禁止访问」，按钮快速释放
 *   ② 5 分钟内快照未变再点刷新 → 零重抓快照、零重算、秒释放 + toast 提示复用
 *   ③ 快照指纹变化时 → 真正重建池（重新加载当天快照文件）
 * 用法：node scripts/_e2e-refresh-20261222g.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.PROBE_ROOT || path.resolve(__dirname, '..', 'scripts', '_probe-20261222f');
const PORT = 39833;
const ADMIN_PW = 'Admin@2026';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg' };
let idxOverride = null;   // 规则③：动态注入 index.json 指纹
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/' || p === '') p = '/index.html';
  if (p === '/data/hot-topics/index.json' && idxOverride) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify(idxOverride));
    return;
  }
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [NG] ' + name + (detail ? '  ' + detail : '')); }
};

const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
const page = await ctx.newPage();
const LIVE = /newsapi\.eastmoney\.com|gelonghui\.com|10jqka\.com\.cn|finance\.sina|api\.toutiao|sina\.com.*finance/i;
await page.route(u => LIVE.test(u.href), r => r.abort()).catch(() => {});
// 用 MutationObserver 持续捕获所有 toast 文案（不漏短暂的 2.8s toast）
await page.addInitScript(() => {
  window.__toasts = [];
  const watch = () => {
    const obs = new MutationObserver(() => {
      document.querySelectorAll('.toast').forEach(el => {
        const t = (el.textContent || '').trim();
        if (t && window.__toasts[window.__toasts.length - 1] !== t) window.__toasts.push(t);
      });
    });
    obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  };
  if (document.documentElement) watch(); else document.addEventListener('DOMContentLoaded', watch);
});
await page.goto('http://127.0.0.1:' + PORT + '/index.html#hot', { waitUntil: 'domcontentloaded', timeout: 120000 });
await page.waitForTimeout(1200);
await page.evaluate(async pw => {
  if (window.Auth && window.AuthUI) { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }
}, ADMIN_PW).catch(() => {});
await page.waitForFunction(() => {
  const el = document.getElementById('app');
  const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
  return !!p && typeof p.inflPoolStats === 'function';
}, null, { timeout: 90000 });
await page.waitForTimeout(3000);
await page.evaluate(() => { window.__toasts = []; });

const btn = page.locator('button', { hasText: '刷新新闻池' }).first();
const PoolStats = () => page.evaluate(() => {
  const app = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
  return app.inflPoolStats();
});
const waitReleased = () => page.waitForFunction(() => {
  const b = [...document.querySelectorAll('button')].find(x => /抓取中|刷新新闻池/.test(x.textContent || ''));
  return b && !b.disabled && !/抓取中/.test(b.textContent || '');
}, null, { timeout: 30000 });
let snapReqs = 0, liveReqs = 0;
const counter = req => {
  const u = req.url();
  if (u.includes('/data/hot-topics/')) snapReqs++;
  if (LIVE.test(u)) liveReqs++;
};
const getToasts = () => page.evaluate(() => window.__toasts.slice());

console.log('=== 规则①：外部实时源全部被禁 → 只用快照 + 提示 ===');
snapReqs = 0; liveReqs = 0;
page.on('request', counter);
const t1 = Date.now();
await btn.click({ timeout: 30000 });
await waitReleased();
const d1 = Date.now() - t1;
console.log('  释放耗时=' + d1 + 'ms，快照请求=' + snapReqs + '，直连外部请求=' + liveReqs);
await page.waitForTimeout(9500);   // 等后台补充 8s 串行超时判定 + 提示
const toasts1 = await getToasts();
console.log('  toast=' + JSON.stringify(toasts1.slice(-4)));
check('按钮快速释放（<6s，不等 8s 直连超时）', d1 < 6000, '实际 ' + d1 + 'ms');
check('外部源被禁时提示「外部实时源禁止访问」', toasts1.some(t => /外部实时源禁止访问/.test(t)), JSON.stringify(toasts1.slice(-4)));
const stats1 = await PoolStats();
check('池仍由快照完整保障（poolLen>0）', stats1.poolLen > 0, JSON.stringify(stats1));

console.log('=== 规则②：5 分钟内快照未变再点刷新 → 零重抓零重算 ===');
await page.evaluate(() => { window.__toasts = []; });
snapReqs = 0; liveReqs = 0;
const t2 = Date.now();
await btn.click({ timeout: 30000 });
await waitReleased();
const d2 = Date.now() - t2;
await page.waitForTimeout(600);
const toasts2 = await getToasts();
console.log('  释放耗时=' + d2 + 'ms，快照请求=' + snapReqs + '，直连外部请求=' + liveReqs);
console.log('  toast=' + JSON.stringify(toasts2.slice(-4)));
check('秒释放（<3s）', d2 < 3000, '实际 ' + d2 + 'ms');
check('只查 index.json 指纹、不重抓历史快照（<=1 个快照请求）', snapReqs <= 1, '实际 ' + snapReqs);
check('提示复用（无需重新快照与计算）', toasts2.some(t => /无需重新快照与计算|快照无更新/.test(t)), JSON.stringify(toasts2.slice(-4)));

console.log('=== 规则③：快照指纹变化时真正重建 ===');
await page.evaluate(() => { window.__toasts = []; });
const origIdx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/hot-topics/index.json'), 'utf8'));
idxOverride = { ...origIdx, updatedAt: new Date(Date.now() + 60000).toISOString() };
snapReqs = 0; liveReqs = 0;
const t3 = Date.now();
await btn.click({ timeout: 30000 });
await waitReleased();
const d3 = Date.now() - t3;
await page.waitForTimeout(600);
const toasts3 = await getToasts();
console.log('  释放耗时=' + d3 + 'ms，快照请求=' + snapReqs);
console.log('  toast=' + JSON.stringify(toasts3.slice(-4)));
check('指纹变化触发真正重建（加载 >1 个快照文件）', snapReqs > 1, '实际 ' + snapReqs + ' 个快照请求');
check('提示已刷新（非复用）', toasts3.some(t => /新闻池已刷新/.test(t)), JSON.stringify(toasts3.slice(-4)));
idxOverride = null;
page.off('request', counter);

console.log('\n结果：PASS=' + pass + ' FAIL=' + fail + (fail ? '  HAS FAILURES' : '  ALL GREEN'));
await browser.close();
server.close();
process.exit(fail ? 1 : 0);
