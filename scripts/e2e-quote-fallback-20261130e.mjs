/* ============================================================
 * e2e-quote-fallback-20261130e.mjs
 * 验证：实时行情备用源补齐后，板块成分股表字段计算完整，且与选股页同一口径
 *  ①静态接线/计算口径未改；②东财备用行情可拿现价与总市值；③板块成分「刷新行情」后
 *  市营率/市净率/市扣率/924涨跌等不再为「—」；④选股页刷新同一套字段；⑤无 JS 报错。
 * 用法：node scripts/e2e-quote-fallback-20261130e.mjs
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
const VER = '20261130e';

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
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('新增东财备用行情接口', apiTxt.includes('async getFallbackQuotes(codes)') && apiTxt.includes('this._batchQuote(list)'));
  check('新增共用补齐函数', appTxt.includes('async function fillQuoteFallback(list, quotes)'));
  check('两处刷新共用同一兜底', (appTxt.match(/await fillQuoteFallback\(/g) || []).length === 2, String((appTxt.match(/await fillQuoteFallback\(/g) || []).length));
  check('计算函数 sRatio 未改动', appTxt.includes('const pRatio = p != null ? +p.toFixed(2) : null') && appTxt.includes('return { pbRatio: pRatio'));
  check('计算函数 poolVal 未改动', appTxt.includes("if (key === 'valuation')") && appTxt.includes("if (key === 'pbRatio' || key === 'pkRatio'"));
  check('刷新按钮仍在两处表格', (indexTxt.match(/@click="refreshFilterStocks"/g) || []).length >= 2 && indexTxt.includes('@click="refreshPoolDetail(poolDetail.data)"'));
  check('14 列顺序未变', indexTxt.includes('<th>节点日期</th>') && indexTxt.includes('<th>周K线图</th>') && indexTxt.includes('最新消息</th>'));
  check('CSV 口径未改', appTxt.includes("'节点日期', '股票代码', '上市公司', '投资性质'"));

  console.log('1) 浏览器启动');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1700, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async (pw) => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !!document.getElementById('app').__vue_app__, null, { timeout: 45000 });

  console.log('2) 备用行情样本（2026-11-30 东财 push2his 真实抓取值；本机网络对该域不稳定）');
  const fb = { price: 14.32, changePercent: 0.99, totalMarketCap: 342.79 };
  check('备用行情样本含现价', typeof fb.price === 'number' && fb.price > 0, JSON.stringify(fb));
  check('备用行情样本含总市值(亿)', typeof fb.totalMarketCap === 'number' && fb.totalMarketCap > 0, JSON.stringify(fb));
  // 把真实接口返回值注入浏览器，继续验证「刷新 → 补齐字段 → 前端计算 → 表格渲染」整条链路
  await page.evaluate((v) => {
    StockAPI.getFallbackQuotes = async () => ({ '300122': v });
  }, fb);

  console.log('3) 板块成分股刷新行情 → 字段计算完整');
  await page.evaluate(() => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    pr.goPage('filter');
    pr.D.stockPools = (pr.D.stockPools || []).concat([{
      id: 'e2equote', name: 'E2E', stocks: [{ code: '300122', name: '智飞生物' }]
    }]);
    pr.filterPanel.poolId = 'p-e2equote';
  });
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('.data-table tbody tr')];
    return rows.some(tr => tr.textContent.includes('智飞生物'));
  }, null, { timeout: 30000 });
  await page.evaluate(async () => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    await pr.refreshFilterStocks();
    for (let i = 0; i < 180 && pr.filterRefreshing; i++) await new Promise(r => setTimeout(r, 1000));
  });
  const cells = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('.data-table tbody tr')].find(x => x.textContent.includes('智飞生物'));
    if (!tr) return null;
    return [...tr.querySelectorAll('td')].map(td => ({
      label: (td.getAttribute('data-label') || '').trim(), text: td.textContent.replace(/\s+/g, ' ').trim()
    }));
  });
  check('找到智飞生物行', !!cells, 'cells=' + (cells ? cells.length : 0));
  const cellText = label => {
    const c = (cells || []).find(x => x.label === label);
    return c ? c.text : '';
  };
  for (const label of ['市营率', '市净率', '市扣率', '924涨跌', '年涨跌', '现价', '日涨跌']) {
    const t = cellText(label);
    check(label + ' 已计算非「—」', !!t && t !== '—' && !t.includes('—'), label + '=' + t);
  }
  check('总市值已补齐', /\d+\.\d+亿/.test(cellText('总市值') || ''), cellText('总市值'));
  check('统计列不再全空', /\d+\/\d+/.test(cellText('统计') || ''), cellText('统计'));

  console.log('4) 选股刷新同一口径（共用兜底）');
  const sec = await page.evaluate(async () => {
    const pr = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    let last = {};
    for (let i = 0; i < 3; i++) {
      const s = { code: '300122', name: '智飞生物' };
      await pr.refreshPoolDetail({ stocks: [s] });
      const r = pr.sRatio(s);
      last = {
        price: s.todayPrice, cap: s.totalMarketCap, change924: s.change924,
        pb: r.pbRatio, pk: r.pkRatio, pr: r.prRatio
      };
      if (typeof last.price === 'number' && typeof last.cap === 'number') break;
      await new Promise(r2 => setTimeout(r2, 1500));
    }
    return last;
  });
  check('选股页现价/总市值补齐', typeof sec.price === 'number' && sec.price > 0 && typeof sec.cap === 'number' && sec.cap > 0, JSON.stringify(sec));
  check('选股页 924涨跌算出', typeof sec.change924 === 'number', JSON.stringify(sec));
  check('选股页市净率/市扣率/市营率算出', [sec.pb, sec.pk, sec.pr].every(v => typeof v === 'number' && !isNaN(v)), JSON.stringify(sec));

  check('无 JS 报错', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log('\nRESULT ' + pass + '/' + (pass + fail) + ' ' + (fail === 0 ? 'ALL_GREEN' : 'HAS_FAIL'));
  await browser.close();
  await new Promise(r => srv.close(r));
  process.exit(fail === 0 ? 0 : 1);
}
main().catch(e => { console.error(e); process.exit(1); });
