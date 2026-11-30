/* ============================================================
 * e2e-ind-stock-col-20261130d.mjs
 * 验证：产业投资表「上市公司」列移到「节点日期」右侧（版本 20261130d）
 *  ①静态版本/14列新顺序/CSV口径；②真浏览器列顺序；③点击跳转回归；
 *  ④同花顺最新消息仍真实渲染；⑤无 JS 报错。
 * 用法：node scripts/e2e-ind-stock-col-20261130d.mjs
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
const VER = '20261130d';
const EXPECT_HEAD = ['节点日期', '上市公司', '周K线图', '最新消息', '投资性质', '投资额', '产品 / 产能', '产业', '下一节点', '进度', '确定性', '操作', '项目', '投资主体'];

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

async function main() {
  console.log('0) 静态接线检查');
  const appTxt = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  const tbl = indexTxt.slice(indexTxt.indexOf('<table class="q-table ind-table">'), indexTxt.indexOf('</table>', indexTxt.indexOf('<table class="q-table ind-table">')));
  const heads = [...tbl.slice(0, tbl.indexOf('</thead>')).matchAll(/<th[^>]*>([^<]+)<\/th>/g)].map(m => m[1].trim());
  check('静态 14 列新顺序正确', JSON.stringify(heads) === JSON.stringify(EXPECT_HEAD), JSON.stringify(heads));
  const labels = [...tbl.matchAll(/data-label="([^"]+)"/g)].map(m => m[1]);
  check('表体 data-label 与表头一致', JSON.stringify(labels) === JSON.stringify(EXPECT_HEAD.map(s => s.replace(/\s+/g, ''))), JSON.stringify(labels));
  check('CSV 字段口径未改', appTxt.includes("'节点日期', '股票代码', '上市公司', '投资性质'"));
  check('滚动提示文案已同步', indexTxt.includes('查看右侧「周K线图 / 最新消息 / 进度'));
  check('点击跳转函数仍在', appTxt.includes('async function openIndStock(p)'));
  check('同花顺最新消息逻辑未受影响', appTxt.includes('await StockAPI.fetchThsStockNews(c, IND_NEWS_LIMIT + 2)') && indexTxt.includes('v-html="indNewsHtml(p)"'));

  console.log('1) 浏览器列顺序与功能回归');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1700, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => /^(https?:)?\/\/(qt\.gtimg\.cn|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|push2his\.eastmoney\.com|datacenter-web\.eastmoney\.com|push2\.eastmoney\.com)/.test(u.href), r => r.abort());

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async (pw) => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !!document.getElementById('app').__vue_app__, null, { timeout: 45000 });
  await page.evaluate(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    pr.goPage('quant'); pr.quantTab = 'invest';
  });
  await page.waitForSelector('.ind-table .ind-news-cell', { timeout: 30000 });

  const liveHeads = (await page.locator('.ind-table thead th').allInnerTexts()).map(s => s.trim()).slice(0, 14);
  check('页面 14 列新顺序正确', JSON.stringify(liveHeads) === JSON.stringify(EXPECT_HEAD), JSON.stringify(liveHeads));
  check('上市公司紧邻节点日期右侧', liveHeads[0] === '节点日期' && liveHeads[1] === '上市公司' && liveHeads[2] === '周K线图');
  const firstCellLabels = (await page.locator('.ind-table tbody tr').first().locator('td').evaluateAll(tds => tds.map(td => td.getAttribute('data-label')))).slice(0, 14);
  check('页面单元格顺序与表头一致', JSON.stringify(firstCellLabels) === JSON.stringify(EXPECT_HEAD.map(s => s.replace(/\s+/g, ''))), JSON.stringify(firstCellLabels));

  console.log('2) 同花顺最新消息仍渲染');
  await page.waitForFunction(() => {
    const cells = [...document.querySelectorAll('.ind-table tbody .ind-news-cell')];
    return cells.some(c => c.querySelector('.ind-news-link'));
  }, null, { timeout: 40000 }).catch(() => {});
  const news = await page.evaluate(() => {
    const c = document.querySelector('.ind-table tbody .ind-news-cell');
    const a = c && c.querySelector('.ind-news-link');
    return { text: c ? c.textContent.trim() : '', href: a ? a.href : '' };
  });
  check('最新消息非空占位', !!news.text && !news.text.includes('暂无最新消息') && !news.text.includes('正在获取'), news.text.slice(0, 80));
  check('最新消息仍是同花顺原文链接', /^https?:\/\/(news|stock)\.10jqka\.com\.cn\//.test(news.href), news.href);
  check('最新消息含精确时间', /\d{2}-\d{2}\s+\d{2}:\d{2}/.test(news.text), news.text.slice(0, 60));

  console.log('3) 点击上市公司跳转板块成分');
  const target = await page.evaluate(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const p = pr.indGroups[0].items[0];
    return { code: String(p.code).replace(/[^0-9]/g, '') };
  });
  await page.locator('.ind-table tbody tr').first().locator('.ind-stock-link').first().click();
  await page.waitForFunction(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return pr.currentPage === 'filter' && pr.hotDetailIsStock && !pr.hotLoading;
  }, null, { timeout: 60000 });
  const st = await page.evaluate(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return { page: pr.currentPage, codes: (pr.hotFilterStocks || []).map(s => s.code) };
  });
  check('跳转到板块成分并载入该股', st.page === 'filter' && st.codes.length === 1 && st.codes[0] === target.code, JSON.stringify(st));

  check('无 JS 报错', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log('\nRESULT ' + pass + '/' + (pass + fail) + ' ' + (fail === 0 ? 'ALL_GREEN' : 'HAS_FAIL'));
  await browser.close();
  await new Promise(r => srv.close(r));
  process.exit(fail === 0 ? 0 : 1);
}
main().catch(e => { console.error(e); process.exit(1); });
