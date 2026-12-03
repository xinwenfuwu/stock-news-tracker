/* ============================================================
 * e2e-daily-live-20261203a.mjs
 * 验证版本 20261203a：每日话题按时间窗实时补抓，解决服务端快照节流造成的整段空白。
 *  ①静态接线：版本戳、实时补抓函数、严格窗口过滤未放宽；
 *  ②真实网络探针：目标隔夜窗口内确实存在大量新闻（证明「没有新闻」是假象）；
 *  ③浏览器：快照只有窗口外旧条目时，实时源补齐窗口内新闻，窗口外一律剔除；
 *  ④同一条新闻快照与实时重复时只计一次；⑤诊断条在有数据时消失；
 *  ⑥无 JS 异常。
 * 用法：node scripts/e2e-daily-live-20261203a.mjs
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
const VER = '20261203a';
const W0 = '2026-12-02 15:00';
const W1 = '2026-12-03 09:25';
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
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('实时补抓函数已实现', appTxt.includes('async function fetchDailyLiveForWindow(wStartMs, wEndMs)'));
  check('每日话题刷新调用实时补抓', /async function refreshDailyTopics\(\)[\s\S]{0,4000}await fetchDailyLiveForWindow\(wStartMs, wEndMs\)/.test(appTxt));
  check('实时补抓已暴露给 E2E', appTxt.includes('refreshDailyTopics, resetDailyWin, fetchDailyLiveForWindow'));
  check('严格窗口过滤未被放宽', appTxt.includes('return dayFullyInside;') && appTxt.includes('if (HT.itemInWin)'));
  check('实时条目同样经过 itemInWin 精筛', /if \(HT && HT\.itemInWin && !HT\.itemInWin\(it, win\)\) return;/.test(appTxt));
  check('实时补抓不改动打分/预测', appTxt.includes('不改变任何时间过滤、打分、筛选、预测口径'));

  console.log('1) 真实网络探针：隔夜窗口内确实存在新闻');
  let probe = { ok: false, note: '' };
  try {
    const u = 'https://news.10jqka.com.cn/tapp/news/push/stock/?page=1&tag=&track=website&pagesize=200';
    const r = await fetch(u, {
      signal: AbortSignal.timeout(25000),
      headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://news.10jqka.com.cn/realtimenews.html' }
    });
    const j = await r.json();
    const list = (j && j.data && j.data.list) || [];
    const t0 = Date.parse(W0.replace(' ', 'T') + '+08:00');
    const t1 = Date.parse(W1.replace(' ', 'T') + '+08:00');
    const n = list.filter(x => { const t = Number(x.ctime) * 1000; return t >= t0 && t < t1; }).length;
    probe = { ok: r.ok && n > 0, note: `HTTP ${r.status} page1=${list.length} inWindow=${n}` };
  } catch (e) { probe.note = 'ERR ' + e.message; }
  check('同花顺实时接口在 ' + W0 + '→' + W1 + ' 有新闻', probe.ok, probe.note);
  console.log('    ' + probe.note);

  console.log('2) 浏览器：快照只有窗口外旧条目，实时源补齐窗口内新闻');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1700, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  // 拦掉全部真实外部新闻/行情接口，保证测试确定性；快照用桩接管
  await page.route(u => /(eastmoney\.com|proxy\.finance\.qq\.com|qt\.gtimg\.cn|ifzq\.gtimg\.cn|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|gelonghui\.com|vip\.stock\.finance\.sina\.com\.cn)/.test(u.href), r => r.abort());
  await page.route('**/data/hot-topics/*.json', async r => {
    const u = r.request().url();
    if (u.includes('index.json') || u.includes('tx-boards.json') || u.includes('upcoming-events') || u.includes('celebrity-news')) {
      return r.fulfill({ status: 404, body: 'no' });
    }
    // 快照最新只到 12-02 13:40，全部落在窗口外；t1 与实时源重复，用于验证去重
    if (!u.includes('2026-12-02.json')) return r.fulfill({ status: 404, body: 'no' });
    return r.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        date: '2026-12-02', generatedAt: '2026-12-02T05:40:50.270Z',
        sources: [{ rank: 3, key: 'ths', name: '同花顺', color: '#0a7d3e', items: [
          { id: 't1', text: '隔夜新闻-同花顺', time: W0.slice(0, 10) + ' 20:10', url: '', cat: '财经' },
          { id: 'old', text: '很旧的新闻', time: '2026-12-02 13:40', url: '', cat: '财经' }
        ] }]
      })
    });
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async (pw) => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !!document.getElementById('app').__vue_app__, null, { timeout: 45000 });
  await page.evaluate(() => { window.proxy = () => document.getElementById('app').__vue_app__._container._vnode.component.proxy; });

  // 注入确定性实时桩（3 个源，各含窗口内/外条目）
  await page.evaluate(() => {
    const S = StockAPI;
    S.fetchThsLiveBriefs = async () => [
      { id: 't1', text: '隔夜新闻-同花顺', time: '2026-12-02 20:10', url: 'https://example.com/t1', cat: '财经' },
      { id: 't-late', text: '窗口外-太晚', time: '2026-12-03 10:30', url: '', cat: '财经' },
      { id: 't-early', text: '窗口外-太早', time: '2026-12-02 12:00', url: '', cat: '财经' }
    ];
    S.fetchEmLiveBriefs = async () => [
      { id: 'e1', text: '隔夜新闻-东财', time: '2026-12-02 18:00', url: '', cat: '财经' }
    ];
    S.fetchGelonghuiLiveBriefsDirect = async () => [
      { id: 'g1', text: '隔夜新闻-格隆汇', time: '2026-12-03 08:40', url: '', cat: '财经' }
    ];
  });

  const res = await page.evaluate(async (w) => {
    const pr = window.proxy();
    pr.dailyWinStart = w[0];
    pr.dailyWinEnd = w[1];
    await pr.refreshDailyTopics();
    const list = pr.hotTopicsSources || [];
    const texts = [];
    const byKey = {};
    list.forEach(s => {
      const arr = (s.items || []).map(it => ({ text: it.text, time: it.time, id: it.id }));
      byKey[s.key] = arr;
      arr.forEach(it => texts.push(it.text));
    });
    return { total: texts.length, texts, byKey, diag: JSON.parse(JSON.stringify(pr.htDiag)), updated: pr.hotTopicsUpdated };
  }, ['2026-12-02T15:00', '2026-12-03T09:25']);

  check('快照旧闻被排除、实时新闻已补齐（3 条）', res.total === 3, JSON.stringify({ total: res.total, texts: res.texts }));
  check('同花顺窗口内新闻在列表中', res.texts.includes('隔夜新闻-同花顺'));
  check('东方财富窗口内新闻在列表中', res.texts.includes('隔夜新闻-东财'));
  check('格隆汇窗口内新闻在列表中', res.texts.includes('隔夜新闻-格隆汇'));
  check('窗口外（太晚/太早）新闻被剔除', !res.texts.includes('窗口外-太晚') && !res.texts.includes('窗口外-太早') && !res.texts.includes('很旧的新闻'));
  check('同一条新闻快照与实时重复只计一次', (res.byKey.ths || []).filter(x => x.id === 't1').length === 1, JSON.stringify(res.byKey.ths));
  check('有数据时诊断条不显示', res.diag.show === false, JSON.stringify(res.diag));
  check('更新时间提示含实时补抓数', /实时补抓\s*2\s*条/.test(res.updated || ''), res.updated);

  console.log('3) 直接验证 fetchDailyLiveForWindow 的窗口裁剪');
  const direct = await page.evaluate(async () => {
    const pr = window.proxy();
    const groups = await pr.fetchDailyLiveForWindow(
      Date.parse('2026-12-02T15:00:00+08:00'), Date.parse('2026-12-03T09:25:00+08:00'));
    const out = [];
    groups.forEach(g => g.items.forEach(it => out.push({ key: g.key, text: it.text, time: it.time })));
    return out;
  });
  check('实时补抓函数只返回窗口内条目', direct.length === 3 && direct.every(x => x.time >= W0 && x.time < W1), JSON.stringify(direct));

  console.log('4) 无 JS 报错');
  check('页面无 JS 异常', errors.length === 0, errors.slice(0, 3).join(' | '));

  await browser.close();
  srv.close();
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail) process.exit(1);
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
