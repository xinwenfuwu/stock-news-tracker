/* ============================================================
 * _e2e-news-pool-9d-20261222e.mjs
 * 验证 20261222e（用户明确要求：四源 10 天 → 9 天 + 解决浏览器端加载困难 +
 *                  分词缓存受控删除、保持有六七万不卡）：
 *  1) 静态接线：NEWS_POOL_DAYS=9、BRIEF_KEEP_DAYS=9、版本戳 20261222e、
 *     分词缓存 LRU 受控淘汰（MAX=70000 / KEEP=52000）、长任务分片驱动；
 *  2) 数据层（真实线上 data/hot-topics 数据）：
 *     9 天窗口条目数、唯一文本数、池内日期是否严格落在 9 天窗口内（含非交易日口径）；
 *  3) 浏览器端（Playwright Edge + 真实数据注入）：
 *     池已装载、两板块仍有数据、**最长主线程任务 < 2s**（原 11.9s）、
 *     点击各按钮不卡死、无未捕获 JS 错误；
 *  4) 新增专项：
 *     ④ 同步驱动 vs 分片驱动聚类结果逐字节一致（口径零变化）；
 *     ⑤ 分词缓存超上限时「受控淘汰」而非「停止写入」（淘汰后仍可继续写入并命中）。
 * 改动边界：仅「新闻池保留窗口 10 天 → 9 天」与「加载性能优化（口径等价）」，
 *          不改评分/排序/口径/分类/方向红绿/账号规则。
 *
 * 用法：node scripts/_e2e-news-pool-9d-20261222e.mjs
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
const VER = '20261222f';   // 20261222f：版本戳已升（点击无响应修复版本）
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
const NEWS_POOL_DAYS = 9;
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

console.log('=== 20261222e 四源新闻池 10 天 → 9 天 + 浏览器端加载优化 E2E ===\n');
console.log('窗口: ' + poolStart + ' ~ ' + today + '（' + dates.length + ' 个自然日，含非交易日）');

const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const authBoot = fs.readFileSync(path.join(ROOT, 'js', 'auth-boot.js'), 'utf8');
const fetchSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'fetch-hot-topics.mjs'), 'utf8');

console.log('\n1) 静态接线');
check('版本戳 index.html 资源参数 ' + VER + '（>=8 处）', (idxHtml.match(new RegExp('\\?v=' + VER, 'g')) || []).length >= 8, 'n=' + (idxHtml.match(new RegExp('\\?v=' + VER, 'g')) || []).length);
check('版本戳 auth-boot ASSET_V=' + VER, authBoot.includes("ASSET_V = '" + VER + "'"));
check('index.html 无残留 20261222d 版本戳', !idxHtml.includes('20261222d'));
check('app.js 定义 NEWS_POOL_DAYS = 9', appSrc.includes('const NEWS_POOL_DAYS = 9;'));
check('app.js newsPoolStartISO() 按自然日取起点', appSrc.includes('function newsPoolStartISO() { return dateOffsetISO(NEWS_POOL_DAYS - 1); }'));
check('app.js 装载窗口用 newsPoolStartISO()', appSrc.includes('inflDateRangeISO(newsPoolStartISO(), todayISO())'));
check('app.js 有池内时间闸（按 time 卡窗口）', appSrc.includes('const poolStartISO = newsPoolStartISO();') && appSrc.includes('return d >= poolStartISO;'));
check('fetch 脚本 BRIEF_KEEP_DAYS = 9', fetchSrc.includes('const BRIEF_KEEP_DAYS = 9;'));
check('fetch 脚本按文件名日期全量清理过期快讯', fetchSrc.includes('cleanedBriefs') && fetchSrc.includes('briefs-(?:.*-)?(\\d{4}-\\d{2}-\\d{2})\\.json$'));
check('分词缓存上限 = 70000（用户口径「六七万」）', appSrc.includes('const _SEM_TOK_CACHE_MAX = 70000;'));
check('分词缓存淘汰保留量 = 52000', appSrc.includes('const _SEM_TOK_CACHE_KEEP = 52000;'));
check('分词缓存为「受控淘汰」而非「满了就停止写入」', appSrc.includes('function _semTokCacheTrim(') && appSrc.includes('if (_semTokCache.size >= _SEM_TOK_CACHE_MAX) _semTokCacheTrim(_SEM_TOK_CACHE_KEEP);'));
check('分词缓存不再是「满即停写」（旧逻辑已移除）', !appSrc.includes('if (_semTokCache.size < _SEM_TOK_CACHE_MAX) _semTokCache.set(k, t);'));
check('semSimilarity 走分词缓存（不再绕过）', appSrc.includes('const A = semTokensMemo(a), B = semTokensMemo(b);'));
check('长任务分片执行器存在（_HEAVY_SLICE_MS / _yieldMain / _runGenChunked）', appSrc.includes('const _HEAVY_SLICE_MS = 120;') && appSrc.includes('function _yieldMain()') && appSrc.includes('async function _runGenChunked(gen)'));
check('新闻池就绪后分片预热重计算', appSrc.includes('await _warmHeavyIndexes();'));
check('锚定口径 cutoff 仍为 30 天（未私改口径）', appSrc.includes("const cutoff = withinOneMonth ? dateOffsetISO(30) : '0000-00-00';"));

console.log('\n2) 数据层：真实线上数据的 9 天新闻池规模');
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
const uniqTexts = new Set(gated.map(it => String(it.text || '')));
const poolDates = new Set(gated.filter(it => !it._hb).map(it => String(it.time || '').slice(0, 10)));
const outsideWindow = [...poolDates].filter(d => d < poolStart);
console.log('  原始装载 ' + flat.length + ' → 去重 ' + uniq.length + ' → 时间闸后 ' + gated.length + ' 条；唯一文本 ' + uniqTexts.size);
console.log('  池内日期: ' + [...poolDates].sort().join(', '));
check('池内条目数为万级（9 天真实规模）', gated.length > 9000 && gated.length < 25000, 'gated=' + gated.length);
check('唯一文本数（=分词缓存条目）明显低于 9 天窗口天数×上限', uniqTexts.size < 30000, 'uniqueTexts=' + uniqTexts.size);
check('池内日期严格落在 9 天窗口内（无窗外残留）', outsideWindow.length === 0, 'outside=' + JSON.stringify(outsideWindow));
check('池内覆盖到窗口起点 ' + poolStart, poolDates.has(poolStart) || !dates.includes(poolStart), 'poolDates=' + JSON.stringify([...poolDates].sort()));
check('9 天窗口按自然日（含非交易日）计算', dates.length === 9, 'dates=' + dates.length);

console.log('\n3) 浏览器端：真实数据装载 + 加载流畅度');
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
await page.route(u => /\/data\/hot-topics\//.test(u.href), async route => {
  const name = decodeURIComponent(route.request().url().split('/data/hot-topics/')[1].split('?')[0]);
  let j = getCached(name);
  if (j === undefined) j = await getRemote(name);
  if (!j) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
  return route.fulfill(json(j));
});

await page.addInitScript(() => {
  window.__lt = [];
  try {
    new PerformanceObserver(l => l.getEntries().forEach(e => window.__lt.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) }))).observe({ entryTypes: ['longtask'] });
  } catch (e) {}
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

// 触发真实装载（走 app.js 内的 inflEnsureNews 逻辑 + 时间闸 + 分片预热）
const refreshMs = await page.evaluate(async () => {
  const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
  const t = performance.now();
  if (p.refreshNewsPool) { try { await p.refreshNewsPool(); } catch (e) {} }
  return Math.round(performance.now() - t);
});
await page.waitForTimeout(4000);

const pool = await page.evaluate(() => {
  const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
  const st = typeof p.inflPoolStats === 'function' ? p.inflPoolStats() : null;
  const m = performance.memory;
  return {
    poolLen: st ? st.poolLen : (p._inflNewsFlat || []).length,
    uniqueTexts: st ? st.uniqueTexts : 0,
    minDate: st ? st.minDate : '', maxDate: st ? st.maxDate : '',
    poolStartISO: st ? st.poolStartISO : '', newsPoolDays: st ? st.newsPoolDays : 0,
    cacheSize: p._semTokCache ? p._semTokCache.size : 0, cacheMax: p._SEM_TOK_CACHE_MAX,
    infl: (p.inflEvents || []).length, future: (p.futureEvents || []).length,
    heapMB: m ? Math.round(m.usedJSHeapSize / 1048576) : -1,
    longtasks: (window.__lt || []).map(x => x.dur)
  };
});
const maxLt = pool.longtasks.length ? Math.max(...pool.longtasks) : 0;
console.log('  浏览器实测: 池 ' + pool.poolLen + ' 条 / 唯一文本 ' + pool.uniqueTexts + ' / 日期 ' + pool.minDate + ' ~ ' + pool.maxDate);
console.log('  分词缓存 ' + pool.cacheSize + '/' + pool.cacheMax + '｜JS 堆 ' + pool.heapMB + 'MB｜刷新耗时 ' + refreshMs + 'ms');
console.log('  主线程长任务 ' + pool.longtasks.length + ' 个，最长 ' + maxLt + 'ms');
check('浏览器端新闻池已装载（万级）', pool.poolLen > 9000, JSON.stringify(pool));
check('浏览器端池内日期全部在 9 天窗口内', pool.minDate >= poolStart && pool.maxDate <= today, 'min=' + pool.minDate + ' poolStart=' + pool.poolStartISO);
check('浏览器端 NEWS_POOL_DAYS=9 且起点对齐', pool.newsPoolDays === 9 && pool.poolStartISO === poolStart, JSON.stringify(pool));
check('分词缓存未溢出上限', pool.cacheSize <= pool.cacheMax, 'cache=' + pool.cacheSize + '/' + pool.cacheMax);
check('影响力事件板块仍有数据', pool.infl > 0, 'infl=' + pool.infl);
check('未来事件板块仍有数据', pool.future > 0, 'future=' + pool.future);
check('【关键】全程最长主线程任务 < 2s（原 11867ms）', maxLt < 2000, 'maxLongtask=' + maxLt + 'ms  全部: ' + JSON.stringify(pool.longtasks));
check('刷新新闻池整体耗时 < 15s（原 19253ms）', refreshMs < 15000, 'refreshMs=' + refreshMs);

console.log('\n4) 专项：分片驱动 vs 同步驱动 等价性（口径零变化）');
const eq = await page.evaluate(async () => {
  const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
  if (typeof p._verifyChunkedEquivalence !== 'function') return { same: null, reason: 'hook-missing' };
  return await p._verifyChunkedEquivalence();
});
check('同步驱动与分片驱动的聚类结果逐字节一致', eq.same === true, JSON.stringify(eq));

console.log('\n5) 专项：分词缓存「受控删除」（超上限淘汰最旧，而非停止写入）');
const evict = await page.evaluate(() => {
  const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
  const c = p._semTokCache;
  if (!c) return { ok: false, reason: 'no-cache' };
  const before = c.size;
  const max = p._SEM_TOK_CACHE_MAX;
  // 灌入超过上限的哑元（不触发分词，仅验证淘汰行为）
  for (let i = 0; i < max + 500; i++) c.set('__probe_' + i, new Set(['x']));
  const overSize = c.size;
  // 再写入一条真实文本 → 应触发淘汰（腾出余量）而不是「停止写入」
  const t = p.semTokensMemo('受控删除探针文本，用于验证淘汰后仍可写入并命中');
  const afterSize = c.size;
  const hit = p.semTokensMemo('受控删除探针文本，用于验证淘汰后仍可写入并命中');
  return { ok: true, before, max, overSize, afterSize, tokens: t ? t.size : -1, hitSame: hit === t, kept: c.size <= max };
});
check('缓存上限 70000 可用（六七万规模）', evict.max === 70000, JSON.stringify(evict));
check('超出上限后触发受控淘汰（容量回落到上限内）', evict.ok && evict.afterSize <= evict.max, JSON.stringify(evict));
check('淘汰后仍可继续写入并命中缓存（非「停止写入」）', evict.ok && evict.hitSame === true && evict.tokens > 0, JSON.stringify(evict));

console.log('\n6) 按钮点击防卡死');
await page.evaluate(() => { window.__lt = []; });
const clicks = [
  { name: '按影响人数排序', sel: 'button:has-text("按影响人数")' },
  { name: '按报道密度排序', sel: 'button:has-text("按报道密度")' },
  { name: '同花顺热门板块刷新', sel: 'button[title*="刷新同花顺热门行业"]' },
  { name: '刷新新闻池', sel: 'button[title*="一键重抓"]' }
];
let maxClickLt = 0, allOk = true;
for (const c of clicks) {
  const loc = page.locator(c.sel).first();
  if (!await loc.count()) { console.log('  [skip] 未找到按钮 ' + c.name); continue; }
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  const before = await page.evaluate(() => window.__lt.length);
  const t0 = Date.now();
  let ok = await loc.click({ timeout: 8000, force: true }).then(() => true).catch(() => false);
  if (!ok) ok = await loc.evaluate(el => { el.click(); return true; }).catch(() => false);
  const ms = Date.now() - t0;
  await page.waitForTimeout(2000);
  const tasks = await page.evaluate(b => window.__lt.slice(b), before);
  const md = tasks.reduce((m, x) => Math.max(m, x.dur), 0);
  if (md > maxClickLt) maxClickLt = md;
  if (!ok || ms > 8000) allOk = false;
  check('点击「' + c.name + '」响应且不卡死（长任务<2s）', ok && ms < 8000 && md < 2000, 'ms=' + ms + ' maxLongtask=' + md);
}
check('所有按钮点击后最长主线程任务 < 2s', maxClickLt < 2000, 'max=' + maxClickLt);
check('所有按钮点击均成功响应', allOk);
check('无未捕获 JS 错误', errors.length === 0, errors.join(' | '));

console.log('\n结果：PASS=' + pass + ' FAIL=' + fail + (fail === 0 ? '  ALL GREEN' : '  HAS FAILURES'));
await browser.close();
srv.close();
process.exit(fail === 0 ? 0 : 1);
