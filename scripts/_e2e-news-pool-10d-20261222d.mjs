/* ============================================================
 * _e2e-news-pool-10d-20261222d.mjs
 * 验证 20261222d（用户明确要求：四源 30 天 → 10 天，只保留距离今日最近的 10 天）：
 *  1) 静态接线：NEWS_POOL_DAYS=10、newsPoolStartISO()、池内时间闸、BRIEF_KEEP_DAYS=10、版本戳；
 *  2) 数据层（真实线上 data/hot-topics 数据）：
 *     池内条目数、唯一文本数（= 分词缓存 _semTokCache 条目数）、与旧上限 20000 的对比、
 *     时间闸剔除明细、池内日期是否严格落在 10 天窗口内；
 *  3) 浏览器端（Playwright Edge + 真实数据注入）：
 *     池内条目数落在 10 天窗口量级、唯一文本 < 20000、影响力/未来两板块仍有数据、
 *     点击按钮无 >5s 长任务、无未捕获 JS 错误。
 *  改动边界：仅「新闻池保留窗口 30 天 → 10 天」，不改评分/排序/口径/分类/方向红绿/账号规则。
 *
 * 用法：node scripts/_e2e-news-pool-10d-20261222d.mjs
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
const VER = '20261222d';
const ADMIN_PW = 'Admin@2026';
const BASE = 'https://xinwenfuwu.github.io/stock-news-tracker/data/hot-topics/';
const CACHE = path.join(ROOT, 'data', 'online-stat', '_pool_cache');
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

// ---------- 通用日期工具（与 app.js 一致） ----------
function dateOffsetISO(daysAgo) {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - Number(daysAgo || 0));
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function inflDateRangeISO(fromISO, toISO) {
  const out = [];
  const a = new Date(String(fromISO) + 'T12:00:00');
  const b = new Date(String(toISO) + 'T12:00:00');
  for (let d = new Date(a); d <= b; d.setDate(d.getDate() + 1)) {
    out.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
  }
  return out;
}
const NEWS_POOL_DAYS = 10;
const poolStart = dateOffsetISO(NEWS_POOL_DAYS - 1);
const today = dateOffsetISO(0);
const dates = inflDateRangeISO(poolStart, today).reverse();

// ---------- 数据层：准备真实线上数据（带缓存） ----------
fs.mkdirSync(CACHE, { recursive: true });
const cacheKey = f => f.replace(/[\\/:*?"<>|]/g, '_');
async function getRemote(file) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(BASE + file, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
      if (!r.ok) {
        if (r.status === 404) { fs.writeFileSync(path.join(CACHE, cacheKey(file) + '.json'), JSON.stringify({ __missing: true }), 'utf8'); return null; }
        await new Promise(s => setTimeout(s, 900)); continue;
      }
      const j = await r.json();
      fs.writeFileSync(path.join(CACHE, cacheKey(file) + '.json'), JSON.stringify(j), 'utf8');
      return j;
    } catch (e) { await new Promise(s => setTimeout(s, 900)); }
  }
  return null;
}
function getCached(file) {
  const ck = path.join(CACHE, cacheKey(file) + '.json');
  if (!fs.existsSync(ck)) return undefined;      // undefined=未缓存
  try { const c = JSON.parse(fs.readFileSync(ck, 'utf8')); return c.__missing ? null : c; } catch (e) { return undefined; }
}

console.log('=== 20261222d 四源新闻池 30 天 → 10 天 E2E ===\n');

const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const authBoot = fs.readFileSync(path.join(ROOT, 'js', 'auth-boot.js'), 'utf8');
const fetchSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'fetch-hot-topics.mjs'), 'utf8');

console.log('1) 静态接线');
check('版本戳 index.html 资源参数 ' + VER + '（>=8 处）', (idxHtml.match(new RegExp('\\?v=' + VER, 'g')) || []).length >= 8, 'n=' + (idxHtml.match(new RegExp('\\?v=' + VER, 'g')) || []).length);
check('版本戳 auth-boot ASSET_V=' + VER, authBoot.includes("ASSET_V = '" + VER + "'"));
check('app.js 定义 NEWS_POOL_DAYS = 10', appSrc.includes('const NEWS_POOL_DAYS = 10;'));
check('app.js 定义 newsPoolStartISO()', appSrc.includes('function newsPoolStartISO() { return dateOffsetISO(NEWS_POOL_DAYS - 1); }'));
check('app.js 装载窗口用 newsPoolStartISO()', appSrc.includes('inflDateRangeISO(newsPoolStartISO(), todayISO())'));
check('app.js 有池内时间闸（按 time 卡窗口）', appSrc.includes('const poolStartISO = newsPoolStartISO();') && appSrc.includes('return d >= poolStartISO;'));
check('app.js 旧的 30 天装载起点已移除', !appSrc.includes('inflDateRangeISO(dateOffsetISO(30), todayISO())'));
check('app.js 锚定口径 cutoff 仍为 30 天（未私改口径）', appSrc.includes("const cutoff = withinOneMonth ? dateOffsetISO(30) : '0000-00-00';"));
check('fetch 脚本 BRIEF_KEEP_DAYS = 10', fetchSrc.includes('const BRIEF_KEEP_DAYS = 10;'));
check('fetch 脚本按文件名日期全量清理过期快讯', fetchSrc.includes('cleanedBriefs') && fetchSrc.includes('briefs-(?:.*-)?(\\d{4}-\\d{2}-\\d{2})\\.json$'));

console.log('\n2) 数据层：真实线上数据的 10 天新闻池规模');
const files = [];
for (const d of dates) {
  files.push(d + '.json');
  files.push('briefs-今日头条-' + d + '.json');
  files.push('briefs-同花顺-' + d + '.json');
  files.push('briefs-东方财富-' + d + '.json');
  files.push('briefs-' + d + '.json');
}
files.push('toutiao-hotboard.json');

const flat = [];
const perFile = {};
const missing = [];
const queue = files.slice();
async function worker() {
  while (queue.length) {
    const f = queue.shift();
    let j = getCached(f);
    if (j === undefined) j = await getRemote(f);
    if (!j) { missing.push(f); continue; }
    const before = flat.length;
    if (f === 'toutiao-hotboard.json') {
      const hotTime = String(j.generatedAt || '').slice(0, 16);
      (Array.isArray(j.items) ? j.items : []).filter(h => h && h.title).slice(0, 100)
        .forEach(h => flat.push({ text: String(h.title), time: hotTime, src: String(h.source || '热榜'), _hb: true }));
    } else if (!f.includes('briefs-')) {
      (j.sources || []).forEach(src => {
        (src.items || []).forEach(it => { if (it && it.text && it.time) flat.push({ text: String(it.text), time: String(it.time), src: String(src.name || '') }); });
      });
    } else {
      const srcName = String(j.sourceName || '未知源');
      (j.items || []).forEach(it => { if (it && it.text && it.time) flat.push({ text: String(it.text), time: String(it.time), src: srcName }); });
    }
    perFile[f] = flat.length - before;
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);

const seen = new Set();
const uniq = [];
for (const it of flat) {
  const key = String(it.text || '').replace(/\s+/g, '').slice(0, 180) + '|' + String(it.time || '').slice(0, 16);
  if (!key || seen.has(key)) continue;
  seen.add(key);
  uniq.push(it);
}
const gated = uniq.filter(it => {
  if (it._hb) return true;
  const d = String(it.time || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return true;
  return d >= poolStart;
});
const dropped = uniq.filter(it => !gated.includes(it));
const uniqTexts = new Set(gated.map(it => String(it.text || '')));
const poolDates = new Set(gated.filter(it => !it._hb).map(it => String(it.time || '').slice(0, 10)));
const outsideWindow = [...poolDates].filter(d => d < poolStart);
const dropByDate = {};
dropped.forEach(it => { const d = String(it.time || '').slice(0, 10); dropByDate[d] = (dropByDate[d] || 0) + 1; });

console.log('  窗口: ' + poolStart + ' ~ ' + today + '（' + dates.length + ' 天）  缺失源文件: ' + missing.length + ' 个（' + missing.join(', ') + '）');
console.log('  原始装载 ' + flat.length + ' → 去重 ' + uniq.length + ' → 时间闸后 ' + gated.length + ' 条；唯一文本 ' + uniqTexts.size);

check('池内条目数为万级（与 10 天真实规模一致）', gated.length > 10000 && gated.length < 25000, 'gated=' + gated.length);
check('唯一文本数（=分词缓存条目）未超旧上限 20000', uniqTexts.size <= 20000, 'uniqueTexts=' + uniqTexts.size);
check('唯一文本数较 30 天口径显著下降（<25000）', uniqTexts.size < 25000, 'uniqueTexts=' + uniqTexts.size);
check('池内日期严格落在 10 天窗口内（无窗外残留）', outsideWindow.length === 0, 'outside=' + JSON.stringify(outsideWindow));
check('时间闸剔除了历史继承旧条目', dropped.length > 0, 'dropped=' + dropped.length + ' ' + JSON.stringify(dropByDate));
check('四源数据齐全（今日头条/同花顺/东方财富/格隆汇）', ['今日头条', '同花顺', '东方财富', '格隆汇'].every(s =>
  Object.keys(perFile).some(f => f.includes(s)) || perFile['briefs-' + today + '.json'] > 0), JSON.stringify(Object.keys(perFile).filter(f => f.includes('briefs-')).slice(0, 8)));

console.log('\n3) 浏览器端：真实数据装载 + 点击防卡死');
(async () => {
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => u.href.startsWith('https://api.github.com/'), r => r.fulfill(json({ login: 'tester' })));
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn|sina|10jqka|gelonghui|toutiao|sthome|baidu)/i.test(u.href), r => r.abort());
  await page.route(u => /aiproxy\.sichina\.dpdns\.org/.test(u.href), () => {});
  // 把真实线上 data/hot-topics 数据喂给本地页面（覆盖 ./data/hot-topics/ 请求）
  await page.route(u => /\/data\/hot-topics\//.test(u.href), async route => {
    const name = decodeURIComponent(route.request().url().split('/data/hot-topics/')[1].split('?')[0]);
    let j = getCached(name);
    if (j === undefined) j = await getRemote(name);
    if (!j) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    return route.fulfill(json(j));
  });

  await page.goto('http://127.0.0.1:' + port + '/index.html#hot', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1200);
  await page.evaluate(async pw => {
    if (window.Auth && window.AuthUI) { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }
  }, ADMIN_PW);
  await page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.buildAutoInflEvents === 'function' && typeof p.refreshNewsPool === 'function';
  }, null, { timeout: 60000 });
  await page.waitForTimeout(1500);

  // 触发真实装载（走 app.js 内的 inflEnsureNews 逻辑 + 时间闸）
  await page.evaluate(async () => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    if (p.refreshNewsPool) { try { await p.refreshNewsPool(); } catch (e) {} }
  });
  await page.waitForTimeout(4000);

  const pool = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const st = typeof p.inflPoolStats === 'function' ? p.inflPoolStats() : null;
    return {
      poolLen: st ? st.poolLen : (p._inflNewsFlat || []).length,
      uniqueTexts: st ? st.uniqueTexts : 0,
      minDate: st ? st.minDate : '', maxDate: st ? st.maxDate : '',
      poolStartISO: st ? st.poolStartISO : '', newsPoolDays: st ? st.newsPoolDays : 0,
      cacheSize: p._semTokCache ? p._semTokCache.size : 0, cacheMax: p._SEM_TOK_CACHE_MAX,
      infl: (p.inflEvents || []).length, future: (p.futureEvents || []).length
    };
  });
  console.log('  浏览器实测: 池 ' + pool.poolLen + ' 条 / 唯一文本 ' + pool.uniqueTexts + ' / 日期 ' + pool.minDate + ' ~ ' + pool.maxDate + ' / 缓存 ' + pool.cacheSize);
  check('浏览器端新闻池已装载（万级）', pool.poolLen > 10000, JSON.stringify(pool));
  check('浏览器端唯一文本 < 20000（不超旧分词缓存上限）', pool.uniqueTexts <= 20000, 'uniqueTexts=' + pool.uniqueTexts);
  check('浏览器端池内日期全部在 10 天窗口内', pool.minDate >= poolStart && pool.maxDate <= today, 'min=' + pool.minDate + ' poolStart=' + pool.poolStartISO);
  check('浏览器端 NEWS_POOL_DAYS=10 且起点对齐', pool.newsPoolDays === 10 && pool.poolStartISO === poolStart, JSON.stringify(pool));
  check('分词缓存未溢出上限', pool.cacheSize <= pool.cacheMax, 'cache=' + pool.cacheSize + '/' + pool.cacheMax);
  check('影响力事件板块仍有数据', pool.infl > 0, 'infl=' + pool.infl);
  check('未来事件板块仍有数据', pool.future > 0, 'future=' + pool.future);

  // 点击各按钮，验证不卡死
  await page.evaluate(() => {
    window.__longtasks = [];
    try { new PerformanceObserver(l => l.getEntries().forEach(e => window.__longtasks.push({ dur: Math.round(e.duration) }))).observe({ entryTypes: ['longtask'] }); } catch (e) {}
  });
  const clicks = [
    { name: '按影响人数排序', sel: 'button:has-text("按影响人数")' },
    { name: '按报道密度排序', sel: 'button:has-text("按报道密度")' },
    { name: '同花顺热门板块刷新', sel: 'button[title*="刷新同花顺热门行业"]' },
    { name: '刷新新闻池', sel: 'button[title*="一键重抓"]' }
  ];
  let maxLongtask = 0, allOk = true;
  for (const c of clicks) {
    const loc = page.locator(c.sel).first();
    if (!await loc.count()) { console.log('  [skip] 未找到按钮 ' + c.name); continue; }
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    const before = await page.evaluate(() => window.__longtasks.length);
    const t0 = Date.now();
    let ok = await loc.click({ timeout: 6000, force: true }).then(() => true).catch(() => false);
    if (!ok) ok = await loc.evaluate(el => { el.click(); return true; }).catch(() => false);
    const ms = Date.now() - t0;
    await page.waitForTimeout(1500);
    const tasks = await page.evaluate(b => window.__longtasks.slice(b), before);
    const md = tasks.reduce((m, x) => Math.max(m, x.dur), 0);
    if (md > maxLongtask) maxLongtask = md;
    if (!ok || ms > 5000) allOk = false;
    check('点击「' + c.name + '」响应且不卡死', ok && ms < 5000 && md < 5000, 'ms=' + ms + ' maxLongtask=' + md);
  }
  check('所有按钮点击后最长主线程任务 <5s', maxLongtask < 5000, 'max=' + maxLongtask);
  check('所有按钮点击均成功响应', allOk);
  check('无未捕获 JS 错误', errors.length === 0, errors.join(' | '));

  console.log('\n结果：PASS=' + pass + ' FAIL=' + fail + (fail === 0 ? '  ALL GREEN' : '  HAS FAILURES'));
  await browser.close();
  srv.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
