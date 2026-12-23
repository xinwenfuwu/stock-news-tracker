/* 增量停翻逻辑验证：注入 mock fetch，验证新浪/同花顺/东财三路
 *  设计口径：落盘时间为分钟精度，锚点=已落盘最新时间；停翻用「整页 < 锚点」，
 *  即与锚点同分钟(>=)时仍继续翻，宁可多翻1页也不漏同分钟新条目，落盘按 id 去重。
 *  因此增量生效的标志是：翻页数远小于最大页数(24/40/30)，而非恰好 1 页。 */
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcPath = join(__dirname, 'fetch-hot-topics.mjs');
const modPath = join(__dirname, '_incr_test_mod.mjs');
const src = readFileSync(srcPath, 'utf8');
const patched = src.replace(
  /main\(\)\.catch\(e => \{ console\.error\(e\); process\.exit\(1\); \}\);\s*$/,
  'export { fetchSinaBriefs, fetchThsFullBriefs, fetchEmFullBriefs, maxBriefTime };'
);
if (patched === src) throw new Error('替换 main() 调用失败');
writeFileSync(modPath, patched, 'utf8');

const DATE = '2026-12-24';
const ts = (hh, mm) => Math.floor(Date.parse(`${DATE}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+08:00`) / 1000);
const bj = (hh, mm) => `${DATE} ${hh}:${String(mm).padStart(2, '0')}`;

let pages = {};        // page -> array
let calls = [];
let wrap = (arr) => JSON.stringify(arr);
globalThis.fetch = async (url) => {
  const pq = /[?&]page=(\d+)/.exec(url);
  const ph = /_(\d+)_\.html$/.exec(url);
  const p = Number(pq ? pq[1] : (ph ? ph[1] : 1));
  calls.push(p);
  if (process.env.DEBUG_INCR) console.log('  FETCH', url, '-> p=', p, 'n=', (pages[p] || []).length);
  const body = wrap(pages[p] || []);
  return {
    ok: true, status: 200,
    json: async () => JSON.parse(body),
    arrayBuffer: async () => Buffer.from(body, 'utf8')
  };
};
const origSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, _ms, ...a) => origSetTimeout(fn, 0, ...a);

let mod;
try {
  mod = await import(pathToFileURL(modPath).href + '?t=' + Date.now());
} finally {
  unlinkSync(modPath);
}

let pass = 0, fail = 0;
const lines = [];
function ok(name, cond, detail) {
  if (cond) { pass++; lines.push(`PASS  ${name}`); }
  else { fail++; lines.push(`FAIL  ${name}  ${detail || ''}`); }
}

// 每页50条，时间倒序；stepSec 控制页内跨度
const sinaPage = (startTs, stepSec) => Array.from({ length: 50 }, (_, i) => ({
  title: '新浪快讯 ' + startTs + '-' + i, ctime: startTs - i * stepSec,
  docid: 'd' + startTs + '-' + i, url: 'https://sina/' + i
}));
const thsPage = (startTs, stepSec) => ({ data: { list: Array.from({ length: 50 }, (_, i) => ({
  ctime: startTs - i * stepSec, title: '同花顺快讯 ' + startTs + '-' + i,
  id: 't' + startTs + '-' + i, url: 'https://ths/' + i
})) } });
const emPage = (startTs, stepSec) => Array.from({ length: 50 }, (_, i) => {
  const s = startTs - i * stepSec;
  const hh = Math.floor((s - ts('00', 0)) / 3600);
  const mm = Math.floor((((s - ts('00', 0)) % 3600) + 3600) % 3600 / 60);
  return {
    showtime: `${DATE} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    title: '东财快讯 ' + s + '-' + i, digest: '',
    id: 'e' + s + '-' + i, url_unique: 'https://em/' + i
  };
});

const cases = [
  ['新浪', (_date, anchor) => mod.fetchSinaBriefs(anchor), sinaPage, 24, (a) => JSON.stringify({ result: { data: a } })],
  ['同花顺', (date, anchor) => mod.fetchThsFullBriefs(date, anchor), thsPage, 40, (a) => JSON.stringify(a)],
  ['东财', (date, anchor) => mod.fetchEmFullBriefs(date, anchor), emPage, 30, (a) => JSON.stringify({ LivesList: a })]
];

for (const [name, fn, mkPage, maxPages, wrapFn] of cases) {
  wrap = wrapFn;
  // 场景1：无新增（页内最新 == 锚点 10:00，第2页起 < 锚点）→ 翻1~2页即停，不翻满
  calls = [];
  pages = { 1: mkPage(ts('10', 0), 60), 2: mkPage(ts('09', 10), 60) };
  let r = await fn(DATE, bj('10', 0));
  ok(`${name} 无新增时提前停翻(翻${calls.length}页 << 上限${maxPages})`, calls.length <= 2 && calls.length < maxPages, JSON.stringify(calls));
  ok(`${name} 无新增时不产生晚于锚点的新条目`, r.every(x => x.time <= bj('10', 0)), JSON.stringify(r.slice(0, 2).map(x => x.time)));

  // 场景2：有新增（10:05 出现新条目）→ 抓到新条目且翻2页停
  calls = [];
  pages = { 1: mkPage(ts('10', 5), 60), 2: mkPage(ts('09', 10), 60) };
  r = await fn(DATE, bj('10', 0));
  ok(`${name} 有新增时抓到10:05新条目`, r.some(x => x.time === bj('10', 5)), `len=${r.length} p1[0]=${JSON.stringify((Array.isArray(pages[1]) ? pages[1][0] : (pages[1]?.data?.list?.[0] || pages[1]?.LivesList?.[0])))} first=${JSON.stringify(r.slice(0, 2).map(x => x.time))} last=${JSON.stringify(r.slice(-2).map(x => x.time))} maxT=${r.reduce((m,x)=>x.time>m?x.time:m,'')}`);
  ok(`${name} 有新增时翻2页即停`, calls.length === 2, JSON.stringify(calls));

  // 场景3：同分钟边界（锚点10:00，第1页全是10:00同分钟、间隔2秒）→ 不提前停，抓回同分钟条目
  calls = [];
  pages = { 1: mkPage(ts('10', 0), 2), 2: mkPage(ts('09', 10), 60) };
  r = await fn(DATE, bj('10', 0));
  ok(`${name} 同分钟(>=锚点)继续翻页不漏抓`, calls.length === 2, JSON.stringify(calls));
  ok(`${name} 同分钟条目全部抓回(>=50条)`, r.length >= 50, 'len=' + r.length);
}

ok('maxBriefTime 取最大值', mod.maxBriefTime([{ time: bj('09', 30) }, { time: bj('10', 5) }, { time: bj('08', 0) }]) === bj('10', 5));

lines.push(`DONE  pass=${pass} fail=${fail}`);
writeFileSync(join(__dirname, '_verify-incr-20261224.txt'), lines.join('\n'), 'utf8');
if (fail) process.exitCode = 1;
