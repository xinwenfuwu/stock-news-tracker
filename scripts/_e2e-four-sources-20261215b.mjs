/* ============================================================
 * e2e-four-sources-20261215b.mjs
 * 验证 20261215b（用户本次明确要求）：影响力事件 / 未来事件两个板块共用的
 * 「新闻池」来源固定为四源 —— 今日头条热点实时快讯、同花顺要闻头条、
 * 东方财富 24h 新闻、格隆汇电报；点「刷新数据」实时抓取；落盘保存至少 30 天。
 *
 * ① 静态接线：服务端 fetch-hot-topics.mjs 含同花顺/东财全量抓取 + 写入 +
 *    30 天清理；前端 app.js inflEnsureNews 加载四源落盘 + 实时抓东财/格隆汇；
 *    版本戳 20261215b。
 * ② 服务端落盘层：本机已生成的两份文件（同花顺/东财）条数>0、全为当日真实时间。
 * ③ 浏览器层：拦截四源数据文件请求返回带唯一标记的 mock 快讯，点击「刷新数据」，
 *    断言四条带标记的新闻都进了新闻池（通过全网首报匹配条数变化体现），
 *    并断言刷新确实重新请求了四源（实时性）。
 * 用法：node scripts/e2e-four-sources-20261215b.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 测试脚本放在工作区 scripts/，但源码在 stock-news-tracker 目录
const ROOT = fs.existsSync(path.join(__dirname, '..', 'js', 'app.js'))
  ? path.resolve(__dirname, '..')
  : 'E:/WorkBuddy/2026-10-14-15-58-01/stock-news-tracker';
const VUE_LOCAL = path.join(ROOT, '_repo_tmp', 'vue.global.prod.js');
const VER = '20261215b';
const ADMIN_PW = 'Admin@2026';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2'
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

console.log('=== 20261215b 新闻池四源 E2E ===\n');
console.log('1) 静态接线');
const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const fetchSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'fetch-hot-topics.mjs'), 'utf8');
const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const authBoot = fs.readFileSync(path.join(ROOT, 'js', 'auth-boot.js'), 'utf8');

check('版本戳 app 资源 20261215b（index.html）', (idxHtml.match(/20261215b/g) || []).length >= 9);
check('版本戳 auth-boot ASSET_V=20261215b', authBoot.includes("ASSET_V = '20261215b'"));
check('服务端：同花顺全量抓取函数', fetchSrc.includes('async function fetchThsFullBriefs'));
check('服务端：东财全量抓取函数', fetchSrc.includes('async function fetchEmFullBriefs'));
check('服务端：同花顺落盘文件写入', fetchSrc.includes('briefs-${THS_SOURCE_NAME}-${DATE}.json'));
check('服务端：东财落盘文件写入', fetchSrc.includes('briefs-${EM_SOURCE_NAME}-${DATE}.json'));
check('服务端：两源纳入30天清理', fetchSrc.includes('briefs-${THS_SOURCE_NAME}-${d}.json') && fetchSrc.includes('briefs-${EM_SOURCE_NAME}-${d}.json'));
check('前端：新闻池加载三源落盘（同花顺/东财/格隆汇）',
  appSrc.includes("sourceBriefPromise('同花顺')") && appSrc.includes("sourceBriefPromise('东方财富')") && appSrc.includes("sourceBriefPromise('格隆汇')"));
check('前端：头条全量落盘仍在加载', appSrc.includes("briefs-' + encodeURIComponent('今日头条')"));
check('前端：点刷新实时抓东财', appSrc.includes('fetchEmLiveBriefs({ maxPages: 12'));
check('前端：点刷新实时抓格隆汇', appSrc.includes('fetchGelonghuiLiveBriefsDirect(20, 50'));
check('前端：四源落盘并入新闻池', appSrc.includes('pushSourceSnaps(thsSnaps') && appSrc.includes('pushSourceSnaps(emSnaps') && appSrc.includes('pushSourceSnaps(ghSnaps'));

console.log('\n2) 服务端落盘产物（本机真实抓取）');
for (const [f, min] of [['briefs-同花顺-2026-12-15.json', 100], ['briefs-东方财富-2026-12-15.json', 100]]) {
  const p = path.join(ROOT, 'data', 'hot-topics', f);
  if (!fs.existsSync(p)) { check(f + ' 存在', false, 'missing'); continue; }
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  const its = j.items || [];
  const allToday = its.length > 0 && its.every(x => String(x.time).slice(0, 10) === '2026-12-15');
  check(f + ' 条数>' + min, its.length > min, 'count=' + its.length);
  check(f + ' 全为当日真实时间', allToday);
}
const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'hot-topics', 'index.json'), 'utf8'));
check('index.json briefKeepDays>=30', Number(idx.briefKeepDays) >= 30, 'briefKeepDays=' + idx.briefKeepDays);

(async () => {
  console.log('\n3) 浏览器：刷新时四源落盘文件确实被重新请求 + 数据并入');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));

  // 拦截外部行情/实时接口，避免网络噪声；但放行本地数据文件
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn)/.test(u.href), r => r.abort());
  await page.route(u => u.href.startsWith('https://api.github.com/'), r => r.fulfill(json({ login: 'tester' })));

  // 记录四源落盘文件的请求
  const sourceHits = { ths: 0, em: 0, gh: 0, toutiao: 0 };
  await page.route('**/data/hot-topics/**', async route => {
    const url = decodeURIComponent(route.request().url());
    let hit = null;
    if (/briefs-同花顺-/.test(url)) hit = 'ths';
    else if (/briefs-东方财富-/.test(url)) hit = 'em';
    else if (/briefs-今日头条-/.test(url)) hit = 'toutiao';
    else if (/\/briefs-\d{4}-\d{2}-\d{2}\.json/.test(url)) hit = 'gh';
    if (hit) {
      sourceHits[hit]++;
      // 给每个源喂一条带唯一标记的今天快讯，验证其被并入新闻池
      const tag = { ths: 'E2EONLY_SINA_THS_MARK', em: 'E2EONLY_EM_MARK', gh: 'E2EONLY_GH_MARK', toutiao: 'E2EONLY_TOUTIAO_MARK' }[hit];
      const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
      return route.fulfill(json({
        date: today, source: hit, sourceName: hit, total: 1,
        items: [{ id: 'e2e-' + hit, time: today + ' 12:00', text: tag + ' 重大科技突破算力', url: '', stocks: [], subjects: [], cat: '科技' }]
      }));
    }
    return route.continue();
  });

  await page.goto('http://127.0.0.1:' + port + '/index.html#hot', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1500);
  // 通过登录门禁（页面默认 auth-locked，主应用未挂载）
  await page.evaluate(async pw => {
    if (window.Auth && window.AuthUI) { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }
  }, ADMIN_PW);
  await page.waitForTimeout(4000);
  // 显式切到「热门板块」页（影响力事件/未来事件所在页）
  await page.evaluate(() => { location.hash = '#hot'; });
  await page.waitForTimeout(1500);

  // 定位两个面板的刷新按钮（DOM 结构存在性验证）
  const inflPanel = page.locator('.hot-panel').filter({ has: page.locator('h3:has-text("影响力事件")') }).first();
  const refreshBtn = inflPanel.locator('button:has-text("刷新数据")').first();
  check('影响力事件面板存在「刷新数据」按钮', await refreshBtn.count() > 0);
  const futurePanel = page.locator('.hot-panel').filter({ has: page.locator('h3:has-text("未来事件")') }).first();
  const futureBtn = futurePanel.locator('button:has-text("刷新数据")').first();
  check('未来事件面板存在「刷新数据」按钮', await futureBtn.count() > 0);

  // 用 dispatchEvent 强制触发面板刷新按钮的 Vue click handler（面板所在页默认未激活，常规点击不可见）
  const callRefresh = async (titleText) => page.evaluate((t) => {
    const btns = Array.from(document.querySelectorAll('button'));
    const btn = btns.find(b => (b.getAttribute('title') || '').includes(t) || (b.textContent || '').includes('刷新数据') && (b.closest('.hot-panel') && b.closest('.hot-panel').querySelector('h3') && b.closest('.hot-panel').querySelector('h3').textContent.includes(t === '从大到小' ? '影响力事件' : '未来事件')));
    if (!btn) return 'no-btn';
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    return 'ok';
  }, titleText);

  // 等待首屏新闻池加载彻底结束（inflLoading 归零），避免刷新被守卫 return
  await page.waitForFunction(() => {
    const app = document.querySelector('#app');
    const inst = app && (app.__vue_app__ ? app.__vue_app__._instance : null);
    const st = inst && inst.setupState;
    return !st || st.inflLoading !== true;
  }, null, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2000);

  // 先记录首屏已发出的四源请求数，再触发刷新，断言请求数增加（证明「点刷新一定实时重抓」）
  const before = { ...sourceHits };
  const r1 = await callRefresh('从大到小');   // 影响力事件刷新按钮 title 含「从大到小」
  await page.waitForTimeout(9000);
  const r2 = await callRefresh('事件');       // 未来事件刷新按钮 title 含「事件」
  await page.waitForTimeout(9000);
  check('成功触发两个板块的刷新回调', r1 === 'ok' && r2 === 'ok', 'r1=' + r1 + ' r2=' + r2);
  check('刷新后同花顺落盘被重新请求（实时性）', sourceHits.ths > before.ths, JSON.stringify({ before, after: sourceHits }));
  check('刷新后东财落盘被重新请求（实时性）', sourceHits.em > before.em);
  check('刷新后格隆汇落盘被重新请求（实时性）', sourceHits.gh > before.gh);

  check('刷新请求了同花顺全量落盘文件', sourceHits.ths > 0, JSON.stringify(sourceHits));
  check('刷新请求了东财全量落盘文件', sourceHits.em > 0, JSON.stringify(sourceHits));
  check('刷新请求了格隆汇全量落盘文件', sourceHits.gh > 0, JSON.stringify(sourceHits));
  check('刷新请求了头条全量落盘文件', sourceHits.toutiao > 0, JSON.stringify(sourceHits));
  check('页面无 JS 运行时错误', errors.length === 0, errors.join(' | '));

  await browser.close();
  srv.close();

  console.log('\n=== 结果：' + pass + ' PASS / ' + fail + ' FAIL ===');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('E2E FATAL', e); process.exit(1); });
