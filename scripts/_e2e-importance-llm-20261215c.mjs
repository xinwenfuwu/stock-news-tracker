/* ============================================================
 * e2e-importance-llm-20261215c.mjs
 * 验证 20261215c（用户本次明确要求，四项决策）：
 *  1) 重要程度 = 新闻对全国的重要程度，由大模型判断（个股专属很低 / 行业头部或全国性事件高）；
 *  2) 行业头部判定也由大模型输出（一次调用同时给 importance + isStockOnly + isLeader）；
 *  3) 影响天数 = 大模型优先 + 本地兜底，但不再显示误导性的 A/B/C 等级徽章；
 *  4) 个股新闻影响人数/股民数一起降权（不套整个概念板块基数）。
 *
 * 用法：node scripts/e2e-importance-llm-20261215c.mjs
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
const VER = '20261215c';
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

console.log('=== 20261215c 重要程度/影响人数/影响天数 E2E ===\n');

const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const storeSrc = fs.readFileSync(path.join(ROOT, 'js', 'store.js'), 'utf8');
const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const authBoot = fs.readFileSync(path.join(ROOT, 'js', 'auth-boot.js'), 'utf8');
const manual = fs.readFileSync(path.join(ROOT, 'docs', '开发手册.md'), 'utf8');

console.log('1) 静态接线');
check('版本戳 index.html >= 16 处 20261215c', (idxHtml.match(/20261215c/g) || []).length >= 16, 'n=' + (idxHtml.match(/20261215c/g) || []).length);
check('版本戳 auth-boot ASSET_V=20261215c', authBoot.includes("ASSET_V = '20261215c'"));
check('本地兜底全国重要程度函数存在', appSrc.includes('function localNationalImportance(e)'));
check('大模型重要程度精修函数存在', appSrc.includes('async function inferOneNatImportance(ev)'));
check('重要程度调度器存在', appSrc.includes('async function scheduleInferNatImportance(list)'));
check('一次调用同时输出 importance/isStockOnly/isLeader',
  appSrc.includes('"importance":整数(0~100)') && appSrc.includes('"isStockOnly"') && appSrc.includes('"isLeader"'));
check('缓存字段 inflNatImpAi 写入 app', appSrc.includes('D.inflNatImpAi[key] ='));
check('缓存字段 inflNatImpAi 默认值 store', storeSrc.includes('inflNatImpAi: {}'));
check('影响力事件排序按 natImp.score', /by === 'cnimp'[\s\S]{0,160}b\.natImp && b\.natImp\.score/.test(appSrc));
check('未来事件排序仍按 cnImp（对中国，冻结口径不动）', /function sortFuture[\s\S]{0,900}k === 'cnimp'[\s\S]{0,160}b\.cnImp && b\.cnImp\.score/.test(appSrc));
check('个股新闻降权函数存在', appSrc.includes('function isIndividualStockNews(e)'));
check('个股降权在 resolveInfluence 中应用', /if \(isIndividualStockNews\(e\)\) \{\s*S = INDIV_STOCK_S; A = INDIV_STOCK_A/.test(appSrc));
check('个股量级常量 8万/80万', appSrc.includes('INDIV_STOCK_S = 80000') && appSrc.includes('INDIV_STOCK_A = 800000'));
check('卡片重要程度显示 natImp', /重要程度 <b>\{\{ e\.natImp \? e\.natImp\.score/.test(idxHtml));
check('卡片不再显示 A/B/C 等级徽章', !idxHtml.includes('infl-days-level'));
check('卡片重要程度提示写明大模型/个股低', /重要程度（对全国，满分100）/.test(idxHtml) && /e\.natImp\.why/.test(idxHtml));
check('说明文案含个股专属新闻很低', idxHtml.includes('普通个股新闻') && idxHtml.includes('重要程度很低'));
check('开发手册记录 20261215c 口径', manual.includes('9.1 重要程度（20261215c 口径）') && manual.includes('9.2 个股新闻影响人数降权'));
check('纯函数已暴露供验证', appSrc.includes('localNationalImportance, natImportanceInfoOf') && appSrc.includes('isIndividualStockNews,'));

console.log('\n2) 浏览器：本地规则兜底（未配 Key）+ 个股降权 + 未来事件"对中国"不动 + 无等级徽章');
(async () => {
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn)/.test(u.href), r => r.abort());
  await page.route(u => u.href.startsWith('https://api.github.com/'), r => r.fulfill(json({ login: 'tester' })));

  const proxyReady = () => page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.isIndividualStockNews === 'function';
  }, null, { timeout: 60000 });

  await page.goto('http://127.0.0.1:' + port + '/index.html#hot', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1200);
  await page.evaluate(async pw => {
    if (window.Auth && window.AuthUI) { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }
  }, ADMIN_PW);
  await proxyReady();
  await page.evaluate(() => { location.hash = '#hot'; });
  await page.waitForTimeout(2500);

  const getProxy = () => page.evaluate(() => {
    const el = document.getElementById('app');
    return !!el && !!el.__vue_app__;
  });
  check('Vue 应用已挂载', await getProxy());

  // 纯函数验证（本地规则兜底）—— 通过 proxy 调用暴露的只读函数
  const pure = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const individual = p.isIndividualStockNews({
      title: '格隆汇12月15日｜安乃达公告 公司于2026年12月15日召开第四届董事会第二十次会议，审议通过了《关于使用闲置募集资金理财的议案》',
      summary: '同意公司及子公司使用闲置募集资金委托理财，额度为人民币6亿元', concept: 'bank'
    });
    const macro = p.isIndividualStockNews({
      title: '国务院常务会议部署加快算力基础设施建设', summary: '会议审议通过相关政策', concept: 'compute'
    });
    const leader = p.isIndividualStockNews({
      title: '宁德时代公告：拟投资建设电池基地', summary: '行业头部公司重大投资', concept: 'nev'
    });
    const indivImp = p.localNationalImportance({
      title: '格隆汇12月15日｜安乃达公告 召开董事会审议使用闲置募集资金理财', summary: '使用闲置募集资金理财', concept: 'bank'
    });
    const macroImp = p.localNationalImportance({ title: '国务院常务会议部署加快算力基础设施建设', summary: '政策落地', concept: 'compute' });
    const leaderImp = p.localNationalImportance({ title: '宁德时代公告：拟投资建设电池基地', summary: '行业头部公司重大投资', concept: 'nev' });
    return { individual, macro, leader, indivImp, macroImp, leaderImp };
  });
  check('纯函数：个股公告被识别为个股专属', pure.individual === true, JSON.stringify(pure));
  check('纯函数：国常会不被识别为个股专属', pure.macro === false);
  check('纯函数：行业头部公司公告不被识别为个股专属', pure.leader === false);
  check('本地兜底：个股重要程度很低(<=20)', pure.indivImp && pure.indivImp.score <= 20, JSON.stringify(pure.indivImp));
  check('本地兜底：国常会重要程度高(>=80)', pure.macroImp && pure.macroImp.score >= 80, JSON.stringify(pure.macroImp));
  check('本地兜底：行业头部重要程度较高(>=60)', pure.leaderImp && pure.leaderImp.score >= 60, JSON.stringify(pure.leaderImp));

  // 卡片渲染
  const dom = await page.evaluate(() => ({
    hasCnimpLabel: document.body.innerText.includes('重要程度'),
    hasDaysLevel: !!document.querySelector('.infl-days-level'),
  }));
  check('页面含「重要程度」字段', dom.hasCnimpLabel);
  check('页面无 A/B/C 等级徽章节点', dom.hasDaysLevel === false);

  // 个股影响人数降权：验证事件对象上 _indivDowngraded 与数值
  const downgrade = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    // 影响力事件当前区域切到中国后找个股公告事件
    const evs = p.inflEvents || [];
    const indiv = evs.find(e => p.isIndividualStockNews(e));
    return { total: evs.length, found: !!indiv, s: indiv && indiv.affected, a: indiv && indiv.affectedPeople, flag: indiv && indiv._indivDowngraded };
  });
  check('个股事件在列表中被降权（8万股民/80万人）', !downgrade.found || (downgrade.s === 80000 && downgrade.a === 800000 && downgrade.flag === true), JSON.stringify(downgrade));

  // 未来事件卡片仍用「对中国」口径
  const futureTxt = await page.evaluate(() => {
    const panels = Array.from(document.querySelectorAll('.hot-panel'));
    const fp = panels.find(p => p.querySelector('h3') && p.querySelector('h3').textContent.includes('未来事件'));
    return fp ? fp.innerText : '';
  });
  check('未来事件面板保留「对中国」口径（冻结未动）', !futureTxt || !/重要程度\s+\d/.test(futureTxt), futureTxt.slice(0, 160));

  check('浏览器无 JS 运行时错误', errors.length === 0, JSON.stringify(errors));

  console.log('\n3) 浏览器：配置大模型后走 AI 判断（mock OpenAI 兼容接口）');
  let aiCalls = 0;
  await page.route(/ai-proxy|bigmodel|openai|chat\/completions|mock-ai/i, route => {
    aiCalls++;
    const body = JSON.parse(route.request().postData() || '{}');
    const sys = ((body.messages || [])[0] || {}).content || '';
    if (String(sys).includes('对「全国」的重要程度')) {
      return route.fulfill(json({ choices: [{ message: { content: '{"importance":7,"isStockOnly":true,"isLeader":false,"reason":"单一公司理财公告"}' } }] }));
    }
    return route.fulfill(json({ choices: [{ message: { content: '{"target":"AI算力板块","days":12,"dir":"bull","reason":"产业催化"}' } }] }));
  });
  // 通过 proxy 直接设置 AI 配置（写入 D.settings 并落盘），绕过偏好设置 UI
  await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    p.aiEndpoint = 'https://mock-ai.local/v1/chat/completions';
    p.aiModel = 'mock-model';
    p.aiKey = 'sk-e2e';
    if (typeof p.saveSettings === 'function') p.saveSettings();
  });
  // 直接对一条个股新闻调用大模型精修（避免 refreshInfluence 全量重抓新闻池的长时间等待）
  const inferOk = await page.evaluate(async () => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    if (typeof p.inferOneNatImportance !== 'function') return 'no-fn';
    const ok = await p.inferOneNatImportance({
      id: 'e2e-indiv-20261215c', title: '安乃达公告 召开董事会审议使用闲置募集资金理财',
      summary: '使用闲置募集资金委托理财', concept: 'bank', region: 'cn'
    });
    return ok ? 'ok' : 'failed';
  });
  check('大模型精修函数调用成功', inferOk === 'ok', 'r=' + inferOk);
  check('大模型接口被调用（重要程度）', aiCalls >= 1, 'aiCalls=' + aiCalls);

  const aiVer = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return typeof p.natImpAiVersion === 'function' ? p.natImpAiVersion() : -1;
  });
  check('重要程度大模型结果已入缓存（版本计数>0）', aiVer > 0, 'ver=' + aiVer);

  // 验证缓存内容：大模型判断的个股低分 + 非头部标记
  const aiCache = await page.evaluate(() => {
    const key = 'e2e-indiv-20261215c';
    // 从 Store 落盘数据读取缓存（D 通过 proxy 暴露）
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const d = (p.D || {});
    const c = (d.inflNatImpAi || {})[key];
    return { has: !!c, c, noLevel: !document.querySelector('.infl-days-level') };
  });
  check('大模型结果写入缓存（含 importance/isStockOnly/isLeader）',
    aiCache.has && aiCache.c.importance === 7 && aiCache.c.isStockOnly === true && aiCache.c.isLeader === false,
    JSON.stringify(aiCache));
  check('AI 精修后仍无等级徽章', aiCache.noLevel === true);

  await browser.close();
  srv.close();

  console.log('\n==== RESULT: ' + pass + ' passed, ' + fail + ' failed ====');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('E2E ERROR:', e); process.exit(1); });
