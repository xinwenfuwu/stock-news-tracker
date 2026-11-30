/* ============================================================
 * e2e-ind-latest-news-20261130b.mjs
 * 验证：产业投资表列重排（上市公司→项目左侧）+ 周K右侧新增「最新消息」列
 *  ①静态接线（版本/14列顺序/函数/CSS/CSV 口径不变）；②真实浏览器列顺序；
 *  ③「最新消息」按真实新闻池（用户新闻路径）匹配渲染；④点击股票跳转回归；⑤无 JS 报错。
 * 用法：node scripts/e2e-ind-latest-news-20261130b.mjs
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
const VER = '20261130b';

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
const EXPECT_HEAD = ['节点日期', '周K线图', '最新消息', '投资性质', '投资额', '产品 / 产能', '产业', '下一节点', '进度', '确定性', '操作', '上市公司', '项目', '投资主体'];

async function main() {
  console.log('0) 静态接线检查');
  const appTxt = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const cssTxt = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  const tbl = indexTxt.slice(indexTxt.indexOf('<table class="q-table ind-table">'), indexTxt.indexOf('</table>', indexTxt.indexOf('<table class="q-table ind-table">')));
  const headBlock = tbl.slice(0, tbl.indexOf('</thead>'));
  const heads = [...headBlock.matchAll(/<th[^>]*>([^<]+)<\/th>/g)].map(m => m[1].trim());
  check('静态 14 列顺序正确', JSON.stringify(heads) === JSON.stringify(EXPECT_HEAD), JSON.stringify(heads));
  const labels = [...tbl.matchAll(/data-label="([^"]+)"/g)].map(m => m[1]);
  check('表体 data-label 与表头一致', JSON.stringify(labels) === JSON.stringify(EXPECT_HEAD.map(s => s.replace(/\s+/g, ''))), JSON.stringify(labels));
  check('最新消息列使用 indNewsHtml', tbl.includes('v-html="indNewsHtml(p)"'));
  check('新增消息聚合函数', appTxt.includes('const indNewsByCode = computed') && appTxt.includes('function indNewsHtml(p)'));
  check('新闻池变化触发刷新', appTxt.includes('watch(inflEvents, () => { indNewsVersion.value++; })'));
  check('新增手动刷新按钮接线', appTxt.includes('function indNewsRefresh()') && indexTxt.includes('@click="indNewsRefresh()"'));
  check('上市公司点击跳转回归', appTxt.includes('async function openIndStock(p)') && (indexTxt.match(/@click\.stop="openIndStock\(p\)"/g) || []).length >= 2);
  check('CSV 导出字段口径未改', appTxt.includes("'节点日期', '股票代码', '上市公司', '投资性质'"));
  check('CSS 宽表 14 列 + 消息样式', cssTxt.includes('.ind-table { min-width: 1780px;') && cssTxt.includes('.ind-news-item') && cssTxt.includes('.ind-news-na'));
  check('回归：周K列仍在', appTxt.includes('function indWkHtml(p)') && indexTxt.includes('v-html="indWkHtml(p)"'));

  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1700, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => /^(https?:)?\/\/(qt\.gtimg\.cn|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|push2his\.eastmoney\.com|datacenter-web\.eastmoney\.com|push2\.eastmoney\.com)/.test(u.href), r => r.abort());

  console.log('1) 进入系统 → 量化板块 → 产业投资');
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async (pw) => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !!document.getElementById('app').__vue_app__, null, { timeout: 45000 });
  await page.evaluate(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    pr.goPage('quant'); pr.quantTab = 'invest';
  });
  await page.waitForSelector('.ind-table .ind-news-cell', { timeout: 30000 });

  console.log('2) 页面列顺序');
  const liveHeads = (await page.locator('.ind-table thead th').allInnerTexts()).map(s => s.trim()).slice(0, 14);
  check('页面 14 列顺序正确', JSON.stringify(liveHeads) === JSON.stringify(EXPECT_HEAD), JSON.stringify(liveHeads));
  check('最新消息在周K线图右侧', liveHeads[1] === '周K线图' && liveHeads[2] === '最新消息');
  check('上市公司在「项目」左侧', liveHeads[11] === '上市公司' && liveHeads[12] === '项目');
  const newsCells = await page.locator('.ind-table tbody .ind-news-cell').count();
  check('每行都有最新消息列', newsCells > 0, 'cells=' + newsCells);

  console.log('3) 最新消息按真实新闻池匹配渲染');
  const target = await page.evaluate(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const p = pr.indGroups[0].items[0];
    return { code: p.code, name: p.name };
  });
  const NEWS = '中芯试产进展顺利产能爬坡符合计划';
  await page.evaluate(({ name, code, text }) => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    pr.D.news.push({ date: '2026-11-30 23:59', content: text, relatedStocks: [{ name, code }], source: 'E2E测试' });
    pr.indNewsRefresh();
  }, { name: target.name, code: target.code, text: NEWS });
  await page.waitForFunction(t => {
    const rows = [...document.querySelectorAll('.ind-table tbody tr')];
    return rows.some(r => r.textContent.includes(t));
  }, NEWS, { timeout: 20000 }).catch(() => {});
  const rowNews = await page.evaluate(({ name, text }) => {
    const rows = [...document.querySelectorAll('.ind-table tbody tr')];
    const r = rows.find(x => x.querySelector('.ind-stock-cell') && x.querySelector('.ind-stock-cell').textContent.includes(name));
    return r ? r.querySelector('.ind-news-cell').textContent : '';
  }, { name: target.name, text: NEWS });
  check('公司行显示匹配到的真实新闻', rowNews.includes(NEWS), rowNews.slice(0, 160));
  check('消息含时间标记', /11-30\s*23:59/.test(rowNews), rowNews.slice(0, 80));

  console.log('4) 回归：点击上市公司仍跳转板块成分');
  await page.locator('.ind-table .ind-stock-link').first().click();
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
