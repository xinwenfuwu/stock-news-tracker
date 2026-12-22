/* ============================================================
 * _stat_pool_10d.mjs —— 20261222d 数据层核查
 * 复刻 js/app.js 的 inflEnsureNews() 装载 + 去重 + 池内时间闸逻辑，
 * 用真实线上 data/hot-topics 数据，输出：
 *   1) 池内条目总数 / 唯一文本数（= 分词缓存 _semTokCache 条目数）
 *   2) 与旧上限 20000 的对比
 *   3) 时间闸剔除的条目明细
 *   4) 池内最早/最晚日期是否严格落在 10 天窗口内
 * 用法：node scripts/_stat_pool_10d.mjs
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'data', 'online-stat');
fs.mkdirSync(OUT, { recursive: true });

const BASE = 'https://xinwenfuwu.github.io/stock-news-tracker/data/hot-topics/';
const NEWS_POOL_DAYS = 10;

function dateOffsetISO(daysAgo) {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - Number(daysAgo || 0));
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function todayISO() { return dateOffsetISO(0); }
function inflDateRangeISO(fromISO, toISO) {
  const out = [];
  const a = new Date(String(fromISO) + 'T12:00:00');
  const b = new Date(String(toISO) + 'T12:00:00');
  for (let d = new Date(a); d <= b; d.setDate(d.getDate() + 1)) {
    out.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
  }
  return out;
}

const poolStart = dateOffsetISO(NEWS_POOL_DAYS - 1);
const today = todayISO();
const dates = inflDateRangeISO(poolStart, today).reverse();

// 本地缓存：避免反复打 GitHub Pages 被限流；404 也缓存（标记 __missing）
const CACHE = path.join(OUT, '_pool_cache');
fs.mkdirSync(CACHE, { recursive: true });
const cacheKey = f => f.replace(/[\\/:*?"<>|]/g, '_');

async function getJSON(file) {
  const ck = path.join(CACHE, cacheKey(file) + '.json');
  if (fs.existsSync(ck)) {
    try {
      const c = JSON.parse(fs.readFileSync(ck, 'utf8'));
      return c.__missing ? null : c;
    } catch (e) { /* ignore */ }
  }
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(BASE + file, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
      if (!r.ok) {
        if (r.status === 404) { fs.writeFileSync(ck, JSON.stringify({ __missing: true }), 'utf8'); return null; }
        await new Promise(s => setTimeout(s, 900)); continue;
      }
      const j = await r.json();
      fs.writeFileSync(ck, JSON.stringify(j), 'utf8');
      return j;
    } catch (e) { await new Promise(s => setTimeout(s, 900)); }
  }
  return null;
}

const files = [];
for (const d of dates) {
  files.push(d + '.json');
  files.push('briefs-今日头条-' + d + '.json');
  files.push('briefs-同花顺-' + d + '.json');
  files.push('briefs-东方财富-' + d + '.json');
  files.push('briefs-' + d + '.json');
}
files.push('toutiao-hotboard.json');

console.log('装载窗口：' + poolStart + ' ~ ' + today + '（共 ' + dates.length + ' 天）');

const flat = [];
const perFile = {};
const failed = [];
// 限并发 4：GitHub Pages 对高并发会限流/超时
const queue = files.slice();
async function worker() {
  while (queue.length) {
    const f = queue.shift();
    const j = await getJSON(f);
    if (!j) { failed.push(f); continue; }
    const before = flat.length;
    if (String(f) === 'toutiao-hotboard.json') {
      const hotTime = String(j.generatedAt || '').slice(0, 16);
      (Array.isArray(j.items) ? j.items : []).filter(h => h && h.title).slice(0, 100)
        .forEach(h => flat.push({ text: String(h.title), time: hotTime, src: String(h.source || '热榜'), _hb: true }));
    } else if (f.endsWith('.json') && !f.includes('briefs-')) {
      (j.sources || []).forEach(src => {
        (src.items || []).forEach(it => { if (it && it.text && it.time) flat.push({ text: String(it.text), time: String(it.time), src: String(src.name || '') }); });
      });
    } else {
      const srcName = String(j.sourceName || '未知源');
      (j.items || []).forEach(it => { if (it && it.text && it.time) flat.push({ text: String(it.text), time: String(it.time), src: srcName }); });
    }
    perFile[f] = flat.length - before;
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);

// 去重（正文前 180 字 + 分钟级时间）
const seen = new Set();
const uniq = [];
for (const it of flat) {
  const key = String(it.text || '').replace(/\s+/g, '').slice(0, 180) + '|' + String(it.time || '').slice(0, 16);
  if (!key || seen.has(key)) continue;
  seen.add(key);
  uniq.push(it);
}
// 池内时间闸
const gated = uniq.filter(it => {
  if (it._hb) return true;
  const d = String(it.time || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return true;
  return d >= poolStart;
});
const dropped = uniq.filter(it => !gated.includes(it));

const uniqTexts = new Set(gated.map(it => String(it.text || '')));
const dateCount = {};
gated.forEach(it => { const d = String(it.time || '').slice(0, 10); dateCount[d] = (dateCount[d] || 0) + 1; });
const dropByDate = {};
dropped.forEach(it => { const d = String(it.time || '').slice(0, 10); dropByDate[d] = (dropByDate[d] || 0) + 1; });
const srcCount = {};
gated.forEach(it => { srcCount[it.src] = (srcCount[it.src] || 0) + 1; });

const result = {
  window: { poolStart, today, days: dates.length },
  rawLoaded: flat.length,
  afterDedup: uniq.length,
  afterGate: gated.length,
  uniqueTexts: uniqTexts.size,
  oldCacheCap: 20000,
  newCacheCap: 120000,
  withinOldCap: uniqTexts.size <= 20000,
  droppedByGate: dropped.length,
  droppedByDate: dropByDate,
  poolByDate: dateCount,
  poolBySrc: srcCount,
  perFile,
  failedFiles: failed,
  sampleDropped: dropped.slice(0, 12).map(it => ({ time: it.time, src: it.src, text: String(it.text).slice(0, 50) }))
};
fs.writeFileSync(path.join(OUT, '_stat_pool_10d.json'), JSON.stringify(result, null, 2), 'utf8');
console.log(JSON.stringify({
  failedFiles: failed.length,
  rawLoaded: result.rawLoaded, afterDedup: result.afterDedup, afterGate: result.afterGate,
  uniqueTexts: result.uniqueTexts, withinOldCap: result.withinOldCap,
  droppedByGate: result.droppedByGate, droppedByDate: result.droppedByDate
}, null, 2));
