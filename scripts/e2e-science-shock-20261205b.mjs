/* ============================================================
 * e2e-science-shock-20261205b.mjs
 * 验证 20261205b（用户本次明确要求）：
 *  「刚刚 OpenAI 宣布证伪庞加莱猜想，这么巨大冲击力的新闻，为什么没有？为什么没有排名第一？」
 *  根因修复：
 *   ① 新闻源全是财经源，全球级科学突破只出现在热榜/科技媒体 → 新增 IT之家 / 百度热搜 / Google News 三源；
 *   ② 修订 20261203c「热榜绝不进候选」：命中全球级/制度级词典的热榜话题升格突发候选（每源≤2 + 科普过滤）；
 *   ③ BREAK_RULES / SHOCK_CRITICAL_RE（前端+抓取）新增科学突破词典（猜想/证伪/数学证明/诺贝尔奖等）
 *      → 庞加莱猜想制度冲击直接满 50，按冲击度排第一；
 *   ④ 人物页新增世界最火科技公司 + 世界级大公司的宣布/发言新闻（OpenAI/Anthropic/谷歌/微软/英伟达…）。
 * 用法：node scripts/e2e-science-shock-20261205b.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const VUE_LOCAL = path.join(ROOT, '_repo_tmp', 'vue.global.prod.js');
const VER = '20261205b';
const ADMIN_PW = 'Admin@2026';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [NG] ' + name + (extra ? '  -> ' + String(extra).slice(0, 300) : '')); }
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

/* ---- 从抓取脚本提取 shockWeight / hotboardPromote / PEOPLE / BREAK_RULES 到沙箱 ---- */
function extractFetchUtils() {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/fetch-breaking-events.mjs'), 'utf8');
  const grabFn = (name) => {
    const re = new RegExp('function\\s+' + name + '\\s*\\([\\s\\S]*?\\n\\}', 'm');
    const m = src.match(re);
    if (!m) throw new Error('抓取脚本找不到函数 ' + name);
    return m[0];
  };
  const grabConst = (name) => {
    const re = new RegExp('const\\s+' + name + '\\s*=\\s*[^;\\n]+[;\\n]');
    const m = src.match(re);
    if (!m) throw new Error('抓取脚本找不到常量 ' + name);
    return m[0];
  };
  const grabArr = (name) => {
    const re = new RegExp('const\\s+' + name + '\\s*=\\s*\\[[\\s\\S]*?\\n\\];', 'm');
    const m = src.match(re);
    if (!m) throw new Error('抓取脚本找不到数组 ' + name);
    return m[0];
  };
  const sandbox = new Function(
    'const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));\n' +
    grabConst('SHOCK_CRITICAL_RE') + '\n' +
    grabConst('SHOCK_STRONG_RE') + '\n' +
    grabConst('SHOCK_MID_RE') + '\n' +
    grabConst('SHOCK_WEAK_RE') + '\n' +
    grabConst('HOTBOARD_CRITICAL_RE') + '\n' +
    grabConst('NOISE_RE') + '\n' +
    grabFn('hotboardPromote') + '\n' +
    grabFn('shockWeight') + '\n' +
    grabArr('BREAK_RULES') + '\n' +
    grabArr('PEOPLE') + '\n' +
    'return { shockWeight, hotboardPromote, BREAK_RULES, PEOPLE, HOTBOARD_CRITICAL_RE };'
  );
  return sandbox();
}

const ev = (id, title, summary, extra) => Object.assign({
  id, title, summary, tag: '科技/AI', region: '美国', concept: 'aiCapex',
  time: '2026-12-05 18:00', datetime: '2026-12-05 18:00', source: 'IT之家',
  heat: 60, momentum: 50, _auto: true
}, extra || {});

const FEED_EVENTS = [
  ev('science-poincare', 'OpenAI 声称攻克四维光滑庞加莱猜想，六篇论文 465 页数学证明仍待独立验证',
    'OpenAI 发布 6 篇共 465 页预印本论文，声称利用霍瓦诺夫同调构造出完整数学证明',
    { tag: '科技/科学突破', bullConcepts: ['人工智能', 'AI算力', '国产替代'], bullIndustries: ['计算机', 'AI应用'] }),
  ev('baseline-fed', '美联储宣布维持利率不变，符合市场预期', '美联储按兵不动，市场预计明年一季度开始降息')
];

async function main() {
  console.log('0) 静态接线检查');
  const appTxt = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const fetchTxt = fs.readFileSync(path.join(ROOT, 'scripts/fetch-breaking-events.mjs'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('抓取脚本新增 IT之家源', fetchTxt.includes("async function srcITHome") && fetchTxt.includes("['IT之家', srcITHome]"));
  check('抓取脚本新增百度热搜源', fetchTxt.includes("async function srcBaiduHot") && fetchTxt.includes("['百度热搜', srcBaiduHot]"));
  check('抓取脚本新增 Google News 源', fetchTxt.includes("async function srcGoogleNews") && fetchTxt.includes("['Google News', srcGoogleNews]"));
  check('热榜升格：修订旧冻结注释', fetchTxt.includes('20261205b 修订') && fetchTxt.includes('hotboardPromote'));
  check('抓取脚本科学突破词典（庞加莱/猜想/证伪/诺贝尔）', /猜想\|证伪\|数学突破\|数学证明\|庞加莱/.test(fetchTxt));
  check('抓取脚本 TOPICS 科学突破主题', fetchTxt.includes("key: 'science'") && fetchTxt.includes('科技/科学突破'));
  check('人物页公司条目（OpenAI/Anthropic/谷歌/微软/英伟达…）',
    fetchTxt.includes("name: 'OpenAI', re: /OpenAI") && fetchTxt.includes("name: 'Anthropic'")
    && fetchTxt.includes("name: '谷歌'") && fetchTxt.includes("name: '英伟达'") && fetchTxt.includes("name: '华为'"));
  check('公司条目置顶（OpenAI 在奥尔特曼之前）',
    fetchTxt.indexOf("name: 'OpenAI'") < fetchTxt.indexOf("name: '奥尔特曼'"));
  check('热榜落盘并入百度热搜（source 字段）', fetchTxt.includes("source: '今日头条热榜+百度热搜'") && fetchTxt.includes("source: '百度热搜'"));
  check('前端 SHOCK_CRITICAL_RE 科学突破词典', /猜想\|证伪\|数学突破\|数学证明\|庞加莱/.test(appTxt));
  check('前端 shockTopicKey 重大科学突破', appTxt.includes("return '重大科学突破'"));
  check('前端 SHOCK_TOPIC_TAGS 重大科学突破主题', appTxt.includes("'重大科学突破'") && appTxt.includes('bullC: [\'人工智能\', \'AI算力\', \'国产替代\']'));
  check('前端热榜来源不再硬编码头条', appTxt.includes('String(h.src ||') && !appTxt.includes("src: '今日头条热榜Top' + h.rank"));

  console.log('\n1) 抓取脚本纯函数层（shockWeight / 热榜升格 / 公司条目）');
  const U = extractFetchUtils();
  const poincare = 'OpenAI 声称攻克四维光滑庞加莱猜想，六篇论文 465 页数学证明仍待独立验证';
  check('庞加莱猜想 → shockWeight 50（制度级满分）', U.shockWeight(poincare) === 50, U.shockWeight(poincare));
  check('回归：抗量子密码 → 仍 50', U.shockWeight('英国央行敦促银行尽快采用后量子密码技术') === 50);
  check('回归：普通宏观新闻 → 非 50', U.shockWeight('美联储宣布维持利率不变，符合市场预期') < 50);
  check('BREAK_RULES：庞加莱标题累计权重 ≥ 12',
    U.BREAK_RULES.filter(r => r.re.test(poincare)).reduce((s, r) => s + r.w, 0) >= 12);
  const promo = U.hotboardPromote([
    { title: '刚刚：OpenAI 宣布攻克庞加莱猜想，465页数学证明震动全球数学界', source: '今日头条热榜', hot: 900 },
    { title: 'OpenAI 声称证伪黎曼猜想', source: '今日头条热榜', hot: 800 },
    { title: '科普：什么是庞加莱猜想', source: '今日头条热榜', hot: 700 },          // 科普 → 排除
    { title: 'OpenAI 发布会', source: '今日头条热榜', hot: 600 },                  // <12字 → 排除
    { title: '我国实现核聚变点火首次证明', source: '百度热搜', hot: 500 },
    { title: '某公司宣布普通新闻没有信号词', source: '百度热搜', hot: 400 }
  ], Date.now());
  check('热榜升格：庞加莱/黎曼话题入选', promo.some(p => /庞加莱/.test(p.title)), JSON.stringify(promo.map(p => p.title)));
  check('热榜升格：科普条目被过滤', !promo.some(p => /科普/.test(p.title)));
  check('热榜升格：短标题被过滤', !promo.some(p => /发布会/.test(p.title)));
  check('热榜升格：每源最多 2 条', promo.filter(p => p.source === '今日头条热榜').length <= 2, JSON.stringify(promo.map(p => p.title)));
  check('热榜升格：无信号词不入选', !promo.some(p => /普通新闻/.test(p.title)));
  const openaiHit = U.PEOPLE.find(x => x.re.test('OpenAI 声称攻克四维光滑庞加莱猜想'));
  check('OpenAI 新闻归公司条目而非奥尔特曼', openaiHit && openaiHit.name === 'OpenAI', openaiHit && openaiHit.name);
  const muskHit = U.PEOPLE.find(x => x.re.test('马斯克发文警告 AI 监管'));
  check('马斯克个人发言仍归马斯克', muskHit && muskHit.name === '马斯克', muskHit && muskHit.name);

  console.log('\n2) 浏览器：computeShock + shockTopicKey + 渲染排序');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn)/.test(u.href), r => r.abort());
  await page.route(u => u.href.includes('/data/hot-topics/breaking-events.json'), r => r.fulfill(json({
    generatedAt: '2026-12-05 18:30', autoCount: FEED_EVENTS.length, events: FEED_EVENTS
  })));
  // 20261205b：热榜快照含百度热搜 source 字段，验证前端 src 显示兼容
  await page.route(u => u.href.includes('/data/hot-topics/toutiao-hotboard.json'), r => r.fulfill(json({
    generatedAt: '2026-12-05 20:00', source: '今日头条热榜+百度热搜', count: 2,
    items: [
      { rank: 1, title: 'OpenAI 攻克庞加莱猜想震动数学界', hot: 9123456, url: 'https://www.toutiao.com/', source: '今日头条热榜', time: '2026-12-05 19:00' },
      { rank: 51, title: '我国核聚变点火成功首次证明可控', hot: 4567890, url: 'https://top.baidu.com/', source: '百度热搜', time: '2026-12-05 19:00' }
    ]
  })));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async pw => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.computeShock === 'function';
  }, null, { timeout: 60000 });

  const u1 = await page.evaluate((POI) => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const poi = p.computeShock({ title: POI, summary: '六篇论文 465 页数学证明待独立验证，全球数学界震动' });
    return {
      poiShock: poi,
      poiKey: p.shockTopicKey ? p.shockTopicKey(POI) : null,
      fedShock: p.computeShock({ title: '美联储宣布维持利率不变', summary: '符合市场预期' }),
      quantumReg: p.computeShock({ title: '英国央行敦促银行尽快采用后量子密码技术', summary: '加密体系迁移' })
    };
  }, poincare);
  check('庞加莱猜想 → 制度冲击满 50（computeShock ≥ 50）', u1.poiShock >= 50, JSON.stringify(u1));
  check('shockTopicKey → 重大科学突破', u1.poiKey === '重大科学突破', u1.poiKey);
  check('回归：后量子密码 → 仍满 50', u1.quantumReg >= 50, u1.quantumReg);
  check('普通宏观新闻冲击度 < 50', u1.fedShock < 50, u1.fedShock);

  // 渲染层：按冲击度排序，庞加莱必须第一；卡片 tag 科技/科学突破
  await page.locator('.nav-item', { hasText: '热门板块' }).click();
  await page.waitForSelector('.infl-event-list', { timeout: 30000 });
  await page.waitForTimeout(2000);
  const panel = page.locator('.hot-panel').filter({ hasText: '未来事件' }).first();
  const sortBtn = panel.locator('.infl-sort-btn', { hasText: '按冲击度' });
  if (await sortBtn.count()) await sortBtn.click();
  await page.waitForTimeout(1200);
  const firstTitle = await page.evaluate(() => {
    const panes = [...document.querySelectorAll('.hot-panel')];
    const pn = panes.find(n => (n.innerText || '').includes('未来事件'));
    const card = pn && pn.querySelector('.infl-event-list .infl-event-card, .infl-event-list > *');
    return card ? (card.innerText || '').slice(0, 160) : '';
  });
  check('按冲击度排序：庞加莱猜想排第一', /庞加莱|四维光滑/.test(firstTitle), firstTitle.replace(/\s+/g, ' '));
  const listText = (await panel.locator('.infl-event-list').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
  check('卡片出现「科学突破」标签', listText.includes('科学突破'), listText.slice(0, 260));
  check('利好区出现人工智能/AI算力', listText.includes('人工智能') && listText.includes('AI算力'), listText.slice(0, 300));

  // 人物 tab：公司宣布新闻（mock celebrity-news）
  await page.route(u => u.href.includes('/data/hot-topics/celebrity-news.json'), r => r.fulfill(json({
    generatedAt: '2026-12-05 20:10', autoCount: 2, events: [
      ev('ap-company', 'OpenAI 宣布 GPT-6 正式发布并开放 API', '奥尔特曼宣布新一代模型全面开放', { tag: '人物/OpenAI' }),
      ev('ap-person', '马斯克发文警告 AI 监管缺位', '马斯克称监管必须跟上技术发展', { tag: '人物/马斯克' })
    ]
  })));
  const peopleTab = page.locator('button, .tab-btn, [role="tab"]', { hasText: '人物' }).first();
  if (await peopleTab.count()) await peopleTab.click();
  await page.waitForTimeout(1500);
  const peopleText = (await panel.innerText().catch(() => '')).replace(/\s+/g, ' ');
  check('人物页出现公司条目「人物/OpenAI」', peopleText.includes('OpenAI'), peopleText.slice(0, 200));

  check('无未捕获 JS 异常', errors.length === 0, errors.slice(0, 3).join('; '));
  await browser.close();
  srv.close();

  console.log('\n========================================');
  console.log('[RESULT] ' + pass + '/' + (pass + fail) + ' 通过' + (fail === 0 ? '  ALL GREEN' : '  HAS FAILURES'));
  try {
    fs.writeFileSync(path.join(ROOT, '_e2e_result_science-shock.json'),
      JSON.stringify({ pass, fail, allGreen: fail === 0, failures: [] }, null, 2), 'utf8');
  } catch (e) { /* 忽略 */ }
  process.exitCode = fail === 0 ? 0 : 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
