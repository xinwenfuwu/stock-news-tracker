/* ============================================================
 * e2e-shock-quantum-20261203c.mjs
 * 验证 20261203c（用户本次明确要求）：
 *  ① 抗量子/后量子密码新闻能进突发候选（抓取词典 + shockWeight 优先排序）；
 *  ② 全球新闻池的制度级高冲击主题实时补录进突发，按冲击度排第一；
 *  ③ 今日头条前 50 热榜并入新闻池，榜位/热度计入冲击度；
 *  ④ 版本戳/文案统一、无 JS 异常。
 * 用法：node scripts/e2e-shock-quantum-20261203c.mjs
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
const VER = '20261203c';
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
const json = obj => ({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(obj) });

async function main() {
  console.log('0) 静态接线检查');
  const appTxt = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const fetchTxt = fs.readFileSync(path.join(ROOT, 'scripts/fetch-breaking-events.mjs'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('抓取词典含抗量子/后量子/PQC', /抗量子/.test(fetchTxt) && /后量子/.test(fetchTxt) && /PQC/.test(fetchTxt));
  check('抓取阶段按 shockWeight 优先排序', fetchTxt.includes('shockWeight(it.title') && fetchTxt.includes('OUT_HOTBOARD'));
  check('前端高冲击补录函数齐备', ['function buildShockBreakingEvents(', 'const SHOCK_CRITICAL_RE', 'shockTopicKey(', 'toutiao-hotboard.json'].every(k => appTxt.includes(k)));
  check('冲击度口径更新（含头条前50热榜）', indexTxt.includes('冲击度（' + VER + '）') && indexTxt.includes('今日头条前 50 热榜'));

  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));

  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn)/.test(u.href), r => r.abort());

  // 突发快照只给一条普通火灾：验证「高冲击主题由新闻池实时补录」而不是依赖抓取快照
  await page.route(u => u.href.includes('/data/hot-topics/breaking-events.json'), r => r.fulfill(json({
    generatedAt: '2026-12-03 21:00', autoCount: 1,
    events: [{ id: 'test-fire', title: '某地一栋建筑发生火灾造成7人受伤', summary: '事发当地，暂无后续', time: '2026-12-03 20:00', datetime: '2026-12-03 20:00', source: '测试', heat: 40, momentum: 40, region: '全球', concept: 'macro' }]
  })));
  // 今日头条前 50 热榜：第 1 名即后量子密码同题
  const hotItems = Array.from({ length: 50 }, (_, i) => ({
    rank: i + 1, title: i === 0 ? '后量子密码迁移成全球焦点' : ('综合热点话题' + i), hot: i === 0 ? 9999999 : 1000 - i, url: ''
  }));
  await page.route(u => u.href.includes('/data/hot-topics/toutiao-hotboard.json'), r => r.fulfill(json({ generatedAt: '2026-12-03 21:47', count: 50, items: hotItems })));
  // 当日新闻池快照：多条后量子密码报道
  const quantumPool = [
    { time: '2026-12-03 21:00', text: '后量子密码迁移成全球焦点，美国国家安全局呼吁立即升级加密系统', src: '测试源A' },
    { time: '2026-12-03 21:05', text: '八家科技巨头联合声明支持后量子密码迁移，应对AI时代加密风险', src: '测试源B' },
    { time: '2026-12-03 21:12', text: '后量子密码标准替代现有RSA加密体系，金融与通信基础设施加速改造', src: '测试源C' }
  ];
  await page.route(u => u.href.includes('/data/hot-topics/2026-12-03.json'), r => r.fulfill(json({ date: '2026-12-03', sources: [{ name: '格隆汇', items: quantumPool }] })));
  await page.route(u => u.href.includes('/data/hot-topics/') && u.href.includes('briefs-') && u.href.includes('2026-12-03'), r => r.fulfill(json({ date: '2026-12-03', sourceName: '今日头条', items: quantumPool })));

  console.log('1) 进入系统并打开未来事件→突发');
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async pw => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !document.getElementById('auth-gate') && document.getElementById('app').__vue_app__, { timeout: 60000 });
  await page.locator('.nav-item', { hasText: '热门板块' }).click();
  await page.waitForSelector('.infl-event-list', { timeout: 30000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.buildShockBreakingEvents === 'function' && Array.isArray(p.futureEvents) && p.futureEvents.length > 0;
  }, null, { timeout: 60000 });

  console.log('2) 纯函数：制度级主题取满 50 + 头条热榜计入');
  const r = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const F = p.computeShock;
    const quantum = F({ title: '后量子密码标准替代现有RSA加密体系', summary: '多国政府重视，股市反应' });
    const fire = F({ title: '某地一栋建筑发生火灾造成7人受伤', summary: '暂无后续' });
    return {
      quantum, fire,
      key: p.shockTopicKey('抗量子密码体系替代RSA'),
      hotBoard: p.shockHotBoardCount({ title: '后量子密码迁移成全球焦点' }),
      made: p.buildShockBreakingEvents([{ id: 'x', title: '火灾新闻', time: '2026-12-03 20:00', datetime: '2026-12-03 20:00' }])
        .map(e => ({ id: e.id, title: e.title, global: !!e._globalShock, reports: e._shockReports, shock: F(e) }))
    };
  });
  check('制度级主题冲击度 > 普通火灾', r.quantum > r.fire && r.quantum >= 50, JSON.stringify(r));
  check('shockTopicKey 归类为后量子密码迁移', r.key === '后量子密码迁移', String(r.key));
  check('头条前50热榜同题计入', r.hotBoard > 0, String(r.hotBoard));
  check('新闻池实时补录高冲击事件', r.made.some(e => e.global && /后量子|量子密码/.test(e.title)), JSON.stringify(r.made));
  check('补录事件冲击度 >= 50', r.made.some(e => e.global && e.shock >= 50), JSON.stringify(r.made));

  console.log('3) UI 排序：抗量子加密冲击度第一');
  await page.locator('.infl-sort-btn', { hasText: '按冲击度' }).click();
  await page.waitForTimeout(900);
  const ui = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return {
      sort: p.futureSortLabel(),
      list: p.futureEvents.map(e => ({ title: String(e.title || ''), shock: e.shock, global: !!e._globalShock })),
      firstCard: (document.querySelector('.infl-surge') && document.querySelector('.infl-surge').innerText) || '',
      desc: document.body.innerText.includes('冲击度（' + '20261203c' + '）')
    };
  });
  check('排序标签为冲击度', ui.sort === '冲击度', ui.sort);
  check('突发列表含后量子/抗量子事件', ui.list.some(e => /后量子|抗量子|量子密码/.test(e.title)), JSON.stringify(ui.list.slice(0, 4)));
  check('冲击度第一为后量子加密事件', /后量子|抗量子|量子密码/.test(ui.list[0] && ui.list[0].title || ''), JSON.stringify(ui.list.slice(0, 4)));
  check('冲击度降序', ui.list.length > 1 && ui.list.every((e, i) => i === 0 || ui.list[i - 1].shock >= e.shock), JSON.stringify(ui.list.map(e => e.shock)));
  check('卡片显示冲击度', /🔥冲击度\s*\d+/.test(ui.firstCard), ui.firstCard);
  check('口径说明含新版本', ui.desc);

  console.log('4) 运行时错误');
  check('无 JS 报错', errors.length === 0, errors.join(' | '));

  console.log('\n结果：' + pass + '/' + (pass + fail));
  await browser.close();
  await new Promise(res => srv.close(res));
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
