/* ============================================================
 * _verify-optim-equiv-20261222f.mjs
 * 20261222f 等价性验证：证明本轮两项优化**不改变任何业务口径**。
 *
 * 覆盖：
 *   ① semEarliestReport：旧=逐条全池集合交集 / 新=倒排索引精确共享数计数
 *   ② seed↔auto 去重：旧=逐对 semSimilarity≥0.5 / 新=倒排候选 + 精确交集计数
 *
 * 方法：对同一份真实新闻池 + 真实 seed/auto 标题，
 *      同时跑「旧实现」与「新实现」，逐条比对输出必须完全一致。
 *
 * 用法：node scripts/_verify-optim-equiv-20261222f.mjs
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = process.env.SITE_BASE || 'https://xinwenfuwu.github.io/stock-news-tracker';
const DAYS = 9;

function dateOffsetISO(n) {
  const d = new Date();
  return new Date(d.getTime() - n * 86400000).toISOString().slice(0, 10);
}
const dates = [];
for (let i = DAYS - 1; i >= 0; i--) dates.push(dateOffsetISO(i));

async function jget(rel) {
  try {
    const r = await fetch(SITE + rel, { cache: 'no-store' });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) { return null; }
}

// ---------- 组装真实新闻池（与 app.js 同口径） ----------
async function buildPool() {
  const flat = [];
  const push = (src, it) => { if (it && it.text && it.time) flat.push({ text: String(it.text), time: String(it.time), src }); };
  const jobs = [];
  for (const d of dates) {
    jobs.push(jget('/data/hot-topics/' + d + '.json').then(j => {
      if (j && j.sources) j.sources.forEach(s => (s.items || []).forEach(it => push(String(s.name || ''), it)));
    }));
    for (const nm of ['今日头条', '同花顺', '东方财富']) {
      jobs.push(jget('/data/hot-topics/briefs-' + encodeURIComponent(nm) + '-' + d + '.json').then(j => {
        if (j && j.items) j.items.forEach(it => push(String(j.sourceName || nm), it));
      }));
    }
    jobs.push(jget('/data/hot-topics/briefs-' + d + '.json').then(j => {
      if (j && j.items) j.items.forEach(it => push(String(j.sourceName || '格隆汇'), it));
    }));
  }
  await Promise.all(jobs);
  const seen = new Set(), uniq = [];
  for (const it of flat) {
    const key = String(it.text || '').replace(/\s+/g, '').slice(0, 180) + '|' + String(it.time || '').slice(0, 16);
    if (!key || seen.has(key)) continue;
    seen.add(key); uniq.push(it);
  }
  const start = dates[0];
  const gated = uniq.filter(it => {
    const d = String(it.time || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return true;
    return d >= start;
  });
  gated.sort((a, b) => String(a.time).localeCompare(String(b.time)));
  return gated;
}

// ---------- 从 app.js 提取分词实现 ----------
const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
function extractBlock(startMark, endMark) {
  const i = appSrc.indexOf(startMark);
  if (i < 0) throw new Error('not found: ' + startMark);
  const j = appSrc.indexOf(endMark, i);
  if (j < 0) throw new Error('end not found: ' + endMark);
  return appSrc.slice(i, j);
}
const stopSrc = extractBlock('const SEM_STOP_WORDS = new Set([', 'const SEM_SYNONYM = {');
const synSrc = extractBlock('const SEM_SYNONYM = {', 'function semNorm');
const semSrc = extractBlock('function semNorm(text) {', 'function semSimilarity');
const semFactory = new Function(stopSrc + synSrc + semSrc + '\nreturn { semNorm, semTokens };');
const { semTokens } = semFactory();

const memo = (() => { const c = new Map(); return t => { const k = String(t || ''); let v = c.get(k); if (!v) { v = semTokens(k); c.set(k, v); } return v; }; })();
const SEM_SAME_THRESHOLD = 0.13;

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [NG] ' + name + (extra ? '  -> ' + String(extra).slice(0, 400) : '')); }
}

// ---------- ① semEarliestReport：旧 vs 新 ----------
function oldSemEarliestReport(title, newsFlat, cutoff, th) {
  const A = memo(title);
  if (!A.size) return null;
  for (const it of newsFlat) {
    const t = String(it.time || '');
    if (t.slice(0, 10) < cutoff) continue;
    const B = memo(it.text);
    if (!B.size) continue;
    let inter = 0; A.forEach(x => { if (B.has(x)) inter++; });
    if (inter / Math.min(A.size, B.size) >= th) return t;
  }
  return null;
}
/** 新实现：倒排索引 + 精确共享数（与 app.js 20261222f 一致） */
function buildPoolIndex(pool) {
  const sizes = [], inverted = new Map();
  for (let i = 0; i < pool.length; i++) {
    const toks = memo(pool[i].text);
    sizes.push(toks.size);
    if (!toks.size) continue;
    for (const g of toks) { const arr = inverted.get(g); if (arr) arr.push(i); else inverted.set(g, [i]); }
  }
  return { sizes, inverted, len: pool.length };
}
function newSemEarliestReport(title, newsFlat, cutoff, th, idx) {
  const A = memo(title);
  if (!A.size) return null;
  const { sizes, inverted } = idx;
  const cnt = new Int32Array(idx.len), stamp = new Int32Array(idx.len);
  let sid = 0;
  const touched = [];
  const cur = ++sid;                          // 每个查询一个 sid（查询内唯一，查询间递增；必须从 1 起：
                                             // stamp 初值为 0，sid=0 会把「未计数」误判为「已计数」）
  A.forEach(g => {
    const arr = inverted.get(g);
    if (!arr) return;
    for (let k = 0; k < arr.length; k++) {
      const i = arr[k];
      if (stamp[i] === cur) cnt[i]++; else { stamp[i] = cur; cnt[i] = 1; touched.push(i); }
    }
  });
  let bestIdx = -1;
  for (let k = 0; k < touched.length; k++) {
    const i = touched[k];
    const bs = sizes[i] || 0;
    if (!bs) continue;
    if (cnt[i] / Math.min(A.size, bs) < th) continue;
    const t = String(newsFlat[i].time || '');
    if (t.slice(0, 10) < cutoff) continue;
    if (bestIdx < 0 || i < bestIdx) bestIdx = i;
  }
  return bestIdx >= 0 ? String(newsFlat[bestIdx].time || '') : null;
}

// ---------- ② seed↔auto 去重：旧 vs 新 ----------
function oldSeedDup(seedList, title) {
  // 旧：seedFiltered.some(s => semSimilarity(s.title || s.originTitle || s.title, e.title) >= 0.5)
  for (const s of seedList) {
    const A = memo(s.title || s.originTitle || s.title);
    const B = memo(title);
    if (!A.size || !B.size) continue;
    let inter = 0; A.forEach(x => { if (B.has(x)) inter++; });
    if (inter / Math.min(A.size, B.size) >= 0.5) return true;
  }
  return false;
}
function buildSeedIndex(seedList) {
  const idx = new Map(), sizes = [];
  seedList.forEach((s, si) => {
    const A = memo(s.title || s.originTitle || s.title);
    sizes.push(A.size);
    A.forEach(g => { const arr = idx.get(g); if (arr) arr.push(si); else idx.set(g, [si]); });
  });
  return { idx, sizes, len: seedList.length };
}
function newSeedDup(seedList, title, sidx) {
  const B = memo(title);
  if (!B.size || !seedList.length) return false;
  const cnt = new Int32Array(sidx.len), stamp = new Int32Array(sidx.len);
  let sid = 0;
  const cur = ++sid;
  B.forEach(g => {
    const arr = sidx.idx.get(g);
    if (!arr) return;
    for (let k = 0; k < arr.length; k++) {
      const i = arr[k];
      if (stamp[i] === cur) cnt[i]++; else { stamp[i] = cur; cnt[i] = 1; }
    }
  });
  for (let i = 0; i < seedList.length; i++) {
    if (stamp[i] !== cur) continue;
    const as = sidx.sizes[i] || 0, bs = B.size;
    if (!as || !bs) continue;
    if (cnt[i] / (as < bs ? as : bs) >= 0.5) return true;
  }
  return false;
}

// ---------- 主流程 ----------
console.log('组装真实新闻池…');
const pool = await buildPool();
console.log('池条目 ' + pool.length + '，唯一文本 ' + new Set(pool.map(x => x.text)).size + '，日期 ' + pool[0]?.time?.slice(0, 10) + ' ~ ' + pool[pool.length - 1]?.time?.slice(0, 10));
if (pool.length < 1000) { console.log('[NG] 新闻池过小，无法验证'); process.exit(1); }

console.log('\n① semEarliestReport 旧 vs 新（倒排索引）');
const idx = buildPoolIndex(pool);
const cutoff = dateOffsetISO(30);
// 用池内真实标题做探针（既是 seed 标题，也是新闻标题 → 覆盖"自己命中自己"与"不命中"两类）
const probes = [];
for (let i = 0; i < pool.length && probes.length < 120; i += Math.max(1, Math.floor(pool.length / 120))) {
  probes.push(pool[i].text.slice(0, 60));
}
probes.push('完全不存在的某个事件标题ZZZZQQQQ9988某某公司发布新款产品');
probes.push('苹果公司发布新款手机');
let diff1 = 0;
const t0 = Date.now();
for (const t of probes) {
  const a = oldSemEarliestReport(t, pool, cutoff, SEM_SAME_THRESHOLD);
  const b = newSemEarliestReport(t, pool, cutoff, SEM_SAME_THRESHOLD, idx);
  if (a !== b) { diff1++; if (diff1 <= 5) console.log('    差异: "' + t.slice(0, 40) + '" old=' + a + ' new=' + b); }
}
const t1 = Date.now();
check('semEarliestReport 旧/新输出逐条一致（' + probes.length + ' 个探针）', diff1 === 0, '差异 ' + diff1 + ' 个');
console.log('    旧实现 ' + (t1 - t0) + 'ms（' + probes.length + ' 个探针）');

// ---------- ② seed↔auto 去重 ----------
console.log('\n② seed↔auto 去重 旧 vs 新（倒排候选 + 精确交集）');
// 构造 seed 列表 = 池中每 N 条取一条（真实标题）；auto 列表 = 另一批
const seedList = [];
for (let i = 0; i < pool.length && seedList.length < 60; i += Math.max(1, Math.floor(pool.length / 60))) {
  seedList.push({ title: pool[i].text.slice(0, 60), originTitle: pool[i].text.slice(0, 60) });
}
const autoList = [];
for (let i = 7; i < pool.length && autoList.length < 400; i += Math.max(1, Math.floor(pool.length / 400))) {
  autoList.push(pool[i].text.slice(0, 60));
}
const sidx = buildSeedIndex(seedList);
let diff2 = 0, dupCount = 0;
const t2 = Date.now();
for (const at of autoList) {
  const a = oldSeedDup(seedList, at);
  const b = newSeedDup(seedList, at, sidx);
  if (a) dupCount++;
  if (a !== b) { diff2++; if (diff2 <= 5) console.log('    差异: "' + at.slice(0, 40) + '" old=' + a + ' new=' + b); }
}
const t3 = Date.now();
check('seed↔auto 去重 旧/新逐条一致（' + autoList.length + ' 条 auto × ' + seedList.length + ' seed）', diff2 === 0, '差异 ' + diff2 + ' 个');
check('去重确实命中了样本（不是全 false 的平凡等价）', dupCount > 0, 'dupCount=' + dupCount);
console.log('    旧实现 ' + (t2 - t3 + (t3 - t2)) + 'ms，新实现 ' + (t3 - t2) + 'ms（命中 ' + dupCount + ' 条）');

// ---------- ③ 静态接线 ----------
console.log('\n③ 静态接线');
check('semEarliestReport 已走倒排索引', appSrc.includes('newsFlat === _inflNewsFlat && _cnImpPoolCache.ver === _ver'));
check('seed↔auto 去重已改用 _seedDupOf', appSrc.includes('!_seedDupOf(e.title)'));
check('旧的逐对 semSimilarity 去重已移除', !appSrc.includes('!seedFiltered.some(s => semSimilarity('));
check('两处分片粒度均为 32', (appSrc.match(/tick & 31/g) || []).length === 2 && !appSrc.includes('tick & 255'));

console.log('\n结果：PASS=' + pass + ' FAIL=' + fail + (fail === 0 ? '  ALL GREEN' : '  HAS FAILURES'));
process.exit(fail === 0 ? 0 : 1);
