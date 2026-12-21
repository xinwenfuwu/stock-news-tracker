/* ============================================================
 * e2e-shock-fundamental-20261221a.mjs
 * 验证 20261221a（用户本次明确要求）：冲击度重构为「对旧秩序/旧体系的根本性动摇程度」。
 *  1) 冲击度 shock = 根本性动摇（标题主体判定 + 现实印证 + 大模型深层精修）；
 *  2) 个股大涨/机构言论等表象封顶低分（截图"国民技术盘中大涨13% 机构看好"应降权）；
 *  3) 报道密度 density / 社会反应 reaction 拆为独立计分 + 独立排序项，不参与冲击度；
 *  4) 大模型精修（inferOneShock）缓存 D.inflShockAi，未配 Key 用本地规则兜底。
 *
 * 用法：node scripts/e2e-shock-fundamental-20261221a.mjs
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
const VER = '20261221a';
const ADMIN_PW = 'Admin@2026';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2'
};
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [NG] ' + name + (extra ? '  -> ' + String(extra).slice(0, 400) : '')); }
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

console.log('=== 20261221a 冲击度重构 E2E ===\n');

const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const storeSrc = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');
const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const authBoot = fs.readFileSync(path.join(ROOT, 'js', 'auth-boot.js'), 'utf8');
const cssSrc = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
const fetchSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'fetch-breaking-events.mjs'), 'utf8');
const manual = fs.readFileSync(path.join(ROOT, 'docs', '开发手册.md'), 'utf8');

console.log('1) 静态接线');
check('版本戳 index.html >= 16 处 ' + VER, (idxHtml.match(new RegExp(VER, 'g')) || []).length >= 16, 'n=' + (idxHtml.match(new RegExp(VER, 'g')) || []).length);
check('版本戳 auth-boot ASSET_V=' + VER, authBoot.includes("ASSET_V = '" + VER + "'"));
check('根本性词典 FUND_CORE_RE 存在', appSrc.includes('const FUND_CORE_RE =') && appSrc.includes('BSD猜想'));
check('现实印证词典 FUND_REALITY_RE 存在', appSrc.includes('const FUND_REALITY_RE ='));
check('个股炒作降权词典 FUND_STOCK_HYPE_RE 存在', appSrc.includes('const FUND_STOCK_HYPE_RE ='));
check('本地兜底根本性动摇函数存在', appSrc.includes('function localFundamentalShock(e)'));
check('大模型冲击度精修函数存在', appSrc.includes('async function inferOneShock(ev)'));
check('冲击度调度器存在', appSrc.includes('async function scheduleInferShock(list)'));
check('大模型一次调用输出 score + reason', appSrc.includes('"score":整数(0~100)') && appSrc.includes('"reason"'));
check('缓存字段 inflShockAi 写入 app', appSrc.includes('D.inflShockAi[key] ='));
check('缓存字段 inflShockAi 默认值 store', storeSrc.includes('inflShockAi: {}'));
check('computeShock = shockInfoOf().score（不再三相加）', /function computeShock\(e\) \{[\s\S]{0,80}return shockInfoOf\(e\)\.score/.test(appSrc));
check('computeDensity 独立函数存在', appSrc.includes('function computeDensity(e)'));
check('computeReaction 独立函数存在', appSrc.includes('function computeReaction(e)'));
check('sortFuture 有 density 分支', /k === 'density'[\s\S]{0,120}b\.density/.test(appSrc));
check('sortFuture 有 reaction 分支', /k === 'reaction'[\s\S]{0,120}b\.reaction/.test(appSrc));
check('setFutureSort 白名单含 density/reaction', /setFutureSort[\s\S]{0,220}k !== 'density' && k !== 'reaction'/.test(appSrc));
check('futureSortLabel 含报道密度/社会反应', appSrc.includes("return '报道密度'") && appSrc.includes("return '社会反应'"));
check('三处 forEach 挂 density/reaction', (appSrc.match(/e\.density = computeDensity\(e\); e\.reaction = computeReaction\(e\)/g) || []).length === 3);
check('loadFutureData 末尾触发 scheduleInferShock', /futureLastRefresh\.value[\s\S]{0,160}scheduleInferShock\(list\)/.test(appSrc));
check('排序按钮：按报道密度', idxHtml.includes("setFutureSort('density')") && idxHtml.includes('按报道密度'));
check('排序按钮：按社会反应', idxHtml.includes("setFutureSort('reaction')") && idxHtml.includes('按社会反应'));
check('卡片展示 📰报道密度 / 🌐社会反应', idxHtml.includes('📰报道密度') && idxHtml.includes('🌐社会反应'));
check('卡片冲击度 title 标注来源', idxHtml.includes('e.shockInfo.source') || idxHtml.includes('e.shockInfo && e.shockInfo.source'));
check('样式 infl-density/infl-reaction 存在', cssSrc.includes('.infl-density') && cssSrc.includes('.infl-reaction'));
check('抓取脚本 shockWeight(title,summary) 新签名', fetchSrc.includes('function shockWeight(title, summary)'));
check('抓取脚本调用点已改', (fetchSrc.match(/shockWeight\(it\.title, it\.summary\)/g) || []).length === 2);
check('抓取脚本个股表象封顶', /if \(hype && !titleHit\) w = Math\.min\(w, 8\)/.test(fetchSrc));
check('开发手册记录 20261221a 口径', manual.includes('20261221a 重构') && manual.includes('根本性动摇'));
check('纯函数已暴露供验证', appSrc.includes('localFundamentalShock, shockInfoOf, computeDensity, computeReaction'));

console.log('\n2) 浏览器：本地规则兜底（未配 Key）+ 纯函数打分（截图那条降权）');
(async () => {
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn|sina|10jqka|gelonghui|toutiao|sthome|baidu)/i.test(u.href), r => r.abort());
  await page.route(u => u.href.startsWith('https://api.github.com/'), r => r.fulfill(json({ login: 'tester' })));

  const proxyReady = () => page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.localFundamentalShock === 'function';
  }, null, { timeout: 60000 });

  await page.goto('http://127.0.0.1:' + port + '/index.html#hot', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1200);
  await page.evaluate(async pw => {
    if (window.Auth && window.AuthUI) { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }
  }, ADMIN_PW);
  await proxyReady();
  await page.waitForTimeout(2500);

  // 纯函数打分验证（本地规则，未配 Key）
  const scoreResult = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const f = p.localFundamentalShock;
    const shock = p.computeShock;
    const density = p.computeDensity;
    const reaction = p.computeReaction;
    // 截图那条：个股大涨 + 机构看好，摘要蹭"微软抗量子迁移"
    const shallow = f({ title: '国民技术盘中大涨13% 机构看好2027年行业景气改善', summary: '国民技术今早高见7.08港元，大涨12.74%。12月19日，微软正式宣布将关键产品及服务的抗量子迁移。' });
    // 真正动摇根本：量子破解密码体系（标题主体 + 现实印证）
    const deep = f({ title: '量子计算机首次破解RSA加密体系 后量子密码迁移全面启动', summary: '研究团队宣布实测攻破现有公钥加密，NIST 紧急发布新标准。' });
    // 重大科学突破
    const science = f({ title: 'OpenAI 宣布证明BSD猜想 千禧年数学难题迎重大突破', summary: '困扰数学界超60年的难题被首次证明。' });
    // 仅摘要蹭词
    const summaryOnly = f({ title: '某科技公司发布季度财报', summary: '公司在抗量子密码与量子安全领域持续布局。' });
    return {
      shallow: shallow.score, shallowHype: shallow.hype, shallowWhy: shallow.why,
      deep: deep.score, deepReality: deep.reality, deepWhy: deep.why,
      science: science.score,
      summaryOnly: summaryOnly.score, summaryOnlyHit: summaryOnly.summaryOnlyHit,
      shockShallow: shock({ title: '国民技术盘中大涨13% 机构看好2027年行业景气改善', summary: '12月19日微软宣布抗量子迁移' }),
      densityFn: typeof density, reactionFn: typeof reaction,
      densityVal: density({ title: 'x' }), reactionVal: reaction({ title: 'x' })
    };
  });
  check('截图那条个股/机构表象被封顶（≤16）', scoreResult.shallow <= 16, JSON.stringify({ score: scoreResult.shallow, hype: scoreResult.shallowHype }));
  check('截图那条识别为个股炒作信号', scoreResult.shallowHype === true);
  check('量子破解密码体系为高分（≥80）', scoreResult.deep >= 80, 'score=' + scoreResult.deep);
  check('量子破解新闻带现实印证', scoreResult.deepReality === true);
  check('重大科学突破为高分（≥60）', scoreResult.science >= 60, 'score=' + scoreResult.science);
  check('仅摘要蹭词降档（≤30）', scoreResult.summaryOnly <= 30, 'score=' + scoreResult.summaryOnly);
  check('仅摘要蹭词被识别为 summaryOnlyHit', scoreResult.summaryOnlyHit === true);
  check('computeShock 与本地根本性分一致（截图那条低）', scoreResult.shockShallow <= 16, 'shock=' + scoreResult.shockShallow);
  check('density/reaction 为独立函数', scoreResult.densityFn === 'function' && scoreResult.reactionFn === 'function');

  // 排序按钮切换验证
  const sortResult = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.setFutureSort('density');
    const d = p.futureSortBy;
    p.setFutureSort('reaction');
    const r = p.futureSortBy;
    p.setFutureSort('surge');
    const s = p.futureSortBy;
    return { d, r, s, labelDensity: p.futureSortLabel() };
  });
  check('setFutureSort(density) 生效', sortResult.d === 'density', 'got=' + sortResult.d);
  check('setFutureSort(reaction) 生效', sortResult.r === 'reaction', 'got=' + sortResult.r);
  check('setFutureSort(surge) 仍生效', sortResult.s === 'surge', 'got=' + sortResult.s);
  check('未知排序键回退 investors', await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.setFutureSort('bogus'); return p.futureSortBy === 'investors';
  }));

  // 大模型精修：mock AI 接口，验证 inferOneShock 写入缓存
  let aiCalls = 0;
  await page.route(/ai-proxy|bigmodel|openai|chat\/completions|mock-ai/i, r => {
    aiCalls++;
    r.fulfill(json({ choices: [{ message: { content: '{"score":93,"reason":"量子破解密码体系动摇根基"}' } }] }));
  });
  // 通过 proxy 设置 AI 配置（字段与 aiConfigured 判定一致：aiEndpoint/aiModel/aiKey）
  await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.aiEndpoint = 'https://mock-ai.local/v1/chat/completions';
    p.aiModel = 'mock-model';
    p.aiKey = 'sk-e2e';
    if (typeof p.saveSettings === 'function') p.saveSettings();
  });
  await page.waitForTimeout(300);
  const aiResult = await page.evaluate(async () => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const ev = { id: 'e2e-shock-1', title: '量子计算机首次破解RSA加密体系', summary: '实测攻破现有公钥加密' };
    const before = (p.D.inflShockAi || {})['e2e-shock-1'];
    const ok = await p.inferOneShock(ev);
    const after = (p.D.inflShockAi || {})['e2e-shock-1'];
    return { ok, before: !!before, after: after ? after.score : null, version: p.shockAiVersion() };
  });
  check('大模型精修调用成功', aiResult.ok === true, JSON.stringify(aiResult));
  check('大模型结果写入 D.inflShockAi', aiResult.after === 93, 'after=' + aiResult.after);
  check('shockAiVersion 递增', aiResult.version >= 1, 'ver=' + aiResult.version);

  check('页面无 JS 错误', errors.length === 0, errors.join(' | '));
  await browser.close();
  srv.close();

  console.log('\n=== 结果 ===');
  console.log('PASS=' + pass + ' FAIL=' + fail);
  console.log(fail === 0 ? 'ALL GREEN' : 'HAS FAILURES');
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('E2E ERR', e); process.exit(1); });
