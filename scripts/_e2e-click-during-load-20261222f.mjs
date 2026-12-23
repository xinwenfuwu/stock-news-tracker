/* ============================================================
 * _e2e-click-during-load-20261222f.mjs
 * 最贴近用户体感的场景：页面骨架一渲染出来就立刻连续点击，
 * 测「网页出来以后，点击多久才被响应」——用户投诉的原话场景。
 *
 * 对比用：PROBE_ROOT 指向旧版（data/online-smoke-20261222e）或新版（scripts/_probe-20261222f）。
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.PROBE_ROOT || path.resolve(__dirname, '..');
const PORT = 39796;
const ADMIN_PW = 'Admin@2026';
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
  document.addEventListener('click', e => { window.__clicks.push({ t: performance.now() }); }, true);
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
// 「网页出来」的判定：应用骨架已渲染（导航栏出现）
await page.waitForSelector('.nav-item', { timeout: 60000 });
console.log('[网页出来] 骨架已渲染，立即开始连续点击');

// 连续 12 秒，每 250ms 派发一次真实鼠标点击
const probe = await page.evaluate(() => {
  const el = document.querySelector('.nav-item');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
});
const samples = [];
const t0 = Date.now();
while (Date.now() - t0 < 12000) {
  const before = await page.evaluate(() => (window.__clicks || []).length);
  const s = Date.now();
  try { await page.mouse.click(probe.x, probe.y); } catch (e) {}
  let delay = -1;
  for (let w = 0; w < 120; w++) {
    const now = await page.evaluate(() => (window.__clicks || []).length);
    if (now > before) { delay = Date.now() - s; break; }
    await page.waitForTimeout(50);
  }
  samples.push({ at: s - t0, delay });
  await page.waitForTimeout(150);
}
const ds = samples.map(s => s.delay).filter(d => d >= 0).sort((a, b) => a - b);
const p95 = ds.length ? ds[Math.min(ds.length - 1, Math.floor(ds.length * 0.95))] : -1;
const over = ds.filter(d => d > 1000).length;
const over500 = ds.filter(d => d > 500).length;
console.log('\n[加载期点击响应]');
samples.forEach(s => console.log(`  +${(s.at / 1000).toFixed(1)}s  延迟=${s.delay}ms`));
console.log(`  n=${ds.length} 中位=${ds.length ? ds[Math.floor(ds.length / 2)] : '-'}ms P95=${p95}ms 最大=${ds.length ? ds[ds.length - 1] : '-'}ms  >500ms: ${over500} 次  >1000ms: ${over} 次`);

await browser.close();
server.close();
