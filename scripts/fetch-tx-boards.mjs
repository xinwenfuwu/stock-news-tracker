/* ============================================================
 * fetch-tx-boards.mjs —— 生成腾讯板块词典快照 data/tx-boards.json
 * 数据源：腾讯自选股板块排行接口（行业 hy + 概念 gn，proxy.finance.qq.com）。
 * 该接口无 CORS 头，浏览器不能直连；仓库内置快照随应用同源加载，
 * 并由 GitHub Actions（hot-topics.yml）定时刷新，保证「概念名 → pt 板块代码」映射最新。
 * 用法：node scripts/fetch-tx-boards.mjs
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, '..', 'data', 'hot-topics', 'tx-boards.json');

async function fetchPage(bt, off) {
  const url = 'https://proxy.finance.qq.com/cgi/cgi-bin/rank/pt/getRank?board_type=' + bt +
    '&sort_type=priceRatio&direct=down&offset=' + off + '&count=200&_=' + Date.now();
  const r = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Mozilla/5.0 wb-snapshot' } });
  if (!r.ok) throw new Error(bt + ' ' + off + ' -> HTTP ' + r.status);
  const j = await r.json();
  const list = j && j.data && j.data.rank_list;
  return { list: Array.isArray(list) ? list : [], total: Number((j.data && j.data.total) || 0) };
}

async function fetchType(bt) {
  const out = [];
  for (let off = 0; off < 1200; off += 200) {
    const { list, total } = await fetchPage(bt, off);
    list.forEach(x => {
      if (x && x.code && x.name) out.push({ code: String(x.code), name: String(x.name), type: bt === 'gn' ? '概念' : '行业' });
    });
    if (!list.length || (total && total <= off + list.length)) break;
  }
  return out;
}

async function main() {
  const gn = await fetchType('gn');
  const hy = await fetchType('hy');
  const seen = new Set();
  const boards = gn.concat(hy).filter(x => {
    if (seen.has(x.code)) return false;
    seen.add(x.code);
    return true;
  });
  if (boards.length < 100) throw new Error('板块词典过少：' + boards.length);
  const payload = { generatedAt: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC', source: '腾讯自选股板块排行（proxy.finance.qq.com）', total: boards.length, boards };
  fs.writeFileSync(OUT, JSON.stringify(payload), 'utf8');
  console.log('[OK] data/hot-topics/tx-boards.json 共 ' + boards.length + ' 个板块（概念 ' + gn.length + ' + 行业 ' + hy.length + '，去重后）');
}
// 20261201d：被 fetch-hot-topics.mjs 以 import 方式复用时不得退出进程，仅直接运行时才 exit(1)
const _isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
main().catch(e => { console.error('[NG] ' + e.message); if (_isMain) process.exit(1); });
