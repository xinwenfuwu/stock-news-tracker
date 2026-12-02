/* ============================================================
 * e2e-notice-copy-20261202b.mjs
 * 纯文案版本：用户须知弹窗三处文字逐字替换，不触碰任何业务逻辑。
 *  ①限时优惠 10% 费用 -> 20%（按千位数）会员费；
 *  ②第一条 -> 「共识群体基数」文案；
 *  ③第二条 -> 「不要贷款/杠杆 + 好工具」文案；第三条保持原样。
 * 用法：node scripts/e2e-notice-copy-20261202b.mjs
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
const VER = '20261202b';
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

const PROMO = '介绍新增股友，可获得新股友 20% （按千位数）会员费的优惠奖励，直至新股友退出为止。';
const ONE_A = '一个人，共识一个事物或者股票，是不会涨的，10个人…1万个，1亿个人';
const ONE_B = '共识的群体基数越大，是股票上涨或下跌的必要条件';
const TWO = '不要去贷款，不要做杠杆；投资国家大力推广的，国家当下急迫的，有价值的好股。买好股票，性价比高的股票；用好的工具，对于小白进去股市，就如小白进入你的行业，第一件事一定是好的炒股信息工具，如果你入行理发师，你的第一件事一定是买个好用的剪刀，顶尖理发师的剪刀需要上万块，梁圣因为研究出了好的工具deepseek，所以做到从10万赚到一百多亿。';
const THREE = '悟道以后，切勿宣传本网站，切勿告诉别人自己的大道之法，自悟之道别人学不得，切勿害人害己，自由以后，请帮助更多需要帮助的人，鼓励股友之间相互学习参悟，愿诸君早日悟道。';
const norm = s => String(s || '').replace(/\s+/g, '').replace(/<[^>]+>/g, '');

async function main() {
  console.log('0) 静态接线检查');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const authTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('版本戳统一为 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('auth-boot ASSET_V=' + VER, authTxt.includes("var ASSET_V = '" + VER + "'"));
  check('优惠文案已替换', norm(indexTxt).includes(norm(PROMO)));
  check('第一条文案已替换', norm(indexTxt).includes(norm(ONE_A)) && norm(indexTxt).includes(norm(ONE_B)));
  check('第二条文案已替换', norm(indexTxt).includes(norm(TWO)));
  check('旧文案已清零', !indexTxt.includes('10%</b> 费用的优惠奖励') && !indexTxt.includes('确定方向：当价值作用') && !indexTxt.includes('综合过程：股票利润'));
  check('第三条原文未变', norm(indexTxt).includes(norm(THREE)));

  console.log('1) 真浏览器：打开用户须知弹窗逐条核对');
  const { srv, port } = await serveStatic(ROOT);
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
    if (fs.existsSync(VUE_LOCAL)) await page.route('**unpkg.com/**', r => r.fulfill({ path: VUE_LOCAL, contentType: 'text/javascript' }));
    await page.route(u => /(eastmoney\.com|proxy\.finance\.qq\.com|qt\.gtimg\.cn|ifzq\.gtimg\.cn|workers\.dev|api\.github\.com|news\.10jqka\.com\.cn|vip\.stock\.finance\.sina\.com\.cn)/.test(u.href), r => r.abort());
    await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'commit', timeout: 60000 });
    await page.waitForSelector('#auth-gate', { timeout: 20000 }).catch(() => {});
    await page.evaluate(async (pw) => {
      if (window.Auth && window.AuthUI) { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }
    }, ADMIN_PW).catch(() => {});
    await page.waitForFunction(() => !!(document.getElementById('app') || {}).__vue_app__, null, { timeout: 60000 }).catch(() => {});
    const mounted = await page.evaluate(() => !!(document.getElementById('app') || {}).__vue_app__);
    if (!mounted) throw new Error('Vue app 未挂载');
    await page.evaluate(() => { window.proxy = () => document.getElementById('app').__vue_app__._container._vnode.component.proxy; });
    await page.evaluate(() => window.proxy().openUserNotice());
    await page.waitForSelector('.notice-modal .notice-promo p', { state: 'attached', timeout: 10000 });

    const dom = await page.evaluate(() => {
      const q = s => document.querySelector(s);
      const items = [...document.querySelectorAll('.notice-body .notice-item')];
      return {
        promo: q('.notice-promo p') && q('.notice-promo p').textContent,
        title: q('.notice-promo-title') && q('.notice-promo-title').textContent,
        one: items[0] && items[0].querySelector('.notice-text').textContent,
        two: items[1] && items[1].querySelector('.notice-text').textContent,
        three: items[2] && items[2].querySelector('.notice-text').textContent,
        idx: items.map(x => x.querySelector('.notice-idx') && x.querySelector('.notice-idx').textContent.trim())
      };
    });
    check('弹窗标题保持 🎁 限时优惠活动', norm(dom.title).includes('限时优惠活动'), String(dom.title));
    check('弹窗优惠文案逐字一致', norm(dom.promo) === norm(PROMO), String(dom.promo));
    check('第一条两行逐字一致', norm(dom.one) === norm(ONE_A + ONE_B), String(dom.one));
    check('第二条长文案逐字一致', norm(dom.two) === norm(TWO), String(dom.two));
    check('第三条未变', norm(dom.three) === norm(THREE), String(dom.three));
    check('序号仍为一/二/三', dom.idx.join('') === '一二三', JSON.stringify(dom.idx));
    check('无未捕获 JS 异常', errors.length === 0, errors.slice(0, 2).join('; '));

    console.log('2) 关闭按钮仍可用');
    await page.evaluate(() => document.querySelector('.notice-modal .modal-actions button').click());
    const closed = await page.evaluate(() => window.proxy().userNoticeModal.show === false);
    check('点「我已阅读」可关闭弹窗', closed);
  } finally {
    await browser.close();
    srv.close();
  }
  console.log('\n结果：' + pass + '/' + (pass + fail) + ' 通过' + (fail ? '，失败 ' + fail : '，全绿'));
  if (fail) process.exit(1);
}
main().catch(e => { console.error('[NG] ' + (e && e.stack || e)); process.exit(1); });
