/* ============================================================
 * e2e-event-fav-20261201b.mjs
 * 验证：影响力事件 / 未来事件每条新闻收藏 → 收藏板块（版本 20261201b）
 *  ①静态接线/版本戳；②两类事件卡片收藏按钮真实渲染；③点击写入收藏（概念/日期/维度正确）；
 *  ④收藏板块 Tab 渲染该条；⑤取消收藏幂等；⑥既有功能回归 + 无 JS 报错。
 * 说明：收藏数据按 Store.newsFavorites 的 key 精确校验，不依赖会被后台刷新覆盖的 ref 计数。
 * 用法：node scripts/e2e-event-fav-20261201b.mjs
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
const VER = '20261201b';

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

const INFL = { title: '工信部发文加快人工智能+交通运输融合创新', summary: '推进车路云一体化试点落地', bullConcepts: ['人工智能', '车路云'], conceptName: '人工智能+交通运输', reportTime: '2026-11-30 14:15', source: '同花顺快讯', region: 'CN' };
const FUTURE = { title: '某国众议院外务委员会主席称可能在商务部内部获得支持', summary: '中美贸易磋商后续', bullConcepts: ['外贸', '跨境电商'], tag: '突发', datetime: '2026-11-30 22:43', region: '美国', _ir: 'US' };
const keyOf = e => String(e.reportTime || e.datetime || e.time || e.date || '') + '|' + (String(e.title || '') + '：' + String(e.summary || '')).slice(0, 240 - String(e.title || '').length);

async function main() {
  console.log('0) 静态接线检查');
  const appTxt = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const cssTxt = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('两类事件卡片各有收藏按钮', (indexTxt.match(/infl-title-fav/g) || []).length === 2, String((indexTxt.match(/infl-title-fav/g) || []).length));
  check('事件收藏函数已定义', ['function eventNewsOf', 'function eventFavConceptOf', 'function isEventNewsFav', 'function toggleEventNewsFav'].every(k => appTxt.includes(k)));
  check('事件收藏函数已暴露', appTxt.includes('isEventNewsFav, toggleEventNewsFav,'));
  check('复用已冻结收藏逻辑', appTxt.includes('function isEventNewsFav(e) { return isNewsFav(eventNewsOf(e)); }') && appTxt.includes('toggleNewsFav(eventNewsOf(e)'));
  check('按钮样式已加', cssTxt.includes('.infl-title-fav .news-fav-btn'));
  check('新闻收藏按钮共 7 处（5 新闻 + 2 事件）', (indexTxt.match(/class="news-fav-btn"/g) || []).length === 7, String((indexTxt.match(/class="news-fav-btn"/g) || []).length));
  check('收藏 Tab 仍在', indexTxt.includes('brief-main-tabs') && indexTxt.includes("setBriefMainTab('fav')"));
  check('产业投资列顺序未受影响', indexTxt.includes('<th>周K线图</th>') && /<th[^>]*>最新消息<\/th>/.test(indexTxt));

  console.log('1) 浏览器登录 + 进入全球信息页（两类事件所在页）');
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
  await page.evaluate(PROXY_SETUP);

  console.log('2) 清空旧收藏（Store 层，避免 confirm 阻塞）');
  await page.evaluate(() => { proxy().D.newsFavorites.splice(0); });

  console.log('3) 影响力事件：按钮渲染 + 收藏写入');
  await page.evaluate((e) => { const pr = proxy(); pr.inflEvents = [e]; pr.goPage('hot'); }, INFL);
  await page.waitForFunction(() => !!document.querySelector('.infl-main-list .infl-title-fav .news-fav-btn'), null, { timeout: 15000 }).catch(() => {});
  const inflBtn = await page.evaluate(() => {
    const b = document.querySelector('.infl-main-list .infl-title-fav .news-fav-btn');
    return { has: !!b, text: b ? b.textContent.trim() : '' };
  });
  check('影响力事件卡片渲染收藏按钮 ☆', inflBtn.has && inflBtn.text === '☆', JSON.stringify(inflBtn));

  const inflFav = await page.evaluate((e) => {
    const pr = proxy();
    pr.toggleEventNewsFav(e);
    const f = proxy().D.newsFavorites.find(x => x.text && x.text.indexOf('人工智能+交通运输') >= 0);
    return f ? { concept: f.concept, newsDate: f.newsDate, dim: f.dim, text: f.text, key: f.key } : null;
  }, INFL);
  check('影响力事件写入收藏', !!inflFav, JSON.stringify(inflFav));
  check('概念取利好概念首位', inflFav && inflFav.concept === '人工智能', JSON.stringify(inflFav));
  check('日期取首报时间', inflFav && inflFav.newsDate === '2026-11-30 14:15', JSON.stringify(inflFav));
  check('维度=概念', inflFav && inflFav.dim === '概念', JSON.stringify(inflFav));
  check('标题+摘要进入收藏文本', inflFav && inflFav.text.includes('人工智能+交通运输') && inflFav.text.includes('车路云'), JSON.stringify(inflFav));
  check('收藏后按钮变 ★', await page.evaluate((e) => proxy().isEventNewsFav(e), INFL) === true);

  console.log('4) 未来事件：按钮渲染 + 收藏写入');
  await page.evaluate((e) => { const pr = proxy(); pr.futureEvents = [e]; pr.goPage('hot'); }, FUTURE);
  await page.waitForFunction(() => [...document.querySelectorAll('.infl-title-fav .news-fav-btn')].some(b => b.closest('.hot-item') && b.closest('.hot-item').textContent.includes('某国众议院')), null, { timeout: 15000 }).catch(() => {});
  const futBtn = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.infl-title-fav .news-fav-btn')].find(x => x.closest('.hot-item') && x.closest('.hot-item').textContent.includes('某国众议院'));
    return { has: !!b, text: b ? b.textContent.trim() : '' };
  });
  check('未来事件卡片渲染收藏按钮 ☆', futBtn.has && futBtn.text === '☆', JSON.stringify(futBtn));

  const futFav = await page.evaluate((e) => {
    const pr = proxy();
    pr.toggleEventNewsFav(e);
    const f = proxy().D.newsFavorites.find(x => x.text && x.text.indexOf('某国众议院') >= 0);
    return f ? { concept: f.concept, newsDate: f.newsDate, dim: f.dim } : null;
  }, FUTURE);
  check('未来事件写入收藏', !!futFav, JSON.stringify(futFav));
  check('未来事件概念=利好概念首位', futFav && futFav.concept === '外贸', JSON.stringify(futFav));
  check('未来事件日期取首报', futFav && futFav.newsDate === '2026-11-30 22:43', JSON.stringify(futFav));
  check('未来事件收藏后按钮变 ★', await page.evaluate((e) => proxy().isEventNewsFav(e), FUTURE) === true);

  console.log('5) 收藏板块 Tab 渲染两类事件');
  await page.evaluate(() => { const pr = proxy(); pr.goPage('news'); pr.setBriefMainTab('fav'); });
  await page.waitForSelector('.brief-fav-panel .bfav-table', { timeout: 20000 });
  const favHtml = await page.evaluate(() => { const p = document.querySelector('.brief-fav-panel'); return p ? p.textContent : ''; });
  check('收藏板块显示影响力事件', favHtml.includes('人工智能'), favHtml.slice(0, 260));
  check('收藏板块显示未来事件', favHtml.includes('外贸'), favHtml.slice(0, 260));
  check('收藏板块按新闻日期分组', /2026-11-30/.test(favHtml));

  console.log('6) 取消收藏幂等（按 key 精确）');
  const cancelRes = await page.evaluate(({ e1, k1 }) => {
    const pr = proxy();
    const before = proxy().D.newsFavorites.length;
    pr.toggleEventNewsFav(e1);
    return { before, after: proxy().D.newsFavorites.length, isFav: pr.isEventNewsFav(e1), k1 };
  }, { e1: INFL, k1: keyOf(INFL) });
  check('取消收藏后数量减少 1', cancelRes.after === cancelRes.before - 1, JSON.stringify(cancelRes));
  check('取消收藏后按钮变 ☆', cancelRes.isFav === false);

  console.log('7) 既有功能回归 + JS 报错');
  const regression = await page.evaluate(() => {
    const pr = proxy();
    return { stockFavFn: typeof pr.toggleFavorite === 'function', indOpen: typeof pr.openIndStock === 'function', newsFavFn: typeof pr.toggleNewsFav === 'function', tab: pr.briefMainTab };
  });
  check('股票收藏功能仍在', regression.stockFavFn);
  check('产业投资点击跳转仍在', regression.indOpen);
  check('新闻收藏功能仍在', regression.newsFavFn);
  check('无 JS 运行报错', errors.length === 0, JSON.stringify(errors.slice(0, 5)));

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  await browser.close();
  srv.close();
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
