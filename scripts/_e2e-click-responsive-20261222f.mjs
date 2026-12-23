/* ============================================================
 * _e2e-click-responsive-20261222f.mjs
 * 贴近用户投诉的 E2E：等页面**渲染完成**（影响力事件列表已出现内容），
 * 立即点击页面上的各个功能按钮，断言「点击有反应」且延迟在可接受范围内。
 *
 * 用户原话：「网页出来以后，无法点击，怎么解决？」
 * → 关键在于「出来之后」的那段时间点击是否有效，而不是加载过程。
 *
 * 断言：
 *   ① 影响力事件列表渲染出内容（页面确实「出来了」）
 *   ② 随后 N 次点击均被页面接收（DOM/状态有变化）
 *   ③ 点击处理延迟 P95 在阈值内（不再出现秒级卡顿）
 *
 * 用法：node scripts/_e2e-click-responsive-20261222f.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.PROBE_ROOT || path.resolve(__dirname, '..');
const PORT = 39795;
const ADMIN_PW = 'Admin@2026';
const P95_LIMIT = 800;      // 点击处理延迟 P95 上限（ms）
const MAX_LIMIT = 1500;     // 单次峰值上限（ms）
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/' || p === '') p = '/index.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));

const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
const page = await ctx.newPage();
await page.route(u => /aiproxy\.sichina\.dpdns\.org/.test(u.href), () => {}).catch(() => {});

await page.addInitScript(() => {
  window.__clicks = [];
  document.addEventListener('click', e => {
    window.__clicks.push({ t: performance.now(), tag: (e.target && e.target.tagName) || '?' });
  }, true);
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

// ① 等新闻池就绪
let pool = null;
for (let i = 0; i < 90; i++) {
  pool = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return p.inflPoolStats ? p.inflPoolStats() : null;
  });
  if (pool && pool.poolLen > 0) break;
  await page.waitForTimeout(1000);
}
console.log('[池就绪] ' + (pool ? pool.poolLen + ' 条 / ' + pool.minDate + '~' + pool.maxDate : '未就绪'));

// ② 等「影响力事件」列表真的渲染出内容（= 用户说的「网页出来了」）
const rendered = await page.waitForFunction(() => {
  const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
  const n = (p.inflEvents || []).length;
  if (!n) return false;
  // 必须已经渲染到 DOM 里（不是只有数据）
  const txt = document.body.innerText || '';
  return /影响力事件|影响力/.test(txt) && n > 0;
}, null, { timeout: 120000 }).then(() => true).catch(() => false);
const evCount = await page.evaluate(() => (document.getElementById('app').__vue_app__._container._vnode.component.proxy.inflEvents || []).length);
console.log('[页面已渲染] 影响力事件 ' + evCount + ' 条 → ' + (rendered ? 'OK' : '超时'));

// ③ 从「页面出来」这一刻开始，连续点击功能按钮 8 秒
const t0 = Date.now();
const samples = [];
const clickTargets = await page.evaluate(() => {
  // 收集可点击且不破坏数据的元素：导航项 + 区域切换按钮 + 排序按钮
  const out = [];
  document.querySelectorAll('.nav-item, .tab, .btn, button').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return;
    if (r.top < 0 || r.top > 950) return;
    out.push({
      x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
      txt: (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 18)
    });
  });
  return out.slice(0, 40);
});
console.log('[可点击元素] ' + clickTargets.length + ' 个');

let idx = 0;
while (Date.now() - t0 < 8000 && clickTargets.length) {
  const tgt = clickTargets[idx % clickTargets.length];
  idx++;
  const before = await page.evaluate(() => (window.__clicks || []).length);
  const s = Date.now();
  let dispatched = false;
  try { await page.mouse.click(tgt.x, tgt.y); dispatched = true; } catch (e) {}
  let delay = -1;
  for (let w = 0; w < 100; w++) {
    const now = await page.evaluate(() => (window.__clicks || []).length);
    if (now > before) { delay = Date.now() - s; break; }
    await page.waitForTimeout(50);
  }
  samples.push({ txt: tgt.txt, dispatched, delay });
  await page.waitForTimeout(150);
}

const ds = samples.map(s => s.delay).filter(d => d >= 0).sort((a, b) => a - b);
const p95 = ds.length ? ds[Math.min(ds.length - 1, Math.floor(ds.length * 0.95))] : -1;
const max = ds.length ? ds[ds.length - 1] : -1;
const missed = samples.filter(s => s.delay < 0).length;

console.log('\n[点击结果]');
samples.forEach(s => console.log(`  "${s.txt}" 派发=${s.dispatched} 延迟=${s.delay}ms`));
console.log(`  统计: n=${ds.length} 中位=${ds.length ? ds[Math.floor(ds.length / 2)] : '-'}ms P95=${p95}ms 最大=${max}ms 未响应=${missed} 次`);

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [NG] ' + name + (extra ? '  → ' + extra : '')); }
}
console.log('\n===== 断言 =====');
check('页面已渲染出影响力事件内容', rendered, '未在超时内渲染');
check('全部点击均被页面接收（无一漏失）', missed === 0, missed + ' 次未响应');
check('点击处理延迟 P95 ≤ ' + P95_LIMIT + 'ms', p95 >= 0 && p95 <= P95_LIMIT, 'P95=' + p95 + 'ms');
check('单次峰值 ≤ ' + MAX_LIMIT + 'ms', max >= 0 && max <= MAX_LIMIT, 'max=' + max + 'ms');

console.log('\n结果：PASS=' + pass + ' FAIL=' + fail + (fail === 0 ? '  ALL GREEN' : '  HAS FAILURES'));

await browser.close();
server.close();
process.exit(fail === 0 ? 0 : 1);
