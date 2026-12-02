/* ============================================================
 * e2e-impact-target-20261202c.mjs
 * 验证 20261202c（用户本次明确授权的冻结算法变更）：
 *  ①影响对象新增：在影响天数前展示「🎯 影响对象」，如国常会→整个A股；
 *  ②影响天数改为长周期 1~250（国常会级别可达 180），语义=对影响对象涨跌持续交易日；
 *  ③本地量化纯函数：宏观政策>板块>区域，六因子仍保留供解释；
 *  ④大模型异步精修：配置 AI 后 3 并发调用、缓存到 D.inflImpactAi、失败静默回退；
 *  ⑤按影响天数降序仍可用；⑥无 JS 报错、版本戳统一。
 * 用法：node scripts/e2e-impact-target-20261202c.mjs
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
const VER = '20261202c';
const DAY = '2026-12-02';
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
  const cssTxt = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('app.js 含影响对象推理函数', ['function computeImpactTargetDetailed(', 'function impactTargetInfoOf(', 'async function inferOneImpactTarget(', 'async function scheduleInferImpactTargets('].every(k => appTxt.includes(k)));
  check('app.js 已挂 impactTarget/impactDays', appTxt.includes('x.impactTarget = _it.target;') && appTxt.includes('x.impactDays = _it.days;'));
  check('app.js 保留六因子明细（冻结回归）', appTxt.includes('x.impactDaysInfo = _id;') && appTxt.includes('function computeImpactDaysDetailed('));
  check('app.js 已暴露新函数', appTxt.includes('computeImpactTargetDetailed, computeImpactTarget, impactTargetInfoOf'));
  check('index.html 影响对象 chip 在影响天数前', indexTxt.indexOf('infl-impact-target') > 0 && indexTxt.indexOf('infl-impact-target') < indexTxt.indexOf('infl-impact-days'));
  check('index.html 口径说明含长周期', indexTxt.includes('影响对象（20261202c）') && indexTxt.includes('影响天数（20261202c，长周期）'));
  check('css 含影响对象样式', cssTxt.includes('.infl-impact-target'));

  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));

  if (fs.existsSync(VUE_LOCAL)) {
    await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  }
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn)/.test(u.href), r => r.abort());
  await page.route(u => {
    try { return /briefs-.+-\d{4}-\d{2}-\d{2}\.json/.test(new URL(u.href).pathname); }
    catch (e) { return false; }
  }, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ date: DAY, items: [] }) }));

  // 大模型桩：走真实 fetch 链路（闭包内的 callOpenAICompat 用 page.route 拦截），可切换成功/失败
  let aiStubMode = 'ok';
  let aiStubCalls = 0;
  await page.route('**/v1/chat/completions', r => {
    aiStubCalls++;
    if (aiStubMode === 'fail') return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"simulated"}' });
    return r.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: '{"target":"整个A股","days":180,"dir":"bull","reason":"国家级政策利好全市场"}' } }] })
    });
  });

  console.log('1) 进入系统并打开影响力事件');
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async (pw) => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !document.getElementById('auth-gate') && document.getElementById('app').__vue_app__, { timeout: 60000 });
  await page.locator('.nav-item', { hasText: '热门板块' }).click();
  await page.waitForSelector('.infl-main-list', { timeout: 30000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.computeImpactTargetDetailed === 'function';
  }, null, { timeout: 60000 });

  console.log('2) 本地量化纯函数：影响对象 + 长周期天数');
  const r = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const F = p.computeImpactTargetDetailed;
    const base = { bullConcepts: ['国产替代', '半导体'], bullIndustries: ['科技'], relatedStocks: ['A', 'B', 'C'], investorShare: '42', affectedPeople: 300000000, reportTime: '2026-12-02 01:02', cnImp: { dir: 'bull', detail: { reports: 4 } } };
    const mk = (o) => F(Object.assign({}, base, o));
    return {
      guochang: mk({ title: '国务院常务会议部署稳增长一揽子政策' }),
      federal: mk({ title: '美联储加息预期升温，美债收益率走高' }),
      ai: mk({ title: '工信部推动人工智能算力基础设施建设' }),
      robot: mk({ title: '人形机器人产业链加速量产' }),
      normal: mk({ title: '某公司发布三季度报告' })
    };
  });
  check('国常会 → 影响对象「整个A股」', r.guochang.target === '整个A股', r.guochang.target);
  check('国常会 → 长周期天数 ≥120', r.guochang.days >= 120, String(r.guochang.days));
  check('美联储 → 影响对象「美股/全球市场」', /全球市场|美股/.test(r.federal.target), r.federal.target);
  check('AI 政策 → 影响对象「AI/算力板块」', /AI|算力/.test(r.ai.target), r.ai.target);
  check('机器人 → 影响对象「机器人板块」', /机器人/.test(r.robot.target), r.robot.target);
  check('长周期天数均 ≤250 且 ≥1', [r.guochang, r.federal, r.ai, r.robot, r.normal].every(x => x.days >= 1 && x.days <= 250), JSON.stringify([r.guochang, r.federal, r.ai, r.robot, r.normal].map(x => x.days)));
  check('国常会天数 > 普通公司天数', r.guochang.days > r.normal.days, r.guochang.days + ' vs ' + r.normal.days);
  check('六因子得分仍保留可解释', typeof r.guochang.score === 'number' && r.guochang.score >= 0, String(r.guochang.score));

  console.log('3) 页面卡片：影响对象 chip + 长周期天数 + title 明细');
  const chips = await page.locator('.infl-main-list .infl-impact-target').allInnerTexts();
  check('事件卡片显示影响对象', chips.length > 0 && chips.every(s => /影响对象/.test(s)), JSON.stringify(chips.slice(0, 4)));
  const dayChips = await page.locator('.infl-main-list .infl-impact-days').allInnerTexts();
  check('事件卡片显示长周期影响天数', dayChips.length > 0 && dayChips.every(s => /影响天数\s*\d{1,3}\s*交易日/.test(s)), JSON.stringify(dayChips.slice(0, 4)));
  check('存在 >10 交易日的长周期条目', dayChips.some(s => Number((s.match(/影响天数\s*(\d{1,3})/) || [])[1]) > 10), JSON.stringify(dayChips.slice(0, 6)));
  const firstTitle = await page.locator('.infl-main-list .infl-impact-target').first().getAttribute('title');
  check('影响对象 title 含推理来源', firstTitle && (firstTitle.includes('本地量化') || firstTitle.includes('大模型')), (firstTitle || '').slice(0, 160));

  const sortBtn = page.locator('.infl-sort-btn', { hasText: '按影响天数' });
  check('排序按钮存在', await sortBtn.count() === 1);
  await sortBtn.click();
  await page.waitForTimeout(700);
  const nums = (await page.locator('.infl-main-list .infl-impact-days').allInnerTexts())
    .map(s => Number((s.match(/影响天数\s*(\d{1,3})/) || [])[1]));
  check('影响天数降序排列', nums.length > 1 && nums.every((n, i) => i === 0 || nums[i - 1] >= n), JSON.stringify(nums.slice(0, 8)));

  console.log('4) 大模型异步精修：桩返回影响对象/天数，缓存到 D.inflImpactAi');
  aiStubMode = 'ok';
  aiStubCalls = 0;
  const ai = await page.evaluate(async () => {
    const el = document.getElementById('app');
    const p = el.__vue_app__._container._vnode.component.proxy;
    // 注入 AI 配置（仅本测试内存生效）；闭包内的 callOpenAICompat 会发真实 fetch，由 page.route 桩接管
    p.D.settings.aiEndpoint = 'https://example.test/v1/chat/completions';
    p.D.settings.aiModel = 'deepseek-test';
    p.D.settings.aiKey = 'test-key';
    p.D.settings.aiProxy = '';
    if (!p.D.inflImpactAi) p.D.inflImpactAi = {};
    const ev = { id: 'ai-test-ev', title: '国务院常务会议部署稳增长政策' };
    const key = ev.id;
    const ok = await p.inferOneImpactTarget(ev);
    const cached = p.D.inflImpactAi[key];
    const info = p.impactTargetInfoOf(ev);
    return { ok, cached, info, key };
  });
  check('大模型桩被调用', aiStubCalls === 1, String(aiStubCalls));
  check('推理成功并缓存', ai.ok === true && !!ai.cached, JSON.stringify(ai.cached));
  check('缓存目标=整个A股 / 天数=180', ai.cached && ai.cached.target === '整个A股' && ai.cached.days === 180, JSON.stringify(ai.cached));
  check('缓存来源标记为 ai', ai.info && ai.info.source === 'ai' && ai.info.days === 180, JSON.stringify(ai.info));

  console.log('5) 大模型失败时静默回退本地');
  aiStubMode = 'fail';
  const fb = await page.evaluate(async () => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const ev = { id: 'ai-fail-ev', title: '国务院常务会议部署政策' };
    const ok = await p.inferOneImpactTarget(ev);
    const info = p.impactTargetInfoOf(ev);
    return { ok, info };
  });
  check('失败不抛错（返回 false）', fb.ok === false, String(fb.ok));
  check('失败时回退本地结果', fb.info && fb.info.source === 'local' && fb.info.target === '整个A股', JSON.stringify(fb.info));
  check('失败请求确实发出', aiStubCalls === 2, String(aiStubCalls));

  console.log('6) 回归与收尾');
  const reg = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return { aiVer: p.inflAiVersion(), evCount: p.inflEvents.length, hasOldDetail: p.inflEvents.every(e => !!e.impactDaysInfo) };
  });
  check('事件仍挂载六因子明细（回归）', reg.hasOldDetail === true);
  check('事件数量正常', reg.evCount > 0, String(reg.evCount));
  check('无未捕获 JS 异常', errors.length === 0, errors.slice(0, 2).join('; '));

  console.log('\n结果：' + pass + '/' + (pass + fail) + ' 通过' + (fail ? '，失败 ' + fail : '，全绿'));
  if (fail) process.exit(1);
}
main().catch(e => { console.error('[NG] ' + (e && e.stack || e)); process.exit(1); });
