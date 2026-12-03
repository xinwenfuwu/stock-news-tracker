/* ============================================================
 * e2e-shock-20261203b.mjs
 * 验证 20261203b（用户本次明确要求的新改动）：
 *  ①「飙升度」改名「冲击度」，口径 = 突发事件对过去制度的冲击程度；
 *  ② 冲击度 = 制度冲击(50) + 全球新闻池时间段内同题报道密度(30) + 社会反应(20)；
 *  ③ 突发加载时先确保全球新闻池已加载（inflEnsureNews）；
 *  ④ 排序按钮/卡片文案改为冲击度，按冲击度降序；
 *  ⑤ 兼容旧 surge 字段；无 JS 报错、版本戳统一。
 * 用法：node scripts/e2e-shock-20261203b.mjs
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
const VER = '20261203b';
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
  check('冲击度算法函数齐备', ['function computeShock(', 'function _shockSameNewsCount(', 'const SHOCK_STRONG_RE', 'e.shock = computeShock(e)'].every(k => appTxt.includes(k)));
  check('突发加载前确保全球新闻池就绪', appTxt.includes('Promise.all([fetchBreakingEvents(seq), inflEnsureNews()])'));
  check('旧「飙升度」文案已移除', !indexTxt.includes('按飙升度') && !indexTxt.includes('🔥飙升度'));
  check('新「冲击度」文案与口径说明', indexTxt.includes('按冲击度') && indexTxt.includes('🔥冲击度') && indexTxt.includes('冲击度（20261203b）'));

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

  console.log('1) 进入系统并打开未来事件→突发');
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async (pw) => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !document.getElementById('auth-gate') && document.getElementById('app').__vue_app__, { timeout: 60000 });
  await page.locator('.nav-item', { hasText: '热门板块' }).click();
  await page.waitForSelector('.infl-event-list', { timeout: 30000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.computeShock === 'function' && Array.isArray(p.futureEvents) && p.futureEvents.length > 0;
  }, null, { timeout: 60000 });

  console.log('2) 文案与卡片');
  check('排序按钮为「按冲击度」', await page.locator('.infl-sort-btn', { hasText: '按冲击度' }).count() === 1);
  const surgeTexts = await page.locator('.infl-surge').allInnerTexts();
  check('卡片显示「🔥冲击度 NN」', surgeTexts.length > 0 && surgeTexts.every(s => /🔥冲击度\s*\d+/.test(s)), JSON.stringify(surgeTexts.slice(0, 3)));
  check('冲击度 title 含口径说明', /冲击度（0~100）/.test((await page.locator('.infl-surge').first().getAttribute('title')) || ''));

  console.log('3) 冲击度纯函数：制度冲击 + 全球报道密度 + 社会反应');
  const r = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const F = p.computeShock;
    const quantum = F({ title: '抗量子加密标准将替代现有RSA加密体系', summary: '各国重视，股市反应，专家警告' });
    const fire = F({ title: '某地一栋建筑发生火灾造成7人受伤', summary: '事发当地，暂无后续' });
    const reform = F({ title: '监管层发布新规改革现有制度', summary: '机构表示影响行业' });
    const empty = F({ title: '', summary: '' });
    return { quantum, fire, reform, empty };
  });
  check('computeShock 返回 0~100', [r.quantum, r.fire, r.reform, r.empty].every(x => typeof x === 'number' && x >= 0 && x <= 100), JSON.stringify(r));
  check('量子加密（冲击现有密码制度）分数 > 普通火灾', r.quantum > r.fire, JSON.stringify(r));
  check('制度改革类有中等以上冲击度', r.reform >= r.fire, JSON.stringify(r));

  console.log('4) 按冲击度排序 + 兼容旧字段');
  const shockBtn = page.locator('.infl-sort-btn', { hasText: '按冲击度' });
  await shockBtn.click();
  await page.waitForTimeout(800);
  check('当前排序标签为「冲击度」', await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return p.futureSortLabel();
  }) === '冲击度');
  const vals = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    return p.futureEvents.map(e => ({ shock: e.shock, surge: e.surge }));
  });
  check('事件均带 shock 字段', vals.length > 0 && vals.every(v => typeof v.shock === 'number'), JSON.stringify(vals.slice(0, 4)));
  check('旧 surge 字段与 shock 一致', vals.every(v => v.surge === v.shock), JSON.stringify(vals.slice(0, 4)));
  check('按冲击度降序', vals.length > 1 && vals.every((v, i) => i === 0 || vals[i - 1].shock >= v.shock), JSON.stringify(vals.slice(0, 8).map(v => v.shock)));

  console.log('5) 运行时错误');
  check('无 JS 报错', errors.length === 0, errors.join(' | '));

  console.log('\n结果：' + pass + '/' + (pass + fail));
  await browser.close();
  await new Promise(res => srv.close(res));
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
