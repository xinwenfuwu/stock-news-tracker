/* ============================================================
 * e2e-favcontent-kline-window-20261201c.mjs
 * 验证版本 20261201c 四项改动：
 *  ①收藏表「新闻日期」右侧新增「新闻内容」列，点击打开新闻来源；
 *  ②概念日K与左侧概念一一对应（精确同名优先，失败不永久缓存）；
 *  ③突发面板「近 N 交易日」严格过滤，「进行中」事件不再豁免旧闻；
 *  ④既有收藏/事件/产业投资表回归 + 无 JS 报错。
 * 用法：node scripts/e2e-favcontent-kline-window-20261201c.mjs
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
const VER = '20261201c';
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
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const cssTxt = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  const th = ['<th>新闻日期</th>', '<th title="收藏的新闻标题/正文；点击可打开该新闻的原始网页">新闻内容</th>', '概念板块</th>', '概念日K图</th>'];
  const pos = th.map(s => indexTxt.indexOf(s));
  check('收藏表头顺序：日期 → 新闻内容 → 概念板块 → 概念日K', pos.every((p, i) => p > 0 && (i === 0 || p > pos[i - 1])), JSON.stringify(pos));
  check('新闻内容单元格已接线', indexTxt.includes('data-label="新闻内容" class="bfav-text" v-html="nfContentHtml(f)"'));
  check('nfContentHtml 已定义并暴露', appTxt.includes('function nfContentHtml(f)') && appTxt.includes('nfDayKHtml, nfFollowHtml, nfContentHtml,'));
  check('新闻内容新标签打开来源', appTxt.includes('target="_blank" rel="noopener noreferrer"'));
  check('CSS 新闻内容/日K标签样式已加', cssTxt.includes('.bfav-text-link') && cssTxt.includes('.bfav-k-label'));
  check('概念日K精确同名匹配', appTxt.includes("String((x && x.name) || '').trim() === n"));
  check('板块解析失败不写入缓存', appTxt.includes('if (out) nfBoardCache.set(n, out);'));
  check('突发不再豁免交易日窗口', !appTxt.includes('e._ongoing || newsInRange'));
  check('无时间新闻在选定窗口后被剔除', appTxt.includes('if (!raw) return false;'));

  console.log('1) 浏览器登录 + 注入测试数据');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1700, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => /^(https?:)?\/\/(qt\.gtimg\.cn|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|push2his\.eastmoney\.com|datacenter-web\.eastmoney\.com|push2\.eastmoney\.com)/.test(u.href), r => r.abort());
  await ctx.route('https://news.example.test/**', r => r.fulfill({ body: '<html><body>ok</body></html>', contentType: 'text/html' }));
  const freshDt = new Date(Date.now() - 30 * 60000);
  const fmt = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const OLD_EVT = { id: 'old-huang', title: '黄仁勋承认婚外情，英伟达董事会启动独立调查', tag: '公司治理/科技巨头', datetime: '2026-11-08 13:15', time: '2026-11-08 13:15', region: '美国', source: '首报', heat: 90, momentum: 80, bullConcepts: ['人工智能'] };
  const NEW_EVT = { id: 'new-fresh', title: '某科技公司今日发布新一代算力芯片', tag: '科技', datetime: fmt(freshDt), time: fmt(freshDt), region: '中国', source: '同花顺快讯', heat: 60, momentum: 30, bullConcepts: ['算力'] };
  await page.route('**/data/hot-topics/breaking-events.json*', r => r.fulfill({ json: [OLD_EVT, NEW_EVT] }));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async (pw) => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !!document.getElementById('app').__vue_app__, null, { timeout: 45000 });
  await page.evaluate(PROXY_SETUP);

  console.log('2) 收藏表：新闻内容列 + 点击打开来源');
  await page.evaluate(() => {
    const pr = proxy();
    // 在安装收藏数据前先接管板块解析/K线请求，避免首轮自动加载卡在真实网络重试上
    window.__nfOrigSearch = StockAPI.searchSectors.bind(StockAPI);
    window.__nfOrigGet = StockAPI._eastGet.bind(StockAPI);
    window.__nfUrls = [];
    StockAPI.searchSectors = async (kw) => {
      if (kw === '人形机器人') return [{ bk: 'BK1145', name: '机器人执行器' }, { bk: 'BK1184', name: '人形机器人' }];
      return window.__nfOrigSearch(kw);
    };
    StockAPI._eastGet = async (url) => {
      window.__nfUrls.push(url);
      return { data: { klines: ['2026-11-25,10,10.5,10.8,9.9,1000,10000000,8,1', '2026-11-26,10.5,10.2,10.7,10.1,1200,12000000,6,-1'] } };
    };
    pr.D.newsFavorites.splice(0);
    Store.addNewsFavorite({ key: 'e2e|1', newsDate: '2026-12-01 16:00', concept: '算力', dim: '概念', text: '格隆汇12月1日｜某公司发布新一代算力芯片', url: 'https://news.example.test/story/1', note: '' });
    Store.addNewsFavorite({ key: 'e2e|2', newsDate: '2026-12-01 15:30', concept: '机器人', dim: '概念', text: '无原文链接的收藏新闻', url: '', note: '' });
    Store.addNewsFavorite({ key: 'e2e|3', newsDate: '2026-12-01 14:30', concept: '人形机器人', dim: '概念', text: '人形机器人测试收藏', url: '', note: '' });
    Store.addNewsFavorite({ key: 'e2e|4', newsDate: '2026-12-01 14:00', concept: '测试概念', dim: '概念', text: '解析失败重试测试', url: '', note: '' });
    pr.goPage('news');
    pr.setBriefMainTab('fav');
  });
  await page.waitForSelector('.bfav-table .bfav-text-link', { timeout: 15000 });
  const table = await page.evaluate(() => {
    const t = document.querySelector('.bfav-table');
    const heads = [...t.querySelectorAll('thead th')].map(x => x.textContent.trim());
    const rows = [...t.querySelectorAll('tbody tr')];
    const first = rows.find(r => r.textContent.includes('算力'));
    const second = rows.find(r => r.textContent.includes('无原文链接'));
    const a = first && first.querySelector('.bfav-text-link');
    return {
      heads,
      cellCount: first ? first.children.length : 0,
      dateText: first ? first.children[0].textContent.trim() : '',
      textText: a ? a.textContent.trim() : '',
      href: a ? a.getAttribute('href') : '',
      target: a ? a.getAttribute('target') : '',
      plain: second ? second.children[1].textContent.trim() : ''
    };
  });
  check('表头包含新闻内容列且位置正确', table.heads.slice(0, 4).join('|') === '新闻日期|新闻内容|概念板块|概念日K图', JSON.stringify(table.heads));
  check('每行新增 1 个单元格（共 6 列）', table.cellCount === 6, String(table.cellCount));
  check('新闻内容写入收藏文本', table.textText.includes('发布新一代算力芯片'), JSON.stringify(table));
  check('新闻内容指向收藏时保存的来源链接', table.href === 'https://news.example.test/story/1', table.href);
  check('新闻内容在新标签打开', table.target === '_blank', table.target);
  check('无链接收藏显示纯文本', table.plain.includes('无原文链接的收藏新闻'), table.plain);
  const popupP = page.waitForEvent('popup', { timeout: 15000 });
  await page.locator('.bfav-table .bfav-text-link').first().click();
  const popup = await popupP;
  await popup.waitForLoadState('domcontentloaded').catch(() => {});
  check('点击新闻内容实际打开来源网页', popup.url() === 'https://news.example.test/story/1', popup.url());
  await popup.close();

  console.log('3) 概念日K与左侧概念一一对应');
  const kres = await page.evaluate(async () => {
    const pr = proxy();
    await pr.newsFavRefresh();          // 强制刷新：使用步骤 2 注入的桩，精确同名 BK1184
    const urls = window.__nfUrls.slice();
    const html = pr.nfDayKHtml({ concept: '人形机器人' });
    StockAPI.searchSectors = async (kw) => (kw === '测试概念' ? [] : window.__nfOrigSearch(kw));
    await pr.newsFavRefresh();
    const emptyHtml = pr.nfDayKHtml({ concept: '测试概念' });
    StockAPI.searchSectors = async (kw) => (kw === '测试概念' ? [{ bk: 'BK9999', name: '测试概念' }] : window.__nfOrigSearch(kw));
    await pr.newsFavRefresh();
    const retryHtml = pr.nfDayKHtml({ concept: '测试概念' });
    StockAPI.searchSectors = window.__nfOrigSearch;
    StockAPI._eastGet = window.__nfOrigGet;
    return { urls, html, emptyHtml, retryHtml };
  });
  check('日K请求使用与左侧概念精确同名的板块 BK1184', kres.urls.some(u => u.includes('secid=b:BK1184')), JSON.stringify(kres.urls));
  check('日K请求未误用模糊匹配板块 BK1145', !kres.urls.some(u => u.includes('secid=b:BK1145')));
  check('日K图显示对应概念名与 SVG', kres.html.includes('人形机器人') && kres.html.includes('<svg'), kres.html.slice(0, 220));
  check('未匹配概念显示暂无日K', kres.emptyHtml.includes('暂无日K'), kres.emptyHtml.slice(0, 160));
  check('解析失败不永久缓存，刷新后恢复', kres.retryHtml.includes('<svg'), kres.retryHtml.slice(0, 220));

  console.log('4) 近 1 交易日严格过滤旧闻');
  await page.evaluate(async () => {
    const pr = proxy();
    pr.setFutureRegion('breaking');
    pr.setFutureRangeDays(1);
  });
  await page.waitForFunction(() => !proxy().futureLoading, null, { timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(900);
  const win = await page.evaluate(() => {
    const pr = proxy();
    return {
      days: pr.futureRangeDays,
      titles: (pr.futureEvents || []).map(e => e.title || ''),
      dom: document.body.innerText
    };
  });
  check('范围选择器为「近 1 交易日」', Number(win.days) === 1, String(win.days));
  check('2026-11-08 旧闻已剔除', !win.titles.some(t => t.includes('黄仁勋承认婚外情')), JSON.stringify(win.titles));
  check('窗口内今日新闻保留', win.titles.some(t => t.includes('新一代算力芯片')), JSON.stringify(win.titles));
  check('页面不再展示旧闻标题', !win.dom.includes('黄仁勋承认婚外情'));

  console.log('5) 回归与收尾');
  await page.evaluate(() => { const pr = proxy(); pr.setFutureRangeDays(''); pr.goPage('quant'); pr.quantTab = 'invest'; });
  await page.waitForSelector('.ind-table', { timeout: 30000 });
  const reg = await page.evaluate(() => {
    const pr = proxy();
    return {
      ths: [...document.querySelectorAll('.ind-table th')].map(x => x.textContent.trim()),
      favCount: pr.D.newsFavorites.length,
      hasTab: !!document.querySelector('.bmt-btn')
    };
  });
  check('产业投资表列顺序未被改动', reg.ths.slice(0, 4).join('|') === '节点日期|上市公司|周K线图|最新消息', JSON.stringify(reg.ths.slice(0, 6)));
  check('收藏数据仍在（4 条测试记录）', reg.favCount === 4, String(reg.favCount));
  check('快讯/收藏 Tab 仍存在', reg.hasTab);
  check('无 JS 运行时报错', errors.length === 0, errors.join(' | '));

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  await browser.close();
  srv.close();
  if (fail) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(2); });
