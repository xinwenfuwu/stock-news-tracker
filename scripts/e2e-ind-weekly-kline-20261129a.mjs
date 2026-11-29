/* ============================================================
 * e2e-ind-weekly-kline-20261129a.mjs
 * 验证：产业投资表「项目 / 投资主体」移至最右 + 上市公司右侧新增迷你周K线图
 *  ①静态接线（版本/列顺序/函数/CSS/CSV）；②周K聚合口径（日K→自然周 OHLC）；
 *  ③真实浏览器列顺序；④周K SVG 渲染（红涨绿跌、title）；⑤无 JS 报错。
 * 用法：node scripts/e2e-ind-weekly-kline-20261129a.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const VUE_LOCAL = path.join(ROOT, '_repo_tmp', 'vue.global.prod.js');
const ADMIN_PW = 'Admin@2026';
const VER = '20261129a';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '  -> ' + extra : '')); }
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
/** 确定性日K mock：30 个交易日、跨 6~7 周，涨跌交替（[date,open,close,high,low,volume]） */
function mockDaily() {
  const out = [];
  let base = 100;
  const start = Date.UTC(2026, 9, 1, 12, 0, 0);
  for (let i = 0; i < 42 && out.length < 30; i++) {
    const d = new Date(start + i * 86400000);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const ds = d.toISOString().slice(0, 10);
    const open = +(base + (i % 5) * 0.5).toFixed(2);
    const close = +(base + ((i % 3) - 1) * 2).toFixed(2);
    const high = +(Math.max(open, close) + 1.2).toFixed(2);
    const low = +(Math.min(open, close) - 1.1).toFixed(2);
    out.push([ds, String(open), String(close), String(high), String(low), String(100000 + i * 100)]);
    base = close;
  }
  return out;
}
const DAILY = mockDaily();

async function main() {
  console.log('0) 静态接线检查');
  const appTxt = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const apiTxt = fs.readFileSync(path.join(ROOT, 'js/stock-api.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const cssTxt = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('stock-api 含 getWeeklyKline', apiTxt.includes('async getWeeklyKline(code, weeks)'));
  check('stock-api 周K按自然周聚合', apiTxt.includes('const wd = (dt.getDay() + 6) % 7') && apiTxt.includes('buckets.slice(-n)'));
  check('app.js 含 indWkHtml / indWkSchedule', appTxt.includes('function indWkHtml(p)') && appTxt.includes('function indWkSchedule()'));
  check('app.js 暴露周K函数', appTxt.includes('indWkHtml, indWkCode, indWkSchedule,'));
  check('app.js 周K 3 并发缓存', appTxt.includes('const indWkCache = new Map()') && appTxt.includes('Math.min(3, codes.length)'));
  check('CSV 列顺序同步（项目/投资主体在最右）', appTxt.includes("'确定性', '开工日期', '备注', '项目', '投资主体'"));
  check('css 含周K样式', cssTxt.includes('.ind-wk-chart') && cssTxt.includes('.ind-wk-load'));
  check('桌面端 13 列宽表', cssTxt.includes('.ind-table { min-width: 1540px;'));
  const headBlock = indexTxt.slice(indexTxt.indexOf('<table class="q-table ind-table">'), indexTxt.indexOf('</thead>', indexTxt.indexOf('<table class="q-table ind-table">')));
  const headOrder = [...headBlock.matchAll(/<th>([^<]+)<\/th>/g)].map(m => m[1].trim());
  const expectHead = ['节点日期', '上市公司', '周K线图', '投资性质', '投资额', '产品 / 产能', '产业', '下一节点', '进度', '确定性', '操作', '项目', '投资主体'];
  check('表头列顺序正确（13 列）', JSON.stringify(headOrder) === JSON.stringify(expectHead), JSON.stringify(headOrder));
  const tbodyBlock = indexTxt.slice(indexTxt.indexOf('<tbody>', indexTxt.indexOf('<table class="q-table ind-table">')), indexTxt.indexOf('</tbody>', indexTxt.indexOf('<table class="q-table ind-table">')));
  const labelOrder = [...tbodyBlock.matchAll(/data-label="([^"]+)"/g)].map(m => m[1]);
  const expectLabels = expectHead.map(s => s.replace(/\s+/g, ''));
  check('表体 data-label 顺序与表头一致', JSON.stringify(labelOrder) === JSON.stringify(expectLabels), JSON.stringify(labelOrder));
  check('周K列使用 v-html 渲染', tbodyBlock.includes('v-html="indWkHtml(p)"'));

  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  if (fs.existsSync(VUE_LOCAL)) {
    await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  }
  // mock 日K（腾讯 + 东财），使周K聚合拿到确定性数据
  await page.route(u => /appstock\/app\/kline\/kline|fqkline\/get|push2his\.eastmoney\.com\/api\/qt\/stock\/kline/.test(u.href), async r => {
    const url = r.request().url();
    if (url.indexOf('eastmoney') >= 0) {
      await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { klines: DAILY.map(d => d.join(',')) } }) });
    } else {
      const m = /param=([^&,]+)/.exec(url);
      const sym = m ? m[1] : 'sh600519';
      await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { [sym]: { day: DAILY } } }) });
    }
  });
  await page.route(u => /^(https?:)?\/\/(qt\.gtimg\.cn|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn)/.test(u.href), r => r.abort());

  console.log('1) 进入系统 → 量化板块 → 产业投资');
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async (pw) => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !!document.getElementById('app').__vue_app__, null, { timeout: 45000 });
  await page.evaluate(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    pr.goPage('quant');
    pr.quantTab = 'invest';
  });
  await page.waitForSelector('.ind-table thead th', { timeout: 30000 });
  await page.waitForFunction(() => typeof StockAPI !== 'undefined' && typeof StockAPI.getWeeklyKline === 'function', null, { timeout: 30000 });

  console.log('2) 真实页面列顺序');
  const heads = (await page.locator('.ind-table thead').first().locator('th').allInnerTexts()).map(s => s.trim());
  check('页面表头 13 列且顺序正确', JSON.stringify(heads) === JSON.stringify(expectHead), JSON.stringify(heads));
  const wkThIdx = heads.indexOf('周K线图');
  check('周K线图在上市公司右侧', wkThIdx === 2 && heads[1] === '上市公司', 'idx=' + wkThIdx);
  check('项目/投资主体位于最右两列', heads[11] === '项目' && heads[12] === '投资主体');

  console.log('3) 周K聚合口径（日K→自然周 OHLC）');
  const agg = await page.evaluate(async () => {
    const bars = await StockAPI.getWeeklyKline('600519', 26);
    return { n: bars.length, first: bars[0], last: bars[bars.length - 1] };
  });
  check('日K聚合成多根周K', agg.n >= 5 && agg.n <= 26, JSON.stringify(agg));
  check('周K OHLC 自洽', agg.first && agg.last && agg.first.high >= agg.first.open && agg.first.high >= agg.first.close && agg.last.low <= agg.last.open && agg.last.low <= agg.last.close, JSON.stringify(agg));

  console.log('4) 周K SVG 渲染（红涨绿跌）');
  await page.waitForFunction(() => document.querySelectorAll('.ind-wk-chart svg').length > 0, null, { timeout: 30000 }).catch(() => {});
  // 所有不同股票代码（约 55 个）以 3 并发逐批加载，等待队列清空后再断言
  await page.waitForFunction(() => document.querySelectorAll('.ind-wk-load').length === 0, null, { timeout: 120000 }).catch(() => {});
  const svgInfo = await page.evaluate(() => {
    const charts = [...document.querySelectorAll('.ind-wk-chart')];
    const rects = [...document.querySelectorAll('.ind-wk-chart svg rect')];
    const fills = [...new Set(rects.map(r => r.getAttribute('fill')))];
    const title = charts[0] ? charts[0].getAttribute('title') || '' : '';
    return { charts: charts.length, rects: rects.length, fills, title, loads: document.querySelectorAll('.ind-wk-load').length };
  });
  check('页面渲染出周K SVG', svgInfo.charts > 0 && svgInfo.rects > 0, JSON.stringify(svgInfo));
  check('周K红涨绿跌双色', svgInfo.fills.includes('#ef4444') && svgInfo.fills.includes('#16a34a'), JSON.stringify(svgInfo.fills));
  check('周K title 含周数与最新周涨跌', /周K线（近\d+周）/.test(svgInfo.title) && /最新周/.test(svgInfo.title), svgInfo.title);
  check('周K加载完成（无残留 ···）', svgInfo.loads === 0, 'loads=' + svgInfo.loads);

  check('无 JS 报错', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log('\nRESULT ' + pass + '/' + (pass + fail) + ' ' + (fail === 0 ? 'ALL_GREEN' : 'HAS_FAIL'));
  await browser.close();
  await new Promise(r => srv.close(r));
  process.exit(fail === 0 ? 0 : 1);
}
main().catch(e => { console.error(e); process.exit(1); });
