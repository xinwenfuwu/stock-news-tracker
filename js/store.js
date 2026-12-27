/**
 * 数据存储层 - 基于 localStorage 的持久化
 * 管理新闻、股票池、每日数据、设置
 */
const Store = {
  // ===== 存储隔离：一个账号一份数据 =====
  // 早期只用一个键，同一浏览器上所有账号共用同一份数据 —— 换账号等于换了个门牌，
  // 数据还是同一批（管理员的新闻/股票池会出现在普通用户眼前）。
  // 现在改成「一个账号一个键」：`stock-news-tracker-v1::<username>`。
  // BASE_KEY 保留为「升级前的共享数据」，只允许管理员接管一次，之后可由管理员手动清理。
  STORAGE_KEY: 'stock-news-tracker-v1',    // 当前账号实际使用的键（init 时解析，见 resolveKey）
  BASE_KEY: 'stock-news-tracker-v1',
  ACCOUNT_SEP: '::',
  LEGACY_OWNER_KEY: 'snt-store-owner-v1',  // 记录旧共享数据被哪个账号接管
  account: '',                             // 当前登录账号（统一小写）
  legacyClaimed: false,                    // 本次登录是否刚完成了旧数据接管
  migratedHoldings: 0,                     // 本次登录从旧共享数据里搬过来的「本账号持仓」条数

  DEFAULT_CATEGORIES: [
    '主线实体', '个股实体', '主线概念', '个股概念', '利空概念',
    '行业动态', '政策利好', '政策利空', '业绩预告', '业绩快报',
    '重组并购', '增持回购', '减持解禁', '监管处罚', '海外市场'
  ],

  // 默认数据结构
  _default() {
    return {
      news: [],
      stockPools: [],
      sectorPools: [],        // 概念/行业选股板块：[{id, name, bk, type, date, stocks: [...]}]
      quantScores: [],        // 量化板块打分记录：[{id, board:'post'|'intraday', date, s1..s4, b1..b4, total, level, createdAt, updatedAt}]
      quantPredictions: [],   // 盘前预测记录：[{id, board, targetDate(预测对象日), basisDate(预测时数据日), s1..s4, total, level, basis:[], createdAt}]
      quantAiPredictions: [], // AI 研判预测记录：[{id, at(预测时间), model, concepts:[], industries:[], stocks:[{code,name}], summary, createdAt}]
      quantAiTableRecords: [], // 量化预测明细表（DeepSeek 按跟踪项量化）：[{id, at, board, industries:[2], concept1:{name,stocks:[3]}, concept2:{name,stocks:[3]}, topStocks:[3], createdAt}]
      // 20261117f 量化板块「产业投资」：上市公司工厂/产能投放进度跟踪。
      //   空数组 = 使用内置基准库（js/app.js 的 IND_SEED_RAW）；一旦在页面内新增/编辑/删除，
      //   就把整份清单落到这里，此后以本地为准（随云同步）；「恢复内置样例」置空即回到基准库。
      indProjects: [],
      // 20261117j：各省发改委投资大项目清单（右侧面板）。空数组 = 使用内置基准库 FGW_SEED_RAW；
      //   在页面内新增/编辑/删除后整份落到此处，随云同步；「恢复内置清单」置空即回到基准库。
      fgwProjects: [],
      // 20261117e/g 用户页「合肥模式」：按目标交易日存盘前报告 / 收盘复盘 / 预测逻辑版本
      //   hfeiReports : { 'YYYY-MM-DD': rec }  （最多 20 份，见 app.js 的生成逻辑）
      //   hfeiReviews : { 'YYYY-MM-DD': rv }   （复盘：板块与标的的当日实际涨跌、命中率、AI 归因）
      //   hfeiStrategy: { version, updatedAt, weights:{cn,us,world,breaking,future,people}, lessons:[], log:[] }
      hfeiReports: {},
      hfeiReviews: {},
      hfeiStrategy: null,
      // 20261124g：今日收盘复盘（按实际复盘日存）+ 每日迭代后的新报告（不覆盖原报告）
      //   hfeiDailyReviews : { 'YYYY-MM-DD': { date, at, boards..., stocks..., logic..., ai... } }
      //   hfeiIterReports  : { 'YYYY-MM-DD': [ {id, baseDate, version, ai, ...}, ... ] }  同一目标日可有多版迭代
      //   hfeiIterSettings : { auto: true, lastRunDate: '' }
      hfeiDailyReviews: {},
      hfeiIterReports: {},
      hfeiIterSettings: { auto: true, lastRunDate: '' },
      favorites: [],          // 收藏股票：[{code, name, favDate, note}]
      // 20261201a：新闻收藏（「新闻追踪 → 每日快讯 → 收藏」板块）
      //   [{id, key, newsDate, concept, dim, text, url, time, note, favDate}]
      newsFavorites: [],
      catMeta: {},             // 子类标注：{ "概念归类::人工智能": { color:'#ff0000', note:'重点' }, ... }（概念/行业归类行右侧颜色与备注）
      holdings: {},            // 用户持仓：{ [username]: [{id, code, name, entryDate, entryPrice, currentPrice, shares, direction, fee, note, createdAt, updatedAt}] }
      tradeLogic: {},          // 交易逻辑记录表：{ [username]: [{id, date(锁定), marketEnv:[], goodSectors:[], goodStocks:[], turnEnv:[], turnSectors:[], turnStocks:[], createdAt, updatedAt}] }
      holdingColWidths: {},    // 持仓页：各列宽度(px)，按列位置索引
      financePush: { url: '', locked: false }, // 财经推送：右侧嵌入的财经网址（锁定后持久化）
      filterColWidths: {},      // 筛选板块：各列宽度(px)，按列位置索引（0,1,2...）
      sectorColWidths: {},      // 概念板块详情弹窗：各列宽度(px)，按列位置索引（0,1,2...）
      dailyData: {},          // { "2024-07-08": { stocks: [...] } }
      hotTopicSnapshots: {},  // 火热话题每日快照 { "YYYY-MM-DD": { date, generatedAt, sources:[...] } }
      hotBoards: [],          // 缓存最近一次热门板块
      hotStocks: [],          // 缓存最近一次热门股票
      preMarketBoards: [],    // 缓存最近一次盘前热点板块
      amplitudeBoards: [],    // 缓存最近一次振幅板块
      thsHotStocks: [],       // 20261006h：同花顺热度榜
      emHotStocks: [],        // 20261006h：东方财富人气榜
      inflRegion: 'world',    // 影响力事件：当前选中的区域子版块（'cn'中国 | 'us'美国 | 'world'全世界）
      inflSortBy: 'investors',// 影响力事件：排序口径（'investors'按影响股民数 | 'people'按影响人数）
      inflInfoHidden: false,  // 影响力事件：口径说明是否已隐藏（20261108b，按钮在说明文字左侧）
      inflNatImpAi: {},       // 20261215c：重要程度（对全国）大模型判断缓存，按事件 id 键，随 Store 落盘/云同步
      inflShockAi: {},        // 20261221a：冲击度（根本性动摇）大模型深层判断缓存，按事件 id 键，随 Store 落盘/云同步
      inflImpactAi: {},       // 20261202c：影响对象/天数大模型判断缓存（补显式默认值，兼容旧存档）
      // 20261110c：新闻范围（近 N 日）拆成两个独立设置，两个面板互不影响。
      //   inflRangeDays   = 影响力事件面板的近 N 日（null=不选，用默认 10 日窗口）
      //   futureRangeDays = 未来事件面板的近 N 日（null=不选，突发/人物不限范围）
      inflRangeDays: null,
      futureRangeDays: null,
      // 旧版（20261110b）是单一共享值 newsRangeDays；保留字段仅用于一次性迁移，迁移后不再读写
      newsRangeDays: null,
      newsRangeMigrated: false,
      futureRegion: 'breaking', // 未来事件：当前选中的子版块（'breaking'突发 | 'future'未来）（20261108j）
      futureSortBy: 'investors', // 未来事件：排序口径（'investors'按影响股民数 | 'people'按影响人数 | 'date'按日期，20261109a）
      futureAutoRefresh: true,   // 未来事件·突发：是否开启自动刷新（20261109a）
      futureRefreshMs: 600000,   // 未来事件·突发：自动刷新间隔（600000=10分钟 | 3600000=1小时，20261109a）
      futureSeenIds: [],         // 未来事件·突发：已展示过的事件 id（用于「新事件红色标识」，20261109a）
      futureScope: 'all',        // 未来事件·未来：覆盖范围筛选（'all'全部 | 'cn'中国 | 'us'美国 | 'world'全球，20261109e）
      thsSectorTab: 'industry', // 同花顺热门板块：当前选中的 Tab（'industry' 行业 | 'concept' 概念，20261108c）
      lianbanTab: 'days10',     // 连板股票：当前选中的口径 Tab（'days10' 近10日涨停次数 | 'streak' 只算连续涨停板，20261108d）
      settings: {
        categories: [...this.DEFAULT_CATEGORIES],
        proxyUrl: '',            // Cloudflare Worker 代理地址，用于一键抓取新闻
        // AI 解读（可选）：OpenAI 兼容接口。浏览器直连会被 CORS 拦截，
        // 推荐填「AI 代理地址」（Cloudflare Worker）由服务端转发并隐藏 Key。
        aiEndpoint: '',          // 官方 chat/completions 地址，如 https://open.bigmodel.cn/api/paas/v4/chat/completions
        aiKey: '',               // 用户自己的 LLM API Key（仅存本地 localStorage；用代理且 Worker 已存 Secret 时可留空）
        aiModel: '',             // 模型名，如 glm-4-flash
        aiProxy: '',             // 可选：AI 代理 Worker 地址（Cloudflare），填后所有 AI 调用走它，解决 CORS 并隐藏 Key
        sentimentMode: 'ai',     // 20261111g：子类红绿着色判据 'ai'(大模型多数主导) | 'local'(关键词词典+战争/美债加息特例)
        doubaoKey: ''            // 用户自己的火山引擎「联网搜索」API Key（仅存本地 localStorage，不传服务器；填入后豆包榜走各自账户 500 次/月免费额度）
      }
    };
  },

  data: null,

  /** 账号 → 该账号专属的存储键。未登录（理论上不会发生）时退回共享键 */
  _keyFor(username) {
    const u = String(username || '').trim().toLowerCase();
    return u ? this.BASE_KEY + this.ACCOUNT_SEP + u : this.BASE_KEY;
  },

  _rawGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  },

  _rawSet(key, val) {
    try {
      localStorage.setItem(key, val);
      return true;
    } catch (e) {
      console.error('保存失败（可能超出存储上限）', e);
      return false;
    }
  },

  /**
   * 解析当前账号应该使用哪个存储键。
   * 升级前的数据全堆在 BASE_KEY 里（当时所有账号共用一份），那份数据属于「这台设备原来的主人」，
   * 所以只允许**管理员**接管，并且只接管一次；普通账号一律从空数据开始，
   * 这样即便在同一台电脑、同一个浏览器上，账号之间也互不可见。
   */
  resolveKey(username, role) {
    const mine = this._keyFor(username);
    if (!username) return mine;
    if (this._rawGet(mine) !== null) return mine;      // 本账号已有自己的数据
    const legacy = this._rawGet(this.BASE_KEY);
    if (legacy === null) return mine;                  // 没有旧数据可接管
    if (role === 'admin' && !this._rawGet(this.LEGACY_OWNER_KEY)) {
      if (this._rawSet(mine, legacy)) {
        this._rawSet(this.LEGACY_OWNER_KEY, String(username).trim().toLowerCase());
        this.legacyClaimed = true;
      }
    }
    return mine;
  },

  /** 「升级前的共享数据」现状（供「本地数据」面板展示与清理） */
  legacyInfo() {
    const raw = this._rawGet(this.BASE_KEY);
    return {
      key: this.BASE_KEY,
      exists: raw !== null,
      size: raw ? raw.length : 0,
      owner: this._rawGet(this.LEGACY_OWNER_KEY) || '',
      isCurrent: this.STORAGE_KEY === this.BASE_KEY
    };
  },

  /** 删除升级前的共享数据。当前账号正使用它时拒绝执行（防止把自己正在用的数据删掉） */
  clearLegacy() {
    if (this.STORAGE_KEY === this.BASE_KEY) return false;
    try {
      localStorage.removeItem(this.BASE_KEY);
      localStorage.removeItem(this.LEGACY_OWNER_KEY);
      return true;
    } catch (e) { return false; }
  },

  /**
   * 从「升级前的共享数据」里，把**本账号自己的持仓**搬到新命名空间。
   * 旧版本里所有业务数据都是共用的，只有 holdings 是按用户名分开存的（D.holdings[username]），
   * 所以那部分确实属于这个账号自己 —— 不搬的话，普通账号升级后会凭空少掉自己的持仓。
   * 其余字段一概不碰（那些属于设备原来的主人/管理员）。
   * @returns {number} 实际搬过来的持仓条数
   */
  adoptLegacyHoldings() {
    let n = 0;
    try {
      const raw = this._rawGet(this.BASE_KEY);
      if (!raw) return 0;
      const legacy = JSON.parse(raw);
      const all = (legacy && legacy.holdings) || {};
      // 旧数据里的用户名大小写不一定和现在的账号一致，忽略大小写匹配
      const key = Object.keys(all).find(k => String(k).toLowerCase() === this.account);
      const list = key ? all[key] : null;
      if (Array.isArray(list) && list.length) {
        this.data.holdings = this.data.holdings || {};
        this.data.holdings[this.account] = list;
        n = list.length;
        this.saveNow();
      }
    } catch (e) { /* 旧数据坏了就安静跳过，不影响登录 */ }
    return n;
  },

  /** 20261226f（方案A）：dailyData 独立键名。大体积「每日行情数据」从主 Store.data 剥离，
   *  避免深响应式遍历 + 每次全量 JSON.stringify 把主线程占满 → 顶部导航点击排队/假死。
   *  对外 D.dailyData 通过 enumerable:false 访问器保持完全等价（读写/模板响应式不变）。 */
  dailyDataKey() { return this.STORAGE_KEY + '::dailyData'; },

  /** 在 this.data 上安装 dailyData 访问器（enumerable:false）：
   *  deep watch 的 traverse 与 JSON.stringify 只遍历可枚举键，故完全跳过 dailyData；
   *  但 D.dailyData 的读写、Object.keys/assign、模板响应式全部照常指向独立响应式对象。 */
  _attachDailyDataAccessor(Vue) {
    const store = this;
    Object.defineProperty(this.data, 'dailyData', {
      enumerable: false,
      configurable: true,
      get() { return store._dailyData; },
      set(v) {
        const next = (v && typeof v === 'object') ? v : {};
        // 保持同一响应式引用，避免模板/闭包持有的 D.dailyData 引用失效
        Object.keys(store._dailyData).forEach(k => { delete store._dailyData[k]; });
        Object.assign(store._dailyData, next);
        store._saveDailyData();
      }
    });
  },

  /** 独立键即时落盘（dailyData 变更不触发主 data 的 deep watch，需显式落盘） */
  _saveDailyData() {
    try {
      localStorage.setItem(this.dailyDataKey(), JSON.stringify(this._dailyData));
    } catch (e) { console.error('每日行情数据保存失败（可能超出存储上限）', e); }
  },

  /** 初始化（需传入 Vue 以建立响应式；account = { username, role }） */
  init(Vue, account) {
    const username = (account && account.username) || '';
    const role = (account && account.role) || '';
    this.account = String(username).trim().toLowerCase();
    this.STORAGE_KEY = this.resolveKey(username, role);   // 每个账号读自己的那份
    let saved = null;
    try {
      const raw = localStorage.getItem(this.STORAGE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch (e) {
      console.warn('数据解析失败，使用默认数据', e);
    }
    // 20261226f（方案A）：从主存档剥离 dailyData，优先取独立键，旧档自动迁移一次
    let dailyInit = {};
    let migratedFromLegacy = false;
    try {
      const rawDaily = localStorage.getItem(this.dailyDataKey());
      if (rawDaily) dailyInit = JSON.parse(rawDaily) || {};
    } catch (e) { /* 独立键损坏则回退旧档 */ }
    if (saved && saved.dailyData && typeof saved.dailyData === 'object') {
      // 旧账号主存档里还带着 dailyData：搬到独立键（独立键已有数据时以独立键为准，避免覆盖更新的数据）
      const legacyDaily = saved.dailyData;
      delete saved.dailyData;
      if (!dailyInit || !Object.keys(dailyInit).length) { dailyInit = legacyDaily; migratedFromLegacy = true; }
      try { localStorage.setItem(this.STORAGE_KEY, JSON.stringify(saved)); } catch (e) {}
    }
    const defaults = this._default();
    // 合并已存数据与默认结构（dailyData 不进入主响应式对象）
    delete defaults.dailyData;
    this.data = Vue.reactive(Object.assign(defaults, saved || {}));
    this._dailyData = Vue.reactive(dailyInit && typeof dailyInit === 'object' ? dailyInit : {});
    this._attachDailyDataAccessor(Vue);
    // 旧档迁移后立即落盘独立键，避免 300ms 防抖窗口内刷新导致旧档已从主键删除、独立键尚未写入而丢数据
    if (migratedFromLegacy) this._saveDailyData();
    if (!this.data.settings || !this.data.settings.categories) {
      this.data.settings = { categories: [...this.DEFAULT_CATEGORIES], proxyUrl: '' };
    }
    if (!this.data.settings.proxyUrl) this.data.settings.proxyUrl = '';
    if (typeof this.data.settings.aiEndpoint !== 'string') this.data.settings.aiEndpoint = '';
    if (typeof this.data.settings.aiKey !== 'string') this.data.settings.aiKey = '';
    if (typeof this.data.settings.doubaoKey !== 'string') this.data.settings.doubaoKey = '';
    if (typeof this.data.settings.aiModel !== 'string') this.data.settings.aiModel = '';
    if (typeof this.data.settings.aiProxy !== 'string') this.data.settings.aiProxy = '';
    // 20261111g：着色判据模式，缺省/非法值一律回落到大模型（与 20261111e 上线行为一致）
    if (['local', 'ai'].indexOf(this.data.settings.sentimentMode) < 0) this.data.settings.sentimentMode = 'ai';
    // 快讯来源名（可在「全球信息」页右栏标题上改）与分类维度（题材/概念/行业）
    if (typeof this.data.settings.briefSource !== 'string' || !this.data.settings.briefSource.trim()) {
      this.data.settings.briefSource = '格隆汇';
    }
    if (['theme', 'concept', 'industry'].indexOf(this.data.settings.briefDimMode) < 0) {
      this.data.settings.briefDimMode = 'theme';
    }
    // 兼容迁移：老用户若仍是旧的5项默认分类，自动升级为新的15项默认分类
    const OLD_DEFAULTS = ['主线实体', '个股实体', '主线概念', '个股概念', '利空概念'];
    const cur = this.data.settings.categories || [];
    if (cur.length === OLD_DEFAULTS.length &&
        OLD_DEFAULTS.every(c => cur.includes(c)) &&
        cur.every(c => OLD_DEFAULTS.includes(c))) {
      this.data.settings.categories = [...this.DEFAULT_CATEGORIES];
    }
    if (!this._dailyData || typeof this._dailyData !== 'object') this._dailyData = Vue.reactive({});
    if (!this.data.hotTopicSnapshots || typeof this.data.hotTopicSnapshots !== 'object') {
      this.data.hotTopicSnapshots = {};
    }
    if (!this.data.stockPools) this.data.stockPools = [];
    if (!this.data.sectorPools) this.data.sectorPools = [];
    if (!this.data.favorites) this.data.favorites = [];
    if (!Array.isArray(this.data.newsFavorites)) this.data.newsFavorites = [];
    if (!this.data.news) this.data.news = [];
    if (!this.data.financePush || typeof this.data.financePush !== 'object') {
      this.data.financePush = { url: '', locked: false };
    }
    if (typeof this.data.filterColWidths !== 'object' || this.data.filterColWidths === null) {
      this.data.filterColWidths = {};
    }
    if (typeof this.data.sectorColWidths !== 'object' || this.data.sectorColWidths === null) {
      this.data.sectorColWidths = {};
    }
    if (typeof this.data.poolColWidths !== 'object' || this.data.poolColWidths === null) {
      this.data.poolColWidths = {};
    }
    if (typeof this.data.favColWidths !== 'object' || this.data.favColWidths === null) {
      this.data.favColWidths = {};
    }
    if (typeof this.data.hotColWidths !== 'object' || this.data.hotColWidths === null) {
      this.data.hotColWidths = {};
    }
    if (!this.data.holdings || typeof this.data.holdings !== 'object') {
      this.data.holdings = {};
    }
    if (typeof this.data.holdingColWidths !== 'object' || this.data.holdingColWidths === null) {
      this.data.holdingColWidths = {};
    }

    // 升级兼容：本账号是全新命名空间（saved 为空）时，从旧共享数据里认领「自己的持仓」。
    // 管理员那次已经整份接管了旧数据（legacyClaimed），不需要再单独搬。
    this.migratedHoldings = 0;
    if (username && !saved && !this.legacyClaimed) {
      this.migratedHoldings = this.adoptLegacyHoldings();
    }

    // 自动保存
    this._setupAutosave(Vue);
  },

  _setupAutosave(Vue) {
    let timer = null;
    const flush = () => {
      try {
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.data));
        this._saveDailyData();
      } catch (e) {
        console.error('保存失败（可能超出存储上限）', e);
      }
    };
    // 20261226d：旧实现 watch(() => JSON.stringify(this.data), …) 让「每一处数据变更」都同步
    // 全量序列化整个 Store.data——数 MB 级账号数据一次 ~0.3-0.6s，密集写入（行情/财务逐只补全、
    // AI 冲击度缓存逐条落盘等）会把主线程连续占满数十秒 → 登录后点击无反应、浏览器弹「页面无响应」。
    // 新实现：deep watch 由 Vue 遍历跟踪变更（不再在 getter 里做全量序列化），变更后仍走
    // 300ms 防抖落盘，保存语义不变。另提供 pauseAutosave()/resumeAutosave()（密集批量写入
    // 期间彻底解绑 watcher、恢复时统一落盘一次）与 onAutosaveDirty()（云端自动同步等复用
    // 同一条变更通知，避免再挂第二个全量 watcher）。
    this._autosavePauseDepth = 0;
    this._autosaveFlush = flush;
    this._autosaveDirtyCbs = [];
    const onDirty = () => {
      if (this._autosavePauseDepth > 0) return;
      clearTimeout(timer);
      timer = setTimeout(flush, 300);
      const cbs = this._autosaveDirtyCbs;
      for (let i = 0; i < cbs.length; i++) { try { cbs[i](); } catch (e) {} }
    };
    const bind = () => {
      if (this._autosaveUnwatch) { try { this._autosaveUnwatch(); } catch (e) {} }
      this._autosaveUnwatch = Vue.watch(this.data, onDirty, { deep: true });
      if (this._dailyUnwatch) { try { this._dailyUnwatch(); } catch (e) {} }
      this._dailyUnwatch = Vue.watch(this._dailyData, onDirty, { deep: true });
    };
    const unbind = () => {
      if (this._autosaveUnwatch) { try { this._autosaveUnwatch(); } catch (e) {} this._autosaveUnwatch = null; }
      if (this._dailyUnwatch) { try { this._dailyUnwatch(); } catch (e) {} this._dailyUnwatch = null; }
    };
    this._autosaveBind = bind;
    this._autosaveUnbind = unbind;
    bind();
    // 关闭 / 刷新页面前立即落盘：兜底防抖窗口内（300ms）的数据不会因页面卸载而丢失
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', flush);
      window.addEventListener('pagehide', flush);
    }
  },

  /** 20261226d：密集批量写入前调用——彻底解绑自动保存 watcher，
   *  批量期间每次写不再触发全量遍历/序列化（支持嵌套：按深度计数）。 */
  pauseAutosave() {
    this._autosavePauseDepth = (this._autosavePauseDepth || 0) + 1;
    if (this._autosavePauseDepth === 1 && this._autosaveUnbind) this._autosaveUnbind();
  },

  /** 20261226d：密集批量写入结束后调用——重新绑定 watcher，并把暂停期间的变更统一落盘一次
   *  （一次落盘 ≙ 旧实现里逐次防抖落盘的最终结果，持久化语义不变）。 */
  resumeAutosave() {
    if (!this._autosavePauseDepth || this._autosavePauseDepth <= 0) { this._autosavePauseDepth = 0; return; }
    this._autosavePauseDepth--;
    if (this._autosavePauseDepth === 0) {
      if (this._autosaveBind) this._autosaveBind();
      if (this._autosaveFlush) this._autosaveFlush();
      const cbs = this._autosaveDirtyCbs || [];
      for (let i = 0; i < cbs.length; i++) { try { cbs[i](); } catch (e) {} }
    }
  },

  /** 20261226d：订阅「数据变更」通知（自动保存 watcher 唯一化后，云端自动同步等复用）。
   *  返回解绑函数。替代旧 setupAutoSync 里第二个 `JSON.stringify(D)` 全量 watcher。 */
  onAutosaveDirty(cb) {
    if (typeof cb !== 'function') return () => {};
    this._autosaveDirtyCbs = this._autosaveDirtyCbs || [];
    this._autosaveDirtyCbs.push(cb);
    return () => {
      const cbs = this._autosaveDirtyCbs || [];
      const i = cbs.indexOf(cb);
      if (i >= 0) cbs.splice(i, 1);
    };
  },

  /** 立即同步持久化（列宽拖拽等需要即时落盘的场景，绕过自动保存的 300ms 防抖） */
  saveNow() {
    try {
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.data));
      this._saveDailyData();
    } catch (e) {
      console.error('保存失败（可能超出存储上限）', e);
    }
  },

  /** 生成唯一 ID */
  uid(prefix = 'id') {
    return prefix + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  },

  /** 今天日期 YYYY-MM-DD */
  today() {
    const d = new Date();
    return this.fmtDate(d);
  },

  fmtDate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  },

  /** 计算距今天数 */
  daysSince(dateStr) {
    if (!dateStr) return 0;
    const d = new Date(dateStr);
    const now = new Date();
    return Math.max(0, Math.floor((now - d) / 86400000));
  },

  // ===== 新闻 CRUD =====
  addNews(item) {
    item.id = this.uid('n');
    item.createdAt = Date.now();
    // 归属人：记录创建者用户名（多用户协作时区分来源）；Auth 由 auth-boot 注入，正常已登录
    if (!item.owner) {
      try {
        const u = (typeof Auth !== 'undefined' && Auth && Auth.user) ? Auth.user.username : null;
        item.owner = u || '—';
      } catch (e) { item.owner = '—'; }
    }
    this.data.news.unshift(item);
    return item;
  },

  updateNews(id, patch) {
    const item = this.data.news.find(n => n.id === id);
    if (item) Object.assign(item, patch);
    return item;
  },

  deleteNews(id) {
    const i = this.data.news.findIndex(n => n.id === id);
    if (i >= 0) this.data.news.splice(i, 1);
  },

  deleteNewsBatch(ids) {
    const set = new Set(ids);
    this.data.news = this.data.news.filter(n => !set.has(n.id));
  },

  // ===== 股票池 CRUD =====
  addPool(pool) {
    pool.id = this.uid('p');
    pool.createdAt = Date.now();
    this.data.stockPools.push(pool);
    return pool;
  },

  updatePool(id, patch) {
    const p = this.data.stockPools.find(p => p.id === id);
    if (p) Object.assign(p, patch);
    return p;
  },

  deletePool(id) {
    const i = this.data.stockPools.findIndex(p => p.id === id);
    if (i >= 0) this.data.stockPools.splice(i, 1);
  },

  // ===== 概念/行业选股板块 =====
  addSectorPool(sector) {
    sector.id = this.uid('sp');
    sector.createdAt = Date.now();
    this.data.sectorPools.push(sector);
    return sector;
  },
  updateSectorPool(id, patch) {
    const p = this.data.sectorPools.find(p => p.id === id);
    if (p) Object.assign(p, patch);
    return p;
  },
  deleteSectorPool(id) {
    const i = this.data.sectorPools.findIndex(p => p.id === id);
    if (i >= 0) this.data.sectorPools.splice(i, 1);
  },

  // ===== 量化板块：每日操作信号打分（盘后 / 盘中） =====
  addQuantScore(rec) {
    rec.id = this.uid('qs');
    rec.createdAt = Date.now();
    rec.updatedAt = rec.updatedAt || Date.now();
    this.data.quantScores.push(rec);
    this.saveNow();
    return rec;
  },
  updateQuantScore(id, patch) {
    const it = this.data.quantScores.find(r => r.id === id);
    if (it) { Object.assign(it, patch, { updatedAt: Date.now() }); this.saveNow(); return it; }
    return null;
  },
  deleteQuantScore(id) {
    const i = this.data.quantScores.findIndex(r => r.id === id);
    if (i >= 0) { this.data.quantScores.splice(i, 1); this.saveNow(); return true; }
    return false;
  },

  // ===== 盘前预测 =====
  addQuantPrediction(rec) {
    rec.id = this.uid('qp');
    rec.createdAt = Date.now();
    this.data.quantPredictions.push(rec);
    this.saveNow();
    return rec;
  },
  deleteQuantPrediction(id) {
    const i = this.data.quantPredictions.findIndex(r => r.id === id);
    if (i >= 0) { this.data.quantPredictions.splice(i, 1); this.saveNow(); return true; }
    return false;
  },

  // ===== AI 研判预测记录 =====
  addQuantAiPrediction(rec) {
    rec.id = this.uid('qa');
    rec.createdAt = Date.now();
    this.data.quantAiPredictions.push(rec);
    this.saveNow();
    return rec;
  },
  deleteQuantAiPrediction(id) {
    const i = this.data.quantAiPredictions.findIndex(r => r.id === id);
    if (i >= 0) { this.data.quantAiPredictions.splice(i, 1); this.saveNow(); return true; }
    return false;
  },

  // ===== 量化预测明细表（DeepSeek 按跟踪项量化计算） =====
  addQuantAiTableRecord(rec) {
    rec.id = this.uid('qt');
    rec.createdAt = Date.now();
    this.data.quantAiTableRecords.unshift(rec);
    if (this.data.quantAiTableRecords.length > 50) this.data.quantAiTableRecords.length = 50; // 上限保护
    this.saveNow();
    return rec;
  },
  deleteQuantAiTableRecord(id) {
    const i = this.data.quantAiTableRecords.findIndex(r => r.id === id);
    if (i >= 0) { this.data.quantAiTableRecords.splice(i, 1); this.saveNow(); return true; }
    return false;
  },

  // ===== 收藏 =====
  isFavorite(code) {
    return this.data.favorites.some(f => f.code === code);
  },
  addFavorite(fav) {
    // 已存在则忽略
    if (this.data.favorites.some(f => f.code === fav.code)) return false;
    fav.id = this.uid('fav');
    if (!fav.favDate) fav.favDate = this.today();
    this.data.favorites.push(fav);
    return true;
  },
  removeFavorite(code) {
    const i = this.data.favorites.findIndex(f => f.code === code);
    if (i >= 0) { this.data.favorites.splice(i, 1); return true; }
    return false;
  },
  updateFavoriteNote(id, note) {
    const f = this.data.favorites.find(f => f.id === id);
    if (f) { f.note = note; return true; }
    return false;
  },

  // ===== 新闻收藏（20261201a：每日快讯 → 收藏板块） =====
  /** 按新闻唯一键判断是否已收藏 */
  isNewsFavorite(key) {
    return this.data.newsFavorites.some(f => f.key === key);
  },
  addNewsFavorite(fav) {
    if (!fav || !fav.key) return false;
    if (this.data.newsFavorites.some(f => f.key === fav.key)) return false;
    fav.id = this.uid('nfav');
    if (!fav.favDate) fav.favDate = this.today();
    this.data.newsFavorites.push(fav);
    return true;
  },
  removeNewsFavorite(id) {
    const i = this.data.newsFavorites.findIndex(f => f.id === id);
    if (i >= 0) { this.data.newsFavorites.splice(i, 1); return true; }
    return false;
  },
  updateNewsFavorite(id, patch) {
    const f = this.data.newsFavorites.find(x => x.id === id);
    if (!f) return false;
    Object.assign(f, patch || {});
    return true;
  },

  // ===== 用户持仓（按用户名隔离，各自只看各自） =====
  getUserHoldings(username) {
    if (!username) return [];
    if (!this.data.holdings[username]) this.data.holdings[username] = [];
    return this.data.holdings[username];
  },
  addHolding(username, h) {
    if (!username) return null;
    if (!this.data.holdings[username]) this.data.holdings[username] = [];
    h.id = this.uid('h');
    h.createdAt = Date.now();
    h.updatedAt = Date.now();
    this.data.holdings[username].push(h);
    return h;
  },
  updateHolding(username, id, patch) {
    const list = this.data.holdings[username] || [];
    const it = list.find(x => x.id === id);
    if (it) { Object.assign(it, patch, { updatedAt: Date.now() }); return it; }
    return null;
  },
  deleteHolding(username, id) {
    const list = this.data.holdings[username];
    if (!list) return false;
    const i = list.findIndex(x => x.id === id);
    if (i >= 0) { list.splice(i, 1); return true; }
    return false;
  },
  /** 批量写入现价（刷新后）；priceMap: { code: currentPrice } */
  setHoldingPrices(username, priceMap) {
    const list = this.data.holdings[username] || [];
    for (const it of list) {
      if (priceMap[it.code] != null && !isNaN(priceMap[it.code])) {
        it.currentPrice = +priceMap[it.code];
        it.updatedAt = Date.now();
      }
    }
  },

  // ===== 交易逻辑记录表（按用户名隔离，各自只看各自；普通用户的交易逻辑记录） =====
  getUserTradeLogic(username) {
    if (!username) return [];
    if (!this.data.tradeLogic[username]) this.data.tradeLogic[username] = [];
    return this.data.tradeLogic[username];
  },
  addTradeLogic(username, rec) {
    if (!username) return null;
    if (!this.data.tradeLogic[username]) this.data.tradeLogic[username] = [];
    rec.id = this.uid('tl');
    rec.createdAt = Date.now();
    rec.updatedAt = Date.now();
    this.data.tradeLogic[username].push(rec);
    // 立即落盘：避免依赖 300ms 防抖，用户「保存后马上刷新」也会丢数据的竞态
    this.saveNow();
    return rec;
  },
  updateTradeLogic(username, id, patch) {
    const list = this.data.tradeLogic[username] || [];
    const it = list.find(x => x.id === id);
    if (it) { Object.assign(it, patch, { updatedAt: Date.now() }); this.saveNow(); return it; }
    return null;
  },
  deleteTradeLogic(username, id) {
    const list = this.data.tradeLogic[username];
    if (!list) return false;
    const i = list.findIndex(x => x.id === id);
    if (i >= 0) { list.splice(i, 1); this.saveNow(); return true; }
    return false;
  },

  // ===== 每日数据 =====
  getDailyStocks(date) {
    if (!this.data.dailyData[date]) {
      this.data.dailyData[date] = { stocks: [] };
    }
    return this.data.dailyData[date];
  },

  // ===== 设置 =====
  getCategories() {
    return this.data.settings.categories || [...this.DEFAULT_CATEGORIES];
  },

  setCategories(cats) {
    this.data.settings.categories = cats.filter(c => c.trim());
  },

  // ===== 导入导出 =====
  // 20261226f（方案A）：dailyData 已剥离到独立键，导出/云同步时合回，保持对外 JSON 契约逐字段不变
  exportJSON() {
    const out = Object.assign({}, this.data, { dailyData: this._dailyData });
    return JSON.stringify(out, null, 2);
  },

  importJSON(jsonStr) {
    const obj = JSON.parse(jsonStr);
    const defaults = this._default();
    delete defaults.dailyData;
    const { dailyData, ...rest } = obj;
    Object.assign(this.data, Object.assign(defaults, rest));
    if (dailyData && typeof dailyData === 'object') this.data.dailyData = dailyData;
  },

  clearAll() {
    const defaults = this._default();
    Object.keys(this.data).forEach(k => {
      if (k === 'settings') {
        this.data.settings.categories = [...this.DEFAULT_CATEGORIES];
      } else if (Array.isArray(this.data[k])) {
        this.data[k].splice(0, this.data[k].length);
      } else if (typeof this.data[k] === 'object') {
        Object.keys(this.data[k]).forEach(key => delete this.data[k][key]);
      }
    });
    // 20261226f（方案A）：dailyData 为不可枚举访问器，需单独清空
    this.data.dailyData = {};
  }
};
