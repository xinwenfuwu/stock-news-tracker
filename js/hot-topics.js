/* ============================================================
 * hot-topics.js — 火热话题共享逻辑
 * 1) 11 个金融软件来源（按用户指定排序）
 * 2) 7 大分类关键词词典 + classify()
 * 3) 跨站同话题聚类 clusterItems()（算出每条新闻在几个站出现）
 * 4) 标题归一化 / 相似度工具
 * 挂载到 window.HotTopics，供 stock-api.js / app.js 复用。
 * ============================================================ */
(function (global) {
  'use strict';

  /* ---------- 7 大分类（顺序即优先级，越靠前越优先命中） ----------
   * 财经前置：比特币/股票等金融强信号优先于经济类的弱信号（如“美元”）。 */
  const CATEGORIES = ['军事', '科技', '政治政策', '财经', '经济', '百强企业', '社会热点'];

  /* batch32：分类改名兼容表。
   * 「世界500强领导者动态」改名为「百强企业」，但历史快照（data/hot-topics/*.json）里
   * 已经落库的条目仍带着旧分类名。若不兼容，这些条目会：① 取不到颜色变灰；② 被分类筛选漏掉；
   * ③ 在分类分布统计里凭空消失。所以读历史数据时统一过一遍 normalizeCategory。 */
  const CATEGORY_ALIASES = {
    '世界500强领导者动态': '百强企业'
  };
  /** 旧分类名 → 新分类名；不在表里的原样返回 */
  function normalizeCategory(c) {
    const s = String(c == null ? '' : c);
    return CATEGORY_ALIASES[s] || s;
  }

  const CATEGORY_COLORS = {
    '军事': '#8b5a2b',
    '科技': '#2563eb',
    '政治政策': '#9b2fb5',
    '经济': '#0a7d3e',
    '百强企业': '#b45309',
    '社会热点': '#db2777',
    '财经': '#e63525',
    '其他': '#6b7280'
  };

  /* 关键词词典：命中任一即归该类（按 CATEGORIES 顺序判定） */
  const CATEGORY_KEYWORDS = {
    '军事': ['军事', '军工', '武器', '导弹', '战机', '航母', '军队', '国防', '北约', '俄乌', '中东', '冲突', '战争', '演习', '边防', '士兵', '潜艇', '空军', '海军', '陆军', '反恐', '边境', '核武', '军演', '战斗机', '驱逐舰'],
    '科技': ['科技', '芯片', '半导体', '人工智能', 'AI', '大模型', '算法', '量子', '机器人', '算力', '数据中心', '新能源技术', '5G', '6G', '鸿蒙', '操作系统', '光刻机', '自动驾驶', '电池技术', '元宇宙', '区块链', '云计算', '物联网', '卫星', '航天', 'SpaceX', '英伟达', 'OpenAI', '芯片制裁', 'GPU', '华为', '腾讯', '阿里', '阿里巴巴', '字节', '百度', '京东', '小米', '比亚迪', '宁德时代', '蔚来', '美团', '网易', '快手', '智能手机', 'APP', '鸿蒙', '昇腾', '寒武纪'],
    '政治政策': ['政策', '国务院', '央行', '政治局', '两会', '人大', '政府', '监管', '财政部', '发改委', '证监会', '主席', '总理', '部长', '法令', '法规', '制裁', '关税', '贸易战', '外交', '元首', '会谈', '峰会', '白宫', '国会', '选举', '法案', '批复', '指导意见', '新规', '出台', '落地', '台湾', '两岸', '统一', '会晤', '访华', '出访', '谈判', '声明', '讲话', '国防部', '外交部', '联合国', '北约', '制裁令', '反制', '协议', '宣言'],
    '经济': ['经济', 'GDP', 'CPI', 'PPI', '通胀', '衰退', '利率', '降息', '加息', '汇率', '人民币', '美元', '美联储', '就业', '消费', '进出口', '贸易', '制造业', 'PMI', '财政', '税收', '债务', '国债', '信用', '破产', '失业率', '稳增长', '刺激', '复苏', '宏观经济', '景气', '供需', '顺差', '逆差', '外储', '信贷'],
    // batch32：分类显示名改为「百强企业」，关键词一条未动——判定逻辑仍是「世界500强企业领导者动态」
    '百强企业': ['世界500强', '500强', '总裁', '董事长', '创始人', 'CEO', '高管', '换帅', '辞职', '任命', '退休', '离任', '接任', '掌门人', '接班人', '苹果', '微软', '特斯拉', '亚马逊', '谷歌', '英伟达', '伯克希尔', '马斯克', '库克', '黄仁勋', '贝索斯', '扎克伯格', '丰田', '三星', '壳牌', '沃尔玛', '华为', '腾讯', '阿里', '阿里巴巴', '字节', '百度', '京东', '小米', '比亚迪', '宁德时代', '美团', '网易', '快手', '蔚来', '理想', '小鹏', '滴滴'],
    '社会热点': ['社会', '民生', '教育', '医疗', '疫情', '地震', '灾害', '事故', '热搜', '网友', '舆论', '维权', '反腐', '落马', '判刑', '案件', '罢工', '游行', '抗议', '高考', '就业难', '房价', '养老', '生育', '彩礼', '举报', '曝光', '塌方', '暴雨', '洪灾', '火灾', '车祸', '食品安全', '打假', '维权'],
    '财经': ['股市', '股票', 'A股', '港股', '美股', '上市', '退市', 'IPO', '融资', '并购', '收购', '重组', '财报', '营收', '利润', '分红', '股价', '涨停', '跌停', '基金', '债券', '期货', '黄金', '原油', '比特币', '加密货币', '券商', '银行', '保险', '房地产', '新能源', '光伏', '锂电', '储能', '造车', '业绩', '市值', '成交额', '北向资金', '主力', '板块', '指数', '散户', '机构', '量化', '期权', '融券', '印花税']
  };

  /* ---------- 11 个金融软件来源（严格按用户指定排序） ---------- */
  /* parse 类型：
   *  json_<key>  -> 标准 JSON 解析
   *  html_<key>  -> 经 Worker /proxy 返回的 HTML，用正则/DOMParser 抽取
   */
  const SOURCE_ORDER = [
    { rank: 1, key: 'gelonghui', name: '格隆汇', color: '#c8102e', parse: 'html_gelonghui', endpoint: 'https://www.gelonghui.com/', base: 'https://www.gelonghui.com' },
    { rank: 2, key: 'toutiao', name: '今日头条', color: '#2a6cff', parse: 'json_toutiao', endpoint: 'https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc' },
    { rank: 3, key: 'ths', name: '同花顺', color: '#0a7d3e', parse: 'html_ths', endpoint: 'https://news.10jqka.com.cn/realtimenews.html', base: 'https://news.10jqka.com.cn' },
    { rank: 4, key: 'eastmoney', name: '东方财富', color: '#e63525', parse: 'news_eastmoney', endpoint: '', fallback: 'https://finance.eastmoney.com/', base: 'https://finance.eastmoney.com' },
    // 请求R：财联社 → 新浪财经 7x24 实时新闻（zhibo feed 接口，字段 create_time / rich_text）
    { rank: 5, key: 'sina', name: '新浪财经', color: '#e60012', parse: 'json_sina', endpoint: 'https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=50&zhibo_id=152&tag_id=0&dire=f&dpc=1', base: 'https://finance.sina.com.cn' },
    /* 请求：开盘啦(kaipanla) → 上海证券报(cnstock)。上海证券报官网=中国证券网 cnstock.com，UTF-8 无编码问题，
     * 首页可抽到 15+ 条真实新闻标题，经通用 html 抽取（_extractFromHtml）即可，无需专门解析器。 */
    { rank: 6, key: 'cnstock', name: '上海证券报', color: '#0a4ea2', parse: 'html_cnstock', endpoint: 'https://www.cnstock.com/', base: 'https://www.cnstock.com' },
    /* 请求T：投实官网**没有任何公开新闻流**——整站只有一个 App 产品落地页，
     * m. / api. 子域泛解析回同一页，/news 与 /api/telegraph 均 404，HTML 抽取只能抓到页脚备案号。
     * 故换成证券时报（stcn.com）：UTF-8 无编码问题，实测首页可抽到 195 条真实标题，A股/上市公司导向。 */
    /* 20261108e：Actions（境外 IP）访问 https://www.stcn.com/ 稳定 8s 超时 → 该源长期 0 条。
     * 配多个候选端点（含不带 www 的 stcn.com、体积更小的要闻列表页），主端点失败逐个重试；
     * 仍全失败时由 fetch-hot-topics.mjs 从最近快照继承，保证平台不空白。 */
    { rank: 7, key: 'stcn', name: '证券时报', color: '#c8102e', parse: 'html_stcn',
      endpoint: 'https://www.stcn.com/', base: 'https://www.stcn.com', timeout: 20000,
      fallbacks: [
        'https://stcn.com/',
        'https://www.stcn.com/article/list/yw.html',
        'https://stcn.com/article/list/yw.html',
        'https://www.stcn.com/article/list/xw.html'
      ] },
    /* 请求T：原 endpoint 用的旧 api-prod 域名 **已彻底下线**（连接超时），这是该源长期 0 条的根因。
     * 换成实测可用的 api-one.wallstcn.com + channel=global-channel，一次返回 50 条。 */
    { rank: 8, key: 'wscn', name: '华尔街见闻', color: '#222222', parse: 'json_wscn', endpoint: 'https://api-one.wallstcn.com/apiv1/content/lives?channel=global-channel&client=pc&limit=50' },
    // 请求R：万得 → 金十数据实时快讯（字段 time / data.content）
    { rank: 9, key: 'jin10', name: '金十数据', color: '#1267c7', parse: 'json_jin10', endpoint: 'https://flash-api.jin10.com/get_flash_list?channel=-8200&vip=1', base: 'https://flash.jin10.com' },
    { rank: 10, key: 'cs', name: '中国证券', color: '#b91c1c', parse: 'html_cs', endpoint: 'https://www.cs.com.cn/', base: 'https://www.cs.com.cn' },
    /* 20261108e：第 11 个平台「财联社」——7×24 小时滚动电报。
     * 官方 /v1/roll/get_roll_list 需要静态签名：参数按 key 字典序拼成 query → SHA1 → MD5 = sign。
     * sign 只依赖参数、不含时间戳，可预计算后固化在 URL 中；rn=50 一次返回 50 条（含 ctime/title/brief/id）。
     * 数据源：https://www.cls.cn/telegraph（财联社 A股 24 小时电报）。 */
    { rank: 11, key: 'cls', name: '财联社', color: '#d4380d', parse: 'json_cls',
      endpoint: 'https://www.cls.cn/v1/roll/get_roll_list?app=CailianpressWeb&category=&last_time=&os=web&refresh_type=1&rn=50&sv=7.7.5&sign=d41556984a26bb242d388ce81c66a176',
      base: 'https://www.cls.cn' }
  ];

  /* ---------- 20261113a：带「精确发生时间」的抓取源（Node 定时任务优先使用） ----------
   * 背景：旧抓取对 11 个平台中的 7 个只走首页 HTML / 热榜 JSON，条目 time 全部为空；
   * 而子类统计、跨站重合榜、红绿着色已规定「只认设定窗口内且有精确时间的新闻」，
   * 结果这 7 个平台在任意时间窗口里整批消失，看起来就像「平台没抓到」。
   * 线上 Action 日志另证实：东财 7x24 主接口 404、同花顺 / 新浪 zhibo / 证券时报 /
   * 财联社在境外 runner 直连 fetch failed。故统一换成实测可用、且返回发布时间的接口；
   * timed 失败时由 fetch-hot-topics.mjs 自动回退原 endpoint/parse，不影响既有可用性。
   * 说明：今日头条热榜本身不提供发布时间，由抓取脚本补「观测时刻」(timeKind:'observed')。 */
  const SOURCE_TIMED = {
    gelonghui: {
      parse: 'json_gh_live',
      endpoint: 'https://www.gelonghui.com/api/live-channels/all/lives/v4?category=all&limit=15',
      headers: { Referer: 'https://www.gelonghui.com/live' }
    },
    toutiao: {
      parse: 'json_toutiao',
      endpoint: 'https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc',
      headers: { Referer: 'https://www.toutiao.com/' }
    },
    ths: {
      parse: 'json_ths_push',
      endpoint: 'https://news.10jqka.com.cn/tapp/news/push/stock/?page=1&tag=&track=website&pagesize=100',
      headers: { Referer: 'https://news.10jqka.com.cn/realtimenews.html' }
    },
    eastmoney: {
      // 旧 getlist_102_ajax.html 已 404；此端点返回 `var ajaxResult={LivesList:[...]}`，showtime 为发布时间
      parse: 'jsonp_eastmoney',
      endpoint: 'https://newsapi.eastmoney.com/kuaixun/v1/getlist_102_ajaxResult_50_1_.html',
      fallbacks: ['https://newsapi.eastmoney.com/kuaixun/v1/getlist_102_ajaxResult_50_2_.html']
    },
    sina: {
      // feed.mix 域名在 GitHub Actions 已验证可达（同一脚本抓 briefs 一次可取 1200 条）
      parse: 'json_sina_roll',
      endpoint: 'https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2516&num=50&page=1',
      headers: { Referer: 'https://finance.sina.com.cn/' }
    },
    cnstock: { parse: 'html_cnstock_next', endpoint: 'https://www.cnstock.com/' },
    stcn: {
      parse: 'html_stcn_timed',
      endpoint: 'https://www.stcn.com/article/list/yw.html',
      fallbacks: ['https://www.stcn.com/', 'https://stcn.com/', 'https://www.stcn.com/article/list/xw.html'],
      timeout: 20000
    },
    wscn: {
      parse: 'json_wscn',
      endpoint: 'https://api-one.wallstcn.com/apiv1/content/lives?channel=global-channel&client=pc&limit=50'
    },
    jin10: {
      parse: 'json_jin10',
      endpoint: 'https://flash-api.jin10.com/get_flash_list?channel=-8200&vip=1',
      headers: { 'x-app-id': 'SO1EJGmNgCtmpcPF', 'x-version': '1.0.0', Referer: 'https://flash.jin10.com/' }
    },
    cs: { parse: 'html_cs_timed', endpoint: 'https://www.cs.com.cn/' },
    cls: {
      parse: 'json_cls',
      endpoint: 'https://www.cls.cn/v1/roll/get_roll_list?app=CailianpressWeb&category=&last_time=&os=web&refresh_type=1&rn=50&sv=7.7.5&sign=d41556984a26bb242d388ce81c66a176',
      headers: { Referer: 'https://www.cls.cn/telegraph' }
    }
  };
  SOURCE_ORDER.forEach(s => { s.timed = SOURCE_TIMED[s.key] || null; });

  const SOURCE_BY_KEY = {};
  SOURCE_ORDER.forEach(s => { SOURCE_BY_KEY[s.key] = s; });

  /* ---------- 标题净化（Node 抓取脚本与浏览器共用同一套规则） ---------- */

  /** 解码常见 HTML 实体（&gt; &amp; &#39; 等） */
  function decodeEntities(s) {
    return String(s == null ? '' : s)
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&apos;/gi, "'")
      .replace(/&#39;/g, "'")
      .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d))
      .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&amp;/gi, '&');
  }

  /** 精确匹配的导航/栏目词，一律丢弃 */
  const JUNK_EXACT = new Set([
    '查看更多', '更多', '查看更多>', '更多>', '首页', '登录', '注册', '下一页', '上一页',
    '返回', '全部', '详情', '阅读全文', '点击查看', '快讯', '要闻', '热点', '推荐',
    '专题', '视频', '图片', '评论', '分享', '设为首页', '加入收藏', '联系我们'
  ]);

  /** 正则黑名单：模板残留、纯符号、导航短语、站点工具入口 */
  const JUNK_RES = [
    /^\$\{/,            // JS 模板串 ${title}
    /^\{\{/,            // 模板占位
    /^<!--/,            // 注释残留
    /^#/,               // 话题标签 #xxx
    /^7[xX×]24/,        // "7x24小时" 等栏目
    /^(更多|查看|点击|了解|展开|收起)\S{0,4}$/,
    /^(登录|注册|下载|客服|帮助|设置|反馈|订阅)/,
    /版本过低|请升[级至]|浏览器.*(过低|升级)/,     // "您的IE版本过低…"
    /^今日(利好|必读|要闻|公告|焦点)/,             // "今日利好公告" 等栏目
    /(免费版|软件下载|模拟炒股)/,                  // 客户端推广入口
    /(问财|智能选股)/,                             // 同花顺工具入口
    /(加入我们|极调研|关于格隆汇)/,                // 站点介绍入口
    /(公众号矩阵|搜索结果|申请认证)/,
    /^[>\u00bb\u203a<\u00ab\u2039\u300a\u300b|\uFF5C\u00b7\u3001,\uFF0C.\u3002:\uFF1A;\uFF1B!！?？\-—_~…\s]+$/,
    /* ↓↓↓ 请求T：网页页脚残留。HTML 抽取源（如证券时报/上海证券报/中国证券）会把页脚的备案号、
     * 版权声明、邮箱电话一起抽进来，之前没有对应规则，导致「京ICP备20001999号-1」被当成新闻。
     * 以下都做了防误伤处理：正常新闻标题不会有「备+5位数字+号」、邮箱或 11 位手机号。 */
    /ICP\s*备?\s*\d|备\s*\d{5,}\s*号|公安?备\s*\d/i,      // 京ICP备20001999号-1 / 京公网安备11010602007270号
    /beian|miit/i,                                        // 备案查询站（beian.miit.gov.cn）
    /版权所有|Copyright|©/i,                              // Copyright ©2014- 投实内容科技…
    /[\w.+-]+@[\w-]+\.[A-Za-z]{2,}/,                      // 邮箱：xxx@example.com / hr@xxx
    /(?:^|[^\d])1[3-9]\d{9}(?:$|[^\d])/,                  // 手机号（前后不能是数字，避免误伤长数字串）
    /(电话|手机|热线|客服|传真)[:：]\s*\d/,                  // 联系电话：18701603…
    /网站地图|站点地图|网站声明|免责声明|隐私(政策|声明)/,     // 页脚导航
    /(关于我们|关于本站|加入我们|商务合作|友情链接|意见反馈|用户反馈|招聘|诚聘)/
  ];

  /* 站点栏目/导航标签词：这些词互相拼接成的短串（如「财经要闻 宏观经济」）不是新闻 */
  const NAV_LABELS = [
    '财经要闻', '宏观经济', '产经新闻', '国际财经', '区域经济', '财经评论', '国内经济', '国际经济',
    '产经资讯', '热点扫描', '纵深调查', '市场数据', '基金数据', '经济时评', '股市评论', '证券要闻',
    '港股公告摘要', 'A股公告摘要', '大行评级', '业绩直击', '港股异动', '公司信息', '市场综述',
    '新股掘金', '个股聚焦', '公司新闻', '公司研究', '机构评级', '模拟炒股', '软件下载', '股民学校',
    '关于我们', '联系我们', '用户反馈', '设为首页', '加入收藏', '网站地图', '免责声明', '意见反馈',
    '友情链接', '商务合作', '申请认证', '加入我们', '版权所有', '搜索结果', '公众号矩阵',
    '首页', '要闻', '快讯', '直播', '视频', '专题', '评论', '行情', '自选股', '沪深', '港股',
    '美股', '基金', '期货', '外汇', '债券', '理财', '银行', '保险', '专栏', '研究院', '社区',
    '财富号', '下载', '客户端', '登录', '注册', '手机版', '无障碍', '繁体', '全部', '更多',
    '同花顺免费版', '免费版', '财富先锋', '问财', '智能选股', '利好公告', '今日利好', '数据', '指数'
  ];

  /** 是否由栏目词拼成的导航串（完全拼接、且至少 2 个词） */
  function isLabelCombo(compact) {
    if (compact.length < 4 || compact.length > 18) return false;
    let rest = compact, hit = 0;
    while (rest) {
      const w = NAV_LABELS.find(x => x.length >= 2 && rest.indexOf(x) === 0);
      if (!w) return false;
      rest = rest.slice(w.length);
      hit++;
      if (hit > 6) return false;
    }
    return hit >= 2;
  }

  /** 判定是否为无效/垃圾标题（导航链接、栏目拼盘、模板残留、乱码等） */
  function isJunkTitle(text) {
    const raw = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    const t = raw.replace(/\s+/g, '');
    if (t.length < 6) return true;                        // 太短：多为栏目名
    if (!/[\u4e00-\u9fa5A-Za-z]/.test(t)) return true;    // 无中英文字符
    if (t.indexOf('\uFFFD') >= 0) return true;            // 含乱码替换字符（编码错误）
    if (JUNK_EXACT.has(t) || JUNK_EXACT.has(raw)) return true;
    for (const re of JUNK_RES) if (re.test(t) || re.test(raw)) return true;
    if (isLabelCombo(t)) return true;                     // 栏目拼盘
    // 多段短词拼接（"首页 关于我们"）也是导航
    const parts = raw.split(' ');
    if (parts.length >= 2 && parts.every(p => p.length <= 6)) return true;
    // 纯 ASCII 短串：工具入口 / 代码残留（如 "level-2"）
    if (/^[\x20-\x7E]+$/.test(t) && t.length < 16) return true;
    // 无中文且无足够长的英文单词 → 代码/符号残留
    const cn = (t.match(/[\u4e00-\u9fa5]/g) || []).length;
    if (cn === 0 && !/[A-Za-z]{4,}/.test(t)) return true;
    return false;
  }

  /** 清洗标题：去标签 → 解实体 → 压空白 → 截断 → 校验。无效返回 '' */
  function cleanTitle(text) {
    let t = String(text == null ? '' : text).replace(/<[^>]*>/g, '');
    t = decodeEntities(t).replace(/\s+/g, ' ').trim().slice(0, 90);
    if (isJunkTitle(t)) return '';
    return t;
  }

  /** 本地日期格式化（避免 toISOString 的 UTC 时区偏移） */
  function fmtLocalDate(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  /** 今天的 YYYY-MM-DD */
  function todayStr() { return fmtLocalDate(new Date()); }

  /**
   * 实时抓取失败时，决定按优先级回退读取哪些「仓库内置快照」日期。
   * 返回：日期数组（降序，第一个即最优）。清单不可用时向前回溯 maxLookback 天。
   * @param {object|null} manifest 仓库清单 { dates: ['YYYY-MM-DD', ...] }
   * @param {string} today 'YYYY-MM-DD'
   * @param {number} maxLookback 无清单时向前回溯的天数
   */
  function snapshotCandidates(manifest, today, maxLookback) {
    maxLookback = maxLookback == null ? 14 : maxLookback;
    const out = [];
    const push = (d) => {
      if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && out.indexOf(d) < 0) out.push(d);
    };
    const dates = (manifest && Array.isArray(manifest.dates)) ? manifest.dates.slice() : [];
    // 清单里只取不晚于今天的日期，按降序优先
    dates.filter(d => typeof d === 'string' && d <= today).sort().reverse().forEach(push);
    if (out.length) return out;
    // 清单不可用：从今天起向前回溯
    const base = /^\d{4}-\d{2}-\d{2}$/.test(today || '') ? new Date(today + 'T00:00:00') : new Date();
    for (let i = 0; i < maxLookback; i++) {
      const d = new Date(base.getTime());
      d.setDate(d.getDate() - i);
      push(fmtLocalDate(d));
    }
    return out;
  }

  /* ============================================================
   * batch56：严格分类引擎（主题判定）
   * ------------------------------------------------------------
   * 背景（用户实测反馈）：旧逻辑「命中任一关键词即归入」误伤严重 ——
   *   例：中信证券研报《AI算力迈入全液冷时代》被归到「互联网电商」，
   *       只因正文出现「主流平台」的“平台”二字；「出海→跨境电商」「中信/证券→银行券商」
   *       「直播→数字媒体」「关税→自贸港」同属这一类误伤。
   * 新逻辑（四道闸门）：
   *   ① 词权（特异度）：词越长越专 → 权重越高；1~2 字泛词权重很低。
   *   ② 歧义折价：同一个词在本层词典里被 ≥2 个类别共用 → 打折；≥3 个 → 重罚（视为泛词）。
   *   ③ 位置加权：命中落在开头 SUBJ_HEAD 字（事件主体区）→ ×1.35。
   *   ④ 主体判定（用户要求「对内容和主要发文主体进行判断」）：
   *       - 券商研报 / 媒体刊文（研报、刊文、记者、分析师…）只是**转述方**，
   *         它名字里的词（中信、证券、日报…）一律不计分 —— 避免把研报来源当成新闻主题；
   *       - 公司/机构是**事件主角**时（Meta宣布、高通宣布…），按 ENTITY_MAP 给对应类别加分。
   * 最后裁决：总分 < MIN_SCORE 淘汰；只保留 ≥ max(MIN_SCORE, REL_CUT×最高分) 的类别（最多 MAX_KEEP 个），
   *          「顺带提到」的类别被相对分挤掉，主线类别留下来。
   *   ⑤ 泛词闸门（本批新增）：若一条新闻对某类别**只命中泛词**（specific<=0，无具体词/组合规则/事件主体支撑），
   *          即使总分达标也丢弃——杜绝「供应链/产业链/市场/龙头」等跨类别泛词把无关新闻塞进类别
   *          （如「耐心资本布局供应链」「美国以色列冲突冲击全球供应链」不再误入「苹果概念」）。
   * ============================================================ */
  const STRICT_CFG = {
    MIN_SCORE: 1.0,      // 归入某类的最低分（低于此值视为顺带提到）
    REL_CUT: 0.5,        // 相对截断收紧：只保留 ≥ 最高分 × 0.5 的类别，砍掉「顺带提到」的弱兄弟类
    MAX_KEEP: 4,         // 一条新闻最多归入 4 个类别，避免一条新闻散到过多分类
    GENERIC_ONLY_DROP: true, // 第⑤闸门：某类别仅被泛词命中（无具体词/主体支撑）则丢弃，杜绝「供应链/市场」乱入
    HEAD: 40,            // 「开头主体区」长度
    HEAD_BOOST: 1.35,    // 主体区内命中的加权
    ENTITY_BONUS: 1.8,   // 事件主角（公司/机构）命中时的加分
    COMBO_SCORE: 2.4,    // must/any 组合规则整体命中的基础分
    AMB2: 0.8,           // 被 2 个类别共用的词的折价
    AMB3: 0.4,           // 被 ≥3 个类别共用的词的折价
    GENERIC: 0.45        // 通用泛词（平台/出海/订单…）的折价
  };

  /** 主体（公司/机构/国家）→ 该主体真正对应的类别名。命中时给该类别加分。 */
  const ENTITY_MAP = {
    // 科技 / 半导体 / 算力
    '英伟达': ['算力', '半导体', '人工智能'], 'NVIDIA': ['算力', '半导体'], 'AMD': ['半导体', '算力'],
    '高通': ['半导体', '通信'], '英特尔': ['半导体', '芯片'], '台积电': ['半导体', '芯片'],
    '三星电子': ['半导体', '存储芯片'], 'SK海力士': ['半导体', '存储芯片'], '美光': ['半导体', '存储芯片'],
    '阿斯麦': ['半导体设备'], '寒武纪': ['国产芯片', '算力', '半导体'], '海光': ['国产芯片', '半导体'],
    '中芯国际': ['半导体', '芯片'], '华为': ['通信', '国产替代', '消费电子'], '苹果': ['消费电子', '手机'],
    '微软': ['计算机', '人工智能'], '谷歌': ['人工智能', '互联网'], 'OpenAI': ['人工智能', '大模型'],
    'DeepSeek': ['人工智能', '大模型'], '字节': ['互联网', '人工智能'], '腾讯': ['互联网', '传媒'],
    '阿里': ['互联网', '电商', '人工智能'], '百度': ['互联网', '人工智能', '自动驾驶'],
    '京东': ['互联网', '电商'], '美团': ['互联网', '本地生活'], '拼多多': ['互联网', '电商'],
    '亚马逊': ['互联网', '跨境电商'], 'Meta': ['互联网', '元宇宙'], '小米': ['消费电子', '手机', '汽车'],
    'SpaceX': ['商业航天'], '星链': ['商业航天'],
    // 新能源 / 汽车
    '特斯拉': ['汽车', '电动车', '自动驾驶'], '比亚迪': ['汽车', '电动车', '锂电池'],
    '宁德时代': ['锂电池', '储能', '电力设备'], '蔚来': ['汽车', '电动车'], '小鹏': ['汽车', '电动车'],
    '理想': ['汽车', '电动车'], '丰田': ['汽车'], '大众汽车': ['汽车'], '宝马': ['汽车'], '奔驰': ['汽车'],
    '隆基': ['光伏', '电力设备'], '通威': ['光伏'], '阳光电源': ['光伏', '储能'],
    '宇树': ['人形机器人', '机器人'], '优必选': ['人形机器人', '机器人'],
    // 金融
    '中信证券': ['非银金融', '券商'], '中金公司': ['非银金融'], '国泰海通': ['非银金融'],
    '高盛': ['非银金融'], '摩根士丹利': ['非银金融'], '摩根大通': ['非银金融'], '伯克希尔': ['非银金融'],
    '美联储': ['银行'], '中国人民银行': ['银行'], '欧洲央行': ['银行'], '日本央行': ['银行'],
    // 资源 / 能源
    '中石油': ['石油石化'], '中石化': ['石油石化'], '中海油': ['石油石化'], '沙特阿美': ['石油石化'],
    '埃克森美孚': ['石油石化'], '壳牌': ['石油石化'], 'OPEC': ['石油石化'],
    '紫金矿业': ['有色金属', '贵金属'], '必和必拓': ['有色金属'], '淡水河谷': ['钢铁', '有色金属'],
    '中国神华': ['煤炭'],
    // 医药 / 消费 / 其它
    '辉瑞': ['医药生物', '创新药'], '默沙东': ['医药生物', '创新药'], '诺华': ['医药生物'],
    '恒瑞医药': ['医药生物', '创新药'], '药明康德': ['医药生物'],
    '茅台': ['食品饮料', '白酒'], '五粮液': ['食品饮料', '白酒'], '伊利': ['食品饮料'],
    '美的': ['家用电器', '家电'], '格力': ['家用电器', '家电'], '海尔': ['家用电器', '家电'],
    '沃尔玛': ['商贸零售'], '百思买': ['商贸零售'], '麦当劳': ['社会服务']
  };

  /** 主体抽取：句首「谁 + 谓词」。例：中信证券研报称 / Meta宣布 / 高通宣布 */
  const SUBJECT_RE = /^([^，,。；;！!？?（(、\s]{2,12}?)(?=宣布|表示|称|研报|公告|刊文|报道|透露|预计|计划|拟|指出|强调|发布|推出|签署|达成|启动|获批|拟收购)/;
  /** 转述方 hint：研报 / 媒体刊文 —— 这类主体只是转述，不代表新闻主题 */
  const RELAY_HINT = /(研报|刊文|评论员|分析师|记者|据报道|文章指出|文章称|社论|媒体|据.{0,6}日报)/;
  const RELAY_ENTITY = /(证券|基金|资管|研究所|研究院|日报|时报|周刊|商报|网|电视台|通讯社|新闻社|财联社|路透|彭博|华尔街见闻|经济观察)/;

  function extractSubject(text) {
    const t = String(text || '');
    const m = SUBJECT_RE.exec(t);
    const name = m ? m[1] : '';
    const len = name ? name.length : 0;
    const relay = !name || RELAY_HINT.test(t.slice(0, STRICT_CFG.HEAD)) || RELAY_ENTITY.test(name);
    return { name: name, len: len, relay: relay };
  }

  /**
   * 通用泛词表：这些词在任何主题里都可能出现（「平台」「出海」「订单」「项目」…），
   * 单独出现**不足以判定主题** —— 只在本类另有强词命中时作为佐证（×0.45）。
   * 典型误伤：中信证券《AI算力迈入全液冷时代》里的「主流平台」→ 旧逻辑直接归到「互联网电商」。
   */
  const GENERIC_WORDS = {
    // 业务/经营泛词
    '平台': 1, '出海': 1, '服务': 1, '系统': 1, '产业': 1, '领域': 1, '市场': 1, '业务': 1, '产品': 1,
    '客户': 1, '用户': 1, '数据': 1, '网络': 1, '信息': 1, '资源': 1, '设备': 1, '材料': 1, '制造': 1,
    '工业': 1, '企业': 1, '公司': 1, '集团': 1, '行业': 1, '板块': 1, '概念': 1, '龙头': 1, '产能': 1,
    '厂商': 1, '标准': 1, '落地': 1, '项目': 1, '合作': 1, '增长': 1, '需求': 1, '供给': 1, '订单': 1,
    '业绩': 1, '转型': 1, '升级': 1, '应用': 1, '布局': 1, '推进': 1, '加速': 1, '支持': 1, '技术': 1,
    '创新': 1, '研发': 1, '投资': 1, '融资': 1, '资金': 1, '资本': 1, '生态': 1, '方案': 1, '场景': 1,
    '模式': 1, '渠道': 1, '品牌': 1, '门店': 1, '物流': 1, '仓储': 1, '管理': 1, '运营': 1, '销售': 1,
    '营销': 1, '广告': 1, '内容': 1, '版权': 1, '监管': 1, '合规': 1, '库存': 1, '招标': 1, '中标': 1,
    '签约': 1, '开工': 1, '投产': 1, '竣工': 1, '扩产': 1, '减产': 1, '停产': 1, '出口': 1, '进口': 1,
    '贸易': 1, '消费': 1, '价格': 1, '规模': 1, '预期': 1, '计划': 1, '战略': 1, '协议': 1, '签署': 1,
    '收购': 1, '并购': 1, '重组': 1, '上市': 1, '发行': 1, '股份': 1, '股东': 1, '回购': 1, '增持': 1,
    '分红': 1, '基金': 1, '机构': 1, '评级': 1, '涨价': 1, '降价': 1, '提价': 1, '缺口': 1, '紧张': 1,
    '刺激': 1, '补贴': 1, '退税': 1, '关税': 1, '制裁': 1, '谈判': 1, '会晤': 1, '声明': 1, '讲话': 1,
    '选举': 1, '法案': 1, '批复': 1, '新规': 1, '出台': 1, '试点': 1, '示范': 1, '规划': 1, '公告': 1,
    '报告': 1, '直播': 1, '基建': 1, '供应': 1, '全球': 1, '国际': 1, '国内': 1, '海外': 1, '本土': 1,
    // 实测误伤补齐：「射电信号」→轨交设备、「智能眼镜」→饰品、「商业船只」→零售、
    // 「股指期货」→多元金融、「可用金属库存」→贵金属
    '信号': 1, '眼镜': 1, '商业': 1, '期货': 1, '金属': 1, '资金': 1, '车辆': 1,
    // 机构名碎片（会命中券商/银行的简称，靠主体判定之外再兜一层）
    '中信': 1, '中金': 1, '国泰': 1, '华泰': 1, '招商': 1, '证券': 1,
    // 跨类别泛词（实测泄漏源）：「供应链/产业链」会被苹果概念等几十个类别共用，
    // 一条「耐心资本布局供应链」「美国以色列冲突冲击全球供应链」的新闻不应因此塞进苹果概念
    '供应链': 1, '产业链': 1, '概念股': 1, '个股': 1, '题材': 1, '热点': 1, '主线': 1
  };

  /** 词的基础特异度权重：越长越专，越短越泛 */
  function kwSpecificity(kw) {
    const n = kw.length;
    if (/^[A-Za-z0-9]/.test(kw)) {          // ASCII 术语（GPU / HBM / eVTOL…）
      if (n >= 6) return 2.0;
      if (n === 5) return 1.8;
      if (n === 4) return 1.6;
      if (n === 3) return 1.3;
      return 1.0;                            // AI / IP / 5G 这类 2 字符：靠歧义折价兜底
    }
    if (n >= 5) return 2.2;
    if (n === 4) return 1.8;
    if (n === 3) return 1.4;
    if (n === 2) return 1.0;
    return 0.35;                             // 单字：几乎不具判定力
  }

  /** 词典索引：统计每个词被多少个类别共用（歧义度），按词典缓存 */
  const DICT_INDEX = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
  function dictIndex(dict) {
    if (DICT_INDEX && DICT_INDEX.has(dict)) return DICT_INDEX.get(dict);
    const cnt = Object.create(null);
    for (const name in dict) {
      const rule = dict[name];
      let kws = [];
      if (Array.isArray(rule)) kws = rule;
      else if (rule) {
        kws = (rule.any || []).slice();
        (rule.must || []).forEach(g => { if (Array.isArray(g)) kws = kws.concat(g); });
      }
      const seen = Object.create(null);
      for (let i = 0; i < kws.length; i++) {
        const kw = kws[i];
        if (typeof kw !== 'string' || !kw || seen[kw]) continue;
        seen[kw] = 1;
        cnt[kw] = (cnt[kw] || 0) + 1;
      }
    }
    if (DICT_INDEX) DICT_INDEX.set(dict, cnt);
    return cnt;
  }

  function kwWeight(kw, cnt) {
    let w = kwSpecificity(kw);
    const n = cnt[kw] || 1;
    if (n >= 3) w *= STRICT_CFG.AMB3;
    else if (n === 2) w *= STRICT_CFG.AMB2;
    if (GENERIC_WORDS[kw]) w *= STRICT_CFG.GENERIC;   // 泛词：只作佐证，不能单独定性
    return w;
  }

  /**
   * 关键词命中判定（取代裸 indexOf）——短英文缩写按「整词边界」匹配，杜绝嵌在长单词里误中。
   * 例：XR设备 关键词 "AR" 不得匹配 SIDECAR 内部的 AR；"VR" 不得匹配 EVERY；"AI" 不得匹配 EMAIL。
   * 仅对 ≤4 个大写字母/数字的缩写（AR/VR/MR/XR/AI/GPU/HBM/5G…）启用边界；
   * 其余关键词（中文词、长英文术语）仍用子串匹配，行为不变。
   * @returns {number} 关键词首字符在文本中的位置；未命中返回 -1（与 indexOf 语义保持一致，便于复用位置加权）。
   */
  /**
   * 易误命中防护表：短关键词（品牌名 / 外文译名 / 形容词）作为子串嵌进更长词时会张冠李戴。
   * 这里登记「已知碰撞」，命中但处于这些「禁止上下文」中时视为不命中。
   * 例：
   *   - 伊利（乳业品牌）⊂ 伊利诺伊 / 伊利诺斯（Illinois）→ 把「美国伊利诺伊大学」错归食品饮料；
   *   - 美的（美的集团）⊂ 美丽的（形容词）→ 把「美丽的风景」错归家电；
   *   - 有色（有色金属）⊂ 有色眼镜 → 错归有色金属。
   * 仅对确实发生过碰撞、且禁止上下文可精确判定的短词登记，避免误杀正常命中。
   */
  const FRAGILE_KW = {
    '伊利': (t, p) => t.slice(p, p + 3).indexOf('伊利诺') === 0,        // 伊利诺伊 / 伊利诺斯(州)
    '美的': (t, p) => (p > 0 && t[p - 1] === '丽'),                   // 美丽的
    '有色': (t, p) => t.slice(p, p + 3) === '有色眼',                 // 有色眼镜
    // AI⊂AI沉浸式/AI直播/AI综艺/AI短剧/AI影视 等文娱营销词 → 不应归「人工智能」行业概念；
    // 仅当文本明显属于文娱/影视/综艺/院线/直播/短剧/节目/影视剧 等领域时屏蔽，正常 AI 产业新闻（芯片/大模型/算力/机器人/制药…）不受影响。
    'AI': (t, p) => /(综艺|影视|院线|爱奇艺|腾讯视频|优酷|芒果TV|芒果|电影与娱乐|演唱会|直播|短剧|出品|节目|传媒|电视|影院|剧集|票房|真人秀|综艺节目|影视剧|电视剧|电影|短视频|数字人|写真|滤镜|沉浸式)/.test(t),
    // 电视⊂电视剧/电视台/电视广播/电视网/电视节目/电视直播/电视综艺 → 不应归「黑色家电/黑电」（家电）；仅当「电视」后紧跟这些文娱/广播词时屏蔽，电视机/电视面板/电视销量 仍正常命中家电。
    '电视': (t, p) => /^(剧|台|广播|网|节目|直播|综艺|栏目|频道|连续剧|专题|院线)/.test(t.slice(p + 2)),
    // 南海⊂华南海南（华南 + 海南 相邻）→ 不应归「军事战争/地缘」；南海局势/南海问题/南海海域 仍正常命中。
    // 命中条件：南 前面是 华（即华南）且 海 后面是 南（即海南）——精确匹配「华南海南」误嵌。
    '南海': (t, p) => (p > 0 && t[p - 1] === '华' && t[p + 2] === '南'),
    // 冲突⊂并不冲突/无冲突/免冲突/非冲突/利益冲突/冲突法 → 不应归「军事战争」；中东冲突/俄乌冲突/地区冲突 仍正常命中。
    '冲突': (t, p) => (p > 0 && ['不', '无', '免', '非', '益'].indexOf(t[p - 1]) >= 0) || t[p + 2] === '法'
  };
  function kwBlocked(kw, t, p) {
    const g = FRAGILE_KW[kw];
    return g ? !!g(t, p) : false;
  }

  const _KW_RE = Object.create(null);
  function kwPos(text, kw) {
    if (/^[A-Z0-9]{2,4}$/.test(kw)) {
      let re = _KW_RE[kw];
      if (!re) re = _KW_RE[kw] = new RegExp('(^|[^A-Za-z0-9_])' + kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9_])');
      const mm = re.exec(text);
      if (!mm) return -1;
      const pos = mm.index + (mm[1] ? 1 : 0);
      if (kwBlocked(kw, text, pos)) return -1;  // 缩写同样受易误命中防护（如 AI⊂AI沉浸式）
      return pos;
    }
    const p = text.indexOf(kw);
    if (p < 0) return -1;
    if (kwBlocked(kw, text, p)) return -1;   // 短词嵌进更长词（译名/形容词）→ 不命中
    return p;
  }

  /**
   * 对一条文本，在给定词典上给每个候选类别打分（核心函数，三处分类入口共用）。
   * @param {string} text 已清洗的文本
   * @param {Object} dict 词典：类别键 → 关键词数组 或 {must,any}
   * @param {string[]} keys 候选键（决定遍历顺序与返回范围）
   * @param {(k:string)=>string} nameOf 键 → 类别显示名（主体加分按显示名匹配 ENTITY_MAP）
   * @returns {Array<{key:string,name:string,score:number}>} 已裁决、按分降序
   */
  function scoreEntries(text, dict, keys, nameOf) {
    const t = String(text || '');
    if (!t || !dict) return [];
    const cnt = dictIndex(dict);
    const sub = extractSubject(t);
    const head = STRICT_CFG.HEAD;
    const scored = [];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const rule = dict[k];
      if (!rule) continue;
      let s = 0;
      // specific：非泛词（具体词/组合规则/事件主体）累计分。
      // 第⑤闸门：若一条新闻对该类别只命中泛词（specific<=0），视为「顺带提到」，丢弃——避免「供应链/市场/龙头」把无关新闻塞进类别。
      let specific = 0;
      if (Array.isArray(rule)) {
        for (let j = 0; j < rule.length; j++) {
          const kw = rule[j];
          if (typeof kw !== 'string' || !kw) continue;
          const p = kwPos(t, kw);
          if (p < 0) continue;
          // 转述方屏蔽：券商/媒体研报的主体名里的词不计分（中信、证券、日报…）
          if (sub.relay && sub.len && p < sub.len) continue;
          const w = kwWeight(kw, cnt) * (p < head ? STRICT_CFG.HEAD_BOOST : 1);
          s += w;
          if (!GENERIC_WORDS[kw]) specific += w;
        }
      } else {
        // {must,any} 组合规则：整体命中本身就是强信号（视为具体）；any 里的词另计词权
        if (_hitRule(t, rule)) { s += STRICT_CFG.COMBO_SCORE; specific += STRICT_CFG.COMBO_SCORE; }
        const anyKw = rule.any || [];
        for (let j = 0; j < anyKw.length; j++) {
          const kw = anyKw[j];
          const p = kwPos(t, kw);
          if (p < 0) continue;
          if (sub.relay && sub.len && p < sub.len) continue;
          const w = kwWeight(kw, cnt) * (p < head ? STRICT_CFG.HEAD_BOOST : 1);
          s += w;
          if (!GENERIC_WORDS[kw]) specific += w;
        }
      }
      // 事件主角加分（转述方不加）——主体命中视为「具体」，可单独定性
      if (!sub.relay && sub.name) {
        const nm = nameOf ? nameOf(k) : k;
        for (const ent in ENTITY_MAP) {
          const ep = sub.name.indexOf(ent);
          if (ep < 0 || kwBlocked(ent, sub.name, ep)) continue;   // 译名/形容词碰撞防护
          const cats = ENTITY_MAP[ent];
          for (let c = 0; c < cats.length; c++) {
            if (cats[c] === nm || String(k) === cats[c]) { s += STRICT_CFG.ENTITY_BONUS; specific += STRICT_CFG.ENTITY_BONUS; break; }
          }
        }
      }
      // 第⑤闸门：仅泛词命中（无具体词/主体支撑）→ 丢弃
      if (s > 0 && specific <= 0) continue;
      if (s > 0) scored.push({ key: k, name: nameOf ? nameOf(k) : k, score: s });
    }
    if (!scored.length) return [];
    scored.sort((a, b) => b.score - a.score);
    const max = scored[0].score;
    if (max < STRICT_CFG.MIN_SCORE) return [];
    const cut = Math.max(STRICT_CFG.MIN_SCORE, max * STRICT_CFG.REL_CUT);
    return scored.filter(x => x.score >= cut).slice(0, STRICT_CFG.MAX_KEEP);
  }

  /* ---------- 分类（7 大类，互斥：取最高分） ---------- */
  function classify(text) {
    const t = (text || '').toString();
    if (!t) return '财经';
    const rows = scoreEntries(t, CATEGORY_KEYWORDS, CATEGORIES, k => k);
    return rows.length ? rows[0].key : '财经';   // 投资工具语境下，未达门槛归为财经
  }

  /* ---------- 标题归一化（用于相似度比较） ---------- */
  const FILLER = /[的\s，。、：:；;！!？?""''「」()（）\[\]【】#@—\-_~·…“”‘’\u3000]/g;
  function normalizeTitle(t) {
    return (t || '').toString().toLowerCase().replace(FILLER, '');
  }

  /* 字符 bigram 集合 */
  function bigrams(s) {
    s = normalizeTitle(s);
    const set = new Set();
    if (s.length <= 2) { if (s) set.add(s); return set; }
    for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
    return set;
  }

  /* Jaccard 相似度 */
  function jaccard(a, b) {
    if (!a.size || !b.size) return 0;
    let inter = 0;
    for (const x of a) if (b.has(x)) inter++;
    const uni = a.size + b.size - inter;
    return uni ? inter / uni : 0;
  }

  /* 抽取高信号 token（公司/人物/数字百分比/特定名词）用于交叉验证 */
  const SIGNAL_RE = /(比特币|以太坊|黄金|原油|美联储|央行|特斯拉|苹果|英伟达|华为|腾讯|阿里|字节|茅台|\d+(\.\d+)?%|\d+(\.\d+)?亿|\d+(\.\d+)?万|涨停|跌停|加息|降息|制裁|关税|重组|并购|上市|退市)/g;
  function signalTokens(t) {
    const m = (t || '').match(SIGNAL_RE) || [];
    return new Set(m.map(x => x.toLowerCase()));
  }

  /* 两标题是否同话题（保留对外 API；内部走等价特征判定） */
  function isSameTopic(a, b) {
    return sameFeat(titleFeat(a), titleFeat(b));
  }

  /** 20261226e：标题特征（归一化标题 + bigram 集合 + 信号词），在三处判定间复用，
   *  避免 O(N²) 聚类里对同一标题反复跑正则/构造 Set。feat 缓存的是纯计算结果，
   *  与直接调用 normalizeTitle/bigrams/signalTokens 逐字节一致，不改任何判定口径。 */
  function titleFeat(text) {
    const na = normalizeTitle(text);
    return { na: na, nb: bigrams(na), sa: signalTokens(text) };
  }
  function sameFeat(A, B) {
    if (!A.na || !B.na) return false;
    if (A.na === B.na) return true;
    if (Math.abs(A.na.length - B.na.length) > Math.max(6, A.na.length * 0.6)) return false;
    if (jaccard(A.nb, B.nb) >= 0.5) return true;
    if (A.sa.size && B.sa.size) {
      let common = 0;
      for (const x of A.sa) if (B.sa.has(x)) common++;
      if (common >= 2) return true;
    }
    return false;
  }

  /** 跨站聚类核心（生成器）。chunked=true 时按时间片 yield 让出主线程；
   *  同步版 clusterItems 与分片版 clusterItemsGen 共用此核心，结果逐字节一致。 */
  function* _clusterItemsCore(items, win, chunked) {
    // 20261112c：最终保险——跨站重合榜的展开明细同样只接纳「可证明落在窗口内」的新闻
    const list = (items || []).filter(it => it && it.text && itemInWin(it, win));
    const clusters = [];
    const featCache = new Map();
    const getFeat = (text) => {
      let f = featCache.get(text);
      if (!f) { f = titleFeat(text); featCache.set(text, f); }
      return f;
    };
    let sliceStart = chunked ? Date.now() : 0;
    for (let idx = 0; idx < list.length; idx++) {
      const it = list[idx];
      const cur = getFeat(it.text);
      let placed = false;
      for (const c of clusters) {
        if (sameFeat(c._feat, cur)) {
          c.items.push(it);
          if (c.siteRanks.indexOf(it.sourceRank) < 0) {
            c.siteRanks.push(it.sourceRank);
            c.siteNames.push(it.sourceName);
          }
          // 选取更长/更完整的标题作为代表（同步刷新其特征缓存）
          if (it.text.length > c.repTitle.length) { c.repTitle = it.text; c._feat = cur; }
          placed = true;
          break;
        }
      }
      if (!placed) {
        clusters.push({
          repTitle: it.text,
          count: 1,
          siteRanks: [it.sourceRank],
          siteNames: [it.sourceName],
          items: [it],
          _feat: cur
        });
      }
      if (chunked && (idx & 15) === 0 && Date.now() - sliceStart >= 20) {
        yield;
        sliceStart = Date.now();
      }
    }
    clusters.sort((a, b) => b.siteRanks.length - a.siteRanks.length || b.count - a.count);
    const total = SOURCE_ORDER.length;
    // 清理内部特征字段，返回结构与旧版逐字段一致
    clusters.forEach(c => { c.ratio = c.siteRanks.length + '/' + total; delete c._feat; });
    return clusters;
  }

  /**
   * 跨站聚类：把来自不同站的同话题新闻归并。
   * @param {Array<{sourceRank:number,sourceKey:string,sourceName:string,text:string,time:string,url:string,cat:string,date?:string}>} items
   * @returns {Array<{repTitle:string, count:number, siteRanks:number[], siteNames:string[], ratio:string, items:Array}>}
   *          按出现站点数降序。
   */
  function clusterItems(items, win) {
    const g = _clusterItemsCore(items, win, false);
    let r = g.next();
    while (!r.done) r = g.next();
    return r.value;
  }
  /** 20261226e：分片版生成器，供 app.js runAnalysis 用 _runGenChunked 驱动，避免长帧假死 */
  function clusterItemsGen(items, win) {
    return _clusterItemsCore(items, win, true);
  }

  /**
   * 各站分类统计：给定多日快照的扁平 items，按 sourceKey 统计每类数量。
   * @returns {Array<{rank,key,name,color,total,byCat:Object,dist:Array<{cat,count,pct}>}>}
   */
  function siteCategoryStats(items, win) {
    const bySource = {};
    SOURCE_ORDER.forEach(s => { bySource[s.key] = { rank: s.rank, key: s.key, name: s.name, color: s.color, byCat: {}, news: {}, allNews: [], total: 0 }; });
    // 20261112c：窗口硬约束（7 大类分站统计及其新闻弹窗）
    const _src = (items || []).filter(it => itemInWin(it, win));
    for (const it of _src) {
      const st = bySource[it.sourceKey];
      if (!st) continue;
      // batch32：历史快照里的旧分类名先归一化，否则改名后这些条目会从分布统计里消失
      const cat = normalizeCategory(it.cat || '财经');
      st.byCat[cat] = (st.byCat[cat] || 0) + 1;
      // 请求S：dist 每项带上该站该分类的新闻，供点分类弹窗查看
      if (!st.news[cat]) st.news[cat] = [];
      st.news[cat].push(it);
      st.allNews.push(it);
      st.total++;
    }
    return SOURCE_ORDER.map(s => {
      const st = bySource[s.key];
      const dist = CATEGORIES.map(cat => ({ cat, name: cat, count: st.byCat[cat] || 0, news: st.news[cat] || [], sentiment: conceptSentiment(cat, st.news[cat] || []) }))
        .filter(d => d.count > 0)
        .sort((a, b) => b.count - a.count);
      const max = dist.length ? dist[0].count : 1;
      dist.forEach(d => {
        d.pct = Math.round((d.count / (st.total || 1)) * 100);
        d.width = Math.max(6, (d.count / max) * 100);
        d.news.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.time || '').localeCompare(String(a.time || '')));
      });
      return { rank: st.rank, key: st.key, name: st.name, color: st.color, total: st.total, hitTotal: st.total, byCat: st.byCat, dist, sentiment: computeCategorySentiment(st.allNews) };
    });
  }

  /**
   * 请求S：各站「主题维度」统计（默认概念，也可传 industry/product/chain/tech）。
   * 与 siteCategoryStats（7 大类，互斥、每条只归 1 类）不同：
   * 这里是**多标签命中**——一条新闻可同时命中多个概念，回答的是「这个站的新闻涉及哪些概念板块」。
   * @param {Array} items 扁平新闻（含 sourceKey / text）
   * @param {string} dimKey THEME_KEYWORDS 的维度键
   * @returns 与 siteCategoryStats 同构：dist[].news 为该站该主题命中的全部新闻，供点开弹窗
   */
  function siteThemeStats(items, dimKey, win) {
    const dict = THEME_KEYWORDS[dimKey];
    const bySource = {};
    SOURCE_ORDER.forEach(s => {
      bySource[s.key] = { rank: s.rank, key: s.key, name: s.name, color: s.color, counter: {}, bucket: {}, total: 0, hitTotal: 0 };
    });
    // 20261112c：窗口硬约束（概念/行业/产品/产业/科技 分站统计及其新闻弹窗）
    const _src = (items || []).filter(it => itemInWin(it, win));
    for (const it of _src) {
      const st = bySource[it.sourceKey];
      if (!st) continue;
      st.total++;
      if (!it || !it.text || !dict) continue;
      const hits = _hitTopics(it.text, dimKey);
      if (!hits.length) continue;
      st.hitTotal++;
      for (const name of hits) {
        st.counter[name] = (st.counter[name] || 0) + 1;
        if (!st.bucket[name]) st.bucket[name] = [];
        st.bucket[name].push(it);
      }
    }
    return SOURCE_ORDER.map(s => {
      const st = bySource[s.key];
      const dist = Object.keys(st.counter)
        .map(name => ({ name: name, cat: name, count: st.counter[name], news: st.bucket[name] || [], sentiment: conceptSentiment(name, st.bucket[name] || []) }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
      const max = dist.length ? dist[0].count : 1;
      dist.forEach(d => {
        d.pct = st.total ? Math.round((d.count / st.total) * 100) : 0;
        d.width = Math.max(6, Math.round((d.count / max) * 100));
        d.news.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.time || '').localeCompare(String(a.time || '')));
      });
      return { rank: st.rank, key: st.key, name: st.name, color: st.color, total: st.total, hitTotal: st.hitTotal, dist: dist };
    });
  }

  /* ============================================================
   * 主题维度统计（行业 / 概念 / 产品 / 产业 / 科技）
   * 与 7 大类（军事/科技/政治政策…）是不同维度：
   *   - 7 大类：每条新闻只归 1 类（互斥），回答「这是什么性质的新闻」
   *   - 主题维度：多标签命中，一条新闻可同时命中多个主题，回答「涉及哪些板块方向」
   * ============================================================ */

  const THEME_DIMENSIONS = [
    { key: 'industry', name: '行业', icon: '🏭', color: '#2563eb' },
    { key: 'concept', name: '概念', icon: '💡', color: '#e63525' },
    { key: 'product', name: '产品', icon: '📦', color: '#0a7d3e' },
    { key: 'chain', name: '产业', icon: '⛓️', color: '#b45309' },
    { key: 'tech', name: '科技', icon: '🔬', color: '#7c3aed' }
  ];

  /* 维度 → { 主题名: [别名…] }。命中任一别名即该主题 +1（同一主题每条只计一次） */
  const THEME_KEYWORDS = {
    industry: {
      '半导体': ['半导体', '芯片', '晶圆', '芯片制造', '封测', '光刻', '硅片', '集成电路', 'IC设计', '硅光', '存储芯片', '封装基板', 'LED', '量子', '氮化镓', '激光器', '光芯片', '二极管'],
      '消费电子': ['消费电子', 'PCB', '面板', 'LED', '光学', '摄像模组', '被动元件', '手机产业链', '量子', '氮化镓', '激光器', '光芯片', '二极管', '光模块'],
      '计算机软件': ['计算机', '软件', 'SaaS', '操作系统', '数据库', '网络安全', '信创', '云原生'],
      '传媒': ['传媒', '影视', '出版', '广告', '文娱', '短剧', '院线', 'IP衍生'],
      '通信': ['通信', '运营商', '光模块', '光通信', '基站', '卫星通信', '光纤'],
      '互联网': ['互联网', '电商', '平台经济', '直播带货', '外卖', '短视频', '游戏', '腾讯', '阿里', '京东', '美团', '字节', '百度', '快手', '网易', '携程', '拼多多', '小红书'],
      '汽车': ['汽车', '乘用车', '商用车', '整车', '车企', '汽车零部件', '特斯拉', '比亚迪', '零跑', '蔚来', '理想', '小鹏', '赛力斯', '长城汽车', '吉利', '奇瑞', '上汽', '广汽'],
      '机械设备': ['机械', '工程机械', '机床', '工业母机', '自动化设备', '减速器', '叉车'],
      '电力设备': ['电力设备', '光伏', '风电', '储能', '锂电', '电池', '逆变器', '特高压', '电网', '核电', '输配电', '充电桩'],
      '国防军工': ['军工', '国防', '航空工业', '导弹', '雷达', '军贸', '军用', '兵器'],
      '医药生物': ['医药', '生物', '医疗', '创新药', '疫苗', '医院', '中药', '器械', '超声', '影像', 'CXO', '集采', '药企', '制药', '医疗健康'],
      '食品饮料': ['食品', '饮料', '白酒', '啤酒', '乳业', '调味品', '预制菜', '茅台', '五粮液', '农夫山泉'],
      '家电': ['家电', '白电', '黑电', '空调', '冰箱', '洗衣机', '美的', '格力', '海尔'],
      '银行': ['银行', '商业银行', '信贷', '存款', '贷款', '息差', '招商银行', '工商银行', '建行'],
      '非银金融': ['券商', '证券', '保险', '信托', '公募', '私募', '投行', '财富管理', 'IPO'],
      '房地产': ['房地产', '地产', '楼市', '房价', '房企', '物业', '住建', '土地出让', '保交楼'],
      '石油石化': ['石油', '原油', '油价', '石化', '天然气', '炼化', 'OPEC', '油轮', '布伦特', '成品油'],
      '煤炭': ['煤炭', '焦煤', '动力煤', '煤价', '煤化工', '煤电'],
      '有色金属': ['有色', '黄金', '白银', '铜价', '铝价', '锂矿', '稀土', '钨', '镍', '贵金属', '金价'],
      '钢铁': ['钢铁', '钢材', '螺纹钢', '铁矿', '粗钢', '特钢'],
      '基础化工': ['化工', '化肥', '农药', '树脂', '纯碱', '维生素', '新材料', '精细化工'],
      '农林牧渔': ['农业', '养殖', '生猪', '猪肉', '种业', '饲料', '粮食', '水产', '禽类', '乡村振兴'],
      '建筑建材': ['建筑', '基建', '水泥', '玻璃', '防水', '钢结构', '工程承包'],
      '交通运输': ['航运', '港口', '航空', '机场', '快递', '物流', '铁路', '高速', '运费', '集装箱'],
      '公用事业': ['公用事业', '环保', '水务', '燃气', '电力运营', '垃圾发电', '城市供水'],
      '纺织服装': ['纺织', '服装', '鞋帽', '棉花', '服饰'],
      '商贸零售': ['零售', '超市', '百货', '免税', '连锁店'],
      '社会服务': ['旅游', '酒店', '餐饮', '教育', '人力资源', '景区', '演出']
    },
    concept: {
      '人工智能': ['AI', '人工智能', '机器学习', '深度学习', '生成式', 'AGI', 'OpenAI', 'AIGC'],
      '大模型': ['大模型', 'GPT', 'ChatGPT', '文心', '豆包', '通义', 'DeepSeek', 'Llama', '千问', '基础模型'],
      '算力': ['算力', '数据中心', 'IDC', '服务器', '液冷', '超节点', '东数西算', '智算', 'GPU'],
      '机器人': ['机器人', '人形机器人', '具身智能', '灵巧手', '机器狗', '机械臂'],
      '自动驾驶': ['自动驾驶', '无人驾驶', '智驾', 'Robotaxi', '智能座舱', '车路协同', '激光雷达'],
      '低空经济': ['低空经济', 'eVTOL', '飞行汽车', '通航', '低空'],
      '商业航天': ['商业航天', '卫星互联网', '火箭', '星链', '空间站', '探月'],
      '数据要素': ['数据要素', '数据资产', '数据交易', '数据确权', '数据流通'],
      '数字经济': ['数字经济', '数字化', '产业数字化', '数字人民币', '数字贸易'],
      '国产替代': ['国产替代', '自主可控', '国产化', '信创', '鸿蒙', '昇腾', '国产芯片'],
      '华为产业链': ['华为', '问界', '海思', '鸿蒙', '昇腾', '麦芒'],
      '固态电池': ['固态电池', '半固态', '全固态'],
      '加密货币': ['加密货币', '比特币', '以太坊', '稳定币', '数字货币', '区块链', 'USDT', 'BTC'],
      '量子科技': ['量子', '量子计算', '量子通信', '量子密钥', '量子比特'],
      '可控核聚变': ['核聚变', '托卡马克', '聚变'],
      '创新药': ['创新药', 'ADC', 'GLP-1', '减肥药', '单抗', 'License-out', '临床三期'],
      '脑机接口': ['脑机接口', '神经接口', '脑科学'],
      '并购重组': ['并购', '重组', '借壳', '资产注入', '吸收合并', '控股权'],
      '市值管理': ['市值管理', '回购', '增持', '分红', '高股息', '破净'],
      '涨价题材': ['涨价', '提价', '价格上调', '缺口', '供需紧张', '周期反转', '稀缺'],
      '中特估': ['中特估', '央企', '国资', '混改'],
      '国企改革': ['国企改革', '国资改革', '混合所有制改革', '混改', '央企改革', '地方国企改革', '国资重组', '中特估', '控制权变更', '实控人变更', '控股权变更', '控股股东变更', '控股股东拟变更', '国资入主', '要约收购', '借壳上市', '资产注入', '股权划转'],
      '元宇宙': ['元宇宙', 'VR', 'AR', 'XR', '虚拟现实', '虚拟人'],
      '合成生物': ['合成生物', '生物制造', '酶催化'],
      '新能源': ['新能源', '光伏', '风电', '储能', '锂电', '氢能', '绿电']
    },
    product: {
      '芯片': ['芯片', '处理器', 'CPU', 'GPU', 'SoC', 'AI芯片', '算力芯片', '存储', '封装基板', '晶圆'],
      '手机': ['手机', '智能手机', '折叠屏', '旗舰机', 'iPhone', 'Mate', '小米', '努比亚', '荣耀', 'OPPO', 'vivo'],
      '电动车': ['电动车', '新能源车', '纯电', '混动', '插混', '换电', 'Cybercab', '车型'],
      '光伏组件': ['光伏组件', '硅料', '硅片', '电池片', '多晶硅', '组件价格'],
      '锂电池': ['锂电池', '动力电池', '电芯', '磷酸铁锂', '三元', '碳酸锂', '钠电池'],
      '储能产品': ['储能电池', '储能电站', '抽水蓄能', '储能系统'],
      '无人机': ['无人机', '飞行器', 'eVTOL', '无人机配送'],
      '医疗器械': ['医疗器械', 'DR', 'CT', 'MRI', 'IVD', '内窥镜', '成像技术', '医疗设备'],
      '药品': ['药品', '注射液', '仿制药', '生物药', '疫苗', '胶囊', '适应症'],
      '白酒': ['白酒', '酱酒', '浓香', '白酒价格'],
      '游戏': ['游戏', '手游', '版号', '电竞', '页游'],
      '软件产品': ['办公软件', '工业软件', 'ERP', 'AI应用', 'APP'],
      '家电产品': ['空调', '冰箱', '洗衣机', '油烟机', '小家电'],
      '原油产品': ['成品油', '汽油', '柴油', '燃料油', '原油期货', '液化气'],
      '黄金白银': ['金条', '黄金ETF', '银价', '黄金期货', '现货黄金'],
      '稀土': ['稀土', '永磁', '钕铁硼', '稀土配额']
    },
    chain: {
      '新能源汽车产业链': ['新能源汽车', '整车', '动力电池', '三电', '汽车产业链', '充电网络'],
      '半导体产业链': ['半导体产业', '芯片产业链', '晶圆厂', '半导体设备', '封测厂', '半导体材料'],
      '光伏产业链': ['光伏产业', '光伏产业链', '硅料环节', '组件厂', '光伏装机'],
      '储能产业': ['储能产业', '储能项目', '新型储能', '储能招标'],
      '氢能产业': ['氢能', '氢燃料', '绿氢', '电解槽', '加氢站'],
      '生物医药产业': ['生物医药', '医药产业', '医疗产业链', 'CRO', 'CDMO', '医药园'],
      '低空经济产业': ['低空产业', '通航产业', '低空基础设施'],
      '算力产业': ['算力网', '算力产业', '算力基础设施', '智算中心', '算力中心'],
      '商业航天产业': ['航天产业', '卫星产业', '火箭制造', '卫星制造'],
      '文旅产业': ['文旅', '文化旅游', '旅游产业', '演艺产业'],
      '农业产业': ['农业产业', '农业现代化', '粮食安全', '种业振兴'],
      '化工产业': ['化工产业', '化工园区', '新材料产业'],
      '军工产业': ['军工产业', '国防工业', '武器装备'],
      '数据中心产业': ['数据中心', '云计算中心', '机房', '数据基础设施']
    },
    tech: {
      '人工智能': ['AI', '人工智能', '大模型', '生成式', 'AGI', '机器学习', 'OpenAI', 'AIGC'],
      '量子计算': ['量子计算', '量子比特', '量子科技', '量子密钥'],
      '通信技术': ['5G', '6G', '基站', '毫米波', '光通信', '卫星通信'],
      '区块链': ['区块链', 'Web3', '链上', '分布式账本', '智能合约'],
      '云计算': ['云计算', '云服务', '公有云', '云原生', '混合云'],
      '物联网': ['物联网', 'IoT', '传感器', '智能家居', '可穿戴'],
      '自动驾驶': ['自动驾驶', '无人驾驶', '激光雷达', '智驾', 'Robotaxi'],
      '航天探索': ['航天', '火箭', '卫星', '空间站', '探月', '火星探测'],
      '核聚变': ['核聚变', '托卡马克', '聚变堆'],
      '基因技术': ['基因', '基因编辑', '细胞治疗', 'mRNA', '合成生物'],
      '脑科学': ['脑机接口', '脑科学', '神经调控'],
      '先进制造': ['光刻机', '3D打印', '增材制造', '精密制造', '工业母机', '纳米'],
      '光通信技术': ['硅光', '光模块', '光芯片', '光电'],
      'AR/VR': ['VR', 'AR', 'XR', '元宇宙', '虚拟现实'],
      '数字孪生': ['数字孪生', '仿真', '工业互联网'],
      '网络安全': ['网络安全', '数据安全', '密码', '零信任']
    }
  };

  /** 取某条文本命中的主题（该维度内的主题名数组）—— batch56 起走严格打分，不再「命中即算」 */
  function _hitTopics(text, dimKey) {
    const dict = THEME_KEYWORDS[dimKey];
    if (!dict) return [];
    const keys = Object.keys(dict);
    return scoreEntries(text, dict, keys, k => k).map(r => r.key);
  }

  /**
   * 主题维度统计：对一批新闻按 行业/概念/产品/产业/科技 五个维度做多标签命中统计。
   * @param {Array<{text:string, date?:string, sourceName?:string}>} items
   * @param {number} sampleMax 每个主题保留的样例标题数（用于悬停查看）
   * @returns {Array<{key,name,icon,color,total,baseTotal,topics:Array<{name,count,pct,width,samples,news}>}>}
   *          topics[].news 为该主题命中的全部新闻（引用原对象，按日期降序、站点序号升序），供点击主题就地展开
   */
  function themeStats(items, sampleMax, win) {
    sampleMax = sampleMax == null ? 3 : sampleMax;
    // 20261112c：窗口硬约束（主题分类统计展开的新闻明细）
    const list = (items || []).filter(it => it && it.text && itemInWin(it, win));
    const base = list.length;
    return THEME_DIMENSIONS.map(dim => {
      const counter = {};
      const samples = {};
      const bucket = {};
      const allNews = [];
      let hitCount = 0;
      for (const it of list) {
        const hits = _hitTopics(it.text, dim.key);
        if (!hits.length) continue;
        hitCount++;
        for (const name of hits) {
          counter[name] = (counter[name] || 0) + 1;
          if (!samples[name]) samples[name] = [];
          if (samples[name].length < sampleMax) samples[name].push(it.text);
          if (!bucket[name]) bucket[name] = [];
          bucket[name].push(it);
        }
        allNews.push(it);
      }
      const topics = Object.keys(counter)
        .map(name => ({ name, count: counter[name], samples: samples[name] || [], news: bucket[name] || [], sentiment: conceptSentiment(name, bucket[name] || []) }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
      const max = topics.length ? topics[0].count : 1;
      topics.forEach(t => {
        t.pct = base ? Math.round((t.count / base) * 100) : 0;
        t.width = Math.max(6, Math.round((t.count / max) * 100));
        // 点击主题就地展开用：日期新的在前，同一天按站点序号
        t.news.sort((a, b) =>
          String(b.date || '').localeCompare(String(a.date || '')) || ((a.sourceRank || 0) - (b.sourceRank || 0)));
      });
      return {
        key: dim.key, name: dim.name, icon: dim.icon, color: dim.color,
        total: hitCount, baseTotal: base, topics, sentiment: computeCategorySentiment(allNews)
      };
    });
  }

  /* ============================================================
   * 格隆汇每日快讯：13 个题材分类（供「全球信息」页右栏使用）
   * 与上面的 THEME_DIMENSIONS 不同：这里是「一层 13 项」，每项直接带该类全部快讯，
   * 点某项即展开该类消息（用户需求：点开可以看到分类的消息）。
   * 同样是多标签命中——一条快讯可同时进入多个分类。
   * ============================================================ */
  const BRIEF_DIMENSIONS = [{"key":"policy","name":"各省项目","icon":"🗺️","color":"#9b2fb5","projectList":true},{"key":"fortune500","name":"世界百强","icon":"🌍","color":"#b45309"},{"key":"society","name":"社会热点","icon":"🔥","color":"#db2777"},{"key":"southbound","name":"南下资金","icon":"💧","color":"#0a7d3e"},{"key":"tech","name":"科技突破","icon":"🔬","color":"#2563eb"},{"key":"leader","name":"行业标杆","icon":"🏆","color":"#0369a1"},{"key":"institution","name":"大行机构","icon":"🏦","color":"#7c3aed"},{"key":"ust","name":"美债","icon":"📉","color":"#334155"},{"key":"usstock","name":"美股","icon":"🇺🇸","color":"#e63525"},{"key":"jpkstock","name":"日韩股","icon":"🎌","color":"#0f766e"},{"key":"hkstock","name":"港股","icon":"🇭🇰","color":"#c8102e"},{"key":"gold","name":"黄金","icon":"🥇","color":"#ca8a04"},{"key":"oil","name":"石油","icon":"🛢️","color":"#57534e"},{"key":"macro","name":"宏观政策","icon":"🏛️","color":"#0e7490"},{"key":"market","name":"A股大盘","icon":"📊","color":"#be123c"},{"key":"t_半导体","name":"半导体","icon":"🏷️","color":"#2563eb"},{"key":"t_消费电子","name":"消费电子","icon":"🏷️","color":"#e63525"},{"key":"t_计算机软件","name":"计算机软件","icon":"🏷️","color":"#0a7d3e"},{"key":"t_传媒","name":"传媒","icon":"🏷️","color":"#b45309"},{"key":"t_通信","name":"通信","icon":"🏷️","color":"#7c3aed"},{"key":"t_互联网","name":"互联网","icon":"🏷️","color":"#0891b2"},{"key":"t_汽车","name":"汽车","icon":"🏷️","color":"#be185d"},{"key":"t_机械设备","name":"机械设备","icon":"🏷️","color":"#ca8a04"},{"key":"t_电力设备","name":"电力设备","icon":"🏷️","color":"#15803d"},{"key":"t_国防军工","name":"国防军工","icon":"🏷️","color":"#dc2626"},{"key":"t_医药生物","name":"医药","icon":"🏷️","color":"#4f46e5"},{"key":"t_食品饮料","name":"食品饮料","icon":"🏷️","color":"#0d9488"},{"key":"t_家电","name":"家电","icon":"🏷️","color":"#a16207"},{"key":"t_银行","name":"银行","icon":"🏷️","color":"#9333ea"},{"key":"t_非银金融","name":"非银金融","icon":"🏷️","color":"#1d4ed8"},{"key":"t_上市公司","name":"上市公司","icon":"🏢","color":"#1d4ed8"},{"key":"t_券商","name":"券商","icon":"💼","color":"#7c3aed"},{"key":"t_房地产","name":"房地产","icon":"🏷️","color":"#c2410c"},{"key":"t_石油石化","name":"石油石化","icon":"🏷️","color":"#0f766e"},{"key":"t_煤炭","name":"煤炭","icon":"🏷️","color":"#b91c1c"},{"key":"t_有色金属","name":"有色金属","icon":"🏷️","color":"#0369a1"},{"key":"t_钢铁","name":"钢铁","icon":"🏷️","color":"#65a30d"},{"key":"t_基础化工","name":"基础化工","icon":"🏷️","color":"#7c2d12"},{"key":"t_农林牧渔","name":"农林牧渔","icon":"🏷️","color":"#0e7490"},{"key":"t_建筑建材","name":"建筑建材","icon":"🏷️","color":"#9d174d"},{"key":"t_交通运输","name":"交通运输","icon":"🏷️","color":"#166534"},{"key":"t_公用事业","name":"公用事业","icon":"🏷️","color":"#a21caf"},{"key":"t_纺织服装","name":"纺织服装","icon":"🏷️","color":"#1e40af"},{"key":"t_商贸零售","name":"商贸零售","icon":"🏷️","color":"#b45309"},{"key":"t_社会服务","name":"社会服务","icon":"🏷️","color":"#047857"},{"key":"t_低空经济","name":"低空经济","icon":"🏷️","color":"#0ea5e9"},{"key":"t_宏观经济","name":"宏观经济","icon":"🏷️","color":"#7c3aed"},{"key":"t_公司动态","name":"公司动态","icon":"🏷️","color":"#b45309"},{"key":"t_市场指标","name":"市场指标","icon":"📈","color":"#0e7490"},{"key":"t_国务院","name":"国务院","icon":"🏷️","color":"#7f1d1d"},{"key":"t_国常会","name":"国常会","icon":"🏛️","color":"#b91c1c"},{"key":"t_多部门","name":"多部门","icon":"🏷️","color":"#831843"},{"key":"t_部门","name":"部门","icon":"🏛️","color":"#64748b"},{"key":"t_外交部","name":"外交部","icon":"🏷️","color":"#1e3a8a"},{"key":"t_国防部","name":"国防部","icon":"🏷️","color":"#374151"},{"key":"t_发改委","name":"发改委","icon":"🏷️","color":"#9a3412"},{"key":"t_科技部","name":"科技部","icon":"🏷️","color":"#6d28d9"},{"key":"t_工信部","name":"工信部","icon":"🏷️","color":"#0e7490"},{"key":"t_教育部","name":"教育部","icon":"🏷️","color":"#b45309"},{"key":"t_文旅部","name":"文旅部","icon":"🏷️","color":"#be185d"},{"key":"t_公安部","name":"公安部","icon":"🏷️","color":"#1d4ed8"},{"key":"t_国安部","name":"国安部","icon":"🏷️","color":"#166534"},{"key":"t_民政部","name":"民政部","icon":"🏷️","color":"#a16207"},{"key":"t_司法部","name":"司法部","icon":"🏷️","color":"#4338ca"},{"key":"t_财政部","name":"财政部","icon":"🏷️","color":"#15803d"},{"key":"t_资源部","name":"资源部","icon":"🏷️","color":"#57534e"},{"key":"t_环境部","name":"环境部","icon":"🏷️","color":"#047857"},{"key":"t_建设部","name":"建设部","icon":"🏷️","color":"#92400e"},{"key":"t_各市股指","name":"指数指标","icon":"📈","color":"#0284c7"},{"key":"t_军事战争","name":"军事战争","icon":"⚔️","color":"#b91c1c"},{"key":"t_美债加息","name":"美债加息","icon":"💹","color":"#7c3aed"},{"key":"t_国企改革","name":"国企改革","icon":"🏛️","color":"#9333ea"},{"key":"t_特黄毛","name":"特朗普","icon":"🟠","color":"#f97316"},{"key":"wallstreet","name":"华尔街","icon":"💵","color":"#047857"},{"key":"t_特斯拉","name":"特斯拉","icon":"🚗","color":"#e11d48"},{"key":"t_英伟达","name":"英伟达","icon":"💠","color":"#65a30d"},{"key":"t_消费","name":"消费","icon":"🛍️","color":"#ea580c"},{"key":"t_短剧","name":"短剧","icon":"🎬","color":"#db2777"},{"key":"t_文旅","name":"文旅","icon":"🏝️","color":"#0d9488"}];

  /* ============================================================
   * batch31：「各省项目」用的省级行政区词表。
   * 只列省/自治区/直辖市/特别行政区本体（不含地级市），
   * 因为「本年度重大项目」的发布主体基本都是省级政府/省发改委。
   * 顺序按「简称短的在后」无关，匹配时取全表命中。
   * ============================================================ */
  const PROVINCES = [
    '北京', '上海', '天津', '重庆',
    '河北', '山西', '辽宁', '吉林', '黑龙江', '江苏', '浙江', '安徽',
    '福建', '江西', '山东', '河南', '湖北', '湖南', '广东', '海南',
    '四川', '贵州', '云南', '陕西', '甘肃', '青海', '台湾',
    '内蒙古', '广西', '西藏', '宁夏', '新疆',
    '香港', '澳门'
  ];

  /* 「重大项目」特征词：与省市名同时出现才算数。
   * 选词原则——只留「项目 / 投资」语义强的词；并且刻意排除两类：
   *   ① 裸金额单位（亿元 / 万元 / 万亿）：只是单位，会把「浙江某企业营收突破 100 亿元」误判成重大项目；
   *   ② 弱动词（投产 / 竣工 / 奠基 / 动工 / 战略合作 / 基础设施 …）：
   *      配上一个高频城市名就会误伤，例如「特斯拉上海储能工厂正式投产」里的「上海 + 投产」。
   * 金额只在生成清单时抽取，不参与归类判定。 */
  const PROJECT_WORDS = [
    '重大项目', '重点项目', '重大工程', '重点工程', '一号工程',
    '项目开工', '开工建设', '集中开工', '集中签约', '项目集中开工',
    '省重点项目', '省级重点项目', '年度重点项目', '重点项目名单', '重大项目清单', '项目清单',
    '签约仪式', '项目签约', '招商引资', '项目落地', '落地开工',
    '总投资', '投资额', '投资规模', '项目投资', '拟投资', '计划投资', '年度投资',
    '百亿级', '十亿级', '亿元级'
  ];

  /* 分类 → 关键词。命中任一即归入该类。
   * 刻意避开「社会」「规划」「监管」「台风」这类过于宽泛或歧义的词：
   * 实测过宽会误伤（如「台风」会命中 F-15「台风」战斗机、「规划」会命中投资者提问）。 */
  const BRIEF_KEYWORDS = {"policy":{"must":[["北京","上海","天津","重庆","河北","山西","辽宁","吉林","黑龙江","江苏","浙江","安徽","福建","江西","山东","河南","湖北","湖南","广东","海南","四川","贵州","云南","陕西","甘肃","青海","台湾","内蒙古","广西","西藏","宁夏","新疆","香港","澳门"],["重大项目","重点项目","重大工程","重点工程","一号工程","项目开工","开工建设","集中开工","集中签约","项目集中开工","省重点项目","省级重点项目","年度重点项目","重点项目名单","重大项目清单","项目清单","签约仪式","项目签约","招商引资","项目落地","落地开工","总投资","投资额","投资规模","项目投资","拟投资","计划投资","年度投资","百亿级","十亿级","亿元级"]],"any":["重大项目","重点项目","重大工程","重点工程","集中开工","集中签约","项目集中开工","开工仪式","一批重大项目","重大项目清单","项目清单","年度重点项目","省重点项目","省级重点项目","重点项目名单","省发改委","省人民政府","省工信厅","省政府印发"]},"fortune500":["世界500强","500强","苹果","微软","亚马逊","谷歌","Meta","台积电","三星","丰田","大众汽车","宝马","奔驰","波音","可口可乐","沃尔玛","强生","辉瑞","伯克希尔","沙特阿美","壳牌","埃克森美孚","英特尔","高通","OpenAI","库克","奥特曼","巴菲特","贝索斯","扎克伯格","CEO","首席执行官","董事长","创始人","总裁","高管","换帅","任命","辞职","离任","接任","掌门人"],"society":["社会热点","社会各界","社会关注","网友","热搜","事故","灾害","地震","台风预警","台风登陆","暴雨","洪水","火灾","车祸","坠机","伤亡","遇难","救援","塌方","塌房","医疗","教育部","高校","就业","物价","房价","养老","生育","判刑","反腐","落马","游行","抗议","罢工","食品安全","民生"],"southbound":["南下资金","南向资金","港股通","沪深港通","陆股通","北向资金","南向","北向"],"tech":["突破","研发成功","全球首次","全球首个","行业首个","首次实现","首次成功","问世","量产","新技术","专利","创新","量子","核聚变","光刻","固态电池","脑机接口","人形机器人","大模型","人工智能","AI","6G","商业航天","基因编辑","mRNA","超导","HBM","算力","芯片","半导体","机器人","商业卫星","自动驾驶","昇腾","光通信","智能助理","智能助手","AI助手","个人智能助理","Manus","OpenAI","Anthropic","LED","氮化镓","激光器","光芯片","二极管"],"leader":["贵州茅台","宁德时代","比亚迪","中芯国际","隆基绿能","招商银行","中国平安","万科","海康威视","立讯精密","格力电器","美的集团","五粮液","京东方","三一重工","紫金矿业","北方稀土","恒瑞医药","迈瑞医疗","药明康德","寒武纪","中际旭创","工业富联","长江电力","中国神华","中国移动","中国石油","中国石化","中国人寿","中信证券","牧原股份","伊利股份","海天味业","金山办公","科大讯飞","阳光电源","亿纬锂能","赣锋锂业","天齐锂业","中国中免","东方财富","同花顺","顺丰控股","中兴通讯","海光信息","中国建筑","中国中铁","京沪高铁"],"institution":["高盛","摩根士丹利","大摩","摩根大通","小摩","花旗","美银","美国银行","瑞银","野村","汇丰","中金公司","华泰证券","国泰君安","招商证券","广发证券","中信建投","长江证券","华鑫证券","里昂","贝莱德","桥水","先锋领航","黑石","凯雷","软银","评级","上调","下调","目标价","研报","分析师","投行","资管"],"ust":["美债","美债收益率","美国国债","十年期","两年期","美联储","鲍威尔","FOMC","联邦基金利率","加息","降息","基点","缩表","隔夜逆回购","美元指数","国债拍卖"],"usstock":["美股","纳斯达克","道琼斯","标普500","标普","纽交所","ADR","盘前","盘后","美国股市","纳指","美国上市","SEC"],"jpkstock":["日经","东证","日股","日本股市","KOSPI","韩股","韩国股市","日本央行","日元","韩元","日本内阁","韩国央行","三星电子","SK海力士","东京证券交易所","韩国交易所"],"hkstock":["港股","恒生指数","恒指","恒生科技","港交所","H股","香港股市","中概股","香港交易所","恒生中国企业"],"gold":["黄金","金价","现货金","COMEX黄金","伦敦金","央行购金","金矿","贵金属","白银价格","金条","黄金ETF"],"oil":["原油","油价","WTI","布伦特","OPEC","石油","页岩油","炼油","成品油","天然气","油轮","原油期货","石油输出国","柴油","汽油"],"macro":["降准","加息","货币政策","政治局","国务院常务会议","财政部","央行","逆回购","MLF","社融","信贷","财政赤字","积极财政","稳增长","扩内需","转移支付","财政发力"],"market":["沪指","上证指数","深成指","深证成指","创业板指","科创板指","北证50","沪深两市","A股两市","沪市","深市","A股开盘","A股收盘","A股今日","中证指数","两市成交额"],"t_半导体":["半导体","芯片","晶圆","芯片制造","封测","光刻","硅片","集成电路","IC设计","硅光","存储芯片","封装基板","英伟达","NVIDIA","黄仁勋","LED","量子","氮化镓","激光器","光芯片","二极管"],"t_消费电子":["消费电子","PCB","面板","LED","光学","摄像模组","被动元件","手机产业链"],"t_计算机软件":["计算机","软件","SaaS","操作系统","数据库","网络安全","信创","云原生"],"t_传媒":["传媒","影视","出版","广告","文娱","短剧","院线","IP衍生"],"t_通信":["通信","运营商","光模块","光通信","基站","卫星通信","光纤"],"t_互联网":["互联网","电商","平台经济","直播带货","外卖","短视频","游戏","腾讯","阿里","京东","美团","字节","百度","快手","网易","携程","拼多多","小红书"],"t_汽车":["汽车","乘用车","商用车","整车","车企","汽车零部件","特斯拉","比亚迪","零跑","蔚来","理想","小鹏","赛力斯","长城汽车","吉利","奇瑞","上汽","广汽","马斯克"],"t_机械设备":["机械","工程机械","机床","工业母机","自动化设备","减速器","叉车"],"t_电力设备":["电力设备","光伏","风电","储能","锂电","电池","逆变器","特高压","电网","核电","输配电","充电桩"],"t_国防军工":["军工","国防","航空工业","导弹","雷达","军贸","军用","兵器"],"t_医药生物":["医药","生物","医疗","创新药","疫苗","医院","中药","器械","超声","影像","CXO","集采","药企","制药","医疗健康"],"t_食品饮料":["食品","饮料","白酒","啤酒","乳业","乳制品","原奶","牛奶","奶粉","调味品","预制菜","茅台","五粮液","伊利","农夫山泉"],"t_家电":["白色家电","黑色家电","厨卫家电","小家电","家电以旧换新","家电下乡","家电行业","家电板块","家电企业","家电股","家电市场","家电龙头","家电需求","家电销售","家电消费","家电出口","家电零售","家电品牌","白电","黑电","空调","冰箱","洗衣机","美的","格力","海尔"],"t_银行":["银行","商业银行","信贷","存款","贷款","息差","招商银行","工商银行","建行"],"t_非银金融":["券商","证券","保险","信托","公募","私募","投行","财富管理","IPO"],"t_房地产":["房地产","地产","楼市","房价","房企","物业","住建","土地出让","保交楼"],"t_石油石化":["石油","原油","油价","石化","天然气","炼化","OPEC","油轮","布伦特","成品油"],"t_煤炭":["煤炭","焦煤","动力煤","煤价","煤化工","煤电"],"t_有色金属":["有色","黄金","白银","铜价","铝价","锂矿","稀土","钨","镍","贵金属","金价"],"t_钢铁":["钢铁","钢材","螺纹钢","铁矿","粗钢","特钢"],"t_基础化工":["化工","化肥","农药","树脂","纯碱","维生素","新材料","精细化工"],"t_农林牧渔":["农业","养殖","生猪","猪肉","种业","饲料","粮食","水产","禽类","乡村振兴"],"t_建筑建材":["建筑","基建","水泥","玻璃","防水","钢结构","工程承包"],"t_交通运输":["航运","港口","航空","机场","快递","物流","铁路","高速","运费","集装箱"],"t_公用事业":["公用事业","环保","水务","燃气","电力运营","垃圾发电","城市供水"],"t_纺织服装":["纺织","服装","鞋帽","棉花","服饰"],"t_商贸零售":["零售","超市","百货","免税","连锁店"],"t_社会服务":["旅游","酒店","餐饮","教育","人力资源","景区","演出"],"t_低空经济":["低空经济","eVTOL","飞行汽车","通航","低空","无人机","低空基础设施"],"t_宏观经济":["宏观经济","经济数据","社零","GDP","CPI","PPI","工业增加值","固定资产投资","进出口","经济运行","经济指标","经济景气"],"t_公司动态":["重大合同","签署合同","中标项目","董事长","总裁","高管","辞职","任命","重大资产重组","股份回购","股权","业绩预告","年报","季报"],"t_市场指标":["盘前分析","盘后公告","早盘","午盘","尾盘","收评","复盘","早评","午评","收盘点评","开盘","收盘","三大指数","上证指数","深证成指","创业板指","科创50","北证50","沪深两市","沪指","深成指","涨停","跌停","龙虎榜","成交额","成交量","涨跌幅","飘红","飘绿","行情播报","盘口","个股涨跌","两市成交"],"t_国务院":["国务院","国务院办公厅","国常会","国务院常务会议","国务院总理","国务院印发"],"t_国常会":["国常会","国务院常务会议","李强主持召开国务院常务会议","国务院常务会议部署","国务院常务会议审议通过","国务院常务会议研究","国务院常务会议听取","国务院常务会议决定"],"t_多部门":["多部门","多个部门","部门联合","多部门联合","多部门联合印发","联合印发","联合发文"],"t_外交部":["外交部","外交部长","外交部发言人","外交部回应","外交部发言人表示"],"t_国防部":["国防部","国防部长","国防部发言人","国防部新闻发言人"],"t_发改委":["发改委","发展改革委","国家发展和改革委员会","国家发展改革委"],"t_科技部":["科技部","科学技术部","科技部部长"],"t_工信部":["工信部","工业和信息化部","工信部部长"],"t_教育部":["教育部","教育部部长"],"t_文旅部":["文旅部","文化和旅游部"],"t_公安部":["公安部"],"t_国安部":["国安部","国家安全部"],"t_民政部":["民政部"],"t_司法部":["司法部"],"t_财政部":["财政部"],"t_资源部":["资源部","自然资源部"],"t_环境部":["环境部","生态环境部"],"t_建设部":["建设部","住房和城乡建设部","住建部"],"t_各市股指":["上证指数","深成指","创业板指","恒生指数","恒生科技","国企指数","红筹","道指","纳指","标普500","标普","日经","日经225","富时","上证","深证","创业板","科创板","北证","沪深","港股","美股","日韩股","A股","股指","大盘","沪深300","中证","科创50"],"t_军事战争":["战争","冲突","俄乌","乌克兰","俄方","乌方","以色列","加沙","哈马斯","导弹","军演","北约","美军","战机","航母","核武器","边境","袭击","防空","以军","胡塞","红海","中东局势","普京","朝鲜","台海","南海","演习","轰炸","空袭","封锁","军援","弹药","伊朗","以伊","美伊","俄军","乌军","战事","开战","交火","停火","难民"],"t_美债加息":["美债","美国国债","国债收益率","美债收益率","10年期美债","美联储","加息","降息","联邦基金利率","鲍威尔","非农","议息","债务上限","缩表","美债上限","收益率曲线","美债拍卖","美债加息","美债加息","加息预期","美联储加息"],"t_国企改革":["国企改革","国资改革","混合所有制改革","混改","央企改革","地方国企改革","国资重组","国企改革深化","中特估","控制权变更","实控人变更","控股权变更","控股股东变更","控股股东拟变更","国资入主","协议转让","表决权委托","要约收购","借壳上市","资产注入","股权划转"],"wallstreet":["华尔街","Wall Street","纽交所","纳斯达克","道琼斯","道指"],"t_上市公司":["上市公司","IPO","招股","招股书","招股意向书","个股","董秘","交易所","上交所","深交所","北交所","港交所","减持","增持","回购","停牌","复牌","定增","再融资","可转债","分红","派息","股东大会","财报","年报","季报","中报","三季报","业绩预告","净利润","营收","营业收入","归母净利润","股权","并购","重组","重大资产重组","问询函","监管函","关注函","融资融券","龙虎榜","涨停","跌停","新股","申购","中签","路演","市值","破发","破净","过会","上市委","辅导备案"],"t_券商":["券商","证券公司","证券行业","券商板块","证券板块","券商股","中信证券","中信建投","华泰证券","国泰君安","招商证券","广发证券","海通证券","银河证券","国信证券","申万宏源","中金公司","东方证券","光大证券","平安证券","兴业证券","浙商证券","财通证券","长江证券","华鑫证券","方正证券","长城证券","南京证券","国联证券","东兴证券","中泰证券","山西证券","西部证券","太平洋证券","华西证券","国海证券","第一创业","红塔证券","华林证券","中原证券","湘财股份","东方财富","同花顺","指南针","大智慧","研报","分析师","评级","目标价","买入评级","增持评级","中性评级","首次覆盖","深度报告","研究报告","承销","保荐","投行","财富管理"],"t_特黄毛":["特朗普","Trump","川普","特郎普","特黄毛","川建国","懂王","老特","特朗普政府","海湖庄园","白宫"],"t_特斯拉":["特斯拉","马斯克","Tesla","Musk","赛博","Optimus","Cybercab","Robotaxi"],"t_英伟达":["英伟达","NVIDIA","黄仁勋","Blackwell","NVLink","GPU供应","CUDA"],"t_消费":["促消费","扩内需","扩大内需","提振消费","提振内需","刺激消费","消费券","以旧换新","消费品以旧换新","国补","消费补贴","社零","社会消费品零售总额","消费复苏","消费回暖","消费旺盛","消费潜力","释放消费潜力","激发消费","居民消费","居民消费意愿","服务消费","消费政策","促消费政策","促消费措施","促消费行动","消费提振","大宗消费","耐用品消费","升级类消费","新型消费","消费新业态","消费新场景","消费专项行动"],"t_短剧":["短剧","微短剧","短剧出海","小程序短剧","竖屏剧","短剧概念","短剧平台","互动剧","短剧备案","短剧版权","短剧综艺"],"t_文旅":["文旅","文化旅游","旅游","景区","酒店","餐饮","演出","旅行社","度假","民宿","冰雪游","研学游","县域旅游","乡村旅游","文旅部","文旅消费"]};

  /* ============================================================
   * 概念分类（batch15）：把全部快讯按「题材概念」归类。
   * 与上面的题材维度不同——这里只看概念本身（AI / 固态电池 / 机器人…），
   * 不区分国家、市场、机构，一条快讯可同时命中多个概念。
   * ============================================================ */
  /* ===== 概念分类（batch48 扩展：≥150 个，覆盖科技/新能源/汽车/医药/军工/消费/农业/资源/金融/传媒/环保/机械/通信/主题）===== */
  /* ===== 概念分类（batch48 扩展：≥150 个，覆盖科技/新能源/汽车/医药/军工/消费/农业/资源/金融/传媒/环保/机械/通信/主题）===== */
  const BRIEF_CONCEPT_DIMS = [{"key":"c_001","name":"人工智能","icon":"🤖","color":"#4f46e5","group":"科技"},{"key":"c_002","name":"算力","icon":"🤖","color":"#4338ca","group":"科技"},{"key":"c_003","name":"云计算","icon":"🤖","color":"#6366f1","group":"科技"},{"key":"c_004","name":"数据中心","icon":"🤖","color":"#3730a3","group":"科技"},{"key":"c_005","name":"东数西算","icon":"🤖","color":"#7c3aed","group":"科技"},{"key":"c_006","name":"信创","icon":"🤖","color":"#4f46e5","group":"科技"},{"key":"c_007","name":"网络安全","icon":"🤖","color":"#4338ca","group":"科技"},{"key":"c_008","name":"数据要素","icon":"🤖","color":"#6366f1","group":"科技"},{"key":"c_009","name":"数字经济","icon":"🤖","color":"#3730a3","group":"科技"},{"key":"c_010","name":"量子科技","icon":"🤖","color":"#7c3aed","group":"科技"},{"key":"c_011","name":"半导体","icon":"🤖","color":"#4f46e5","group":"科技"},{"key":"c_012","name":"半导体设备","icon":"🤖","color":"#4338ca","group":"科技"},{"key":"c_013","name":"半导体材料","icon":"🤖","color":"#6366f1","group":"科技"},{"key":"c_014","name":"第三代半导体","icon":"🤖","color":"#3730a3","group":"科技"},{"key":"c_015","name":"先进封装","icon":"🤖","color":"#7c3aed","group":"科技"},{"key":"c_016","name":"存储芯片","icon":"🤖","color":"#4f46e5","group":"科技"},{"key":"c_017","name":"国产芯片","icon":"🤖","color":"#4338ca","group":"科技"},{"key":"c_018","name":"英伟达概念","icon":"🤖","color":"#6366f1","group":"科技"},{"key":"c_019","name":"鸿蒙","icon":"🤖","color":"#3730a3","group":"科技"},{"key":"c_020","name":"机器人","icon":"🤖","color":"#7c3aed","group":"科技"},{"key":"c_021","name":"人形机器人","icon":"🤖","color":"#4f46e5","group":"科技"},{"key":"c_022","name":"机器视觉","icon":"🤖","color":"#4338ca","group":"科技"},{"key":"c_023","name":"减速器","icon":"🤖","color":"#6366f1","group":"科技"},{"key":"c_024","name":"工业母机","icon":"🤖","color":"#3730a3","group":"科技"},{"key":"c_025","name":"传感器","icon":"🤖","color":"#7c3aed","group":"科技"},{"key":"c_026","name":"物联网","icon":"🤖","color":"#4f46e5","group":"科技"},{"key":"c_027","name":"智能驾驶","icon":"🤖","color":"#4338ca","group":"科技"},{"key":"c_028","name":"智能座舱","icon":"🤖","color":"#6366f1","group":"科技"},{"key":"c_029","name":"车联网","icon":"🤖","color":"#3730a3","group":"科技"},{"key":"c_030","name":"卫星导航","icon":"🤖","color":"#7c3aed","group":"科技"},{"key":"c_031","name":"时空大数据","icon":"🤖","color":"#4f46e5","group":"科技"},{"key":"c_032","name":"区块链","icon":"🤖","color":"#4338ca","group":"科技"},{"key":"c_033","name":"数字货币","icon":"🤖","color":"#6366f1","group":"科技"},{"key":"c_034","name":"Web3","icon":"🤖","color":"#3730a3","group":"科技"},{"key":"c_035","name":"元宇宙","icon":"🤖","color":"#7c3aed","group":"科技"},{"key":"c_036","name":"XR设备","icon":"🤖","color":"#4f46e5","group":"科技"},{"key":"c_037","name":"消费电子","icon":"🤖","color":"#4338ca","group":"科技"},{"key":"c_038","name":"折叠屏","icon":"🤖","color":"#6366f1","group":"科技"},{"key":"c_039","name":"苹果概念","icon":"🤖","color":"#3730a3","group":"科技"},{"key":"c_040","name":"华为概念","icon":"🤖","color":"#7c3aed","group":"科技"},{"key":"c_041","name":"小米概念","icon":"🤖","color":"#4f46e5","group":"科技"},{"key":"c_042","name":"无线充电","icon":"🤖","color":"#4338ca","group":"科技"},{"key":"c_043","name":"OLED","icon":"🤖","color":"#6366f1","group":"科技"},{"key":"c_044","name":"MiniLED","icon":"🤖","color":"#3730a3","group":"科技"},{"key":"c_045","name":"电子纸","icon":"🤖","color":"#7c3aed","group":"科技"},{"key":"c_046","name":"边缘计算","icon":"🤖","color":"#4f46e5","group":"科技"},{"key":"c_047","name":"数字孪生","icon":"🤖","color":"#4338ca","group":"科技"},{"key":"c_048","name":"多模态AI","icon":"🤖","color":"#6366f1","group":"科技"},{"key":"c_049","name":"锂电池","icon":"🔋","color":"#047857","group":"新能源"},{"key":"c_050","name":"固态电池","icon":"🔋","color":"#0d9488","group":"新能源"},{"key":"c_051","name":"钠离子电池","icon":"🔋","color":"#16a34a","group":"新能源"},{"key":"c_052","name":"电池回收","icon":"🔋","color":"#15803d","group":"新能源"},{"key":"c_053","name":"储能","icon":"🔋","color":"#059669","group":"新能源"},{"key":"c_054","name":"抽水蓄能","icon":"🔋","color":"#047857","group":"新能源"},{"key":"c_055","name":"钒电池","icon":"🔋","color":"#0d9488","group":"新能源"},{"key":"c_056","name":"光伏","icon":"🔋","color":"#16a34a","group":"新能源"},{"key":"c_057","name":"光伏设备","icon":"🔋","color":"#15803d","group":"新能源"},{"key":"c_058","name":"风电","icon":"🔋","color":"#059669","group":"新能源"},{"key":"c_059","name":"核电","icon":"🔋","color":"#047857","group":"新能源"},{"key":"c_060","name":"氢能","icon":"🔋","color":"#0d9488","group":"新能源"},{"key":"c_061","name":"充电桩","icon":"🔋","color":"#16a34a","group":"新能源"},{"key":"c_062","name":"特高压","icon":"🔋","color":"#15803d","group":"新能源"},{"key":"c_063","name":"智能电网","icon":"🔋","color":"#059669","group":"新能源"},{"key":"c_064","name":"绿电","icon":"🔋","color":"#047857","group":"新能源"},{"key":"c_065","name":"虚拟电厂","icon":"🔋","color":"#0d9488","group":"新能源"},{"key":"c_066","name":"电网设备","icon":"🔋","color":"#16a34a","group":"新能源"},{"key":"c_067","name":"综合能源","icon":"🔋","color":"#15803d","group":"新能源"},{"key":"c_068","name":"碳中和","icon":"🔋","color":"#059669","group":"新能源"},{"key":"c_069","name":"天然气","icon":"🔋","color":"#047857","group":"新能源"},{"key":"c_070","name":"新能源车","icon":"🚗","color":"#075985","group":"汽车"},{"key":"c_071","name":"汽车整车","icon":"🚗","color":"#0891b2","group":"汽车"},{"key":"c_072","name":"汽车零部件","icon":"🚗","color":"#0e7490","group":"汽车"},{"key":"c_073","name":"汽车芯片","icon":"🚗","color":"#0284c7","group":"汽车"},{"key":"c_074","name":"一体化压铸","icon":"🚗","color":"#0369a1","group":"汽车"},{"key":"c_075","name":"汽车热管理","icon":"🚗","color":"#075985","group":"汽车"},{"key":"c_076","name":"轮胎","icon":"🚗","color":"#0891b2","group":"汽车"},{"key":"c_077","name":"商用车","icon":"🚗","color":"#0e7490","group":"汽车"},{"key":"c_078","name":"两轮车","icon":"🚗","color":"#0284c7","group":"汽车"},{"key":"c_079","name":"创新药","icon":"💊","color":"#9d174d","group":"医药"},{"key":"c_080","name":"生物医药","icon":"💊","color":"#c026d3","group":"医药"},{"key":"c_081","name":"化学制药","icon":"💊","color":"#be185d","group":"医药"},{"key":"c_082","name":"中药","icon":"💊","color":"#db2777","group":"医药"},{"key":"c_083","name":"医疗服务","icon":"💊","color":"#e11d48","group":"医药"},{"key":"c_084","name":"医疗器械","icon":"💊","color":"#9d174d","group":"医药"},{"key":"c_085","name":"CXO","icon":"💊","color":"#c026d3","group":"医药"},{"key":"c_086","name":"疫苗","icon":"💊","color":"#be185d","group":"医药"},{"key":"c_087","name":"ADC药物","icon":"💊","color":"#db2777","group":"医药"},{"key":"c_088","name":"GLP1","icon":"💊","color":"#e11d48","group":"医药"},{"key":"c_089","name":"血制品","icon":"💊","color":"#9d174d","group":"医药"},{"key":"c_090","name":"体外诊断","icon":"💊","color":"#c026d3","group":"医药"},{"key":"c_091","name":"医疗信息化","icon":"💊","color":"#be185d","group":"医药"},{"key":"c_092","name":"医美","icon":"💊","color":"#db2777","group":"医药"},{"key":"c_093","name":"药店","icon":"💊","color":"#e11d48","group":"医药"},{"key":"c_094","name":"基因检测","icon":"💊","color":"#9d174d","group":"医药"},{"key":"c_095","name":"细胞治疗","icon":"💊","color":"#c026d3","group":"医药"},{"key":"c_096","name":"原料药","icon":"💊","color":"#be185d","group":"医药"},{"key":"c_097","name":"军工","icon":"🛡️","color":"#475569","group":"军工"},{"key":"c_098","name":"航空装备","icon":"🛡️","color":"#1e293b","group":"军工"},{"key":"c_099","name":"航天装备","icon":"🛡️","color":"#0f172a","group":"军工"},{"key":"c_100","name":"导弹","icon":"🛡️","color":"#3f3f46","group":"军工"},{"key":"c_101","name":"军工电子","icon":"🛡️","color":"#334155","group":"军工"},{"key":"c_102","name":"船舶制造","icon":"🛡️","color":"#475569","group":"军工"},{"key":"c_103","name":"商业航天","icon":"🛡️","color":"#1e293b","group":"军工"},{"key":"c_104","name":"低空经济","icon":"🛡️","color":"#0f172a","group":"军工"},{"key":"c_105","name":"卫星互联网","icon":"🛡️","color":"#3f3f46","group":"军工"},{"key":"c_106","name":"军民融合","icon":"🛡️","color":"#334155","group":"军工"},{"key":"c_107","name":"核军工","icon":"🛡️","color":"#475569","group":"军工"},{"key":"c_108","name":"白酒","icon":"🛒","color":"#d97706","group":"消费"},{"key":"c_109","name":"啤酒","icon":"🛒","color":"#b45309","group":"消费"},{"key":"c_110","name":"乳制品","icon":"🛒","color":"#dc2626","group":"消费"},{"key":"c_111","name":"调味品","icon":"🛒","color":"#c2410c","group":"消费"},{"key":"c_112","name":"休闲食品","icon":"🛒","color":"#ea580c","group":"消费"},{"key":"c_113","name":"软饮料","icon":"🛒","color":"#d97706","group":"消费"},{"key":"c_114","name":"预制菜","icon":"🛒","color":"#b45309","group":"消费"},{"key":"c_115","name":"食品加工","icon":"🛒","color":"#dc2626","group":"消费"},{"key":"c_116","name":"餐饮","icon":"🛒","color":"#c2410c","group":"消费"},{"key":"c_117","name":"免税","icon":"🛒","color":"#ea580c","group":"消费"},{"key":"c_118","name":"化妆品","icon":"🛒","color":"#d97706","group":"消费"},{"key":"c_119","name":"服装家纺","icon":"🛒","color":"#b45309","group":"消费"},{"key":"c_120","name":"家居","icon":"🛒","color":"#dc2626","group":"消费"},{"key":"c_121","name":"新零售","icon":"🛒","color":"#c2410c","group":"消费"},{"key":"c_122","name":"跨境电商","icon":"🛒","color":"#ea580c","group":"消费"},{"key":"c_123","name":"电商","icon":"🛒","color":"#d97706","group":"消费"},{"key":"c_124","name":"旅游","icon":"🛒","color":"#b45309","group":"消费"},{"key":"c_125","name":"酒店","icon":"🛒","color":"#dc2626","group":"消费"},{"key":"c_126","name":"珠宝","icon":"🛒","color":"#c2410c","group":"消费"},{"key":"c_127","name":"培育钻石","icon":"🛒","color":"#ea580c","group":"消费"},{"key":"c_128","name":"农业种植","icon":"🌾","color":"#3f6212","group":"农业"},{"key":"c_129","name":"粮食安全","icon":"🌾","color":"#ca8a04","group":"农业"},{"key":"c_130","name":"种业","icon":"🌾","color":"#a16207","group":"农业"},{"key":"c_131","name":"生猪养殖","icon":"🌾","color":"#4d7c0f","group":"农业"},{"key":"c_132","name":"禽养殖","icon":"🌾","color":"#65a30d","group":"农业"},{"key":"c_133","name":"饲料","icon":"🌾","color":"#3f6212","group":"农业"},{"key":"c_134","name":"农药","icon":"🌾","color":"#ca8a04","group":"农业"},{"key":"c_135","name":"化肥","icon":"🌾","color":"#a16207","group":"农业"},{"key":"c_136","name":"农产品加工","icon":"🌾","color":"#4d7c0f","group":"农业"},{"key":"c_137","name":"基础化工","icon":"🧪","color":"#854d0e","group":"资源"},{"key":"c_138","name":"磷化工","icon":"🧪","color":"#713f12","group":"资源"},{"key":"c_139","name":"氟化工","icon":"🧪","color":"#57534e","group":"资源"},{"key":"c_140","name":"钛白粉","icon":"🧪","color":"#78350f","group":"资源"},{"key":"c_141","name":"纯碱","icon":"🧪","color":"#3f6212","group":"资源"},{"key":"c_142","name":"氯碱","icon":"🧪","color":"#854d0e","group":"资源"},{"key":"c_143","name":"有机硅","icon":"🧪","color":"#713f12","group":"资源"},{"key":"c_144","name":"聚氨酯","icon":"🧪","color":"#57534e","group":"资源"},{"key":"c_145","name":"碳纤维","icon":"🧪","color":"#78350f","group":"资源"},{"key":"c_146","name":"民爆","icon":"🧪","color":"#3f6212","group":"资源"},{"key":"c_147","name":"可降解塑料","icon":"🧪","color":"#854d0e","group":"资源"},{"key":"c_148","name":"橡胶","icon":"🧪","color":"#713f12","group":"资源"},{"key":"c_149","name":"塑料制品","icon":"🧪","color":"#57534e","group":"资源"},{"key":"c_150","name":"玻璃玻纤","icon":"🧪","color":"#78350f","group":"资源"},{"key":"c_151","name":"水泥","icon":"🧪","color":"#3f6212","group":"资源"},{"key":"c_152","name":"钢铁","icon":"🧪","color":"#854d0e","group":"资源"},{"key":"c_153","name":"小金属","icon":"🧪","color":"#713f12","group":"资源"},{"key":"c_154","name":"稀土永磁","icon":"🧪","color":"#57534e","group":"资源"},{"key":"c_155","name":"有色金属","icon":"🧪","color":"#78350f","group":"资源"},{"key":"c_156","name":"工业金属","icon":"🧪","color":"#3f6212","group":"资源"},{"key":"c_157","name":"贵金属","icon":"🧪","color":"#854d0e","group":"资源"},{"key":"c_158","name":"锂","icon":"🧪","color":"#713f12","group":"资源"},{"key":"c_159","name":"钴镍","icon":"🧪","color":"#57534e","group":"资源"},{"key":"c_160","name":"钨钼","icon":"🧪","color":"#78350f","group":"资源"},{"key":"c_161","name":"石墨电极","icon":"🧪","color":"#3f6212","group":"资源"},{"key":"c_162","name":"非金属材料","icon":"🧪","color":"#854d0e","group":"资源"},{"key":"c_163","name":"化纤","icon":"🧪","color":"#713f12","group":"资源"},{"key":"c_164","name":"银行","icon":"🏦","color":"#b45309","group":"金融"},{"key":"c_165","name":"券商","icon":"🏦","color":"#9a3412","group":"金融"},{"key":"c_166","name":"保险","icon":"🏦","color":"#b91c1c","group":"金融"},{"key":"c_167","name":"多元金融","icon":"🏦","color":"#991b1b","group":"金融"},{"key":"c_168","name":"房地产","icon":"🏦","color":"#7f1d1d","group":"金融"},{"key":"c_169","name":"物业管理","icon":"🏦","color":"#b45309","group":"金融"},{"key":"c_170","name":"基建","icon":"🏦","color":"#9a3412","group":"金融"},{"key":"c_171","name":"建筑装饰","icon":"🏦","color":"#b91c1c","group":"金融"},{"key":"c_172","name":"装配式建筑","icon":"🏦","color":"#991b1b","group":"金融"},{"key":"c_173","name":"游戏","icon":"🎬","color":"#7e22ce","group":"传媒"},{"key":"c_174","name":"影视","icon":"🎬","color":"#9333ea","group":"传媒"},{"key":"c_175","name":"出版","icon":"🎬","color":"#6d28d9","group":"传媒"},{"key":"c_176","name":"广告营销","icon":"🎬","color":"#a21caf","group":"传媒"},{"key":"c_177","name":"数字媒体","icon":"🎬","color":"#86198f","group":"传媒"},{"key":"c_178","name":"教育","icon":"🎬","color":"#7e22ce","group":"传媒"},{"key":"c_179","name":"体育","icon":"🎬","color":"#9333ea","group":"传媒"},{"key":"c_180","name":"广电","icon":"🎬","color":"#6d28d9","group":"传媒"},{"key":"c_181","name":"环保","icon":"♻️","color":"#15803d","group":"环保"},{"key":"c_182","name":"水务","icon":"♻️","color":"#0f766e","group":"环保"},{"key":"c_183","name":"垃圾焚烧","icon":"♻️","color":"#047857","group":"环保"},{"key":"c_184","name":"大气治理","icon":"♻️","color":"#1d4ed8","group":"环保"},{"key":"c_185","name":"节能","icon":"♻️","color":"#0e7490","group":"环保"},{"key":"c_186","name":"再生资源","icon":"♻️","color":"#15803d","group":"环保"},{"key":"c_187","name":"环卫装备","icon":"♻️","color":"#0f766e","group":"环保"},{"key":"c_188","name":"工程机械","icon":"⚙️","color":"#44403c","group":"机械"},{"key":"c_189","name":"轨交设备","icon":"⚙️","color":"#57534e","group":"机械"},{"key":"c_190","name":"电梯","icon":"⚙️","color":"#6b7280","group":"机械"},{"key":"c_191","name":"专精特新","icon":"⚙️","color":"#52525b","group":"机械"},{"key":"c_192","name":"通用设备","icon":"⚙️","color":"#3f3f46","group":"机械"},{"key":"c_193","name":"专用设备","icon":"⚙️","color":"#44403c","group":"机械"},{"key":"c_194","name":"仪器仪表","icon":"⚙️","color":"#57534e","group":"机械"},{"key":"c_195","name":"自动化设备","icon":"⚙️","color":"#6b7280","group":"机械"},{"key":"c_196","name":"5G","icon":"📡","color":"#0891b2","group":"通信"},{"key":"c_197","name":"6G","icon":"📡","color":"#0d9488","group":"通信"},{"key":"c_198","name":"通信设备","icon":"📡","color":"#0284c7","group":"通信"},{"key":"c_199","name":"光通信","icon":"📡","color":"#0e7490","group":"通信"},{"key":"c_200","name":"运营商","icon":"📡","color":"#7c3aed","group":"通信"},{"key":"c_201","name":"卫星通信","icon":"📡","color":"#0891b2","group":"通信"},{"key":"c_202","name":"国企改革","icon":"🧭","color":"#4338ca","group":"主题"},{"key":"c_203","name":"中字头","icon":"🧭","color":"#6d28d9","group":"主题"},{"key":"c_204","name":"一带一路","icon":"🧭","color":"#7c3aed","group":"主题"},{"key":"c_205","name":"乡村振兴","icon":"🧭","color":"#0f766e","group":"主题"},{"key":"c_206","name":"统一大市场","icon":"🧭","color":"#1d4ed8","group":"主题"},{"key":"c_207","name":"雄安新区","icon":"🧭","color":"#4338ca","group":"主题"},{"key":"c_208","name":"成渝经济","icon":"🧭","color":"#6d28d9","group":"主题"},{"key":"c_209","name":"长三角","icon":"🧭","color":"#7c3aed","group":"主题"},{"key":"c_210","name":"自贸港","icon":"🧭","color":"#0f766e","group":"主题"},{"key":"c_211","name":"北交所","icon":"🧭","color":"#1d4ed8","group":"主题"},{"key":"c_212","name":"科创板","icon":"🧭","color":"#4338ca","group":"主题"},{"key":"c_213","name":"注册制","icon":"🧭","color":"#6d28d9","group":"主题"},{"key":"c_214","name":"高股息","icon":"🧭","color":"#7c3aed","group":"主题"},{"key":"c_215","name":"破净","icon":"🧭","color":"#0f766e","group":"主题"},{"key":"c_216","name":"回购增持","icon":"🧭","color":"#1d4ed8","group":"主题"},{"key":"c_217","name":"并购重组","icon":"🧭","color":"#4338ca","group":"主题"},{"key":"c_218","name":"新型工业化","icon":"🧭","color":"#6d28d9","group":"主题"},{"key":"c_219","name":"工业互联网","icon":"🧭","color":"#7c3aed","group":"主题"},{"key":"c_220","name":"数据确权","icon":"🧭","color":"#0f766e","group":"主题"},{"key":"c_221","name":"智慧城市","icon":"🧭","color":"#1d4ed8","group":"主题"},{"key":"c_222","name":"煤炭","icon":"⚫","color":"#57534e","group":"资源"},{"key":"c_223","name":"航运港口","icon":"🚢","color":"#1d4ed8","group":"交运"},{"key":"c_224","name":"石油","icon":"🛢️","color":"#0f766e","group":"资源"},{"key":"c_225","name":"家电","icon":"🧊","color":"#0369a1","group":"消费"},{"key":"c_各市股指","name":"指数指标","icon":"📈","color":"#0284c7","group":"市场"},{"key":"c_军事战争","name":"军事战争","icon":"⚔️","color":"#b91c1c","group":"地缘"},{"key":"c_美债加息","name":"美债加息","icon":"💹","color":"#7c3aed","group":"宏观"},{"key":"c_国企改革","name":"国企改革","icon":"🏛️","color":"#9333ea","group":"主题"}];
  const BRIEF_CONCEPT_KEYWORDS = {"c_001":["人工智能","AI","AIGC","大模型","生成式AI","智能体","多模态","机器学习","智能助理","智能助手","AI助手","AI助理","智能代理","个人智能助理","个人助理","Manus","Anthropic","智谱","文心","通义","豆包","DeepSeek","Kimi","GPT","ChatGPT","OpenAI","Gemini","Claude"],"c_002":["算力","智算","算力租赁","算力中心","AI芯片","训练芯片","智能算力"],"c_003":["云计算","云算力","云服务","公有云","私有云","混合云","云原生"],"c_004":["数据中心","IDC","机房","算力基础设施","液冷数据中心","智算中心"],"c_005":["东数西算","算力网络","西部算力","枢纽节点","算力枢纽"],"c_006":["信创","国产软件","国产替代","自主可控","党政信创","行业信创"],"c_007":["网络安全","数据安全","信息安全","防火墙","态势感知","勒索病毒","护网"],"c_008":["数据要素","数据资产","数据确权","数据交易","公共数据","数据入表","数据资源"],"c_009":["数字经济","数字化转型","产业数字化","数字中国","数字政府","数字化"],"c_010":["量子","量子计算","量子通信","量子保密","量子科技","量子芯片"],"c_011":["半导体","芯片","集成电路","晶圆","封测","IC设计","半导体产业","新兴产业","未来产业","科技创新","科技强","新质生产力","高技术","硬科技","前沿科技","战略科技","科创","科技自立自强"],"c_012":["半导体设备","光刻机","刻蚀机","薄膜沉积","晶圆厂设备","国产设备","涂胶显影"],"c_013":["半导体材料","光刻胶","电子特气","硅片","CMP抛光","靶材","湿电子化学品"],"c_014":["第三代半导体","碳化硅","氮化镓","SiC","GaN","宽禁带","功率半导体"],"c_015":["先进封装","Chiplet","CoWoS","2.5D封装","3D封装","扇出封装","封装测试"],"c_016":["存储芯片","DRAM","NAND","HBM","内存","闪存","长鑫","长存"],"c_017":["国产芯片","寒武纪","海光","龙芯","兆易创新","韦尔","国产GPU"],"c_018":["英伟达","NVIDIA","NVLink","Blackwell","算力供应","GPU供应"],"c_019":["鸿蒙","HarmonyOS","OpenHarmony","鸿蒙生态","鸿蒙智行"],"c_020":["机器人","工业机器人","服务机器人","具身智能","机械臂","协作机器人"],"c_021":["人形机器人","特斯拉机器人","Optimus","宇树","优必选","通用人形","仿生机器人"],"c_022":["机器视觉","工业视觉","视觉检测","3D视觉","智能视觉"],"c_023":["减速器","谐波减速器","RV减速器","伺服","行星减速器","精密减速器"],"c_024":["工业母机","数控机床","五轴联动","高端机床","数控系统","机床"],"c_025":["传感器","MEMS","压力传感器","图像传感器","激光雷达","敏感元件"],"c_026":["物联网","IoT","传感网","工业互联网","设备联网","泛在物联"],"c_027":["智能驾驶","自动驾驶","L3","L4","智驾","NOA","城市领航","辅助驾驶"],"c_028":["智能座舱","座舱","车机","HUD","车载屏","座舱域控"],"c_029":["车联网","V2X","车路云","车路协同","路侧","智能网联"],"c_030":["卫星导航","北斗","GPS","高精度定位","授时","星基增强","北斗导航"],"c_031":["时空大数据","地理信息","遥感数据","数字孪生城市","CIM","实景三维"],"c_032":["区块链","分布式账本","联盟链","智能合约","联盟链"],"c_033":["数字货币","数字人民币","CBDC","央行数字货币","e-CNY","数字法币"],"c_034":["Web3","去中心化","DApp","去中心化应用","链上"],"c_035":["元宇宙","虚拟现实","数字人","虚拟世界","数字孪生","虚实融合"],"c_036":["VR","AR","MR","XR","虚拟现实","增强现实","智能眼镜","AI眼镜"],"c_037":["消费电子","手机","PC","平板","可穿戴","TWS","智能硬件","消费电子回暖"],"c_038":["折叠屏","柔性屏","UTG","铰链","折叠手机","柔性显示"],"c_039":["苹果","iPhone","Apple","果链","供应链","苹果产业链"],"c_040":["华为","华为产业链","华为汽车","华为昇腾","华为盘古","华为云"],"c_041":["小米","小米汽车","雷军","米链","小米产业链"],"c_042":["无线充电","磁吸","Qi","隔空充电","无线供电"],"c_043":["OLED","AMOLED","柔性显示","有机发光","OLED面板"],"c_044":["MiniLED","MicroLED","直显","背光","Mini LED"],"c_045":["电子纸","电子墨水","E Ink","电子标签"],"c_046":["边缘计算","边缘节点","MEC","端侧算力","端侧AI","边缘AI"],"c_047":["数字孪生","仿真","虚拟映射","工业仿真","孪生"],"c_048":["多模态","文生视频","文生图","Sora","语音大模型","视觉大模型","多模态大模型"],"c_049":["锂电池","锂离子","动力电池","电芯","电池包","动力电芯","宁德时代","麒麟电池","动力电池系统"],"c_050":["固态电池","半固态","硫化物","固态电解质","凝聚态"],"c_051":["钠离子","钠电池","钠电","钠离"],"c_052":["电池回收","梯次利用","废旧电池","动力电池回收","回收再生"],"c_053":["储能","储能系统","工商业储能","大储","储能电站","储能项目"],"c_054":["抽水蓄能","抽蓄","水储能","抽水"],"c_055":["钒电池","液流电池","全钒","钒液流"],"c_056":["光伏","组件","硅片","硅料","电池片","逆变器","光伏装机"],"c_057":["光伏设备","拉晶","切片","PECVD","光伏制造","光伏产线"],"c_058":["风电","风机","风电场","海上风电","陆上风电","塔筒","风电装机"],"c_059":["核电","核电站","核电机组","华龙一号","四代核电","核电审批"],"c_060":["氢能","氢燃料","氢能源","燃料电池","绿氢","制氢","储氢","氢储"],"c_061":["充电桩","充电站","换电","超充","快充","充电基础设施"],"c_062":["特高压","直流输电","换流站","输电通道","特高压建设"],"c_063":["智能电网","电网自动化","调度","虚拟电厂","微电网","电网升级"],"c_064":["绿电","绿色电力","绿证","可再生能源","清洁电力","绿电交易"],"c_065":["虚拟电厂","需求响应","聚合商","负荷管理","电力调度"],"c_066":["电网设备","变压器","开关柜","电缆","输电设备","电力设备"],"c_067":["综合能源","能源管理","节能","能源互联网","多能互补"],"c_068":["碳中和","碳达峰","碳交易","CCER","碳市场","碳减排","碳配额"],"c_069":["天然气","LNG","管道气","燃气","页岩气","液化天然气"],"c_070":["新能源车","电动汽车","新能源汽车","电动车","乘用车电动化"],"c_071":["整车","车企","汽车销量","乘用车","商用车","重卡","汽车产销","汽车","新能源车","新能源汽车","电动车","电动汽车","智能汽车","汽车产业链","造车","新势力","交付量","汽车板块","小米汽车","华为汽车","问界","智界","享界","阿维塔","汽车零部件","汽车芯片","汽车热管理","一体化压铸","轮胎","自动驾驶","智能驾驶","汽车出口","丰田","本田","日产","现代","混合动力","油电混动","燃油车","宝马","华晨宝马","BMW","奔驰","大众汽车","奥迪","通用汽车","福特"],"c_072":["零部件","轮胎","内外饰","冲压","汽车电子","汽车配件"],"c_073":["汽车芯片","车规级","IGBT","SiC模组","MCU车规","功率器件"],"c_074":["一体化压铸","压铸","免热处理","车身一体化","压铸件"],"c_075":["热管理","热泵","电子膨胀阀","液冷板","汽车热管理"],"c_076":["轮胎","半钢胎","全钢胎","玲珑","赛轮","轮胎涨价"],"c_077":["商用车","客车","货车","重卡","轻卡","皮卡"],"c_078":["摩托车","电动两轮","雅迪","爱玛","电动自行车","燃油摩托"],"c_079":["创新药","新药","原研药","me-better","FIC","在研管线","创新药企"],"c_080":["生物医药","生物药","重组蛋白","抗体","双抗","生物制品"],"c_081":["化学制药","仿制药","原料药","制剂","一致性评价","化药"],"c_082":["中药","中成药","配方颗粒","中药材","老字号","中药创新"],"c_083":["医疗服务","民营医院","眼科","牙科","体检","IVD","专科医疗"],"c_084":["医疗器械","医疗设备","高值耗材","影像","手术机器人","医用设备"],"c_085":["CXO","CRO","CDMO","CMO","医药研发外包","临床前","外包研发"],"c_086":["疫苗","mRNA","灭活","重组","接种","流感苗","肺炎疫苗"],"c_087":["ADC","抗体偶联","偶联药物","ADC药物"],"c_088":["GLP-1","减肥药","司美格鲁肽","替尔泊肽","减重","GLP"],"c_089":["血制品","白蛋白","静丙","血液制品","血浆"],"c_090":["体外诊断","IVD","POCT","分子诊断","生化诊断","诊断试剂"],"c_091":["医疗信息化","智慧医院","HIS","医保信息化","DRG","医疗IT"],"c_092":["医美","玻尿酸","胶原蛋白","肉毒素","光电医美","注射美容"],"c_093":["药店","连锁药房","处方外流","零售药店","药房"],"c_094":["基因检测","测序","NGS","伴随诊断","早筛","基因测序"],"c_095":["细胞治疗","CAR-T","干细胞","免疫细胞","细胞免疫"],"c_096":["原料药","API","特色原料药","CDMO原料","医药中间体"],"c_097":["军工","国防","军品","装备","强军","军民","军工板块"],"c_098":["航空装备","战机","直升机","运输机","发动机","军机","航空","机场","航线","国际航线","客机","民航"],"c_099":["航天装备","火箭","卫星","飞船","探月","航天"],"c_100":["导弹","火箭弹","制导","巡飞弹","导弹武器"],"c_101":["军工电子","雷达","红外","电子对抗","军工芯片","军工信息化"],"c_102":["船舶","军舰","航母","驱逐舰","民船","造船","船厂"],"c_103":["商业航天","民营火箭","星河动力","星链","低轨卫星","卫星公司"],"c_104":["低空经济","eVTOL","飞行汽车","无人机物流","通航","起降点","低空"],"c_105":["卫星互联网","星网","低轨星座","宽带卫星","卫星通信"],"c_106":["军民融合","军转民","民参军","军工混改"],"c_107":["核工业","核燃料","核动力","核技术应用"],"c_108":["白酒","茅台","五粮液","次高端","批价","动销","名酒"],"c_109":["啤酒","青啤","华润","燕京","高端化","啤酒涨价"],"c_110":["乳制品","奶粉","液态奶","伊利","蒙牛","原奶","鲜奶"],"c_111":["调味品","酱油","醋","榨菜","复合调味","海天","调味"],"c_112":["休闲食品","零食","坚果","饼干","辣条","休闲零"],"c_113":["软饮料","饮料","功能饮料","饮用水","东鹏","饮品"],"c_114":["预制菜","料理包","半成品","中央厨房","预制"],"c_115":["食品加工","肉制品","速冻","烘焙","食品制造","食品加"],"c_116":["餐饮","连锁餐饮","火锅","茶饮","咖啡","餐饮连锁"],"c_117":["免税","离岛免税","中免","免税店","口岸免税","免税品"],"c_118":["化妆品","护肤","美妆","彩妆","珀莱雅","美妆"],"c_119":["服装","家纺","纺织","品牌服饰","运动服饰","服饰"],"c_120":["家居","家具","定制家居","软体","建材家居","家居用品"],"c_121":["新零售","智慧零售","即时零售","O2O","会员店","零售创新"],"c_122":["跨境电商","出海","独立站","亚马逊","SHEIN","跨境"],"c_123":["电商","直播电商","内容电商","平台经济","电商平"],"c_124":["旅游","景区","旅行社","出境游","周边游","旅游复苏"],"c_125":["酒店","连锁酒店","RevPAR","入住率","酒店经营"],"c_126":["黄金珠宝","钻戒","饰品","老凤祥","周大福","珠宝"],"c_127":["培育钻石","人造钻石","钻石","培育钻"],"c_128":["农业种植","粮食","主粮","经济作物","土地承包","种植"],"c_129":["粮食安全","谷物","口粮","大豆","玉米","小麦","稻谷","粮食安"],"c_130":["种业","种子","转基因","杂交","玉米种","水稻种","种企"],"c_131":["生猪","猪肉","养殖","猪价","能繁","牧原","猪周期"],"c_132":["禽","鸡","白羽鸡","黄羽鸡","鸡苗","禽链","肉鸡"],"c_133":["饲料","猪料","水产料","豆粕","粮价","饲料涨价"],"c_134":["农药","杀虫剂","除草剂","杀菌剂","草甘膦","农药制剂","农化"],"c_135":["化肥","钾肥","磷肥","氮肥","复合肥","尿素","肥料"],"c_136":["农产品加工","粮油","制糖","屠宰","棉花","粮油加工"],"c_137":["基础化工","化工","化学原料","化工品","化工园区","化工行"],"c_138":["磷化工","磷酸","磷矿石","磷酸一铵","磷肥","黄磷"],"c_139":["氟化工","萤石","氢氟酸","制冷剂","R32","PVDF","含氟"],"c_140":["钛白粉","钛矿","氯化法","硫酸法","钛白"],"c_141":["纯碱","碱业","轻碱","重碱","纯碱价格"],"c_142":["氯碱","烧碱","PVC","电石","氯碱化"],"c_143":["有机硅","硅油","硅橡胶","单体","有机硅DMC"],"c_144":["聚氨酯","MDI","TDI","万华","聚醚"],"c_145":["碳纤维","碳梁","原丝","复材","碳纤维复"],"c_146":["民爆","炸药","电子雷管","爆破","民爆器材"],"c_147":["可降解","PBAT","PLA","生物降解","降解塑料"],"c_148":["橡胶","轮胎橡胶","合成橡胶","天然橡胶","橡塑"],"c_149":["塑料","改性塑料","塑料包装","工程塑料","塑料制"],"c_150":["玻璃","玻纤","光伏玻璃","电子玻璃","风电纱","玻璃纤"],"c_151":["水泥","熟料","水泥价格","错峰","水泥熟"],"c_152":["钢铁","钢材","螺纹钢","特钢","钢厂","钢价"],"c_153":["小金属","钨","钼","锑","钒","钛","镁","锆","稀散金属"],"c_154":["稀土","永磁","钕铁硼","磁材","镨钕","稀土永磁","稀土价格"],"c_155":["有色","金属","工业金属","基本金属","有色板块"],"c_156":["铜","铝","电解铝","锌","铅","镍","锡","工业金属"],"c_157":["黄金","白银","贵金属","金价","避险","金银"],"c_158":["锂","碳酸锂","锂矿","锂盐","盐湖","锂辉石","锂价"],"c_159":["钴","镍","三元","前驱体","钴盐","镍盐"],"c_160":["钨","钼","硬质合金","钼精矿","钨钼"],"c_161":["石墨","负极","石墨电极","人造石墨","针状焦","石墨材"],"c_162":["非金属材料","石英","坩埚","高纯石英","陶瓷材料","非金属"],"c_163":["化纤","涤纶","氨纶","粘胶","锦纶","聚酯","化学纤维"],"c_164":["银行","信贷","存款","净息差","不良","国有大行","股份行","银行板块"],"c_165":["券商","证券","投行","经纪","两融","财富管理","券商板"],"c_166":["保险","保费","新单","寿险","财险","NBV","保险股"],"c_167":["多元金融","信托","期货","租赁","AMC","金控","金租"],"c_168":["房地产","楼市","房企","房价","保交楼","土拍","地产"],"c_169":["物业","物管","社区","增值服务","物业服务"],"c_170":["基建","专项债","重大项目","铁公基","水利","基建投资"],"c_171":["建筑","施工","装饰","园林","幕墙","建筑装饰"],"c_172":["装配式","PC构件","钢结构","装配建筑","装配式建筑"],"c_173":["游戏","版号","手游","端游","电竞","出海游戏","游戏版"],"c_174":["影视","电影","票房","剧集","院线","综艺","影视院","电视剧","影院"],"c_175":["出版","教材","教辅","少儿","数字出版","出版传"],"c_176":["广告","营销","梯媒","品牌","投放","广告营"],"c_177":["数字媒体","短视频","长视频","直播","IP","内容"],"c_178":["教育","培训","职业教育","K12","课后","公考","教育股"],"c_179":["体育","赛事","健身","运动","冬奥","体育产"],"c_180":["广电","有线电视","IPTV","融媒体","广播电视"],"c_181":["环保","污染治理","污水处理","固废","环卫","节能环保"],"c_182":["水务","供水","自来水","排水","水利","水治理"],"c_183":["垃圾","焚烧","生物质","危废","垃圾发"],"c_184":["大气","烟气","脱硫","脱硝","除尘","大气治"],"c_185":["节能","合同能源","能效","余热","节能服"],"c_186":["再生资源","废钢","废塑料","废纸","回收","资源回收"],"c_187":["环卫","清洁","新能源环卫","环卫装"],"c_188":["工程机械","挖掘机","装载机","起重机","液压","工程机械"],"c_189":["轨交","高铁","地铁","城轨","机车","轨道交通"],"c_190":["电梯","扶梯","加装","电梯更"],"c_191":["专精特新","小巨人","单项冠军","隐形冠军","专新特"],"c_192":["通用设备","泵阀","压缩机","轴承","密封","通用设"],"c_193":["专用设备","自动化产线","检测设备","专机","专用设"],"c_194":["仪器","仪表","科学仪器","计量","仪器仪"],"c_195":["自动化","工控","PLC","运动控制","自动化设"],"c_196":["5G","基站","Massive MIMO","小基站","5G建设"],"c_197":["6G","太赫兹","卫星通信","6G技术"],"c_198":["通信设备","光模块","交换机","路由器","天线","通信设"],"c_199":["光通信","光模块","CPO","硅光","光器件","光通"],"c_200":["运营商","中国移动","中国电信","中国联通","广电","运营商"],"c_201":["卫星通信","卫星电话","天通","海事卫星","卫星通"],"c_202":["国企改革","央企改革","混改","资产证券化","国企改"],"c_203":["中字头","央企","国家队","核心资产","中字"],"c_204":["一带一路","出海","基建出海","中亚","东南亚","带一路"],"c_205":["乡村振兴","三农","惠农","县域","乡村振"],"c_206":["统一大市场","内循环","流通","供应链","大市场"],"c_207":["雄安","新区","京津冀","雄安新"],"c_208":["成渝","西部","双城","成渝经"],"c_209":["长三角","一体化","示范区","长三"],"c_210":["自贸港","自贸区","海南","关税","自贸"],"c_211":["北交所","新三板","精选层","小市值","北交"],"c_212":["科创板","硬科技","未盈利","第五套标准","科创"],"c_213":["注册制","IPO","发行","注册"],"c_214":["高股息","红利","分红","现金牛","股息率","高股"],"c_215":["破净","低估值","价值股","PB修复","破净股"],"c_216":["回购","增持","股权激励","注销式回购","回购增","万港元回购","回购股份","股份回购","回购预案","回购注销","回购方案","增持计划","股东增持","增持股份"],"c_217":["并购","重组","借壳","资产注入","整合","并购重"],"c_218":["新型工业化","工业软件","智能制造","数控","新型工"],"c_219":["工业互联网","标识解析","平台","设备上云","工业互"],"c_220":["数据确权","数据产权","持有权","使用权","数据权"],"c_221":["智慧城市","城市大脑","智慧政务","数字政务","智慧城"],"c_222":["煤炭","煤价","焦煤","动力煤","煤化工","煤电","煤炭板块","煤炭行业","焦炭","无烟煤","煤炭开采","煤炭股","煤炭企业"],"c_223":["航运","港口","集运","海运","运价","集装箱","船运","港口板块","航运板块","干散货","油运","邮轮","港口群","港口股","航运股","运费","海运价","船公司","中远"],"c_224":["石油","原油","油价","石化","OPEC","油气","炼化","成品油","油服"],"c_225":["家电","空调","冰箱","洗衣机","美的","格力","海尔","白电","厨电"],"c_各市股指":["上证指数","深成指","创业板指","恒生指数","恒生科技","国企指数","红筹","道指","纳指","标普500","标普","日经","日经225","富时","上证","深证","创业板","科创板","北证","沪深","港股","美股","日韩股","A股","股指","大盘","沪深300","中证","科创50","台湾加权","台湾加权指数","台湾股市","澳大利亚","澳大利亚S&P/ASX200","S&P/ASX200","ASX200","韩国综合指数","韩国股市","印度Sensex","印度Nifty","印度股市","越南指数","新加坡海峡时报","德国DAX","德国股市","法国CAC40","英国富时100","英国股市","欧洲股市","欧洲斯托克","俄罗斯MOEX","巴西IBOVESPA","加拿大S&P/TSX","KOSPI","KOSPI 200","KOSPI200","韩国交易所","首尔综指"],"c_军事战争":["战争","冲突","俄乌","乌克兰","俄方","乌方","以色列","加沙","哈马斯","导弹","军演","北约","美军","战机","航母","核武器","边境","袭击","防空","以军","胡塞","红海","中东局势","普京","朝鲜","台海","南海","演习","轰炸","空袭","封锁","军援","弹药","伊朗","以伊","美伊","俄军","乌军","战事","开战","交火","停火","难民"],"c_美债加息":["美债","美国国债","国债收益率","美债收益率","10年期美债","美联储","加息","降息","联邦基金利率","鲍威尔","非农","议息","债务上限","缩表","美债上限","收益率曲线","美债拍卖","美债加息","美债加息","加息预期","美联储加息"],"c_国企改革":["国企改革","国资改革","混合所有制改革","混改","央企改革","地方国企改革","国资重组","国企改革深化","中特估","控制权变更","实控人变更","控股权变更","控股股东变更","控股股东拟变更","国资入主","协议转让","表决权委托","要约收购","借壳上市","资产注入","股权划转"]};

  /* ===== 行业归类（batch48 扩展：申万一级 31 + 二级全量 ~134） ===== */
  const BRIEF_INDUSTRY_DIMS = [{"key":"i_001","name":"农林牧渔","icon":"🌾","color":"#4d7c0f","parent":"农林牧渔","level":"L1"},{"key":"i_002","name":"基础化工","icon":"🧪","color":"#3f6212","parent":"基础化工","level":"L1"},{"key":"i_003","name":"钢铁","icon":"⚙️","color":"#57534e","parent":"钢铁","level":"L1"},{"key":"i_004","name":"有色金属","icon":"🪙","color":"#b45309","parent":"有色金属","level":"L1"},{"key":"i_005","name":"电子","icon":"🔌","color":"#0f766e","parent":"电子","level":"L1"},{"key":"i_006","name":"家用电器","icon":"🧊","color":"#0369a1","parent":"家用电器","level":"L1"},{"key":"i_007","name":"食品饮料","icon":"🍶","color":"#c2410c","parent":"食品饮料","level":"L1"},{"key":"i_008","name":"纺织服饰","icon":"👕","color":"#a21caf","parent":"纺织服饰","level":"L1"},{"key":"i_009","name":"轻工制造","icon":"📦","color":"#a16207","parent":"轻工制造","level":"L1"},{"key":"i_010","name":"医药生物","icon":"💊","color":"#be185d","parent":"医药生物","level":"L1"},{"key":"i_011","name":"公用事业","icon":"💡","color":"#0284c7","parent":"公用事业","level":"L1"},{"key":"i_012","name":"交通运输","icon":"🚢","color":"#1d4ed8","parent":"交通运输","level":"L1"},{"key":"i_013","name":"房地产","icon":"🏠","color":"#92400e","parent":"房地产","level":"L1"},{"key":"i_014","name":"商贸零售","icon":"🛒","color":"#ea580c","parent":"商贸零售","level":"L1"},{"key":"i_015","name":"社会服务","icon":"🎡","color":"#0d9488","parent":"社会服务","level":"L1"},{"key":"i_016","name":"建筑材料","icon":"🧱","color":"#78716c","parent":"建筑材料","level":"L1"},{"key":"i_017","name":"建筑装饰","icon":"🏗️","color":"#92400e","parent":"建筑装饰","level":"L1"},{"key":"i_018","name":"电力设备","icon":"🔋","color":"#16a34a","parent":"电力设备","level":"L1"},{"key":"i_019","name":"国防军工","icon":"🛡️","color":"#334155","parent":"国防军工","level":"L1"},{"key":"i_020","name":"计算机","icon":"💻","color":"#2563eb","parent":"计算机","level":"L1"},{"key":"i_021","name":"传媒","icon":"🎬","color":"#db2777","parent":"传媒","level":"L1"},{"key":"i_022","name":"通信","icon":"📡","color":"#0891b2","parent":"通信","level":"L1"},{"key":"i_023","name":"银行","icon":"🏦","color":"#1e40af","parent":"银行","level":"L1"},{"key":"i_024","name":"非银金融","icon":"📈","color":"#b91c1c","parent":"非银金融","level":"L1"},{"key":"i_025","name":"汽车","icon":"🚗","color":"#0891b2","parent":"汽车","level":"L1"},{"key":"i_026","name":"机械设备","icon":"⚙️","color":"#475569","parent":"机械设备","level":"L1"},{"key":"i_027","name":"煤炭","icon":"⛏️","color":"#44403c","parent":"煤炭","level":"L1"},{"key":"i_028","name":"石油石化","icon":"🛢️","color":"#7c2d12","parent":"石油石化","level":"L1"},{"key":"i_029","name":"环保","icon":"♻️","color":"#15803d","parent":"环保","level":"L1"},{"key":"i_030","name":"美容护理","icon":"💄","color":"#db2777","parent":"美容护理","level":"L1"},{"key":"i_031","name":"种植业","icon":"🌾","color":"#4d7c0f","parent":"农林牧渔","level":"L2"},{"key":"i_032","name":"养殖业","icon":"🌾","color":"#4d7c0f","parent":"农林牧渔","level":"L2"},{"key":"i_033","name":"林业Ⅱ","icon":"🌾","color":"#4d7c0f","parent":"农林牧渔","level":"L2"},{"key":"i_034","name":"饲料","icon":"🌾","color":"#4d7c0f","parent":"农林牧渔","level":"L2"},{"key":"i_035","name":"农产品加工","icon":"🌾","color":"#4d7c0f","parent":"农林牧渔","level":"L2"},{"key":"i_036","name":"农业综合Ⅱ","icon":"🌾","color":"#4d7c0f","parent":"农林牧渔","level":"L2"},{"key":"i_037","name":"渔业","icon":"🌾","color":"#4d7c0f","parent":"农林牧渔","level":"L2"},{"key":"i_038","name":"化学原料","icon":"🧪","color":"#3f6212","parent":"基础化工","level":"L2"},{"key":"i_039","name":"化学制品","icon":"🧪","color":"#3f6212","parent":"基础化工","level":"L2"},{"key":"i_040","name":"化学纤维","icon":"🧪","color":"#3f6212","parent":"基础化工","level":"L2"},{"key":"i_041","name":"塑料","icon":"🧪","color":"#3f6212","parent":"基础化工","level":"L2"},{"key":"i_042","name":"橡胶","icon":"🧪","color":"#3f6212","parent":"基础化工","level":"L2"},{"key":"i_043","name":"农化制品","icon":"🧪","color":"#3f6212","parent":"基础化工","level":"L2"},{"key":"i_044","name":"非金属材料Ⅱ","icon":"🧪","color":"#3f6212","parent":"基础化工","level":"L2"},{"key":"i_045","name":"普钢","icon":"⚙️","color":"#57534e","parent":"钢铁","level":"L2"},{"key":"i_046","name":"特钢Ⅱ","icon":"⚙️","color":"#57534e","parent":"钢铁","level":"L2"},{"key":"i_047","name":"冶钢原料","icon":"⚙️","color":"#57534e","parent":"钢铁","level":"L2"},{"key":"i_048","name":"工业金属","icon":"🪙","color":"#b45309","parent":"有色金属","level":"L2"},{"key":"i_049","name":"贵金属","icon":"🪙","color":"#b45309","parent":"有色金属","level":"L2"},{"key":"i_050","name":"小金属","icon":"🪙","color":"#b45309","parent":"有色金属","level":"L2"},{"key":"i_051","name":"金属新材料","icon":"🪙","color":"#b45309","parent":"有色金属","level":"L2"},{"key":"i_052","name":"能源金属","icon":"🪙","color":"#b45309","parent":"有色金属","level":"L2"},{"key":"i_053","name":"半导体","icon":"🔌","color":"#0f766e","parent":"电子","level":"L2"},{"key":"i_054","name":"消费电子","icon":"🔌","color":"#0f766e","parent":"电子","level":"L2"},{"key":"i_055","name":"元件","icon":"🔌","color":"#0f766e","parent":"电子","level":"L2"},{"key":"i_056","name":"光学光电子","icon":"🔌","color":"#0f766e","parent":"电子","level":"L2"},{"key":"i_057","name":"其他电子Ⅱ","icon":"🔌","color":"#0f766e","parent":"电子","level":"L2"},{"key":"i_058","name":"电子化学品Ⅱ","icon":"🔌","color":"#0f766e","parent":"电子","level":"L2"},{"key":"i_059","name":"白色家电","icon":"🧊","color":"#0369a1","parent":"家用电器","level":"L2"},{"key":"i_060","name":"黑色家电","icon":"🧊","color":"#0369a1","parent":"家用电器","level":"L2"},{"key":"i_061","name":"小家电","icon":"🧊","color":"#0369a1","parent":"家用电器","level":"L2"},{"key":"i_062","name":"厨卫电器","icon":"🧊","color":"#0369a1","parent":"家用电器","level":"L2"},{"key":"i_063","name":"照明设备Ⅱ","icon":"🧊","color":"#0369a1","parent":"家用电器","level":"L2"},{"key":"i_064","name":"家电零部件Ⅱ","icon":"🧊","color":"#0369a1","parent":"家用电器","level":"L2"},{"key":"i_065","name":"白酒Ⅱ","icon":"🍶","color":"#c2410c","parent":"食品饮料","level":"L2"},{"key":"i_066","name":"非白酒","icon":"🍶","color":"#c2410c","parent":"食品饮料","level":"L2"},{"key":"i_067","name":"饮料乳品","icon":"🍶","color":"#c2410c","parent":"食品饮料","level":"L2"},{"key":"i_068","name":"休闲食品","icon":"🍶","color":"#c2410c","parent":"食品饮料","level":"L2"},{"key":"i_069","name":"调味发酵品Ⅱ","icon":"🍶","color":"#c2410c","parent":"食品饮料","level":"L2"},{"key":"i_070","name":"食品加工","icon":"🍶","color":"#c2410c","parent":"食品饮料","level":"L2"},{"key":"i_071","name":"纺织制造","icon":"👕","color":"#a21caf","parent":"纺织服饰","level":"L2"},{"key":"i_072","name":"服装家纺","icon":"👕","color":"#a21caf","parent":"纺织服饰","level":"L2"},{"key":"i_073","name":"饰品","icon":"👕","color":"#a21caf","parent":"纺织服饰","level":"L2"},{"key":"i_074","name":"造纸","icon":"📦","color":"#a16207","parent":"轻工制造","level":"L2"},{"key":"i_075","name":"包装印刷","icon":"📦","color":"#a16207","parent":"轻工制造","level":"L2"},{"key":"i_076","name":"家居用品","icon":"📦","color":"#a16207","parent":"轻工制造","level":"L2"},{"key":"i_077","name":"化学制药","icon":"💊","color":"#be185d","parent":"医药生物","level":"L2"},{"key":"i_078","name":"中药Ⅱ","icon":"💊","color":"#be185d","parent":"医药生物","level":"L2"},{"key":"i_079","name":"生物制品","icon":"💊","color":"#be185d","parent":"医药生物","level":"L2"},{"key":"i_080","name":"医药商业","icon":"💊","color":"#be185d","parent":"医药生物","level":"L2"},{"key":"i_081","name":"医疗器械","icon":"💊","color":"#be185d","parent":"医药生物","level":"L2"},{"key":"i_082","name":"医疗服务","icon":"💊","color":"#be185d","parent":"医药生物","level":"L2"},{"key":"i_083","name":"电力","icon":"💡","color":"#0284c7","parent":"公用事业","level":"L2"},{"key":"i_084","name":"燃气Ⅱ","icon":"💡","color":"#0284c7","parent":"公用事业","level":"L2"},{"key":"i_085","name":"热力服务","icon":"💡","color":"#0284c7","parent":"公用事业","level":"L2"},{"key":"i_086","name":"航运港口","icon":"🚢","color":"#1d4ed8","parent":"交通运输","level":"L2"},{"key":"i_087","name":"铁路公路","icon":"🚢","color":"#1d4ed8","parent":"交通运输","level":"L2"},{"key":"i_088","name":"航空机场","icon":"🚢","color":"#1d4ed8","parent":"交通运输","level":"L2"},{"key":"i_089","name":"物流","icon":"🚢","color":"#1d4ed8","parent":"交通运输","level":"L2"},{"key":"i_090","name":"房地产开发","icon":"🏠","color":"#92400e","parent":"房地产","level":"L2"},{"key":"i_091","name":"房地产服务","icon":"🏠","color":"#92400e","parent":"房地产","level":"L2"},{"key":"i_092","name":"一般零售","icon":"🛒","color":"#ea580c","parent":"商贸零售","level":"L2"},{"key":"i_093","name":"多业态零售","icon":"🛒","color":"#ea580c","parent":"商贸零售","level":"L2"},{"key":"i_094","name":"珠宝首饰","icon":"🛒","color":"#ea580c","parent":"商贸零售","level":"L2"},{"key":"i_095","name":"贸易Ⅱ","icon":"🛒","color":"#ea580c","parent":"商贸零售","level":"L2"},{"key":"i_096","name":"专业连锁Ⅱ","icon":"🛒","color":"#ea580c","parent":"商贸零售","level":"L2"},{"key":"i_097","name":"互联网电商","icon":"🛒","color":"#ea580c","parent":"商贸零售","level":"L2"},{"key":"i_098","name":"旅游及景区","icon":"🎡","color":"#0d9488","parent":"社会服务","level":"L2"},{"key":"i_099","name":"酒店餐饮","icon":"🎡","color":"#0d9488","parent":"社会服务","level":"L2"},{"key":"i_100","name":"教育","icon":"🎡","color":"#0d9488","parent":"社会服务","level":"L2"},{"key":"i_101","name":"专业服务","icon":"🎡","color":"#0d9488","parent":"社会服务","level":"L2"},{"key":"i_102","name":"体育Ⅱ","icon":"🎡","color":"#0d9488","parent":"社会服务","level":"L2"},{"key":"i_103","name":"本地生活服务Ⅱ","icon":"🎡","color":"#0d9488","parent":"社会服务","level":"L2"},{"key":"i_104","name":"综合Ⅱ","icon":"🔗","color":"#52525b","parent":"综合","level":"L2"},{"key":"i_105","name":"水泥","icon":"🧱","color":"#78716c","parent":"建筑材料","level":"L2"},{"key":"i_106","name":"玻璃玻纤","icon":"🧱","color":"#78716c","parent":"建筑材料","level":"L2"},{"key":"i_107","name":"装修建材","icon":"🧱","color":"#78716c","parent":"建筑材料","level":"L2"},{"key":"i_108","name":"房屋建设Ⅱ","icon":"🏗️","color":"#92400e","parent":"建筑装饰","level":"L2"},{"key":"i_109","name":"装修装饰Ⅱ","icon":"🏗️","color":"#92400e","parent":"建筑装饰","level":"L2"},{"key":"i_110","name":"基础建设","icon":"🏗️","color":"#92400e","parent":"建筑装饰","level":"L2"},{"key":"i_111","name":"专业工程","icon":"🏗️","color":"#92400e","parent":"建筑装饰","level":"L2"},{"key":"i_112","name":"电机Ⅱ","icon":"🔋","color":"#16a34a","parent":"电力设备","level":"L2"},{"key":"i_113","name":"其他电源设备Ⅱ","icon":"🔋","color":"#16a34a","parent":"电力设备","level":"L2"},{"key":"i_114","name":"光伏设备","icon":"🔋","color":"#16a34a","parent":"电力设备","level":"L2"},{"key":"i_115","name":"风电设备","icon":"🔋","color":"#16a34a","parent":"电力设备","level":"L2"},{"key":"i_116","name":"电池","icon":"🔋","color":"#16a34a","parent":"电力设备","level":"L2"},{"key":"i_117","name":"电网设备","icon":"🔋","color":"#16a34a","parent":"电力设备","level":"L2"},{"key":"i_118","name":"航天装备Ⅱ","icon":"🛡️","color":"#334155","parent":"国防军工","level":"L2"},{"key":"i_119","name":"航空装备Ⅱ","icon":"🛡️","color":"#334155","parent":"国防军工","level":"L2"},{"key":"i_120","name":"地面兵装Ⅱ","icon":"🛡️","color":"#334155","parent":"国防军工","level":"L2"},{"key":"i_121","name":"航海装备Ⅱ","icon":"🛡️","color":"#334155","parent":"国防军工","level":"L2"},{"key":"i_122","name":"军工电子Ⅱ","icon":"🛡️","color":"#334155","parent":"国防军工","level":"L2"},{"key":"i_123","name":"计算机设备","icon":"💻","color":"#2563eb","parent":"计算机","level":"L2"},{"key":"i_124","name":"软件开发","icon":"💻","color":"#2563eb","parent":"计算机","level":"L2"},{"key":"i_125","name":"IT服务Ⅱ","icon":"💻","color":"#2563eb","parent":"计算机","level":"L2"},{"key":"i_126","name":"出版","icon":"🎬","color":"#db2777","parent":"传媒","level":"L2"},{"key":"i_127","name":"影视院线","icon":"🎬","color":"#db2777","parent":"传媒","level":"L2"},{"key":"i_128","name":"广告营销","icon":"🎬","color":"#db2777","parent":"传媒","level":"L2"},{"key":"i_129","name":"游戏Ⅱ","icon":"🎬","color":"#db2777","parent":"传媒","level":"L2"},{"key":"i_130","name":"数字媒体","icon":"🎬","color":"#db2777","parent":"传媒","level":"L2"},{"key":"i_131","name":"电视广播Ⅱ","icon":"🎬","color":"#db2777","parent":"传媒","level":"L2"},{"key":"i_132","name":"通信服务","icon":"📡","color":"#0891b2","parent":"通信","level":"L2"},{"key":"i_133","name":"通信设备","icon":"📡","color":"#0891b2","parent":"通信","level":"L2"},{"key":"i_134","name":"国有大型银行Ⅱ","icon":"🏦","color":"#1e40af","parent":"银行","level":"L2"},{"key":"i_135","name":"股份制银行Ⅱ","icon":"🏦","color":"#1e40af","parent":"银行","level":"L2"},{"key":"i_136","name":"城商行Ⅱ","icon":"🏦","color":"#1e40af","parent":"银行","level":"L2"},{"key":"i_137","name":"农商行Ⅱ","icon":"🏦","color":"#1e40af","parent":"银行","level":"L2"},{"key":"i_138","name":"其他银行Ⅱ","icon":"🏦","color":"#1e40af","parent":"银行","level":"L2"},{"key":"i_139","name":"证券Ⅱ","icon":"📈","color":"#b91c1c","parent":"非银金融","level":"L2"},{"key":"i_140","name":"保险Ⅱ","icon":"📈","color":"#b91c1c","parent":"非银金融","level":"L2"},{"key":"i_141","name":"多元金融","icon":"📈","color":"#b91c1c","parent":"非银金融","level":"L2"},{"key":"i_142","name":"乘用车","icon":"🚗","color":"#0891b2","parent":"汽车","level":"L2"},{"key":"i_143","name":"商用车","icon":"🚗","color":"#0891b2","parent":"汽车","level":"L2"},{"key":"i_144","name":"汽车零部件","icon":"🚗","color":"#0891b2","parent":"汽车","level":"L2"},{"key":"i_145","name":"汽车服务","icon":"🚗","color":"#0891b2","parent":"汽车","level":"L2"},{"key":"i_146","name":"其他交运设备Ⅱ","icon":"🚗","color":"#0891b2","parent":"汽车","level":"L2"},{"key":"i_147","name":"通用设备","icon":"⚙️","color":"#475569","parent":"机械设备","level":"L2"},{"key":"i_148","name":"专用设备","icon":"⚙️","color":"#475569","parent":"机械设备","level":"L2"},{"key":"i_149","name":"轨交设备Ⅱ","icon":"⚙️","color":"#475569","parent":"机械设备","level":"L2"},{"key":"i_150","name":"工程机械","icon":"⚙️","color":"#475569","parent":"机械设备","level":"L2"},{"key":"i_151","name":"自动化设备","icon":"⚙️","color":"#475569","parent":"机械设备","level":"L2"},{"key":"i_152","name":"煤炭开采","icon":"⛏️","color":"#44403c","parent":"煤炭","level":"L2"},{"key":"i_153","name":"焦炭Ⅱ","icon":"⛏️","color":"#44403c","parent":"煤炭","level":"L2"},{"key":"i_154","name":"炼油化工","icon":"🛢️","color":"#7c2d12","parent":"石油石化","level":"L2"},{"key":"i_155","name":"油服工程","icon":"🛢️","color":"#7c2d12","parent":"石油石化","level":"L2"},{"key":"i_156","name":"油气开采Ⅱ","icon":"🛢️","color":"#7c2d12","parent":"石油石化","level":"L2"},{"key":"i_157","name":"环境治理","icon":"♻️","color":"#15803d","parent":"环保","level":"L2"},{"key":"i_158","name":"环保设备Ⅱ","icon":"♻️","color":"#15803d","parent":"环保","level":"L2"},{"key":"i_159","name":"化妆品","icon":"💄","color":"#db2777","parent":"美容护理","level":"L2"},{"key":"i_160","name":"个护用品","icon":"💄","color":"#db2777","parent":"美容护理","level":"L2"},{"key":"i_161","name":"医疗美容","icon":"💄","color":"#db2777","parent":"美容护理","level":"L2"},{"key":"i_162","name":"低空经济","icon":"🚁","color":"#0ea5e9","parent":"国防军工","level":"L2"},{"key":"i_各市股指","name":"指数指标","icon":"📈","color":"#0284c7","parent":"指数指标","level":"L1"},{"key":"i_军事战争","name":"军事战争","icon":"⚔️","color":"#b91c1c","parent":"军事战争","level":"L1"},{"key":"i_美债加息","name":"美债加息","icon":"💹","color":"#7c3aed","parent":"美债加息","level":"L1"}];
  const BRIEF_INDUSTRY_KEYWORDS = {"i_001":["农林牧渔行业","农业板块","农渔","农业","养殖","生猪","猪肉","种业","饲料","粮食","水产","禽类","乡村振兴"],"i_002":["基础化工行业","化工板块","化工行业","化工","化肥","农药","树脂","纯碱","维生素","新材料","精细化工"],"i_003":["钢铁行业","钢铁板块","黑色金属","钢铁","钢材","螺纹钢","铁矿","粗钢","特钢"],"i_004":["有色金属行业","有色板块","有色金属板","有色","黄金","白银","铜价","铝价","锂矿","稀土","钨","镍","贵金属","金价"],"i_005":["电子行业","电子板块","电子信息","半导体","芯片","晶圆","芯片制造","封测","光刻","硅片","集成电路","IC设计","硅光","存储芯片","封装基板","LED","量子","氮化镓","激光器","光芯片","二极管","光模块"],"i_006":["家电行业","家电板块","家用电器","家电","白电","黑电","空调","冰箱","洗衣机","美的","格力","海尔"],"i_007":["食品饮料行业","食饮板块","食品饮料","食品","饮料","白酒","啤酒","乳业","调味品","预制菜","茅台","五粮液","农夫山泉","乳制品","原奶","牛奶","奶粉"],"i_008":["纺织服饰行业","纺服板块","纺织服装","纺织","服装","鞋帽","棉花","服饰"],"i_009":["轻工行业","轻工板块","轻工制造"],"i_010":["医药行业","医药板块","医药生物","医药","生物","医疗","创新药","疫苗","医院","中药","器械","超声","影像","CXO","集采","药企","制药","医疗健康"],"i_011":["公用事业行业","公用板块","公用事业","环保","水务","燃气","电力运营","垃圾发电","城市供水"],"i_012":["交通运输行业","交运板块","交通运输","航运","港口","航空","机场","快递","物流","铁路","高速","运费","集装箱"],"i_013":["房地产行业","地产板块","房地产","地产","楼市","房价","房企","物业","住建","土地出让","保交楼"],"i_014":["商贸零售行业","零售板块","商贸零售","零售","超市","百货","免税","连锁店"],"i_015":["社会服务行业","社服板块","社会服务","旅游","酒店","餐饮","教育","人力资源","景区","演出","演唱会","文旅"],"i_016":["建材行业","建材板块","建筑材料"],"i_017":["建筑装饰行业","建筑板块","建筑装饰"],"i_018":["电力设备行业","电新板块","电力设备","光伏","风电","储能","锂电","电池","逆变器","特高压","电网","核电","输配电","充电桩"],"i_019":["军工行业","军工板块","国防军工","军工","国防","航空工业","导弹","雷达","军贸","军用","兵器"],"i_020":["计算机行业","计算机板块","计算机软件","计算机","软件","SaaS","操作系统","数据库","网络安全","信创","云原生","算力","服务器","GPU","AI服务器","算力租赁","人工智能","AI","OpenAI","Anthropic","大模型","智能助理","智能代理","Agent"],"i_021":["传媒行业","传媒板块","传媒","影视","出版","广告","文娱","综艺","短剧","院线","独播","影院","电视剧","IP衍生"],"i_022":["通信行业","通信板块","通信","运营商","光模块","光通信","基站","卫星通信","光纤"],"i_023":["银行业","银行板块","银行","商业银行","信贷","存款","贷款","息差","招商银行","工商银行","建行"],"i_024":["非银金融行业","非银板块","非银金融","券商","证券","保险","信托","公募","私募","投行","财富管理","IPO"],"i_025":["汽车行业","汽车板块","汽车","乘用车","商用车","整车","车企","汽车零部件","特斯拉","比亚迪","零跑","蔚来","理想","小鹏","赛力斯","长城汽车","吉利","奇瑞","上汽","广汽","丰田","本田","日产","现代","混合动力","燃油车","汽车出口"],"i_026":["机械行业","机械板块","机械设备","机械","工程机械","机床","工业母机","自动化设备","减速器","叉车"],"i_027":["煤炭行业","煤炭板块","煤炭","焦煤","动力煤","煤价","煤化工","煤电"],"i_028":["石油石化行业","石化板块","石油石化","石油","原油","油价","石化","天然气","炼化","OPEC","油轮","布伦特","成品油"],"i_029":["环保行业","环保板块","环保","公用事业","水务","燃气","电力运营","垃圾发电","城市供水"],"i_030":["美容护理行业","美护板块","美容护理"],"i_031":["种植业","粮食","粮食种植","经济作物","土地承包","土地流转"],"i_032":["养殖业","生猪","禽","牧原","温氏","产能去化"],"i_033":["林业","林木","林地","碳汇林"],"i_034":["饲料","猪料","水产料","预混料","豆粕"],"i_035":["农产品加工","粮油加工","制糖","屠宰","棉花加工"],"i_036":["农业综合","农垦","农场"],"i_037":["渔业","水产","捕捞","养殖海"],"i_038":["化学原料","纯碱","氯碱","烧碱","钛白粉","无机盐"],"i_039":["化学制品","精细化工","涂料","颜料","胶粘剂","日化原料"],"i_040":["化学纤维","化纤","涤纶","氨纶","粘胶","锦纶"],"i_041":["塑料","改性塑料","塑料制品","可降解","膜材料"],"i_042":["橡胶","轮胎橡胶","合成橡胶","天然橡胶"],"i_043":["农化","化肥","农药","草甘膦","钾肥","磷肥","磷化工","磷酸一铵"],"i_044":["非金属材料","石英","高纯石英","陶瓷","石墨"],"i_045":["普钢","螺纹钢","热卷","板材","长材","钢厂"],"i_046":["特钢","特钢企业","合金钢","高温合金"],"i_047":["冶钢原料","铁矿石","焦炭","废钢","球团"],"i_048":["工业金属","铜","铝","锌","铅","电解铝"],"i_049":["贵金属","黄金","白银","金价","避险资产"],"i_050":["小金属","钨","钼","锑","钒","钛","镁","锆"],"i_051":["金属新材料","靶材","电子材料","合金材料"],"i_052":["能源金属","锂","钴","镍","稀土","碳酸锂"],"i_053":["半导体","芯片","集成电路","晶圆","封测","EDA","算力","服务器","GPU","算力服务器","AI服务器"],"i_054":["消费电子","手机","PC","可穿戴","TWS","智能硬件"],"i_055":["元件","PCB","被动元件","MLCC","电感","电容"],"i_056":["光学光电子","面板","LED","光学元件","摄像头"],"i_057":["其他电子","电子制造","电子代工","电子分销"],"i_058":["电子化学品","光刻胶","电子特气","湿电子化学品"],"i_059":["白电","空调","冰箱","洗衣机","冰洗"],"i_060":["黑电","电视","彩电","激光电视"],"i_061":["小家电","个护","清洁电器","厨房小电","按摩"],"i_062":["厨卫","油烟机","热水器","集成灶"],"i_063":["照明","LED照明","灯具","车灯"],"i_064":["家电零部件","压缩机","电机","阀件"],"i_065":["白酒","茅台","五粮液","次高端","批价"],"i_066":["非白酒","啤酒","黄酒","葡萄酒","其他酒"],"i_067":["饮料","乳品","奶粉","功能饮料","软饮"],"i_068":["休闲食品","零食","坚果","烘焙","糖果"],"i_069":["调味品","酱油","醋","榨菜","复合调味"],"i_070":["食品加工","肉制品","速冻","预制菜","中央厨房"],"i_071":["纺织","纱线","面料","印染","棉纺"],"i_072":["服装","家纺","品牌服饰","运动服","羽绒"],"i_073":["饰品","珠宝","黄金珠宝","手表","眼镜"],"i_074":["造纸","纸浆","文化纸","特种纸","生活用纸"],"i_075":["包装","印刷","纸包装","塑料包装","金属包装"],"i_076":["家居","家具","定制家居","软体家具","卫浴"],"i_077":["化学制药","仿制药","原料药","制剂","创新药化药"],"i_078":["中药","中成药","配方颗粒","中药材","老字号"],"i_079":["生物制品","疫苗","血制品","重组蛋白","单抗"],"i_080":["医药商业","药店","流通","分销","集采配送"],"i_081":["医疗器械","医疗设备","高值耗材","IVD","影像"],"i_082":["医疗服务","医院","眼科","牙科","体检","CXO"],"i_083":["电力","发电","火电","水电","核电","绿电"],"i_084":["燃气","天然气","城市燃气","LNG","管道"],"i_085":["热力","供热","供暖","蒸汽"],"i_086":["航运","港口","集运","油运","干散","码头"],"i_087":["铁路","公路","高铁","高速","客货运"],"i_088":["航空","机场","航班","机票","空运"],"i_089":["物流","快递","仓储","供应链","冷链","即时配送"],"i_090":["房地产开发","房企","住宅","楼盘","土拍"],"i_091":["房地产服务","中介","物业","经纪","代建"],"i_092":["零售","百货","超市","便利店","折扣"],"i_093":["多业态","购物","商业","奥莱"],"i_094":["珠宝","黄金珠宝","钻戒","玉石"],"i_095":["贸易","进出口","外贸","供应链贸易"],"i_096":["专业连锁","家电连锁","药房连锁","母婴"],"i_097":["电商平台","直播电商","电商平","社交电商","网络零售","线上零售","电商直播","电商业务"],"i_098":["旅游","景区","旅行社","乐园","出境"],"i_099":["酒店","餐饮","连锁","火锅","茶饮"],"i_100":["教育","培训","职教","公考","早教"],"i_101":["专业服务","人资","会展","检测","咨询"],"i_102":["体育","赛事","健身","运动"],"i_103":["本地生活","到家","到店","家政"],"i_104":["综合","多元化","投资平台","集团"],"i_105":["水泥","熟料","水泥价格","错峰","骨料"],"i_106":["玻璃","玻纤","光伏玻璃","电子玻璃","风电纱"],"i_107":["装修建材","管材","防水","涂料","五金","卫浴"],"i_108":["房建","施工总承包","保障房"],"i_109":["装修","装饰","幕墙","精装"],"i_110":["基建","路桥","水利工程","市政","轨交建设"],"i_111":["专业工程","钢结构","园林","化学工程","国际工程"],"i_112":["电机","微特电机","工业电机","伺服电机"],"i_113":["电源设备","UPS","储能PCS","应急电源"],"i_114":["光伏设备","硅片设备","电池片设备","组件设备","逆变器"],"i_115":["风电设备","风机","塔筒","叶片","海缆"],"i_116":["电池","锂电池","动力电池","储能电池","电池材料"],"i_117":["电网设备","变压器","开关","电缆","特高压设备"],"i_118":["航天装备","火箭","卫星","飞船","导弹"],"i_119":["航空装备","战机","发动机","直升机"],"i_120":["地面兵装","装甲","火炮","车辆"],"i_121":["航海装备","军舰","航母","驱逐舰","民船"],"i_122":["军工电子","雷达","红外","电子对抗","军工芯片"],"i_123":["计算机设备","服务器","PC","打印机","信创硬件"],"i_124":["软件开发","操作系统","数据库","中间件","行业软件"],"i_125":["IT服务","系统集成","运维","SaaS","云计算服务"],"i_126":["出版","教材","教辅","少儿","数字出版"],"i_127":["影视","电影","票房","院线","剧集"],"i_128":["广告","营销","梯媒","品牌","投放"],"i_129":["游戏","版号","手游","电竞","出海"],"i_130":["数字媒体","短视频","长视频","直播","IP"],"i_131":["广电","电视","有线电视","IPTV","融媒"],"i_132":["通信服务","运营商","增值服务","短信","呼叫中心"],"i_133":["通信设备","光模块","交换机","天线","基站"],"i_134":["国有大行","工行","建行","农行","中行","交行","邮储"],"i_135":["股份行","招行","兴业","浦发","中信","民生"],"i_136":["城商行","北京银行","宁波银行","南京银行","区域银行"],"i_137":["农商行","农村商业银行","农信","村镇银行"],"i_138":["其他银行","政策性银行","外资行"],"i_139":["证券","券商","投行","经纪","两融"],"i_140":["保险","寿险","财险","保费","NBV"],"i_141":["多元金融","信托","期货","租赁","AMC","金控"],"i_142":["乘用车","轿车","SUV","新能源乘用车","车企"],"i_143":["商用车","客车","货车","重卡","轻卡"],"i_144":["零部件","轮胎","内外饰","冲压","汽车电子","热管理"],"i_145":["汽车服务","经销","维修","二手车","后市场"],"i_146":["其他交运","摩托车","自行车","通航设备"],"i_147":["通用设备","泵","阀","压缩机","轴承","机床"],"i_148":["专用设备","锂电设备","包装设备","检测设备"],"i_149":["轨交设备","高铁","地铁","机车","信号"],"i_150":["工程机械","挖掘机","装载机","起重机","液压"],"i_151":["自动化","机器人","工控","PLC","运动控制"],"i_152":["煤炭开采","动力煤","焦煤","无烟煤","煤矿"],"i_153":["焦炭","焦化","冶金焦","煤化工"],"i_154":["炼油","石化","炼化","乙烯","PX","聚酯"],"i_155":["油服","油田服务","钻井","压裂","海油工程"],"i_156":["油气开采","原油","天然气开采","页岩气","煤层气"],"i_157":["环境治理","污水","固废","大气","土壤修复"],"i_158":["环保设备","环卫","监测","水处理设备","除尘"],"i_159":["化妆品","护肤","美妆","彩妆"],"i_160":["个护","洗护","卫生用品","纸尿裤"],"i_161":["医美","玻尿酸","胶原蛋白","光电医美","注射"],"i_162":["低空经济","eVTOL","飞行汽车","通航","低空","无人机","低空基础设施","低空经济板块"],"i_各市股指":["上证指数","深成指","创业板指","恒生指数","恒生科技","国企指数","红筹","道指","纳指","标普500","标普","日经","日经225","富时","上证","深证","创业板","科创板","北证","沪深","港股","美股","日韩股","A股","股指","大盘","沪深300","中证","科创50"],"i_军事战争":["战争","冲突","俄乌","乌克兰","俄方","乌方","以色列","加沙","哈马斯","导弹","军演","北约","美军","战机","航母","核武器","边境","袭击","防空","以军","胡塞","红海","中东局势","普京","朝鲜","台海","南海","演习","轰炸","空袭","封锁","军援","弹药","伊朗","以伊","美伊","俄军","乌军","战事","开战","交火","停火","难民"],"i_美债加息":["美债","美国国债","国债收益率","美债收益率","10年期美债","美联储","加息","降息","联邦基金利率","鲍威尔","非农","议息","债务上限","缩表","美债上限","收益率曲线","美债拍卖","美债加息","美债加息","加息预期","美联储加息"]};
  /** 三套维度的注册表：题材归类 / 概念分类 / 行业分类 */
  const BRIEF_MODES = [
    { key: 'theme', name: '题材归类', dims: BRIEF_DIMENSIONS, dict: BRIEF_KEYWORDS },
    { key: 'concept', name: '概念分类', dims: BRIEF_CONCEPT_DIMS, dict: BRIEF_CONCEPT_KEYWORDS },
    { key: 'industry', name: '行业分类', dims: BRIEF_INDUSTRY_DIMS, dict: BRIEF_INDUSTRY_KEYWORDS }
  ];
  /* ============================================================
   * 20261108g：「各市股指」→「指数指标」（题材 / 概念 / 行业三套维度统一改名）。
   * 三个 key 保持不变，用户已保存的 catMeta 颜色/备注、历史排名缓存、成分股筛选都不会失效。
   *
   * ① 三套词典原本各写一份词表（题材 29 / 概念 58 / 行业 29），行业维度缺台湾加权、
   *    KOSPI、德国 DAX、纳斯达克100 等境外指数 → 这些新闻掉进「其他行业」。
   *    现在统一为一份 INDEX_METRIC_KEYWORDS 覆盖三套词典，保证指数类新闻全部归纳到该子类。
   * ② 行业归类按「申万行业」组织，指数/大盘行情本身不是行业。旧逻辑多标签打分，
   *    「A股三大指数集体高开，半导体板块领涨」会同时落进「电子 / 半导体 / 各市股指」。
   *    现在命中强指数特征的新闻在行业维度独占「指数指标」，不再污染电子等行业子类。
   * ============================================================ */
  const INDEX_METRIC_KEY = {
    theme: 't_各市股指', concept: 'c_各市股指', industry: 'i_各市股指'
  };
  /* 召回词表：A股 / 港股 / 美股 / 日韩 / 台股 / 欧洲 / 新兴市场各主要指数 + 大盘与行情指标词 */
  const INDEX_METRIC_KEYWORDS = [
    // A 股
    '上证指数', '上证综指', '上证50', '沪指', '深证成指', '深成指', '深证100', '深证',
    '创业板指', '创业板50', '创业板', '科创50', '科创100', '科创板指', '科创板', '北证50', '北证',
    '沪深300', '沪深两市', '沪深', '中证指数', '中证500', '中证1000', '中证2000', '中证100', '中证',
    'A股大盘', 'A股', '大盘', '股指', '股指期货', '三大指数', '两市成交额', '成交额突破',
    // 港股
    '恒生指数', '恒指', '恒生科技', '恒生中国企业', '国企指数', '红筹指数', '红筹', '港股', 'H股',
    // 美股
    '道琼斯工业', '道琼斯', '道指', '纳斯达克100', '纳斯达克', '纳指', '标普500', '标普', '美股', '纽交所',
    // 日韩 / 台股
    '日经225', '日经', '东证指数', '日股', 'KOSPI 200', 'KOSPI200', 'KOSPI', '韩国综合指数',
    '韩国股市', '韩国交易所', '首尔综指', '日韩股', '台湾加权指数', '台湾加权', '台湾股市', '台股',
    // 欧洲 / 其他市场
    '富时中国A50', '富时A50', '英国富时100', '富时100', '富时', '德国DAX', '德国股市', '法国CAC40',
    '欧洲斯托克', '欧洲股市', '俄罗斯MOEX', '巴西IBOVESPA', '加拿大S&P/TSX',
    '澳大利亚S&P/ASX200', 'S&P/ASX200', 'ASX200', '澳大利亚', '印度Sensex', '印度Nifty',
    '印度股市', '越南指数', '新加坡海峡时报', '海峡时报指数',
    // 指数 / 行情指标
    '指数', '指数期货', '大盘指数', '指数点位', '收盘点位', '涨跌幅', '换手率', '市盈率',
    '两融余额', '融资余额', '涨跌家数', '涨停家数', '跌停家数', '成交量'
  ];
  BRIEF_KEYWORDS[INDEX_METRIC_KEY.theme] = INDEX_METRIC_KEYWORDS;
  BRIEF_CONCEPT_KEYWORDS[INDEX_METRIC_KEY.concept] = INDEX_METRIC_KEYWORDS;
  BRIEF_INDUSTRY_KEYWORDS[INDEX_METRIC_KEY.industry] = INDEX_METRIC_KEYWORDS;

  /* 强特征：明确指向「某指数 / 大盘行情」的词或句式，仅用于行业维度独占判定。
   * 刻意不含「A股 / 大盘 / 沪深 / 港股 / 美股 / 创业板 / 科创板」等泛词，
   * 避免把「半导体板块大涨」这类纯行业新闻抢走。 */
  const INDEX_STRONG_WORDS = [
    '上证指数', '上证综指', '上证50', '沪指', '深证成指', '深成指', '深证100',
    '创业板指', '创业板50', '科创50', '科创100', '科创板指', '北证50',
    '沪深300', '中证指数', '中证500', '中证1000', '中证2000', '中证100',
    '恒生指数', '恒指', '恒生科技', '恒生中国企业', '国企指数', '红筹指数',
    '台湾加权', '日经225', '东证指数', 'KOSPI', '韩国综合指数', '首尔综指',
    '越南指数', '海峡时报', '德国DAX', '法国CAC40', '英国富时100', '富时100',
    '欧洲斯托克', '俄罗斯MOEX', '巴西IBOVESPA', 'ASX200', 'Sensex', 'Nifty',
    '道琼斯', '道指', '纳斯达克', '纳指', '标普500', '富时中国A50', '富时A50',
    '三大指数', '股指期货', '大盘指数', '指数期货', '指数点位'
  ];
  const INDEX_STRONG_RE = /指数(?:期货)?(?:收涨|收跌|收盘|开盘|大涨|大跌|上涨|下跌|高开|低开|翻红|翻绿|集体|走强|走弱|拉升|跳水|涨超|跌超|涨|跌)/;
  function isIndexMetricNews(t) {
    const s = String(t || '');
    if (!s) return false;
    for (let i = 0; i < INDEX_STRONG_WORDS.length; i++) {
      if (s.indexOf(INDEX_STRONG_WORDS[i]) >= 0) return true;
    }
    return INDEX_STRONG_RE.test(s);
  }

  /** 兜底类别 key：无任何具体子类命中的新闻归入此类，保证「全部新闻都参与分类」（batch71）。 */
  const BRIEF_OTHER_KEY = '__other__';

  /* ============================================================
   * 个股 → 概念 映射（batch-news-stock）：涉及具体个股的新闻，按该股所属概念归类。
   * 例：提到「中远海控」→ 归入「航运港口」概念。键为股票中文名/常见别称，值为概念维度 key。
   * 仅在 concept 维度生效（键对应 BRIEF_CONCEPT_DIMS）。可随时扩展。
   * ============================================================ */
  const STOCK_CONCEPT_MAP = {
    "中远海控":"c_223","中远海特":"c_223","招商轮船":"c_223","中海集运":"c_223","中远海能":"c_223","宁波海运":"c_223",
    "比亚迪":"c_070","理想汽车":"c_070","蔚来":"c_070","小鹏汽车":"c_070","赛力斯":"c_070","零跑汽车":"c_070",
    "长城汽车":"c_071","上汽集团":"c_071","广汽集团":"c_071","长安汽车":"c_071","吉利汽车":"c_071","江淮汽车":"c_071",
    "宁德时代":"c_049","亿纬锂能":"c_049","国轩高科":"c_049",
    "天齐锂业":"c_158","赣锋锂业":"c_158",
    "贵州茅台":"c_108","五粮液":"c_108","泸州老窖":"c_108","山西汾酒":"c_108",
    "中国平安":"c_166","中国人寿":"c_166","新华保险":"c_166","中国太保":"c_166",
    "招商银行":"c_164","工商银行":"c_164","建设银行":"c_164","农业银行":"c_164","中国银行":"c_164","交通银行":"c_164",
    "中信证券":"c_165","华泰证券":"c_165","东方财富":"c_165","国泰君安":"c_165",
    "中国石油":"c_224","中国石化":"c_224","中国海油":"c_224",
    "万科A":"c_168","保利发展":"c_168","招商蛇口":"c_168","金地集团":"c_168",
    "恒瑞医药":"c_080","药明康德":"c_080","智飞生物":"c_086","片仔癀":"c_082",
    "科大讯飞":"c_001","寒武纪":"c_017","中芯国际":"c_011","北方华创":"c_012","海光信息":"c_017","中科曙光":"c_002",
    "隆基绿能":"c_056","通威股份":"c_056","阳光电源":"c_053","晶科能源":"c_056",
    "宝钢股份":"c_152","华菱钢铁":"c_152","中国神华":"c_222","紫金矿业":"c_155","江西铜业":"c_155",
    "三一重工":"c_188","中国中车":"c_189","徐工机械":"c_188","中联重科":"c_188",
    "中国移动":"c_198","中国联通":"c_198","中兴通讯":"c_198",
    "京东方A":"c_037","TCL科技":"c_037","立讯精密":"c_037",
    "美的集团":"c_225","格力电器":"c_225","海尔智家":"c_225",
    "伊利股份":"c_110","海天味业":"c_111","双汇发展":"c_115",
    "长江电力":"c_064","中国核电":"c_059","三峡能源":"c_064","华能水电":"c_064",
    "中国中免":"c_117"
  };
  function stockConceptKeys(text, stocks) {
    const hits = [];
    const pool = [];
    if (text) pool.push(text);
    if (stocks && stocks.length) pool.push(stocks.join(' '));
    const blob = pool.join(' ');
    for (const name in STOCK_CONCEPT_MAP) {
      if (blob.indexOf(name) >= 0) hits.push(STOCK_CONCEPT_MAP[name]);
    }
    const seen = Object.create(null), res = [];
    for (const k of hits) { if (!seen[k]) { seen[k] = 1; res.push(k); } }
    return res;
  }

  /* ============================================================
   * 20261111e：AI 情绪标签缓存（AI 逐条判断利好/利空 → 子类内多数主导着色）
   * 由 app.js 在「当前时间段内的全部快讯」上批量调用大模型，结果按正文哈希写入此缓存。
   * 所有着色入口（briefStats / themeStats / siteCategoryStats / siteThemeStats / 新闻追踪）
   * 共用同一份标签，保证同一条新闻在任何子类里的判定一致，不会出现同名概念三色矛盾。
   * 未配置 AI、或标签尚未就绪时，newsSentiment 自动回退到原关键词词典逻辑（功能不回退）。
   * 缓存键只存哈希（不存正文），可安全持久化到 localStorage。
   * ============================================================ */
  const AI_SENTI = Object.create(null);   // hash(text) -> 'bull' | 'bear' | 'neutral'
  let AI_SENTI_N = 0;

  /* ------------------------------------------------------------
   * 20261111g：着色判据模式（用户在「全球信息」工具栏切换、设置持久化）
   *   'local' 纯本地 —— 完全忽略 AI 标签，走 SENT_BULL/SENT_BEAR 关键词词典
   *                     + 战争视角 / 美债加息视角 两套硬编码特例；
   *   'ai'    大模型 —— AI 逐条判断当前时间段内新闻，子类按多数主导染红/绿
   *                     （无 AI 标签的新闻自动回退关键词口径，功能不回退）。
   * 模块默认 'ai'（与 20261111e 上线后的行为一致）；app.js 启动时会按用户
   * 保存的设置调用 setSentimentMode 覆盖。Node 侧工具直接 require 本文件时
   * 保持旧行为，历史测试不受影响。
   * ------------------------------------------------------------ */
  let SENTIMENT_MODE = 'ai';
  function setSentimentMode(m) { SENTIMENT_MODE = (m === 'local') ? 'local' : 'ai'; }
  function getSentimentMode() { return SENTIMENT_MODE; }
  /** 判据读取口：local 模式下让所有情绪函数「看不到」AI 标签（缓存仍保留，切回即复用） */
  function getEffectiveAiSenti(text) {
    return SENTIMENT_MODE === 'ai' ? getAiSenti(text) : null;
  }
  function aiSentiKey(text) {
    const t = String(text || '');
    // djb2 + 长度：对快讯量级足够稳定；无需保存整段正文
    let h = 5381;
    for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + '-' + t.length;
  }
  function getAiSenti(text) {
    const v = AI_SENTI[aiSentiKey(text)];
    return (v === 'bull' || v === 'bear' || v === 'neutral') ? v : null;
  }
  /** 批量写入 AI 标签：entries = [{ text, sentiment }]；返回新增条数 */
  function setAiSentiBatch(entries) {
    let n = 0;
    for (const e of (entries || [])) {
      if (!e || e.text == null) continue;
      const s = e.sentiment;
      if (s !== 'bull' && s !== 'bear' && s !== 'neutral') continue;
      const k = aiSentiKey(e.text);
      if (!(k in AI_SENTI)) { AI_SENTI_N++; n++; }
      AI_SENTI[k] = s;
    }
    return n;
  }
  function clearAiSenti() { for (const k in AI_SENTI) delete AI_SENTI[k]; AI_SENTI_N = 0; }
  function aiSentiCount() { return AI_SENTI_N; }
  /** 导出/导入用于本地持久化（只含哈希与标签，不含新闻正文） */
  function exportAiSenti() {
    const out = [];
    for (const k in AI_SENTI) out.push([k, AI_SENTI[k]]);
    return out;
  }
  function importAiSenti(pairs) {
    let n = 0;
    for (const p of (pairs || [])) {
      if (!Array.isArray(p)) continue;
      const k = p[0], v = p[1];
      if (!k || (v !== 'bull' && v !== 'bear' && v !== 'neutral')) continue;
      if (!(k in AI_SENTI)) { AI_SENTI_N++; n++; }
      AI_SENTI[k] = v;
    }
    return n;
  }

  /* ============================================================
   * 20261112d：概念级 AI 情绪标签 —— 回答「这一批新闻对【半导体】整体是利好还是利空」
   * 与新闻级标签（hash(正文) → 一条新闻一个方向）不同，这里的键是
   * 「概念名 + 时间窗口」，一个概念只有一个方向：
   *   · 同名概念在「题材 / 概念 / 行业」三套维度下天然共用一个裁决，不会再出现两种颜色；
   *   · AI 能显式考虑「同一条新闻对不同板块方向相反」（如英伟达罢免传闻利空英伟达、
   *     利好 AMD/博通），这是新闻级标签做不到的；
   *   · local 模式完全忽略；未配置 AI / 调用失败时自动回退本地统一裁决，功能不回退。
   * 窗口串由 app.js 在每次刷新时写入（briefWinStart~briefWinEnd），窗口一变即重新判定。
   * ============================================================ */
  const AI_CONCEPT = Object.create(null);  // name + '\u0001' + winKey -> 'bull'|'bear'|'neutral'
  let AI_CONCEPT_WIN = '';
  let AI_CONCEPT_N = 0;
  function setAiConceptWindow(winKey) { AI_CONCEPT_WIN = String(winKey || ''); }
  function getAiConceptWindow() { return AI_CONCEPT_WIN; }
  function aiConceptKey(name, winKey) {
    return String(name || '') + '\u0001' + String(winKey == null ? AI_CONCEPT_WIN : winKey);
  }
  function getEffectiveAiConceptSenti(name, winKey) {
    if (SENTIMENT_MODE !== 'ai') return null;
    const v = AI_CONCEPT[aiConceptKey(name, winKey)];
    return (v === 'bull' || v === 'bear' || v === 'neutral') ? v : null;
  }
  /** entries = [{ name, sentiment }]；winKey 省略则用当前窗口 */
  function setAiConceptBatch(entries, winKey) {
    let n = 0;
    for (const e of (entries || [])) {
      if (!e || !e.name) continue;
      const s = e.sentiment;
      if (s !== 'bull' && s !== 'bear' && s !== 'neutral') continue;
      const k = aiConceptKey(e.name, winKey);
      if (!(k in AI_CONCEPT)) { AI_CONCEPT_N++; n++; }
      AI_CONCEPT[k] = s;
    }
    return n;
  }
  function clearAiConcept() { for (const k in AI_CONCEPT) delete AI_CONCEPT[k]; AI_CONCEPT_N = 0; }
  function aiConceptCount() { return AI_CONCEPT_N; }
  function exportAiConcept() {
    const out = [];
    for (const k in AI_CONCEPT) out.push([k, AI_CONCEPT[k]]);
    return out;
  }
  function importAiConcept(pairs) {
    let n = 0;
    for (const p of (pairs || [])) {
      if (!Array.isArray(p) || !p[0]) continue;
      const v = p[1];
      if (v !== 'bull' && v !== 'bear' && v !== 'neutral') continue;
      if (!(p[0] in AI_CONCEPT)) { AI_CONCEPT_N++; n++; }
      AI_CONCEPT[p[0]] = v;
    }
    return n;
  }

  /* ============================================================
   * 新闻情绪判定（batch-sentiment）：用于「概念/行业归类」新闻数的红绿着色。
   * 利好(bull)→红、利空(bear)→绿（A 股习惯）。按关键词命中计数，多数决。
   * 20261111e：优先采用 AI 标签（若该正文已被 AI 判断过），否则回退关键词词典。
   * ============================================================ */
  const SENT_BULL = ['大涨','上涨','飙升','新高','历史新高','利好','盈利','扭亏','超预期','上调','回购','中标','突破','扩张','改善','复苏','回暖','订单饱满','受益','提价','签大单','放量','涨停','积极','看好','净利增','营收增','增长','大增','分红','派息','扩产','供不应求','量价齐升','业绩超预期','盈利预喜','机构看好','买入评级','上调目标价'];
  const SENT_BEAR = ['大跌','下跌','下滑','下降','亏损','大降','暴跌','新低','利空','低于预期','下调','减持','风险','制裁','暂停','裁员','诉讼','暴雷','违约','看空','承压','走弱','环比降','同比降','净利降','营收降','跌停','低迷','萎缩','负增长','退坡','收紧','停产','停工','被调查','立案','警示','商誉减值','资产减值','业绩变脸','亏损扩大','评级下调','目标价下调'];

  /* ============================================================
   * 20261204a：子概念方向判定规则（用户明确要求，写入规则逻辑）
   * 用户口径：「新闻的趋势利好子概念 → 数字红色(bull)；利空 → 数字绿色(bear)」。
   *
   * 旧口径的缺陷（已复现）：对整条新闻做无差别多空词统计，不区分「谁是主体、谁受益」。
   *   例：「比特币暴跌拖累加密货币…量子和网络安全股升」→ 命中 SENT_BEAR['暴跌']
   *   被判 bear(绿)，但这条新闻对「量子科技/网络安全」实际是利好(红)。
   *
   * 新规则（分句主体归属 + 概念专属信号），三步：
   *   ① 分句：按中文标点/换行切句，逐句判定；
   *   ② 主体归属：一句里若「利空词」描述的是别的资产（比特币/银行/国债…），
   *      而本概念是受益方（涨/升/走强/替代/需求），该利空不计入本概念；
   *   ③ 概念专属利好信号：突破/部署/呼吁/加速/迁移/升级/订单/涨停/大涨…
   *      对本概念方向为 bull；制裁/禁令/下滑/亏损/被查/停产…且主体是本概念为 bear。
   * 适用范围：题材归类 / 概念归类 / 行业归类 三栏 count 着色、多空事件弹窗单条判定，
   *   共用同一套 conceptSentiment / newsSentimentOf 入口；战争/加息/石油三类用户已定义
   *   的特殊视角保持原样（冻结逻辑，不动）。
   * ============================================================ */
  // 与「本子概念」无关的资产/主体：其涨跌不应决定本概念的红绿
  const DIR_FOREIGN_SUBJECT = ['比特币','加密货币','数字货币','加密资产','数字代币','国债','美债','债券','美元','黄金','白银','贵金属','原油','油价','银行股','银行板块','楼市','房价','房地产'];
  // 明确利好「本子概念」的信号（尤其科技/产业趋势：热度、政策、需求、进展、资金）
  const DIR_BULL_SIGNAL = ['大涨','上涨','飙升','拉升','走强','走高','攀升','股升','普涨','反弹','升温','涨停','涨超','大涨超','创新高','新高','放量','受益','利好','看好','突破','突破性','技术突破','重大突破','全球首次','全球首个','加速','加快','推进','部署','呼吁','响应','迁移','升级','替代','落地','量产','商用','中标','签大单','订单','订单饱满','供不应求','扩产','提价','政策支持','扶持','加大投入','加码','需求旺','需求爆发','机构看好','买入评级','上调目标价','重点关注','热议','关注升温','讨论','扩容','采购','招标','纳入','入选','首次','全球首','认可','布局'];
  // 明确利空「本子概念」的信号
  const DIR_BEAR_SIGNAL = ['大跌','下跌','暴跌','跳水','跌停','走弱','下挫','下滑','下降','亏损','大降','低于预期','下调','减持','风险','制裁','禁令','断供','出口管制','暂停','裁员','诉讼','暴雷','违约','看空','承压','萎缩','负增长','退坡','收紧','停产','停工','被调查','立案','警示','造假','处罚','罚款','终止','取消','延后','延期','失败','事故','召回','被制裁','遭制裁','限制'];
  // 概念专属别名：某概念在新闻里被提及时，即便句中没有概念全名也能识别归属
  const DIR_CONCEPT_ALIAS = {
    '量子科技': ['量子','量子计算','量子通信','量子密码','量子密钥','量子比特','量子安全','后量子','抗量子','PQC','量子股','量子芯片'],
    '量子计算': ['量子','量子科技','量子通信','量子密码','后量子','抗量子','量子比特','量子芯片'],
    '网络安全': ['网络安全','数据安全','信息安全','密码','加密','后量子','抗量子','网安','防火墙','态势感知','勒索病毒','护网'],
    '半导体': ['半导体','芯片','晶圆','封测','光刻','集成电路','GPU','算力芯片'],
    '数字货币': ['数字货币','加密货币','比特币','数字资产','代币']
  };
  /** 取概念在本规则下的别名（含自身） */
  function dirConceptAliases(name) {
    const nm = String(name || '').trim();
    return (DIR_CONCEPT_ALIAS[nm] || []).concat([nm]).filter(Boolean);
  }
  /** 按中文标点切分句子 */
  function dirSplitClauses(text) {
    return String(text || '').split(/[，,。；;！!？?、：:\n\r]+|\s+/).map(s => s.trim()).filter(Boolean);
  }
  /** 取一句里命中的概念别名（本概念是否被这句描述） */
  function dirHitOwnConcept(clause, aliases) {
    for (let i = 0; i < aliases.length; i++) if (clause.indexOf(aliases[i]) >= 0) return aliases[i];
    return '';
  }
  /**
   * 子概念方向判定（单条新闻 → 'bull'|'bear'|'neutral'）
   * @param {string} name 子概念名（题材/概念/行业共用）
   * @param {string} text 新闻正文
   * @returns {'bull'|'bear'|'neutral'}
   */
  function conceptNewsDirection(name, text) {
    const t = String(text || '');
    if (!t) return 'neutral';
    const ai = getEffectiveAiSenti(t);
    if (ai) return ai;                       // 大模型逐条标签优先级最高
    const aliases = dirConceptAliases(name);
    const clauses = dirSplitClauses(t);
    let bull = 0, bear = 0;
    let ownSeen = false;        // 是否出现过「本概念」被直接描述的句子
    let foreignOnly = true;     // 所有带信号句是否都只涉及外部主体（本概念从未被点名）
    for (const cl of clauses) {
      const own = dirHitOwnConcept(cl, aliases);
      let b = 0, s = 0;
      for (let i = 0; i < DIR_BULL_SIGNAL.length; i++) if (cl.indexOf(DIR_BULL_SIGNAL[i]) >= 0) b++;
      for (let i = 0; i < DIR_BEAR_SIGNAL.length; i++) if (cl.indexOf(DIR_BEAR_SIGNAL[i]) >= 0) s++;
      if (!b && !s) continue;
      const hasForeign = DIR_FOREIGN_SUBJECT.some(w => cl.indexOf(w) >= 0);
      if (hasForeign && !own) {
        // 纯外部主体句（比特币/国债/银行…且未点名本概念）：完全不计入本概念方向
        continue;
      }
      foreignOnly = false;
      if (own) ownSeen = true;
      if (own && hasForeign) {
        // 外部主体句但本概念也被点名：只计利好(本概念受益)，外部利空不算
        if (b > 0) bull += b;
      } else {
        // 本概念主导句 / 无明确主体句：利好、利空都计入
        bull += b; bear += s;
      }
    }
    if (bull === 0 && bear === 0) {
      // 全部是外部主体句 → 与本概念无关，判中性，绝不用通用词典把外部利空算到本概念头上
      if (foreignOnly) return 'neutral';
      return newsSentiment(t);   // 其余兜底：沿用通用词典
    }
    if (bear > bull) return 'bear';
    if (bull > bear) return 'bull';
    return 'neutral';
  }
  function newsSentiment(text) {
    const t = String(text || '');
    const ai = getEffectiveAiSenti(t);
    if (ai) return ai;                 // 大模型模式且 AI 已判断 → 直接采用，不再跑关键词
    let bull = 0, bear = 0;
    for (let i = 0; i < SENT_BULL.length; i++) if (t.indexOf(SENT_BULL[i]) >= 0) bull++;
    for (let i = 0; i < SENT_BEAR.length; i++) if (t.indexOf(SENT_BEAR[i]) >= 0) bear++;
    if (bull === 0 && bear === 0) return 'neutral';
    if (bear > bull) return 'bear';
    if (bull > bear) return 'bull';
    return 'neutral';
  }
  /**
   * 子类整体情绪：对「该子类时间段内的全部新闻」做多数主导裁决。
   *   利空(bear) 占比 > 50% → bear（绿色）；利好(bull) 占比 > 50% → bull（红色）；否则中性。
   * 20261111e：只要这批新闻里有任意一条已被 AI 判断，就**只用 AI 标签**裁决，
   *   避免 AI 与关键词两套口径混算（AI 逐批就绪期间口径依然纯正）；
   *   全部未判断时完全回退原关键词口径（未配置 AI 的用户零变化）。
   */
  function computeCategorySentiment(newsArr, conceptName) {
    let aiBull = 0, aiBear = 0, aiN = 0;
    let kwBull = 0, kwBear = 0;
    for (const it of (newsArr || [])) {
      const t = (it && it.text) || '';
      // 20261204a：有概念名时用「子概念方向判定」（利好该概念→红/利空→绿），否则沿用通用词典
      const s = conceptName ? conceptNewsDirection(conceptName, t) : newsSentiment(t);
      if (getEffectiveAiSenti(t)) {
        aiN++;
        if (s === 'bull') aiBull++; else if (s === 'bear') aiBear++;
      } else {
        if (s === 'bull') kwBull++; else if (s === 'bear') kwBear++;
      }
    }
    const bull = aiN > 0 ? aiBull : kwBull;
    const bear = aiN > 0 ? aiBear : kwBear;
    const total = bull + bear;
    if (total === 0) return 'neutral';
    if (bear / total > 0.5) return 'bear';
    if (bull / total > 0.5) return 'bull';
    return 'neutral';
  }
  /** 多空倾向 → 着色 class：利好(bull)→红 / 利空(bear)→绿 / 中性→空（沿用默认/维度色）。与「新闻追踪」页新闻数量数字同源逻辑。 */
  function sentiClass(sentiment) {
    if (sentiment === 'bull') return 'senti-bull';   // 利好 → 红（涨）
    if (sentiment === 'bear') return 'senti-bear';   // 利空 → 绿（跌）
    return '';                                        // 中性 → 不附加 class
  }

  /**
   * 概念级情绪（batch-sentiment-v2）：在通用 A 股多空词典基础上，对「军事 / 战争 / 地缘 /
   * 军工 / 国防」主题采用「战争视角」着色——升级对抗类词 = 利好战争(红)，缓和停火类词 = 利空战争(绿)。
   * 这是用户明确的语义：军事战争新闻量红色=战争升级加剧、绿色=趋向和平；禁止出现同名概念三色矛盾。
   * 通用词典把「制裁 / 风险 / 承压 / 紧张」算作利空(绿)，但对战争主题它们恰恰是升级信号，
   * 故在战争视角下从利空词中剔除（改计入利好），使「美对俄制裁、地缘风险加剧」这类升级新闻正确显示为红。
   * 其余概念仍走通用 A 股多空词典（红=利好该行业/概念、绿=利空，与用户“红=利好该子版块”的定义一致）。
   */
  const WAR_ESC = ['战争','冲突','交火','开战','战事','战役','袭击','空袭','轰炸','导弹','军演','演习','北约','美军','俄军','乌军','以军','胡塞','红海','中东局势','台海','南海','朝鲜','普京','伊朗','以伊','美伊','军援','弹药','核武器','核武','边境','封锁','俄乌','乌克兰','以色列','加沙','哈马斯','摩擦','对峙','威慑','紧张','制裁','风险','地缘','扩军','征兵','军费','军备','战云','备战','前线','沦陷','攻占','击落','巡航','舰队'];
  const WAR_DEESC = ['停火','和谈','缓和','撤军','降级','和平','谈判','停战','调停','斡旋','降温','休战','复交','撤出','解禁','止战'];
  // 战争视角下，这些通用利空词实为升级信号，不计入利空
  const WAR_BEAR_SAFE = SENT_BEAR.filter(w => !['制裁','风险','承压','紧张'].includes(w));
  function isWarTheme(name) { return /军事|战争|地缘|军工|国防|冲突/.test(name || ''); }
  // 美债加息视角：红=市场偏向加息/紧缩(鹰派)，绿=偏向降息/宽松(鸽派)。
  //   用户语义：美债加息概念的数字颜色反映“市场情绪是否偏向加息”——偏加息=红。
  //   故加息/收益率上行/鹰派/紧缩 计为利好(红)，降息/收益率下行/鸽派/宽松 计为利空(绿)。
  const RATE_HIKE_BULL = ['加息','暴力加息','大幅加息','美债收益率上行','美债收益率攀升','美债收益率走高','国债收益率上行','收益率上行','利率上行','美联储加息','鹰派','紧缩','点阵图上移','加息预期','加息预期升温','加息概率上升','鲍威尔鹰派','缩表','缩减购债','联邦基金利率上调'];
  const RATE_HIKE_BEAR = ['降息','大幅降息','美债收益率下行','美债收益率回落','国债收益率下行','收益率下行','利率下行','美联储降息','鸽派','宽松','暂停加息','降息预期','降息预期升温','鲍威尔鸽派','边际转鸽','停止加息','加息周期结束'];
  // 20261120b：「结束加息 / 停止加息」等反向语境里字面含「加息」，会被 RATE_HIKE_BULL 误计为加强。
  // 命中这些句式时，将 bull 计数的「加息」字面贡献剔除，避免把「加息周期结束」染成红色。
  const RATE_HIKE_END_RE = /(结束加息|停止加息|暂停加息|加息周期结束|加息结束|终止加息|取消加息|不再加息|加息见顶|结束紧缩|降息周期)/;
  function rateHikeCounts(t) {
    let bull = 0, bear = 0;
    for (let i = 0; i < RATE_HIKE_BULL.length; i++) if (t.indexOf(RATE_HIKE_BULL[i]) >= 0) bull++;
    for (let i = 0; i < RATE_HIKE_BEAR.length; i++) if (t.indexOf(RATE_HIKE_BEAR[i]) >= 0) bear++;
    if (RATE_HIKE_END_RE.test(t)) { // 反向语境：字面「加息」不计利好，并计一次利空
      if (t.indexOf('加息') >= 0) bull--;
      if (bull < 0) bull = 0;
      bear++;
    }
    return { bull, bear };
  }
  // 20261120b：加息视角识别范围扩展。
  // 根因：旧逻辑只认「美债」二字，而界面上的子类可能叫「美联储加息 / 加息 / 降息 / 利率 / 货币政策」
  // （词表内名 t_美债加息、界面显示名或用户自定义名为「美联储加息」），一律漏判 →
  // 走通用财报词典 → 中性 → 数字显示黑色。用户语义：加息子版块的新闻若「加强」该方向必须红色。
  // 现在凡名称含 美债 / 美联储 / 加息 / 降息 / 利率 / 议息 / 联邦基金 / 货币政策 / 缩表 / 鲍威尔 / FOMC
  // 均走加息视角（偏加息=红、偏降息=绿），与新闻正文是否出现「美债」无关。
  function isRateHikeTheme(name) {
    return /美债|美联储|加息|降息|利率|议息|联邦基金|货币政策|缩表|鲍威尔|FOMC|非农|国债收益率/.test(name || '');
  }

  /* ============================================================
   * 20261112b：石油 / 原油 / 成品油 —— 「油价方向 + 未来供需预期」视角
   * ------------------------------------------------------------
   * 问题（用户反馈）：石油子类显示红色，但桶内新闻多是油价下跌、EIA 预计明年降价、
   * 需求预期下调、地缘缓和溢价消退等「对未来利空」，应当显示绿色。
   * 根因：通用 SENT_BULL/SENT_BEAR 是「公司财报口径」，把「上涨 / 上调 / 新高 / 增长」
   * 一律当利好。用在油价新闻上会出两类错：
   *   ① 真正的利空（预计…降至、需求下调、供应恢复、和谈缓和、限价下调）几乎全落 neutral，
   *      不参与多数决，于是 5:4 这种微弱多数就能把整桶染红；
   *   ② 「预算未依赖油价上涨」「延长减税以缓解油价上涨压力」「航空股回落（因油价走高）」
   *      这类与石油板块无关、甚至反向的新闻，被算成石油利好。
   * 口径：油价/气价上行 + 供给收紧 = 红（利好石油板块）；油价下行 + 供给宽松 /
   * 未来价格与需求预期下修 = 绿（利空石油板块）。显式识别「预计/预期/展望 + 下降」句式，
   * 并排除「缓解…油价上涨」等非板块利好的语境。
   * 仅在「纯本地」或「大模型尚未给出标签」时启用；AI 已判断该批新闻时仍以 AI 多数决为准，
   * 保持「🧮 纯本地 / 🤖 大模型」按钮语义不变。
   * ============================================================ */
  const OIL_BULL = [
    '油价上涨','原油上涨','油价走高','油价攀升','油价飙升','油价大涨','油价反弹','油价重新走高','油价走强','油价上行',
    '期货价格上涨','期货上涨','结算价上涨','价格上涨','涨幅扩大','价格走高','突破','站上','刷新高点','创历史同期新高','创新高','新高',
    '上调油价','上调价格预测','上调预测','上调均价预期','高于此前预期','高于预期','供不应求',
    '减产','供应中断','供应受阻','出口受阻','库存下降','库存减少','去库','地缘紧张','地缘冲突','风险溢价上升','溢价上升',
    '需求上调','需求增长','成品油上调','限价上调','零售价上调'
  ];
  const OIL_BEAR = [
    '油价下跌','原油下跌','油价走低','油价回落','油价跳水','油价暴跌','油价大跌','油价重挫','油价承压','油价下行','国际原油价格宽幅回落',
    '期货价格下跌','期货下跌','结算价下跌','价格下跌','跌幅扩大','跌幅','跌破','失守','走低','回落','跳水','重挫','暴跌','大跌','下跌','下降','下挫','跌超','跌近','跌停',
    '下调','调低','降价','价格下调','出口税下调','限价下调','零售限价下调','成品油下调','售价下调','升水下调','低于预期','低于此前预期',
    '预计下降','预期下降','将降至','降至','低于','需求下调','需求下修','需求减少','需求增速放缓','需求预期下调',
    '供应恢复','供应增加','增产','累库','库存增加','库存上升','产量升至','产量增加',
    '地缘缓和','和谈','停火','溢价消退','风险溢价消退','紧张情绪缓和','和平谈判','冲突缓和','通航恢复','紧张预期降温',
    '承压','走弱','低迷','萎缩'
  ];
  const OIL_FUTURE_BEAR = /(?:预计|预期|展望|预测|料将|将|有望)[^。；，]{0,40}(?:降至|下降|下调|回落|走低|低于|减少|放缓|走弱|下跌)/;
  const OIL_FUTURE_BULL = /(?:预计|预期|展望|预测|料将|将|有望)[^。；，]{0,40}(?:升至|上涨|上调|走高|高于|增加|增长|走强)/;
  const OIL_SUPPLY_UP_BEAR = /(?:预计|预期)[^。；]{0,60}(?:产量|库存|供应|出口量)[^。；]{0,30}(?:增加|上升|升至|创纪录|高于)/;
  const OIL_PRICE_UP = /(?:原油|油价|期油|期货|结算价|布伦特|WTI|成品油|汽油|柴油|天然气|燃油)[^。；]{0,30}(?:上涨|走高|攀升|反弹|上扬|涨超|涨近|拉升|扩大涨幅|涨幅)/;
  const OIL_PRICE_DOWN = /(?:原油|油价|期油|期货|结算价|布伦特|WTI|成品油|汽油|柴油|天然气|燃油)[^。；]{0,30}(?:下跌|走低|回落|跳水|下挫|跌超|跌近|重挫|暴跌|大跌|跌幅)/;
  const OIL_BULL_CANCEL = /(?:缓解|抑制|未依赖|不依赖|减轻)[^。；]{0,20}油价上涨|油价上涨带来的压力|为缓解油价/;
  function isOilTheme(name) { return /石油|原油|成品油|油气|燃油|油价/.test(name || ''); }
  /** 只保留「最长命中」，避免『期货价格下跌』同时被『下跌』重复计票 */
  function _longestHits(t, words) {
    const h = words.filter(w => t.indexOf(w) >= 0);
    return h.filter(w => !h.some(o => o !== w && o.indexOf(w) >= 0));
  }
  function oilNewsSentiment(text) {
    const t = String(text || '');
    let b = _longestHits(t, OIL_BULL).length;
    let s = _longestHits(t, OIL_BEAR).length;
    if (OIL_FUTURE_BULL.test(t)) b += 2;
    if (OIL_FUTURE_BEAR.test(t)) s += 2;
    if (OIL_SUPPLY_UP_BEAR.test(t)) s += 2;
    if (OIL_PRICE_UP.test(t)) b += 2;
    if (OIL_PRICE_DOWN.test(t)) s += 2;
    if (OIL_BULL_CANCEL.test(t)) b = 0;
    if (b === 0 && s === 0) return 'neutral';
    if (s > b) return 'bear';
    if (b > s) return 'bull';
    return 'neutral';
  }
  /** 石油子类整体：按条数多数主导（与 computeCategorySentiment 相同阈值） */
  function oilSentiment(newsArr) {
    let b = 0, s = 0;
    for (const it of (newsArr || [])) {
      const v = oilNewsSentiment((it && it.text) || '');
      if (v === 'bull') b++; else if (v === 'bear') s++;
    }
    const total = b + s;
    if (total === 0) return 'neutral';
    if (s / total > 0.5) return 'bear';
    if (b / total > 0.5) return 'bull';
    return 'neutral';
  }

  /**
   * 20261111e：「军事战争 / 美债加息」两类有用户明确定义的特殊着色语义
   *   （红=战争升级 / 红=市场偏向加息），通用 AI 的「利好/利空」无法表达这种反直觉定义，
   *   故默认仍走各自的专用词典视角，避免把已确认的功能改坏。
   * 若希望「所有子类」一律以 AI 判断为准，调用 setAiSentiOverrideSpecial(true) 即可切换；
   * 未配置 AI（无标签）时无论开关如何都自动回退到原视角，功能不回退。
   */
  let aiSentiOverrideSpecial = false;
  function setAiSentiOverrideSpecial(v) { aiSentiOverrideSpecial = !!v; }
  function getAiSentiOverrideSpecial() { return aiSentiOverrideSpecial; }
  function aiSentiCovered(newsArr) {
    let n = 0;
    for (const it of (newsArr || [])) if (getEffectiveAiSenti((it && it.text) || '')) n++;
    return n;
  }

  function conceptSentiment(name, newsArr) {
    const nm = name || '';
    // 20261120d：加息主题（美联储加息/美债加息/降息/利率...）是用户明确定义的「方向视角」——
    //   加息信号多=该方向被强化=红，否则=绿，二值化不允许中性黑色。
    //   但 20261112d 的 AI 概念标签在此之上无条件 return，一旦 AI 标 neutral 就把加息新闻染黑，
    //   导致上一轮(20261120b)的加息二值化对「已配置 AI」的用户完全失效（实测：无标签=bull，标 neutral=neutral）。
    //   修复：加息主题跳过 AI 概念标签覆盖，始终用加息方向词典裁决，保证红/绿二值、杜绝黑色。
    //   其余主题（半导体/战争/石油...）仍保持 AI 标签最高优先级，语义不变。
    if (!isRateHikeTheme(nm)) {
      const aiConcept = getEffectiveAiConceptSenti(nm);
      if (aiConcept) return aiConcept;
    }
    // AI 全覆盖开关：所有子类统一走 AI 多数主导（军事战争 / 美债加息 也不例外）
    if (aiSentiOverrideSpecial && aiSentiCovered(newsArr) > 0) return computeCategorySentiment(newsArr);
    if (isWarTheme(nm)) {
      // 战争视角：升级(红) / 缓和(绿)
      let bull = 0, bear = 0;
      for (const it of (newsArr || [])) {
        const t = String((it && it.text) || '');
        for (let i = 0; i < WAR_ESC.length; i++) if (t.indexOf(WAR_ESC[i]) >= 0) bull++;
        for (let i = 0; i < WAR_DEESC.length; i++) if (t.indexOf(WAR_DEESC[i]) >= 0) bear++;
        for (let i = 0; i < SENT_BULL.length; i++) if (t.indexOf(SENT_BULL[i]) >= 0) bull++;
        for (let i = 0; i < WAR_BEAR_SAFE.length; i++) if (t.indexOf(WAR_BEAR_SAFE[i]) >= 0) bear++;
      }
      const total = bull + bear;
      if (total === 0) return 'neutral';
      if (bear / total > 0.5) return 'bear';
      if (bull / total > 0.5) return 'bull';
      return 'neutral';
    }
    if (isRateHikeTheme(nm)) {
      // 加息视角（20261120b 二值化）：用户口径「市场新闻加强子版块→红，否则→绿」。
      //   偏加息/紧缩信号占优 = 该方向被加强 → bull(红)；
      //   偏降息/宽松占优、或无加息信号、或多空平局 → bear(绿)，不再出现黑色中性。
      let bull = 0, bear = 0;
      for (const it of (newsArr || [])) {
        const c = rateHikeCounts(String((it && it.text) || ''));
        bull += c.bull; bear += c.bear;
      }
      return bull > bear ? 'bull' : 'bear';
    }
    // 20261112b：石油/原油类按「油价方向 + 未来供需预期」裁决，修掉通用财报词典把
    // 「上涨/上调/新高」当利好、却漏判「预计降价/需求下调/供应恢复」的系统性误判。
    // AI 已判断该批新闻时仍交给 computeCategorySentiment，保持「🤖 大模型」按钮语义。
    if (isOilTheme(nm) && aiSentiCovered(newsArr) === 0) return oilSentiment(newsArr);
    // 20261204a：其余概念统一用「子概念方向判定」——利好该子概念→红(bull)，利空→绿(bear)
    return computeCategorySentiment(newsArr, nm);
  }

  /**
   * 20261112d：同名子概念统一裁决。
   * 「题材归类 / 概念归类 / 行业归类」三套词表各自分桶，同一个名字（如 半导体）
   * 会对应三批不完全相同的新闻。旧逻辑对三批分别裁决 → 同一概念出现红/绿两种市场情绪。
   * 这里按名字把三批新闻合并去重（仍受设定时间窗硬约束），只裁决一次，
   * 三栏共用同一个 sentiment，计数仍各自保留（反映各维度不同的归类口径）。
   * @param rowsByMode { theme: rows, concept: rows, industry: rows }（briefStats 输出）
   * @returns { name: { sentiment, news, count } }
   */
  function unifiedConceptSentiments(rowsByMode, win) {
    const byName = Object.create(null);
    for (const mode in (rowsByMode || {})) {
      for (const r of (rowsByMode[mode] || [])) {
        if (!r || r.isOther || !r.name) continue;
        if (!byName[r.name]) byName[r.name] = [];
        for (const it of (r.news || [])) byName[r.name].push(it);
      }
    }
    const out = Object.create(null);
    for (const name in byName) {
      const seen = Object.create(null);
      const news = [];
      for (const it of byName[name]) {
        if (!it) continue;
        const k = aiSentiKey(String(it.text || '')) + '|' + String(it.time || '');
        if (seen[k]) continue;
        seen[k] = 1;
        if (itemInWin(it, win)) news.push(it);
      }
      out[name] = { sentiment: conceptSentiment(name, news), news: news, count: news.length };
    }
    return out;
  }


  /**
   * 20261116a：单条新闻的「多空方向」判定（供子概念多空事件统计弹窗使用）。
   * 与 conceptSentiment（整桶多数决）同一套视角体系，只是粒度到单条：
   *   ① 战争/军事主题：升级词(WAR_ESC)+通用利好 = bull；缓和词(WAR_DEESC)+通用利空(剔除误伤词) = bear；
   *   ② 美债主题：加息/鹰派词 = bull；降息/鸽派词 = bear（用户语义：偏加息=红）；
   *   ③ 石油主题：无 AI 标签时走油价方向视角（oilNewsSentiment）；
   *   ④ 其余：newsSentiment（AI 标签优先，回退通用 A 股多空词典）。
   * 特例视角中若关键词零命中，回退 AI 标签 / neutral。
   * @param {string} name 子概念名（决定用哪套视角）
   * @param {string} text 新闻文本
   * @returns {'bull'|'bear'|'neutral'}
   */
  function newsSentimentOf(name, text) {
    const nm = String(name || ''), t = String(text || '');
    const ai = getEffectiveAiSenti(t);
    const countHits = (words) => { let n = 0; for (let i = 0; i < words.length; i++) if (t.indexOf(words[i]) >= 0) n++; return n; };
    if (isWarTheme(nm)) {
      const bull = countHits(WAR_ESC) + countHits(SENT_BULL);
      const bear = countHits(WAR_DEESC) + countHits(WAR_BEAR_SAFE);
      if (bull === 0 && bear === 0) return ai || 'neutral';
      if (bear > bull) return 'bear';
      if (bull > bear) return 'bull';
      return ai || 'neutral';
    }
    if (isRateHikeTheme(nm)) {
      // 20261120b 二值化：与 conceptSentiment 同口径——加息信号占优=红，否则=绿（含零命中/平局）。
      const c = rateHikeCounts(t);
      return c.bull > c.bear ? 'bull' : 'bear';
    }
    if (isOilTheme(nm) && !ai) return oilNewsSentiment(t);
    // 20261204a：与 conceptSentiment 同口径——利好该子概念→红(bull)，利空→绿(bear)
    return conceptNewsDirection(nm, t);
  }

  /**
   * 剥掉快讯统一前缀（"格隆汇9月16日｜"、"今日头条9月16日｜"…）与残留的 HTML 标签。
   * 来源名可由用户在界面上改，所以这里不再写死「格隆汇」，改成通用的「来源名+月日｜」前缀。
   */
  function cleanBriefText(text) {
    return decodeEntities(String(text || ''))
      .replace(/^[\u4e00-\u9fa5A-Za-z0-9]{0,10}\s*\d{1,2}月\d{1,2}日\s*[｜|丨]\s*/, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** 通用词典命中：返回命中的键数组 */
  function _hitDict(text, dict) {
    const hits = [];
    for (const name in dict) {
      const aliases = dict[name];
      for (let i = 0; i < aliases.length; i++) {
        if (text.indexOf(aliases[i]) >= 0) { hits.push(name); break; }
      }
    }
    return hits;
  }

  /**
   * batch31：单条规则命中判断。规则有两种形态，向后兼容：
   *   ① 数组        —— 旧逻辑：命中任一关键词即算命中；
   *   ② {must, any} —— 组合逻辑：any 命中任一 → true；否则 must 的每一组都要各命中至少一个 → true。
   *                    用于「各省项目」这类需要「省市名 + 项目特征词」同时出现的口径。
   */
  function _hitRule(text, rule) {
    if (!rule) return false;
    if (Array.isArray(rule)) {
      for (let i = 0; i < rule.length; i++) { if (kwPos(text, rule[i]) >= 0) return true; }
      return false;
    }
    if (rule.any && rule.any.length) {
      for (let i = 0; i < rule.any.length; i++) { if (kwPos(text, rule.any[i]) >= 0) return true; }
    }
    if (rule.must && rule.must.length) {
      for (let g = 0; g < rule.must.length; g++) {
        const group = rule.must[g] || [];
        let ok = false;
        for (let i = 0; i < group.length; i++) { if (kwPos(text, group[i]) >= 0) { ok = true; break; } }
        if (!ok) return false;
      }
      return true;
    }
    return false;
  }

  /**
   * batch31：「各省项目」清单抽取。
   * 从已命中的快讯里归纳出「省份 / 项目事项 / 投资额 / 时间」，供界面上附带展示。
   * 不新增任何数据源——完全基于当日已抓取的快讯文本做本地归纳，因此不会有额外的网络请求。
   * @param {Array<{text:string,time?:string,url?:string}>} news
   * @returns {Array<{province:string,amount:string,title:string,time:string,url:string}>}
   */
  function briefProjectList(news) {
    const out = [];
    const list = news || [];
    for (const it of list) {
      const t = cleanBriefText(it && it.text);
      if (!t) continue;
      // 1) 省份：取文本里出现的第一个省级行政区名（能覆盖「广东省」「广东」「粤」之外的常见写法）
      let province = '';
      for (const p of PROVINCES) {
        if (t.indexOf(p) >= 0) { province = p; break; }
      }
      // 2) 投资额：优先取带「总投资/投资额/投资」前缀的金额，其次取文中最大的一笔金额
      let amount = '';
      const m1 = /(?:总投资|投资额|投资规模|计划投资|拟投资|年度投资)[^0-9]{0,8}(\d+(?:\.\d+)?)\s*(万亿|亿元|万元|亿|万)/.exec(t);
      if (m1) amount = m1[1] + m1[2];
      if (!amount) {
        const all = t.match(/(\d+(?:\.\d+)?)\s*(万亿|亿元|万元)/g) || [];
        if (all.length) {
          // 取数值最大的一笔，作为该条快讯的代表投资额
          let best = '', bestV = -1;
          for (const s of all) {
            const mm = /(\d+(?:\.\d+)?)\s*(万亿|亿元|万元)/.exec(s);
            if (!mm) continue;
            let v = parseFloat(mm[1]);
            if (mm[2] === '万亿') v *= 10000; else if (mm[2] === '万元') v /= 10000;
            if (v > bestV) { bestV = v; best = mm[1] + mm[2]; }
          }
          amount = best;
        }
      }
      // 3) 标题：剥掉来源前缀后截取前 46 字作为事项摘要
      const title = t.length > 46 ? t.slice(0, 46) + '…' : t;
      out.push({
        province: province || '未标注省份',
        amount: amount || '',
        title,
        time: String((it && it.time) || ''),
        url: String((it && it.url) || '')
      });
    }
    // 排序：先按省份（同一省聚在一起），再按投资额从大到小，最后是时间新的在前
    const unitVal = (s) => {
      const mm = /(\d+(?:\.\d+)?)\s*(万亿|亿元|万元)/.exec(s || '');
      if (!mm) return -1;
      let v = parseFloat(mm[1]);
      if (mm[2] === '万亿') v *= 10000; else if (mm[2] === '万元') v /= 10000;
      return v;
    };
    out.sort((a, b) => {
      const pa = a.province === '未标注省份' ? 1 : 0, pb = b.province === '未标注省份' ? 1 : 0;
      if (pa !== pb) return pa - pb;
      if (a.province !== b.province) return a.province.localeCompare(b.province, 'zh-Hans-CN');
      const d = unitVal(b.amount) - unitVal(a.amount);
      if (d !== 0) return d;
      return String(b.time).localeCompare(String(a.time));
    });
    return out;
  }

  /**
   * 格隆汇每日快讯分类统计：一层 13 项，每项带该类全部快讯明细。
   * @param {Array<{text:string,time?:string,url?:string,date?:string,stocks?:string[],subjects?:string[]}>} items
   * @returns {Array<{key,name,icon,color,count,pct,width,news:Array}>} 按 BRIEF_DIMENSIONS 顺序返回
   */
  // batch76：题材维度「部门优先」去重规则所需集合与函数
  // 17 个部委（不含「多部门」联合桶）；命中任一即视为「部门新闻」。
  var DEPT_INDIVIDUAL = ['t_国务院', 't_外交部', 't_国防部', 't_发改委', 't_科技部', 't_工信部', 't_教育部', 't_文旅部', 't_公安部', 't_国安部', 't_民政部', 't_司法部', 't_财政部', 't_资源部', 't_环境部', 't_建设部'];
  // batch78：「部门」总类判定词表——所有部门/监管/央行等发文主体名（16 部委 + 其他主要部门）。
  // 仅供 dedupeDeptTheme 独立判定「部门发文」（不受 scoreEntries 的相对阈值 REL_CUT 影响）；
  // 刻意不写入 BRIEF_KEYWORDS['t_部门']，否则会抬高这些部门词的文档频率(cnt)、压低 kwWeight，
  // 导致单一关键词的部委子类（如 财政部=["财政部"]）打分跌到 MIN_SCORE 之下而落兜底。
  var DEPT_ALL_WORDS = [
    '国务院','国常会','国务院常务会议','国务院办公厅','外交部','国防部','国家发展和改革委员会','发改委',
    '科技部','工业和信息化部','工信部','教育部','文化和旅游部','文旅部','公安部','国家安全部','国安部',
    '民政部','司法部','财政部','自然资源部','生态环境部','环境部','住房和城乡建设部','建设部','商务部',
    '农业农村部','人力资源和社会保障部','人社部','国家卫生健康委','卫健委','交通运输部','水利部','应急管理部',
    '审计署','国资委','国家税务总局','市场监管总局','中国人民银行','央行','国家金融监督管理总局','金融监管总局',
    '中国证监会','证监会','国家外汇管理局','外汇局','国家统计局','国家能源局','国家网信办','网信办',
    '中央纪委','国家监委'
  ];
  /**
   * 题材维度去重：一条新闻若涉及部门，以精确部门为准，仅归入部门桶，
   * 且多部门联合发文归并到「多部门」，保证该新闻在题材维度只出现一次（不重复分类）。
   * 关键：部门命中独立于 scoreEntries 的相对阈值（REL_CUT）重新判定——
   * 否则单关键词部门会被多关键词泛主题（如 社会热点 含「教育部/高校/就业」）
   * 在相对阈值下整条滤掉，导致部门新闻只落进泛主题。
   * batch78：新增「部门」总类——任一部门/监管/央行发文都额外归入 t_部门（与具体部委子类并存）。
   * @param {string[]} keys  该新闻原始命中的题材 key 列表（来自 scoreEntries）
   * @param {string} text    原始正文（cleanBriefText 之后），用于独立重判部门命中
   * @returns {string[]} 去重后的 key 列表
   */
  function dedupeDeptTheme(keys, text) {
    var t = text || '';
    // 独立重判各部门命中（不被 REL_CUT 影响）
    var deptHit = [];
    for (var i = 0; i < DEPT_INDIVIDUAL.length; i++) {
      var dk = DEPT_INDIVIDUAL[i];
      var kws = BRIEF_KEYWORDS[dk] || [];
      for (var j = 0; j < kws.length; j++) {
        if (t.indexOf(kws[j]) >= 0) { deptHit.push(dk); break; }
      }
    }
    // 多部门联合发文（2-9 个部门联合）：关键词或 ≥2 个部门同时出现
    var multiKw = BRIEF_KEYWORDS['t_多部门'] || [];
    var isMulti = false;
    for (var m = 0; m < multiKw.length; m++) {
      if (t.indexOf(multiKw[m]) >= 0) { isMulti = true; break; }
    }
    // 「部门」总类判定：命中任一部门/监管/央行词即视为部门发文（不受 REL_CUT 影响）
    var isDeptDoc = deptHit.length > 0 || isMulti;
    if (!isDeptDoc) {
      for (var dd = 0; dd < DEPT_ALL_WORDS.length; dd++) {
        if (t.indexOf(DEPT_ALL_WORDS[dd]) >= 0) { isDeptDoc = true; break; }
      }
    }
    var out;
    if (deptHit.length >= 2 || isMulti) out = ['t_多部门', 't_部门'];  // 联合发文 → 多部门 + 部门
    else if (deptHit.length === 1) out = keys.concat([deptHit[0], 't_部门']); // 单一部委 → 题材标签(含消费等政策主题) + 该部委 + 部门（与 isDeptDoc 保持一致，避免国家政策新闻漏进部委而漏掉题材）
    else if (isDeptDoc) out = keys.concat(['t_部门']);                 // 其他部门/监管 → 部门（保留原多标签）
    else out = keys;                                                   // 无部门命中 → 保持原多标签
    // 去重（保持顺序，避免部门被重复 push）
    var seen = Object.create(null), res = [];
    for (var x = 0; x < out.length; x++) { if (!seen[out[x]]) { seen[out[x]] = 1; res.push(out[x]); } }
    return res;
  }

  /**
   * 20261112b：子类新闻的「时间范围硬约束」。
   * 用户要求：所有子类里出现的新闻，发生时间必须落在设定的时间范围内，不得超出。
   * win = { startMs, endMs }（闭开区间）时：
   *   · 有逐条 time 且可解析 → 必须 inWindow；
   *   · 无 time / 解析失败 → 无法证明发生时间落在窗口内，一律排除（不再靠快照日期猜测）。
   * 不传 win 时保持原行为（按日视图、Node 工具、历史单测不受影响）。
   * 这一层是最终保险：无论上游数据来自快照、实时叠加还是缓存，子类明细/计数/着色
   * 都只会使用窗口内的新闻。
   */
  function itemInWin(it, win) {
    if (!win || !isFinite(win.startMs) || !isFinite(win.endMs)) return true;
    const t = parseBriefTime(it && it.time);
    return t != null && inWindow(t, win.startMs, win.endMs);
  }

  /* 20261228a：概念归类下「威胁银行金融安全」新闻互斥改判到「网络安全」子类。
   *   用户在概念归类要求：所有威胁银行/金融安全的事件（黑客入侵、网络攻击、数据泄露、
   *   勒索、漏洞、恶意代码，及针对银行业的网安威胁/防御/监管风险预警）归入 c_007 网络安全，
   *   不再计入 c_164 银行；单纯银行业务/行情/「安全资产」等仍留银行。
   *   仅在 briefStats 的 concept 维度生效，不动 theme/industry 维度与任何评分/排序/情绪口径。 */
  const BANK_CONCEPT_KEY = 'c_164';
  const CYBER_CONCEPT_KEY = 'c_007';
  const BANK_SEC_SUBJ = /银行|银行业|金融机构|金融系统|金融业|金融控股|支付系统|清算|存户|储户|信贷机构|养老金机构|内银股|数字银行|数码银行/;
  const BANK_SEC_ATTACK = /网络攻击|黑客|入侵|被[“"']?黑|遭[“"']?黑|数据泄露|信息泄露|资料泄露|资料外泄|勒索(?:病毒|软件)?|病毒|漏洞|恶意代码|后门|钓鱼|APT|零日|网络犯罪|未经授权转账|盗刷|系统被攻破|注入恶意|攻击事件|安全通报|护网|态势感知|防火墙/;
  const BANK_SEC_THR = /网络安全(?:威胁|风险|防御|预算|开支|人员|考虑|保护|事件|投入|措施)|网安(?:威胁|风险|防御|预算|开支)|资安(?:威胁|风险)|网络威胁|网络入侵|加强(?:系统)?防御|银行[^。；]{0,18}(?:网络攻击|网络入侵|网络安全)|(?:网络攻击|黑客攻击)[^。；]{0,18}(?:银行|金融)/;
  const BANK_SEC_EXCLUDE = /国家安全风险|国家安全顾问|金融安全底线|安全资产|避险资产|避险情绪|防御板块/;
  function isBankSecurityThreat(t) {
    const s = String(t || '');
    if (!s || !BANK_SEC_SUBJ.test(s) || BANK_SEC_EXCLUDE.test(s)) return false;
    return BANK_SEC_ATTACK.test(s) || BANK_SEC_THR.test(s);
  }

  function briefStats(items, mode, win) {
    const m = (function () {
      for (const x of BRIEF_MODES) { if (x.key === mode) return x; }
      return BRIEF_MODES[0];
    })();
    const dims = m.dims;
    const dict = m.dict;
    const list = (items || []).filter(it => it && it.text && itemInWin(it, win));
    const base = list.length;
    // batch56：一次打分、统一裁决（旧逻辑是「命中任一关键词即归入」，会把「主流平台」这类
    // 顺带出现的泛词当成主题，导致算力研报被归到「互联网电商」）。
    const dimKeys = dims.map(d => d.key);
    const nameOfKey = Object.create(null);
    dims.forEach(d => { nameOfKey[d.key] = d.name; });
    const bucket = Object.create(null);
    dimKeys.forEach(k => { bucket[k] = []; });
    // batch71：兜底桶——没有任何具体子类命中的新闻归入「其他」，保证 100% 覆盖
    // （用户要求：时间段内全部新闻都参与分类；泛词仅命中仍被第⑤闸门丢弃，故落兜底类，不会误入具体类）。
    bucket[BRIEF_OTHER_KEY] = [];
    for (const it of list) {
      const t = cleanBriefText(it.text);
      if (!t) { bucket[BRIEF_OTHER_KEY].push(it); continue; }   // 无正文 → 兜底
      // 20261108g：指数/大盘行情不是「行业」。命中强指数特征的新闻在行业维度独占
      // 「指数指标」，不再因正文顺带提到「半导体 / 芯片」而落进「电子」等行业子类；
      // 同时把原本掉进「其他行业」的境外指数新闻（台湾加权 / DAX / 纳斯达克100…）收拢进来。
      if (mode === 'industry' && bucket[INDEX_METRIC_KEY.industry] && isIndexMetricNews(t)) {
        bucket[INDEX_METRIC_KEY.industry].push(it);
        continue;
      }
      const rows = scoreEntries(t, dict, dimKeys, k => nameOfKey[k]);
      // batch78：题材维度「部门优先」——部门/监管/央行发文统一归入「部门」总类（与具体部委并存）。
      // 部门判定独立于 scoreEntries 的相对阈值（REL_CUT），故即使无其他子类命中（rows 为空，如"商务部发布…"）
      // 也要先跑 dedupeDeptTheme，保证「所有部门发文」都进入部门，而不是掉进兜底。
      if (mode === 'theme') {
        const dkeys = dedupeDeptTheme(rows.map(r => r.key), t);
        if (dkeys.length) { for (const k of dkeys) { if (bucket[k]) bucket[k].push(it); } continue; }
        if (rows.length === 0) { bucket[BRIEF_OTHER_KEY].push(it); continue; }  // 无部门、无子类 → 兜底
        for (const k of rows.map(r => r.key)) { if (bucket[k]) bucket[k].push(it); }
        continue;
      }
      // 20261228a：概念归类下「威胁银行金融安全」的新闻互斥改判到「网络安全」子类
      // （从 c_164 银行移除、确保归入 c_007 网络安全；其余命中子类与个股概念照常保留，但个股概念不得再把银行加回）
      if (mode === 'concept' && isBankSecurityThreat(t)) {
        const skeys = rows.map(r => r.key).filter(k => k !== BANK_CONCEPT_KEY);
        if (skeys.indexOf(CYBER_CONCEPT_KEY) < 0) skeys.push(CYBER_CONCEPT_KEY);
        const sk = stockConceptKeys(t, it.stocks);
        for (const k of sk) { if (k !== BANK_CONCEPT_KEY && skeys.indexOf(k) < 0) skeys.push(k); }
        for (const k of skeys) { if (bucket[k]) bucket[k].push(it); }
        continue;
      }
      if (rows.length === 0) { bucket[BRIEF_OTHER_KEY].push(it); continue; }  // 无具体子类 → 兜底
      const keys = rows.map(r => r.key);
      // batch-news-stock：概念维度下，涉及具体个股的新闻额外归入该股所属概念
      if (mode === 'concept') {
        const sk = stockConceptKeys(t, it.stocks);
        for (const k of sk) { if (keys.indexOf(k) < 0) keys.push(k); }
      }
      for (const k of keys) { if (bucket[k]) bucket[k].push(it); }
    }
    const raw = dims.map(dim => {
      const news = bucket[dim.key] || [];
      // 时间新的在前（快讯本身就是时间倒序，这里再兜一次底）
      news.sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')));
      const row = { key: dim.key, name: dim.name, icon: dim.icon, color: dim.color, count: news.length, news };
      // batch-sentiment-v2：利好(bull)→红 / 利空(bear)→绿（概念/行业/题材归类新闻数着色用；战争主题走战争视角）
      row.sentiment = conceptSentiment(dim.name, news);
      // batch31：标了 projectList 的维度（各省项目）额外产出可展开的项目清单
      if (dim.projectList) row.projects = briefProjectList(news);
      return row;
    });
    // 兜底行：名称为「其他题材 / 其他概念 / 其他行业」，始终参与统计
    const otherName = (m.name || '').indexOf('行业') >= 0 ? '其他行业'
                    : (m.name || '').indexOf('概念') >= 0 ? '其他概念'
                    : '其他题材';
    raw.push({
      key: BRIEF_OTHER_KEY, name: otherName, icon: '📋', color: '#94a3b8',
      count: bucket[BRIEF_OTHER_KEY].length, news: bucket[BRIEF_OTHER_KEY], isOther: true,
      sentiment: computeCategorySentiment(bucket[BRIEF_OTHER_KEY])
    });
    // 自动按归类条数（比例）从大到小排序，便于一眼看到占比最高的分类
    // batch48：过滤掉「该时间窗口内 0 条命中」的分类，避免 150+ 维度铺满空行。
    // 主题/概念/行业三套维度统一只展示有新闻命中的类别，便于一眼看到重点。
    // batch71：兜底类恒置底（count 最大也不喧宾夺主）。
    const nonEmpty = raw.filter(d => d.count > 0);
    nonEmpty.sort((a, b) => {
      if (a.key === BRIEF_OTHER_KEY) return 1;
      if (b.key === BRIEF_OTHER_KEY) return -1;
      return b.count - a.count;
    });
    const max = nonEmpty.reduce((m, d) => Math.max(m, d.count), 1);
    nonEmpty.forEach(d => {
      d.pct = base ? Math.round((d.count / base) * 100) : 0;
      d.width = Math.max(4, Math.round((d.count / max) * 100));
    });
    return nonEmpty;
  }

  /* ================= 统计时间窗口（batch16） =================
   * 需求：跨站重合榜 / 主题分类统计 / 格隆汇每日快讯 三个板块的时间口径统一，
   * 并且「一天」的分界不是 24:00，而是每天 15:00（A股收盘后换日）。
   * 于是默认窗口 = 昨天 15:00 → 今天 15:00，用户可自行改成任意区间。
   */

  /** 一天的分界时点（小时）。15 表示「当天 15:00 之后算第二天」 */
  var WIN_CUTOFF_HOUR = 15;

  /** 是否 A 股交易日（周一~周五；跳过周六日。注：法定节假日未纳入，按周末近似） */
  function isTradingDay(d) {
    var day = d.getDay();
    return day !== 0 && day !== 6;   // 0=周日 6=周六
  }
  /** 按交易日历平移 delta 个交易日（delta>0 向未来，<0 向过去），返回该交易日 0 点的 Date */
  function shiftTradingDay(d, delta) {
    var cur = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var step = delta > 0 ? 1 : -1;
    var left = Math.abs(delta);
    while (left > 0) {
      cur.setDate(cur.getDate() + step);
      if (isTradingDay(cur)) left--;
    }
    return cur;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /** Date → 'YYYY-MM-DDTHH:mm'，可直接喂给 <input type="datetime-local"> */
  function toLocalInputValue(d) {
    return fmtLocalDate(d) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /** 'YYYY-MM-DDTHH:mm' → Date（按本地时间解析；非法返回 null） */
  function fromLocalInputValue(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(s || '').trim());
    if (!m) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, 0);
    return isNaN(d.getTime()) ? null : d;
  }

  /**
   * 本次闭市时间：now 所在交易日尚未收盘（<15:00）→ 今日 15:00；
   * 已过今日 15:00 → 下一交易日 15:00（跳过周末）。返回 Date。
   * batch73：原「默认现在」改为「本次闭市」（股票收盘口径）。
   */
  function defaultWindowEnd(now) {
    var n = now ? new Date(now.getTime()) : new Date();
    var close = new Date(n.getFullYear(), n.getMonth(), n.getDate(), WIN_CUTOFF_HOUR, 0, 0, 0);
    if (n.getTime() < close.getTime()) return close;            // 今天还没收盘 → 本次闭市=今日15:00
    var nd = shiftTradingDay(close, 1);                           // 已过 → 下一交易日15:00
    return new Date(nd.getFullYear(), nd.getMonth(), nd.getDate(), WIN_CUTOFF_HOUR, 0, 0, 0);
  }

  /**
   * 上次闭市时间：本次闭市前一个交易日的 15:00（跳过周末）。
   * 例：now=周一 9/28 13:16 → 本次闭市=9/28 15:00，上次闭市=9/25 15:00。
   * batch73：原「昨天 15:00」改为「上次闭市」（股票收盘口径）。
   */
  function defaultWindowStart(now) {
    var ec = defaultWindowEnd(now);
    var prevDay = shiftTradingDay(new Date(ec.getFullYear(), ec.getMonth(), ec.getDate()), -1);
    return new Date(prevDay.getFullYear(), prevDay.getMonth(), prevDay.getDate(), WIN_CUTOFF_HOUR, 0, 0, 0);
  }

  /**
   * 上次对比周期（「昨」）：上次闭市前一个交易日的 15:00 → 上次闭市 15:00。
   * 例：now=周一 9/28 13:16 → 本次闭市=9/28 15:00、上次闭市=9/25 15:00，
   *     上次对比周期 = 9/24 15:00 → 9/25 15:00（即上次闭市前的那一交易日）。
   * batch73：用于每日快讯「昨」排名对比窗口，默认且可手动调整。
   */
  function defaultPrevSessionWindow(now) {
    var lastClose = defaultWindowStart(now);
    var prevDay = shiftTradingDay(new Date(lastClose.getFullYear(), lastClose.getMonth(), lastClose.getDate()), -1);
    var start = new Date(prevDay.getFullYear(), prevDay.getMonth(), prevDay.getDate(), WIN_CUTOFF_HOUR, 0, 0, 0);
    return { start: start, end: lastClose };
  }

  /**
   * 快速跳到「上一个完整统计日」：以 15:00 为界。
   * 若现在还没到今天 15:00，上一个完整日 = [前天15:00, 昨天15:00)；
   * 若已过今天 15:00，则 = [昨天15:00, 今天15:00)。
   */
  function lastClosedWindow(now) {
    var n = now ? new Date(now.getTime()) : new Date();
    var end = new Date(n.getFullYear(), n.getMonth(), n.getDate(), WIN_CUTOFF_HOUR, 0, 0, 0);
    if (n.getTime() < end.getTime()) end.setDate(end.getDate() - 1);
    var start = new Date(end.getTime());
    start.setDate(start.getDate() - 1);
    return { start: start, end: end };
  }

  /** 时间戳 → 'YYYY年M月D日 HH:mm'（展示用，与需求里的格式一致） */
  function fmtWindowCN(ts) {
    var d = new Date(Number(ts));
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /** 闭开区间判断：[start, end) */
  function inWindow(ts, startMs, endMs) {
    var t = Number(ts);
    if (!isFinite(t)) return false;
    return t >= Number(startMs) && t < Number(endMs);
  }

  /**
   * 解析快讯的时间字段。briefs 里是 'YYYY-MM-DD HH:mm'（北京时间）。
   * 统一按「本地时间」解析 —— 与窗口输入的口径保持一致。
   */
  function parseBriefTime(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(s || '').trim());
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, 0).getTime();
  }

  /**
   * 统计窗口覆盖到哪些快照日期（自然日）。
   * 快照每天一份、且历史快照没有逐条时间戳，只能按「日」粒度纳入，
   * 所以这里把与窗口有交集的自然日全部返回，由调用方再按条级时间戳精筛。
   */
  function windowSnapshotDates(startMs, endMs) {
    var out = [];
    var s = new Date(Number(startMs)), e = new Date(Number(endMs));
    if (isNaN(s.getTime()) || isNaN(e.getTime())) return out;
    var cur = new Date(s.getFullYear(), s.getMonth(), s.getDate());
    var last = new Date(e.getFullYear(), e.getMonth(), e.getDate());
    var guard = 0;
    while (cur.getTime() <= last.getTime() && guard++ < 400) {
      out.push(fmtLocalDate(cur));
      cur.setDate(cur.getDate() + 1);
    }
    return out;
  }

  global.HotTopics = {
    CATEGORIES, CATEGORY_COLORS, CATEGORY_KEYWORDS,
    CATEGORY_ALIASES, normalizeCategory,
    SOURCE_ORDER, SOURCE_BY_KEY, SOURCE_TIMED,
    classify, normalizeTitle, bigrams, jaccard, signalTokens, isSameTopic,
    clusterItems, clusterItemsGen, siteCategoryStats, siteThemeStats,
    THEME_DIMENSIONS, THEME_KEYWORDS, themeStats,
    BRIEF_DIMENSIONS, BRIEF_KEYWORDS, briefStats, cleanBriefText, isBankSecurityThreat,
    BRIEF_CONCEPT_DIMS, BRIEF_CONCEPT_KEYWORDS,
    BRIEF_INDUSTRY_DIMS, BRIEF_INDUSTRY_KEYWORDS,
    BRIEF_MODES, BRIEF_OTHER_KEY,
    // batch-senti：多空着色——利好(bull)→红 / 利空(bear)→绿（新闻数量数字同源逻辑）
    computeCategorySentiment, newsSentiment, sentiClass, conceptSentiment,
    // 20261204a：子概念方向判定规则（利好→红 / 利空→绿，分句主体归属）
    conceptNewsDirection, dirSplitClauses, dirConceptAliases,
    // 20261116a：单条新闻多空判定（子概念多空事件统计弹窗用；战争/美债加息/石油走各自视角）
    newsSentimentOf,
    // 20261112d：同名子概念统一裁决 + 概念级 AI 标签
    unifiedConceptSentiments,
    setAiConceptWindow, getAiConceptWindow, aiConceptKey,
    getEffectiveAiConceptSenti, setAiConceptBatch, clearAiConcept,
    aiConceptCount, exportAiConcept, importAiConcept,
    // 20261112b：油价方向视角 + 子类新闻时间窗硬约束
    isOilTheme, oilNewsSentiment, oilSentiment, itemInWin,
    // 20261111e：AI 情绪标签缓存（批量 AI 判断 → 所有子类多数主导着色）
    getAiSenti, setAiSentiBatch, clearAiSenti, aiSentiCount,
    exportAiSenti, importAiSenti, aiSentiKey, aiSentiCovered,
    setAiSentiOverrideSpecial, getAiSentiOverrideSpecial,
    // 20261111g：着色判据模式（纯本地 / 大模型），所有情绪入口共用
    setSentimentMode, getSentimentMode,
    // batch31：各省项目（省市词表 / 项目特征词 / 组合命中规则 / 项目清单抽取）
    PROVINCES, PROJECT_WORDS, _hitRule, briefProjectList,
    // batch56：严格分类引擎（供单测直接断言打分/主体判定）
    STRICT_CFG, ENTITY_MAP, extractSubject, kwSpecificity, dictIndex, kwWeight, scoreEntries,
    decodeEntities, isJunkTitle, cleanTitle,
    fmtLocalDate, todayStr, snapshotCandidates,
    /* 统计时间窗口（15:00 换日口径） */
    WIN_CUTOFF_HOUR,
    toLocalInputValue, fromLocalInputValue,
    defaultWindowStart, defaultWindowEnd, lastClosedWindow, defaultPrevSessionWindow,
    isTradingDay, shiftTradingDay,
    fmtWindowCN, inWindow, parseBriefTime, windowSnapshotDates
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.HotTopics;
})(typeof window !== 'undefined' ? window : globalThis);
