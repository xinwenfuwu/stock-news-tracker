/* ============================================================
 * e2e-ind-ths-news-20261130c.mjs
 * 验证：产业投资表「最新消息」列改为同花顺 F10 个股资讯真实数据
 *  ①静态接线与版本；②同花顺接口真实返回；③浏览器按代码懒加载并渲染标题/时间/来源/原文链接；
 *  ④刷新按钮强制重拉；⑤14 列顺序与点击跳转回归；⑥无 JS 报错。
 * 用法：node scripts/e2e-ind-ths-news-20261130c.mjs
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
const VER = '20261130c';
const EXPECT_HEAD = ['节点日期', '周K线图', '最新消息', '投资性质', '投资额', '产品 / 产能', '产业', '下一节点', '进度', '确定性', '操作', '上市公司', '项目', '投资主体'];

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
  const apiTxt = fs.readFileSync(path.join(ROOT, 'js/stock-api.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const cssTxt = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('StockAPI 新增同花顺个股资讯接口', apiTxt.includes('async fetchThsStockNews(code, limit = 3)') && apiTxt.includes('basicapi/notice/news?type=stock&code='));
  check('按代码懒加载 + 缓存', appTxt.includes('async function indNewsLoad(code, force)') && appTxt.includes('function indNewsSchedule(force)') && appTxt.includes('const IND_NEWS_TTL'));
  check('主源调用 StockAPI', appTxt.includes('await StockAPI.fetchThsStockNews(c, IND_NEWS_LIMIT + 2)'));
  check('保留应用内新闻池回退', appTxt.includes('const indNewsByCode = computed') && appTxt.includes('const local = (indNewsByCode.value.get(code)'));
  check('说明文案已同步', indexTxt.includes('同花顺 F10 个股资讯') && indexTxt.includes('点击标题打开同花顺原文'));
  check('CSS 链接样式', cssTxt.includes('.ind-news-link'));
  const tbl = indexTxt.slice(indexTxt.indexOf('<table class="q-table ind-table">'), indexTxt.indexOf('</table>', indexTxt.indexOf('<table class="q-table ind-table">')));
  const heads = [...tbl.slice(0, tbl.indexOf('</thead>')).matchAll(/<th[^>]*>([^<]+)<\/th>/g)].map(m => m[1].trim());
  check('静态 14 列顺序不变', JSON.stringify(heads) === JSON.stringify(EXPECT_HEAD), JSON.stringify(heads));
  check('回归：CSV 字段口径未改', appTxt.includes("'节点日期', '股票代码', '上市公司', '投资性质'"));

  console.log('1) 同花顺接口真实返回');
  const apiUrl = 'https://basic.10jqka.com.cn/basicapi/notice/news?type=stock&code=688981&current=1&limit=2';
  let apiFirst = null;
  try {
    const resp = await fetch(apiUrl, { headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://basic.10jqka.com.cn/' } });
    const j = await resp.json();
    const rows = (j && j.data && Array.isArray(j.data.data)) ? j.data.data : [];
    apiFirst = rows[0] || null;
    check('接口返回中芯国际真实新闻', resp.status === 200 && !!apiFirst && !!apiFirst.title && /^\d+$/.test(apiFirst.time), apiFirst ? apiFirst.title : 'empty');
  } catch (e) {
    check('接口返回中芯国际真实新闻', false, e.message);
  }

  console.log('2) 浏览器进入产业投资页');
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

  console.log('3) 页面列顺序');
  const liveHeads = (await page.locator('.ind-table thead th').allInnerTexts()).map(s => s.trim()).slice(0, 14);
  check('页面 14 列顺序不变', JSON.stringify(liveHeads) === JSON.stringify(EXPECT_HEAD), JSON.stringify(liveHeads));
  check('最新消息仍位于周K线图右侧', liveHeads[1] === '周K线图' && liveHeads[2] === '最新消息');

  console.log('4) 同花顺真实消息渲染');
  const target = await page.evaluate(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const p = pr.indGroups[0].items[0];
    return { code: String(p.code).replace(/[^0-9]/g, ''), name: p.name };
  });
  check('首行仍是中芯国际样例', target.code === '688981', JSON.stringify(target));
  await page.waitForFunction(() => {
    const cells = [...document.querySelectorAll('.ind-table tbody .ind-news-cell')];
    return cells.some(c => c.querySelector('.ind-news-link'));
  }, null, { timeout: 40000 }).catch(() => {});
  const cell = await page.evaluate((name) => {
    const rows = [...document.querySelectorAll('.ind-table tbody tr')];
    const r = rows.find(x => x.querySelector('.ind-stock-cell') && x.querySelector('.ind-stock-cell').textContent.includes(name));
    if (!r) return { found: false };
    const c = r.querySelector('.ind-news-cell');
    const a = c.querySelector('.ind-news-link');
    return {
      found: true, text: c.textContent.trim(),
      title: a ? a.textContent.trim() : '', href: a ? a.href : '',
      html: c.innerHTML.slice(0, 500)
    };
  }, target.name);
  check('找到上市公司行', cell.found, target.name);
  check('最新消息不是空占位', !!cell.text && !cell.text.includes('暂无最新消息') && !cell.text.includes('正在获取'), (cell.text || '').slice(0, 100));
  check('显示真实同花顺新闻标题', !!cell.title && !!apiFirst && cell.title === apiFirst.title, JSON.stringify({ ui: cell.title, api: apiFirst && apiFirst.title }));
  check('显示精确时间 MM-DD HH:mm', /\d{2}-\d{2}\s+\d{2}:\d{2}/.test(cell.text || ''), (cell.text || '').slice(0, 60));
  check('标题可点开同花顺原文', /^https?:\/\/(news|stock)\.10jqka\.com\.cn\//.test(cell.href || ''), cell.href);
  check('显示消息来源', /同花顺|iNews|科技|证券|日报|时报|财经/.test(cell.text || ''), (cell.text || '').slice(0, 100));

  console.log('5) 刷新按钮强制重拉');
  const before = cell.html;
  await page.locator('button[title*="重新从同花顺"]').first().click();
  await page.waitForFunction(() => {
    const cells = [...document.querySelectorAll('.ind-table tbody .ind-news-cell')];
    return cells.some(c => c.querySelector('.ind-news-link'));
  }, null, { timeout: 40000 }).catch(() => {});
  await page.waitForTimeout(800);
  const after = await page.evaluate((name) => {
    const rows = [...document.querySelectorAll('.ind-table tbody tr')];
    const r = rows.find(x => x.querySelector('.ind-stock-cell') && x.querySelector('.ind-stock-cell').textContent.includes(name));
    const c = r && r.querySelector('.ind-news-cell');
    return c ? c.innerHTML.slice(0, 500) : '';
  }, target.name);
  check('刷新后消息仍为真实链接', !!after && after.includes('ind-news-link') && after.includes('10jqka.com.cn'), after.slice(0, 120));
  check('刷新后非空占位', !after.includes('暂无最新消息') && !after.includes('正在获取'), after.slice(0, 120));
  void before;

  console.log('6) 回归：点击上市公司跳转板块成分');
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
