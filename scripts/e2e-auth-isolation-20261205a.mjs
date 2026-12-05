/* ============================================================
 * e2e-auth-isolation-20261205a.mjs
 * 验证 20261205a（用户本次明确要求）：本项目账号系统与「华旗算力服务商登录系统」完全独立。
 * 背景（用户报告）：华旗应用复用了本项目 auth-sync.js 且写死同一仓库/同一路径
 *   （data/accounts/registry.json + sichina.dpdns.org Worker），它注册同名异密码账号
 *   会经 Worker /auth/register(selfSet) 覆盖本项目账号哈希 → 串号。
 * 隔离方案：
 *   ① 前端 auth-sync.js：REGISTRY_PATH → data/accounts/registry-snt.json（本项目专属）；
 *   ② Worker：按请求 Origin 分流——本项目可信来源读写新表，其他来源（华旗）读写旧表；
 *   ③ 账号迁移：29 个账号全量迁入 registry-snt.json（用户确认全部保留）。
 * 用法：node scripts/e2e-auth-isolation-20261205a.mjs
 * ============================================================ */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const VER = '20261205a';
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

/* ---------- B. Worker Origin 路由单测：从 worker.js 抽取函数在 Node 里执行 ---------- */
function extractWorkerRouting(workerSrc) {
  const reSrc = workerSrc.match(/const TRUSTED_ORIGIN_HOST_RE = (\/.+\/);/);
  const fnSrc = workerSrc.match(/function registryPathFor\(request\) \{[\s\S]*?\n\}/);
  if (!reSrc || !fnSrc) throw new Error('worker.js 中找不到路由定义');
  const sandbox = new Function('request',
    'const TRUSTED_ORIGIN_HOST_RE = ' + reSrc[1] + ';\n' +
    'const REGISTRY_PATH = "snt";\n' +
    'const REGISTRY_PATH_LEGACY = "legacy";\n' +
    fnSrc[0] + '\nreturn registryPathFor(request);');
  return { registryPathFor: sandbox };
}
const fakeReq = origin => ({ headers: { get: k => k === 'Origin' ? origin : null } });

async function main() {
  console.log('A) 静态接线检查');
  const syncTxt = fs.readFileSync(path.join(ROOT, 'js/auth-sync.js'), 'utf8');
  const workerTxt = fs.readFileSync(path.join(ROOT, 'cloudflare-worker-prod/worker.js'), 'utf8');
  const bootTxt = fs.readFileSync(path.join(ROOT, 'js/auth-boot.js'), 'utf8');
  const indexTxt = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const regNew = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/accounts/registry-snt.json'), 'utf8'));
  const regOld = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/accounts/registry.json'), 'utf8'));

  check('auth-sync REGISTRY_PATH=registry-snt.json', syncTxt.includes("var REGISTRY_PATH = 'data/accounts/registry-snt.json';"));
  check('auth-sync 不再默认指向旧路径', !syncTxt.includes("var REGISTRY_PATH = 'data/accounts/registry.json';"));
  check('worker 双路径常量', workerTxt.includes("const REGISTRY_PATH = 'data/accounts/registry-snt.json';") && workerTxt.includes("const REGISTRY_PATH_LEGACY = 'data/accounts/registry.json';"));
  check('worker 含 registryPathFor 分流函数', workerTxt.includes('function registryPathFor(request)'));
  for (const fn of ['authRegister', 'authAdminReset', 'authAdminDelete', 'payClaim']) {
    const body = workerTxt.match(new RegExp('async function ' + fn + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}'));
    check('worker ' + fn + ' 使用 RPATH', !!body && body[0].includes('registryPathFor(request)') && !body[0].includes('ghReadJson(REGISTRY_PATH)') && !body[0].includes('ghWriteJson(REGISTRY_PATH'));
  }
  check('版本戳 auth-boot ASSET_V=' + VER, bootTxt.includes("var ASSET_V = '" + VER + "'"));
  const tags = [...new Set([...indexTxt.matchAll(/\?v=([0-9a-z]+)/g)].map(m => m[1]))];
  check('index.html 版本戳统一 ' + VER, tags.length > 0 && tags.every(t => t === VER), JSON.stringify(tags));
  check('registry-snt.json 含 29 个账号', Object.keys(regNew.accounts || {}).length === 29, 'n=' + Object.keys(regNew.accounts || {}).length);
  // 与线上旧表（迁移源）比对账号集合
  let remoteSame = false, remoteErr = '';
  try {
    const rr = await fetch('https://xinwenfuwu.github.io/stock-news-tracker/data/accounts/registry.json?_=' + Date.now(), { cache: 'no-store' });
    const rj = await rr.json();
    remoteSame = JSON.stringify(Object.keys(rj.accounts || {}).sort()) === JSON.stringify(Object.keys(regNew.accounts || {}).sort());
  } catch (e) { remoteErr = String(e); }
  check('registry-snt.json 账号集合 = 线上旧表（全量迁移）', remoteSame, remoteErr);

  console.log('B) Worker Origin 路由单测');
  const { registryPathFor } = extractWorkerRouting(workerTxt);
  const CASES = [
    ['https://xinwenfuwu.github.io', 'snt', '本项目 GitHub Pages'],
    ['https://partner-compute-system.app.workbuddy.host', 'legacy', '华旗应用'],
    ['', 'snt', '无 Origin（脚本/管理员工具直调）'],
    ['null', 'snt', 'file:// 页面（Origin=null）'],
    ['http://localhost:5173', 'snt', '本地 E2E 测试'],
    ['http://127.0.0.1:4173', 'snt', '本地回环'],
    ['https://sichina.dpdns.org', 'snt', 'Worker 自有域名'],
    ['https://stock-edge.hui-zhou.workers.dev', 'snt', 'workers.dev 自有部署'],
    ['https://evil.example.com', 'legacy', '未知外部来源']
  ];
  for (const [origin, want, label] of CASES) {
    let got = null;
    try { got = registryPathFor(fakeReq(origin)); } catch (e) { got = 'ERR:' + e.message; }
    check('Origin=' + (origin || '(空)') + ' → ' + want + '（' + label + '）', got === want, 'got=' + got);
  }

  console.log('C) 浏览器层：前端 readRegistry 走新表 + 注册/登录回归');
  const { srv, port } = await serveStatic(ROOT);
  const regHits = [];
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const page = await browser.newPage();
  await page.route('**/data/accounts/*', route => {
    regHits.push(route.request().url());
    return route.fallback();
  });
  // 屏蔽外网（新闻源/字体等），只保留本地静态
  await page.route('**/*', route => {
    const u = route.request().url();
    if (/\/data\/accounts\//.test(u)) regHits.push(u);
    if (u.startsWith('http://127.0.0.1:' + port)) return route.continue();
    return route.abort();
  });
  await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2500);
  const hasAuth = await page.evaluate(() => !!(window.Auth && window.Auth.Sync && typeof window.Auth.Sync.readRegistry === 'function'));
  check('页面加载后 Auth.Sync.readRegistry 可用', hasAuth);
  if (hasAuth) {
    const r = await page.evaluate(() => window.Auth.Sync.readRegistry().then(x => ({ ok: true, n: Object.keys((x && x.accounts) || {}).length })).catch(e => ({ ok: false, err: String(e) })));
    check('readRegistry 成功读到新表', r.ok, r.err);
    check('新表账号数=29', r.ok && r.n === 29, 'n=' + r.n);
  }
  const newHits = regHits.filter(u => u.includes('registry-snt.json'));
  const oldHits = regHits.filter(u => /registry\.json/.test(u));
  check('浏览器请求命中 registry-snt.json', newHits.length > 0, JSON.stringify(regHits.slice(0, 5)));
  check('浏览器未请求旧 registry.json', oldHits.length === 0, JSON.stringify(oldHits.slice(0, 5)));

  await browser.close();
  srv.close();
  console.log('[RESULT] pass=' + pass + ' fail=' + fail);
  fs.writeFileSync(path.join(ROOT, '_e2e_auth_iso_20261205a.json'), JSON.stringify({ pass, fail, time: new Date().toISOString() }, null, 2), 'utf8');
  process.exitCode = fail ? 1 : 0;
}
main().catch(e => { console.log('FATAL', e); process.exit(1); });
