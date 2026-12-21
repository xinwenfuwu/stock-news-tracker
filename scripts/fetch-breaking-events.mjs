/* ============================================================
 * fetch-breaking-events.mjs — 定时抓取「真实、及时」的突发 / 世界名人新闻 / 全球未来事件
 *
 * 供 GitHub Actions 使用（也可本机 `node scripts/fetch-breaking-events.mjs`）：
 *   多源 best-effort 聚合 → 词典筛选 → 真实热度/飙升信号 → 生成
 *   data/breaking-events.json、data/celebrity-news.json 与 data/hot-topics/upcoming-events.json
 *
 * 20261109e 新增「未来事件」搜索逻辑（用户反馈：当天在合肥举办的太空云产业生态大会没有出现）：
 *   · 新增结构化财经日历源（每日经济新闻财经日历，每条自带 YYYY-MM-DD），覆盖中国/美国/全球会议、
 *     政策、数据、财报、展会；再叠加现有 6 路新闻源里「将于…举行/召开/公布」且能解析出未来日期的条目。
 *   · 与人工精选底库 data/upcoming-events.json（已核实的中美全球重大事件，含太空云大会/COP31/APEC深圳/
 *     珠海航展/G20/FOMC）合并，按 2-gram 相似度去重。
 *   · 统一按「北京时间今天」过滤：date 和 endDate 都早于今天的事件直接剔除（含今日与进行中的会期）。
 *   · 输出带 scope(cn|us|world) / region / location / importance，前端可按中国/美国/全球筛选并按日期排序。
 *
 * 设计要点：
 *  1) 纯 Node 内置模块，无第三方依赖；任一新闻源失败不影响其它源。
 *  2) 全源近乎全挂（有效新闻 < 8）时 **不覆盖现有文件**，避免把页面刷空。
 *  3) 输出 { generatedAt, generatedBy, sourceCount, autoCount, events:[...] }，
 *     前端 fetchBreakingEvents / fetchCelebrityNews 已支持 j.events。
 *  4) 每条自动事件 id 由标题稳定 hash 生成 —— 同一新闻多次抓取 id 不变，
 *     前端 futureSeenIds 才能正确把「新抓到的事件」标红 🆕。
 *  5) 与人工精选底库（现有 json 中的 b 系列 / p 系列条目，含完整研判字段）按标题
 *     2-gram 相似度去重后合并：自动条目置顶，精选条目保留。
 *  6) heat / momentum 由真实信号计算，不再拍脑袋：
 *       heat     = 基础 + 跨源跨条重复提及次数 + 热榜话题相似度加成
 *       momentum = 基础 + 近 1 小时同主题出现密度 + 30 分钟内新发加成
 *  7) 头条热榜只有「话题」没有真实发生时间，因此只作热度信号，
 *     绝不作为突发/人物候选（否则会把科普、语录、榜单话题混进突发新闻）。
 *
 * 用法：node scripts/fetch-breaking-events.mjs
 * ============================================================ */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
// 20261109d：输出落在 data/hot-topics/ 下，复用现有 hot-topics.yml 的
// `git add -A data/hot-topics` 一并提交；Pages 为 legacy(main 根目录)，push 即自动发布。
// 这样无需新增/修改 .github/workflows 下的任何文件（该目录需要 workflow scope）。
const OUT_BREAK = join(ROOT, 'data', 'hot-topics', 'breaking-events.json');
const OUT_PEOPLE = join(ROOT, 'data', 'hot-topics', 'celebrity-news.json');
const OUT_UPCOMING = join(ROOT, 'data', 'hot-topics', 'upcoming-events.json');
// 20261203c：今日头条前 50 热榜独立快照（榜位 + 热度值），供前端「冲击度」新闻池计入
const OUT_HOTBOARD = join(ROOT, 'data', 'hot-topics', 'toutiao-hotboard.json');
// 人工精选底库保留在旧路径（研判字段完整），每轮从这里读取、输出到上面的新路径
const SEED_BREAK = join(ROOT, 'data', 'breaking-events.json');
const SEED_PEOPLE = join(ROOT, 'data', 'celebrity-news.json');
const SEED_UPCOMING = join(ROOT, 'data', 'upcoming-events.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const TIMEOUT = 9000;
const MAX_AUTO_BREAK = 18;   // 自动突发最多保留条数
const MAX_AUTO_PEOPLE = 24;  // 自动人物最多保留条数（20261205b：新增公司条目后候选变多）
const KEEP_HOURS = 72;       // 只保留近 72 小时的真实新闻
const MAX_AUTO_UPCOMING = 55;      // 自动未来事件最多保留条数
const UPCOMING_WINDOW_DAYS = 210;  // 未来事件窗口（约 7 个月）

/* ---------------- 基础工具 ---------------- */

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout: ' + label)), ms))
  ]);
}

async function fetchRaw(url, headers = {}) {
  const r = await withTimeout(fetch(url, {
    headers: Object.assign({
      'User-Agent': UA,
      'Accept': 'application/json,text/plain,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
    }, headers)
  }), TIMEOUT, url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.json();
}

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/** 真实 UTC 毫秒 → 北京时间 'YYYY-MM-DD HH:mm' */
function fmtBJ(ms) {
  const d = new Date(ms + 8 * 3600 * 1000);
  if (isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

/** 多源时间归一 → 真实 UTC 毫秒（无时间则用当前时间） */
function parseTs(v) {
  if (v == null || v === '') return Date.now();
  const s = String(v).trim();
  if (/^\d{10}$/.test(s)) return Number(s) * 1000;
  if (/^\d{13}$/.test(s)) return Number(s);
  // 'YYYY-MM-DD HH:mm:ss' 视为北京时间字符串：先按 UTC parse，再减 8h 得真实 UTC
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  if (m) {
    const ms = Date.parse(m[1] + 'T' + m[2] + ':00Z') - 8 * 3600 * 1000;
    if (!isNaN(ms)) return ms;
  }
  const d = Date.parse(s);
  return isNaN(d) ? Date.now() : d;
}

function cleanText(s) {
  if (s == null) return '';
  return String(s)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/^\s*财联社\d{1,2}月\d{1,2}日电[，,、：:]?\s*/, '')
    .replace(/^\s*【[^】]{1,20}】\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cut(s, n) {
  s = cleanText(s);
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

/** 快讯常见「【标题】正文」格式：优先把【】内内容作为干净标题 */
function cleanTitle(s) {
  const t = String(s || '');
  const m = t.match(/^\s*【([^】]{1,80})】/);
  return (m ? m[1] : t).trim();
}

/** 稳定 hash（djb2 → base36），用于新事件红色标识 */
function stableId(title, prefix) {
  let h = 5381;
  const s = String(title || '');
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return prefix + h.toString(36);
}

/** 中文 2-gram 相似度（用于去重 / 热榜话题匹配） */
function bigrams(s) {
  const t = String(s || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
  const set = new Set();
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
  return set;
}
function similar(a, b) {
  const A = bigrams(a), B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const g of A) if (B.has(g)) hit++;
  return hit / Math.min(A.size, B.size);
}

/* ---------------- 真实新闻源（best-effort） ----------------
 * 统一条目：{ title, summary, tsMs, url, source, hot, heatOnly }
 * heatOnly=true 的源只有话题、无真实发生时间，仅作热度信号。
 * ---------------------------------------------------------- */

async function srcSinaRoll() {
  const items = [];
  for (let page = 1; page <= 3; page++) {
    try {
      const u = `https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2516&num=50&page=${page}&_=${Date.now()}`;
      const j = await fetchRaw(u, { Referer: 'https://finance.sina.com.cn/' });
      const arr = (j && j.result && Array.isArray(j.result.data)) ? j.result.data : [];
      for (const it of arr) {
        const title = cut(it.title, 90);
        if (!title) continue;
        items.push({
          title, summary: cut(it.intro || it.title, 190),
          tsMs: parseTs(it.ctime), url: it.url || 'https://finance.sina.com.cn/',
          source: it.media_name || '新浪财经', hot: 0
        });
      }
    } catch (e) { console.warn(`  [新浪滚动 p${page}] ${e.message}`); }
  }
  return items;
}

async function srcCls() {
  try {
    const u = 'https://www.cls.cn/v1/roll/get_roll_list?app=CailianpressWeb&category=&last_time=&os=web&refresh_type=1&rn=50&sv=7.7.5&sign=d41556984a26bb242d388ce81c66a176';
    const j = await fetchRaw(u, { Referer: 'https://www.cls.cn/telegraph' });
    const arr = (j && j.data && j.data.roll_data) || [];
    return arr.map(it => {
      const raw = it.title || it.brief || it.content;
      const title = cut(raw, 90);
      return {
        title, summary: cut(it.brief || it.content || raw, 190),
        tsMs: parseTs(it.ctime || it.time),
        url: it.id ? ('https://www.cls.cn/detail/' + it.id) : 'https://www.cls.cn/telegraph',
        source: '财联社', hot: 0
      };
    }).filter(x => x.title);
  } catch (e) { console.warn('  [财联社] ' + e.message); return []; }
}

async function srcWscn() {
  try {
    const u = 'https://api-one.wallstcn.com/apiv1/content/lives?channel=global-channel&client=pc&limit=50';
    const j = await fetchRaw(u);
    const arr = (j && j.data && j.data.items) || [];
    return arr.map(it => {
      const raw = it.content_text || it.title || it.content;
      const title = cut(raw, 90);
      return {
        title, summary: cut(raw, 190),
        tsMs: parseTs(it.display_time || it.created_at || it.time),
        url: (typeof it.uri === 'string' && /^https?:/.test(it.uri)) ? it.uri : 'https://wallstreetcn.com/live/global',
        source: '华尔街见闻', hot: 0
      };
    }).filter(x => x.title);
  } catch (e) { console.warn('  [华尔街见闻] ' + e.message); return []; }
}

async function srcSina7x24() {
  try {
    const u = 'https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=50&zhibo_id=152&tag_id=0&dire=f&dpc=1&_=' + Date.now();
    const j = await fetchRaw(u, { Referer: 'https://finance.sina.com.cn/7x24/' });
    const feed = j && j.result && j.result.data && j.result.data.feed;
    const arr = (feed && feed.list) || [];
    return arr.map(it => {
      const raw = it.rich_text || it.content || it.text;
      const title = cut(raw, 90);
      return {
        title, summary: cut(raw, 190),
        tsMs: parseTs(it.create_time || it.time),
        url: it.docurl || 'https://finance.sina.com.cn/7x24/',
        source: '新浪7×24', hot: 0
      };
    }).filter(x => x.title);
  } catch (e) { console.warn('  [新浪7x24] ' + e.message); return []; }
}

async function srcToutiao() {
  try {
    const u = 'https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc';
    const j = await fetchRaw(u, { Referer: 'https://www.toutiao.com/' });
    const arr = (j && j.data) || [];
    return arr.map(it => {
      const title = cut(it.Title || it.title, 90);
      return {
        title, summary: cut(it.Title || it.title, 190),
        tsMs: Date.now(),
        url: it.Url || 'https://www.toutiao.com/',
        source: '今日头条热榜',
        hot: Number(it.HotValue || it.hot_value || 0) || 0,
        heatOnly: true
      };
    }).filter(x => x.title);
  } catch (e) { console.warn('  [头条热榜] ' + e.message); return []; }
}

async function srcGelonghui() {
  try {
    const u = 'https://www.gelonghui.com/api/live-channels/all/lives/v4';
    const j = await fetchRaw(u, { Referer: 'https://www.gelonghui.com/live' });
    let arr = (j && j.result && j.result.data) || (j && j.data) || [];
    if (!Array.isArray(arr)) arr = arr.list || arr.items || [];
    return arr.map(it => {
      const raw = it.content || it.title || it.text;
      const title = cut(raw, 90);
      return {
        title, summary: cut(raw, 190),
        tsMs: parseTs(it.created_at || it.time || it.ctime),
        url: 'https://www.gelonghui.com/live', source: '格隆汇', hot: 0
      };
    }).filter(x => x.title);
  } catch (e) { console.warn('  [格隆汇] ' + e.message); return []; }
}

// 20261205b：全球级科学/科技新闻源扩充（用户指示：OpenAI 攻克庞加莱猜想这类全球大新闻
// 财经快讯源不报道、必须能进突发池并排第一）。
async function fetchText(url, headers = {}) {
  const r = await withTimeout(fetch(url, {
    headers: Object.assign({ 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' }, headers)
  }), TIMEOUT, url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.text();
}

/** IT之家新闻列表：全球科技/科学突破第一落点（实测 OpenAI 攻克庞加莱猜想就在此源），hitcount 作热度 */
async function srcITHome() {
  try {
    const u = 'https://api.ithome.com/json/newslist/news';
    const j = await fetchRaw(u, { Referer: 'https://www.ithome.com/' });
    const arr = (j && j.newslist) || [];
    return arr.map(it => {
      const title = cut(it.title, 90);
      if (!title) return null;
      return {
        title, summary: cut(it.description || it.title, 190),
        tsMs: parseTs(it.postdate),
        url: it.url || 'https://www.ithome.com/',
        source: 'IT之家',
        hot: Number(it.hitcount || 0) || 0
      };
    }).filter(Boolean);
  } catch (e) { console.warn('  [IT之家] ' + e.message); return []; }
}

/** 百度热搜：全网热点话题（heatOnly，无真实时间，只作热度信号 / 制度级升格候选） */
async function srcBaiduHot() {
  try {
    const u = 'https://top.baidu.com/api/board?platform=wise&tab=realtime';
    const j = await fetchRaw(u, { Referer: 'https://top.baidu.com/' });
    const cards = (j && j.data && j.data.cards) || [];
    // 结构：cards[].content[].content[]（两层嵌套，实测 51 条），字段 word/url/isTop/hotScore
    const notes = cards.flatMap(c => (c && c.content) || [])
      .flatMap(c => (Array.isArray(c && c.content) && c.content.length ? c.content : [c]))
      .filter(n => n && (n.word || n.query));
    return notes.map((n, i) => {
      const title = cut(n.word || n.query, 90);
      return {
        title, summary: cut(n.word || n.query, 190),
        tsMs: Date.now(),
        url: n.url || 'https://top.baidu.com/board',
        source: '百度热搜',
        hot: Number(n.hotScore || n.hotValue || 0) || 0,
        heatOnly: true
      };
    }).filter(x => x.title);
  } catch (e) { console.warn('  [百度热搜] ' + e.message); return []; }
}

/** Google News RSS（全球新闻，GitHub Actions 服务器可直连；本机网络不通时 best-effort 跳过） */
async function srcGoogleNews() {
  try {
    const u = 'https://news.google.com/rss/search?q=' + encodeURIComponent('(OpenAI OR 人工智能 OR 科学突破 OR 数学 OR 物理学) when:2d') + '&hl=zh-CN&gl=CN&ceid=CN:zh-Hans';
    const xml = await fetchText(u);
    const out = [];
    const items = xml.split('<item>').slice(1);
    for (const seg of items) {
      const t = (seg.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/) || [])[1] || '';
      const d = (seg.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
      const l = (seg.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
      const title = cleanText(t);
      if (!title) continue;
      out.push({
        title: cut(title, 90), summary: cut(title, 190),
        tsMs: d ? parseTs(d) : Date.now(),
        url: l || 'https://news.google.com/',
        source: 'Google News', hot: 0
      });
      if (out.length >= 40) break;
    }
    return out;
  } catch (e) { console.warn('  [Google News] ' + e.message); return []; }
}

const SOURCES = [
  ['新浪滚动', srcSinaRoll], ['财联社', srcCls], ['华尔街见闻', srcWscn],
  ['新浪7×24', srcSina7x24], ['今日头条热榜', srcToutiao], ['格隆汇', srcGelonghui],
  // 20261205b：全球实时新闻源（科技/科学第一落点 + 全网热搜 + 全球新闻）
  ['IT之家', srcITHome], ['百度热搜', srcBaiduHot], ['Google News', srcGoogleNews]
];

/* ---------------- 未来事件专用：结构化财经日历（20261109e） ----------------
 * 每日经济新闻「财经日历」是服务端渲染的 HTML，每条形如
 *   <li><abbr class="time">2026-11-09</abbr><span>第31届联合国气候变化大会将于…</span></li>
 * 自带真实日期，覆盖中国宏观数据/会议、美国 CPI/FOMC/非农、全球峰会与展会，
 * 比从新闻标题里猜日期稳定得多，是「未来事件搜索」的主数据源。
 * ------------------------------------------------------------------------ */
async function srcNbdCalendar() {
  const urls = ['https://www.nbd.com.cn/??slb94', 'https://www.nbd.com.cn/'];
  for (const u of urls) {
    try {
      const r = await withTimeout(fetch(u, {
        headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*;q=0.8', 'Accept-Language': 'zh-CN,zh;q=0.9' }
      }), TIMEOUT, u);
      if (!r.ok) continue;
      const html = await r.text();
      const re = /<abbr class="time">\s*(\d{4}-\d{2}-\d{2})\s*<\/abbr>\s*<span>([\s\S]*?)<\/span>/g;
      const out = [];
      let m;
      while ((m = re.exec(html)) !== null) {
        const title = cleanText(m[2]);
        if (title.length >= 5) out.push({ date: m[1], title, source: '每日经济新闻·财经日历' });
      }
      if (out.length) return out;
    } catch (e) { console.warn('  [每经财经日历] ' + u + ' → ' + e.message); }
  }
  return [];
}

/* ---------------- 分类词典 ---------------- */

/** 突发大事件信号词（权重）；候选需累计权重 >= 4 */
const BREAK_RULES = [
  // 20261203c：制度级科技冲击（后量子密码迁移 / AI 破解加密体系）——用户明确要求必须能进突发池
  { re: /(抗量子|后量子|量子加密|量子密码|量子安全|量子攻击算法|格密码|后量子密码学|post[- ]?quantum|PQC|NIST.*(密码|加密)|quantum.*(crypt|encrypt|secur)|加密体系|密码体系|RSA-?\d{3,4}|换密码)/i, w: 12 },
  // 20261205b：全球级科学突破（用户指示：OpenAI 攻克庞加莱猜想这类全球大新闻必须进突发池并排第一）
  { re: /(猜想|证伪|数学突破|数学证明|定理|庞加莱|哥德巴赫|黎曼猜想|诺贝尔奖|菲尔兹奖|科学突破|重大发现|攻克.{0,12}(猜想|难题|世纪难题)|首次证明|核聚变|常温超导|室温超导|引力波|暗物质|外星生命|地外文明|AGI|超级智能)/i, w: 12 },
  { re: /(爆炸|袭击|遇袭|空袭|爆炸案|恐怖袭击)/, w: 5 },
  { re: /(丑闻|婚外情|私情|性侵|被捕|逮捕|起诉|定罪|辞职|下台|弹劾)/, w: 4 },
  { re: /(突发|紧急|刚刚|骤然|意外|紧急召开)/, w: 3 },
  { re: /(崩盘|熔断|暴跌|闪崩|违约|破产|清算|退市|停牌)/, w: 4 },
  { re: /(被盗|泄露|黑客|网络攻击|数据泄露|芯片失窃)/, w: 4 },
  { re: /(制裁|禁令|断供|出口管制|关税|贸易战)/, w: 3 },
  { re: /(地震|海啸|台风|洪水|火灾|坠机|沉船)/, w: 4 },
  { re: /(IPO|上市|收购|并购|重组|分拆|万亿融资|巨额融资)/, w: 3 },
  { re: /(停火|开战|战争|冲突升级|军事行动|政变)/, w: 4 },
  { re: /(降息|加息|降准|QE|量化宽松|紧急救市)/, w: 3 },
  { re: /(断交|峰会破裂|谈判破裂|退群|脱钩)/, w: 3 },
  { re: /(黄仁勋|英伟达CEO|CEO.*(辞|涉|被|承认|爆))/, w: 4 }
];

/* 20261203c：通用「制度冲击」打分（与前端 computeShock 同口径，用于抓取阶段排序）。
 * 临界 = 整条改写既有规则/标准（如后量子密码替代 RSA），取满 50；
 * 强 / 中 / 弱分别 25 / 12 / 6，累计封顶 50。以后新增其它制度级主题，
 * 只需在 SHOCK_CRITICAL_RE 里加信号词，即可自动进突发池并排到前面。 */
const SHOCK_CRITICAL_RE = /(抗量子|后量子|量子加密|量子密码|量子安全|格密码|post[- ]?quantum|PQC|NIST.*(密码|加密)|quantum.*(crypt|encrypt|secur)|加密体系|密码体系|RSA-?\d{3,4}|换密码|推翻.*制度|废除.*制度|修宪|军事政变|猜想|证伪|数学突破|数学证明|庞加莱|哥德巴赫|黎曼猜想|诺贝尔奖|菲尔兹奖|科学突破|攻克.{0,12}(猜想|难题|世纪难题)|首次证明|核聚变|常温超导|室温超导|引力波|暗物质|外星生命|AGI|超级智能)/i;
const SHOCK_STRONG_RE = /(推翻|颠覆|废止|废除|取缔|政变|修宪|退群|协议破裂|制度变革|标准更替|替代现有|淘汰现有|解禁|禁令|制裁|脱钩|断供|出口管制|量子|加密|密码|quantum|后量子)/i;
const SHOCK_MID_RE = /(改革|重构|重写|新规|监管|立法|限制|审查|调查|起诉|下台|辞职|调整|新标准|问责)/i;
const SHOCK_WEAK_RE = /(变化|变动|升级|表态|警告|争议|博弈)/i;
/* 20261221a：冲击度重构——「根本性动摇」口径（与前端 computeShock 对齐，保持 0~50 量级供入池排序）。
 * 标题主体命中根本性词典 + 现实印证动作词 → 满档；仅摘要背景提及 → 降档；
 * 个股大涨/机构言论等表象 → 封顶极低。避免肤浅新闻靠蹭词刷高、挤占根本性事件位次。 */
const FUND_CORE_RE = /(抗量子|后量子|量子加密|量子密码|量子安全|格密码|post[- ]?quantum|PQC|NIST.*(密码|加密)|quantum.*(crypt|encrypt|secur)|加密体系|密码体系|RSA-?\d{3,4}|破解.{0,10}(密码|加密|RSA)|攻破.{0,10}(密码|加密|RSA)|量子.{0,10}(破解|攻破|威胁|终结).{0,10}(密码|加密|RSA)|加密.{0,10}(被破解|被攻破|崩塌|失效)|猜想|证伪|数学突破|数学证明|庞加莱|哥德巴赫|黎曼猜想|BSD猜想|诺贝尔奖|菲尔兹奖|科学突破|攻克.{0,12}(猜想|难题|世纪难题)|首次证明|核聚变|常温超导|室温超导|引力波|暗物质|外星生命|AGI|超级智能)/i;
const FUND_REALITY_RE = /(破解|破译|替代|取代|淘汰|废止|终结|迁移|落地|实测|实证|首次|宣布|发布|通过|生效|实施|启用|泄露|被攻击|被攻陷|被入侵|网络攻击|数据泄露|漏洞|零日|勒索|攻陷|入侵|标准|量产|商用|部署)/i;
const FUND_STOCK_HYPE_RE = /(大涨|涨停|暴涨|盘中|股价|市值|涨超|拉升|创新高|机构看好|机构称|分析师|研报|目标价|评级|看好|概念股|成交额)/i;
function shockWeight(title, summary) {
  const t = String(title || '');
  const s = String(summary || '');
  const titleHit = FUND_CORE_RE.test(t);
  const reality = FUND_REALITY_RE.test(t + ' ' + s);
  const hype = FUND_STOCK_HYPE_RE.test(t);
  let w;
  if (titleHit && reality) w = 50;
  else if (titleHit) w = 38;
  else if (FUND_CORE_RE.test(s)) w = 16;      // 仅摘要背景提及 → 降档
  else w = 6;
  if (hype && !titleHit) w = Math.min(w, 8);   // 个股/机构表象 → 封顶
  return w;
}

/** 明显不是「突发新闻」的科普 / 盘点 / 常识 / 观点类 */
const NOISE_RE = /(注意事项|指南|科普|盘点|如何|怎么办|复盘|回顾|周报|日报|早报|晚报|汇总|一览|须知|攻略|小贴士|有哪些|是什么|为何|为什么|解读|点评|观察|深度|专题)/;

/* 20261205b：热榜重大事件升格候选（修订 20261203c「热榜绝不进候选」规则——用户指示：
 * OpenAI 攻克庞加莱猜想这类全球大新闻在财经快讯源不报道、只出现在热榜话题里，
 * 若热榜永远不进候选则永远漏收）。升格条件（防科普刷屏）：
 *   ① 命中全球级/制度级信号词（科学突破 + 制度冲击）；② 非 NOISE_RE 科普盘点；
 *   ③ 标题 ≥ 12 字；④ 每个热榜源最多升格 2 条。其余热榜条目仍只作热度信号。 */
const HOTBOARD_CRITICAL_RE = /(猜想|证伪|数学突破|数学证明|庞加莱|哥德巴赫|黎曼|诺贝尔奖|菲尔兹|科学突破|重大发现|攻克|首次证明|核聚变|常温超导|室温超导|引力波|暗物质|外星生命|地外文明|AGI|超级智能|抗量子|后量子|量子加密|加密体系|密码体系|PQC|修宪|军事政变|宣战|停战|核试验|紧急状态)/i;
function hotboardPromote(hbItems, now) {
  const out = [];
  const perSrc = new Map();
  for (const it of hbItems) {
    const text = String(it.title || '');
    if (text.length < 12) continue;
    if (NOISE_RE.test(text)) continue;
    if (!HOTBOARD_CRITICAL_RE.test(text) && !SHOCK_CRITICAL_RE.test(text)) continue;
    const src = String(it.source || '热榜快讯');
    const n = perSrc.get(src) || 0;
    if (n >= 2) continue;   // 每源最多 2 条
    perSrc.set(src, n + 1);
    out.push({
      title: text,
      summary: text,
      tsMs: now,
      url: it.url || '',
      source: src,
      hot: Number(it.hot) || 0,
      _promoted: true
    });
    if (out.length >= 4) break;
  }
  return out;
}

/** 世界名人（含常见别名 / 关联实体），每人最多保留 2 条，保证多样性。
 * 20261205b（用户指示）：人物页新增「目前世界最火的科技公司 + 世界前100级公司」的
 * 宣布/发言新闻追踪 —— 公司条目置顶在个人之前（含 OpenAI 的新闻优先归公司主体，
 * 而不是被「奥尔特曼」条目抢先）。 */
const PEOPLE = [
  // —— 世界最火科技公司（20261205b）——
  { name: 'OpenAI', re: /OpenAI|奥尔特曼|ChatGPT|Sora/i },
  { name: 'Anthropic', re: /Anthropic|Claude|阿莫迪/i },
  { name: '谷歌', re: /谷歌|Google|皮查伊|Gemini|DeepMind|哈萨比斯/i },
  { name: '微软', re: /微软|Microsoft|纳德拉/i },
  { name: '英伟达', re: /英伟达|NVIDIA|黄仁勋/i },
  { name: 'Meta', re: /Meta|扎克伯格|Facebook/i },
  { name: '苹果', re: /苹果|Apple|库克/i },
  { name: '特斯拉', re: /特斯拉|Tesla/i },
  { name: 'SpaceX', re: /SpaceX|星舰|星链/i },
  { name: 'xAI', re: /xAI|Grok/i },
  { name: '亚马逊', re: /亚马逊|Amazon/i },
  { name: '台积电', re: /台积电|TSMC/i },
  { name: '三星', re: /三星|Samsung/i },
  { name: '博通', re: /博通|Broadcom/i },
  { name: '甲骨文', re: /甲骨文|Oracle/i },
  { name: '英特尔', re: /英特尔|Intel/i },
  { name: 'AMD', re: /\bAMD\b|苏姿丰/i },
  { name: 'Adobe', re: /Adobe/i },
  { name: '华为', re: /华为|任正非|昇腾/i },
  { name: '字节跳动', re: /字节跳动|抖音集团|TikTok|张一鸣/i },
  { name: '腾讯', re: /腾讯|马化腾/i },
  { name: '阿里巴巴', re: /阿里巴巴|阿里集团|马云/i },
  { name: '小米', re: /小米|雷军/i },
  { name: '比亚迪', re: /比亚迪|王传福/i },
  { name: '宁德时代', re: /宁德时代/i },
  { name: '京东', re: /京东/i },
  { name: '拼多多', re: /拼多多|Temu/i },
  { name: '美团', re: /美团/i },
  { name: 'Netflix', re: /Netflix|网飞/i },
  { name: '迪士尼', re: /迪士尼|Disney/i },
  { name: '伯克希尔', re: /伯克希尔|巴菲特|Buffett/i },
  { name: '软银', re: /软银|孙正义/i },
  { name: '辉瑞', re: /辉瑞|Pfizer/i },
  { name: '强生', re: /强生|Johnson/i },
  // —— 世界名人（原有，20261205b 前已含的条目顺延在公司之后）——
  { name: '马斯克', re: /(马斯克|Musk)/i },
  { name: '黄仁勋', re: /(黄仁勋|Jensen Huang|英伟达CEO)/i },
  { name: '特朗普', re: /(特朗普|Trump)/i },
  { name: '拜登', re: /(拜登|Biden)/i },
  { name: '普京', re: /(普京|Putin)/i },
  { name: '巴菲特', re: /(巴菲特|Buffett)/i },
  { name: '奥尔特曼', re: /(奥尔特曼|Altman)/i },
  { name: '扎克伯格', re: /(扎克伯格|Zuckerberg)/i },
  { name: '库克', re: /(库克|Tim Cook)/i },
  { name: '贝佐斯', re: /(贝佐斯|Bezos)/i },
  { name: '索罗斯', re: /(索罗斯|Soros)/i },
  { name: '达利欧', re: /(达利欧|Dalio|桥水)/i },
  { name: '马化腾', re: /(马化腾)/ },
  { name: '雷军', re: /(雷军)/ },
  { name: '任正非', re: /(任正非)/ },
  { name: '余承东', re: /(余承东)/ },
  { name: '李彦宏', re: /(李彦宏)/ },
  { name: '鲍威尔', re: /(鲍威尔|Powell)/i },
  { name: '耶伦', re: /(耶伦|Yellen)/i },
  { name: '拉加德', re: /(拉加德|Lagarde)/i },
  { name: '马克龙', re: /(马克龙|Macron)/i },
  { name: '默克尔', re: /(默克尔|Merkel)/i },
  { name: '内塔尼亚胡', re: /(内塔尼亚胡|Netanyahu)/i },
  { name: '泽连斯基', re: /(泽连斯基|Zelensky)/i },
  { name: '莫迪', re: /(莫迪|Modi)/i },
  { name: '纳德拉', re: /(纳德拉|Nadella)/i },
  { name: '皮查伊', re: /(皮查伊|Pichai)/i },
  { name: '戴蒙', re: /(戴蒙|Jamie Dimon)/i },
  { name: '芬克', re: /(芬克|Larry Fink)/i },
  { name: '盖茨', re: /(比尔·盖茨|Bill Gates)/i },
  { name: '阿莫迪', re: /(阿莫迪|Dario Amodei)/i },
  { name: '哈萨比斯', re: /(哈萨比斯|Hassabis)/i }
];
const SPEECH_RE = /(表示|称|宣布|警告|透露|回应|发文|发帖|呼吁|批评|暗示|表态|宣称|炮轰|敦促|接受采访|专访|演讲|发声|建议|预计|预测|否认|承认|道歉|誓言|承诺|说|指出|强调)/;

/* 20261204b：通用「新闻主体 → 子概念」规则（前端 INFL_SUBJECT_RULES 同口径）。
 * 口径：一条新闻的最大利好，必须是它报道的主体所属子概念。
 *   例：抗量子 / 后量子加密 → 量子科技（而不是笼统的 AI算力 / 半导体）。
 * 主体被明确管制 / 禁令 / 制裁 / 下滑时，主体概念进「利空」。
 * 以后新增题材只需在这张表加一行，突发卡片的利好/利空自动生效。 */
const SUBJECT_RULES = [
  // 20261204d（用户指定）：对华断供/禁售场景 → 利好国产替代与华为昇腾（例：禁止英伟达服务器对华，中国算力 8000/10000=80%）
  { re: /(英伟达|NVIDIA|AMD|英特尔|高通|美光|台积电|ASML|超微|甲骨文|IBM|微软|惠普|戴尔)[^。；]{0,60}(断供|禁售|停售|停止(供货|租赁|销售|服务)|禁止(出口|销售|租赁|供应|向中国|对华)|不得(向中国|对华)|对华(禁令|限制|出口管制|断供))|美国(禁止|限制|要求)[^。；]{0,60}(中国|对华|英伟达|NVIDIA|AI芯片|算力|服务器)|对华(断供|禁售|限售)/i, c: ['国产替代', '华为昇腾'], ind: ['计算机', '通信'] },
  { re: /(抗量子|后量子|量子加密|量子密码|量子安全|格密码|PQC|post[- ]?quantum|量子密钥|RSA|加密体系|密码体系)/i, c: ['量子科技', '网络安全'], ind: ['电子', '计算机', '通信'] },
  { re: /(量子计算|量子比特|量子芯片|量子通信|量子科技|量子技术|量子保密|量子股)/, c: ['量子科技'], ind: ['电子', '计算机'] },
  { re: /(网络攻击|黑客攻击|数据泄露|信息泄露|勒索软件|网络入侵|APT攻击)/i, c: ['网络安全'], ind: ['计算机'] },
  { re: /(比特币|加密货币|加密资产|稳定币|区块链|数字资产|代币)/, c: ['数字货币'], ind: ['计算机'] },
  { re: /(人形机器人|具身智能|Optimus)/i, c: ['人形机器人', '机器人'], ind: ['机械设备'] },
  { re: /(固态电池|半固态|全固态)/, c: ['固态电池'], ind: ['电力设备'] },
  { re: /(稀土|永磁|钕铁硼)/, c: ['稀土永磁'], ind: ['有色金属'] },
  { re: /(光模块|CPO|硅光)/, c: ['光通信'], ind: ['通信'] },
  { re: /(创新药|ADC|GLP-1|减肥药|单抗)/i, c: ['创新药'], ind: ['医药生物'] },
  { re: /(疫苗|mRNA)/i, c: ['疫苗'], ind: ['医药生物'] },
  { re: /(军工|导弹|战机|国防|军演)/, c: ['军工'], ind: ['国防军工'] },
  { re: /(黄金|金价|贵金属)/, c: ['贵金属'], ind: ['有色金属'] },
  { re: /(原油|油价|OPEC|页岩油)/i, c: ['石油'], ind: ['石油石化'] },
  { re: /(光伏|硅料|硅片)/, c: ['光伏'], ind: ['电力设备'] },
  { re: /(储能|工商业储)/, c: ['储能'], ind: ['电力设备'] },
  { re: /(卫星互联网|星链|低轨卫星)/, c: ['卫星互联网'], ind: ['通信'] },
  { re: /(商业航天|民营火箭|火箭发射)/, c: ['商业航天'], ind: ['国防军工'] },
  { re: /(低空经济|eVTOL|飞行汽车)/i, c: ['低空经济'], ind: ['国防军工'] },
  { re: /(数据要素|数据确权|数据交易)/, c: ['数据要素'], ind: ['计算机'] },
  { re: /(半导体|芯片|晶圆|光刻|集成电路)/, c: ['半导体'], ind: ['电子'] },
  { re: /(大模型|OpenAI|Anthropic|ChatGPT|Claude|Gemini|DeepSeek|\bAI\b)/i, c: ['人工智能'], ind: ['计算机'] },
  { re: /(算力|数据中心|IDC|智算)/i, c: ['算力'], ind: ['计算机', '通信'] },
  // 20261205b：重大科学突破主体 → 利好人工智能/AI算力（OpenAI/DeepMind 等攻克猜想类新闻）
  { re: /(庞加莱|哥德巴赫|黎曼猜想|数学突破|数学证明|诺贝尔奖|菲尔兹奖|科学突破|首次证明|核聚变|常温超导|室温超导|引力波|暗物质)/, c: ['人工智能', 'AI算力'], ind: ['计算机', 'AI应用'] }
];
// 主体被明确打压的信号：主体概念改判利空（只在该主体词附近 ±24 字内生效，避免整条新闻被一个负面词带偏）
const SUBJECT_BEAR_RE = /(出口管制|禁止出口|禁令|制裁|限制出口|下架|处罚|罚款|立案|调查|停产|裁员|退市|暴跌|大跌|亏损|暂停|末日|崩盘|归零|恐慌|抛售|被破解|被攻破|遭破解|失守|跌破|跌向|下探|下跌|下行|跳水|重挫|下挫|走低|腰斩|承压|破位|抛压)/;
/** 按新闻主体返回受益 / 受损概念与行业（去重，保持规则表顺序 = 主体优先级）
 *  利空判定：负面词只归属于「离它最近的那个主体」，不会串到别的主体头上。
 *   例：「比特币失守5.1万美元，Anthropic成果触及密码体系」——失守算比特币(利空)，Anthropic 仍利好。 */
function subjectTags(text) {
  const s = String(text || '');
  const hits = [];
  for (const r of SUBJECT_RULES) {
    const m = s.match(r.re);
    if (m) hits.push({ r, i: m.index, L: m[0].length });
  }
  const bull = [], bear = [], bullInd = [], bearInd = [];
  if (!hits.length) return { bull, bear, bullInd, bearInd };
  const bearRe = new RegExp(SUBJECT_BEAR_RE.source, 'g');
  const bearPos = [];
  let bm;
  while ((bm = bearRe.exec(s)) !== null) {
    bearPos.push(bm.index);
    if (!bm[0].length) bearRe.lastIndex++;
  }
  hits.forEach((h, k) => {
    const lo = h.i - 10, hi = h.i + h.L + 10;
    const neg = bearPos.some(p => {
      if (p < lo || p > hi) return false;
      // 该负面词若落在别的主体词紧邻范围（±2 字）内，归属别的主体
      return !hits.some((o, j) => j !== k && p >= o.i - 2 && p <= o.i + o.L + 2);
    });
    (neg ? bear : bull).push(...h.r.c);
    (neg ? bearInd : bullInd).push(...(h.r.ind || []));
  });
  const uniq = a => Array.from(new Set(a));
  return { bull: uniq(bull), bear: uniq(bear), bullInd: uniq(bullInd), bearInd: uniq(bearInd) };
}

/** 主题 → 三套区域下的合法 concept 键 + 利好/利空研判（与前端 CONCEPT_SCOPE 对齐） */
const TOPICS = [
  // 20261204b：量子 / 后量子加密必须排在 ai 之前——否则含 OpenAI/Anthropic 的量子新闻会被 AI 主题抢走
  { key: 'quantum', re: /(抗量子|后量子|量子加密|量子密码|量子安全|量子计算|量子通信|量子科技|量子比特|量子芯片|格密码|PQC|post[- ]?quantum|quantum|RSA|加密体系|密码体系|加密标准)/i,
    concept: { world: 'quantum', us: 'quantum', cn: 'quantum' }, tag: '科技/量子',
    bull: ['量子科技', '网络安全', '国产替代'], bear: ['传统加密体系'],
    bullInd: ['电子', '计算机', '通信'], bearInd: ['传统IT服务'], stocks: ['国盾量子', '光迅科技', '科大国创'] },
  // 20261205b：全球级科学突破（猜想/证明/诺贝尔等）。注意含 AI 主体的科学新闻
  //   例「OpenAI 攻克庞加莱猜想」——同时命中 science 与 ai，science 排在前面，
  //   主体利好（人工智能/AI算力）由 SUBJECT_RULES 的大模型规则补充。
  { key: 'science', re: /(庞加莱|哥德巴赫|黎曼猜想|猜想|证伪|数学突破|数学证明|定理|诺贝尔奖|菲尔兹奖|科学突破|重大发现|首次证明|核聚变|常温超导|室温超导|引力波|暗物质|外星生命|地外文明|超级智能)/,
    concept: { world: 'ai', us: 'aiCapex', cn: 'llm' }, tag: '科技/科学突破',
    bull: ['人工智能', 'AI算力', '国产替代'], bear: [],
    bullInd: ['AI应用', '算力基础设施', '计算机'], bearInd: [], stocks: ['AI应用', '算力'] },
  { key: 'ai', re: /(AI|人工智能|英伟达|NVIDIA|算力|大模型|GPU|OpenAI|Anthropic|ChatGPT|数据中心|芯片|半导体|台积电|AMD|昇腾|光刻)/i,
    concept: { world: 'ai', us: 'aiCapex', cn: 'llm' }, tag: '科技/AI',
    bull: ['AI算力', '半导体', '国产替代'], bear: ['传统软件'],
    bullInd: ['半导体', 'AI应用', '算力基础设施'], bearInd: ['传统IT服务'], stocks: ['英伟达', '微软', '台积电'] },
  { key: 'finance', re: /(美联储|降息|加息|利率|美债|通胀|CPI|美元|美股|华尔街|央行|流动性|国债|收益率|降准)/,
    concept: { world: 'finance', us: 'usFinance', cn: 'bank' }, tag: '金融/宏观',
    bull: ['黄金', '防御板块'], bear: ['高估值成长股'],
    bullInd: ['银行', '黄金'], bearInd: ['高杠杆地产'], stocks: ['美股科技', '黄金'] },
  { key: 'energy', re: /(原油|油价|OPEC|天然气|黄金|金价|贵金属|锂|稀土|电力|能源|煤炭|核电|光伏)/,
    concept: { world: 'energy', us: 'shale', cn: 'elec' }, tag: '能源/资源',
    bull: ['油气', '贵金属'], bear: ['高耗能制造'],
    bullInd: ['石油开采', '贵金属'], bearInd: ['航空运输', '化工'], stocks: ['中国石油', '紫金矿业'] },
  { key: 'trade', re: /(关税|贸易|出口|进口|WTO|供应链|航运|港口|出口管制|断供)/,
    concept: { world: 'trade', us: 'antitrust', cn: 'crossEcom' }, tag: '贸易/供应链',
    bull: ['内需', '国产替代'], bear: ['出口链'],
    bullInd: ['跨境电商', '内需消费'], bearInd: ['出口制造', '航运'], stocks: ['跨境电商', '航运'] },
  { key: 'geo', re: /(袭击|爆炸|战争|冲突|导弹|军事|地缘|停火|抗议|政变|选举|制裁|谈判|峰会)/,
    concept: { world: 'macro', us: 'defense', cn: 'core' }, tag: '地缘/政治',
    bull: ['军工', '避险资产'], bear: ['风险资产'],
    bullInd: ['军工', '黄金'], bearInd: ['航空', '旅游'], stocks: ['军工', '黄金'] },
  { key: 'ev', re: /(特斯拉|电动车|新能源车|电池|比亚迪|自动驾驶|FSD|储能)/,
    concept: { world: 'green', us: 'evTax', cn: 'nev' }, tag: '新能源车',
    bull: ['智能驾驶', '动力电池'], bear: ['传统车企'],
    bullInd: ['智能驾驶', '锂电池'], bearInd: ['传统汽车制造'], stocks: ['特斯拉', '比亚迪'] },
  // 20261204b：去掉裸「加密」——它会把「抗量子加密 / 加密方案 / 加密标准」全部误判成数字货币
  { key: 'crypto', re: /(比特币|以太坊|加密货币|加密资产|加密市场|币安|区块链|稳定币|数字货币|数字资产|爆仓)/,
    concept: { world: 'crypto', us: 'stable', cn: 'dataEl' }, tag: '数字货币',
    bull: ['区块链', '稳定币'], bear: ['高杠杆投机'],
    bullInd: ['金融科技', '区块链'], bearInd: ['传统支付'], stocks: ['Coinbase', 'MicroStrategy'] },
  { key: 'pharma', re: /(医药|医保|集采|疫苗|药企|FDA|减肥药)/i,
    concept: { world: 'pharma', us: 'medicare', cn: 'vbp' }, tag: '医药/医疗',
    bull: ['创新药'], bear: ['仿制药'],
    bullInd: ['创新药', '医疗器械'], bearInd: ['仿制药'], stocks: ['创新药', '医药'] },
  { key: 'consum', re: /(消费|零售|电商|旅游|白酒|奢侈品|票房|餐饮)/,
    concept: { world: 'luxury', us: 'retail', cn: 'consume' }, tag: '消费/零售',
    bull: ['内需消费'], bear: ['高端可选消费'],
    bullInd: ['零售', '文旅'], bearInd: ['奢侈品'], stocks: ['消费龙头'] },
  { key: 'macro', re: /.*/, concept: { world: 'macro', us: 'usMacro', cn: 'broker' }, tag: '宏观/综合',
    bull: ['防御板块'], bear: ['周期股'], bullInd: ['公用事业'], bearInd: ['顺周期'], stocks: ['宽基指数'] }
];

// 20261109e：补中国城市 / 部委名 —— 财经日历里大量条目只写「在广州举办」「上海…召开」，
// 不识别城市会把中国事件误判成「全球」，导致「中国」筛选漏事件。
const CN_RE = /(中国|A股|沪深|上证|深证|人民币|国务院|发改委|商务部|央行|港股|内地|国新办|国家统计局|工信部|证监会|财政部|海关总署|国内|我国|北京|上海|广州|深圳|合肥|武汉|珠海|成都|杭州|南京|苏州|天津|重庆|西安|九江|扬州|济南|青岛|大连|郑州|长沙|乌镇|香港|澳门|台湾)/;
function detectRegion(text) {
  if (CN_RE.test(text) && !/(美国|美方|美元|美联储)/.test(text)) return '中国';
  if (/(美国|美联储|美元|美股|白宫|特朗普|拜登|硅谷|纳斯达克|美债|华盛顿|纽约|华尔街|旧金山|芝加哥|拉斯维加斯|盐湖城)/.test(text)) return '美国';
  if (/(欧洲|欧盟|德国|法国|英国|意大利|西班牙|欧央行|伦敦|巴黎|柏林|布鲁塞尔|慕尼黑|赫尔辛基|里斯本|达沃斯|安塔利亚)/.test(text)) return '欧洲';
  return '全球';
}

function classify(text) {
  const t = TOPICS.find(x => x.re.test(text)) || TOPICS[TOPICS.length - 1];
  const region = detectRegion(text);
  const scope = region === '美国' ? 'us' : (region === '中国' ? 'cn' : 'world');
  return { topic: t, region, concept: t.concept[scope] };
}

/* ---------------- 未来事件：日期解析 / 重要度 / 合并（20261109e） ----------
 * 目标：中国 / 美国 / 全世界的重大「将要发生」事件都要进榜，且当天与进行中事件不能被过滤掉。
 *  · 财经日历条目自带真实日期；新闻条目则从「将于/定于…11月18日」等表述中解析出日期。
 *  · 所有条目统一按北京时间今天过滤：date < today 且 endDate < today 的直接淘汰。
 * ------------------------------------------------------------------------ */
function bjToday() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}
function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  if (isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function isoFromParts(y, m, d) {
  if (!(y >= 2020 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return '';
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(iso + 'T00:00:00Z');
  return (dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d) ? iso : '';
}
function monthDayIso(m, d, today) {
  const y = +today.slice(0, 4);
  let iso = isoFromParts(y, m, d);
  // 不带年份的「11月9日」：若已早于今天，视为明年的同月同日
  if (iso && iso < today) iso = isoFromParts(y + 1, m, d);
  return iso;
}
function parseFutureDate(text, today) {
  const s = String(text || '');
  let m = s.match(/(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/);
  if (m) return isoFromParts(+m[1], +m[2], +m[3]);
  m = s.match(/(20\d{2})-(\d{1,2})-(\d{1,2})/);
  if (m) return isoFromParts(+m[1], +m[2], +m[3]);
  // 「11月13-16日」「11月13至16日」取会期起始日
  m = s.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[-‑~～至到]\s*\d{1,2}\s*[日号]?/);
  if (m) return monthDayIso(+m[1], +m[2], today);
  m = s.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
  if (m) return monthDayIso(+m[1], +m[2], today);
  if (/(明天|明日)/.test(s)) return addDays(today, 1);
  if (/(后天)/.test(s)) return addDays(today, 2);
  if (/(下周)/.test(s)) return addDays(today, 7);
  if (/(下个?月)/.test(s)) return addDays(today, 30);
  if (/(今天|今日)/.test(s)) return today;
  return null;
}

/** 财经日历里「美国10月CPI同比(%)，今值--，预期值…」→「美国10月CPI数据发布」 */
function cleanCalendarTitle(raw) {
  const t = String(raw || '');
  if (/今值|预期值|前值/.test(t)) {
    const base = t.split(/[，,]/)[0]
      .replace(/(同比|环比)\s*[（(]%[)）]/g, '')
      .replace(/\s+/g, ' ').trim();
    return base ? (base + (/发布|公布|数据|报告|指数$/.test(base) ? '' : '数据发布')) : '';
  }
  return cleanText(t).replace(/[，,]\s*$/, '');
}

/** 未来事件「重大程度」信号词权重；只收录达到阈值的条目，避免小会/科普刷屏 */
const FUTURE_RULES = [
  { re: /(领导人|峰会|首脑|G20|APEC|G7|金砖|联合国|COP\d+|论坛|大会|博览会|航展|展会|高交会|进博会|CES|达沃斯|世界经济论坛|FOMC|议息|超级计算|Web Summit)/i, w: 5 },
  { re: /(利率决议|点阵图|会议纪要|降息|加息|降准|LPR|货币政策|财政政策|中央经济工作会议|两会|褐皮书|听证会)/, w: 5 },
  { re: /(CPI|PPI|PCE|非农|就业报告|GDP|PMI|社融|进出口|外贸|经济数据|数据公布|数据发布|准备金率)/i, w: 4 },
  { re: /(财报|业绩|发布会|新品|上市|IPO|招股|生效|实施|调价窗口|调整窗口|揭晓|投产)/, w: 3 },
  { re: /(将于|定于|拟于|即将|计划于|预计于|开幕|召开|举行|举办|启动|开展)/, w: 2 },
  { re: /(选举|公投|投票|表决|谈判|签署|签约|发射|首飞|试飞)/, w: 3 }
];
const FUTURE_NOISE = /(回顾|复盘|盘点|周报|日报|早报|晚报|解读|点评|观察|收盘|涨停|跌停|龙虎榜|公告精选|机构调研|涨超|跌超|个股异动|如何|怎么办)/;
const FUTURE_MARK = /(将于|定于|拟于|即将|计划于|预计于|届时|召开|举行|举办|开幕|发布|公布|上市|生效|实施|财报|议息|峰会|大会|论坛)/;
function futureWeight(text) {
  let w = 0;
  for (const r of FUTURE_RULES) if (r.re.test(text)) w += r.w;
  return w;
}

/** 财经日历/新闻里的完整句 → 干净事件名（日期另存 date 字段，标题不再重复「将于X月X日举行」） */
function cleanUpcomingTitle(raw) {
  let s = cleanText(raw);
  if (s.length > 48) s = s.split(/[，,。]/)[0];
  const before = s;
  s = s.replace(/(?:将于|定于|拟于|计划于|预计于|于)\s*(?:20\d{2}\s*年)?\s*\d{1,2}\s*月\s*\d{1,2}\s*日?\s*(?:[-‑~～至到]\s*\d{1,2}\s*日?)?\s*(?:\([^)]*\)|（[^）]*）)?\s*(?:[上下]午\s*\d{1,2}\s*时?)?\s*(?:在[^，,。]{0,14})?[^，,。]{0,24}$/u, '').trim();
  if (s.length < 8) {
    const type = (cleanText(raw).match(/(新闻发布会|发布会|听证会|论坛|峰会|大会|展会|说明会|上市|投产|研讨会|交流会)/) || [])[1] || '活动';
    s = (s + type).trim();
  }
  s = s.replace(/[，,。；;\s]+$/, '');
  // 去掉日期尾巴后若仍是多段长句，再取首个语义段作为事件名
  if (s.length > 26 && /[，,。]/.test(s)) s = s.split(/[，,。]/)[0];
  return s || before;
}

function buildUpcoming(it, date, weight, today) {
  const title = it.cleanTitle || cleanUpcomingTitle(it.title);
  const cls = classify(title + ' ' + (it.summary || ''));
  const scope = cls.region === '美国' ? 'us' : (cls.region === '中国' ? 'cn' : 'world');
  const days = Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
  // 自动条目重要度上限 88，始终低于人工精选底库（90+），同日排序时精选事件优先
  const importance = clamp(Math.round(26 + weight * 5
    + (days <= 7 ? 8 : days <= 30 ? 4 : 0) + (scope !== 'world' ? 3 : 0)), 0, 88);
  return {
    id: stableId(title + '|' + date, 'au'),
    title: cut(title, 84),
    tag: cls.topic.tag + '/日程',
    date,
    region: cls.region,
    scope,
    concept: cls.concept,
    source: it.source,
    summary: it.summary && it.summary !== it.title
      ? cut(it.summary, 180)
      : `计划于 ${date} 举行或公布，来源：${it.source}。`,
    relatedStocks: cls.topic.stocks,
    importance,
    _auto: true
  };
}

/** 三路合并：精选底库（已核实，最高优先）+ 财经日历 + 新闻里解析出的未来事件 */
function buildUpcomingEvents(calItems, news, today) {
  const maxDate = addDays(today, UPCOMING_WINDOW_DAYS);
  const seed = loadSeed(SEED_UPCOMING).filter(e =>
    e && e.date && e.date <= maxDate && (e.endDate || e.date) >= today
  );
  const seedTitles = seed.map(s => s.title);
  const cand = [];
  const push = (title, summary, source, date, weight) => {
    const t = cleanText(title);
    if (!t || t.length < 6 || date < today || date > maxDate) return;
    if (seedTitles.some(s => similar(t, s) >= 0.48)) return;       // 精选底库优先，避免重复
    if (cand.some(c => similar(t, c.title) >= 0.60)) return;        // 自动条目内部去重
    cand.push({ title: t, summary, source, date, weight });
  };
  for (const it of calItems) {
    if (FUTURE_NOISE.test(it.title)) continue;
    const w = futureWeight(it.title);
    if (w < 3) continue;
    push(cleanCalendarTitle(it.title), it.title, it.source, it.date, w);
  }
  for (const it of news) {
    if (FUTURE_NOISE.test(it.title)) continue;
    const text = it.title + ' ' + (it.summary || '');
    if (!FUTURE_MARK.test(text)) continue;
    const w = futureWeight(text);
    if (w < 5) continue;
    const date = parseFutureDate(text, today);
    if (!date) continue;
    push(it.title, it.summary || it.title, it.source, date, w);
  }
  cand.sort((a, b) => b.weight - a.weight || a.date.localeCompare(b.date));
  const perDay = new Map();
  const auto = [];
  for (const c of cand) {
    const n = perDay.get(c.date) || 0;
    if (n >= 5) continue;                       // 同一天最多 5 条，避免小会挤掉重大日程
    if (auto.length >= MAX_AUTO_UPCOMING) break;
    perDay.set(c.date, n + 1);
    auto.push(buildUpcoming(c, c.date, c.weight, today));
  }
  const events = [...seed, ...auto].sort((a, b) =>
    (a.date || '').localeCompare(b.date || '')
    || (Number(b.importance) || 0) - (Number(a.importance) || 0)
  );
  return { events, seedCount: seed.length, autoCount: auto.length };
}

/* ---------------- 主流程 ---------------- */

function loadSeed(file) {
  try {
    if (!existsSync(file)) return [];
    const j = JSON.parse(readFileSync(file, 'utf8'));
    const arr = Array.isArray(j) ? j : (j && j.events) || [];
    // 幂等：只保留人工精选底库；上一轮自动抓取的条目(_auto)必须丢弃，否则每小时累积膨胀
    return Array.isArray(arr) ? arr.filter(x => x && !x._auto) : [];
  } catch (e) { console.warn('  读取底库失败 ' + file + ': ' + e.message); return []; }
}

/** 从标题抽特征词，用于统计「跨条重复提及」 */
function keywords(title) {
  const t = String(title).replace(/[，,。、：:；;！!？?（）()【】\[\]"'\s]/g, ' ');
  const parts = t.split(/\s+/).filter(Boolean);
  const out = [];
  for (const p of parts) {
    const cn = p.match(/[\u4e00-\u9fa5]{2,6}/g) || [];
    const en = p.match(/[A-Za-z]{3,}/g) || [];
    out.push(...cn.slice(0, 3), ...en.slice(0, 2));
  }
  return Array.from(new Set(out)).slice(0, 8);
}

function buildEvent(it, kind, signals) {
  const cls = classify(it.title + ' ' + it.summary);
  const t = cls.topic;
  // 20261204b：新闻主体概念优先——主体所属子概念排在利好/利空首位，
  //   主题模板只作补充（量子加密这类新闻不会再被 AI 主题的「AI算力/半导体」顶掉主体）。
  const subj = subjectTags(it.title + ' ' + it.summary);
  const uniq = a => Array.from(new Set(a.filter(Boolean)));
  const bullC = uniq([...subj.bull, ...t.bull]).slice(0, 6);
  const bearC = uniq([...subj.bear, ...t.bear].filter(x => bullC.indexOf(x) < 0)).slice(0, 6);
  const bullI = uniq([...subj.bullInd, ...t.bullInd]).slice(0, 6);
  const bearI = uniq([...subj.bearInd, ...t.bearInd].filter(x => bullI.indexOf(x) < 0)).slice(0, 6);
  const kws = keywords(it.title);
  // 真实热度信号：该条关键词在全部抓取条目（含热榜话题）里被多少条提到
  let rawMentions = 0;
  for (const kw of kws) {
    if (kw.length < 2) continue;
    rawMentions += signals.byKw.get(kw) || 0;
  }
  // 减去自身对每个关键词的 1 次贡献，只留「被其它新闻重复报道」的真实信号
  const mentions = Math.max(0, rawMentions - kws.length);
  let hotBonus = 0;
  for (const ht of signals.hotTitles) {
    if (similar(it.title, ht) >= 0.30) { hotBonus = 22; break; }
  }
  const heat = clamp(Math.round(24 + Math.min(mentions, 14) * 4.5 + hotBonus), 0, 100);
  const ageH = (Date.now() - it.tsMs) / 3600000;
  const rawRecent = kws.reduce((s, kw) => s + (signals.recentByKw.get(kw) || 0), 0);
  const recentCnt = Math.max(0, rawRecent - kws.length);
  const momentum = clamp(Math.round(18 + Math.min(recentCnt, 12) * 5 + (ageH <= 0.5 ? 18 : ageH <= 2 ? 8 : 0)), 0, 100);
  const person = kind === 'people' ? (signals.personOf(it.title) || '名人') : null;

  return {
    id: stableId(it.title, kind === 'people' ? 'ap' : 'ab'),
    title: it.title,
    tag: person ? ('人物/' + person) : t.tag,
    region: cls.region,
    concept: cls.concept,
    time: fmtBJ(it.tsMs),
    datetime: fmtBJ(it.tsMs),
    source: it.source,
    url: it.url,
    summary: it.summary || it.title,
    relatedStocks: t.stocks,
    bullConcepts: bullC,
    bearConcepts: bearC,
    bullIndustries: bullI,
    bearIndustries: bearI,
    heat, momentum,
    shockHint: shockWeight(it.title, it.summary),   // 20261203c：制度冲击分，供前端透明展示/排序参考
    _auto: true
  };
}

export async function main() {
  console.log('开始多源抓取真实突发 / 名人新闻 ...');
  const all = [];
  let okSources = 0;
  for (const [name, fn] of SOURCES) {
    const got = await fn();
    if (got.length) okSources++;
    console.log(`  ${name}: ${got.length} 条`);
    all.push(...got);
  }
  // 20261109e：未来事件主数据源 —— 结构化财经日历（中国/美国/全球会议、政策、数据、展会）
  const today = bjToday();
  const cal = await srcNbdCalendar();
  console.log(`  每经财经日历: ${cal.length} 条（未来事件专用）`);

  // 时间窗 + 标题去重
  const cutoff = Date.now() - KEEP_HOURS * 3600000;
  const seen = new Set();
  const items = all.filter(it => {
    if (!it.title || it.tsMs < cutoff) return false;
    it.title = cleanTitle(it.title);
    const key = it.title.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').slice(0, 26);
    if (key.length < 6 || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // 热榜只有话题无真实时间，默认只作热度信号。20261205b 修订（用户指示：OpenAI 攻克
  // 庞加莱猜想只出现在热榜话题里、财经快讯不报道，导致全球级新闻漏收）：
  // 命中全球级/制度级词典的热榜话题升格为突发候选（每源限 2 条 + 科普过滤）。
  const hotRaw = items.filter(it => it.heatOnly);
  const promoted = hotboardPromote(hotRaw, Date.now());
  const newsItems = items.filter(it => !it.heatOnly);
  const hotTitles = hotRaw.map(it => it.title);
  const breakPool = promoted.length ? [...newsItems, ...promoted] : newsItems;
  if (promoted.length) console.log(`  热榜重大事件升格 ${promoted.length} 条：${promoted.map(p => p.title.slice(0, 18)).join(' / ')}`);
  console.log(`合计 ${all.length} 条 → 去重/时效过滤后 ${items.length} 条（真实新闻 ${newsItems.length} + 热榜信号 ${hotTitles.length} + 升格 ${promoted.length}），可用源 ${okSources}/${SOURCES.length}`);

  // 20261109e：未来事件不依赖「突发新闻是否充足」。即便 6 路新闻源全挂，
  // 只要财经日历或精选底库可用，也照常生成 upcoming-events.json，保证今日/未来事件不消失。
  const newsOk = newsItems.length >= 8;
  if (!newsOk) console.warn('⚠️ 有效新闻过少（疑似网络异常），突发/人物保留现有 json 不覆盖；未来事件仍照常生成。');
  const upcoming = buildUpcomingEvents(cal, newsOk ? newsItems : [], today);
  if (upcoming.events.length) {
    writeFileSync(OUT_UPCOMING, JSON.stringify({
      generatedAt: fmtBJ(Date.now()),
      generatedBy: 'GitHub Actions · 财经日历 + 多源新闻 + 精选底库',
      sourceCount: okSources,
      calendarCount: cal.length,
      seedCount: upcoming.seedCount,
      autoCount: upcoming.autoCount,
      events: upcoming.events
    }, null, 2) + '\n', 'utf8');
    console.log(`✓ data/hot-topics/upcoming-events.json：${upcoming.events.length} 条（精选 ${upcoming.seedCount} + 自动 ${upcoming.autoCount}），基准日 ${today}`);
  } else {
    console.warn('⚠️ 未来事件为空，保留现有 upcoming-events.json 不覆盖。');
  }
  if (!newsOk) return;

  // 建立真实热度信号：关键词 → 出现条数 / 近 1 小时出现条数
  const byKw = new Map(), recentByKw = new Map();
  for (const it of items) {
    const isRecent = (Date.now() - it.tsMs) <= 3600000;
    for (const kw of keywords(it.title)) {
      byKw.set(kw, (byKw.get(kw) || 0) + 1);
      if (isRecent) recentByKw.set(kw, (recentByKw.get(kw) || 0) + 1);
    }
  }
  const personOf = (title) => {
    const p = PEOPLE.find(x => x.re.test(title));
    return p ? p.name : null;
  };
  const signals = { byKw, recentByKw, hotTitles, personOf };

  // 候选筛选：突发要求高权重信号且非科普盘点；人物要求「发言 / 表态 / 主角」
  const breakCand = breakPool.filter(it => {
    if (NOISE_RE.test(it.title)) return false;
    let w = 0;
    for (const r of BREAK_RULES) if (r.re.test(it.title + ' ' + it.summary)) w += r.w;
    return w >= 4;
  });
  const peopleCand = newsItems.filter(it => {
    if (NOISE_RE.test(it.title)) return false;
    const p = PEOPLE.find(x => x.re.test(it.title));
    if (!p) return false;
    const idx = it.title.indexOf(p.name);
    return SPEECH_RE.test(it.title) || /[：:]/.test(it.title) || (idx >= 0 && idx <= 12);
  });
  console.log(`候选：突发 ${breakCand.length} 条 / 人物 ${peopleCand.length} 条`);

  // 20261203c：制度冲击权重优先于「近 1 小时 + 关键词重复」——
  // 后量子密码迁移这类全网大热但词频分散的制度级事件不会被地缘/灾害快讯挤出候选池。
  const score = it => shockWeight(it.title, it.summary) * 4
    + (Date.now() - it.tsMs < 3600000 ? 14 : 0)
    + keywords(it.title).reduce((s, kw) => s + Math.min(byKw.get(kw) || 0, 5), 0);
  const pick = (cand, max, kind) => {
    const sorted = [...cand].sort((a, b) => score(b) - score(a) || b.tsMs - a.tsMs);
    const perPerson = new Map();
    const out = [];
    for (const it of sorted) {
      if (out.length >= max) break;
      if (out.some(o => similar(o.title, it.title) >= 0.42)) continue;  // 自动条目内部去重
      if (kind === 'people') {
        const p = personOf(it.title) || '其他';
        const n = perPerson.get(p) || 0;
        if (n >= 2) continue;          // 每人最多 2 条，避免个别名人刷屏
        perPerson.set(p, n + 1);
      }
      out.push(buildEvent(it, kind, signals));
    }
    return out;
  };

  const autoBreak = pick(breakCand, MAX_AUTO_BREAK, 'breaking');
  const autoPeople = pick(peopleCand, MAX_AUTO_PEOPLE, 'people');

  // 与人工精选底库去重后合并（自动条目置顶，保留研判完整的历史条目）
  const merge = (seed, auto) => {
    const kept = seed.filter(s => !auto.some(a => similar(a.title, s.title) >= 0.42));
    return [...auto, ...kept];
  };
  const seedBreak = loadSeed(SEED_BREAK);
  const seedPeople = loadSeed(SEED_PEOPLE);
  const eventsBreak = merge(seedBreak, autoBreak);
  const eventsPeople = merge(seedPeople, autoPeople);

  const generatedAt = fmtBJ(Date.now());
  const meta = { generatedAt, generatedBy: 'GitHub Actions · 多源实时聚合', sourceCount: okSources, autoCount: 0, events: [] };
  const write = (file, events, autoCount) => {
    const body = { ...meta, autoCount, events };
    writeFileSync(file, JSON.stringify(body, null, 2) + '\n', 'utf8');
    console.log(`✓ ${file.replace(ROOT, '')}：${events.length} 条（自动 ${autoCount} + 精选 ${events.length - autoCount}）`);
  };
  write(OUT_BREAK, eventsBreak, autoBreak.length);
  write(OUT_PEOPLE, eventsPeople, autoPeople.length);

  // 20261203c：今日头条前 50 热榜落盘（榜位 + HotValue 保留），前端 inflEnsureNews 读取后
  // 并入全球新闻池，参与冲击度「新闻铺天盖地 / 社会反应」计算。热榜无真实发生时间，
  // 只记快照生成时间，不参与「全网首报」锚定（前端按最早时间取，天然不会抢锚）。
  // 20261205b：百度热搜同口径并入（items 带 source 字段区分来源）。
  const hotBoard = [...hotRaw].slice(0, 50).map((it, i) => ({
    rank: i + 1,
    title: String(it.title || ''),
    hot: Number(it.hot) || 0,
    url: String(it.url || ''),
    source: String(it.source || '今日头条热榜'),
    time: fmtBJ(it.tsMs)
  }));
  const hotBaidu = [...hotRaw].filter(it => it.source === '百度热搜').slice(0, 50)
    .map((it, i) => ({
      rank: 50 + i + 1,
      title: String(it.title || ''),
      hot: Number(it.hot) || 0,
      url: String(it.url || ''),
      source: '百度热搜',
      time: fmtBJ(it.tsMs)
    }));
  const hotAll = [...hotBoard, ...hotBaidu];
  if (hotAll.length) {
    writeFileSync(OUT_HOTBOARD, JSON.stringify({
      generatedAt, source: '今日头条热榜+百度热搜', count: hotAll.length, items: hotAll
    }, null, 2) + '\n', 'utf8');
    console.log(`✓ data/hot-topics/toutiao-hotboard.json：前 ${hotAll.length} 条热榜计入新闻池（头条 ${hotBoard.length} + 百度 ${hotBaidu.length}）`);
  }
  console.log('完成，数据时间 ' + generatedAt + '（北京时间）');
}

// 被 fetch-hot-topics.mjs 动态 import 时用 top-level await 等待抓取完成，
// 否则 import 返回后主进程可能已退出、抓取被中断；单独运行时独立执行并保留非零退出码。
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('fetch-breaking-events.mjs')) {
  main().catch(e => { console.error('抓取脚本异常：', e); process.exit(1); });
} else {
  await main();
}
