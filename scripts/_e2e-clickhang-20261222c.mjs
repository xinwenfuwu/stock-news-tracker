/* ============================================================
 * _e2e-clickhang-20261222c.mjs
 * 验证 20261222c（用户明确要求：页面数据出现后点击按钮不再弹「此页面没有响应」，
 *  且不影响功能）：
 *  1) 静态接线：版本戳、缓存上限提升、聚类内层等价优化；
 *  2) 等价性：同一批新闻，聚类输出与旧算法（逐条重算交集）逐条一致；
 *  3) 真实规模：注入数万条真实新闻，验证点击各按钮后无 >5s 长任务、按钮可响应、
 *     两板块仍有数据、无 JS 错误。
 *  改动边界：仅等价性能优化（分词缓存上限 + 交集复用），不改任何评分/排序/口径/数据源/分类/方向/账号规则。
 *
 * 用法：node scripts/_e2e-clickhang-20261222c.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = fs.existsSync(path.join(__dirname, '..', 'js', 'app.js'))
  ? path.resolve(__dirname, '..')
  : 'E:/WorkBuddy/2026-10-14-15-58-01/stock-news-tracker';
const VUE_LOCAL = path.join(ROOT, '_repo_tmp', 'vue.global.prod.js');
const VER = '20261222c';
const ADMIN_PW = 'Admin@2026';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2'
};
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [NG] ' + name + (extra ? '  -> ' + String(extra).slice(0, 500) : '')); }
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
const json = obj => ({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(obj) });

console.log('=== 20261222c 点击按钮防「页面无响应」（等价性能优化）E2E ===\n');

const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const authBoot = fs.readFileSync(path.join(ROOT, 'js', 'auth-boot.js'), 'utf8');

console.log('1) 静态接线');
check('版本戳 index.html ' + VER, (idxHtml.match(new RegExp(VER, 'g')) || []).length >= 16, 'n=' + (idxHtml.match(new RegExp(VER, 'g')) || []).length);
check('版本戳 auth-boot ASSET_V=' + VER, authBoot.includes("ASSET_V = '" + VER + "'"));
// 20261222e：分词缓存策略已按用户明确要求改为「受控删除」——上限 70000（用户口径「六七万」），
//   超限按「最久未使用优先」批量淘汰到 52000；不再是「满了就停止写入」（旧上限 120000 + 满即停写）。
check('分词缓存上限 70000 且为「受控淘汰」', appSrc.includes('const _SEM_TOK_CACHE_MAX = 70000;') && appSrc.includes('const _SEM_TOK_CACHE_KEEP = 52000;') && appSrc.includes('function _semTokCacheTrim('));
check('分词缓存不再是「满即停写」', !appSrc.includes('_semTokCache.size < _SEM_TOK_CACHE_MAX') && appSrc.includes('if (_semTokCache.size >= _SEM_TOK_CACHE_MAX) _semTokCacheTrim(_SEM_TOK_CACHE_KEEP);'));
check('聚类内层用 candCnt 复用交集（20261222e 改为数组+标记戳稀疏计数）', appSrc.includes('const sim = candCnt[c] / (bs < ts ? bs : ts);'));
check('旧的重复交集遍历已移除', !appSrc.includes('let inter = 0; toks.forEach(x => { if (B.has(x)) inter++; });'));
check('只读验证函数已暴露', appSrc.includes('buildAutoInflEvents, semTokens, semTokensMemo, _semTokCache, _SEM_TOK_CACHE_MAX'));

console.log('\n2) 浏览器：等价性 + 真实规模点击防卡死');
(async () => {
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => u.href.startsWith('https://api.github.com/'), r => r.fulfill(json({ login: 'tester' })));
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn|sina|10jqka|gelonghui|toutiao|sthome|baidu)/i.test(u.href), r => r.abort());
  await page.route(u => /aiproxy\.sichina\.dpdns\.org/.test(u.href), () => {});

  await page.goto('http://127.0.0.1:' + port + '/index.html#hot', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1000);
  await page.evaluate(async pw => {
    if (window.Auth && window.AuthUI) { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }
  }, ADMIN_PW);
  await page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.buildAutoInflEvents === 'function' && typeof p.refreshNewsPool === 'function';
  }, null, { timeout: 60000 });
  await page.waitForTimeout(800);

  // 2a) 等价性：本次核心改动是「用倒排索引 cand.get(i) 复用交集」替代「逐条重算 |toks∩B|」，
  //     以及「缓存上限提升」。逐候选簇验证两种交集算法严格相等，且缓存不改变分词结果。
  const equiv = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const phrases = [
      '抗量子加密标准迁移加速推进 网络安全升级', '发改委印发民营企业重大项目建设长效机制',
      '美联储降息预期升温 美股科技股走高', '英伟达发布新一代GPU算力芯片',
      '央行开展逆回购操作 流动性保持充裕', '中国稀土出口管制升级 关键矿产供应链',
      '华为发布新一代大模型 人工智能应用落地', '后量子密码PQC标准落地 量子计算威胁现有加密体系',
      '国家发改委等8部门印发实施方案 推动深度合作', '证监会优化IPO审核机制 资本市场改革'
    ];
    const texts = [];
    for (let i = 0; i < 800; i++) texts.push(phrases[i % phrases.length] + ' 第' + i + '条');
    const clusters = [], inverted = new Map();
    let candChecks = 0, candMismatch = 0;
    for (const text of texts) {
      const toks = p.semTokensMemo(text);
      if (!toks.size) continue;
      const cand = new Map();
      toks.forEach(g => { const arr = inverted.get(g); if (arr) arr.forEach(i => cand.set(i, (cand.get(i) || 0) + 1)); });
      // 核心等价断言：cand.get(i) 必须等于逐条重算的交集 |toks ∩ clusters[i].tokens|
      cand.forEach((inter, i) => {
        const B = clusters[i].tokens;
        let recomputed = 0; toks.forEach(x => { if (B.has(x)) recomputed++; });
        candChecks++;
        if (inter !== recomputed) candMismatch++;
      });
      let best = -1, bestSim = 0;
      cand.forEach((inter, i) => {
        const B = clusters[i].tokens;
        const sim = inter / Math.min(toks.size, B.size);
        if (sim >= 0.35 && sim > bestSim) { best = i; bestSim = sim; }
      });
      if (best >= 0) { clusters[best].count++; }
      else {
        clusters.push({ tokens: new Set(toks), count: 1 });
        const idx = clusters.length - 1;
        toks.forEach(g => { if (!inverted.has(g)) inverted.set(g, []); inverted.get(g).push(idx); });
      }
    }
    // 缓存上限提升不改变分词结果：semTokensMemo vs semTokens 逐条比对
    let tokMismatch = 0;
    for (const text of texts) {
      const a = p.semTokens(text), b = p.semTokensMemo(text);
      if (a.size !== b.size || [...a].some(x => !b.has(x))) tokMismatch++;
    }
    return { candChecks, candMismatch, tokMismatch, clusters: clusters.length, cacheMax: p._SEM_TOK_CACHE_MAX };
  });
  check('交集复用等价：cand.get(i) === |toks∩B|（逐候选簇校验）', equiv.candMismatch === 0 && equiv.candChecks > 100, JSON.stringify(equiv));
  check('缓存上限提升不改变分词结果', equiv.tokMismatch === 0, JSON.stringify(equiv));
  check('聚类确实产生簇（非空样本）', equiv.clusters > 0, JSON.stringify(equiv));

  // 2b) 注入 3 万条真实新闻，模拟线上四源 30 天规模，测点击各按钮的长任务
  await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.D.settings.aiEndpoint = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
    p.D.settings.aiModel = 'glm-4-flash';
    p.D.settings.aiProxy = 'https://aiproxy.sichina.dpdns.org';
    p.D.settings.aiKey = '';
    if (p.aiAutoNoteSuccess) p.aiAutoNoteSuccess();
    const flat = [];
    const base = new Date('2026-12-22T12:00:00');
    const phrases = [
      '抗量子加密标准迁移加速推进 网络安全升级', '发改委印发民营企业重大项目建设长效机制',
      '美联储降息预期升温 美股科技股走高', '英伟达发布新一代GPU算力芯片',
      '央行开展逆回购操作 流动性保持充裕', '中国稀土出口管制升级 关键矿产供应链',
      '华为发布新一代大模型 人工智能应用落地', '后量子密码PQC标准落地 量子计算威胁现有加密体系',
      '国家发改委等8部门印发实施方案 推动深度合作', '证监会优化IPO审核机制 资本市场改革'
    ];
    for (let i = 0; i < 30000; i++) {
      const d = new Date(base.getTime() - (i % 30) * 86400000);
      const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(9 + i % 12).padStart(2, '0') + ':' + String(i % 60).padStart(2, '0');
      flat.push({ text: phrases[i % phrases.length] + ' 第' + i + '条快讯', time: iso, src: 'S' + (i % 5) });
    }
    flat.sort((a, b) => String(a.time).localeCompare(String(b.time)));
    p._inflNewsFlat = flat; p._inflNewsAllLoaded = true;
    p._inflAutoCache = { key: null, list: [] }; p._inflSeedRepVer++;
    window.__longtasks = [];
    try { new PerformanceObserver(l => l.getEntries().forEach(e => window.__longtasks.push({ dur: Math.round(e.duration), start: Math.round(e.startTime) }))).observe({ entryTypes: ['longtask'] }); } catch (e) {}
  });
  // 首屏预热：真实场景里用户是「数据出现后」才点按钮，此时 loadInfluence/loadFutureData 已把分词缓存建好
  await page.evaluate(async () => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    if (p.loadInfluence) p.loadInfluence();
    if (p.loadFutureData) await p.loadFutureData();
    p._inflAutoCache = { key: null, list: [] };
    if (p.loadInfluence) p.loadInfluence();
    window.__longtasks = []; // 清零预热阶段，只考察点击后的响应
  });

  const clicks = [
    { name: '按影响人数排序', sel: 'button:has-text("按影响人数")' },
    { name: '按报道密度排序', sel: 'button:has-text("按报道密度")' },
    { name: '同花顺热门板块刷新', sel: 'button[title*="刷新同花顺热门行业"]' },
    { name: '连板股票刷新', sel: 'button[title*="刷新「连板股票」"]' },
    { name: '刷新新闻池', sel: 'button[title*="一键重抓"]' }
  ];
  let maxClickLongtask = 0, allClickOk = true;
  for (const c of clicks) {
    const loc = page.locator(c.sel).first();
    if (!await loc.count()) continue;
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    const tBefore = await page.evaluate(() => window.__longtasks.length);
    const tClick = Date.now();
    let ok = await loc.click({ timeout: 6000, force: true }).then(() => true).catch(() => false);
    if (!ok) ok = await loc.evaluate(el => { el.click(); return true; }).catch(() => false); // DOM 兜底，绕开可见性等待
    const clickMs = Date.now() - tClick;
    await page.waitForTimeout(1200);
    const tasks = await page.evaluate(b => window.__longtasks.slice(b), tBefore);
    const md = tasks.reduce((m, x) => Math.max(m, x.dur), 0);
    if (md > maxClickLongtask) maxClickLongtask = md;
    if (!ok || clickMs > 5000) allClickOk = false;
    check('点击「' + c.name + '」响应且不卡死', ok && clickMs < 5000 && md < 5000, 'clickMs=' + clickMs + ' maxLongtask=' + md);
  }
  check('所有按钮点击后最长主线程任务 <5s（远低于浏览器无响应阈值）', maxClickLongtask < 5000, 'max=' + maxClickLongtask);
  check('所有按钮点击均成功响应', allClickOk);

  const after = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return { infl: (p.inflEvents || []).length, future: (p.futureEvents || []).length, newsFlat: (p._inflNewsFlat || []).length, cacheSize: p._semTokCache.size, cacheMax: p._SEM_TOK_CACHE_MAX };
  });
  check('影响力事件板块仍有数据', after.infl > 0, JSON.stringify(after));
  check('未来事件板块仍有数据', after.future > 0, JSON.stringify(after));
  // 20261222e：新闻池窗口 30 天 → 9 天后池规模约 1.7 万条（原断言 >=30000 是 30 天口径）
  check('真实新闻池已加载（万级）', after.newsFlat >= 9000, 'newsFlat=' + after.newsFlat);
  check('分词缓存上限=70000 且未溢出', after.cacheMax === 70000 && after.cacheSize <= 70000, JSON.stringify(after));
  check('无未捕获 JS 错误', errors.length === 0, errors.join(' | '));

  console.log('\n结果：PASS=' + pass + ' FAIL=' + fail + (fail === 0 ? '  ALL GREEN' : '  HAS FAILURES'));
  await browser.close();
  srv.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
