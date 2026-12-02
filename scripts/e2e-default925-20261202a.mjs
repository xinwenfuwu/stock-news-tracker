/* ============================================================
 * e2e-default925-20261202a.mjs
 * 验证版本 20261202a：
 *  ①全球信息左栏（每日话题 / 统计分析）默认时间改为「隔夜窗口」= 上一交易日 15:00 → 当日 9:25；
 *  ②「刷新不出内容」不再无声：窗口内 0 条时给出数据源诊断条；
 *  ③诊断条「按数据源最新时刻重算」可一键对齐并真的取到数据；
 *  ④真实线上快照（2026-12-02）在隔夜窗口内确实有条目可展示；
 *  ⑤回归：15:00 换日口径 / 严格窗口过滤未被放宽，右侧每日快讯默认值未改动。
 * 用法：node scripts/e2e-default925-20261202a.mjs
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
const VER = '20261202a';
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

async function main() {
  console.log('0) 静态接线检查');
  const appTxt = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const cssTxt = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('每日话题默认值走隔夜窗口', /function resetDailyWin\(\) \{[\s\S]{0,400}overnightShiftedDefaults\(0\)/.test(appTxt));
  check('统计分析默认值走隔夜窗口', /function resetAnalysisWin\(\) \{[\s\S]{0,400}overnightShiftedDefaults\(0\)/.test(appTxt));
  check('诊断条与一键重算已接线', appTxt.includes('const htDiag = ref(') && appTxt.includes('function htUseLatestData()') && indexTxt.includes('ht-diag'));
  check('诊断条文案区分「数据源未覆盖」', appTxt.includes('比本窗口起点') && appTxt.includes('不是本页逻辑出错'));
  check('每日快讯（右栏）默认值未改动', /function resetBriefWin\(\) \{[\s\S]{0,220}HT\.defaultWindowStart\(\)/.test(appTxt));
  check('严格窗口过滤未被放宽', appTxt.includes('return dayFullyInside;') && appTxt.includes('if (HT.itemInWin)'));
  check('诊断条样式已加', cssTxt.includes('.ht-diag {') && cssTxt.includes('.ht-diag-text'));
  check('重置按钮文案改为 9:25', (indexTxt.match(/恢复默认：上一交易日 15:00 → 当日 9:25/g) || []).length >= 2);

  console.log('1) 线上快照在隔夜窗口内确有数据（真实网络）');
  const BASE = 'https://xinwenfuwu.github.io/stock-news-tracker/';
  let liveOk = false, liveNote = '';
  try {
    const r = await fetch(BASE + 'data/hot-topics/2026-12-02.json', { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (r.ok) {
      const j = await r.json();
      let inWin = 0, timed = 0, tot = 0;
      (j.sources || []).forEach(s => (s.items || []).forEach(it => {
        tot++;
        if (it.time) {
          timed++;
          if (it.time >= '2026-12-01 15:00' && it.time < '2026-12-02 09:25') inWin++;
        }
      }));
      liveOk = inWin > 0 && timed === tot;
      liveNote = `items=${tot} timed=${timed} inWindow=${inWin}`;
    } else { liveNote = 'HTTP ' + r.status; }
  } catch (e) { liveNote = 'ERR ' + e.message; }
  check('线上 12-02 快照在 12-01 15:00→12-02 09:25 内有条目', liveOk, liveNote);
  console.log('    ' + liveNote);

  console.log('2) 浏览器：默认时间 = 上一交易日 15:00 → 当日 9:25');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1700, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  // 拦掉外部行情/新闻源，避免本用例被网络抖动干扰；hot-topics 快照由本地桩接管
  await page.route(u => /(eastmoney\.com|proxy\.finance\.qq\.com|qt\.gtimg\.cn|ifzq\.gtimg\.cn|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|vip\.stock\.finance\.sina\.com\.cn)/.test(u.href), r => r.abort());

  // 场景 A：快照含窗口内条目（模拟线上 12-02 快照）
  let stubMode = 'has-window';
  await page.route('**/data/hot-topics/*.json', async r => {
    const u = r.request().url();
    if (u.includes('index.json') || u.includes('tx-boards.json') || u.includes('upcoming-events') || u.includes('celebrity-news')) {
      return r.fulfill({ status: 404, body: 'no' });
    }
    if (stubMode === 'has-window') {
      if (u.includes('2026-12-02.json')) {
        return r.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({
            date: '2026-12-02', generatedAt: '2026-12-02T01:33:15.577Z',
            sources: [
              { rank: 1, key: 'gelonghui', name: '格隆汇', color: '#e63525', items: [
                { text: '隔夜窗口内的新闻甲', time: '2026-12-02 09:10', url: 'https://example.com/a', cat: '财经' },
                { text: '隔夜窗口内的新闻乙', time: '2026-12-01 21:30', url: 'https://example.com/b', cat: '科技' }
              ] },
              { rank: 2, key: 'cls', name: '财联社', color: '#2563eb', items: [
                { text: '窗口外（12-01 上午）的新闻', time: '2026-12-01 10:00', url: '', cat: '财经' }
              ] }
            ]
          })
        });
      }
      return r.fulfill({ status: 404, body: 'no' });
    }
    // 场景 B：只存在「很旧」的条目（模拟抓取长期没更新，数据源最新远早于窗口）
    return r.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        date: '2026-12-02', generatedAt: '2026-12-02T01:33:15.577Z',
        sources: [{ rank: 1, key: 'gelonghui', name: '格隆汇', color: '#e63525', items: [
          { text: '很旧的新闻', time: '2026-11-20 10:00', url: '', cat: '财经' }
        ] }]
      })
    });
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async (pw) => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !!document.getElementById('app').__vue_app__, null, { timeout: 45000 });
  await page.evaluate(() => { window.proxy = () => document.getElementById('app').__vue_app__._container._vnode.component.proxy; });

  const win = await page.evaluate(() => {
    const pr = window.proxy();
    return { start: pr.dailyWinStart, end: pr.dailyWinEnd, aStart: pr.analysisWinStart, aEnd: pr.analysisWinEnd,
             text: pr.dailyWinText, day: pr.htWinDay };
  });
  check('每日话题默认结束时间为 09:25', /T09:25$/.test(win.end), win.end);
  check('每日话题默认开始时间为 15:00', /T15:00$/.test(win.start), win.start);
  check('统计分析默认结束时间为 09:25', /T09:25$/.test(win.aEnd), win.aEnd);
  check('统计分析默认开始时间为 15:00', /T15:00$/.test(win.aStart), win.aStart);
  check('默认窗口高亮「今天」', win.day === 0, String(win.day));
  check('时间栏文案随默认值更新', /09:25/.test(win.text) && /15:00/.test(win.text), win.text);

  console.log('3) 刷新出内容（窗口内 2 条，窗口外 1 条被剔除）');
  const resA = await page.evaluate(async () => {
    const pr = window.proxy();
    await pr.refreshDailyTopics();
    const list = pr.hotTopicsSources || [];
    let items = 0; const texts = [];
    list.forEach(s => (s.items || []).forEach(it => { items++; texts.push(it.text); }));
    return { items, texts, diag: JSON.parse(JSON.stringify(pr.htDiag)) };
  });
  check('刷新后有数据（2 条）', resA.items === 2, String(resA.items));
  check('窗口内新闻在列表中', resA.texts.join('|').includes('新闻甲') && resA.texts.join('|').includes('新闻乙'));
  check('窗口外新闻被剔除', !resA.texts.join('|').includes('窗口外'));
  check('有数据时诊断条不显示', resA.diag.show === false, JSON.stringify(resA.diag));

  console.log('4) 0 条时的诊断条与一键对齐');
  stubMode = 'old-only';
  const resB = await page.evaluate(async () => {
    const pr = window.proxy();
    await pr.refreshDailyTopics();
    return { diag: JSON.parse(JSON.stringify(pr.htDiag)), items: (pr.hotTopicsSources || []).reduce((n, s) => n + (s.items || []).length, 0) };
  });
  check('0 条时显示诊断条', resB.diag.show === true && resB.items === 0, JSON.stringify(resB));
  check('诊断条说明「数据源最新比窗口起点还早」', /比本窗口起点/.test(resB.diag.text), resB.diag.text);
  check('诊断条带「按数据源最新时刻重算」入口', resB.diag.canUseLatest === true);
  const domDiag = await page.evaluate(() => {
    const el = document.querySelector('.ht-diag');
    return el ? { text: el.innerText.replace(/\s+/g, ' '), hasBtn: !!el.querySelector('button') } : null;
  });
  check('诊断条已渲染到页面', !!domDiag && domDiag.hasBtn, JSON.stringify(domDiag));
  const resC = await page.evaluate(async () => {
    const pr = window.proxy();
    await pr.htUseLatestData();
    return { end: pr.dailyWinEnd, start: pr.dailyWinStart, diag: JSON.parse(JSON.stringify(pr.htDiag)),
             items: (pr.hotTopicsSources || []).reduce((n, s) => n + (s.items || []).length, 0) };
  });
  check('一键重算把结束时间对齐到数据源最新时刻', /T10:0[01]$/.test(resC.end), JSON.stringify(resC));
  check('一键重算后取到数据（≥1 条）', resC.items >= 1, String(resC.items));
  check('一键重算后诊断条消失', resC.diag.show === false, JSON.stringify(resC.diag));

  console.log('5) 回归：右侧每日快讯默认值仍为 15:00 换日口径');
  const brief = await page.evaluate(() => {
    const pr = window.proxy();
    pr.resetBriefWin();
    return { start: pr.briefWinStart, end: pr.briefWinEnd };
  });
  check('每日快讯开始时间仍为 15:00', /T15:00$/.test(brief.start), brief.start);
  check('每日快讯结束时间仍为 15:00', /T15:00$/.test(brief.end), brief.end);

  console.log('6) 无 JS 报错');
  check('页面无 JS 异常', errors.length === 0, errors.slice(0, 3).join(' | '));

  await browser.close();
  srv.close();
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail) process.exit(1);
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
