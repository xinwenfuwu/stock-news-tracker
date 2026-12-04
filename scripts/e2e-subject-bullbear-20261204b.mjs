/* ============================================================
 * e2e-subject-bullbear-20261204b.mjs
 * 验证 20261204b（用户本次明确要求）：新闻的「利好/利空概念与行业」按新闻主体判定。
 *  用户原话：这条新闻（OpenAI/Anthropic/微软 紧急呼吁升级至高级加密方案）最大利好应该是量子科技。
 *
 *  ① 静态接线：版本戳、主体规则表、量子主题、加密不再误判数字货币；
 *  ② 数据层自查：全量突发事件逐条核对——量子类事件利好首位必须是量子科技，
 *     数字货币只在比特币下跌类事件里出现在利空，同一概念不会同时出现在利好与利空；
 *  ③ 纯函数层：inflSubjectTags / inflApplySubject 对各类主体新闻的方向判定；
 *  ④ 浏览器层：用「旧错误标签」的突发事件喂给页面，验证卡片渲染后量子科技排到利好第一位。
 * 用法：node scripts/e2e-subject-bullbear-20261204b.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const VUE_LOCAL = path.join(ROOT, '_repo_tmp', 'vue.global.prod.js');
const VER = '20261204b';
const ADMIN_PW = 'Admin@2026';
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
const QRE = /抗量子|后量子|量子加密|量子密码|量子安全|量子计算|量子通信|量子科技|格密码|PQC|post[- ]?quantum|quantum|RSA|加密体系|密码体系/i;

async function main() {
  console.log('0) 静态接线检查');
  const appTxt = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const fetchTxt = fs.readFileSync(path.join(ROOT, 'scripts/fetch-breaking-events.mjs'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('前端主体规则表已写入', ['const INFL_SUBJECT_RULES', 'function inflSubjectTags(', 'function inflApplySubject('].every(k => appTxt.includes(k)));
  check('主体规则接入动态判定与静态校正',
    appTxt.includes('const st = inflSubjectTags(text);') && appTxt.includes('return inflApplySubject(e);'));
  check('抓取脚本主体规则同口径', fetchTxt.includes('const SUBJECT_RULES') && fetchTxt.includes('function subjectTags(') && fetchTxt.includes('subjectTags(it.title'));
  check('抓取脚本新增量子主题并排在 AI 之前',
    fetchTxt.indexOf("key: 'quantum'") > 0 && fetchTxt.indexOf("key: 'quantum'") < fetchTxt.indexOf("key: 'ai'"));
  check('加密不再被裸词误判数字货币', !/key: 'crypto', re: \/\(比特币\|以太坊\|加密\|/.test(fetchTxt));
  check('前端新增量子概念键（世界/美国/中国）', (appTxt.match(/quantum:\s*\{ name:/g) || []).length === 3);
  check('口径说明已上线', indexTxt.includes('利好/利空口径（' + VER + '）') && indexTxt.includes('量子科技'));

  console.log('\n1) 数据层：全量突发事件逐条自查');
  const bj = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/hot-topics/breaking-events.json'), 'utf8'));
  const evts = bj.events || [];
  check('突发数据非空', evts.length >= 10, 'count=' + evts.length);
  const txtOf = e => String(e.title || '') + ' ' + String(e.summary || '');
  const qEvts = evts.filter(e => QRE.test(txtOf(e)));
  check('量子/加密类事件已收录 ' + qEvts.length + ' 条', qEvts.length >= 3);
  check('每条量子类事件利好首位 = 量子科技',
    qEvts.length > 0 && qEvts.every(e => (e.bullConcepts || [])[0] === '量子科技'),
    JSON.stringify(qEvts.map(e => [e.title.slice(0, 18), e.bullConcepts])));
  check('量子类事件不把数字货币列为利好',
    qEvts.every(e => !(e.bullConcepts || []).includes('数字货币')),
    JSON.stringify(qEvts.map(e => [e.title.slice(0, 18), e.bullConcepts])));
  const btcDown = evts.filter(e => /比特币|加密货币/.test(txtOf(e)) && /暴跌|失守|跌向|末日|崩盘|恐慌/.test(txtOf(e)));
  check('比特币下跌类事件把数字货币列入利空 ' + btcDown.length + ' 条',
    btcDown.length > 0 && btcDown.every(e => (e.bearConcepts || []).includes('数字货币')),
    JSON.stringify(btcDown.map(e => [e.title.slice(0, 20), e.bullConcepts, e.bearConcepts])));
  const both = evts.filter(e => (e.bullConcepts || []).some(x => (e.bearConcepts || []).includes(x)));
  check('同一概念不会同时出现在利好与利空', both.length === 0, JSON.stringify(both.map(e => e.title.slice(0, 20))));
  const cyberEvt = evts.find(e => /网络攻击|数据泄露/.test(txtOf(e)));
  check('网络攻击类事件利好含网络安全', !cyberEvt || (cyberEvt.bullConcepts || []).includes('网络安全'),
    cyberEvt ? JSON.stringify(cyberEvt.bullConcepts) : 'no-event');

  console.log('\n2) 浏览器：纯函数 + 旧数据校正渲染');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
  await page.route(u => /^(https?:)?\/\/(gtimg\.cn|eastmoney\.com|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|qt\.gtimg\.cn|proxy\.finance\.qq\.com|ifzq\.gtimg\.cn)/.test(u.href), r => r.abort());

  // 刻意喂「旧错误标签」：与用户截图一致（利好 AI算力/半导体/国产替代，利空 传统软件）
  await page.route(u => u.href.includes('/data/hot-topics/breaking-events.json'), r => r.fulfill(json({
    generatedAt: '2026-12-04 09:30', autoCount: 1,
    events: [{
      id: 'test-quantum-encrypt',
      title: 'OpenAI、Anthropic、微软紧急呼吁升级至高级加密方案',
      summary: '多家美国科技企业深夜联合发出罕见倡议，呼吁各类机构尽快加速迁移至新一代加密标准，采用后量子密码，抵御先进量子计算机潜在风险。',
      tag: '科技/AI', region: '美国', concept: 'aiCapex',
      time: '2026-12-04 09:20', datetime: '2026-12-04 09:20', source: '新浪7×24',
      bullConcepts: ['AI算力', '半导体', '国产替代'], bearConcepts: ['传统软件'],
      bullIndustries: ['半导体', 'AI应用', '算力基础设施'], bearIndustries: ['传统IT服务'],
      heat: 59, momentum: 50, _auto: true
    }]
  })));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#auth-gate', { timeout: 20000 });
  await page.evaluate(async pw => { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }, ADMIN_PW);
  await page.waitForFunction(() => !document.getElementById('auth-gate') && document.getElementById('app').__vue_app__, { timeout: 60000 });
  await page.locator('.nav-item', { hasText: '热门板块' }).click();
  await page.waitForSelector('.infl-event-list', { timeout: 30000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.inflSubjectTags === 'function';
  }, null, { timeout: 60000 });

  const r = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const T = t => p.inflSubjectTags(t);
    const fixed = p.inflApplySubject({
      title: 'OpenAI、Anthropic、微软紧急呼吁升级至高级加密方案',
      summary: '呼吁各类机构尽快加速迁移至新一代加密标准，采用后量子密码，抵御先进量子计算机潜在风险。',
      bullConcepts: ['AI算力', '半导体', '国产替代'], bearConcepts: ['传统软件'],
      bullIndustries: ['半导体', 'AI应用', '算力基础设施'], bearIndustries: ['传统IT服务']
    });
    return {
      quantum: T('OpenAI、Anthropic、微软紧急呼吁升级至高级加密方案，采用后量子密码'),
      rsa: T('知情人士：技术突破并未攻破RSA-2048加密技术'),
      btcDown: T('量子安全担忧升温，比特币暴跌13%'),
      btcUp: T('比特币突破12万美元再创新高'),
      chipCtrl: T('美国对量子技术实施出口管制，限制芯片出口'),
      cyber: T('DoorDash披露遭AI驱动的网络攻击，部分用户信息泄露'),
      fixed: { bull: fixed.bullConcepts, bear: fixed.bearConcepts, bullInd: fixed.bullIndustries, bearInd: fixed.bearIndustries },
      cards: [...document.querySelectorAll('.infl-card, .infl-event')].map(n => (n.innerText || '').replace(/\s+/g, ' ').slice(0, 260)),
      ev: (() => {
        const list = Array.isArray(p.futureEvents) ? p.futureEvents : [];
        const e = list.find(x => /紧急呼吁升级至高级加密方案/.test(String(x.title || '')));
        return e ? {
          title: String(e.title).slice(0, 40), auto: e.auto, _auto: e._auto,
          bull: e.bullConcepts, bear: e.bearConcepts, bullInd: e.bullIndustries,
          sumLen: String(e.summary || '').length, sum: String(e.summary || '').slice(0, 80), concept: e.concept
        } : null;
      })()
    };
  });

  check('后量子加密新闻 → 主体量子科技(利好)', r.quantum.bull[0] === '量子科技', JSON.stringify(r.quantum));
  check('RSA 加密新闻 → 主体量子科技(利好)', r.rsa.bull[0] === '量子科技', JSON.stringify(r.rsa));
  check('比特币暴跌 → 数字货币(利空)且量子科技仍利好',
    r.btcDown.bear.includes('数字货币') && r.btcDown.bull[0] === '量子科技', JSON.stringify(r.btcDown));
  check('比特币新高 → 数字货币(利好)', r.btcUp.bull.includes('数字货币') && !r.btcUp.bear.includes('数字货币'), JSON.stringify(r.btcUp));
  check('量子技术出口管制 → 量子科技(利空)', r.chipCtrl.bear.includes('量子科技'), JSON.stringify(r.chipCtrl));
  check('网络攻击 → 网络安全(利好)', r.cyber.bull.includes('网络安全'), JSON.stringify(r.cyber));
  check('旧错误标签被校正：量子科技排利好第一',
    r.fixed.bull[0] === '量子科技' && r.fixed.bull.includes('网络安全'), JSON.stringify(r.fixed));
  check('校正后利空不再误伤量子/网安', !r.fixed.bear.includes('量子科技') && !r.fixed.bear.includes('网络安全'), JSON.stringify(r.fixed));
  check('行业同步校正为电子/计算机/通信', r.fixed.bullInd.includes('电子') && r.fixed.bullInd.includes('计算机'), JSON.stringify(r.fixed.bullInd));
  check('页面渲染出卡片且利好区出现量子科技',
    r.cards.some(t => t.includes('量子科技')), JSON.stringify({ ev: r.ev, cards: r.cards }).slice(0, 900));
  check('无未捕获 JS 异常', errors.length === 0, errors.slice(0, 3).join('; '));

  await browser.close();
  srv.close();

  console.log('\n========================================');
  console.log(`[RESULT] ${pass}/${pass + fail} 通过` + (fail === 0 ? '  ALL GREEN' : '  HAS FAILURES'));
  process.exitCode = fail === 0 ? 0 : 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
