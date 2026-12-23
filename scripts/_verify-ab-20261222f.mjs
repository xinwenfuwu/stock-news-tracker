/* ============================================================
 * _verify-ab-20261222f.mjs
 * 新旧 A/B 对照验证：同一份真实新闻池数据下，
 *   旧版 app.js（20261222e 线上快照）与新版 app.js（20261222f 本轮改动）
 *   跑完整「聚类 → 影响力事件」链路，输出逐字段比对，必须完全一致。
 *
 * 本轮改动共 6 处，全部应为「口径零变化」：
 *   ① semEarliestReport 改走倒排索引
 *   ② ③ 分片粒度 256 → 32（两处）
 *   ④ seed↔auto 去重改走倒排
 *   ⑤ 聚类核心 news 过滤 → 显式循环 + 分片
 *   ⑥ 聚类核心尾部（簇事件构造 / topicMap / 主题匹配）→ 分片
 *
 * 用法：node scripts/_verify-ab-20261222f.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');
const OLD_ROOT = path.join(REPO, 'data', 'online-smoke-20261222e');   // 旧版 app.js（线上 20261222e 字节）
const NEW_ROOT = process.env.PROBE_ROOT || path.join(REPO, 'scripts', '_probe-20261222f'); // 新版 app.js + 真实数据
const PORT = 39790;
const ADMIN_PW = 'Admin@2026';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff' };

// 两个站点用不同端口，避免互相干扰
function mkServer(root, port) {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/' || p === '') p = '/index.html';
    const file = path.join(root, p);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(port, '127.0.0.1', () => r(server)));
}

const oldSrv = await mkServer(OLD_ROOT, PORT);
const newSrv = await mkServer(NEW_ROOT, PORT + 1);

const browser = await chromium.launch({ headless: true, channel: 'msedge' });

async function collect(root, port, tag) {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  // 关键：只拦截「实时快讯源」（东财 7×24 / 格隆汇 / 同花顺 / 头条热榜）——
  // 这些是每次实时抓取的，条数会随时间变化 → 池规模不一致，A/B 无法比对。
  // 其余外部请求（Gist 同步 / AI 代理）保持放行，否则 app 无法完成挂载。
  const LIVE = /newsapi\.eastmoney\.com|gelonghui|10jqka|sina\.com.*finance|finance\.sina|toutiao|api\.toutiao/i;
  await page.route(u => LIVE.test(u.href), r => r.abort()).catch(() => {});
  await page.goto('http://127.0.0.1:' + port + '/index.html#hot', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForTimeout(1200);
  await page.evaluate(async pw => {
    if (window.Auth && window.AuthUI) { await Auth.setup('admin', pw, pw); AuthUI.enterApp(); }
  }, ADMIN_PW).catch(() => {});
  await page.waitForFunction(() => {
    const el = document.getElementById('app');
    const p = el && el.__vue_app__ && el.__vue_app__._container._vnode.component.proxy;
    return !!p && typeof p.inflPoolStats === 'function';
  }, null, { timeout: 90000 });
  // 等新闻池装载完成
  let pool = null;
  for (let i = 0; i < 90; i++) {
    pool = await page.evaluate(() => {
      const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
      return p.inflPoolStats ? p.inflPoolStats() : null;
    });
    if (pool && pool.poolLen > 0) break;
    await page.waitForTimeout(1000);
  }
  console.log(`[${tag}] 池: ${pool ? pool.poolLen + ' 条 / 唯一 ' + pool.uniqueTexts + ' / ' + pool.minDate + '~' + pool.maxDate : '未就绪'}`);
  // 等异步链路（loadInfluenceAsync → loadInfluence）跑完
  await page.waitForTimeout(9000);

  const out = await page.evaluate(() => {
    const p = document.getElementById('app').__vue_app__._container._vnode.component.proxy;
    const norm = (e) => ({
      id: e.id, region: e.region, concept: e.concept, title: e.title, date: e.date,
      source: e.source, summary: e.summary, reportTime: e.reportTime, dateSource: e.dateSource,
      auto: !!e.auto, autoReports: e.autoReports, major: !!e.major, topic: e.topic || '',
      impactDays: e.impactDays, impactDir: e.impactDir, impactTarget: e.impactTarget
    });
    return {
      pool: p.inflPoolStats(),
      auto: p.buildAutoInflEvents().map(norm),
      // 20261222f：量化板块页（FGW_DETAIL_INDEX 已改为惰性构建）→ 必须逐字段一致
      fgw: {
        tree: (p.fgwTree || []).map(pv => ({
          prov: pv.prov,
          cities: (pv.cities || []).map(ct => ({
            city: ct.city,
            items: (ct.items || []).map(it => ({
              proj: it.proj, name: it.name, leader: it.leader, company: it.company,
              amt: it.amt, stage: it.stage, subject: it.subject, code: it.code,
              ind: it.ind, next: it.next, pub: it.pub, category: it.category, source: it.source
            }))
          }))
        })),
        filtered: (p.fgwFiltered || []).map(r => ({
          prov: r.prov, city: r.city, proj: r.proj, name: r.name, leader: r.leader,
          company: r.company, amt: r.amt, stage: r.stage, subject: r.subject
        }))
      },
      events: (p.inflEvents || []).map(norm),
      eventsRaw: (p.inflEvents || []).map(e => ({
        id: e.id, title: e.title, date: e.date, reportTime: e.reportTime || '', dateSource: e.dateSource,
        source: e.source, auto: !!e.auto, autoReports: e.autoReports, major: !!e.major, topic: e.topic || '',
        impactDays: e.impactDays, impactDir: e.impactDir, impactTarget: e.impactTarget,
        impactTargetInfo: e.impactTargetInfo ? JSON.stringify(e.impactTargetInfo) : '',
        impactDaysInfo: e.impactDaysInfo ? JSON.stringify(e.impactDaysInfo) : ''
      }))
    };
  });
  await ctx.close();
  return out;
}

const oldData = await collect(OLD_ROOT, PORT, '旧版 20261222e');
const newData = await collect(NEW_ROOT, PORT + 1, '新版 20261222f');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [NG] ' + name + (extra ? '  → ' + String(extra).slice(0, 300) : '')); }
}

console.log('\n===== A/B 对照 =====');
check('新闻池条目数一致', oldData.pool.poolLen === newData.pool.poolLen,
  oldData.pool.poolLen + ' vs ' + newData.pool.poolLen);
check('新闻池唯一文本数一致', oldData.pool.uniqueTexts === newData.pool.uniqueTexts,
  oldData.pool.uniqueTexts + ' vs ' + newData.pool.uniqueTexts);
check('新闻池日期跨度一致', oldData.pool.minDate === newData.pool.minDate && oldData.pool.maxDate === newData.pool.maxDate,
  oldData.pool.minDate + '~' + oldData.pool.maxDate + ' vs ' + newData.pool.minDate + '~' + newData.pool.maxDate);

const aj = JSON.stringify(oldData.auto), bj = JSON.stringify(newData.auto);
check('buildAutoInflEvents 输出逐字节一致（' + oldData.auto.length + ' 条）', aj === bj,
  aj === bj ? '' : ('长度 ' + oldData.auto.length + ' vs ' + newData.auto.length +
    '；首个差异：' + (() => {
      for (let i = 0; i < Math.min(oldData.auto.length, newData.auto.length); i++) {
        if (JSON.stringify(oldData.auto[i]) !== JSON.stringify(newData.auto[i])) {
          return '第' + i + '条 old=' + JSON.stringify(oldData.auto[i]).slice(0, 180) + ' new=' + JSON.stringify(newData.auto[i]).slice(0, 180);
        }
      }
      return '长度不同';
    })()));

const ej = JSON.stringify(oldData.eventsRaw), fj = JSON.stringify(newData.eventsRaw);
check('影响力事件列表逐字节一致（' + oldData.eventsRaw.length + ' 条）', ej === fj,
  ej === fj ? '' : ('长度 ' + oldData.eventsRaw.length + ' vs ' + newData.eventsRaw.length + '；' + (() => {
    for (let i = 0; i < Math.min(oldData.eventsRaw.length, newData.eventsRaw.length); i++) {
      if (JSON.stringify(oldData.eventsRaw[i]) !== JSON.stringify(newData.eventsRaw[i])) {
        return '第' + i + '条 old=' + JSON.stringify(oldData.eventsRaw[i]).slice(0, 220) + ' new=' + JSON.stringify(newData.eventsRaw[i]).slice(0, 220);
      }
    }
    return '长度不同';
  })()));

const fgwOld = JSON.stringify(oldData.fgw), fgwNew = JSON.stringify(newData.fgw);
check('量化板块树逐字节一致（' + oldData.fgw.tree.length + ' 省）', fgwOld === fgwNew,
  fgwOld === fgwNew ? '' : ('长度 ' + fgwOld.length + ' vs ' + fgwNew.length));

console.log('\n结果：PASS=' + pass + ' FAIL=' + fail + (fail === 0 ? '  ALL GREEN' : '  HAS FAILURES'));

await browser.close();
oldSrv.close(); newSrv.close();
process.exit(fail === 0 ? 0 : 1);
