/* ============================================================
 * e2e-cn-ratio-20261204c.mjs
 * 验证 20261204c（用户本次明确要求）：「按对中」改为「按对中国」，
 * 计算逻辑 = 事件对中国概念/行业市场的影响比例（%）= 受影响规模 ÷ 中国该市场规模，
 * 按比例从大到小排序。
 *  用户原话举例：算力市场中国 1 万亿美元；美国禁止英伟达服务器在中亚租赁给中国，
 *  中国采用英伟达服务器的算力有 8000 亿美元 → 8000/10000 = 80%，利好国产替代和华为昇腾。
 *
 *  ① 静态接线：按钮/卡片改名为「对中国」+ 百分号，computeChinaImpact 重写为比例口径，
 *     对华断供 → 国产替代/华为昇腾 主体规则（前端与抓取脚本同口径）；
 *  ② 纯函数层：用户例子 → 80%；强度分级（强80/中50/弱25/无关5）；方向判定回归；
 *  ③ 浏览器层：喂入 3 条不同比例事件，卡片显示「对中国 NN%」，按对中国排序降序。
 * 用法：node scripts/e2e-cn-ratio-20261204c.mjs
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
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};
let pass = 0, fail = 0;
const DETAIL = [];
function check(name, cond, extra) {
  DETAIL.push({ ok: !!cond, name, extra: extra ? String(extra).slice(0, 400) : '' });
  if (cond) { pass++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [NG] ' + name + (extra ? '  -> ' + extra : '')); }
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
const ev = (id, title, summary, extra) => Object.assign({
  id, title, summary, tag: '科技/AI', region: '美国', concept: 'aiCapex',
  time: '2026-12-04 09:20', datetime: '2026-12-04 09:20', source: '新浪7×24',
  heat: 60, momentum: 50, _auto: true
}, extra || {});

const FEED_EVENTS = [
  ev('cn-ratio-80', '美国禁止英伟达服务器在中亚租赁给中国', '中国采用英伟达服务器产生的算力规模约8000亿美元，国产替代空间巨大'),
  ev('cn-ratio-50', '美国审查中国科技投资，限制半导体设备进口', '华盛顿以国家安全为由收紧对华半导体设备出口审批'),
  ev('cn-ratio-25', '专家呼吁加快部署国产算力基础设施', '多位院士联名呼吁加快算力中心建设，推进国产芯片适配')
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
  check('排序按钮已改名「按对中国」', indexTxt.includes('>按对中国<'), 'missing');
  check('旧按钮名「按对中」清零', !indexTxt.includes('>按对中<'));
  check('卡片显示「对中国 NN%」', indexTxt.includes('对中国 <b>') && indexTxt.includes("score + '%'"));
  check('排序标签 futureSortLabel=对中国', appTxt.includes("if (k === 'cnimp') return '对中国';"));
  check('computeChinaImpact 重写为比例口径', appTxt.includes('CN_MARKET_SIZE') && appTxt.includes('let pct;') && appTxt.includes('const score = pct;'));
  check('市场规模表含算力 1 万亿美元锚点', appTxt.includes('[/算力|数据中心|IDC|智算/, 10000]'));
  check('前端对华断供→国产替代/华为昇腾规则', appTxt.includes("c: ['国产替代', '华为昇腾']") && appTxt.includes('对华(断供|禁售|限售)'));
  check('抓取脚本同口径规则', fetchTxt.includes("c: ['国产替代', '华为昇腾']"));

  console.log('\n1) 浏览器：纯函数层（用户例子 + 强度分级 + 方向回归）');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn)/.test(u.href), r => r.abort());
  await page.route(u => u.href.includes('/data/hot-topics/breaking-events.json'), r => r.fulfill(json({
    generatedAt: '2026-12-04 09:30', autoCount: FEED_EVENTS.length, events: FEED_EVENTS
  })));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async pw => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !document.getElementById('auth-gate') && document.getElementById('app').__vue_app__, { timeout: 60000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.computeChinaImpact === 'function';
  }, null, { timeout: 60000 });

  const u1 = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const mk = (title, summary) => p.computeChinaImpact({ title, summary });
    const ex = p.computeChinaImpact({
      title: '美国禁止英伟达服务器在中亚租赁给中国',
      summary: '中国采用英伟达服务器产生的算力规模约8000亿美元',
      bullConcepts: ['国产替代', '华为昇腾'], bearConcepts: [], bullIndustries: [], bearIndustries: []
    });
    return {
      ex: { score: ex.score, pct: ex.pct, dir: ex.dir, amount: ex.detail.amount, marketSize: ex.detail.marketSize },
      noAmtStrong: mk('美国对华AI芯片出口管制升级，制裁再加码').score,
      mid: mk('美国审查中国科技投资，限制半导体设备进口').score,
      weak: mk('专家呼吁加快部署国产算力基础设施').score,
      none: mk('美联储宣布维持利率不变，符合市场预期').score,
      explicitRatio: mk('中国算力市场总规模1万亿美元，其中8000亿美元依赖英伟达服务器').score,
      subj: p.inflSubjectTags('美国禁止英伟达服务器在中亚租赁给中国').bull,
      bearDir: p.computeChinaImpact({ title: '美国对量子技术实施出口管制', summary: '限制量子芯片出口', bearConcepts: ['量子科技'] }).dir
    };
  });
  check('用户例子：8000/10000 → 80%', u1.ex.score === 80 && u1.ex.pct === 80, JSON.stringify(u1.ex));
  check('用户例子：识别金额 8000 亿美元、市场规模 10000', u1.ex.amount === 8000 && u1.ex.marketSize === 10000, JSON.stringify(u1.ex));
  check('用户例子：方向 = 利好(bull)', u1.ex.dir === 'bull', u1.ex.dir);
  check('对华断供主体规则 → 国产替代/华为昇腾', u1.subj.includes('国产替代') && u1.subj.includes('华为昇腾'), JSON.stringify(u1.subj));
  check('强冲击无金额 → 80%', u1.noAmtStrong === 80, u1.noAmtStrong);
  check('中冲击 → 50%', u1.mid === 50, u1.mid);
  check('弱冲击 → 25%', u1.weak === 25, u1.weak);
  check('与中国无关 → 5%', u1.none === 5, u1.none);
  check('同一文本含总规模与受影响额时优先中国分句金额', u1.explicitRatio === 80, u1.explicitRatio);
  check('真利空方向回归 bear', u1.bearDir === 'bear', u1.bearDir);

  console.log('\n2) 浏览器：卡片渲染 + 按对中国排序');
  await page.locator('.nav-item', { hasText: '热门板块' }).click();
  await page.waitForSelector('.infl-event-list', { timeout: 30000 });
  await page.waitForTimeout(2000);
  const panel = page.locator('.hot-panel').filter({ hasText: '未来事件' }).first();
  const listText = (await panel.locator('.infl-event-list').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
  check('卡片显示「对中国 80%」', listText.includes('对中国 80%'), listText.slice(0, 200));
  check('旧「对中 N」文案清零', !/对中 \d/.test(listText));
  check('利好区出现国产替代与华为昇腾', listText.includes('国产替代') && listText.includes('华为昇腾'), listText.slice(0, 240));
  check('按对中国按钮可见', (await panel.innerText()).includes('按对中国'));

  await panel.locator('.infl-sort-btn', { hasText: '按对中国' }).click();
  await page.waitForTimeout(1200);
  const order = await page.evaluate(() => {
    const panes = [...document.querySelectorAll('.hot-panel')];
    const pn = panes.find(n => (n.innerText || '').includes('未来事件'));
    const el = pn && pn.querySelector('.infl-event-list');
    if (!el) return [];
    const m = (el.innerText || '').match(/对中国\s+(\d+)%/g) || [];
    return m.map(s => parseInt(s.replace(/\D/g, ''), 10));
  });
  check('按对中国排序降序 (' + order.join(',') + ')',
    order.length >= 3 && order.every((v, i) => i === 0 || order[i - 1] >= v), JSON.stringify(order));

  check('无未捕获 JS 异常', errors.length === 0, errors.slice(0, 3).join('; '));
  await browser.close();
  srv.close();

  console.log('\n========================================');
  console.log('[RESULT] ' + pass + '/' + (pass + fail) + ' 通过' + (fail === 0 ? '  ALL GREEN' : '  HAS FAILURES'));
  try {
    fs.writeFileSync(path.join(ROOT, '_e2e_result_cn-ratio.json'),
      JSON.stringify({ pass, fail, allGreen: fail === 0, failures: DETAIL.filter(d => !d.ok) }, null, 2), 'utf8');
  } catch (e) { /* 忽略 */ }
  process.exitCode = fail === 0 ? 0 : 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
