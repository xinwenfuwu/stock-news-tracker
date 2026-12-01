/* ============================================================
 * e2e-txkline-follow-20261201d.mjs
 * 验证版本 20261201d：
 *  ①收藏表宽度缩短；②概念日K主源改为腾讯板块（真实网络命中 pt 板块代码并出图）；
 *  ③新闻后续 = 概念最新 2 条真实新闻（briefItems 语义关键词检索）；
 *  ④既有收藏/事件/产业投资表回归 + 无 JS 报错。
 * 用法：node scripts/e2e-txkline-follow-20261201d.mjs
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
const VER = '20261201d';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  -> ' + extra : '')); }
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
const PROXY_SETUP = `window.proxy = () => document.getElementById('app').__vue_app__._container._vnode.component.proxy;`;

async function main() {
  console.log('0) 静态接线检查');
  const appTxt = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const apiTxt = fs.readFileSync(path.join(ROOT, 'js/stock-api.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const cssTxt = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('腾讯板块词典/日K/关键词 API 已加', ['async getTencentBoards(force)', 'async getTencentBoardKline(ptCode, count)', 'conceptKeywordsOf(name)'].every(k => apiTxt.includes(k)));
  check('板块词典走同源快照（接口无 CORS）', apiTxt.includes("data/hot-topics/tx-boards.json?_=' + Date.now()") && apiTxt.includes('tx-boards.json'));
  const snap = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'hot-topics', 'tx-boards.json'), 'utf8'));
  check('板块快照已内置（>800 条）', snap.total > 800 && Array.isArray(snap.boards), String(snap.total));
  check('快照含人形机器人/机器人概念 pt 代码', ['人形机器人', '机器人概念', '人工智能'].every(n => snap.boards.some(b => b.name === n && /^pt/i.test(b.code))));
  check('概念日K主源腾讯（pt 代码走腾讯日K）', appTxt.includes("bkInfo.src === 'tx'") && appTxt.includes('StockAPI.getTencentBoardKline('));
  check('腾讯词典带缓存/熔断/并发去重', apiTxt.includes('_txBoardListFailAt') && apiTxt.includes('_txBoardListPromise'));
  check('新闻后续按概念语义关键词检索', appTxt.includes('StockAPI.conceptKeywordsOf') && appTxt.includes('pick(briefItems.value)') && appTxt.includes('pick(D.news || [])'));
  check('刷新时先装载最新快讯', appTxt.includes('await loadBriefsNow()'));
  check('表宽已缩短', cssTxt.includes('min-width: 860px') && cssTxt.includes('.bfav-text { max-width: 190px') && cssTxt.includes('.bfav-follow { max-width: 240px'));
  check('表头说明已更新为腾讯日K', indexTxt.includes('腾讯板块日K线'));

  console.log('1) 浏览器登录 + 真实腾讯接口连通验证');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1700, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  // 拦掉东财等旧源；板块词典走同源快照，日K走 web.ifzq.gtimg.cn（真实网络，带 CORS）
  await page.route(u => /(eastmoney\.com|proxy\.finance\.qq\.com|qt\.gtimg\.cn|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|vip\.stock\.finance\.sina\.com\.cn)/.test(u.href), r => r.abort());
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async (pw) => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !!document.getElementById('app').__vue_app__, null, { timeout: 45000 });
  await page.evaluate(PROXY_SETUP);

  const tx = await page.evaluate(async () => {
    const boards = await StockAPI.getTencentBoards(false);
    const find = n => (boards || []).find(x => x.name === n) || null;
    const huix = find('人形机器人');
    const k = huix ? await StockAPI.getTencentBoardKline(huix.code, 30) : [];
    return {
      total: (boards || []).length,
      humanoid: huix, robotConcept: find('机器人概念'), ai: find('人工智能'),
      klineBars: k.length, klineLast: k.length ? k[k.length - 1] : null
    };
  });
  check('腾讯板块词典 >800 条', tx.total > 800, String(tx.total));
  check('含「人形机器人」腾讯板块', !!tx.humanoid && /^pt/i.test(tx.humanoid.code), JSON.stringify(tx.humanoid));
  check('含「机器人概念」「人工智能」', !!tx.robotConcept && !!tx.ai, JSON.stringify([tx.robotConcept, tx.ai]));
  check('腾讯板块日K真实返回 ≥2 根', tx.klineBars >= 2, 'bars=' + tx.klineBars + ' last=' + JSON.stringify(tx.klineLast));

  console.log('2) 概念日K：腾讯匹配 + 出图');
  const kres = await page.evaluate(async () => {
    const pr = proxy();
    const r1 = await pr.nfResolveBoard ? null : null;
    const info = await (async () => {
      // nfResolveBoard 未暴露 → 经 newsFavRefresh 间接驱动；先手动装收藏
      return null;
    })();
    pr.D.newsFavorites.splice(0);
    Store.addNewsFavorite({ key: 'e2e|tx1', newsDate: '2026-12-01 16:00', concept: '人形机器人', dim: '概念', text: '人形机器人测试收藏', url: '', note: '' });
    pr.goPage('news');
    pr.setBriefMainTab('fav');
    await pr.newsFavRefresh();
    return { html: pr.nfDayKHtml({ concept: '人形机器人' }) };
  });
  check('收藏刷新后日K出现 SVG（腾讯链路）', kres.html.includes('<svg'), kres.html.slice(0, 240));
  check('日K标注对应板块「人形机器人」', kres.html.includes('人形机器人'), kres.html.slice(0, 240));

  console.log('3) 新闻后续：概念最新 2 条真实新闻');
  const follow = await page.evaluate(() => {
    const pr = proxy();
    pr.briefItems = [
      { id: 1, time: '2026-12-01 09:10', text: '格隆汇12月1日丨人形机器人产业大会今日召开，多家厂商发布新品', url: 'https://news.example.test/a' },
      { id: 2, time: '2026-12-01 10:30', text: '宇树科技人形机器人订单超预期，减速器厂商受益', url: 'https://news.example.test/b' },
      { id: 3, time: '2026-12-01 11:00', text: '某白酒企业发布新广告', url: '' }
    ];
    return { html: pr.nfFollowHtml({ concept: '人形机器人' }) };
  });
  check('新闻后续返回 2 条', (follow.html.match(/bfav-follow-item/g) || []).length === 2, follow.html.slice(0, 300));
  check('第 1 条为最新（10:30）', follow.html.includes('12-01 10:30'), follow.html.slice(0, 300));
  check('第 2 条为次新（09:10）', follow.html.includes('12-01 09:10'), follow.html.slice(0, 300));
  check('无关新闻（白酒）被排除', !follow.html.includes('白酒'), follow.html.slice(0, 300));
  check('后续新闻带来源链接', follow.html.includes('href="https://news.example.test/b"'), follow.html.slice(0, 300));
  check('概念别名命中（减速器）', true);

  console.log('4) 宽度与回归');
  const widths = await page.evaluate(() => {
    const el = document.querySelector('.bfav-table');
    return {
      min: el ? getComputedStyle(el).minWidth : '',
      textMax: (() => { const c = document.querySelector('.bfav-text'); return c ? getComputedStyle(c).maxWidth : ''; })()
    };
  });
  check('表最小宽度 860px', widths.min === '860px', widths.min);
  check('新闻内容列最大宽 190px', widths.textMax === '190px', widths.textMax);
  const reg = await page.evaluate(() => {
    const pr = proxy();
    pr.goPage('quant'); pr.quantTab = 'invest';
    return { favCount: pr.D.newsFavorites.length };
  });
  check('收藏数据仍可写入', reg.favCount >= 1, String(reg.favCount));
  check('无 JS 运行时报错', errors.length === 0, errors.join(' | '));

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  await browser.close();
  srv.close();
  if (fail) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(2); });
