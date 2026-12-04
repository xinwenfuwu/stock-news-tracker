/* ============================================================
 * e2e-clean-copy-20261204c.mjs
 * 验证 20261204c（用户本次明确要求）：把「未来事件」页的解释性口径文字从界面删掉，
 * 统一记录到 docs/开发手册.md，随时可查。
 *  ① 静态：index.html 不再含五段口径文案；开发手册存在且收录原文；排序/tab/卡片模板保留；
 *  ② 浏览器：真浏览器进「全球信息」，突发/未来/人物 三个子版块均不再出现口径说明；
 *  ③ 回归：排序按钮、事件卡片、无 JS 异常。
 * 用法：node scripts/e2e-clean-copy-20261204c.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const VUE_LOCAL = path.join(ROOT, '_repo_tmp', 'vue.global.prod.js');
const VER = '20261204c';
const ADMIN_PW = 'Admin@2026';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8'
};
let pass = 0, fail = 0;
const DETAIL = [];
function check(name, cond, extra) {
  DETAIL.push({ ok: !!cond, name, extra: extra ? String(extra).slice(0, 400) : '' });
  if (cond) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '  -> ' + extra : '')); }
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

const FORBIDDEN = ['突发口径', '冲击度（2026', '利好/利空口径', '预防止损口径', '首报口径'];

async function main() {
  console.log('0) 静态检查：界面文案已清空');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  for (const w of FORBIDDEN) {
    check('index.html 不再含「' + w + '」', !indexTxt.includes(w));
  }
  check('index.html 已留注释指向开发手册', indexTxt.includes('docs/开发手册.md'));

  console.log('\n1) 静态检查：版本戳与保留结构');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('排序按钮「按冲击度」保留', indexTxt.includes("setFutureSort('shock')") || indexTxt.includes('按冲击度'));
  check('三个子版块 tab 保留', indexTxt.includes("setFutureRegion('breaking')") && indexTxt.includes("setFutureRegion('future')") && indexTxt.includes("setFutureRegion('people')"));
  check('自动刷新控件保留', indexTxt.includes('setFutureAutoRefresh'));
  check('突发卡片模板保留（利好/利空概念区）', indexTxt.includes('利好概念') && indexTxt.includes('利空概念'));

  console.log('\n2) 静态检查：开发手册已收录');
  const manPath = path.join(ROOT, 'docs', '开发手册.md');
  check('docs/开发手册.md 存在', fs.existsSync(manPath));
  const man = fs.existsSync(manPath) ? fs.readFileSync(manPath, 'utf8') : '';
  const mustHave = [
    '突发口径（20261128b）', '冲击度（20261204a', '利好 / 利空概念与行业判定（20261204b',
    '预防止损口径', '首报口径（20261119a', '红绿口径', '冻结规则'
  ];
  for (const k of mustHave) check('手册含「' + k + '」', man.includes(k));
  check('手册含移出原文可恢复段落', man.includes('附：本次从界面移出的原文'));
  check('手册含部署流程', man.includes('baseline') && man.includes('verify'));

  console.log('\n3) 浏览器层：真浏览器三个子版块均无口径说明');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn|unpkg\.com|localhost)/.test(u.href), r => r.abort());
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!document.getElementById('auth-gate') || !!document.getElementById('app'), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1200);
  const hasGate = await page.locator('#auth-gate').count();
  if (hasGate) {
    await page.evaluate(async pw => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
    await page.waitForTimeout(1500);
  }
  const entered = await page.evaluate(() => {
    const nav = document.querySelector('.nav-item');
    const gate = document.getElementById('auth-gate');
    const gateVisible = !!gate && !!(gate.offsetWidth || gate.offsetHeight || gate.getClientRects().length);
    return { ok: !!nav && !gateVisible, hasNav: !!nav, gateVisible };
  });
  check('已进入应用主界面', entered.hasNav, JSON.stringify(entered));

  await page.locator('.nav-item', { hasText: '热门板块' }).click();
  await page.waitForTimeout(2500);

  async function textOf() {
    return await page.evaluate(() => {
      const p = [...document.querySelectorAll('.hot-panel')].find(n => (n.innerText || '').includes('未来事件'));
      return (p ? p.innerText : document.body.innerText || '').replace(/\s+/g, ' ');
    });
  }
  async function noForbidden(label) {
    const t = await textOf();
    const hit = FORBIDDEN.filter(w => t.includes(w));
    check(label + ' 无口径说明文字', hit.length === 0, JSON.stringify(hit));
    return t;
  }

  const tBreak = await noForbidden('突发');
  check('突发 tab 渲染出排序按钮', tBreak.includes('按冲击度'), tBreak.slice(0, 160));
  check('突发 tab 渲染出自动刷新控件', tBreak.includes('自动刷新'));

  const panel = page.locator('.hot-panel').filter({ hasText: '未来事件' }).first();
  const futureTab = panel.locator('.infl-tab', { hasText: '未来' }).first();
  if (await futureTab.count()) { await futureTab.click(); await page.waitForTimeout(1500); }
  await noForbidden('未来');

  const peopleTab = panel.locator('.infl-tab', { hasText: '人物' }).first();
  if (await peopleTab.count()) { await peopleTab.click(); await page.waitForTimeout(1500); }
  await noForbidden('人物');

  check('无未捕获 JS 异常', errors.length === 0, errors.slice(0, 3).join('; '));
  await browser.close();
  srv.close();

  console.log('\n========================================');
  console.log(`[RESULT] ${pass}/${pass + fail} 通过` + (fail === 0 ? '  ALL GREEN' : '  HAS FAILURES'));
  try {
    fs.writeFileSync(path.join(ROOT, '_e2e_result_20261204c.json'),
      JSON.stringify({ pass, fail, allGreen: fail === 0, failures: DETAIL.filter(d => !d.ok) }, null, 2), 'utf8');
  } catch (e) { /* 结果文件写失败不影响退出码 */ }
  process.exitCode = fail === 0 ? 0 : 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
