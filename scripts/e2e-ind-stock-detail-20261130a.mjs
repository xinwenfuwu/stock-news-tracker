/* ============================================================
 * e2e-ind-stock-detail-20261130a.mjs
 * 验证：产业投资表点击「上市公司」→ 导航栏「板块成分」页展示该股详尽信息
 *  ①静态接线（版本/模板点击/app.js 跳转函数/CSS/回归周K列）；
 *  ②真实浏览器点击名称/代码；③单股明细状态与表格渲染；④无 JS 报错。
 * 用法：node scripts/e2e-ind-stock-detail-20261130a.mjs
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
const VER = '20261130a';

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
const vm = page => page.evaluate(() => {
  const proxy = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
  return {
    currentPage: proxy.currentPage,
    hotDetailIsStock: proxy.hotDetailIsStock,
    hotBoardActive: proxy.hotBoardActive,
    hotFilterCodes: (proxy.hotFilterStocks || []).map(s => s.code),
    sortedCodes: (proxy.sortedFilterStocks || []).map(s => s.code),
    colCount: proxy.getColumns('filter').length,
    hotLoading: proxy.hotLoading
  };
});

async function main() {
  console.log('0) 静态接线检查');
  const appTxt = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const cssTxt = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('模板名称/代码均可点击', (indexTxt.match(/@click\.stop="openIndStock\(p\)"/g) || []).length >= 2);
  check('app.js 定义 openIndStock', appTxt.includes('async function openIndStock(p)'));
  check('跳转「板块成分」页', appTxt.includes("goPage('filter');\n      await openHotStock"));
  check('复用已有单股明细链路', appTxt.includes("await openHotStock({ code: code, name: p.name || '' });"));
  check('openIndStock 已暴露给模板', appTxt.includes('openIndStock,  // 20261130a'));
  check('CSS 增加可点击样式', cssTxt.includes('.ind-stock-link') && cssTxt.includes('cursor: pointer'));
  check('回归：周K列仍在', indexTxt.includes('v-html="indWkHtml(p)"') && appTxt.includes('function indWkHtml(p)'));

  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  if (fs.existsSync(VUE_LOCAL)) {
    await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  }
  await page.route(u => /^(https?:)?\/\/(qt\.gtimg\.cn|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|push2his\.eastmoney\.com|datacenter-web\.eastmoney\.com|push2\.eastmoney\.com)/.test(u.href), r => r.abort());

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
  await page.waitForSelector('.ind-table .ind-stock-link', { timeout: 30000 });

  const target = await page.evaluate(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const p = pr.indGroups[0].items[0];
    return { code: p.code, name: p.name };
  });
  check('产业投资表含可点击股票', !!(target.code && target.name), JSON.stringify(target));

  console.log('2) 点击「上市公司」名称 → 板块成分页');
  await page.locator('.ind-table .ind-stock-link').first().click();
  await page.waitForFunction(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return pr.currentPage === 'filter' && pr.hotDetailIsStock && !pr.hotLoading;
  }, null, { timeout: 60000 });
  let st = await vm(page);
  check('已切到导航栏「板块成分」页', st.currentPage === 'filter', JSON.stringify(st));
  check('URL hash 同步为 #filter', (await page.evaluate(() => location.hash)) === '#filter');
  check('进入单股明细模式', st.hotDetailIsStock === true);
  check('仅载入被点击的 1 只股票', st.hotFilterCodes.length === 1 && st.hotFilterCodes[0] === target.code, JSON.stringify(st.hotFilterCodes) + ' vs ' + target.code);
  check('筛选区已清空，股票未被过滤', st.sortedCodes.length === 1 && st.sortedCodes[0] === target.code, JSON.stringify(st.sortedCodes));
  check('明细表提供多字段详尽信息', st.colCount >= 20, 'cols=' + st.colCount);
  const rowText = await page.locator('.filter-scroll .pool-detail-table tbody tr').first().innerText();
  check('板块成分表渲染该股', rowText.includes(target.code) || rowText.includes(target.name), rowText.slice(0, 120));
  check('明细标题状态显示股票名', st.hotBoardActive === target.name, String(st.hotBoardActive) + ' vs ' + target.name);

  console.log('3) 点击股票代码同样可跳转');
  await page.evaluate(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    pr.goPage('quant'); pr.quantTab = 'invest';
  });
  await page.waitForSelector('.ind-table .ind-stock-link', { timeout: 30000 });
  await page.locator('.ind-table .ind-code.ind-stock-link').first().click();
  await page.waitForFunction(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return pr.currentPage === 'filter' && pr.hotDetailIsStock && !pr.hotLoading;
  }, null, { timeout: 60000 });
  st = await vm(page);
  check('代码点击也载入同一只股票', st.hotFilterCodes.length === 1 && st.hotFilterCodes[0] === target.code, JSON.stringify(st.hotFilterCodes));

  check('无 JS 报错', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log('\nRESULT ' + pass + '/' + (pass + fail) + ' ' + (fail === 0 ? 'ALL_GREEN' : 'HAS_FAIL'));
  await browser.close();
  await new Promise(r => srv.close(r));
  process.exit(fail === 0 ? 0 : 1);
}
main().catch(e => { console.error(e); process.exit(1); });
