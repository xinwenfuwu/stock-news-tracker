/* ============================================================
 * e2e-concept-direction-20261204a.mjs
 * 验证 20261204a（用户本次明确要求）：新闻趋势利好子概念→数字红(bull)、利空→绿(bear)。
 *  ① 单元层：conceptNewsDirection 分句主体归属，量子利好判 bull、外部主体不污染、真利空判 bear；
 *  ② 集成层：conceptSentiment 对真实新闻桶量子科技=bull；
 *  ③ 接线层：三栏 bc-count 由 c.sentiment 着色、口径说明文案、版本戳统一；
 *  ④ 浏览器层：真浏览器渲染无 JS 异常、口径说明可见。
 * 用法：node scripts/e2e-concept-direction-20261204a.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const HT = require(path.join(ROOT, 'js', 'hot-topics.js'));
const VUE_LOCAL = path.join(ROOT, '_repo_tmp', 'vue.global.prod.js');
const VER = '20261204a';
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
  const htTxt = fs.readFileSync(path.join(ROOT, 'js/hot-topics.js'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('新规则函数已写入 hot-topics.js', ['function conceptNewsDirection(', 'const DIR_FOREIGN_SUBJECT', 'const DIR_BULL_SIGNAL', 'const DIR_BEAR_SIGNAL', 'conceptNewsDirection,'].every(k => htTxt.includes(k)));
  check('三入口已接新规则', htTxt.includes('conceptNewsDirection(conceptName, t)') && htTxt.includes('computeCategorySentiment(newsArr, nm)') && htTxt.includes('return conceptNewsDirection(nm, t);'));
  check('三栏 count 由 sentiment 着色', (indexTxt.match(/c\.sentiment === 'bull' \? 'sent-bull'/g) || []).length >= 5);
  check('CSS 利好红/利空绿', (() => { const c = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8'); return c.includes('.bc-count.sent-bull { color: #e0322f') && c.includes('.bc-count.sent-bear { color: #15a05a'); })());
  check('口径说明已展示', indexTxt.includes('数字红=新闻趋势利好该子概念') && indexTxt.includes('20261204a'));

  console.log('\n1) 单元层：分句主体归属方向判定');
  HT.setSentimentMode('local'); HT.clearAiSenti(); HT.clearAiConcept();
  const D = (name, t) => HT.conceptNewsDirection(name, t);
  check('抗量子受关注+量子股升 → bull(红)', D('量子科技', '比特币暴跌拖累加密货币概念股 银行板块受牵连 量子和网络安全股升') === 'bull');
  check('量子安全担忧升温(比特币暴跌) → bull', D('量子科技', '量子安全担忧升温，比特币暴跌13%') === 'bull');
  check('后量子加密标准发布加速迁移 → bull', D('量子科技', '后量子加密标准正式发布，金融体系加速迁移') === 'bull');
  check('量子计算重大突破 → bull', D('量子科技', '量子计算取得重大突破，全球首次实现量子纠错') === 'bull');
  check('英伟达CEO+AI需求 → 人工智能 bull', D('人工智能', '英伟达CEO称AI算力需求爆发，订单超预期') === 'bull');
  check('纯外部主体(国债/比特币暴跌) → neutral 不染绿', D('量子科技', '多国国债携避险货币齐涨 比特币暴跌引发避险需求') === 'neutral');
  check('真利空：量子技术出口管制 → bear(绿)', D('量子科技', '某国对量子技术实施出口管制，限制芯片出口') === 'bear');
  check('真利空：网络安全龙头被立案 → bear', D('网络安全', '网络安全龙头被立案调查，业绩亏损') === 'bear');
  check('分句切分含单空格', JSON.stringify(HT.dirSplitClauses('a b，c')) === '["a","b","c"]');

  console.log('\n2) 集成层：真实新闻桶整体情绪');
  const quantumNews = [
    { text: '比特币暴跌拖累加密货币概念股 银行板块受牵连 量子和网络安全股升' },
    { text: 'AI密码学突破引发"比特币末日"恐慌' },
    { text: '量子安全担忧升温，比特币暴跌13%' },
    { text: '美国国家安全局发布网络安全警告后，科技巨头呼吁部署后量子加密' },
    { text: '连续2天20cm涨停！688030：抗量子密码，未形成直接收入' }
  ];
  check('量子科技整体 = bull(红)', HT.conceptSentiment('量子科技', quantumNews) === 'bull', HT.conceptSentiment('量子科技', quantumNews));
  check('网络安全整体 = bull(红)', HT.conceptSentiment('网络安全', quantumNews) === 'bull');
  const bearNews = [
    { text: '某国对量子技术实施出口管制，限制量子芯片出口' },
    { text: '量子科技公司被立案调查，订单下滑、业绩亏损' },
    { text: '量子计算项目失败，遭制裁停产' }
  ];
  check('真利空桶 → bear(绿)', HT.conceptSentiment('量子科技', bearNews) === 'bear', HT.conceptSentiment('量子科技', bearNews));

  console.log('\n3) 浏览器层：真浏览器渲染');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn|unpkg\.com)/.test(u.href), r => r.abort());
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!document.getElementById('auth-gate') || !!document.getElementById('app'), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const rendered = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('.bc-senti-rule')];
    return { rule: nodes.map(n => (n.textContent || '').trim()), bodyLen: (document.body.innerText || '').length };
  });
  check('页面非白屏', rendered.bodyLen > 50, 'body=' + rendered.bodyLen);
  check('浏览器内口径说明可见', rendered.rule.some(t => t.includes('数字红=新闻趋势利好该子概念')), JSON.stringify(rendered.rule).slice(0, 200));
  check('无未捕获 JS 异常', errors.length === 0, errors.slice(0, 3).join('; '));
  await browser.close();
  srv.close();

  console.log('\n========================================');
  console.log(`[RESULT] ${pass}/${pass + fail} 通过` + (fail === 0 ? '  ALL GREEN' : '  HAS FAILURES'));
  process.exitCode = fail === 0 ? 0 : 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
