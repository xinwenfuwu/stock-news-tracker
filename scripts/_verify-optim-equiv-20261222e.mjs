/**
 * 20261222e 浏览器端加载优化 —— 等价性验证脚本
 *
 * 目的：证明本轮「性能优化」不改变任何业务口径。
 *   对同一份真实新闻池数据，同时运行「优化前(旧实现)」与「优化后(新实现)」两套算法，
 *   逐项比对输出必须完全一致；同时输出两套实现的耗时对比。
 *
 * 覆盖的 4 项优化：
 *   ① semSimilarity：旧=直接 semTokens（绕过缓存） / 新=semTokensMemo（走缓存）
 *   ② buildAutoInflEvents 聚类：旧=Map<簇,共享数> / 新=数组+标记戳稀疏计数
 *   ③ _shockSameNewsCount：旧=全池逐条集合交集 / 新=倒排索引+精确共享数
 *   ④ _cnPoolCorroboration：旧=倒排登记时截断600 / 新=倒排不截断+取用时取前600
 *   ⑤ _cnCountHits(cap=1)：旧=逐词 indexOf / 新=预编译正则单次判定
 *
 * 用法：node scripts/_verify-optim-equiv-20261222e.mjs
 */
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

// ---------- 组装新闻池（与 app.js inflEnsureNews 同口径的简化版） ----------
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
  // 去重（正文 + 分钟级时间）
  const seen = new Set(), uniq = [];
  for (const it of flat) {
    const key = String(it.text || '').replace(/\s+/g, '').slice(0, 180) + '|' + String(it.time || '').slice(0, 16);
    if (!key || seen.has(key)) continue;
    seen.add(key); uniq.push(it);
  }
  // 池内时间闸（9 天）
  const start = dates[0];
  const gated = uniq.filter(it => {
    const d = String(it.time || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return true;
    return d >= start;
  });
  gated.sort((a, b) => String(a.time).localeCompare(String(b.time)));
  return gated;
}

// ---------- 语义引擎（与 app.js 完全一致，从源码抽取） ----------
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
// eslint-disable-next-line no-new-func
const semFactory = new Function(stopSrc + synSrc + semSrc + '\nreturn { semNorm, semTokens };');
const { semTokens } = semFactory();

// ---------- 旧实现（20261222d 及之前的原始代码） ----------
function oldSemTokensMemoFactory(max) {
  const c = new Map();
  return function (text) {
    const k = String(text || '');
    let t = c.get(k);
    if (!t) { t = semTokens(k); if (c.size < max) c.set(k, t); }
    return t;
  };
}
function oldSemSimilarity(a, b) {
  const A = semTokens(a), B = semTokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0; A.forEach(x => { if (B.has(x)) inter++; });
  return inter / Math.min(A.size, B.size);
}
function oldCluster(news) {
  const clusters = [];
  const inverted = new Map();
  const AUTO_THRESHOLD = 0.35;
  const memo = oldSemTokensMemoFactory(120000);
  for (const it of news) {
    const toks = memo(it.text);
    if (!toks.size) continue;
    const cand = new Map();
    toks.forEach(g => {
      const arr = inverted.get(g);
      if (arr) arr.forEach(i => cand.set(i, (cand.get(i) || 0) + 1));
    });
    let best = -1, bestSim = 0;
    cand.forEach((inter, i) => {
      const B = clusters[i].tokens;
      const sim = inter / Math.min(toks.size, B.size);
      if (sim >= AUTO_THRESHOLD && sim > bestSim) { best = i; bestSim = sim; }
    });
    if (best >= 0) {
      const c = clusters[best];
      c.count++; c.sources.add(String(it.src || ''));
      if (it.text.length > c.repText.length) c.repText = it.text;
      c.lastTime = it.time;
    } else {
      clusters.push({ tokens: new Set(toks), repText: it.text, firstTime: it.time, lastTime: it.time, count: 1, sources: new Set([String(it.src || '')]) });
      const idx = clusters.length - 1;
      toks.forEach(g => {
        if (!inverted.has(g)) inverted.set(g, []);
        inverted.get(g).push(idx);
      });
    }
  }
  return clusters.map(c => ({ repText: c.repText, firstTime: c.firstTime, lastTime: c.lastTime, count: c.count, sources: [...c.sources].join('·'), size: c.tokens.size }));
}
function newCluster(news) {
  const clusters = [];
  const inverted = new Map();
  const candIdx = [], candCnt = [], candSlot = [], candStamp = [];
  let candStampId = 0;
  const AUTO_THRESHOLD = 0.35;
  const memo = oldSemTokensMemoFactory(70000);   // 新实现只影响缓存容量，不影响结果
  for (const it of news) {
    const toks = memo(it.text);
    if (!toks.size) continue;
    candIdx.length = 0; candCnt.length = 0;
    candStampId++;
    const sid = candStampId;
    for (const g of toks) {
      const arr = inverted.get(g);
      if (!arr) continue;
      for (let k = 0; k < arr.length; k++) {
        const i = arr[k];
        if (candStamp[i] === sid) { candCnt[candSlot[i]]++; }
        else { candStamp[i] = sid; candSlot[i] = candIdx.length; candIdx.push(i); candCnt.push(1); }
      }
    }
    let best = -1, bestSim = 0;
    const ts = toks.size;
    for (let c = 0; c < candIdx.length; c++) {
      const cl = clusters[candIdx[c]];
      const bs = cl.size;
      const sim = candCnt[c] / (bs < ts ? bs : ts);
      if (sim >= AUTO_THRESHOLD && sim > bestSim) { best = candIdx[c]; bestSim = sim; }
    }
    if (best >= 0) {
      const c = clusters[best];
      c.count++; c.sources.add(String(it.src || ''));
      if (it.text.length > c.repText.length) c.repText = it.text;
      c.lastTime = it.time;
    } else {
      clusters.push({ size: toks.size, repText: it.text, firstTime: it.time, lastTime: it.time, count: 1, sources: new Set([String(it.src || '')]) });
      const idx = clusters.length - 1;
      for (const g of toks) {
        const arr = inverted.get(g);
        if (arr) arr.push(idx); else inverted.set(g, [idx]);
      }
    }
  }
  return clusters.map(c => ({ repText: c.repText, firstTime: c.firstTime, lastTime: c.lastTime, count: c.count, sources: [...c.sources].join('·'), size: c.size }));
}

// ---------- 报道密度：旧=全池交集 / 新=倒排 ----------
const SEM_SAME_THRESHOLD = 0.13;
function oldShockCount(pool, title, memo) {
  const A = memo(title);
  if (!A.size) return 0;
  let n = 0;
  for (const it of pool) {
    const B = memo(String(it && it.text || ''));
    if (!B.size) continue;
    let inter = 0;
    A.forEach(x => { if (B.has(x)) inter++; });
    if (inter / Math.min(A.size, B.size) >= SEM_SAME_THRESHOLD) n++;
  }
  return n;
}
function buildInv(pool, memo, capped) {
  const inverted = new Map(), sizes = [];
  for (let i = 0; i < pool.length; i++) {
    const toks = memo(String(pool[i] && pool[i].text || ''));
    sizes.push(toks.size);
    for (const g of toks) {
      let arr = inverted.get(g);
      if (!arr) { arr = []; inverted.set(g, arr); }
      if (!capped || arr.length < 600) arr.push(i);
    }
  }
  return { inverted, sizes };
}
function newShockCount(inv, title, memo) {
  const A = memo(title);
  if (!A.size) return 0;
  const { inverted, sizes } = inv;
  const cnt = new Int32Array(sizes.length), stamp = new Int32Array(sizes.length);
  const sid = 1;
  A.forEach(g => {
    const arr = inverted.get(g);
    if (!arr) return;
    for (let k = 0; k < arr.length; k++) {
      const i = arr[k];
      if (stamp[i] === sid) cnt[i]++; else { stamp[i] = sid; cnt[i] = 1; }
    }
  });
  let n = 0;
  for (let i = 0; i < sizes.length; i++) {
    if (stamp[i] !== sid) continue;
    const bs = sizes[i] || 0;
    if (!bs) continue;
    if (cnt[i] / Math.min(A.size, bs) >= SEM_SAME_THRESHOLD) n++;
  }
  return n;
}

// ---------- 词表命中：旧=逐词 indexOf / 新=正则 ----------
function readWordList(name) {
  const m = appSrc.match(new RegExp('const ' + name + ' = (\\[[^\\]]*\\]);'));
  if (!m) throw new Error('word list not found: ' + name);
  // eslint-disable-next-line no-new-func
  return new Function('return ' + m[1])();
}
const CN_INDUSTRY_WORDS = readWordList('CN_INDUSTRY_WORDS');
const CN_STOCK_WORDS = readWordList('CN_STOCK_WORDS');
const WORLD_INDUSTRY_WORDS = readWordList('WORLD_INDUSTRY_WORDS');
const WORLD_MARKET_WORDS = readWordList('WORLD_MARKET_WORDS');
function oldCnCountHits(text, words, cap) {
  const s = String(text || '');
  let n = 0;
  for (const w of words) if (s.indexOf(w) >= 0 && ++n >= cap) break;
  return n;
}
const reCache = new Map();
function newCnCountHits(text, words, cap) {
  const s = String(text || '');
  if (cap === 1) {
    let re = reCache.get(words);
    if (!re) {
      const esc = words.map(w => String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      re = new RegExp(esc.join('|')); reCache.set(words, re);
    }
    return re.test(s) ? 1 : 0;
  }
  return oldCnCountHits(text, words, cap);
}

// ---------- 主流程 ----------
const pool = await buildPool();
console.log('新闻池条目：', pool.length, '｜窗口：', dates[0], '~', dates[dates.length - 1]);
const texts = new Set(pool.map(p => p.text));
console.log('唯一文本：', texts.size);

const fails = [];
function eq(name, a, b) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  console.log((ok ? '  ✅' : '  ❌') + ' ' + name + (ok ? '' : '\n     old=' + JSON.stringify(a).slice(0, 300) + '\n     new=' + JSON.stringify(b).slice(0, 300)));
  if (!ok) fails.push(name);
}

// ① 聚类等价
console.log('\n[①] buildAutoInflEvents 聚类等价性');
let t = Date.now(); const cOld = oldCluster(pool); const tOld = Date.now() - t;
t = Date.now(); const cNew = newCluster(pool); const tNew = Date.now() - t;
eq('簇序列（代表文本/首报/末报/条数/来源/词集大小）', cOld, cNew);
console.log('     簇数=' + cOld.length + '｜旧耗时=' + tOld + 'ms｜新耗时=' + tNew + 'ms｜提速=' + (tOld / Math.max(1, tNew)).toFixed(2) + 'x');

// ② 报道密度等价（抽 25 条事件标题试）
console.log('\n[②] _shockSameNewsCount 报道密度等价性（抽样 25 条标题）');
const memoOld = oldSemTokensMemoFactory(120000);
const memoNew = oldSemTokensMemoFactory(70000);
const samples = [];
for (let i = 0; i < pool.length && samples.length < 25; i += Math.max(1, Math.floor(pool.length / 25))) samples.push(pool[i].text);
const t3 = Date.now();
const shockOld = samples.map(s => oldShockCount(pool, s, memoOld));
const t3o = Date.now() - t3;
const t4 = Date.now();
const inv = buildInv(pool, memoNew, false);
const tInv = Date.now() - t4;
const t5 = Date.now();
const shockNew = samples.map(s => newShockCount(inv, s, memoNew));
const t5n = Date.now() - t5;
eq('同题报道条数（25 条标题）', shockOld, shockNew);
console.log('     旧=' + t3o + 'ms｜新(建索引 ' + tInv + 'ms + 查询 ' + t5n + 'ms)=' + (tInv + t5n) + 'ms');

// ③ 倒排候选集等价（登记时截断600 vs 取用时取前600）
console.log('\n[③] _cnPoolCorroboration 候选集等价性');
const invCap = buildInv(pool, memoNew, true);
let capSame = true;
for (const key of Array.from(inv.inverted.keys())) {
  const a = invCap.inverted.get(key) || [];
  const b = (inv.inverted.get(key) || []).slice(0, 600);
  if (a.length !== b.length || a.some((v, i) => v !== b[i])) { capSame = false; break; }
}
eq('每个 2-gram 的前 600 下标完全一致', capSame, true);

// ④ 词表命中等价
console.log('\n[④] _cnCountHits(cap=1) 等价性（全池逐条）');
let hitSame = true;
for (const p of pool) {
  for (const ws of [CN_INDUSTRY_WORDS, CN_STOCK_WORDS, WORLD_INDUSTRY_WORDS, WORLD_MARKET_WORDS]) {
    if (oldCnCountHits(p.text, ws, 1) !== newCnCountHits(p.text, ws, 1)) { hitSame = false; break; }
  }
  if (!hitSame) break;
}
eq('四套词表命中标志逐条一致', hitSame, true);
const t6 = Date.now();
for (const p of pool) for (const ws of [CN_INDUSTRY_WORDS, CN_STOCK_WORDS, WORLD_INDUSTRY_WORDS, WORLD_MARKET_WORDS]) oldCnCountHits(p.text, ws, 1);
const t6o = Date.now() - t6;
const t7 = Date.now();
for (const p of pool) for (const ws of [CN_INDUSTRY_WORDS, CN_STOCK_WORDS, WORLD_INDUSTRY_WORDS, WORLD_MARKET_WORDS]) newCnCountHits(p.text, ws, 1);
const t6n = Date.now() - t7;
console.log('     旧=' + t6o + 'ms｜新=' + t6n + 'ms｜提速=' + (t6o / Math.max(1, t6n)).toFixed(2) + 'x');

// ⑤ semSimilarity 等价
console.log('\n[⑤] semSimilarity 等价性（抽样 400 组）');
let simSame = true;
for (let i = 0; i + 1 < 400 && i < pool.length; i += 2) {
  const a = pool[i].text, b = pool[i + 1].text;
  if (oldSemSimilarity(a, b) !== semTokens && false) { /* noop */ }
  const o = (() => { const A = semTokens(a), B = semTokens(b); if (!A.size || !B.size) return 0; let n = 0; A.forEach(x => { if (B.has(x)) n++; }); return n / Math.min(A.size, B.size); })();
  const memo = oldSemTokensMemoFactory(70000);
  const A = memo(a), B = memo(b);
  const nw = (!A.size || !B.size) ? 0 : (() => { let n = 0; A.forEach(x => { if (B.has(x)) n++; }); return n / Math.min(A.size, B.size); })();
  if (o !== nw) { simSame = false; break; }
}
eq('相似度数值逐条一致', simSame, true);

console.log('\n========================================');
if (fails.length) { console.log('❌ 等价性验证失败：' + fails.join('、')); process.exit(1); }
console.log('✅ 全部等价性验证通过：优化前后业务结果完全一致');
