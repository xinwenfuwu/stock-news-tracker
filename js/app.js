/**
 * 主应用 - Vue 3
 * 页面1：新闻追踪  页面2：股票池  页面3：热门板块
 */
const { createApp, ref, reactive, computed, onMounted, watch, nextTick } = Vue;

const app = createApp({
  setup() {
    // 每个账号读自己的那份数据（同一浏览器上切账号互不可见），
    // 所以必须把当前账号传进去 —— 详见 store.js 的 resolveKey()
    Store.init(Vue, (typeof Auth !== 'undefined' && Auth && Auth.user)
      ? { username: Auth.user.username, role: Auth.user.role }
      : null);
    const D = Store.data;

    /* ------------------------------------------------------------
     * 20261111f：偏好设置的「独立备份」
     * D.settings 存在账号专属的 Store.STORAGE_KEY 里，会被「清空全部数据 /
     * 导入备份 / 本地数据面板删除系统设置」整体替换。为了让用户点过
     * 「保存设置」后填的 API 地址 / 模型名 / 密钥 / 代理地址不会凭空消失，
     * 另存一份到独立键：启动时若 D.settings 的 AI 配置整体为空而备份里有，
     * 就恢复回来。键按账号隔离，不会把管理员的 Key 泄露给同机的普通账号。
     * 用户显式删除「系统设置」时会同步清掉备份，避免复活。
     * ------------------------------------------------------------ */
    const PREFS_MIRROR_KEY = 'snt-prefs-mirror-v1::' + String(Store.account || '').trim().toLowerCase();
    const PREFS_MIRROR_AI = ['aiEndpoint', 'aiKey', 'aiModel', 'aiProxy'];
    function writePrefsMirror() {
      try {
        const o = { ts: Date.now() };
        PREFS_MIRROR_AI.forEach(k => { o[k] = D.settings[k] || ''; });
        o.proxyUrl = D.settings.proxyUrl || '';
        o.categories = (D.settings.categories || []).slice();
        localStorage.setItem(PREFS_MIRROR_KEY, JSON.stringify(o));
      } catch (e) { /* 隐私模式/配额满：不影响主流程 */ }
    }
    function readPrefsMirror() {
      try {
        const raw = localStorage.getItem(PREFS_MIRROR_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) { return null; }
    }
    function clearPrefsMirror() {
      try { localStorage.removeItem(PREFS_MIRROR_KEY); } catch (e) { /* ignore */ }
    }
    function restorePrefsMirror() {
      const m = readPrefsMirror();
      if (!m || typeof m !== 'object') return false;
      const hasSaved = PREFS_MIRROR_AI.some(k => typeof m[k] === 'string' && m[k].trim());
      const isEmpty = PREFS_MIRROR_AI.every(k => !String(D.settings[k] || '').trim());
      if (!hasSaved || !isEmpty) return false;
      PREFS_MIRROR_AI.forEach(k => { if (typeof m[k] === 'string') D.settings[k] = m[k]; });
      if (typeof m.proxyUrl === 'string' && !String(D.settings.proxyUrl || '').trim()) D.settings.proxyUrl = m.proxyUrl;
      if (Array.isArray(m.categories) && m.categories.length && !(D.settings.categories || []).length) {
        D.settings.categories = m.categories.slice();
      }
      try { Store.saveNow(); } catch (e) { /* ignore */ }
      return true;
    }
    restorePrefsMirror();

    /* ------------------------------------------------------------
     * 20261111g：子类红绿「着色判据」模式（纯本地 / 大模型）
     * 存在 D.settings.sentimentMode（随账号数据持久化），启动时立刻同步给
     * HotTopics 的全局模式，让所有情绪入口（briefStats / themeStats /
     * siteCategoryStats / 新闻追踪）在首帧就用对口径。
     * ------------------------------------------------------------ */
    function normalizeSentimentMode(v) { return v === 'local' ? 'local' : 'ai'; }
    const sentimentMode = ref(normalizeSentimentMode(D.settings.sentimentMode));
    function applySentimentMode(m) {
      const mode = normalizeSentimentMode(m);
      sentimentMode.value = mode;
      D.settings.sentimentMode = mode;
      try {
        if (typeof HotTopics !== 'undefined' && HotTopics.setSentimentMode) HotTopics.setSentimentMode(mode);
      } catch (e) { /* ignore */ }
    }
    applySentimentMode(sentimentMode.value);

    // 20261012e：会员后端基地址跟随用户在设置里填的代理/加速地址，
    // 供登录门禁的「云端会员兜底」查询使用（js_auth-sync.js 的 queryMembershipRemote）。
    // 不填则用 index.html 里注入的 __SNT_ACCEL__（默认国内可达的 sichina.dpdns.org）。
    try {
      const _px = String((D && D.settings && D.settings.proxyUrl) || '').trim().replace(/\/+$/, '');
      if (_px && typeof window !== 'undefined') window.__SNT_MEMBER_API__ = _px;
    } catch (e) { /* 忽略：保持默认加速域名 */ }

    // ===== 数据迁移：relatedStocks 字符串 → 数组 =====
    D.news.forEach(n => {
      if (typeof n.relatedStocks === 'string') {
        n.relatedStocks = StockAPI.parseStockInput(n.relatedStocks);
      } else if (!Array.isArray(n.relatedStocks)) {
        n.relatedStocks = [];
      }
    });

    // ===== 路由 =====
    const currentPage = ref('news');
    const tabs = [
      { key: 'holdings', label: '用户', icon: '👤' },
      { key: 'news', label: '新闻追踪', icon: '📰' },
      { key: 'finance', label: '全球信息', icon: '🌐' },
      { key: 'hot', label: '热门板块', icon: '🔥' },
      { key: 'pools', label: '股票池', icon: '📅' },
      { key: 'sector', label: '选股', icon: '🧭' },
      { key: 'quant', label: '量化板块', icon: '📊' },
      { key: 'filter', label: '板块成分', icon: '🎯' }
    ];
    // batch52：每日快讯面板现在同时挂在「新闻追踪」页顶部与「全球信息」页右栏（同一份数据、同一套交互），
    // 因此这两个页面任一激活都要触发一次自动加载——原来只认 finance，会导致新闻页那份永远停在
    // 「暂无快讯数据，等待服务端定时抓取」。autoLoadBriefs 内部有 _briefLoaded 幂等保护，重复调用无副作用。
    const PAGES_WITH_BRIEFS = ['news', 'finance'];
    function maybeAutoLoadBriefs(page) { if (PAGES_WITH_BRIEFS.indexOf(page) >= 0) autoLoadBriefs(); }
    function goPage(key) {
      currentPage.value = key;
      location.hash = key;
      // 进入「全球信息」页：优先展示最近可用的内置快照（同源、无需代理），再考虑实时抓取
      if (key === 'finance') autoLoadHotTopics();
      maybeAutoLoadBriefs(key);
      // 20261117e：进入「用户」页时检查是否需要自动生成「合肥模式」盘前报告（交易日 07:30~09:30）
      if (key === 'holdings') setTimeout(hfeiMaybeAutoGenerate, 1200);
    }
    // 初始化路由
    const hash = location.hash.replace('#', '');
    if (['news', 'holdings', 'finance', 'pools', 'sector', 'quant', 'filter', 'hot'].includes(hash)) currentPage.value = hash;
    // 监听 hashchange：支持通过 URL 锚点直接跳转页面（如 index.html#finance），
    // 否则仅靠 goPage 点击切换，外部改 location.hash 不会更新 currentPage。
    // 这里只同步 currentPage，具体的「进入页面加载」交给已有的 watch(currentPage)。
    window.addEventListener('hashchange', function () {
      var h = (location.hash || '').replace('#', '');
      if (['news', 'holdings', 'finance', 'pools', 'sector', 'quant', 'filter', 'hot'].includes(h)) {
        if (currentPage.value !== h) currentPage.value = h;
      }
    });

    // ===== 登录账号与权限 =====
    // Auth 由 js/auth.js 提供；auth-boot.js 只在登录通过后才加载本文件，
    // 因此正常情况下这里一定拿得到已登录用户。
    const A = (typeof Auth !== 'undefined' && Auth) ? Auth : null;
    const authUser = ref(A && A.user ? A.user : null);
    // 登录 / 切换账号后，auth-boot 的 enterApp 会派发 auth:ready；据此把响应式 authUser 同步成最新登录用户。
    // 否则切换账号后模板（如 v-if="can('settings.write')"）不会重渲染，齿轮/管理员入口会停留在上一次登录的角色。
    document.addEventListener('auth:ready', function () {
      authUser.value = (A && A.user) ? A.user : null;
      startAccessRecheck();   // 20261016f：会员/试用到期即时失效（用户规范：过期即无法使用）
      checkExpiryReminder();   // 20261106b：登录即检查会员临期提醒（<=7 天）
    });
    /* 20261016f：运行时门禁复查（用户规范落地）——
     * 「管理员审核并通过授权以后，在有效期内均可正常使用；过了有效期以后，该账号需要无法使用」。
     * 登录态校验（verifySession）只在「登录/刷新页面」时跑；会员若在会话存续期间到期，
     * 需要这个定时器补上「立即失效」：每 60 秒调 Auth.recheckAccess()，
     * 确认失效即清会话 + toast + 刷新回登录页（重新支付经管理员开通后可再登录）。
     * 仅普通用户参与；管理员无过期概念，不起定时器。本地仍有效时 recheckAccess 零网络开销。 */
    let _accessRecheckTimer = 0;
    function stopAccessRecheck() {
      if (_accessRecheckTimer) { clearInterval(_accessRecheckTimer); _accessRecheckTimer = 0; }
    }
    function startAccessRecheck() {
      stopAccessRecheck();
      if (!authUser.value || authUser.value.role === 'admin') return;   // 游客/管理员不复查
      _accessRecheckTimer = setInterval(async () => {
        if (!A || typeof A.recheckAccess !== 'function') return;
        try {
          const r = await A.recheckAccess();
          if (r && r.ok === false) {
            stopAccessRecheck();
            showToast((r.error || '试用/会员已到期') + '，账号已退出；请重新扫码支付，经管理员审核开通后使用', 'error', 12000);
            setTimeout(() => { try { location.reload(); } catch (e) {} }, 2000);
          } else if (r && r.ok) {
            checkExpiryReminder();   // 20261106b：会员剩 <=7 天时给用户提示续费
          }
        } catch (e) { /* 单次异常（如存储不可用）不影响下个周期 */ }
      }, 60000);
    }
    const userMenuOpen = ref(false);
    // 本机其他已登录账号（下拉菜单里切换用）
    const otherAccounts = ref([]);
    /** 打开/关闭账号菜单时，刷新「其他已登录账号」列表 */
    function openUserMenu() {
      userMenuOpen.value = !userMenuOpen.value;
      if (userMenuOpen.value) {
        try {
          const me = (authUser.value && authUser.value.username) || '';
          const meIsAdmin = !!(authUser.value && authUser.value.role === 'admin');
          otherAccounts.value = (Auth.listSessions ? Auth.listSessions() : [])
            .filter(a => {
              if (a.username === me) return false;
              // 普通会员看不到管理员账号：防止管理员账号信息（用户名等）泄露给普通会员
              if (a.role === 'admin' && !meIsAdmin) return false;
              return true;
            });
        } catch (e) { otherAccounts.value = []; }
      }
    }
    /** 切换到指定已登录账号（保留当前账号，可随时切回） */
    function switchAccount(name) {
      userMenuOpen.value = false;
      if (typeof AuthUI !== 'undefined' && AuthUI.switchAccount) AuthUI.switchAccount(name);
    }
    /** 登录其他账号（保留当前账号，回到登录页去登录另一个） */
    function addAccount() {
      userMenuOpen.value = false;
      if (typeof AuthUI !== 'undefined' && AuthUI.addAccount) AuthUI.addAccount();
    }
    const userList = ref([]);
    /* 20261016j：审核通过区「💾 保存」按钮 —— 把账号设置改动上传云端后端。
       cloudRegistrySnapshot：打开用户管理时从云端注册表拉取的「已保存状态」（按用户名小写索引），
       之后每次同步成功（含单字段自动同步）都按账号更新；本机与它不一致即「有未保存改动」。
       savingApproved：保存中（按钮禁用 + 文案切换），防重复点击。 */
    const cloudRegistrySnapshot = reactive({});
    const savingApproved = ref(false);
    const refreshingPending = ref(false);   // 20261016k：「待审核注册申请」↻ 刷新 进行中
    const refreshingUm = ref(false);         // 20261019a：用户管理顶部「🔄 刷新」按钮 进行中
    const userModal = reactive({
      show: false, newUsername: '', newPassword: '', newRole: 'user',
      pending: [], pendingRole: {}, reqCode: ''
    });
    const pwModal = reactive({ show: false, username: '', oldPassword: '', newPassword: '', confirmPassword: '' });
    // 用户管理：哪些账号的密码已展开、哪个账号的登录记录已展开
    const revealedPw = reactive({});
    const expandedUser = ref(null);
    /* 「重置密码」的行内输入区（batch14 起不再用 window.prompt）：
       一次只展开一行；error 承载行内校验提示，不弹 alert。 */
    const resetPw = reactive({ show: false, username: '', newPassword: '', confirmPassword: '', error: '', reveal: false });
    /* 用户管理全屏面板：左侧/顶部 Tab 状态。
       umTab: 'admin' 管理员 | 'review' 审核区 | 'auth' 授权使用
       umAuth: 'trial' 试用非会员 | '6m' 6月期 | '1y' 12月期 | '2y' 24月期 | 'none' 未开通使用 */
    const umTab = ref('review');
    const umAuth = ref('trial');
    // 20261106b：统计卡片点击筛选（null=未选；点击统计卡即按类别定位下方账号清单）
    const umStatFilter = ref(null);
    // 会员搜索（管理员 / 普通用户注册 / 授权使用 / 审核区 各面板共用）
    const umSearch = ref('');
    function umSearchMatch(s) {
      const q = String(umSearch.value || '').trim().toLowerCase();
      if (!q) return true;
      return String(s || '').toLowerCase().includes(q);
    }
    // 审核区面板：用户在「会员服务」点「提交申请」后落地的未处理支付申请（按搜索过滤）
    function reviewClaims() {
      return memberClaims.list.filter(c => umSearchMatch(c.user));
    }

    /* ===== 注册申请站内提醒（管理员） =====
     * 纯静态站没有服务端推送，所以这里监视「本机账号表」里的待审核记录：
     *   · 同一台设备上有人注册 → 账号表本机写入 → 角标/提醒条立刻出现
     *   · 跨设备 → 管理员粘贴「申请码」导入本机后，同样立刻出现
     * 因此提醒的准确含义是「有多少申请已经到了你本机、还没处理」，
     * 它不能替代注册者把申请发给管理员这一步（注册完成页已做一键转发）。 */
    const ADMIN_SEEN_KEY = 'snt-admin-pending-seen-v1';
    const pendingCount = ref(0);      // 待审核总数 → 角标数字
    const pendingNewCount = ref(0);   // 其中「上次查看之后新增」的数量 → 红色高亮
    const adminAlert = reactive({ show: false, count: 0, names: '' });
    // 用户点过「稍后再说」时记住当时未读的条数：只有**又来了更多**申请才再次弹出，
    // 否则同一批申请会被反复打扰
    const adminAlertMutedAt = ref(0);

    function readAdminSeen() {
      const v = Number(localStorage.getItem(ADMIN_SEEN_KEY) || 0);
      return isFinite(v) && v > 0 ? v : 0;
    }

    /** 扫描本机账号表的待审核申请，刷新角标与提醒条（只读 localStorage，不发任何网络请求） */
    function scanPending() {
      if (!can('users.manage') || !A || typeof A.pendingUsers !== 'function') {
        pendingCount.value = 0; pendingNewCount.value = 0; adminAlert.show = false; return;
      }
      let list = [];
      try { list = A.pendingUsers() || []; } catch (e) { list = []; }
      pendingCount.value = list.length;
      const seen = readAdminSeen();
      const fresh = list.filter(p => Number(p.createdAt || 0) > seen);
      pendingNewCount.value = fresh.length;
      if (!fresh.length) { adminAlert.show = false; return; }
      adminAlert.count = fresh.length;
      const names = fresh.slice(0, 3).map(p => p.username).join('、');
      adminAlert.names = fresh.length > 3
        ? `${names} 等 ${fresh.length} 人提交了注册申请`
        : `${names} 提交了注册申请`;
      // 用户点过「稍后再说」就不再自动弹出，但角标仍在；
      // 一旦又来了新的申请（未读条数增加），重新弹出提醒
      if (fresh.length > adminAlertMutedAt.value) adminAlert.show = true;
    }

    /** 打开用户管理即视为「已查看」，角标转为已读（数字仍保留，提醒条收起） */
    function markPendingSeen() {
      try { localStorage.setItem(ADMIN_SEEN_KEY, String(Date.now())); } catch (e) { /* ignore */ }
      pendingNewCount.value = 0;
      adminAlert.show = false;
      adminAlertMutedAt.value = 0;
    }

    function dismissAdminAlert() {
      adminAlert.show = false;
      adminAlertMutedAt.value = pendingNewCount.value;
    }

    /** 点提醒条上的「去审核」：打开用户管理并定位到待审核区 */
    function goReviewPending() {
      adminAlert.show = false;
      openUserManage();
    }

    /**
     * 管理员点开注册者发来的「导入链接」（#admin-import?req=…）时：
     * 自动打开用户管理并把申请码填好，管理员只需再点一下「导入申请」。
     */
    function consumeImportLink() {
      const code = (typeof AuthUI !== 'undefined' && AuthUI.takePendingImport)
        ? AuthUI.takePendingImport() : '';
      if (!code) return;
      if (!can('users.manage')) {
        showToast('这个链接需要管理员账号才能导入注册申请', 'error');
        return;
      }
      openUserManage();           // 内部会把 reqCode 清空，所以赋值必须放在它后面
      userModal.reqCode = code;
      showToast('已自动填好用户发来的申请码，点「导入申请」即可', 'success');
      nextTick(() => {
        const bar = document.querySelector('.um-code-bar');
        if (!bar) return;
        try { bar.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
        const input = bar.querySelector('input');
        if (input) {
          try {
            input.focus();
            // 申请码很长，输入框会自动滚到末尾；移回开头便于确认收到的是 SNTREG1. 申请码
            if (input.setSelectionRange) input.setSelectionRange(0, 0);
          } catch (e) { /* ignore */ }
        }
      });
    }

    const authInitial = computed(() => {
      const n = (authUser.value && authUser.value.username) ? authUser.value.username : '?';
      return n.slice(0, 1).toUpperCase();
    });

    const authExpiryText = computed(() => {
      const s = A && A.session;
      if (!s || !s.exp) return '本次会话有效';
      const d = new Date(s.exp);
      const p = n => String(n).padStart(2, '0');
      return '有效期至 ' + Store.fmtDate(d) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    });

    /** 权限判定：UI 只是把入口藏起来，真正的拦截在 Auth 的方法内部再做一次。
     *  必须用响应式的 authUser.value，否则切换账号后模板不会重渲染（Auth.user 非响应式）。 */
    function can(perm) { return !!(A && A.can(perm, authUser.value)); }

    function fmtDateTime(ts) {
      if (!ts) return '—';
      const d = new Date(ts);
      const p = n => String(n).padStart(2, '0');
      return Store.fmtDate(d) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }

    /** 秒 → 「1小时23分」/「12分钟」/「56秒」；0 显示「—」 */
    function fmtDuration(sec) {
      const s = Math.max(0, Math.floor(Number(sec) || 0));
      if (!s) return '—';
      if (s < 60) return s + '秒';
      const m = Math.floor(s / 60);
      if (m < 60) return m + '分钟';
      const h = Math.floor(m / 60);
      const rm = m % 60;
      if (h < 24) return h + '小时' + (rm ? rm + '分' : '');
      return Math.floor(h / 24) + '天' + (h % 24) + '小时';
    }

    /** 状态徽标配色：待审核=黄、已驳回/停用=红、管理员=琥珀、正常=灰底 */
    /* 账户信息表「状态」列：按会员/试用状态显示 注册 / 试用 / 6月 / 12月 / 24月（符合哪个就显示哪个）。
     * 这是把原本的「已通过」改为会员状态语义的核心改动。
     * 待审核 / 已停用 作为门禁态仍单独提示，避免管理员误判（例如把待审账号当成已注册免费账号）。 */
    function memberStatusText(u) {
      if (!u) return '—';
      if (u.disabled) return '已停用';
      if (u.trialActive) return '试用';
      const plan = planOfUser(u);   // '6m' | '1y' | '2y' | null
      if (plan === '6m') return '6月';
      if (plan === '1y') return '12月';
      if (plan === '2y') return '24月';
      if (u.status === 'pending') return '待审核';
      return '注册';
    }

    function badgeClass(u) {
      if (u.disabled) return 'off';
      if (u.status === 'rejected') return 'rejected';
      // 会员/试用状态优先按真实套餐着色（与状态文案一致）；
      // 仅当「待审核且无试用无会员」时才用待审核色，避免把正在试用的新用户误标成待审色。
      const s = memberStatusText(u);
      if (s === '试用') return 'trial';
      if (s === '6月') return 'm6';
      if (s === '12月') return 'm12';
      if (s === '24月') return 'm24';
      if (s === '待审核') return 'pending';
      if (s === '注册') return u.role === 'admin' ? 'admin' : 'reg';
      return 'reg';
    }

    /** 密码列显示：默认打码，只有管理员点过「显示」才展示明文 */
    function passwordText(u) {
      if (!u.hasPassword) return '未保存';
      return revealedPw[u.username] ? (u._plain || '••••') : '••••••••';
    }

    function doLogout() {
      userMenuOpen.value = false;
      if (typeof AuthUI !== 'undefined' && AuthUI.logout) AuthUI.logout();
      else if (A) { A.logout(); location.reload(); }
    }

    /** 刷新账号列表：管理员看到明细（含登录档案），其他情况只有公开字段 */
    function refreshUserList() {
      if (!A) { userList.value = []; userModal.pending = []; scanPending(); return; }
      const all = (typeof A.listUsersDetail === 'function') ? A.listUsersDetail() : A.listUsers();
      userList.value = all;
      userModal.pending = all.filter(u => u.status === 'pending');
      userModal.pending.forEach(p => {
        if (!userModal.pendingRole[p.username]) userModal.pendingRole[p.username] = 'user';
      });
      // 新增/导入/通过/驳回 都会走到这里，顺带同步角标
      scanPending();
    }
    // 审核通过区（底部合并表）刷新按钮：重新读取本机账号表，
    // 确保「审核区」刚通过审核的用户立即按套餐归类出现在对应月期的「审核通过区」字段表中
    // （分类互斥由 planOfUser 保证，已在 20261011f 修复）。
    function refreshApprovedZone() {
      refreshUserList();
      scanPending();
      showToast('已刷新审核通过区', 'success');
    }

    /**
     * 20261016k：「待审核注册申请」↻ 刷新按钮。
     * ① 先从云端注册表合并最新账号（只读、免令牌）——其他设备注册的用户经此进入本机列表，
     *    出现在下方「审核通过区」（需求：所有注册用户的账户信息必须出现在审核通过区）；
     * ② 重扫本机待审申请与账号列表；
     * ③ 有令牌时拉云端待审名单；④ 重拉云端快照，保持「未保存」角标准确。
     */
    async function refreshPendingRegistrations() {
      refreshingPending.value = true;
      try {
        let merged = 0;
        if (A && A.recoverFromRegistry) {
          try {
            const rr = await A.recoverFromRegistry();
            if (rr && rr.ok) merged = Number(rr.recovered) || 0;
          } catch (e) { /* 网络失败不影响本机刷新 */ }
        }
        refreshUserList();
        scanPending();
        await loadCloudRegistrySnapshot();
        if (A && A.Sync && A.Sync.isAdminConfigured && A.Sync.isAdminConfigured()) {
          loadRemotePending();
        }
        showToast(merged > 0
          ? ('已刷新：新并入 ' + merged + ' 个云端注册表账号，已出现在审核通过区')
          : '已刷新待审核注册申请', 'success');
      } finally {
        refreshingPending.value = false;
      }
    }

    /* ---------- 20261016j：审核通过区「保存到云端」 ---------- */
    /**
     * 打开面板 / 手动恢复后，从云端注册表拉取「已保存状态」快照（只读、免鉴权）。
     * 保存按钮靠它判断哪些账号有未上传的改动；读取失败时快照为空，
     * 所有账号都会被视为「未保存」（保存时整体上传，upsert 不丢数据，属安全侧）。
     */
    async function loadCloudRegistrySnapshot() {
      if (!A || !A.Sync || !A.Sync.readRegistry) return { ok: false, error: '同步模块未加载' };
      try {
        const reg = await A.Sync.readRegistry();
        const accs = (reg && reg.accounts) || {};
        const snap = {};
        Object.keys(accs).forEach(function (k) {
          snap[k.toLowerCase()] = A.registryKeyFields(accs[k]);
        });
        Object.keys(cloudRegistrySnapshot).forEach(function (k) { delete cloudRegistrySnapshot[k]; });
        Object.keys(snap).forEach(function (k) { cloudRegistrySnapshot[k] = snap[k]; });
        return { ok: true, count: Object.keys(snap).length };
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      }
    }

    /** 某账号本机状态与云端快照是否不一致（true = 有未上传的改动，行内显示「未保存」） */
    function isAccountDirty(u) {
      if (!u || !u.username || !A || typeof A.registryKeyFields !== 'function') return false;
      const cloud = cloudRegistrySnapshot[String(u.username).toLowerCase()];
      if (!cloud) return true;   // 云端没有这个账号 → 需要保存
      return JSON.stringify(A.registryKeyFields(u)) !== JSON.stringify(cloud);
    }

    /** 有未上传改动的账号列表：保存按钮的角标数字与保存范围都取这里 */
    const dirtyAccountList = computed(function () {
      return (userList.value || []).filter(function (u) { return isAccountDirty(u); });
    });

    /** 单个账号同步云端成功后，把快照更新成本机状态（避免刚自动同步过还显示「未保存」） */
    function markAccountSynced(username) {
      if (!username || !A || typeof A.registryKeyFields !== 'function') return;
      const key = String(username).toLowerCase();
      const u = (userList.value || []).find(function (x) { return x.username === username; });
      if (!u) { delete cloudRegistrySnapshot[key]; return; }
      cloudRegistrySnapshot[key] = A.registryKeyFields(u);
    }
    /** 账号删除后从快照里移除（否则本机删了、云端快照还在，比对会错乱） */
    function dropSnapshotEntry(username) {
      if (username) delete cloudRegistrySnapshot[String(username).toLowerCase()];
    }

    /**
     * 20261016j / 20261016r：审核通过区「💾 保存」——把本机未上传的改动一次性写进云端。
     * 覆盖两类：
     *  ① 账号表改动（角色/状态/停用/试用/注册日期/额度）：写 registry.json，
     *     刷新 / 清本机 / 换设备登录都不丢失；
     *  ② 已处理的审核申请（20261016r 新增）：把本机 rejectedClaimIds / resolvedClaimIds
     *     对应的申请状态写回云端 claims.json。尤其是「拒绝通过」的申请，保存后即使清本机 /
     *     换设备刷新也永不在审核区重现（rejected=true 由后端过滤）。
     * 管理员在这张表里改完或点拒绝后点它，结果即上云。
     */
    async function saveApprovedZoneChanges() {
      if (!A || savingApproved.value) return;
      // 20261020：保存前重拉一次云端「已保存」快照，避免内存快照陈旧导致误判「账号已与云端一致」。
      // 典型事故：本机有密码、云端却是空占位（hash/pwSeal 均空），旧快照以为一致 → 永远不补传，
      // 用户换设备登录一直报「云端缺少登录密码」。重拉后 hasCred 差异即被判脏并补传上云。
      try { await loadCloudRegistrySnapshot(); } catch (e) { /* 读取失败按现有快照处理 */ }
      const dirty = dirtyAccountList.value;
      const hasClaims = rejectedClaimIds.size > 0 || claimQueue.length > 0;
      if (!dirty.length && !hasClaims) {
        showToast('没有需要保存的改动（账号已与云端一致，也没有待持久化的审核操作）', 'info');
        return;
      }
      const adminOk = !!(A.Sync && A.Sync.isAdminConfigured && A.Sync.isAdminConfigured());
      savingApproved.value = true;
      let claimResult = null;
      try {
        // ① 账号表改动（需管理员令牌）
        if (dirty.length) {
          if (!adminOk) {
            showToast('账号改动需先在「设置」填写 GitHub 令牌（仅管理员）才能上传后端；未配置令牌时改动只存本机', 'error', 10000);
          } else {
            const r = await A.saveUsersToRegistry(dirty.map(function (u) { return u.username; }));
            (r.saved || []).forEach(markAccountSynced);
            if (r.ok && (r.saved || []).length) {
              showToast('已保存 ' + r.saved.length + ' 个账号的改动到云端，刷新页面不会丢失', 'success');
            } else if ((r.saved || []).length) {
              const names = (r.failed || []).map(function (f) { return f.username; }).join('、');
              showToast('已保存 ' + r.saved.length + ' 个；' + (r.failed || []).length + ' 个失败（' + names + '）：'
                + (((r.failed || [])[0] || {}).error || '未知错误'), 'warn', 10000);
            } else {
              showToast('保存失败：' + (((r.failed || [])[0] || {}).error || r.error || '未知错误'), 'error');
            }
          }
        }
        // ② 已处理（拒绝 / 核对开通）的审核申请写回云端（resolved/rejected 由后端过滤，刷新/换设备不再重现审核区）
        // 20261018h：除 rejectedClaimIds 外，把「待上云队列」里的 id 也一并补传——之前只有拒绝的会被保存，
        // 已开通但云端写失败的申请没人管，清缓存/换设备后又回到审核区（用户实况）。
        const pendingIds = Array.from(new Set(Array.from(rejectedClaimIds).concat(claimQueue.map(x => x.id))));
        if (pendingIds.length) {
          let okN = 0, failN = 0; const fails = [];
          for (const id of pendingIds) {
            const q = claimQueue.find(x => x.id === id);
            const rej = rejectedClaimIds.has(id) || !!(q && q.rejected);
            const ok = await resolveClaimOnCloud(id, { rejected: rej });
            if (ok) {
              okN++;
              const i = claimQueue.findIndex(x => x.id === id);
              if (i >= 0) claimQueue.splice(i, 1);
            } else { failN++; fails.push(id); enqueueClaimResolve(id, rej); }
          }
          persistClaimQueue();
          claimResult = { okN, failN, fails };
          if (failN === 0) {
            showToast(okN ? ('已把 ' + okN + ' 条审核操作同步到云端，刷新/换设备不会在审核区重现') : '云端已是最新审核状态', 'success');
          } else {
            showToast('有 ' + failN + ' 条审核操作云端同步失败（' + fails.join('、') + '）：已留在自动重试队列，可稍后再点保存设置', 'warn', 10000);
          }
        }
      } catch (e) {
        showToast('保存失败：' + String((e && e.message) || e), 'error');
      } finally {
        savingApproved.value = false;
        refreshUserList();
      }
    }

    async function openUserManage() {
      userMenuOpen.value = false;
      if (!can('users.manage')) { showToast('仅管理员可管理账号', 'error'); return; }
      // 确保「GitHub 令牌」响应式变量反映已保存的值（即使没先打开设置也能显示同步按钮）
      try { authAdminToken.value = (localStorage.getItem('snt-auth-admin-token') || '').trim(); } catch (e) { /* ignore */ }
      userModal.newUsername = ''; userModal.newPassword = ''; userModal.newRole = 'user';
      userModal.reqCode = '';
      expandedUser.value = null;
      Object.keys(revealedPw).forEach(k => delete revealedPw[k]);
      // 事故恢复：打开用户管理时，先把云端注册表里本机缺失的账号合并回来，
      // 避免「本机账号表丢失 → 注册/会员/试用用户全消失」。只读云端、非破坏性。
      if (A && A.recoverFromRegistry) {
        try {
          const r = await A.recoverFromRegistry();
          if (r && r.ok && r.recovered > 0) {
            showToast('已从云端注册表恢复 ' + r.recovered + ' 个账号', 'success');
          }
        } catch (e) { /* 静默，不影响后续 */ }
      }
      refreshUserList();
      // 20261016j：拉云端「已保存状态」快照，供「💾 保存」按钮判断哪些账号有未上传的改动
      await loadCloudRegistrySnapshot();
      // 跨设备免码：管理员已配令牌时，同步自己的账号 + 拉云端注册表待审名单
      if (A && A.Sync && A.Sync.isAdminConfigured && A.Sync.isAdminConfigured()) {
        A.syncSelfToRegistry();
        loadRemotePending();
      }
      // 20261018h：审核区数据与「有没有 GitHub 令牌」无关——之前只有配了令牌才加载，
      // 无令牌管理员打开面板会看到空列表（误以为申请被清掉了）。这里统一加载；
      // 加载前先补传上次没写成功的「已处理申请」，避免已通过的申请又出现在列表里。
      try { await flushClaimResolveQueue(); } catch (e) { /* 忽略，照常加载 */ }
      loadMemberClaims();   // batch-A：拉会员待开通记录
      userModal.show = true;
      markPendingSeen();   // 打开面板即视为已查看，收起提醒条、角标转已读
    }

    /** 手动从云端注册表恢复本机缺失的账号（用户管理面板按钮，保险用） */
    async function recoverUsersByAdmin() {
      if (!A || !A.recoverFromRegistry) { showToast('同步模块未就绪', 'error'); return; }
      showToast('正在从云端注册表恢复账号…', 'info');
      const r = await A.recoverFromRegistry();
      if (!r || !r.ok) { showToast('恢复失败：' + ((r && r.error) || '未知错误'), 'error'); return; }
      refreshUserList();
      // 20261016j：恢复后重拉云端快照，保证「未保存」角标准确（刚从云端合回来的账号不算未保存）
      await loadCloudRegistrySnapshot();
      if (r.recovered > 0) {
        showToast('已恢复 ' + r.recovered + ' 个云端账号（本机已有 ' + r.skipped + ' 个未动）', 'success');
      } else {
        showToast('本机账号已是最新，无需恢复', 'info');
      }
    }

    /**
     * 20261019a：用户管理顶部「🔄 刷新」按钮（位于「从云端恢复」左侧）。
     * 需求：用户注册后账号信息同步到云端，管理员在此点「刷新」即可看到刚注册成功的账号——
     * 它们会出现在「审核通过区」（所有已注册非待审账号）与「试用非会员」分类中
     * （注册即送 1 天试用，新注册用户落在免费试用；已注册未开通会员的落在「未开通使用」）。
     * 实现：从云端注册表只读合并最新账号（免令牌，其他设备注册的用户经此并入本机列表），
     * 刷新账号表与各分类、重拉云端「已保存」快照（保证「未保存」角标准确）。与「从云端恢复」互为补充：
     * 本按钮聚焦「看最新注册」，并给明确回执；「从云端恢复」是更重的整表保险。
     */
    async function refreshUserManagement() {
      refreshingUm.value = true;
      let pushedCount = 0;
      try {
        let merged = 0;
        if (A && A.recoverFromRegistry) {
          try {
            const rr = await A.recoverFromRegistry();
            if (rr && rr.ok) merged = Number(rr.recovered) || 0;
          } catch (e) { /* 网络失败不影响本机刷新 */ }
        }
        refreshUserList();                 // 重算 审核通过区 / 试用非会员 / 各月期会员板块 分类
        await loadCloudRegistrySnapshot(); // 重拉云端快照，保证「未保存」角标准确
        // 20261019c：刷新也把「本机独有 / 与云端不一致」的账号推上云端（满足「点击按钮后账号数据返回到云端」）。
        // 20261019e：不再要求「必须配置 GitHub 令牌」——saveUsersToRegistry → _syncAccountToCloud 本身有
        // 双路径兜底（令牌直写 / Worker 代写），无令牌管理员也要能把凭证补传上去。
        // 这正是「云端空占位、用户永远登录不上」的修复入口：点一次刷新即补全 hash + pwSeal。
        if (A && typeof A.isAdmin === 'function' && A.isAdmin()) {
          const dirtyNow = dirtyAccountList.value;
          if (dirtyNow && dirtyNow.length) {
            try {
              const r = await A.saveUsersToRegistry(dirtyNow.map(function (u) { return u.username; }));
              (r.saved || []).forEach(markAccountSynced);
              pushedCount = (r.saved || []).length;
            } catch (e) { /* 补传失败不影响本次刷新查看 */ }
          }
          if (A.Sync && A.Sync.isAdminConfigured && A.Sync.isAdminConfigured()) loadRemotePending();
          if (pushedCount > 0) {
            await loadCloudRegistrySnapshot();
            refreshUserList();
          }
        }
        const tips = [];
        if (merged > 0) tips.push('新并入 ' + merged + ' 个云端注册账号');
        if (typeof pushedCount === 'number' && pushedCount > 0) tips.push('已把 ' + pushedCount + ' 个本机账号（含密码凭证）补传云端');
        showToast(tips.length
          ? ('已刷新：' + tips.join('；') + '；已出现在审核通过区 / 试用非会员')
          : '已刷新：本机与云端账号列表已是最新', 'success');
      } finally {
        refreshingUm.value = false;
      }
    }

    function addUserByAdmin() {
      if (!A) return;
      A.addUser(userModal.newUsername, userModal.newPassword, userModal.newRole).then(r => {
        if (!r.ok) { showToast(r.error, 'error'); return; }
        showToast(`已添加用户「${r.user.username}」`, 'success');
        userModal.newUsername = ''; userModal.newPassword = ''; userModal.newRole = 'user';
        refreshUserList();
        // 20261016d：确认云端注册表是否真的写成功——写不上对方设备就登不来，必须显式告知
        if (r.sync) {
          Promise.resolve(r.sync).then(sr => {
            if (sr && !sr.ok && !sr.skip) {
              showToast(`「${r.user.username}」未同步到云端注册表：${sr.error || '写入失败'}（对方设备可能无法登录）`, 'warn', 9000);
            } else if (sr && sr.ok) {
              markAccountSynced(r.user.username);   // 20261016j：已自动上传，不再显示「未保存」
            }
          }).catch(() => {});
        }
      }).catch(e => showToast('添加失败：' + e.message, 'error'));
    }

    function changeUserRole(u, role) {
      if (!A) return;
      const r = A.setUserRole(u.username, role);
      if (!r.ok) { showToast(r.error, 'error'); refreshUserList(); return; }
      showToast(`「${u.username}」已设为${A.roleName(role)}`, 'success');
      refreshUserList();
      // 20261016d：角色变更也要传到云端，否则对方设备登录时仍按旧角色授权；失败要告知
      if (r.sync) {
        Promise.resolve(r.sync).then(sr => {
          if (sr && !sr.ok && !sr.skip) {
            showToast(`「${u.username}」的角色变更未同步到云端：${sr.error || '写入失败'}`, 'warn', 8000);
          } else if (sr && sr.ok) {
            markAccountSynced(u.username);   // 20261016j：已自动上传，不再显示「未保存」
          }
        }).catch(() => {});
      }
    }

    function toggleUserDisabled(u) {
      if (!A) return;
      const r = A.setUserDisabled(u.username, !u.disabled);
      if (!r.ok) { showToast(r.error, 'error'); return; }
      showToast(`「${u.username}」已${u.disabled ? '启用' : '停用'}`, 'success');
      refreshUserList();
      // 20261012e：停用/启用也要传到云端，否则对方设备仍能登录——失败要告知
      if (r.sync) {
        Promise.resolve(r.sync).then(sr => {
          if (sr && !sr.ok && !sr.skip) {
            showToast(`「${u.username}」的停用状态未同步到云端：${sr.error || '写入失败'}`, 'warn', 8000);
          } else if (sr && sr.ok) {
            markAccountSynced(u.username);   // 20261016j：已自动上传，不再显示「未保存」
          }
        }).catch(() => {});
      }
    }

    /**
     * 20261018h：删除账号后级联清理该用户名下的审核申请。
     * 需求（用户原话）：管理员删除这些账号 → 整个系统上删除 → 普通用户可重新注册。
     * 若只删账号不动申请，审核区会永远挂着一条「查无此人」的申请（点开通只会报用户不存在）。
     * 这里把该用户所有未处理申请标为 resolved+rejected（移出审核区、保留审计记录），
     * 并写入持久队列保证上云；同名重新注册由 Worker /auth/register 正常创建（注册表已无该账号）。
     * @returns {Promise<number>} 被清理的申请条数
     */
    async function cascadeResolveClaimsForUser(uname) {
      if (!A || !uname) return 0;
      const key = String(uname).toLowerCase();
      let touched = 0;
      try {
        const rd = (A.Sync && A.Sync.readClaims) ? await A.Sync.readClaims() : { claims: [] };
        const mine = ((rd && rd.claims) || []).filter(c =>
          String(c.user || '').toLowerCase() === key && !c.resolved && !c.rejected);
        for (const c of mine) {
          resolvedClaimIds.add(c.id);
          rejectedClaimIds.add(c.id);
          enqueueClaimResolve(c.id, true);
          touched++;
        }
        if (touched) {
          persistResolvedClaims();
          persistRejectedClaims();
          memberClaims.list = memberClaims.list.filter(c => String(c.user || '').toLowerCase() !== key);
          await flushClaimResolveQueue();
        }
      } catch (e) { /* 队列已落盘，稍后自动重试 */ }
      return touched;
    }

    function removeUserByAdmin(u) {
      if (!A) return;
      if (!confirm(`确定删除用户「${u.username}」？将从本机与云端后端一并删除，删除后该账号无法再登录。`)) return;
      const r = A.removeUser(u.username);
      if (!r.ok) { showToast(r.error, 'error'); return; }
      showToast('已从本机删除，正在删除云端账号…', 'info', 2500);
      refreshUserList();
      // 20261016d / 20261018f：删除必须同步到云端注册表，否则下次打开用户管理时该账号会被「从云端恢复」重新合并回来。
      // 无令牌时 _deleteAccountFromCloud 会回落 /auth/admin-delete 专用通道（Worker 持 GH_PAT 服务端删除）。
      const failMsg = `「${u.username}」已从本机删除，但云端未删除：`;
      // 20261018h：级联清理该用户名下的审核申请（否则审核区会一直挂一条「查无此人」的申请）
      const casc = cascadeResolveClaimsForUser(u.username);
      if (r.sync) {
        Promise.resolve(r.sync).then(async (sr) => {
          const cleaned = await casc;
          const claimTail = cleaned ? `；已同时清理 ${cleaned} 条该账号的待审申请（可重新注册）` : '';
          if (sr && sr.ok) {
            dropSnapshotEntry(u.username);   // 20261016j：云端已删，快照同步移除
            showToast(`「${u.username}」已从本机与云端后端一并删除${claimTail}`, 'success', 5000);
          } else {
            showToast(failMsg + `${(sr && sr.error) || '写入失败'}。请在「设置」中配置 GitHub 令牌或管理员重置密钥后重新删除，否则该账号之后可能再次出现。${claimTail}`, 'warn', 13000);
          }
        }).catch(() => {
          showToast(failMsg + '云端同步异常，请在设置中配置 GitHub 令牌或管理员重置密钥后重试。', 'warn', 13000);
        });
      } else {
        showToast(failMsg + '云端同步模块不可用。', 'warn', 10000);
      }
    }

    /* ---------- 试用（四档：一天 / 三天 / 一周 / 一月） ---------- */
    /** 四档试用时长；label 用于按钮文案「试用一天 / 试用三天 / 试用一周 / 试用一月」 */
    const trialDayOptions = [
      { days: 1, label: '一天' },
      { days: 3, label: '三天' },
      { days: 7, label: '一周' },
      { days: 30, label: '一月' }
    ];

    /**
     * 给某个普通用户开通试用。
     * 开通后即便账号还在「待审核」，该用户也能用自己的密码登录（按普通用户对待）；
     * 试用到期后登录与已发出的会话立即失效，账号回到待审核。
     */
    function grantUserTrial(u, days) {
      if (!A) return;
      const r = A.grantTrial(u.username, days);
      if (!r.ok) { showToast(r.error, 'error'); refreshUserList(); return; }
      showToast(`已给「${u.username}」开通${r.label}试用（至 ${r.untilText}）`, 'success');
      refreshUserList();
      /* batch16：试用只落在这台设备的账号表里。不把准入码转给对方，
       * 他那边就没有这段试用期，登录时依旧提示「等待管理员审核」。 */
      if (r.approveCode) {
        copyText(r.approveCode, `已开通试用，准入码已复制到剪贴板`);
        showApproveCodePanel({
          title: `「${u.username}」已开通${r.label}试用（至 ${r.untilText}）`,
          desc: '试用期目前只写在这台设备上。如果对方用别的手机 / 电脑登录，'
            + '必须把这串准入码发给他，他在登录页粘贴后，本机才会有同一段试用期。'
            + '不转发的话，他那边仍然会提示「等待管理员审核」。',
          code: r.approveCode
        });
      }
    }

    // 用户管理「普通用户注册」板块：按用户名授权免费试用的输入框
    const trialGrantName = ref('');
    // 按用户名授权免费试用（用户管理「普通用户注册」板块用）
    function grantUserTrialByName(name, days) {
      const uname = (name || '').trim();
      if (!uname) { showToast('请输入用户名', 'error'); return; }
      if (!A) return;
      const r = A.grantTrial(uname, days);
      if (!r.ok) { showToast(r.error, 'error'); return; }
      showToast('已给「' + uname + '」开通' + r.label + '试用（至 ' + r.untilText + '）', 'success');
      if (r.approveCode) {
        showApproveCodePanel({
          title: '「' + uname + '」已开通' + r.label + '试用（至 ' + r.untilText + '）',
          desc: '试用期只写在这台设备。若对方用其他设备登录，需把这串准入码发给他，他在登录页粘贴后本机才会有同一段试用期。',
          code: r.approveCode
        });
      }
    }

    function revokeUserTrial(u) {
      if (!A) return;
      const r = A.revokeTrial(u.username);
      if (!r.ok) { showToast(r.error, 'error'); refreshUserList(); return; }
      showToast(`已结束「${u.username}」的试用，账号回到待审核`, 'success');
      refreshUserList();
    }

    /* ---------- 会员额度（注册日期 / 额度 / 停用日期） ---------- */
    function setUserRegisterDate(u, val) {
      if (!A) return;
      const r = A.setUserMembership(u.username, { registerDate: val });
      if (!r.ok) { showToast(r.error, 'error'); refreshUserList(); return; }
      showToast(`「${u.username}」注册日期已更新`, 'success');
      refreshUserList();
    }

    function setUserQuota(u, val) {
      if (!A) return;
      const q = parseInt(val, 10);
      const r = A.setUserMembership(u.username, { quotaMonths: q });
      if (!r.ok) { showToast(r.error, 'error'); refreshUserList(); return; }
      // 20261012e：额度即真实会员——同样要传播到云端注册表，否则用户在自己设备登不上
      const months = isNaN(q) || q < 0 ? 0 : q;
      propagateMembershipGrant(u.username).then(prop => {
        if (r.user && r.user.disabled && r.user.autoDisabled) {
          showToast(`「${u.username}」会员已到期，系统已自动停用`, 'warn');
        } else if (months > 0 && !prop.ok) {
          showToast(`「${u.username}」会员额度已更新（本机）；但云端同步失败：${prop.error}`, 'warn', 9000);
        } else if (months > 0) {
          showToast(`「${u.username}」会员额度已更新，并已同步云端`, 'success');
        } else {
          showToast(`「${u.username}」会员额度已更新`, 'success');
        }
      });
      refreshUserList();
    }

    /** 停用日期是否已超过今天（'YYYY-MM-DD' 字符串比较） */    function isExpiredDate(s) {
      if (!s) return false;
      const d = new Date();
      const p = n => String(n).padStart(2, '0');
      const today = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
      return today > s;
    }

    /* ---------- 重置密码：行内输入区（batch14 替换掉原来的 window.prompt） ---------- */

    /** 打开某账号的重置面板（已打开同一行则收起，做成开关） */
    function openResetPassword(u) {
      if (!A) return;
      if (resetPw.show && resetPw.username === u.username) { cancelResetPassword(); return; }
      resetPw.show = true;
      resetPw.username = u.username;
      resetPw.newPassword = '';
      resetPw.confirmPassword = '';
      resetPw.reveal = false;
      resetPw.error = '';
    }

    function cancelResetPassword() {
      resetPw.show = false;
      resetPw.username = '';
      resetPw.newPassword = '';
      resetPw.confirmPassword = '';
      resetPw.reveal = false;
      resetPw.error = '';
    }

    /** 生成 12 位随机密码（含大小写字母与数字，去掉 0/O/1/l/I 等易混字符）并复制 */
    function genResetPassword() {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
      const n = 12;
      let pw = '';
      try {
        const buf = new Uint32Array(n);
        (window.crypto && crypto.getRandomValues) ? crypto.getRandomValues(buf)
          : buf.forEach((_, i) => { buf[i] = Math.floor(Math.random() * 4294967296); });
        for (let i = 0; i < n; i++) pw += chars[buf[i] % chars.length];
      } catch (e) {
        for (let i = 0; i < n; i++) pw += chars[Math.floor(Math.random() * chars.length)];
      }
      resetPw.newPassword = pw;
      resetPw.confirmPassword = pw;
      resetPw.reveal = true;      // 随机密码直接明文显示，方便核对/抄给用户
      resetPw.error = '';
      copyText(pw, '已生成随机密码并复制到剪贴板');
    }

    function submitResetPassword() {
      if (!A) return;
      const who = resetPw.username;
      if (!who) return;
      const v = A.validatePassword(resetPw.newPassword || '', resetPw.confirmPassword || '');
      if (!v.ok) { resetPw.error = v.error; return; }
      const np = resetPw.newPassword;
      resetPw.error = '';
      A.changePassword(who, null, np).then(r => {
        if (!r.ok) { resetPw.error = r.error; return; }
        // 密文里带有可显示用的封装，改完要清掉旧的「已展开」状态
        delete revealedPw[who];
        cancelResetPassword();
        refreshUserList();
        copyText(np, `已重置「${who}」的密码，新密码已复制到剪贴板`);
        // 20261018e：把云端同步结果明确反馈给管理员——
        // 密码改完必须落到云端注册表，对方设备用新密码才能登录；否则只改了本机，对方仍报「账号或密码错误」。
        if (r.cloud && r.cloud.ok) {
          showToast(`已重置「${who}」的密码并同步到云端，对方设备可用新密码登录`, 'success');
        } else {
          const why = (r.cloud && r.cloud.error) ? ('（' + r.cloud.error + '）') : '';
          showToast('⚠️ 密码已在本地更新，但云端同步失败' + why + '。对方设备暂用旧密码登录；' +
            '请在「设置」配置 GitHub 令牌或管理员重置密钥后，点用户管理里的「保存设置」补传。', 'warn', 12000);
        }
      }).catch(e => { resetPw.error = '重置失败：' + (e && e.message ? e.message : e); });
    }

    /* ---------- 注册审核 ---------- */

    function approveUserByAdmin(u) {
      if (!A) return;
      const role = userModal.pendingRole[u.username] || (u.status === 'pending' ? 'user' : u.role);
      const r = A.approveUser(u.username, role);
      if (!r.ok) { showToast(r.error, 'error'); refreshUserList(); return; }
      refreshUserList();
      const code = r.approveCode || '';
      // 20261012e：以「注册表是否真的写成功」为准（不再用有没有配令牌想当然——
      // 令牌过期 / 写入失败时同样上不了云，那会儿必须退回准入码流程，否则对方永远登不上）。
      const syncP = r.sync ? Promise.resolve(r.sync) : Promise.resolve(null);
      syncP.then(sr => {
        const synced = !!(sr && sr.ok);
        if (synced) {
          // 20261016j：已写入云端，更新快照，不再显示「未保存」
          markAccountSynced(u.username);
          // 审核通过的同时账号已写入云端，对方设备登录时用账号密码直接读取、免准入码。
          // 不再强制弹准入码面板，避免诱导管理员去发码、用户去抄码。
          showToast(`已通过「${u.username}」并已同步到云端，对方现在可用账号密码直接登录（免准入码）`, 'success');
          return;
        }
        if (code) {
          const why = (sr && sr.error) ? ('（云端同步失败：' + sr.error + '）') : '';
          copyText(code, `已通过「${u.username}」，准入码已复制到剪贴板`);
          showApproveCodePanel({
            title: `已通过「${u.username}」的注册申请${why}`,
            desc: '本账号在这台设备上已直接生效。\n\n'
              + '⚠️ 云端注册表没有写上' + why + '，对方用别的手机 / 电脑时不会自动通过——'
              + '请务必把这串「准入码」发给他，他在登录页点「已通过审核？粘贴准入码」粘贴后，'
              + '用注册时设置的密码即可登录。不转发的话，他那边会一直提示「等待管理员审核」。',
            code: code
          });
        } else {
          showToast(`已通过「${u.username}」${sr && sr.error ? ('（云端同步失败：' + sr.error + '）') : ''}`, 'warn', 8000);
        }
      }).catch(() => {
        showToast(`已通过「${u.username}」`, 'success');
      });
    }

    function rejectUserByAdmin(u) {
      if (!A) return;
      const note = prompt(`驳回「${u.username}」的注册申请？可填写原因（可留空）：`, '');
      if (note == null) return;
      const r = A.rejectUser(u.username, note);
      if (!r.ok) { showToast(r.error, 'error'); return; }
      showToast(`已驳回「${u.username}」的注册申请`, 'success');
      refreshUserList();
      if (r.sync) {
        Promise.resolve(r.sync).then(sr => {
          if (sr && !sr.ok && !sr.skip) {
            showToast(`「${u.username}」的驳回状态未同步到云端：${sr.error || '写入失败'}`, 'warn', 8000);
          } else if (sr && sr.ok) {
            markAccountSynced(u.username);   // 20261016j：已自动上传，不再显示「未保存」
          }
        }).catch(() => {});
      }
    }

    function importRequestCode() {
      if (!A) return;
      const r = A.applyRequestCode(userModal.reqCode);
      if (!r.ok) { showToast(r.error, 'error'); return; }
      userModal.reqCode = '';
      refreshUserList();
      showToast(`已导入「${r.user.username}」的注册申请，请审核`, 'success');
    }

    /* ---------- 跨设备免码：云端注册表（GitHub）待审 ---------- */

    /** 从云端注册表拉待审名单（需管理员令牌）。失败静默，保留空列表走本地兜底。 */
    async function loadRemotePending() {
      remotePending.value = [];
      if (!A || !A.Sync || !A.Sync.isAdminConfigured || !A.Sync.isAdminConfigured()) return;
      remotePendingLoading.value = true;
      try {
        const r = await A.Sync.fetchPending();
        if (r && r.ok && Array.isArray(r.list)) {
          remotePending.value = r.list.map(x => ({ username: x.username, createdAt: x.createdAt || 0 }));
        }
      } catch (e) { /* 网络问题忽略 */ }
      finally { remotePendingLoading.value = false; }
    }

    /** 管理员一键通过：本地审核 + 自动同步到云端注册表，对方设备登录时直接读取、无需粘贴准入码 */
    async function approveRemoteByAdmin(item) {
      if (!A) return;
      if (!A.Sync || !A.Sync.isAdminConfigured || !A.Sync.isAdminConfigured()) {
        showToast('请先在「设置」填写 GitHub 令牌（仅管理员），才能把账号同步到云端注册表', 'error'); return;
      }
      const r = A.approveUser(item.username, 'user');
      if (!r || !r.ok) { showToast((r && r.error) || '通过失败', 'error'); return; }
      showToast(`已通过「${item.username}」，已同步到云端注册表，对方现在可直接登录（免准入码）`, 'success');
      await loadRemotePending();
      refreshUserList();
    }

    /** 管理员驳回：本地 + 同步云端注册表 */
    async function rejectRemoteByAdmin(item) {
      if (!A) return;
      if (!A.Sync || !A.Sync.isAdminConfigured || !A.Sync.isAdminConfigured()) {
        showToast('请先在「设置」填写 GitHub 令牌（仅管理员），才能同步云端注册表', 'error'); return;
      }
      const r = A.rejectUser(item.username);
      if (!r || !r.ok) { showToast((r && r.error) || '驳回失败', 'error'); return; }
      showToast(`已驳回「${item.username}」`, 'success');
      await loadRemotePending();
      refreshUserList();
    }

    /** 管理员手动把本机全部账号同步到云端注册表（用户管理面板按钮） */
    async function syncAllToRegistryByAdmin() {
      if (!A) return;
      if (!A.Sync || !A.Sync.isAdminConfigured || !A.Sync.isAdminConfigured()) {
        showToast('请先在「设置」填写 GitHub 令牌（仅管理员），才能同步云端注册表', 'error'); return;
      }
      showToast('正在同步本机账号到云端注册表…', 'info');
      const r = await A.syncAllToRegistry();
      if (!r || !r.ok) { showToast((r && r.error) || '同步失败', 'error'); return; }
      showToast(`已同步 ${r.count} 个账号到云端注册表`, 'success');
      await loadRemotePending();
      refreshUserList();
    }

    function showApproveCode(u) {
      if (!A) return;
      const r = A.approveCodeFor(u.username);
      if (!r.ok) { showToast(r.error, 'error'); return; }
      copyText(r.approveCode, '准入码已复制到剪贴板');
      showApproveCodePanel({
        title: `「${u.username}」的准入码`,
        desc: '把这串码发给对方，他在登录页点「已通过审核？粘贴准入码」粘贴后即可用注册时设置的密码登录。'
          + '码里同时带了他当前的审核状态、试用期与会员额度，粘贴后两边授权保持一致。',
        code: r.approveCode
      });
    }

    /** 管理员查看密码：按需从混淆存储还原，只放在内存里 */
    function toggleRevealPassword(u) {
      if (!A) return;
      if (revealedPw[u.username]) { delete revealedPw[u.username]; delete u._plain; return; }
      // batch15：改造前创建 / 由账号表导入的账号没有 pwSeal，明文根本不存在。
      // 这时不能只是干瞪眼——说明原因 + 直接把该行的「重置密码」面板展开，管理员设个新密码就能看了。
      if (!u.hasPassword) {
        showToast('「' + u.username + '」是改造前创建或由账号表导入的账号，系统里没有保存可显示的密码。已为你打开「重置密码」，设一个新密码后即可显示。', 'info', 6000);
        openResetPassword(u);
        return;
      }
      const r = A.revealPassword(u.username);
      if (!r.ok) { showToast(r.error, 'error'); return; }
      u._plain = r.password;
      revealedPw[u.username] = true;
    }

    function revealPendingPassword(p) {
      if (!A) return;
      const r = A.revealPassword(p.username);
      showToast(r.ok ? `「${p.username}」当前密码：${r.password}` : r.error, r.ok ? 'info' : 'error');
    }

    function copyPassword(u) {
      if (!A) return;
      const r = A.revealPassword(u.username);
      if (!r.ok) { showToast(r.error, 'error'); return; }
      copyText(r.password, `「${u.username}」的密码已复制`);
    }

    function toggleLoginLog(u) {
      expandedUser.value = expandedUser.value === u.username ? null : u.username;
    }

    /** 复制文本（优先用剪贴板 API，不可用时退回选中+execCommand） */
    function copyText(text, okMsg) {
      const done = () => showToast(okMsg || '已复制', 'success');
      const fail = () => showToast('复制失败，请手动选中复制', 'error');
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(fallback);
          return;
        }
      } catch (e) { /* 落到 fallback */ }
      fallback();
      function fallback() {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand('copy');
          document.body.removeChild(ta);
          ok ? done() : fail();
        } catch (e) { fail(); }
      }
    }

    function exportUsersTable() {
      if (!A) return;
      const blob = new Blob([A.exportUsers()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'stock-news-accounts-' + Store.today() + '.json';
      a.click();
      URL.revokeObjectURL(url);
      showToast('账号表已导出（含密码密文与登录记录，请妥善保管）', 'success');
    }

    function importUsersTable(e) {
      const file = e.target.files && e.target.files[0];
      if (!file || !A) return;
      const reader = new FileReader();
      reader.onload = () => {
        const r = A.importUsers(String(reader.result), 'merge');
        if (!r.ok) { showToast(r.error, 'error'); return; }
        showToast(`已导入账号表，当前共 ${r.count} 个账号`, 'success');
        refreshUserList();
      };
      reader.readAsText(file);
      e.target.value = '';
    }

    function openChangePassword() {
      userMenuOpen.value = false;
      if (!A || !A.user) return;
      pwModal.username = A.user.username;
      pwModal.oldPassword = ''; pwModal.newPassword = ''; pwModal.confirmPassword = '';
      pwModal.show = true;
    }

    function submitChangePassword() {
      if (!A) return;
      if (pwModal.newPassword !== pwModal.confirmPassword) { showToast('两次输入的新密码不一致', 'error'); return; }
      A.changePassword(pwModal.username, pwModal.oldPassword, pwModal.newPassword).then(r => {
        if (!r.ok) { showToast(r.error, 'error'); return; }
        pwModal.show = false;
        authUser.value = A.user;
        showToast('密码已修改', 'success');
      }).catch(e => showToast('修改失败：' + e.message, 'error'));
    }

    /* ===== 使用时长统计 + 登录 IP 归档 =====
     * 语义说明：
     *   · 时长只在「页面可见 + 5 分钟内有操作」时累计，挂机不计；每 30 秒落一次盘。
     *   · IP 通过第三方接口查询一次（结果缓存在会话里），**不受数据刷新暂停影响以外的干扰**：
     *     但为遵守既有「暂停后进入页面不自动发外部请求」的约定，暂停时不查询，该次登录记为「未获取到」。
     */
    let hbTimer = null;
    let hbLastAt = Date.now();
    let hbLastActive = Date.now();
    const HB_IDLE_MS = 5 * 60 * 1000;

    function hbMarkActive() { hbLastActive = Date.now(); }
    function hbTick() {
      const now = Date.now();
      const delta = Math.round((now - hbLastAt) / 1000);
      hbLastAt = now;
      if (!A || !A.touchSession || !A.session) return;
      if (document.hidden) return;
      if (delta <= 0) return;
      if (now - hbLastActive > HB_IDLE_MS) return;
      A.touchSession(Math.min(delta, 150));
    }
    ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach(ev => {
      window.addEventListener(ev, hbMarkActive, { passive: true });
    });
    document.addEventListener('visibilitychange', () => {
      hbLastAt = Date.now();
      if (!document.hidden) hbMarkActive();
    });
    window.addEventListener('beforeunload', hbTick);
    hbTimer = setInterval(hbTick, 30000);

    /** 登录后补写 IP / 设备（异步，失败不影响使用） */
    function syncLoginMeta() {
      if (!A || !A.syncLoginMeta) return;
      if (autoRefreshPaused()) return;   // 暂停时不发任何自动外部请求
      A.syncLoginMeta().catch(() => {});
    }

    // ===== Toast =====
    const toast = reactive({ show: false, msg: '', type: 'info', _t: null });
    function showToast(msg, type = 'info', ms = 2800) {
      toast.msg = msg;
      toast.type = type;
      toast.show = true;
      clearTimeout(toast._t);
      toast._t = setTimeout(() => (toast.show = false), ms);
    }

    // ===== 数据更新总开关（顶部「暂停」按钮） =====
    // 语义（20261007v 起）：全局「数据更新暂停」——暂停后，自动刷新、手动刷新行情、
    // 云同步、补价 一律停止发起任何外部请求/写入，供管理员安心做系统配置。
    // 恢复后自动刷新照常；手动刷新/同步/补价须恢复后方可操作。
    if (typeof D.settings.dataPaused !== 'boolean') D.settings.dataPaused = false;
    const dataPaused = computed({
      get: () => !!D.settings.dataPaused,
      set: (v) => { D.settings.dataPaused = !!v; }
    });
    /** 数据更新是否被暂停（自动 + 手动统一走这里判断） */
    function autoRefreshPaused() { return !!D.settings.dataPaused; }
    /** 暂停时为「手动」动作的统一守门：返回 true 表示「已拦截」，调用方应直接 return。
     *  silent=true 时不弹提示（供内部静默调用场景，如补价补算）。 */
    function guardDataUpdate(what, silent) {
      if (!dataPaused.value) return false;
      if (!silent) showToast(`数据更新已暂停：未执行${what || '数据更新'}。点顶部 ▶ 恢复后操作生效`, 'info');
      return true;
    }
    /** 被暂停时的统一提示（自动路径使用） */
    function pauseHint(what) {
      showToast(`已暂停数据更新：未执行${what || '数据更新'}。点顶部 ▶ 恢复后自动刷新将重新生效`, 'info');
    }
    function toggleDataPause() {
      dataPaused.value = !dataPaused.value;
      if (dataPaused.value) {
        showToast('已暂停数据更新（自动刷新、手动刷新行情、云同步、补价 全部停止）', 'info');
      } else {
        showToast('已恢复数据更新', 'success');
        if (currentPage.value === 'finance') autoLoadHotTopics();
        maybeAutoLoadBriefs(currentPage.value);
      }
    }

    // ===== 通用格式化 =====
    const allCategories = computed(() => D.settings.categories || Store.DEFAULT_CATEGORIES);

    function fmt(v) {
      if (v == null || v === '' || isNaN(v)) return '—';
      return (+v).toFixed(2);
    }
    function fmtPct(v) {
      if (v == null || v === '' || isNaN(v)) return '—';
      const n = +v;
      return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
    }
    /** 带正负号的金额（盈亏用；绝对价如市值仍用 fmt） */
    function fmtSigned(v) {
      if (v == null || v === '' || isNaN(v)) return '—';
      const n = +v;
      return (n > 0 ? '+' : '') + n.toFixed(2);
    }
    /** 日期 YYYY-MM-DD → YYYY年MM月DD日 */
    function fmtDateCN(dateStr) {
      if (!dateStr) return '';
      const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (m) return `${m[1]}年${m[2]}月${m[3]}日`;
      return dateStr;
    }
    function numClass(v) {
      if (v == null || v === '' || isNaN(v)) return 'muted';
      const n = +v;
      if (n > 0) return 'up';      // 正数：红
      if (n < 0) return 'down';    // 负数：绿
      return 'flat';
    }
    function pctClass(v) {
      if (v == null || v === '' || isNaN(v)) return 'muted';
      const n = +v;
      if (n > 0) return 'up';
      if (n < 0) return 'down';
      return 'flat';
    }

    // ===== 股票池财务字段格式化与计算 =====

    /** 金额(元) → 亿字符串，如 44516880421 → 445.17亿 */
    function fmtYi(v) {
      if (v == null || isNaN(v)) return '—';
      return (+v / 1e8).toFixed(2) + '亿';
    }
    /** 缩量/放量金额差值格式化：unit='amt'(元) 或 'vol'(股/手)，带符号 */
    function fmtShrinkVal(v, unit) {
      if (v == null || isNaN(v)) return '—';
      const a = Math.abs(v);
      const sign = v < 0 ? '-' : (v > 0 ? '+' : '');
      if (unit === 'amt') {
        if (a >= 1e8) return sign + (a / 1e8).toFixed(2) + '亿';
        if (a >= 1e4) return sign + (a / 1e4).toFixed(2) + '万';
        return sign + a.toFixed(0) + '元';
      }
      if (a >= 1e8) return sign + (a / 1e8).toFixed(2) + '亿手';
      if (a >= 1e4) return sign + (a / 1e4).toFixed(2) + '万手';
      return sign + a.toFixed(0) + '手';
    }
    /** 亿元数字 */
    function yiVal(v) {
      return v == null || isNaN(v) ? null : +(v / 1e8);
    }
    /** 数值相除工具（安全） */
    function ratio(a, b) {
      if (a == null || b == null || isNaN(a) || isNaN(b)) return null;
      if (+b === 0) return null;
      return +(+a / +b);
    }
    /**
     * 市值类比值计算。
     * 统一用「亿元」：总市值=totalMarketCap(亿)，净利润/扣非/营收=元→转亿（yiVal）。
     * 量纲必然自洽（亿 ÷ 亿 = 倍数），所以三个「市值比」**一律不再做任何缩放**：
     * 市净率(pbRatio) = 总市值 ÷ 净利润
     * 市扣率(pkRatio) = 总市值 ÷ 扣非净利润
     * 市营率(prRatio) = 总市值 ÷ 营业收入
     * 🔴 batch54：市净率/市扣率原先各有一个 `÷ 10` 的历史缩放，已按用户要求删除
     *    —— 它与量纲无关，会把 12.5 倍的市净率错显示成 1.25；改前请先确认三个字段
     *    的取值来源单位（市值=亿、财务三项=元后转亿），别再引入新的系数。
     * 市净同率(pyRatio) = 总市值 ÷ 净利同比增长率(profitYoY)
     * 市扣同率(pk2Ratio) = 总市值 ÷ 扣非净利同比增长率(kcfYoY)
     * 市营同率(prrRatio) = 总市值 ÷ 营收同比增长率(revenueYoY)
     * 市净环率(ph2Ratio) = 总市值 ÷ 净利环比增长率(hbGrowth)
     * 市扣环率(pkHbRatio) = 总市值 ÷ 扣非净利环比增长率(kcfHb)
     * 市营环率(phRatio) = 总市值 ÷ 营收环比增长率(revHb)
     */
    function sRatio(s) {
      const cap = s.totalMarketCap;
      const net = yiVal(s.netProfit);     // 净利润(亿)
      const kcf = yiVal(s.kcfjcxjlr);     // 扣非净利润(亿)
      const rev = yiVal(s.revenue);       // 营业收入(亿)
      const p = ratio(cap, net);           // 总市值/净利润
      const k = ratio(cap, kcf);           // 总市值/扣非净利润
      const pr = ratio(cap, rev);          // 总市值/营业收入
      // 三个「市值比」同口径：都是「市值(亿) ÷ 财务项(亿)」的倍数，不再有额外系数
      const pRatio = p != null ? +p.toFixed(2) : null;          // 市净率
      const kRatio = k != null ? +k.toFixed(2) : null;          // 市扣率
      const prRatio = pr != null ? +pr.toFixed(2) : null;       // 市营率
      // 市净同率 = 总市值 ÷ 净利同比增长率(profitYoY)
      const py = s.profitYoY != null && +s.profitYoY !== 0 ? +(+cap / +s.profitYoY).toFixed(2) : null;
      // 市扣同率 = 总市值 ÷ 扣非净利同比增长率(kcfYoY)
      const pk2 = s.kcfYoY != null && +s.kcfYoY !== 0 ? +(+cap / +s.kcfYoY).toFixed(2) : null;
      // 市营同率 = 总市值 ÷ 营收同比增长率(revenueYoY)
      const prrRatio = s.revenueYoY != null && +s.revenueYoY !== 0 ? +(+cap / +s.revenueYoY).toFixed(2) : null;
      // 市净环率 = 总市值 ÷ 净利环比增长率(hbGrowth)
      const ph2 = s.hbGrowth != null && +s.hbGrowth !== 0 ? +(+cap / +s.hbGrowth).toFixed(2) : null;
      // 市扣环率 = 总市值 ÷ 扣非净利环比增长率(kcfHb)
      const pkHb = s.kcfHb != null && +s.kcfHb !== 0 ? +(+cap / +s.kcfHb).toFixed(2) : null;
      // 市营环率 = 总市值 ÷ 营收环比增长率(revHb)
      const ph = s.revHb != null && +s.revHb !== 0 ? +(+cap / +s.revHb).toFixed(2) : null;
      return { pbRatio: pRatio, pkRatio: kRatio, pyRatio: py, pk2Ratio: pk2, phRatio: ph, prRatio, prrRatio, ph2Ratio: ph2, pkHbRatio: pkHb };
    }

    /**
     * 20261130e：实时行情兜底——腾讯行情失败时用东财 ulist 补齐 现价 / 涨跌幅 / 总市值(亿)。
     * 只补缺失字段，不覆盖已有值；「板块成分股」与「选股」刷新共用同一函数，保证字段口径一致。
     * 这里只补原始字段，派生列仍统一走 sRatio / poolVal，计算逻辑完全不变。
     */
    async function fillQuoteFallback(list, quotes) {
      const miss = (list || []).filter(s => s && s.code && (
        s.todayPrice == null || s.totalMarketCap == null || s.dailyChange == null
      ));
      if (!miss.length) return;
      let fb = {};
      try { fb = await StockAPI.getFallbackQuotes(miss.map(s => s.code)); } catch (e) { return; }
      for (const s of miss) {
        const q = fb[String(s.code).replace(/[^0-9]/g, '')];
        if (!q) continue;
        if (s.todayPrice == null && q.price != null) s.todayPrice = q.price;
        if (s.dailyChange == null && q.changePercent != null) s.dailyChange = q.changePercent;
        if (s.totalMarketCap == null && q.totalMarketCap != null) s.totalMarketCap = q.totalMarketCap;
      }
    }

    function parseStocks(val) {
      if (Array.isArray(val)) return val;
      if (typeof val === 'string') return StockAPI.parseStockInput(val);
      return [];
    }

    /** 从 stock 对象列表生成可读字符串 */
    function stocksText(val) {
      return parseStocks(val).map(s => s.name ? `${s.name}(${StockAPI.pureCode(s.code)})` : StockAPI.pureCode(s.code)).join(', ');
    }

    /** 取纯代码 */
    function pureCode(code) {
      return StockAPI.pureCode(code);
    }

    // ============================================================
    //  通用：收藏
    // ============================================================
    const favorites = computed(() => D.favorites || []);
    const sortedFavorites = computed(() => {
      const list = [...(D.favorites || [])];
      if (favSort.key === '__idx') {
        const dir = favSort.dir === 'asc' ? 1 : -1;
        const pos = new Map(list.map((s, i) => [s, i]));
        list.sort((a, b) => (pos.get(a) - pos.get(b)) * dir);
      } else if (favSort.key) {
        const dir = favSort.dir === 'asc' ? 1 : -1;
        list.sort((a, b) => compareForSort(a, b, favSort.key) * dir);
      } else {
        list.sort((a, b) => (b.favDate || '').localeCompare(a.favDate || ''));
      }
      return list;
    });
    function isFav(code) { return Store.isFavorite(code); }
    /** 收藏/取消收藏（股票对象）—— 保存完整股票字段，使收藏板块可展示与概念选股一致的字段 */
    function toggleFavorite(stock) {
      if (!stock || !stock.code) return;
      if (Store.isFavorite(stock.code)) {
        Store.removeFavorite(stock.code);
        showToast(`已取消收藏「${stock.name || stock.code}」`, 'success');
      } else {
        const fav = _newStock(stock);
        fav.favDate = Store.today();
        fav.note = '';
        // 添加当日股价快照：供「距添加」字段计算基准，且不会被后续行情刷新覆盖
        fav.favPrice = (stock.todayPrice != null && !isNaN(stock.todayPrice)) ? +stock.todayPrice : null;
        // 复制现有数据字段（若来源已带行情/财务数据则一并保存）
        const keys = ['industry','dailyChange','amplitude','capitalFlow','shareholderCount','prevShareholderCount','shareholder924',
          'profitYoY','revenueYoY','hbGrowth','kcfYoY','revHb','kcfHb','q24Rev','q24Kcf',
          'netProfit','kcfjcxjlr','revenue','totalMarketCap',
          'contractLiab','todayPrice','yearStartPrice','price924','yearChange','change924',
          'weekAgoClose','monthAgoClose','weekChange','monthChange','turnover',
          'yearHighPrice','yearLowPrice','favPrice'];
        keys.forEach(k => { if (stock[k] != null) fav[k] = stock[k]; });
        const ok = Store.addFavorite(fav);
        if (ok) showToast(`已收藏「${stock.name || stock.code}」`, 'success');
      }
    }
    function removeFavorite(code) {
      const f = (D.favorites || []).find(f => f.code === code);
      if (f && confirm(`确认取消收藏「${f.name || code}」？`)) {
        Store.removeFavorite(code);
        showToast('已取消收藏', 'success');
      }
    }
    function updateFavNote(fav, note) {
      Store.updateFavoriteNote(fav.id, note);
      showToast('备注已保存', 'success');
    }

    // ============================================================
    //  batch41：通用股票备注（所有表格都能填，且跨表共享）
    //  原先备注只挂在「收藏记录」上：非收藏表（股票池详情 / 概念选股板块详情 / 筛选 / 热门明细）
    //  的备注列渲染的是只读文本，用户在这些表里根本填不进去 —— 这正是「备注无法填写」的根因。
    //  现改为按「纯 6 位代码」统一存放在 D.stockNotes，任何表格都可直接编辑，且同一只股票
    //  在所有表里显示同一条备注；读取时回退老的 fav.note，历史数据不丢。
    // ============================================================
    /** 备注键：统一用纯 6 位数字代码，避免 sh600519 / 600519 被当成两只股票 */
    function _noteKey(code) {
      try { return StockAPI.pureCode(code) || String(code || ''); }
      catch (e) { return String(code || ''); }
    }
    /** 按代码找收藏记录（兼容带/不带市场前缀两种写法） */
    function _findFavByCode(code) {
      const k = _noteKey(code);
      return (D.favorites || []).find(x => x.code === code || _noteKey(x.code) === k) || null;
    }
    /** 读某只股票的备注：优先通用备注表，其次回退到收藏记录上的旧字段 */
    function stockNoteOf(code) {
      const k = _noteKey(code);
      if (!k) return '';
      const store = D.stockNotes || {};
      if (store[k] != null) return String(store[k]);
      if (store[code] != null) return String(store[code]);
      const f = _findFavByCode(code);
      return (f && f.note) ? String(f.note) : '';
    }
    /**
     * 写某只股票的备注（空内容 = 删除该备注）。
     * 同时同步到收藏记录上的 note 字段：老版本的收藏表/云端旧数据仍按该字段读取，保持向后兼容。
     */
    function setStockNote(code, text, opts) {
      const k = _noteKey(code);
      if (!k) return;
      const val = String(text == null ? '' : text).trim();
      if (!D.stockNotes) D.stockNotes = {};
      if (val) D.stockNotes[k] = val; else delete D.stockNotes[k];
      const f = _findFavByCode(code);
      if (f && f.note !== val) f.note = val;
      if (!opts || opts.quiet !== true) showToast(val ? '备注已保存' : '备注已清空', 'success');
    }
    /** 收藏距今天数 */
    function favDays(fav) {
      if (!fav.favDate) return null;
      return Store.daysSince(fav.favDate);
    }
    /**
     * 「距添加」：自加入收藏以来的涨跌幅(%)
     * 计算规则：(现价 - 添加当日股价) / 添加当日股价 × 100
     * 添加当日股价取自收藏快照字段 favPrice（收藏时写入，历史数据缺失时由刷新流程按收藏日期回填当日收盘价）。
     */
    function favGainPct(fav) {
      if (!fav) return null;
      const base = fav.favPrice;
      const cur = fav.todayPrice;
      if (base == null || cur == null || isNaN(base) || isNaN(cur) || !base) return null;
      return +(((cur - base) / base) * 100).toFixed(2);
    }
    /** 回填「添加当日股价」：缺失 favPrice 时，按收藏日期取当日收盘价（历史收藏同样适用） */
    async function ensureFavPrice(fav) {
      if (!fav || !fav.code || !fav.favDate) return;
      if (fav.favPrice != null && !isNaN(fav.favPrice)) return;
      try {
        // 收藏日若为非交易日则无K线，向后顺延 7 天取首个交易日收盘价
        const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const d0 = new Date(fav.favDate);
        const d1 = new Date(d0.getTime() + 7 * 86400000);
        const rows = await StockAPI.getKline(fav.code, ymd(d0), ymd(d1));
        const close = rows && rows.length ? rows[0].close : null;
        if (close != null && !isNaN(close)) {
          fav.favPrice = close;
          Store.save();
        }
      } catch (e) {
        console.debug('添加日股价回填失败', fav.code, e);
      }
    }
    // 收藏板块手动新增
    const favAddCode = ref('');
    const favAddName = ref('');
    const favAdding = ref(false);   // 请求U：名称反查需要联网，加上按钮 loading 态避免重复点击
    /* 请求U：以前这里强制「必须有代码」，且代码不经 inferPrefix 规范化（存进去的 '600519'
     * 没有 sh/sz 前缀 → 行情接口查不到 → 表现同样是「刷新不出数据」）。
     * 现在：① 只填名称也能加（走三级降级反查代码）；② 只填代码自动补市场前缀；③ 两者都填以代码为准。 */
    async function addFavoriteManual() {
      const rawCode = String(favAddCode.value || '').trim();
      const rawName = String(favAddName.value || '').trim();
      if (!rawCode && !rawName) { showToast('请输入股票代码或名称', 'error'); return; }
      favAdding.value = true;
      try {
        let code = rawCode ? StockAPI.inferPrefix(rawCode) : '';
        let name = rawName;
        if (!code && name) {
          showToast(`正在识别「${name}」...`, 'info');
          const pend = [{ name: name, code: '' }];
          await StockAPI.resolveStockNames(pend);
          if (pend[0].code) { code = pend[0].code; name = pend[0].name || name; }
        }
        if (!code) {
          showToast(`未能识别「${rawName || rawCode}」，请检查名称或改用 6 位代码`, 'error');
          return;
        }
        // 手动添加也用完整字段结构，便于表格展示一致字段
        const fav = _newStock({ code, name: name || code });
        fav.favDate = Store.today();
        fav.note = '';
        const ok = Store.addFavorite(fav);
        if (ok) {
          showToast(`已收藏「${name || code}」`, 'success');
          favAddCode.value = '';
          favAddName.value = '';
        } else {
          showToast('该股票已在收藏中', 'info');
        }
      } catch (e) {
        showToast('添加失败：' + (e && e.message ? e.message : e), 'error');
      } finally {
        favAdding.value = false;
      }
    }
    // ============================================================
    //  收藏概念字段表（概念 + 备选股票，置于收藏板块上方）
    // ============================================================
    /** 补全单只股票的财务/股东/历史价数据（东财，best-effort）。供收藏/股票池/热门表刷新复用。 */
    async function enrichStockFinancials(s) {
      if (!s || !s.code) return;
      try {
        const [flow, fin] = await Promise.all([
          StockAPI.getCapitalFlow(s.code),
          StockAPI.getFinance(s.code)
        ]);
        if (flow != null) s.capitalFlow = flow;
        if (fin.profitYoY != null) s.profitYoY = fin.profitYoY;
        if (fin.revenueYoY != null) s.revenueYoY = fin.revenueYoY;
        if (fin.hbGrowth != null) s.hbGrowth = fin.hbGrowth;
        if (fin.kcfYoY != null) s.kcfYoY = fin.kcfYoY;
        if (fin.revHb != null) s.revHb = fin.revHb;
        if (fin.kcfHb != null) s.kcfHb = fin.kcfHb;
        if (fin.netProfit != null) s.netProfit = fin.netProfit;
        if (fin.kcfjcxjlr != null) s.kcfjcxjlr = fin.kcfjcxjlr;
        if (fin.revenue != null) s.revenue = fin.revenue;
        if (fin.contractLiab != null) s.contractLiab = fin.contractLiab;
        if (fin.shareholderCount != null) s.shareholderCount = fin.shareholderCount;
        if (fin.prevShareholderCount != null) s.prevShareholderCount = fin.prevShareholderCount;
        if (fin.shareholder924 != null) s.shareholder924 = fin.shareholder924;
      } catch (e) { console.warn('财务数据获取失败', s.code, e); }
      try {
        const q24 = await StockAPI.getQuarterlyFinance(s.code);
        if (q24.q24Rev != null) s.q24Rev = q24.q24Rev;
        if (q24.q24Kcf != null) s.q24Kcf = q24.q24Kcf;
      } catch (e) { console.warn('季报对比获取失败', s.code, e); }
      // 涨停统计（去年/今年，腾讯日线按自然年数，best-effort）：独立 try，失败不影响其他字段
      try {
        const lu = await StockAPI.computeLimitUp(s.code);
        if (lu.ztLastYear != null) s.ztLastYear = lu.ztLastYear;
        if (lu.ztThisYear != null) s.ztThisYear = lu.ztThisYear;
      } catch (e) { console.warn('涨停统计获取失败', s.code, e); }
      // 历史价：优先「一次请求取四项」（getHistoryBundle，请求量降为 1/3），
      // 取不到的项再逐项兜底。各项独立 try —— 原先四项挤在同一个 try 里，
      // 只要 getYearStartPrice 抛异常，后面三项就永远不会执行，六个字段全部空白。
      try {
        const hb = await StockAPI.getHistoryBundle(s.code);
        if (hb) {
          if (hb.yearStartPrice != null) s.yearStartPrice = hb.yearStartPrice;
          if (hb.price924 != null) s.price924 = hb.price924;
          if (hb.yearHighPrice != null) s.yearHighPrice = hb.yearHighPrice;
          if (hb.yearLowPrice != null) s.yearLowPrice = hb.yearLowPrice;
          if (hb.yearHighDate != null) s.yearHighDate = hb.yearHighDate;
          if (hb.yearLowDate != null) s.yearLowDate = hb.yearLowDate;
          if (hb.weekAgoClose != null) s.weekAgoClose = hb.weekAgoClose;
          if (hb.monthAgoClose != null) s.monthAgoClose = hb.monthAgoClose;
          if (hb.volShrinkD3 != null) s.volShrinkD3 = hb.volShrinkD3;
          if (hb.volShrinkD2 != null) s.volShrinkD2 = hb.volShrinkD2;
          if (hb.volShrinkD1 != null) s.volShrinkD1 = hb.volShrinkD1;
          if (hb.volShrinkD0 != null) s.volShrinkD0 = hb.volShrinkD0;
          if (hb.volShrink3d != null) s.volShrink3d = hb.volShrink3d;
          if (hb.volShrink3dSum != null) s.volShrink3dSum = hb.volShrink3dSum;
          if (hb.volShrinkUnit != null) s.volShrinkUnit = hb.volShrinkUnit;
          for (const k of ['rsBreak', 'rsVol', 'rsStrong', 'rsReso', 'rsPull', 'rsRight', 'volRatio', 'limitUpStreak']) {
            if (hb[k] != null) s[k] = hb[k];
          }
        }
      } catch (e) { console.warn('历史价批量获取失败', s.code, e); }
      // 右侧信号：大盘环境（全局，按日缓存）+ 板块配合（完整版：龙头涨停+梯队，best-effort）
      try { const env = await StockAPI.getMarketEnv(); if (env) s.rsEnv = env; } catch (e) { /* 忽略 */ }
      try { const sp = await StockAPI.getStockSectorProfile(s.code); if (sp) s.rsSector = sp; } catch (e) { /* 忽略 */ }
      if (s.yearStartPrice == null) {
        try {
          const yp = await StockAPI.getYearStartPrice(s.code);
          if (yp != null) s.yearStartPrice = yp;
        } catch (e) { console.warn('年初价获取失败', s.code, e); }
      }
      if (s.price924 == null) {
        try {
          const p924 = await StockAPI.get924Price(s.code);
          if (p924 != null) s.price924 = p924;
        } catch (e) { console.warn('924价获取失败', s.code, e); }
      }
      if (s.yearHighPrice == null || s.yearLowPrice == null) {
        try {
          const yhl = await StockAPI.getYearHighLow(s.code);
          if (yhl) {
            if (yhl.high != null) s.yearHighPrice = yhl.high;
            if (yhl.low != null) s.yearLowPrice = yhl.low;
          }
        } catch (e) { console.warn('今年高低价获取失败', s.code, e); }
      }
      // 所属行业 / 主营构成（best-effort，仅在缺失时请求，避免重复拉取）
      try {
        if (!s.industry) {
          const ind = await StockAPI.getIndustry(s.code);
          if (ind) s.industry = ind;
        }
      } catch (e) { console.warn('行业获取失败', s.code, e); }
      try {
        if (!s.mainBusiness) {
          const mb = await StockAPI.getMainBusiness(s.code);
          if (mb) s.mainBusiness = mb;
        }
      } catch (e) { console.warn('主营构成获取失败', s.code, e); }
      if (s.todayPrice && s.yearStartPrice) {
        s.yearChange = +(((s.todayPrice - s.yearStartPrice) / s.yearStartPrice) * 100).toFixed(2);
      }
      if (s.todayPrice && s.price924) {
        s.change924 = +(((s.todayPrice - s.price924) / s.price924) * 100).toFixed(2);
      }
      // 一周涨跌 / 一月涨跌：现价 vs 5 / 20 个交易日前收盘价
      if (s.todayPrice && s.weekAgoClose) {
        s.weekChange = +(((s.todayPrice - s.weekAgoClose) / s.weekAgoClose) * 100).toFixed(2);
      }
      if (s.todayPrice && s.monthAgoClose) {
        s.monthChange = +(((s.todayPrice - s.monthAgoClose) / s.monthAgoClose) * 100).toFixed(2);
      }
    }

    // 刷新收藏股票行情与财务数据
    const favRefreshing = ref(false);
    async function refreshFavorites() {
      const favs = D.favorites || [];
      if (!favs.length) { showToast('暂无收藏股票', 'error'); return; }
      favRefreshing.value = true;
      showToast('正在刷新收藏行情...', 'info');
      try {
        // 1) 实时行情（腾讯）
        let quotes = {};
        try { quotes = await StockAPI.getQuotes(favs.map(f => f.code).filter(Boolean)); }
        catch (e) { console.warn('收藏行情刷新失败', e); }
        for (const f of favs) {
          const q = quotes[f.code];
          if (q) {
            f.name = f.name || q.name;
            f.dailyChange = q.changePercent;
            f.amplitude = q.amplitude;
            f.turnover = q.turnover;
            f.todayPrice = q.price || f.todayPrice;
            if (q.totalMarketCap) f.totalMarketCap = q.totalMarketCap;
          }
        }
        showToast('行情已刷新，正在获取财务数据...', 'info');
        // 2) 财务/股东数据（东财，best-effort，复用共享补全逻辑）
        for (let i = 0; i < favs.length; i++) {
          // 「距添加」基准价缺失时（如历史收藏/手动添加），按收藏日期回填当日收盘价
          await ensureFavPrice(favs[i]);
          await enrichStockFinancials(favs[i]);
        }
        showToast('收藏行情已刷新', 'success');
      } catch (e) {
        showToast('刷新失败，请重试', 'error');
        console.warn('收藏刷新异常', e);
      } finally {
        favRefreshing.value = false;
      }
    }

    // ============================================================
    //  页面1：新闻追踪
    // ============================================================
    const newsFilter = reactive({ keyword: '', category: '', customTag: '' });

    // ---- 联网搜索（豆包） ----
    // 原「自定义标记 / 散户参考」输入框只能在本页已录入的新闻里筛选，查不到外部信息；
    // 这里把同一个输入框接上豆包联网搜索：输入关键词后点「🫘 豆包搜索」（或回车）即用该
    // 关键词打开豆包，同时保留原有的本页筛选行为，不丢能力。
    const DOUBAO_SEARCH_BASE = 'https://www.doubao.com/chat/?q=';
    /** 复制文本（优先 clipboard API，失败退回 execCommand），返回是否成功 */
    function copyPlainText(text) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).catch(function () { /* 忽略：仅为兜底便利 */ });
          return true;
        }
      } catch (e) { /* 落到 execCommand */ }
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch (e) { return false; }
    }
    /**
     * 用关键词打开豆包联网搜索（新标签页）。
     * 之所以额外复制一遍关键词：豆包是单页应用，若浏览器/豆包版本忽略了 URL 里的 q 参数，
     * 用户仍可直接粘贴继续搜索，不会白点一次。
     */
    function doubaoSearch(keyword) {
      const q = String(keyword != null ? keyword : newsFilter.customTag || '').trim();
      if (!q) { showToast('请先输入要联网搜索的关键词', 'error'); return; }
      const url = DOUBAO_SEARCH_BASE + encodeURIComponent(q);
      let win = null;
      try { win = window.open(url, '_blank', 'noopener,noreferrer'); } catch (e) { win = null; }
      copyPlainText(q);
      if (!win) {
        showToast('浏览器拦截了新窗口，关键词已复制，请手动打开豆包粘贴搜索', 'warn');
        return;
      }
      showToast(`已打开豆包搜索「${q}」（关键词也已复制，可直接粘贴）`, 'success');
    }

    // 财经推送：右侧嵌入财经网页（与 Store 数据同源，自动持久化）
    const financePush = Store.data.financePush;
    function toggleFinanceLock() {
      if (!financePush.locked) {
        // 锁定：需先有网址
        if (!financePush.url || !financePush.url.trim()) {
          showToast('请先输入财经网址再锁定', 'error');
          return;
        }
        financePush.url = financePush.url.trim();
        financePush.locked = true;
        showToast('已锁定，财经网页已固定', 'success');
      } else {
        financePush.locked = false;
        showToast('已解锁财经推送', 'info');
      }
    }

    // 财经推送页面：推送新闻到「新闻追踪」
    const financePushNews = reactive({
      content: '',          // 新闻内容（必填）
      url: '',              // 来源链接（可选）
      date: Store.today(),  // 新闻日期
      category: '',         // 概念分类（可选）
      relatedStocks: [],    // 关联股票 [{name, code}]
      stockSearch: '',
      suggestions: [],
      _searchTimer: null
    });
    function onFinanceStockSearch() {
      clearTimeout(financePushNews._searchTimer);
      const kw = financePushNews.stockSearch.trim();
      if (!kw) { financePushNews.suggestions = []; return; }
      financePushNews._searchTimer = setTimeout(async () => {
        try {
          const results = await StockAPI.searchStocks(kw);
          const exist = new Set((financePushNews.relatedStocks || []).map(s => s.code));
          financePushNews.suggestions = results
            .filter(r => r.type === 'GP-A' || r.type === 'GP-S' || !r.type)
            .filter(r => !exist.has(r.code)).slice(0, 8);
        } catch (e) { financePushNews.suggestions = []; }
      }, 300);
    }
    function addFinanceStock(s) {
      if (!Array.isArray(financePushNews.relatedStocks)) financePushNews.relatedStocks = [];
      if (!financePushNews.relatedStocks.find(x => x.code === s.code)) {
        financePushNews.relatedStocks.push({ name: s.name, code: s.code });
      }
      financePushNews.stockSearch = '';
      financePushNews.suggestions = [];
    }
    function removeFinanceStock(idx) {
      if (Array.isArray(financePushNews.relatedStocks)) financePushNews.relatedStocks.splice(idx, 1);
    }
    function pushFinanceNews() {
      const content = (financePushNews.content || '').trim();
      if (!content) { showToast('请输入新闻内容', 'error'); return; }
      const url = (financePushNews.url || '').trim();
      const fullContent = url ? `🔗 ${url}\n${content}` : content;
      const item = {
        date: financePushNews.date || Store.today(),
        content: fullContent,
        conceptCategory: '',
        industryCategory: '',
        customTag: '',
        relatedStocks: (financePushNews.relatedStocks || []).map(s => ({ name: s.name, code: s.code })),
        category: financePushNews.category || '',
        newsDayPrice: null, price924: null, todayPrice: null
      };
      item.daysSince = Store.daysSince(item.date);
      const added = Store.addNews(item);
      fillPriceForNews(added, true);
      showToast('已推送到新闻追踪', 'success');
      // 重置表单（保留日期）
      financePushNews.content = '';
      financePushNews.url = '';
      financePushNews.relatedStocks = [];
      financePushNews.category = '';
      financePushNews.stockSearch = '';
      financePushNews.suggestions = [];
    }
    const selectedNewsIds = ref([]);
    const sortKey = ref('daysSince');
    const sortDir = ref('desc');
    const priceLoading = ref(false);

    /* batch68：新闻统计时间段（与全球信息页统计分析模块同款同逻辑）。
     * 默认「昨天 15:00 → 现在」；输入框改动不即时生效，点「刷新」按该时间段筛选列表，
     * 点「重置」恢复默认并立即生效。新闻条目只有日期（YYYY-MM-DD），故按起止各自的日期做闭区间过滤。 */
    const newsWinStart = ref('');
    const newsWinEnd = ref('');
    const newsWinApplied = reactive({ start: '', end: '' });
    function resetNewsWin() {
      const HT = ht_();
      if (!HT || !HT.defaultWindowStart) { newsWinStart.value = ''; newsWinEnd.value = ''; newsWinApplied.start = ''; newsWinApplied.end = ''; return; }
      newsWinStart.value = HT.toLocalInputValue(HT.defaultWindowStart());
      newsWinEnd.value = HT.toLocalInputValue(HT.defaultWindowEnd());
      newsWinApplied.start = newsWinStart.value;
      newsWinApplied.end = newsWinEnd.value;
    }
    function applyNewsWin() {
      newsWinApplied.start = newsWinStart.value;
      newsWinApplied.end = newsWinEnd.value;
      showToast('已按时间段筛选：共 ' + filteredNews.value.length + ' 条新闻', 'success');
    }
    const newsWinText = computed(() => {
      const HT = ht_();
      if (!HT || !HT.fromLocalInputValue || !HT.fmtWindowCN) return '';
      const s = HT.fromLocalInputValue(newsWinApplied.start);
      const e = HT.fromLocalInputValue(newsWinApplied.end);
      if (!s || !e) return '';
      return HT.fmtWindowCN(s.getTime()) + ' - ' + HT.fmtWindowCN(e.getTime());
    });
    resetNewsWin();

    // 起止 datetime 值 → 'YYYY-MM-DD'（用于与新闻条目的 date 字段比较）
    function newsWinDateStr(v) {
      if (!v || v.length < 10) return '';
      return v.slice(0, 10);
    }

    const filteredNews = computed(() => {
      let list = D.news;
      // batch68：新闻统计时间段（开始~结束闭区间，与全球信息页统计窗口同口径；按日期比较）
      const sd = newsWinDateStr(newsWinApplied.start);
      const ed = newsWinDateStr(newsWinApplied.end);
      if (sd) list = list.filter(n => String(n.date || '') >= sd);
      if (ed) list = list.filter(n => String(n.date || '') <= ed);
      if (newsFilter.category) list = list.filter(n => n.category === newsFilter.category);
      if (newsFilter.customTag) {
        const kw = newsFilter.customTag.toLowerCase();
        list = list.filter(n => (n.customTag || '').toLowerCase().includes(kw));
      }
      if (newsFilter.keyword) {
        const kw = newsFilter.keyword.toLowerCase();
        list = list.filter(n =>
          (n.content || '').toLowerCase().includes(kw) ||
          stocksText(n.relatedStocks).toLowerCase().includes(kw) ||
          (n.conceptCategory || '').toLowerCase().includes(kw) ||
          (n.industryCategory || '').toLowerCase().includes(kw) ||
          (n.customTag || '').toLowerCase().includes(kw)
        );
      }
      return list;
    });

    const sortedNews = computed(() => {
      const list = [...filteredNews.value];
      const k = sortKey.value;
      const dir = sortDir.value === 'asc' ? 1 : -1;
      list.sort((a, b) => {
        let va = a[k], vb = b[k];
        if (k === 'daysSince') {
          va = Store.daysSince(a.date);
          vb = Store.daysSince(b.date);
        }
        va = parseFloat(va);
        vb = parseFloat(vb);
        if (isNaN(va)) va = dir > 0 ? Infinity : -Infinity;
        if (isNaN(vb)) vb = dir > 0 ? Infinity : -Infinity;
        return (va - vb) * dir;
      });
      return list;
    });

    function sortBy(key) {
      if (sortKey.value === key) {
        sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc';
      } else {
        sortKey.value = key;
        sortDir.value = 'desc';
      }
    }
    function sortIcon(key) {
      if (sortKey.value !== key) return '⇅';
      return sortDir.value === 'asc' ? '↑' : '↓';
    }

    // 选择相关
    const allNewsSelected = computed(() =>
      filteredNews.value.length > 0 && selectedNewsIds.value.length === filteredNews.value.length
    );
    function toggleSelectAll(e) {
      if (e.target.checked) {
        selectedNewsIds.value = filteredNews.value.map(n => n.id);
      } else {
        selectedNewsIds.value = [];
      }
    }
    function invertSelection() {
      const all = new Set(filteredNews.value.map(n => n.id));
      const sel = new Set(selectedNewsIds.value);
      selectedNewsIds.value = [...all].filter(id => !sel.has(id));
    }
    function selectAllNews() {
      selectedNewsIds.value = filteredNews.value.map(n => n.id);
    }
    function clearSelection() {
      selectedNewsIds.value = [];
    }
    function deleteSelectedNews() {
      if (!selectedNewsIds.value.length) return;
      if (!confirm(`确认删除选中的 ${selectedNewsIds.value.length} 条新闻？`)) return;
      Store.deleteNewsBatch(selectedNewsIds.value);
      selectedNewsIds.value = [];
      showToast('已删除选中新闻', 'success');
    }

    // 新闻增删改
    const newsModal = reactive({
      show: false,
      isEdit: false,
      data: {},
      stockSearch: '',
      suggestions: [],
      _searchTimer: null
    });
    function openAddNews() {
      newsModal.isEdit = false;
      newsModal.data = {
        date: Store.today(),
        content: '',
        conceptCategory: '',
        industryCategory: '',
        customTag: '',
        relatedStocks: [],
        category: '',
        newsDayPrice: null,
        price924: null,
        todayPrice: null
      };
      newsModal.stockSearch = '';
      newsModal.suggestions = [];
      newsModal.show = true;
    }
    function editNews(item) {
      newsModal.isEdit = true;
      newsModal.data = JSON.parse(JSON.stringify(item));
      // 确保 relatedStocks 是数组
      if (!Array.isArray(newsModal.data.relatedStocks)) {
        newsModal.data.relatedStocks = parseStocks(newsModal.data.relatedStocks);
      }
      newsModal.stockSearch = '';
      newsModal.suggestions = [];
      newsModal.show = true;
    }

    // 股票联想搜索（防抖）
    function onStockSearchInput() {
      clearTimeout(newsModal._searchTimer);
      const kw = newsModal.stockSearch.trim();
      if (!kw) { newsModal.suggestions = []; return; }
      newsModal._searchTimer = setTimeout(async () => {
        const results = await StockAPI.searchStocks(kw);
        // 过滤已添加的
        const exist = new Set((newsModal.data.relatedStocks || []).map(s => s.code));
        newsModal.suggestions = results.filter(r => r.type === 'GP-A' || r.type === 'GP-S' || !r.type).filter(r => !exist.has(r.code)).slice(0, 8);
      }, 300);
    }
    function addStock(s) {
      if (!Array.isArray(newsModal.data.relatedStocks)) newsModal.data.relatedStocks = [];
      if (!newsModal.data.relatedStocks.find(x => x.code === s.code)) {
        newsModal.data.relatedStocks.push({ name: s.name, code: s.code });
      }
      newsModal.stockSearch = '';
      newsModal.suggestions = [];
    }
    function removeStock(idx) {
      if (Array.isArray(newsModal.data.relatedStocks)) {
        newsModal.data.relatedStocks.splice(idx, 1);
      }
    }
    function closeStockSuggestions() {
      setTimeout(() => { newsModal.suggestions = []; }, 200);
    }

    function saveNews() {
      if (!newsModal.data.content || !newsModal.data.content.trim()) {
        showToast('请输入新闻内容', 'error');
        return;
      }
      if (!newsModal.data.date) {
        showToast('请选择日期', 'error');
        return;
      }
      const d = newsModal.data;
      // 确保 relatedStocks 是数组
      if (!Array.isArray(d.relatedStocks)) d.relatedStocks = parseStocks(d.relatedStocks);
      // 计算距今
      d.daysSince = Store.daysSince(d.date);
      if (newsModal.isEdit) {
        const original = D.news.find(n => n.id === d.id);
        const oldStockStr = original ? stocksText(original.relatedStocks) : '';
        const newStockStr = stocksText(d.relatedStocks);
        // 若关联股票变化，清空旧股价，避免刷新时仍显示旧股票的价位
        if (original && oldStockStr !== newStockStr) {
          d.newsDayPrice = null;
          d.price924 = null;
          d.todayPrice = null;
          d.todayChange = null;
          d.changeSinceNews = null;
          d.changeSince924 = null;
        }
        Store.updateNews(d.id, d);
        showToast('已更新', 'success');
        // 关联股票变化后自动补全新股价
        if (oldStockStr !== newStockStr) {
          const updated = D.news.find(n => n.id === d.id);
          if (updated) fillPriceForNews(updated, true);
        }
      } else {
        delete d.id;
        const item = Store.addNews(d);
        // 异步补全股价
        fillPriceForNews(item, true);
        // 手动添加：若已配置 AI 且四字段为空，自动请 AI 填写「新闻解读参考/利好利空/散户参考/核心股票」
        if (aiConfigured.value && !d.conceptCategory && !d.industryCategory && !d.customTag) {
          autoInterpretAfterAdd(item);
          showToast('已添加，AI 正在生成解读…', 'success');
        } else {
          showToast('已添加', 'success');
        }
      }
      newsModal.show = false;
    }
    function deleteNews(id) {
      if (!confirm('确认删除该条新闻？')) return;
      Store.deleteNews(id);
      showToast('已删除', 'success');
    }

    // ---------- AI 新闻解读（OpenAI 兼容；经可选代理 Worker 转发以绕过浏览器 CORS）----------
    const aiGenerating = ref(false);
    // 配置了「代理地址」时，Key 由 Worker 服务端注入（可留空）；否则需本机 Key。
    const aiConfigured = computed(() =>
      !!(D.settings.aiEndpoint && D.settings.aiEndpoint.trim()) &&
      !!(D.settings.aiModel && D.settings.aiModel.trim()) &&
      !!(D.settings.aiProxy && D.settings.aiProxy.trim() || D.settings.aiKey && D.settings.aiKey.trim())
    );

    /**
     * 网络层探针：`mode: 'no-cors'` 的请求不发 CORS 预检、也不校验响应头，
     * 因此「能拿到 opaque 响应」= 网络层通（问题只可能在 CORS 或业务层）；
     * 「超时 / 直接 reject」= 网络层根本不通（域名被拦截、DNS 失败、断网）。
     *
     * 这是浏览器里唯一能区分「被墙」与「真 CORS」的办法——
     * 两种情况下正式 fetch 都只抛一个笼统的 `TypeError: Failed to fetch`。
     * 实测见 `_repo_tmp/probe-nocors.mjs`：DeepSeek/硅基流动 → resolved(139~934ms)；
     * api.openai.com → 8s 超时；不存在的域名 → 281ms reject。
     */
    async function probeEndpointReachable(url, timeoutMs) {
      const ms = timeoutMs || 8000;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), ms);
        try {
          await fetch(url, { method: 'GET', mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
          return { ok: true };
        } finally { clearTimeout(timer); }
      } catch (e) {
        const msg = (e && e.message) ? e.message : String(e);
        const aborted = (e && e.name === 'AbortError') || /abort/i.test(msg);
        return { ok: false, timeout: aborted, error: msg };
      }
    }

    /** 把 HTTP 状态码翻译成一句人话提示 */
    function aiStatusHint(code) {
      if (code === 401 || code === 403) return '（密钥无效或无权限：核对 API Key，并确认账号已开通该模型）';
      if (code === 404) return '（地址写错：要填到 /v1/chat/completions 这一级，不要只填域名）';
      if (code === 408 || code === 504) return '（对方超时）';
      if (code === 429) return '（触发限流或余额不足）';
      if (code >= 500) return '（对方服务端异常，稍后重试）';
      return '';
    }

    /**
     * 正式请求抛 `Failed to fetch` 时再跑一次探针，给出**准确**的原因与对策。
     * 旧版本不管三七二十一都说「多为 CORS」并把用户推去部署 Worker，
     * 但实测国内五家（DeepSeek / 硅基流动 / 智谱 / 阿里百炼 / Kimi）浏览器直连全都通，
     * 真正失败的绝大多数是「填了境外地址、域名被墙」，此时部署代理也未必管用。
     */
    async function explainAiFetchFailure(target, useProxy) {
      const net = await probeEndpointReachable(target, 8000);
      if (useProxy) {
        if (net.ok) {
          return 'AI 代理 Worker 可达，但浏览器仍报跨域（CORS）：请确认 Worker 代码已正确返回 '
            + '`Access-Control-Allow-Origin` 响应头（本仓库 worker/ai-proxy.js 已含此头），并重新部署 Worker。';
        }
        return '连不上 AI 代理 Worker：请检查「AI 代理地址」是否填对、Worker 是否已部署、以及它是否可达。';
      }
      if (net.ok) {
        return '浏览器跨域（CORS）拦截：这个地址网络能连通，但不允许网页直接调用。'
          + '这些 OpenAI 兼容接口（含智谱 / DeepSeek / 硅基流动 / 阿里百炼 / Kimi）默认都不返回 CORS 头，'
          + '浏览器无法直接调用。解决办法：部署 worker/ai-proxy.js（Cloudflare Worker）作为代理，'
          + '在「设置 → AI 解读」里填「AI 代理地址」，由服务端转发并隐藏 Key。';
      }
      if (net.timeout) {
        return '连不上这个地址（8 秒内无任何响应），该域名在当前网络多半被拦截。这不是 CORS 问题——可在「AI 代理地址」填 Cloudflare 代理 Worker 转发。';
      }
      return '这个地址解析不到，或当前网络已断开（' + net.error + '）：请检查地址是否拼错、网络是否正常。';
    }

    /** 通用 OpenAI 兼容调用；返回 { ok, content } 或 { ok:false, error }
     *  opts: { timeoutMs, maxTokens, cfg:{endpoint,key,model} } —— cfg 用于「测试连接」时不落库地试算 */
    async function callOpenAICompat(messages, opts) {
      const o = opts || {};
      const c = o.cfg || {};
      const pick = (k, fallback) => (c[k] != null ? String(c[k]) : fallback);
      const endpoint = pick('endpoint', D.settings.aiEndpoint || '').trim();
      const key = pick('key', D.settings.aiKey || '').trim();
      const model = pick('model', D.settings.aiModel || '').trim();
      const proxy = pick('proxy', D.settings.aiProxy || '').trim();
      // 代理模式：请求发往 Worker（target），由它转发到真实上游并注入 Key；浏览器不再需要 Key。
      const useProxy = !!proxy;
      const target = useProxy
        ? (proxy.replace(/\/+$/, '') + '/proxy?up=' + encodeURIComponent(endpoint))
        : endpoint;
      if (!endpoint || !model || (!key && !useProxy)) {
        return { ok: false, error: '未配置 AI 接口（设置 → AI 解读：需填写 API 地址、模型' + (useProxy ? '' : '、密钥') + (useProxy ? '，或在「AI 代理地址」里填 Worker 地址' : '') + '）' };
      }
      const timeoutMs = o.timeoutMs || 60000;
      const body = { model, messages, temperature: 0.6, stream: false };
      if (o.maxTokens) body.max_tokens = o.maxTokens;
      // 慢响应兜底：15 秒还没动静就先并行探一次网络层。
      // 若探针判定「根本连不上」，立刻中止请求 —— 被墙的地址不必让用户干等满 60 秒。
      // 代理模式下探的是 Worker 地址（应当可达），非代理模式探真实上游。
      let netVerdict = '';
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        const slowTimer = setTimeout(function () {
          probeEndpointReachable(target, 6000).then(function (net) {
            if (net.ok) return;
            netVerdict = net.timeout
              ? (useProxy
                  ? '连不上 AI 代理 Worker（无任何响应）：请检查「AI 代理地址」是否填对、Worker 是否已部署。'
                  : '连不上这个地址（无任何响应），该域名在当前网络多半被拦截。这不是 CORS 问题，部署代理也未必能解决——可在「AI 代理地址」填 Cloudflare 代理 Worker。')
              : '这个地址解析不到，或当前网络已断开（' + net.error + '）：请检查地址是否拼错、网络是否正常。';
            try { ctrl.abort(); } catch (e) { /* ignore */ }
          }).catch(function () { /* 探针自身失败不影响主流程 */ });
        }, 15000);
        let r;
        try {
          const headers = { 'Content-Type': 'application/json' };
          // 代理模式：仅当本机填了 Key 才带 Authorization（Worker 优先用服务端 Secret，没有则回退透传）。
          if (key) headers['Authorization'] = 'Bearer ' + key;
          r = await fetch(target, {
            method: 'POST',
            signal: ctrl.signal,
            headers,
            body: JSON.stringify(body)
          });
        } finally { clearTimeout(timer); clearTimeout(slowTimer); }
        if (!r.ok) {
          let detail = '';
          try { detail = (await r.text()).slice(0, 200); } catch (e) {}
          return {
            ok: false, status: r.status,
            error: 'AI 接口返回 ' + r.status + aiStatusHint(r.status) + (detail ? '：' + detail : '')
          };
        }
        const j = await r.json();
        const content = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
        if (!content) return { ok: false, error: 'AI 返回内容为空（模型名可能写错，或该 Key 无权访问此模型）' };
        return { ok: true, content: String(content) };
      } catch (e) {
        // 探针已经给出了明确结论时，直接用它的（比 catch 里那句笼统的 TypeError 有用得多）
        if (netVerdict) return { ok: false, error: netVerdict };
        let msg = (e && e.message) ? e.message : String(e);
        if (/abort|timeout/i.test(msg)) {
          msg = 'AI 请求超时（' + Math.round(timeoutMs / 1000) + 's 内无响应）：检查网络，或换国内可直连的接口';
        } else if (/Failed to fetch|CORS|NetworkError|跨域|Load failed/i.test(msg)) {
          msg = await explainAiFetchFailure(target, useProxy);
        }
        return { ok: false, error: msg };
      }
    }

    // 把 AI 返回文本解析成四段：新闻解读参考 / 利好利空 / 散户参考 / 核心股票
    function parseInterpretation(text) {
      const out = { ref: '', bull: '', retail: '', core: [] };
      const mRef = text.match(/【?\s*新闻解读参考\s*】?([\s\S]*?)(?=【?\s*利好利空\s*】?|$)/);
      const mBull = text.match(/【?\s*利好利空\s*】?([\s\S]*?)(?=【?\s*散户参考\s*】?|$)/);
      const mRetail = text.match(/【?\s*散户参考\s*】?([\s\S]*?)(?=【?\s*核心股票\s*】?|$)/);
      const mCore = text.match(/【?\s*核心股票\s*】?([\s\S]*?)$/);
      if (mRef) out.ref = mRef[1].trim();
      if (mBull) out.bull = mBull[1].trim();
      if (mRetail) out.retail = mRetail[1].trim();
      if (mCore) {
        out.core = mCore[1].split(/[\n，,，、；;]+/).map(s => s.replace(/[【】\s.。]/g, '').trim())
          .filter(s => s && !/^(无|none|na|无核心股票)$/i.test(s)).slice(0, 5);
      }
      if (!out.ref && !out.bull && !out.retail) out.ref = text.trim();
      return out;
    }

    /** 把 AI 提炼的核心股票名（简称）解析成 {name, code}，尽量用搜索接口补全代码 */
    async function resolveCoreStocks(names) {
      const list = [];
      if (!Array.isArray(names) || !names.length) return list;
      for (const nm of names) {
        let code = '';
        let name = nm;
        try {
          const r = await StockAPI.searchStocks(nm);
          if (r && r.length) { code = r[0].code || ''; name = r[0].name || nm; }
        } catch (e) { /* 解析失败就只存简称 */ }
        list.push({ name, code });
      }
      return list;
    }

    /** 核心 AI 解读：返回 { ref, bull, retail, core:[名称] }，供手动按钮与「手动添加后自动填充」复用 */
    async function callAIForNewsInterpretation(content, stocks) {
      if (!aiConfigured.value) return { ok: false, error: '未配置 AI 接口（偏好设置 → AI 解读：需填写 API 地址、密钥、模型）' };
      if (!content || !content.trim()) return { ok: false, error: '新闻内容为空' };
      const stockLine = stocks.length ? ('关联股票：' + stocks.join('、')) : '关联股票：无';
      const sys = '你是资深 A 股财经分析师，语言精炼、专业、客观，不夸大、不喊单。';
      const user = '请解读以下财经新闻，并严格按下面四段格式输出（保留【】标记，不要加额外前后缀、不要使用 Markdown 代码块）：\n\n新闻内容：' + content + '\n' + stockLine + '\n\n【新闻解读参考】\n（用 2-4 句话说明这条新闻意味着什么、对市场预期的影响；并简要说明利好什么、利空什么）\n\n【利好利空】\n利好概念：…（用顿号分隔的关键概念，可空）\n利好行业：…（用顿号分隔的行业，可空）\n利空概念：…（用顿号分隔的关键概念，可空）\n利空行业：…（用顿号分隔的行业，可空）\n\n【散户参考】\n（站在散户视角，给出 1-3 条可操作建议：关注时机、仓位、风险控制；结尾注明「仅供参考，不构成投资建议」）\n\n【核心股票】\n（提炼这条新闻最核心的 1-5 只 A 股上市公司，每行一只，只写股票简称，不要代码、不要解释；若确实没有相关上市公司，写「无」）';
      const res = await callOpenAICompat([
        { role: 'system', content: sys },
        { role: 'user', content: user }
      ]);
      if (!res.ok) return res;
      return { ok: true, ...parseInterpretation(res.content) };
    }

    /** 把解读结果（含核心股票）写回某个新闻对象（弹窗或已存记录皆可） */
    async function applyInterpretation(target, res) {
      target.conceptCategory = res.ref;
      target.industryCategory = res.bull;
      target.customTag = res.retail;
      if (res.core && res.core.length) {
        const exist = new Set((parseStocks(target.relatedStocks) || []).map(s => s.name));
        const add = (await resolveCoreStocks(res.core)).filter(x => !exist.has(x.name));
        if (add.length) {
          target.relatedStocks = (target.relatedStocks || []).concat(add);
        }
      }
    }

    // 依据当前新闻内容+关联股票，调用 AI 生成四段解读并写回（弹窗里的「🤖 AI 生成解读」按钮）
    async function generateNewsInterpretation() {
      const d = newsModal.data;
      if (!d || !d.content || !d.content.trim()) {
        showToast('请先填写新闻内容再生成 AI 解读', 'error');
        return;
      }
      if (!aiConfigured.value) {
        showToast('请先在「偏好设置 → AI 解读」填写 API 地址、密钥、模型', 'error');
        return;
      }
      aiGenerating.value = true;
      try {
        const stocks = (parseStocks(d.relatedStocks) || []).map(s => s.name || pureCode(s.code)).filter(Boolean);
        const res = await callAIForNewsInterpretation(d.content, stocks);
        if (!res.ok) {
          showToast('AI 解读失败：' + res.error, 'error');
          return;
        }
        await applyInterpretation(d, res);
        showToast('AI 解读已生成（可手动微调后保存）', 'success');
      } finally {
        aiGenerating.value = false;
      }
    }

    /** 手动添加新闻后：若已配置 AI 且四字段为空，静默调用 AI 自动填写四字段 + 核心股票 */
    async function autoInterpretAfterAdd(item) {
      const stocks = (parseStocks(item.relatedStocks) || []).map(s => s.name || pureCode(s.code)).filter(Boolean);
      const res = await callAIForNewsInterpretation(item.content, stocks);
      if (!res.ok) return; // 静默失败：用户仍可手动点「🤖 AI 生成解读」
      const patch = { conceptCategory: res.ref, industryCategory: res.bull, customTag: res.retail };
      if (res.core && res.core.length) {
        const exist = new Set((parseStocks(item.relatedStocks) || []).map(s => s.name));
        const add = (await resolveCoreStocks(res.core)).filter(x => !exist.has(x.name));
        if (add.length) patch.relatedStocks = (item.relatedStocks || []).concat(add);
      }
      Store.updateNews(item.id, patch);
      if (patch.relatedStocks) {
        const updated = D.news.find(n => n.id === item.id);
        if (updated) fillPriceForNews(updated, true);
      }
    }

    // ============================================================
    // batch66：新闻追踪页「关键词 + AI 分析」——输入关键词，对该关键词命中的新闻逐条做 AI 分析
    // 输出：新闻影响传播等级 / 利空分析 / 利好分析，列表展示在新闻表下方（不写回原新闻，纯展示）
    // ============================================================
    const aiAnalysisKeyword = ref('');
    const aiAnalysisRows = ref([]);
    const aiAnalyzing = ref(false);
    const aiAnalysisError = ref('');

    /** 解析 AI 返回的「影响传播等级 / 利空 / 利好」三段 */
    function parseNewsAnalysis(text) {
      const out = { level: '', bearish: '', bullish: '' };
      const mLv = text.match(/【?\s*新闻影响传播等级\s*】?([\s\S]*?)(?=【?\s*利空分析\s*】?|$)/);
      const mBear = text.match(/【?\s*利空分析\s*】?([\s\S]*?)(?=【?\s*利好分析\s*】?|$)/);
      const mBull = text.match(/【?\s*利好分析\s*】?([\s\S]*?)$/);
      if (mLv) out.level = mLv[1].trim();
      if (mBear) out.bearish = mBear[1].trim();
      if (mBull) out.bullish = mBull[1].trim();
      if (!out.level && !out.bearish && !out.bullish) out.level = text.trim();
      return out;
    }

    /** 调用 AI 针对关键词分析单条新闻：返回 { ok, level, bearish, bullish, error } */
    async function callAIForNewsAnalysis(content, stocks, keyword) {
      if (!aiConfigured.value) return { ok: false, error: '未配置 AI 接口（偏好设置 → AI 解读：需填写 API 地址、密钥、模型）' };
      if (!content || !content.trim()) return { ok: false, error: '新闻内容为空' };
      const stockLine = stocks.length ? ('关联股票：' + stocks.join('、')) : '关联股票：无';
      const sys = '你是资深 A 股财经分析师，语言精炼、专业、客观，不夸大、不喊单。';
      const user = '请围绕关键词「' + keyword + '」分析以下财经新闻，并严格按下面三段格式输出（保留【】标记，不要加额外前后缀、不要使用 Markdown 代码块）：\n\n新闻内容：' + content + '\n' + stockLine + '\n\n【新闻影响传播等级】\n（先给一个等级：高 / 中 / 低，再用一句话说明该新闻的影响范围与传播热度，例如是否全网刷屏、是否涉及重大政策或龙头公司）\n\n【利空分析】\n利空概念：…（用顿号分隔的关键概念，可空）\n利空行业：…（用顿号分隔的行业，可空）\n\n【利好分析】\n利好概念：…（用顿号分隔的关键概念，可空）\n利好行业：…（用顿号分隔的行业，可空）';
      const res = await callOpenAICompat([
        { role: 'system', content: sys },
        { role: 'user', content: user }
      ]);
      if (!res.ok) return res;
      return { ok: true, ...parseNewsAnalysis(res.content) };
    }

    /** 入口：读取关键词 → 匹配新闻 → 并发(限 3)逐条 AI 分析 → 填充下方分析表 */
    /**
     * 收集全球信息快照中「格隆汇」源、落在上一个收盘→本次收盘窗口内的快讯。
     * 与火热话题/每日话题同口径：按窗口覆盖的快照日期逐个读取（本地快照优先、回退仓库内置 JSON），
     * 仅取 key==='gelonghui' 的源，再按条目时间戳用 HT.inWindow 精筛落在区间内者。
     */
    async function collectGelonghuiWindowNews(startMs, endMs) {
      const HT = ht_();
      const dates = HT.windowSnapshotDates(startMs, endMs);
      const out = [];
      for (const d of dates) {
        let snap = getLocalHotTopicSnapshot(d);
        if (!snap) {
          try {
            const r = await fetch('./data/hot-topics/' + d + '.json', { cache: 'no-store' });
            if (!r.ok) continue;
            snap = await r.json();
          } catch (e) { continue; }
        }
        if (!snap || !snap.sources) continue;
        const g = snap.sources.find(s => s.key === 'gelonghui');
        if (!g || !g.items) continue;
        for (const it of g.items) {
          if (it.time && HT.parseBriefTime && HT.inWindow) {
            const ts = HT.parseBriefTime(it.time);
            if (ts != null && !HT.inWindow(ts, startMs, endMs)) continue;
          }
          out.push({ text: it.text, time: it.time, cat: it.cat, url: it.url, date: d });
        }
      }
      return out;
    }

    async function runNewsAiAnalysis() {
      const kw = (newsFilter.keyword || '').trim();
      if (!kw) { showToast('请先在搜索框输入关键词（如 ai安全）', 'error'); return; }
      const lower = kw.toLowerCase();
      const HT = ht_();
      if (!HT || !HT.lastClosedWindow) {
        aiAnalysisError.value = '全球信息模块未就绪，无法读取格隆汇快讯';
        showToast('全球信息模块未就绪', 'error');
        return;
      }
      // 时间段：上一个收盘日期时间 → 本次收盘日期时间
      const win = HT.lastClosedWindow();
      const startMs = win.start.getTime(), endMs = win.end.getTime();
      // 取全球信息中「格隆汇」源、落在该窗口内的新闻
      const items = await collectGelonghuiWindowNews(startMs, endMs);
      const matches = items.filter(it => (it.text || '').toLowerCase().includes(lower));
      if (!matches.length) {
        aiAnalysisRows.value = [];
        aiAnalysisError.value = '在「上一个收盘（' + HT.fmtWindowCN(startMs) + '）→ 本次收盘（' + HT.fmtWindowCN(endMs) + '）」之间，全球信息的格隆汇快讯中没有匹配「' + kw + '」的新闻';
        showToast('该时间段全球信息格隆汇快讯中暂无匹配「' + kw + '」的新闻', 'warn');
        return;
      }
      aiAnalysisKeyword.value = kw;
      aiAnalysisError.value = '';
      const rows = matches.map((it, i) => ({
        id: 'gh-' + i + '-' + (it.time || ''),
        date: (it.time || '').slice(0, 10),
        content: it.text,
        source: '格隆汇',
        level: '', bearish: '', bullish: '', loading: true, error: ''
      }));
      aiAnalysisRows.value = rows;
      aiAnalyzing.value = true;
      let cursor = 0;
      const worker = async () => {
        while (cursor < matches.length) {
          const i = cursor++;
          const it = matches[i];
          try {
            const res = await callAIForNewsAnalysis(it.text, [], kw);
            if (!res.ok) { rows[i].error = res.error; }
            else { rows[i].level = res.level; rows[i].bearish = res.bearish; rows[i].bullish = res.bullish; }
          } catch (e) { rows[i].error = (e && e.message) ? e.message : String(e); }
          rows[i].loading = false;
          aiAnalysisRows.value = rows.slice();
        }
      };
      const pool = [worker(), worker(), worker()];
      await Promise.all(pool);
      aiAnalyzing.value = false;
    }

    // ============================================================
    // 页面：用户持仓（各登录用户只看自己的持仓，按用户名隔离）
    // ============================================================
    function blankHolding() {
      return {
        id: null, code: '', name: '', entryDate: Store.today(),
        entryPrice: null, currentPrice: null, shares: null,
        direction: 'long', fee: 0, note: ''
      };
    }
    const holdingModal = reactive({ show: false, isEdit: false, data: blankHolding(), stockSearch: '', suggestions: [] });
    const holdingRefreshing = ref(false);

    // ===== 交易逻辑记录表（普通用户交易逻辑；按用户名隔离，随 Gist 同步） =====
    const tradeLogicOpen = ref(false);
    const tradeLogicForm = reactive({
      isEdit: false, id: null, date: (typeof Store !== 'undefined' && Store.today) ? Store.today() : '',
      marketEnv: [], goodSectors: [], goodStocks: [],
      turnEnv: [], turnSectors: [], turnStocks: []
    });
    const tradeLogicInputs = reactive({ marketEnv: '', goodSectors: '', goodStocks: '', turnEnv: '', turnSectors: '', turnStocks: '' });
    const tradeLogicSortDir = ref('none');  // 'none' 默认(插入序) | 'desc' 最新在前 | 'asc' 最早在前
    // batch84：会员服务 / 扫码支付开通面板状态
    const membershipModal = reactive({
      show: false,
      plan: '6m',          // 套餐：'6m' 六个月 | '1y' 一年
      wxQr: '',            // 微信支付二维码（data URL 或 URL）
      aliQr: '',           // 支付宝面对面二维码（data URL 或 URL）
      loading: false,      // 生成收款码中
      syncing: false,      // 查询会员状态中
      error: '',           // 错误提示
      statusText: '',      // 当前会员状态文案
      untilTs: 0,          // 后端返回的会员到期时间戳(ms)
      mode: '',            // 收款方式：'personal' 个人码 | 'merchant' 商户 | '' 未配置
      claimMsg: '',        // 「我已支付」提交后的提示
      claimed: false,      // 本次是否已提交待开通
      payStep: 'select',   // 会员服务二级页：'select' 选套餐 | 'pay' 付费页
      // 「我已支付请求开通」表单状态（20261007n）
      claimOpen: false,
      claim: { user: '', period: '', startText: '', endText: '', fee: 0 },
      payAmount: '',       // 填写支付金额（必填）
      claimError: '',
      claimSubmitting: false
    });
    // 个人收款码（支付码）功能已按需求整体删除；会员支付统一走商户扫码方案（createPayOrder / genPayQr / /pay/create）。
    // 时间戳(ms) → 'YYYY-MM-DD'。⚠️ 不能叫 fmtDate：本文件后面 6xxx 行还有同名 fmtDate(Date)，
    // 同作用域内后面的函数声明会覆盖前者，使 fmtDate(number) 抛 d.getFullYear is not a function。
    function fmtDateNum(ts) { const d = new Date(Number(ts) || Date.now()); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
    function planMonths(plan) { return plan === '1y' ? 12 : (plan === '2y' ? 24 : 6); }
    function memberApiBase() {
      const base = String((D && D.settings && D.settings.proxyUrl) || '').trim().replace(/\/+$/, '');
      return base || '';
    }
    // 会员相关后端地址：优先用用户显式设置的加速/代理地址；未设置时回退到内置默认加速域名
    // （window.__SNT_ACCEL__，现已指向国内可达的 sichina.dpdns.org），保证会员「我已支付」开箱即用。
    function payApiBase() {
      const b = String((D && D.settings && D.settings.proxyUrl) || '').trim().replace(/\/+$/, '');
      if (b) return b;
      // 20261012e：登录门禁兜底可能已按设置回填过该注入值，保持一致
      const inj = (typeof window !== 'undefined' && window.__SNT_MEMBER_API__) ? String(window.__SNT_MEMBER_API__).trim().replace(/\/+$/, '') : '';
      if (inj) return inj;
      const d = (typeof window !== 'undefined' && window.__SNT_ACCEL__) ? String(window.__SNT_ACCEL__).trim().replace(/\/+$/, '') : '';
      return d || '';
    }
    // 查询后端「我的会员到期时间」
    async function queryMembership(username) {
      const base = payApiBase();
      if (!base) return { ok: false, error: '未配置行情加速/代理地址（即会员服务后端），无法查询' };
      try {
        const r = await fetch(base + '/pay/membership?user=' + encodeURIComponent(username), { headers: { 'Accept': 'application/json' } });
        if (!r.ok) return { ok: false, error: '查询失败(' + r.status + ')' };
        const j = await r.json();
        return { ok: true, until: Number(j.until) || 0 };
      } catch (e) { return { ok: false, error: '查询异常：' + (e && e.message ? e.message : e) }; }
    }
    // 创建支付订单（微信 + 支付宝扫码），返回两个二维码
    async function createPayOrder(username, plan) {
      const base = memberApiBase();
      if (!base) return { ok: false, error: '未配置行情加速/代理地址（即会员服务后端），无法生成收款码' };
      try {
        const r = await fetch(base + '/pay/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({ user: username, plan: plan, months: planMonths(plan) })
        });
        if (!r.ok) {
          let msg = '生成失败(' + r.status + ')';
          try { const j = await r.json(); if (j && j.error) msg = j.error; } catch (_) {}
          return { ok: false, error: msg };
        }
        const j = await r.json();
        return { ok: true, wxQr: j.wxQr || '', aliQr: j.aliQr || '' };
      } catch (e) { return { ok: false, error: '生成异常：' + (e && e.message ? e.message : e) }; }
    }
    // 收款方式：商户扫码优先；未配置则空（个人收款码功能已删除）
    function resolvePayMode() {
      if (memberApiBase()) return 'merchant';
      return '';
    }
    function planLabel(p) { return p === '1y' ? '1 年会员（¥2000）' : (p === '2y' ? '2 年会员（¥4000）' : '6 个月会员（¥1000）'); }
    async function copyUsername() {
      const uname = (Auth && Auth.user && Auth.user.username) || '';
      try { await copyText(uname); } catch (e) {}
      return uname;
    }
    // 把会员状态落到本机，并刷新面板状态文案（个人码方案读公开注册表；商户方案查 Worker）
    async function syncMembership() {
      const uname = (Auth && Auth.user && Auth.user.username) || '';
      if (!uname) { membershipModal.statusText = '请先登录'; membershipModal.mode = ''; return; }
      membershipModal.syncing = true;
      // 1) 个人码方案：读公开注册表里的 payMembershipUntil（管理员后台开通后写入）
      try {
        const reg = (A && A.Sync && A.Sync.readRegistry) ? await A.Sync.readRegistry() : null;
        const acc = reg && reg.accounts && reg.accounts[uname];
        const until = acc ? Number(acc.payMembershipUntil) || 0 : 0;
        if (until > Date.now()) {
          if (A) A.applyRemoteMembership(uname, until);
          membershipModal.syncing = false;
          membershipModal.untilTs = until;
          membershipModal.mode = resolvePayMode();
          membershipModal.statusText = '已开通会员，有效期至 ' + fmtDateNum(until);
          return;
        }
      } catch (e) { /* 忽略，继续走商户路径 */ }
      // 2) 商户方案：查 Worker /pay/membership
      const q = await queryMembership(uname);
      membershipModal.syncing = false;
      if (q.ok && q.until > Date.now()) {
        if (A) A.applyRemoteMembership(uname, q.until);
        membershipModal.untilTs = q.until;
        membershipModal.mode = 'merchant';
        membershipModal.statusText = '已开通会员，有效期至 ' + fmtDateNum(q.until);
      } else if (q.ok) {
        membershipModal.untilTs = 0;
        membershipModal.mode = resolvePayMode();
        membershipModal.statusText = '当前无有效会员（试用期内可直接使用；试用结束后请扫码支付开通）';
      } else {
        membershipModal.untilTs = 0;
        membershipModal.mode = resolvePayMode();
        membershipModal.statusText = '当前无有效会员（试用期内可直接使用；试用结束后请扫码支付开通）';
      }
    }
    async function openMembershipService() {
      membershipModal.show = true;
      membershipModal.error = '';
      membershipModal.wxQr = '';
      membershipModal.aliQr = '';
      membershipModal.claimMsg = '';
      membershipModal.claimed = false;
      membershipModal.payStep = 'select';
      membershipModal.mode = resolvePayMode();
      await syncMembership();
    }
    // 用户端二级页：点「选择去支付」进入付费页（收款码为管理员提供的静态图片，无需后端生成）
    function selectPlan(p) {
      membershipModal.plan = p;
      membershipModal.payStep = 'pay';
      membershipModal.claimed = false;
      membershipModal.claimMsg = '';
      membershipModal.error = '';
      membershipModal.wxQr = '';
      membershipModal.aliQr = '';
      membershipModal.claimOpen = false;
      membershipModal.payAmount = '';
      membershipModal.claimError = '';
    }
    function backToPlans() {
      membershipModal.payStep = 'select';
      membershipModal.wxQr = '';
      membershipModal.aliQr = '';
      membershipModal.error = '';
      membershipModal.claimOpen = false;
      membershipModal.payAmount = '';
      membershipModal.claimError = '';
    }
    // 个人收款码「我已支付」提交流程随支付码功能一并删除；会员开通统一由商户扫码（genPayQr）自动回调。

    /* ---- 20261007n：「我已支付请求开通」表单（用户提交待开通申请，落到管理员「授权使用」分类）---- */
    function openPaymentClaim() {
      const uname = (Auth && Auth.user && Auth.user.username) || '';
      const plan = membershipModal.plan || '6m';
      const months = planMonthsNum(plan);
      const startTs = Date.now();
      const endTs = startTs + months * 30 * 24 * 60 * 60 * 1000;
      membershipModal.claim = {
        user: uname,
        period: planName(plan),
        startText: fmtDateTime(startTs),
        endText: fmtDateTime(endTs),
        fee: planAmount(plan)
      };
      membershipModal.payAmount = '';
      membershipModal.claimError = '';
      membershipModal.claimMsg = '';
      membershipModal.claimOpen = true;
    }
    function closePaymentClaim() {
      membershipModal.claimOpen = false;
      membershipModal.payAmount = '';
      membershipModal.claimError = '';
    }
    // 用户提交「我已支付请求开通」：优先 POST 会员后端 /pay/claim（普通用户没有 GitHub 令牌，
    // 只有这条通道能真正写进共享的待开通记录）；失败再回落 GitHub 直写（管理员同设备时的兜底）。
    // 管理员在「用户管理 → 审核区」点右上「↻ 刷新」即可看到这条申请。
    async function submitPaymentClaim() {
      const amt = Number(membershipModal.payAmount);
      if (!amt || amt <= 0) { membershipModal.claimError = '请填写支付金额（必填）'; return; }
      const uname = (Auth && Auth.user && Auth.user.username) || '';
      if (!uname) { membershipModal.claimError = '请先登录后再提交'; return; }
      const plan = membershipModal.plan || '6m';
      const months = planMonthsNum(plan);
      const startTs = Date.now();                         // 支付时间（用户填完金额点提交的时刻）
      const endTs = startTs + months * 30 * 24 * 60 * 60 * 1000;
      // 20261016h：附带账号快照——管理员「核对并开通」时若本机/云端都没有该账号，
      // 用它原样创建（含对方注册时的真实密码哈希），用户任何设备都能用原密码登录。
      // 仅本机存在该账号时能导出（即用户注册时所用的设备）；导出失败不阻挡提交。
      let acct = null;
      try {
        const sr = (A && typeof A.accountSnapshot === 'function') ? A.accountSnapshot() : null;
        if (sr && sr.ok && sr.snapshot) acct = sr.snapshot;
      } catch (e) { /* 忽略，退回无快照提交 */ }
      const claim = {
        id: 'clm_' + startTs + '_' + Math.random().toString(36).slice(2, 8),
        user: uname,
        plan: plan,
        ts: startTs,                                  // 支付时间：管理员开通时按它起算会员有效期
        amount: amt,                                  // 用户填写的实际支付金额（必填）
        fee: planAmount(plan),                        // 应付费用（套餐价）
        startTs: startTs,
        endTs: endTs,
        period: planName(plan),
        resolved: false,
        ...(acct ? { acct: acct } : {})
      };
      membershipModal.claimSubmitting = true;
      membershipModal.claimError = '';
      let ok = false, errMsg = '';
      // 1) 会员后端（Cloudflare Worker /pay/claim）
      const base = payApiBase();
      if (base) {
        try {
          const r = await fetch(base + '/pay/claim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify(claim)
          });
          const j = await r.json().catch(() => ({}));
          if (r.ok && (!j || j.ok !== false)) ok = true;
          else errMsg = (j && j.error) || ('提交失败(HTTP ' + r.status + ')');
        } catch (e) { errMsg = '网络异常：' + (e && e.message ? e.message : e); }
      } else {
        errMsg = '未配置会员服务后端地址';
      }
      // 2) 兜底：管理员同设备（浏览器里存有 GitHub 令牌）直接写仓库待开通记录
      if (!ok && A && A.Sync && A.Sync.writeClaims) {
        try {
          const rd = A.Sync.readClaims ? await A.Sync.readClaims() : { ok: true, claims: [] };
          const all = (rd && rd.claims) || [];
          all.push(claim);
          const w = await A.Sync.writeClaims(all);
          if (w && w.ok !== false) ok = true;
          else if (!errMsg) errMsg = (w && w.error) || '写入待开通记录失败';
        } catch (e) { if (!errMsg) errMsg = String((e && e.message) || e); }
      }
      membershipModal.claimSubmitting = false;
      if (ok) {
        membershipModal.claimMsg = '已提交，管理员核对账单后将按你的支付时间为你开通「' + planName(plan) + '」。';
        membershipModal.claimed = true;
        membershipModal.payAmount = '';
      } else {
        // 后端返回的文案里可能已含「请直接把用户名发给管理员」的指引，避免重复拼接
        const tip = /发给管理员/.test(errMsg || '') ? '' : '（也可直接把用户名发给管理员）';
        membershipModal.claimError = '提交失败：' + (errMsg || '请稍后重试') + tip;
      }
    }
    // 生成收款码（微信 + 支付宝），并把原始支付串渲染为二维码图片
    async function genPayQr() {
      const uname = (Auth && Auth.user && Auth.user.username) || '';
      if (!uname) { membershipModal.error = '请先登录后再开通会员'; return; }
      membershipModal.loading = true;
      membershipModal.error = '';
      membershipModal.wxQr = '';
      membershipModal.aliQr = '';
      const r = await createPayOrder(uname, membershipModal.plan);
      membershipModal.loading = false;
      if (!r.ok) { membershipModal.error = r.error; return; }
      // 把支付串渲染成二维码图片（qrcode.min.js 提供全局 QRCode）；渲染失败则退回原始串
      const [wx, ali] = await Promise.all([renderQr(r.wxQr), renderQr(r.aliQr)]);
      membershipModal.wxQr = wx || r.wxQr;
      membershipModal.aliQr = ali || r.aliQr;
    }
    // 把文本渲染为二维码 data URL（依赖全局 QRCode；失败返回空串）
    function renderQr(text) {
      return new Promise((resolve) => {
        if (!text || typeof QRCode === 'undefined') { resolve(''); return; }
        const el = document.createElement('div');
        el.style.cssText = 'position:absolute;left:-99999px;top:-99999px;';
        document.body.appendChild(el);
        try {
          new QRCode(el, { text: String(text), width: 240, height: 240, correctLevel: QRCode.CorrectLevel.M });
          setTimeout(() => {
            const img = el.querySelector('img');
            const canvas = el.querySelector('canvas');
            const src = (img && img.src) ? img.src : (canvas ? canvas.toDataURL() : '');
            document.body.removeChild(el);
            resolve(src || '');
          }, 60);
        } catch (e) { if (el.parentNode) document.body.removeChild(el); resolve(''); }
      });
    }
    // ===== batch-A：会员后台（管理员） =====
    // list：待审核（未处理）申请；rejected：已被管理员拒绝的申请（20261016i，仅本机视图追溯用）
    const memberClaims = reactive({ list: [], loading: false, rejected: [], rejectedOpen: false, stale: [] });
    // 已审核通过（开通）的 claim id：永久从「待审核」区移除，即使后端 / 前端标记偶发失败也不再回显。
    // 20261011k：改为 localStorage 持久化，避免刷新页面后 in-memory Set 丢失、导致已通过的申请又回显到「审核区」。
    const RESOLVED_CLAIM_KEY = 'snt-resolved-claims-v1';
    function loadResolvedClaims() {
      try {
        const arr = JSON.parse(localStorage.getItem(RESOLVED_CLAIM_KEY) || '[]');
        return new Set(Array.isArray(arr) ? arr.filter(x => typeof x === 'string') : []);
      } catch (e) { return new Set(); }
    }
    const resolvedClaimIds = loadResolvedClaims();
    function persistResolvedClaims() {
      try { localStorage.setItem(RESOLVED_CLAIM_KEY, JSON.stringify(Array.from(resolvedClaimIds))); } catch (e) {}
    }
    // 20261016r：被管理员「拒绝通过」的申请 id 单独持久化，与 resolvedClaimIds 区分。
    // resolvedClaimIds 用于「本机不再回显审核区」（开通/拒绝 都入），rejectedClaimIds 用于
    // 「保存设置」时把拒绝状态可靠写回云端 claims.json（开通走 grantMemberClaim 已自行上云）。
    // 二者独立存储，避免保存设置时把已开通申请误标为 rejected、破坏审计。
    const REJECTED_CLAIM_KEY = 'snt-rejected-claims-v1';
    function loadRejectedClaims() {
      try {
        const arr = JSON.parse(localStorage.getItem(REJECTED_CLAIM_KEY) || '[]');
        return new Set(Array.isArray(arr) ? arr.filter(x => typeof x === 'string') : []);
      } catch (e) { return new Set(); }
    }
    const rejectedClaimIds = loadRejectedClaims();
    function persistRejectedClaims() {
      try { localStorage.setItem(REJECTED_CLAIM_KEY, JSON.stringify(Array.from(rejectedClaimIds))); } catch (e) {}
    }
    /**
     * 20261018h：「申请状态上云」持久重试队列。
     * 背景（用户实况）：管理员点了「核对并开通」，本机已移除该行，但云端 claims.json 里
     * 这条申请仍是 resolved:false —— 一旦本机 localStorage 被清、或换设备/换入口打开，
     * 已通过的申请又回到审核区（用户反馈「强制刷新后又出现了」）。
     * 根因：resolve 只发一次请求，失败/打错地址就永久丢失，没有任何补偿。
     * 现在：每次开通/拒绝都把 id 入队（localStorage 持久），启动、点刷新、保存设置、删号后
     * 都会自动重试，直到云端回执 ok 为止；期间审核区一律不再显示这些申请。
     */
    const CLAIM_QUEUE_KEY = 'snt-claim-queue-v1';
    function loadClaimQueue() {
      try {
        const arr = JSON.parse(localStorage.getItem(CLAIM_QUEUE_KEY) || '[]');
        return Array.isArray(arr) ? arr.filter(x => x && typeof x.id === 'string' && x.id) : [];
      } catch (e) { return []; }
    }
    const claimQueue = loadClaimQueue();
    // 队列里的 id 一律视为「已处理」——即使本地清理过 resolvedClaimIds，也不让它们回审核区
    claimQueue.forEach(it => resolvedClaimIds.add(it.id));
    function persistClaimQueue() {
      try { localStorage.setItem(CLAIM_QUEUE_KEY, JSON.stringify(claimQueue)); } catch (e) {}
    }
    /** 把一条申请加入「待上云」队列（同时记入本机已处理集合，立即从审核区消失）。 */
    function enqueueClaimResolve(claimId, rejected) {
      if (!claimId) return;
      const id = String(claimId);
      const i = claimQueue.findIndex(x => x.id === id);
      if (i >= 0) {
        claimQueue[i].rejected = !!(rejected || claimQueue[i].rejected);
        claimQueue[i].ts = Date.now();
      } else {
        claimQueue.push({ id: id, rejected: !!rejected, ts: Date.now(), tries: 0 });
        if (claimQueue.length > 60) claimQueue.splice(0, claimQueue.length - 60);
      }
      persistClaimQueue();
      resolvedClaimIds.add(id);
      persistResolvedClaims();
      if (rejected) { rejectedClaimIds.add(id); persistRejectedClaims(); }
    }
    /** 尝试把所有「待上云」申请写进云端；成功的出队。返回 {done, left}。 */
    async function flushClaimResolveQueue() {
      if (!claimQueue.length) return { done: 0, left: 0 };
      const items = claimQueue.slice();
      let done = 0;
      for (const it of items) {
        const ok = await resolveClaimOnCloud(it.id, { rejected: !!it.rejected });
        if (ok) {
          done++;
          const i = claimQueue.findIndex(x => x.id === it.id);
          if (i >= 0) claimQueue.splice(i, 1);
        } else {
          it.tries = (Number(it.tries) || 0) + 1;
        }
      }
      persistClaimQueue();
      return { done: done, left: claimQueue.length };
    }
    const memberManual = reactive({ username: '', plan: '6m' });
    // 按套餐期限过滤待开通记录（管理员界面分半年/一年/两年三区展示）
    function claimsOfPlan(p) {
      return memberClaims.list.filter(c => (c.plan || '6m') === p);
    }
    // 拉取待开通记录（公开读 data/membership/claims.json；读接口自带时间戳参数，绕开 CDN 缓存）
    /**
     * 20261018e：构建「已核对开通」去重索引——从本机账号表 + 云端注册表两处取得每个账号的
     * 已开通申请 id（paidClaimIds）与支付时间（paidAt）。审核区据此永久过滤，即使换设备 /
     * 刷新后 claims.json 的 resolved 偶发写失败，已处理的申请也不会再回审核区。
     */
    async function claimAppliedIndex() {
      const ids = new Set();
      const byUser = {};
      function add(u, uname) {
        const name = uname || (u && u.username);
        if (!name) return;
        const k = String(name).toLowerCase();
        byUser[k] = byUser[k] || { paidClaimIds: [], paidAt: 0 };
        const pc = (u && u.paidClaimIds && Array.isArray(u.paidClaimIds)) ? u.paidClaimIds : [];
        pc.forEach(function (id) { ids.add(String(id)); });
        byUser[k].paidClaimIds = byUser[k].paidClaimIds.concat(pc);
        if (u && Number(u.paidAt) > byUser[k].paidAt) byUser[k].paidAt = Number(u.paidAt);
      }
      (userList.value || []).forEach(function (u) { add(u); });
      try {
        const reg = (A && A.Sync && A.Sync.readRegistry) ? await A.Sync.readRegistry() : null;
        const accs = (reg && reg.accounts) || {};
        Object.keys(accs).forEach(function (k) { add(accs[k], k); });
      } catch (e) { /* 云端读不到不影响本机去重 */ }
      return { ids: ids, byUser: byUser };
    }
    /** 判断某条申请是否已核对开通（已处理）：申请 id 命中 / 支付时间命中（精确相等，续费新申请不误吞）。 */
    function claimAlreadyApplied(c, idx) {
      if (!c || !idx) return false;
      if (idx.ids.has(String(c.id))) return true;
      const rec = idx.byUser[String(c.user || '').toLowerCase()];
      if (rec) {
        if ((rec.paidClaimIds || []).indexOf(String(c.id)) >= 0) return true;
        if (Number(c.ts) > 0 && Number(rec.paidAt) === Number(c.ts)) return true;
      }
      return false;
    }

    async function loadMemberClaims() {
      memberClaims.loading = true;
      memberClaims.stale = [];
      try {
        let raw = null;
        // 1) 会员后端「实时读」（GET /pay/claims）：直接读仓库最新内容，绕开 GitHub Pages 的
        //    构建/CDN 延迟，管理员点「刷新」即见刚提交的申请。
        //    20261018h：按候选地址依次尝试（设置里的地址 → 国内可达主域），
        //    避免管理员填了失效代理地址后读不到真实申请状态（会误以为「已处理又回来了」）。
        const readBases = [];
        const base = payApiBase();
        if (base) readBases.push(base);
        if (readBases.indexOf('https://sichina.dpdns.org') < 0) readBases.push('https://sichina.dpdns.org');
        for (const b of readBases) {
          if (raw) break;
          try {
            const r = await fetch(b + '/pay/claims', { headers: { 'Accept': 'application/json' }, cache: 'no-store' });
            if (r.ok) { const j = await r.json(); if (j && Array.isArray(j.claims)) raw = j.claims; }
          } catch (e) { /* 试下一个地址 */ }
        }
        // 2) 回落：公开静态文件 data/membership/claims.json
        if (!raw) {
          const r2 = (A && A.Sync && A.Sync.readClaims) ? await A.Sync.readClaims() : { ok: true, claims: [] };
          raw = (r2 && r2.claims) || [];
        }
        const idx = await claimAppliedIndex();
        const applied = [], pending = [];
        raw.forEach(function (c) {
          if (c.resolved || c.rejected || resolvedClaimIds.has(c.id) || rejectedClaimIds.has(c.id)) return;
          const m = claimMonths(c);
          const item = {
            id: c.id, user: c.user, plan: c.plan || '6m', ts: c.ts || 0,
            amount: Number(c.amount) || 0, resolved: !!c.resolved,
            acct: (c.acct && typeof c.acct === 'object') ? c.acct : null,
            endTs: (Number(c.ts) || 0) + m * 30 * 24 * 60 * 60 * 1000
          };
          if (claimAlreadyApplied(item, idx)) applied.push(item); else pending.push(item);
        });
        memberClaims.list = pending;
        // 20261018e：已核对开通的申请（账号维度去重命中）→ 本机永久移除 + 入 stale 待云端标记，
        // 实现「已通过就再也不回审核区」（跨设备 / 刷新后 claims.json 的 resolved 偶发失败也兜得住）。
        if (applied.length) {
          applied.forEach(function (c) { resolvedClaimIds.add(c.id); });
          persistResolvedClaims();
          memberClaims.stale = applied;
        }
        // 20261016i：已拒绝的申请单独收集（仅本机展示，最多最近 30 条）——
        // 拒绝后从审核区移除但保留可追溯记录，避免「拒绝后申请凭空消失」的困惑。
        memberClaims.rejected = raw.filter(c => c.rejected).slice(-30).map(c => ({
          id: c.id, user: c.user, plan: c.plan || '6m', ts: c.ts || 0,
          rejectedAt: Number(c.rejectedAt) || 0
        }));
      } catch (e) { memberClaims.list = []; }
      finally { memberClaims.loading = false; }
    }
    // 「审核区」区最右侧的刷新按钮：强制重拉最新申请并给出回执
    async function refreshMemberClaims() {
      // 20261018h：先把「待上云」的已处理申请补传一次（上次开通/拒绝时云端没写成功的），
      // 再拉最新列表——保证点刷新既有补偿作用，也不会把已处理的申请又显示出来。
      let flushed = { done: 0, left: 0 };
      try { flushed = await flushClaimResolveQueue(); } catch (e) { /* 忽略，继续刷新 */ }
      await loadMemberClaims();
      if (memberClaims.loading) return;
      // 20261018e：把去重命中的「已核对开通过」申请在云端标记 resolved，彻底移出审核区
      // （换设备 / 清本机数据后也不会再回显）。
      const stale = (memberClaims.stale || []).slice();
      if (stale.length) {
        let ok = 0, fail = 0;
        for (const c of stale) {
          const m = await resolveClaimOnCloud(c.id, {});
          if (m) ok++; else { fail++; enqueueClaimResolve(c.id, false); }
        }
        showToast('已把 ' + stale.length + ' 条已核对开通过的申请移出审核区'
          + (fail ? ('（' + fail + ' 条云端标记失败，已加入自动重试）') : ''), fail ? 'warn' : 'success', fail ? 6000 : 4000);
        return;
      }
      const n = memberClaims.list.length;
      const q = claimQueue.length;
      const tail = q ? ('；另有 ' + q + ' 条已处理申请在等待上云（会自动重试）') : '';
      if (flushed.done) {
        showToast('已补传 ' + flushed.done + ' 条已处理申请到云端' + (q ? ('，仍有 ' + q + ' 条待重试') : ''), q ? 'warn' : 'success', q ? 6000 : 4000);
        return;
      }
      showToast((n ? ('已刷新：' + n + ' 条待审核支付申请') : '已刷新：暂无待审核支付申请') + tail, n ? 'success' : 'info', q ? 7000 : 3000);
    }
    // 解析某条申请所属的套餐月数：优先用申请里带的套餐，其次按金额推断（普通用户提交的申请只有金额时也能对）
    function claimMonths(c) {
      const p = c && c.plan;
      if (p === '1y') return 12;
      if (p === '2y') return 24;
      if (p === '6m') return 6;
      const amt = Number(c && c.amount) || 0;
      if (amt >= 4000) return 24;
      if (amt >= 2000) return 12;
      return 6;
    }
    /**
     * 20261012e：把「管理员已开通 / 已调整额度」传播到云端注册表。
     * 注册表是普通用户设备登录与门禁的权威数据源——不写上去，用户在自己设备登录时
     * 仍会提示「试用已结束」（正是本次故障根因：开通只落在管理员本机）。
     * 写失败（典型：没配 GitHub 令牌 / 令牌过期）时由调用方 toast 明确告知，
     * 不再静默——避免「本机显示已开通、用户却登不上」且无人知道。
     * @returns {Promise<{ok:boolean, error:string}>}
     */
    async function propagateMembershipGrant(username) {
      if (!A) return { ok: false, error: '鉴权模块未就绪' };
      // 20261018：必须用 syncAccountToCloud（直写→Worker 代写双路径），不能用
      // syncUserToRegistry（仅管理员令牌直写、无令牌时 skip）。否则管理员设备若没配
      // GitHub 令牌，会员只写在本机、云端注册表始终不更新，用户在自己设备登录时
      // loginRemote 取不到账号 → 回落本机 → 报「用户名或密码不正确」（本次故障根因）。
      if (typeof A.syncAccountToCloud !== 'function') return { ok: false, error: '当前版本不支持云端同步' };
      try {
        const r = await A.syncAccountToCloud(username);
        if (r && r.ok) {
          // 20261016j：会员已写云端，刷新列表并更新快照，该行不再显示「未保存」
          refreshUserList();
          markAccountSynced(username);
          return { ok: true, error: '' };
        }
        return { ok: false, error: (r && r.error) || '注册表写入失败' };
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      }
    }
    // 管理员一键开通某条待审核申请：会员从「该用户的支付时间」起算，并归入对应月期分类
    async function grantMemberClaim(claim) {
      if (!A) return;
      const months = claimMonths(claim);
      const payTs = Number(claim.ts) || 0;
      // 20261016d：跨设备注册的用户不在管理员本机账号表里，直接开理会报「用户不存在」。
      // 先从云端注册表把该账号合并回本机（只读云端、按用户名 upsert，绝不动云端），再重试——
      // 保证「普通用户注册 → 提交支付申请 → 管理员一键核对并开通」闭环可用，且用的就是对方注册时的用户名。
      let r = A.grantMembership(claim.user, months, { paidAt: payTs, amount: Number(claim.amount) || 0 });
      if ((!r || !r.ok) && r && r.error === '用户不存在' && typeof A.recoverFromRegistry === 'function') {
        try {
          const rec = await A.recoverFromRegistry();
          if (rec && rec.ok && rec.recovered > 0) {
            refreshUserList();
            r = A.grantMembership(claim.user, months, { paidAt: payTs, amount: Number(claim.amount) || 0 });
          }
        } catch (e) { /* 忽略，走下面的创建/提示 */ }
      }
      // 20261016h：仍找不到账号——用申请里附带的账号快照原样创建（含对方注册时的密码哈希），
      // 再开通。解决「普通用户在自己设备注册（无令牌、从不进云端注册表）→ 管理员设备
      // 看不到 → 核对并开通报用户不存在」（用户实测 yh123）。
      // 20261016h：记录本次是否「按申请信息新建了账号」，用于成功提示
      let createdFromClaim = false;
      // 20261018e：记录本次是否走了「占位会员凭证」兜底（旧版无账号申请）
      let placeholderGrant = false;
      if ((!r || !r.ok) && r && r.error === '用户不存在' && claim.acct && typeof A.createAccountFromSnapshot === 'function') {
        try {
          const cr = A.createAccountFromSnapshot(claim.acct);
          if (cr && cr.ok) {
            createdFromClaim = !!cr.created;
            // 云端同步失败不阻断开通（对方在自己设备仍可登录），但要显式告知
            if (cr.sync && typeof cr.sync.then === 'function') {
              cr.sync.then(function (sr) {
                if (sr && !sr.ok && !sr.skip) {
                  showToast('账号「' + claim.user + '」已按申请信息创建，但同步云端注册表失败：' + (sr.error || '未知错误'), 'error', 9000);
                } else if (sr && sr.ok) {
                  markAccountSynced(claim.user);   // 20261016j：新账号已上云，不算「未保存」
                }
              }).catch(function () { /* 忽略 */ });
            }
            refreshUserList();
            r = A.grantMembership(claim.user, months, { paidAt: payTs, amount: Number(claim.amount) || 0 });
          } else if (cr && cr.error) {
            showToast('用申请里的账号信息创建「' + claim.user + '」失败：' + cr.error, 'error', 9000);
            return;
          }
        } catch (e) { /* 走下面统一错误提示 */ }
      }
      // 20261016l：仍找不到账号——若本机「待审核注册申请」里有该用户名
      // （同设备注册 / 申请码导入过），先审核通过（沿用对方注册时的密码哈希）再开通，
      // 无需新建密码。解决「同设备注册的账号卡在待审、支付申请无从开通」。
      if ((!r || !r.ok) && r && r.error === '用户不存在' && typeof A.pendingUsers === 'function' && typeof A.approveUser === 'function') {
        try {
          const pend = (A.pendingUsers() || []).find(p => p.username === claim.user);
          if (pend) {
            const ar = A.approveUser(claim.user, 'user');
            if (ar && ar.ok) {
              if (ar.sync) {
                Promise.resolve(ar.sync).then(sr => { if (sr && sr.ok) markAccountSynced(claim.user); }).catch(() => {});
              }
              refreshUserList();
              r = A.grantMembership(claim.user, months, { paidAt: payTs, amount: Number(claim.amount) || 0 });
            }
          }
        } catch (e) { /* 走下面的占位凭证兜底 */ }
      }
      // 20261018e：账号在本机、云端注册表、申请快照、待审注册里都不存在（如旧版提交的 huyun1 / hy123 / yh123，
      // 线上实况：申请无 acct、注册表也没有该用户）→ 登记「占位会员凭证」：
      //   建一条无密码（hash 为空）但带 payMembershipUntil 的占位账号并写云端注册表。
      // 绝对安全：不生成、也不修改任何人的密码（占位账号任何设备都无法登录，因为它没有密码哈希）；
      // 提交者本就在自己设备有真实账号（含真实密码），登录时 loginRemote 因占位无 hash 回落本地，
      // accessDenyWithRemote 读云端会员放行；若换设备尚未注册，同名注册会自动认领这份会籍。
      // claimId 记进 paidClaimIds，审核区据此永久去重。exists 竞态（刚被别人建了真实账号）→ 回落正常开通。
      if ((!r || !r.ok) && r && r.error === '用户不存在' && typeof A.grantMembershipPlaceholder === 'function') {
        try {
          const ph = await A.grantMembershipPlaceholder(claim.user, months, { paidAt: payTs, amount: Number(claim.amount) || 0, claimId: claim.id });
          if (ph && ph.exists) {
            // 竞态：已存在真实账号 → 正常开通一次（带 claimId 进 paidClaimIds）
            r = A.grantMembership(claim.user, months, { paidAt: payTs, amount: Number(claim.amount) || 0, claimId: claim.id });
          } else if (ph && ph.ok) {
            r = { ok: true, until: ph.until, startAt: ph.startAt, user: { username: claim.user }, placeholderGrant: true, synced: ph.synced, loginReady: !!ph.loginReady, needPassword: !!ph.needPassword };
            placeholderGrant = true;
          } else if (ph && ph.error) {
            r = { ok: false, error: ph.error };
          }
        } catch (e) { /* 走下方统一错误提示 */ }
      }
      // 20261018e：账号在本机、云端注册表、申请快照、待审注册、占位凭证都不存在时，
      // 才回落下方统一的「用户不存在」引导（提示对方重新提交 / 申请码导入），
      // 由对方在自己设备用真实密码登录——从源头保证密码不被改动。
      if (!r || !r.ok) {
        const err = (r && r.error) || '开通失败';
        showToast(err === '用户不存在'
          ? (claim.acct
              ? '已尝试用申请里的账号信息创建「' + claim.user + '」，但仍开通失败，请重试；若持续失败，请让对方在登录页「👑 会员服务」重新提交一次申请'
              : '云端注册表里也没有「' + claim.user + '」，且这条申请没有附带账号信息（旧版提交）。请让对方在登录页「👑 会员服务（开通/续费）」里重新提交一次申请（新版会自动附带账号信息，即可一键开通）；或让对方把「申请码」发给你，在「审核区 → 注册审核 / 账号导入」区导入后再开通')
          : err, 'error', 12000);
        return;
      }
      // 云端传播：写注册表，让用户在自己设备登录时能立刻拿到会员（失败要显式告知）
      const prop = await propagateMembershipGrant(claim.user);
      // 审核通过：立即从「待审核」区移除该申请（乐观更新，确保无论后端标记是否成功都不再回显）
      if (claim.id) { resolvedClaimIds.add(claim.id); persistResolvedClaims(); }
      memberClaims.list = memberClaims.list.filter(c => c.id !== claim.id);
      // 标记该 claim 已处理：20261018h 起统一走 resolveClaimOnCloud（多通道，token-less），
      // 失败则入「持久重试队列」——绝不出现「本机审核区没了、云端还是 pending」的割裂状态
      // （那正是管理员刷新/换设备后申请又冒出来的原因）。
      let claimMarked = false;
      if (claim.id) {
        claimMarked = await resolveClaimOnCloud(claim.id, {});
        if (!claimMarked) enqueueClaimResolve(claim.id, false);
      }
      const startText = payTs ? fmtDateNum(payTs) : fmtDateNum(Date.now());
      const claimStateText = claimMarked
        ? '；审核申请已在云端标记为「已开通」'
        : '；审核申请状态稍后自动重试上传（点「刷新」可立即重试）';
      let msg;
      // 20261019d：开通即回执「能不能登录」。needPassword=true 说明该账号至今没有任何登录密码
      // （典型：管理员为旧版无账号申请登记会籍，或账号只在对方设备注册过），此时会员再有效也登不进来。
      const needPw = !!(r && r.needPassword);
      const untilText = fmtDateNum(Number(r && r.until) || 0);
      if (placeholderGrant) {
        // 20261018e：占位会员凭证——只登记会籍、不碰任何密码，对方用自己注册时的密码登录即生效。
        msg = '已为「' + claim.user + '」登记会员凭证（' + months + ' 个月，自支付日 ' + startText + ' 起算，有效期至 ' + untilText + '）';
        msg += prop.ok
          ? '；会籍已写入云端（未改动任何密码）'
          : '；会籍已登记在本机，但云端同步未成功（' + prop.error + '），请稍后重试或检查网络';
        msg += needPw
          ? '。⚠ 但该账号目前没有登录密码，用户无法登录：请点该行的「重置密码」设置一个密码，再通知用户用「用户名 + 新密码」登录'
          : '；对方用注册时的密码登录即生效';
        msg += claimStateText;
      } else {
        msg = '已为「' + claim.user + '」开通 ' + months + ' 个月会员（自支付日 ' + startText + ' 起算，有效期至 ' + untilText + '）';
        msg += claimStateText;
        if (createdFromClaim) msg += '；账号已按申请信息创建';
        if (needPw) {
          msg += '。⚠ 但该账号目前没有登录密码，用户无法登录：请点该行的「重置密码」设置一个密码，再通知用户用「用户名 + 新密码」登录';
        } else if (prop.ok) {
          msg += '，已同步云端，对方现在即可用注册时的密码登录';
        } else {
          msg += '；但云端注册表同步失败（' + prop.error + '），用户在其他设备可能仍无法登录';
        }
      }
      showToast(msg, (prop.ok && !needPw) ? 'success' : 'warn', (prop.ok && !needPw) ? 4200 : 12000);
      refreshUserList();          // 表格同步显示支付日期 / 额度 / 期分类
      await loadMemberClaims();
    }
    /* 20261016i：管理员「拒绝通过」——拒绝某条待审核申请。
     * 与「核对并开通」互斥：同一申请只能处理一次。拒绝后：
     *   · 本机乐观移除（入 resolvedClaimIds 持久集 + 从列表移除），不再回显审核区；
     *   · 云端标记优先走后端 /pay/claims/resolve（带 rejected，管理员无 GitHub 令牌也能标），
     *     失败回落管理员令牌直写 claims.json（resolved + rejected + rejectedAt）；
     *   · 被拒申请保留在文件里供追溯，界面在审核区底部「已拒绝」列表显示；
     *   · 对方重新提交支付申请后作为新申请进入审核区（Worker 去重只取代未决申请）。
     * 拒绝不触碰账号本身（不开通、不停用），用户仍可照原权限（试用/既有会员）登录。 */
    const rejectConfirmId = ref('');   // 行内二次确认：当前处于「确认拒绝？」状态的申请 id
    /**
     * 20261016r：把某条申请在云端标记为已处理（resolved）。
     * rejected=true 时并标 rejected/rejectedAt（拒绝通过）。
     * 优先走后端 /pay/claims/resolve（Worker 持 GH_PAT，token-less，管理员无 GitHub 令牌也能标），
     * 失败回落管理员令牌直写 claims.json（A.Sync.markClaimResolved）。返回是否成功标记。
     * 供 rejectMemberClaim 与 saveApprovedZoneChanges（保存设置）复用，确保拒绝状态可靠上云。
     */
    async function resolveClaimOnCloud(claimId, opts) {
      if (!A || !claimId) return false;
      const rejected = !!(opts && opts.rejected);
      let marked = false;
      // ① 20261018h：agent 侧多通道（设置里的代理地址 → 国内可达主域 → workers.dev），
      //    借 Worker 的 GH_PAT 写 claims.json，管理员浏览器不需要令牌。
      try {
        if (A.Sync && typeof A.Sync.resolveClaimRemote === 'function') {
          const rr = await A.Sync.resolveClaimRemote(claimId, rejected);
          if (rr && rr.ok) marked = true;
        }
      } catch (e) { /* 继续走下面的兼容路径 */ }
      // ② 兼容路径：老版本 Sync 模块没有 resolveClaimRemote 时，直接打当前配置的后端地址
      if (!marked) {
        try {
          const base = payApiBase();
          if (base) {
            const r = await fetch(base + '/pay/claims/resolve', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id: claimId, rejected })
            });
            if (r.ok) marked = true;
          }
        } catch (e) { /* 回落令牌直写 */ }
      }
      // ③ 最后兜底：管理员配了 GitHub 令牌 → 直写 claims.json
      if (!marked && A.Sync && A.Sync.markClaimResolved) {
        const mr = await A.Sync.markClaimResolved(claimId, { rejected });
        marked = !!(mr && mr.ok);
      }
      return marked;
    }
    async function rejectMemberClaim(claim) {
      if (!A || !claim || !claim.id) return;
      // 乐观更新：先入已处理集合并从列表移除，保证无论后端标记是否成功都不再回显
      resolvedClaimIds.add(claim.id); persistResolvedClaims();
      rejectedClaimIds.add(claim.id); persistRejectedClaims();   // 20261016r：记录为「已拒绝」，供保存设置上云
      memberClaims.list = memberClaims.list.filter(c => c.id !== claim.id);
      const marked = await resolveClaimOnCloud(claim.id, { rejected: true });
      // 20261018h：云端没标成功 → 入持久重试队列，刷新/重开页面仍会自动补传
      if (!marked) enqueueClaimResolve(claim.id, true);
      showToast(marked
        ? ('已拒绝「' + claim.user + '」的申请，该申请已从审核区移除（对方重新提交后会作为新申请进入审核区）')
        : ('已拒绝「' + claim.user + '」的申请（本机已移除；云端标记失败，可点「保存设置」或再点一次拒绝重试）'),
        marked ? 'success' : 'warn', marked ? 3600 : 9000);
      rejectConfirmId.value = '';
      await loadMemberClaims();
    }
    // 管理员手动开通（按用户名，无需待开通记录）
    async function grantMemberManual() {
      if (!A) return;
      const uname = (memberManual.username || '').trim();
      if (!uname) { showToast('请输入用户名', 'error'); return; }
      const months = memberManual.plan === '1y' ? 12 : (memberManual.plan === '2y' ? 24 : 6);
      const amount = planAmount(memberManual.plan);
      const payTs = Date.now();
      let r = A.grantMembership(uname, months, { paidAt: payTs, amount: amount });
      // 20261019d：账号只存在于别的设备时，先合并云端再重试；仍找不到则登记「占位会员凭证」，
      // 保证「管理员按用户名开通」一定能落库（云端也写得上），而不是简单报「用户不存在」。
      if ((!r || !r.ok) && r && r.error === '用户不存在' && typeof A.recoverFromRegistry === 'function') {
        try {
          const rec = await A.recoverFromRegistry();
          if (rec && rec.ok && rec.recovered > 0) {
            refreshUserList();
            r = A.grantMembership(uname, months, { paidAt: payTs, amount: amount });
          }
        } catch (e) { /* 继续走占位兜底 */ }
      }
      if ((!r || !r.ok) && r && r.error === '用户不存在' && typeof A.grantMembershipPlaceholder === 'function') {
        try {
          const ph = await A.grantMembershipPlaceholder(uname, months, { paidAt: payTs, amount: amount });
          if (ph && ph.ok) {
            r = { ok: true, until: ph.until, startAt: ph.startAt, loginReady: !!ph.loginReady, needPassword: !!ph.needPassword, placeholderGrant: true };
          } else if (ph && ph.exists) {
            r = A.grantMembership(uname, months, { paidAt: payTs, amount: amount });
          } else if (ph && ph.error) {
            r = { ok: false, error: ph.error };
          }
        } catch (e) { /* 走下方统一错误提示 */ }
      }
      if (!r || !r.ok) { showToast((r && r.error) || '开通失败', 'error'); return; }
      const prop = await propagateMembershipGrant(uname);
      const untilText = fmtDateNum(Number(r.until) || 0);
      let msg = '已为「' + uname + '」开通 ' + months + ' 个月会员（有效期至 ' + untilText + '）';
      msg += prop.ok ? '，已同步云端' : '；但云端同步失败（' + prop.error + '）';
      // 20261019d：开通回执必须说清「能不能登录」——没有密码的账号会员再有效也登不进来。
      msg += r.needPassword
        ? '。⚠ 但该账号目前没有登录密码，用户无法登录：请点该行的「重置密码」设置一个密码，再通知用户用「用户名 + 新密码」登录'
        : '，对方现在即可用注册时的密码登录';
      showToast(msg, (prop.ok && !r.needPassword) ? 'success' : 'warn', (prop.ok && !r.needPassword) ? 3600 : 12000);
      refreshUserList();
      memberManual.username = '';
    }
    // 试用非会员：仅列出「当前处于试用期」的普通用户，供管理员核对 / 续期 / 撤销。
    // 注意：已注册但未开通会员的普通用户不再归入此处（见 registeredNoMemberList，统一收口到「授权使用 → 未开通使用」子标签）。
    function trialUsersList() {
      return (userList.value || []).filter(u => {
        if (u.role !== 'user') return false;
        if (Number(u.payMembershipUntil) > Date.now()) return false; // 已是付费会员，排除
        return !!u.trialActive; // 仅试用中（已注册未开通不再混入「免费试用」）
      });
    }
    // 已注册未开通会员的普通用户：role=user、非待审核、无有效付费会员、不在试用期的账号。
    // 这些账号统一在「授权使用 → 未开通使用」子标签下呈现，便于管理员在此授权试用 / 开通。
    function registeredNoMemberList() {
      return (userList.value || []).filter(u => {
        if (u.role !== 'user') return false;
        if (u.status === 'pending') return false;                 // 待审核不算已注册
        if (Number(u.payMembershipUntil) > Date.now()) return false; // 付费会员排除
        if (u.trialActive) return false;                          // 试用中已在「免费试用」
        return true;
      });
    }

    // ===== 会员套餐映射 + 账号分类（管理员总览 / 授权使用字段）=====
    function planAmount(plan) {
      if (plan === '1y') return 2000;
      if (plan === '2y') return 4000;
      if (plan === '6m') return 1000;
      return 0;
    }
    function planMonthsNum(plan) { return plan === '1y' ? 12 : (plan === '2y' ? 24 : 6); }
    function planName(plan) {
      return plan === '1y' ? '12月期（¥2000）' : (plan === '2y' ? '24月期（¥4000）' : '6月期（¥1000）');
    }
    /** 套餐的额度月数文案：6个月 / 12个月 / 24个月 */
    function planMonthText(plan) {
      return plan ? (planMonthsNum(plan) + '个月') : '';
    }
    // 由账号当前状态推断所属套餐（仅付费会员返回 6m/1y/2y，否则 null）。
    // 必须以「真实付费会员」权威字段 payMembershipUntil + paidPlan 判定，
    // 不能优先取可编辑的 quotaMonths —— 否则管理员在用户表改「额度」列（只写 quotaMonths、未真实付费）
    // 会把「试用 / 未付费」账号错分进付费桶，破坏分类互斥与「分类清晰」要求。
    function planOfUser(u) {
      if (!u) return null;
      const pmu = Number(u.payMembershipUntil) || 0;
      const now = Date.now();
      if (pmu <= now) return null;            // 无有效真实付费会员（即使 quotaMonths 被改过也不按付费分类）
      if (u.paidPlan === '2y') return '2y';
      if (u.paidPlan === '1y') return '1y';
      if (u.paidPlan === '6m') return '6m';
      // 兜底：没有 paidPlan 时按剩余时长倒推（扫码回调等无套餐信息的路径）
      const months = (pmu - now) / (30 * 24 * 60 * 60 * 1000);
      if (months >= 18) return '2y';
      if (months >= 9) return '1y';
      return '6m';
    }
    /* ===== 20261007q：用户管理表格的「日期 / 额度」派生显示 =====
     * 数据来源：用户扫码支付后点「提交申请」提交的支付申请（plan / ts / amount），
     * 管理员点「核对并开通 / 手动开通」时由 Auth.grantMembership 落进账号
     * （paidAt / paidPlan / paidAmount / quotaMonths），此处只做展示派生。
     * 扫码回调路径没有套餐信息时，用「会员到期时间 − 套餐月数」倒推支付日期、用当前额度推断套餐。 */
    /** 账号的付费套餐：优先取落库的 paidPlan，否则按当前会员状态推断 */
    function paidPlanOf(u) {
      if (!u) return '';
      if (u.paidPlan) return u.paidPlan;
      if (Number(u.payMembershipUntil) > 0) return planOfUser(u) || '';
      return '';
    }
    /** 支付日期 'YYYY-MM-DD'：优先 paidAt，其次由到期时间倒推；无付费记录返回 '' */
    function paidDateText(u) {
      if (!u || u.role !== 'user') return '';
      const t = Number(u.paidAt) || 0;
      if (t > 0) return fmtDateNum(t);
      const plan = paidPlanOf(u);
      const pmu = Number(u.payMembershipUntil) || 0;
      if (plan && pmu > 0) return fmtDateNum(pmu - planMonthsNum(plan) * 30 * 24 * 60 * 60 * 1000);
      return '';
    }
    /** 额度行「期」分类文案：6月期（¥1000） / 12月期（¥2000） / 24月期（¥4000）；非付费返回 '未开通' */
    function planCategoryText(u) {
      const plan = paidPlanOf(u);
      return plan ? planName(plan) : '未开通';
    }
    /** 额度输入框回填值：管理员手填优先；为空时用付费套餐的月数（6 / 12 / 24）自动回填 */
    function quotaInputVal(u) {
      const q = Number(u && u.quotaMonths) || 0;
      if (q > 0) return q;
      const plan = paidPlanOf(u);
      return plan ? planMonthsNum(plan) : 0;
    }
    // 把「待开通」claim 整理为展示字段：金额 / 账号名称 / 开始时间 / 结束时间 / 时段
    function claimFields(c) {
      const plan = c.plan || '6m';
      const months = planMonthsNum(plan);
      const startTs = Number(c.ts) || 0;
      const endTs = startTs + months * 30 * 24 * 60 * 60 * 1000;
      // 用户提交的「我已支付请求开通」带实际支付金额(amount)；有则优先显示，便于管理员核对账单
      const money = (c.amount && Number(c.amount) > 0) ? '¥' + Number(c.amount) : '¥' + planAmount(plan);
      return {
        金额: money,
        账号名称: c.user,
        开始时间: startTs ? fmtDateTime(startTs) : '—',
        结束时间: startTs ? fmtDateTime(endTs) : '—',
        时段: planName(plan)
      };
    }
    // 把试用用户整理为展示字段
    function trialFields(u) {
      const endTs = Number(u.trialUntil) || 0;
      const days = Number(u.trialDays) || 0;
      const startTs = endTs - days * 24 * 60 * 60 * 1000;
      return {
        金额: '免费（非支付会员）',
        账号名称: u.username,
        开始时间: startTs > 0 ? fmtDateTime(startTs) : '—',
        结束时间: endTs ? fmtDateTime(endTs) : '—',
        时段: '试用' + days + '天'
      };
    }
    // ===== 20261106b：试用/会员临近到期统计 + 可点击统计定位账号 =====
    const EXPIRE_WARN_MS = 7 * 24 * 60 * 60 * 1000;   // 临近到期阈值：仅剩 7 天（含）即算「临近到期」
    /** 会员剩余天数：有效付费会员返回 >=0 的整数天；无有效会员返回 -1 */
    function memberDaysLeft(u) {
      const pmu = Number(u && u.payMembershipUntil) || 0;
      if (pmu <= Date.now()) return -1;
      return Math.ceil((pmu - Date.now()) / (24 * 60 * 60 * 1000));
    }
    /** 会员临近到期（剩 0~7 天） */
    function isMemberExpiring(u) {
      const d = memberDaysLeft(u);
      return d >= 0 && d <= 7;
    }
    /** 试用临近到期/已到期：已开通试用，且（进行中剩 <=7 天 或 已结束）
     *  ⚠️ 关键：已购买会员（属于 6月期/12月期/24月期等付费类）的用户不计此处，
     *  避免重复归类——付费会员归入对应付费类，仅未付费、仍处试用状态的用户才进「试用到期」。 */
    function isTrialExpiring(u) {
      if (planOfUser(u)) return false;              // 已付费会员 → 不计入试用到期
      const tu = Number(u && u.trialUntil) || 0;
      if (tu <= 0) return false;
      if (tu < Date.now()) return true;             // 已到期
      return (tu - Date.now()) <= EXPIRE_WARN_MS;   // 进行中剩 <=7 天
    }
    /** 统计卡点击筛选标签文案 */
    function statFilterLabel() {
      const m = {
        total: '全部账号', trialExpiring: '试用到期', memberExpiring: '会员临近到期',
        paid: '付费会员', trial: '免费试用', pending: '待审核', admin: '管理员'
      };
      return m[umStatFilter.value] || '统计明细';
    }
    /** 统计卡点击后，下方明细表展示的账号清单 */
    function umStatFilteredList() {
      const all = (userList.value || []);
      const f = umStatFilter.value;
      if (!f) return [];
      const ok = {
        total: function () { return true; },
        trialExpiring: isTrialExpiring,
        memberExpiring: isMemberExpiring,
        paid: function (u) { return !!planOfUser(u); },
        trial: function (u) { return !!u.trialActive; },
        pending: function (u) { return u.status === 'pending'; },
        admin: function (u) { return u.role === 'admin'; }
      }[f];
      return ok ? all.filter(ok) : [];
    }
    function setStatFilter(f) { umStatFilter.value = (umStatFilter.value === f) ? null : f; }
    function clearStatFilter() { umStatFilter.value = null; }
    /** 管理员「临近到期提醒」横幅数据：会员/试用剩 <=7 天的账号，按剩余天数升序 */
    function expiringSoonList() {
      const all = (userList.value || []);
      return all.filter(function (u) { return isMemberExpiring(u) || isTrialExpiring(u); })
        .map(function (u) {
          const isMem = memberDaysLeft(u) >= 0;
          const until = isMem ? Number(u.payMembershipUntil) : (Number(u.trialUntil) || 0);
          const left = isMem ? memberDaysLeft(u) : Math.max(0, Math.ceil(((Number(u.trialUntil) || 0) - Date.now()) / 86400000));
          return { username: u.username, role: u.role, kind: isMem ? '会员' : '试用', daysLeft: left, until: until, statusText: memberStatusText(u) };
        })
        .sort(function (a, b) { return a.daysLeft - b.daysLeft; });
    }
    /** 用户侧会员临期提醒（<=7 天）：每天最多提示一次；管理员不提示 */
    let _expiryWarnKey = '';
    function checkExpiryReminder() {
      const au = authUser.value;
      if (!au || au.role === 'admin') return;
      const d = memberDaysLeft(au);
      if (d < 0 || d > 7) return;
      const key = au.username + '@' + fmtDateNum(Date.now());
      if (_expiryWarnKey === key) return;
      _expiryWarnKey = key;
      showToast('您的会员将于 ' + d + ' 天后到期（' + fmtDateNum(Number(au.payMembershipUntil) || 0) + '），请及时续费以免中断使用', 'warn', 10000);
    }

    // 管理员总览：所有账号按会员类型精准分类 + 汇总统（分类和统计分析）
    function adminClassify() {
      const list = (userList.value || []);
      const cats = {
        trial: { key: 'trial', label: '试用非会员', amount: 0, items: [] },
        '6m': { key: '6m', label: '6月期（¥1000）用户', amount: 1000, items: [] },
        '1y': { key: '1y', label: '12月期（¥2000）用户', amount: 2000, items: [] },
        '2y': { key: '2y', label: '24月期（¥4000）用户', amount: 4000, items: [] },
        pending: { key: 'pending', label: '待审核', amount: 0, items: [] },
        admin: { key: 'admin', label: '管理员', amount: 0, items: [] }
      };
      for (const u of list) {
        if (u.role === 'admin') { cats.admin.items.push({ 账号名称: u.username, 角色: '管理员', 状态: memberStatusText(u) }); continue; }
        if (u.status === 'pending') { cats.pending.items.push({ 账号名称: u.username, 角色: '普通用户', 状态: '待审核' }); continue; }
        const plan = planOfUser(u);
        if (plan) {
          const pmu = Number(u.payMembershipUntil) || 0;
          const ms = planMonthsNum(plan) * 30 * 24 * 60 * 60 * 1000;
          cats[plan].items.push(claimFields({ user: u.username, plan: plan, ts: pmu - ms }));
        } else if (u.trialActive) {
          cats.trial.items.push(trialFields(u));
        }
        // 注意：已注册但未开通会员的普通用户（role=user、非 pending、非付费、非试用）不再归入「免费试用」，
        // 而是统一在「授权使用 → 未开通使用」子标签下呈现（见 registeredNoMemberList）。
      }
      const stats = {
        total: list.length,
        paidCount: cats['6m'].items.length + cats['1y'].items.length + cats['2y'].items.length,
        trialCount: cats.trial.items.length,
        pendingCount: cats.pending.items.length,
        adminCount: cats.admin.items.length,
        // 20261106b：临近到期统计（<=7 天）
        expiringTrialCount: list.filter(isTrialExpiring).length,
        memberExpiringCount: list.filter(isMemberExpiring).length,
        revenue: cats['6m'].items.length * 1000 + cats['1y'].items.length * 2000 + cats['2y'].items.length * 4000
      };
      // 分类展示顺序：24月期（¥4000）→ 免费试用 → 6月期（¥1000）→ 12月期（¥2000）
      const catList = [cats['2y'], cats.trial, cats['6m'], cats['1y']];
      return { cats: cats, catList: catList, stats: stats };
    }
    // 授权使用面板：某套餐下「已开通」的会员清单（只读展示，不再放审核/开通按钮，
    // 因为审核与开通已统一收敛到「审核区」板块）。数据来自 adminClassify 的分类结果。
    function authCatItems(plan) {
      const ac = adminClassify();
      return (ac.cats[plan] && ac.cats[plan].items) || [];
    }
    // 账户字段表（um-table）可见性：只显示已开通/授权的账号（管理员、付费会员、试用中），
    // 屏蔽未激活的空壳测试账号（如 123 / 789 之类从未授权过的账户），让表格只呈现「开通后」的账户。
    function isAccountShown(u) {
      if (!u) return false;
      if (u.role === 'admin') return true;
      const now = Date.now();
      if (Number(u.payMembershipUntil) > now) return true; // 付费会员
      if (u.trialActive) return true;                      // 试用中
      return false;
    }
    // 审核通过区（底部字段表）按当前上下文过滤：
    // - 在「授权使用」面板下，只显示当前子标签(umAuth)对应套餐的已通过账户，
    //   保证「24月期（¥4000）用户」页面的审核通过区只含支付¥4000的24月期账户，
    //   不混入其他月期 / 试用 / 管理员（分类严格互斥，与 planOfUser 口径一致）。
    // - 在「审核区」面板下，显示全部已注册（非待审）账户（含未开通会员），维持原总览行为。
    function approvedZoneList() {
      const all = (userList.value || []);
      if (umTab.value === 'auth') {
        const sub = umAuth.value;
        if (sub === 'trial') return trialUsersList();            // 试用非会员：仅试用中且非付费
        if (sub === 'none') return registeredNoMemberList();      // 未开通使用：已注册但无有效会员、未试用的普通用户
        return all.filter(u => planOfUser(u) === sub);            // 付费套餐：仅该套餐
      }
      if (umTab.value === 'review') {
        // 审核通过区：显示所有已注册、非待审账号（含已注册未开通会员 / 试用中 / 付费会员 / 管理员），
        // 即「所有状态的用户」，符合「审核通过区显示所有已注册用户」的要求。
        return all.filter(u => u.status !== 'pending');
      }
      return all.filter(u => isAccountShown(u));
    }

    // 管理员配置个人收款码（batch-A）随支付码功能删除；会员支付改为商户扫码方案。

    // 暴露给登录流程（auth-boot.js）在登录成功后做会员状态同步
    try { if (typeof window !== 'undefined') window.SNTMembership = { sync: syncMembership, open: openMembershipService }; } catch (_) {}
    // 用户须知（入口在「会员服务」左侧）
    const userNoticeModal = reactive({ show: false });
    function openUserNotice() { userNoticeModal.show = true; }

    /* batch16：准入码展示面板。
     * 以前用 prompt() 弹长串码，很多浏览器（尤其移动端 / 微信内置）会拦或截断，
     * 管理员复制不到，用户就拿不到授权 —— 这是「已授权三天却登不进」的关键一环。
     * 现在统一用这个面板：完整展示 + 一键复制。 */
    const approveCodeModal = reactive({ show: false, title: '', desc: '', code: '' });
    function showApproveCodePanel(opts) {
      const o = opts || {};
      approveCodeModal.title = o.title || '准入码';
      approveCodeModal.desc = o.desc || '';
      approveCodeModal.code = String(o.code || '');
      approveCodeModal.show = true;
    }
    function copyApproveCode() {
      const code = approveCodeModal.code;
      if (!code) return;
      copyText(code, '准入码已复制，发给对方即可');
    }

    /* ============ 本地数据管理（入口在「用户须知」左侧） ============
     * 纯静态站没有服务端，所有业务数据都存在当前浏览器（localStorage）里。
     * 这里把「本机到底存了什么 / 占多大 / 能不能删」透明地摆出来，并逐项提供删除。
     * 删除只影响这台设备的界面：官方快照（GitHub Action 抓的）在服务器上，不受影响。
     * ============================================================== */
    const LD_KEY_USERS = 'snt-auth-users-v1';   // 账号表：同一浏览器上共用（否则没法登录）
    const LD_KEY_SESSION = 'snt-auth-session-v1';
    const LD_KEY_CLOUD = 'cloud-creds-v1';      // 升级前的共用旧键；现在按账号隔离，见 ldCloudKey()

    /** 本账号的云同步凭据键（按账号隔离，普通账号拿不到管理员的 Token） */
    function ldCloudKey() {
      return (typeof CloudSync !== 'undefined' && CloudSync.credsKey) ? CloudSync.credsKey() : LD_KEY_CLOUD;
    }

    const localDataModal = reactive({
      show: false,
      previewId: '', previewTitle: '', previewText: '',
      confirmId: '',          // 单行「确认删除」的行 id
      confirmClear: false     // 底部「确认清空业务数据」
    });
    const localDataRows = ref([]);
    const localDataUsageText = ref('0 B');
    const localDataKeyText = ref('');   // 当前账号的数据存在哪个键上

    function ldBytes(v) {
      const s = typeof v === 'string' ? v : JSON.stringify(v === undefined ? null : v);
      try { return new TextEncoder().encode(s).length; } catch (e) { return s.length; }
    }
    function ldSizeText(n) {
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      return (n / 1024 / 1024).toFixed(2) + ' MB';
    }
    function ldCountText(n, unit) { return Number(n || 0) + ' ' + unit; }
    function ldSumLen(obj) {
      return Object.keys(obj || {}).reduce((s, k) => s + ((obj[k] && obj[k].length) || 0), 0);
    }
    function ldReadRaw(key) {
      try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
    }
    function ldHasKey(key) {
      try { return !!localStorage.getItem(key); } catch (e) { return false; }
    }

    /** 本机存储的全部数据桶（每次打开弹窗重新计算，保证是最新值） */
    function ldBuckets() {
      const me = (authUser.value && authUser.value.username) || '';
      const isAdmin = can('users.manage');
      return [
        { id: 'news', name: '新闻数据', icon: '📰', unit: '条',
          count: v => (v || []).length,
          desc: '新闻追踪页的全部新闻（来源、分类、关联股票、AI 解读三字段）',
          raw: () => D.news || [], clear: () => { D.news = []; } },
        { id: 'stockPools', name: '股票池', icon: '💹', unit: '组',
          count: v => (v || []).length,
          desc: '按日期分组的自选股票池',
          raw: () => D.stockPools || [], clear: () => { D.stockPools = []; } },
        { id: 'sectorPools', name: '选股板块', icon: '🧩', unit: '个',
          count: v => (v || []).length,
          desc: '自建的概念/行业板块（含成分股与主营业务）',
          raw: () => D.sectorPools || [], clear: () => { D.sectorPools = []; } },
        { id: 'favorites', name: '收藏股票', icon: '⭐', unit: '只',
          count: v => (v || []).length,
          desc: '收藏夹里的股票',
          raw: () => D.favorites || [], clear: () => { D.favorites = []; } },
        { id: 'holdings', name: '我的持仓', icon: '💼', unit: '只',
          count: v => (v || []).length,
          desc: '当前账号（' + (me || '未登录') + '）的持仓记录，其他账号不受影响',
          raw: () => (D.holdings && D.holdings[me]) || [],
          clear: () => { if (D.holdings && me) delete D.holdings[me]; } },
        { id: 'dailyData', name: '每日行情数据', icon: '📈', unit: '天',
          count: v => Object.keys(v || {}).length,
          desc: '按日期缓存的股票行情（刷新现价时产生，删掉后下次刷新会重新取）',
          raw: () => D.dailyData || {}, clear: () => { D.dailyData = {}; } },
        { id: 'hotTopicSnapshots', name: '热点快照（本机缓存）', icon: '🌐', unit: '天',
          count: v => Object.keys(v || {}).length,
          desc: '「全球信息」页缓存在本机的热点榜单快照',
          raw: () => D.hotTopicSnapshots || {}, clear: () => { D.hotTopicSnapshots = {}; } },
        { id: 'hotCache', name: '热门榜缓存', icon: '🔥', unit: '条',
          count: v => [v.hotBoards, v.hotStocks, v.preMarketBoards, v.amplitudeBoards, v.newListedStocks]
            .reduce((s, a) => s + ((a && a.length) || 0), 0),
          desc: '最近一次的热门板块 / 热门股票 / 盘前热点 / 振幅板块 / 新上市股票',
          raw: () => ({
            hotBoards: D.hotBoards, hotStocks: D.hotStocks,
            preMarketBoards: D.preMarketBoards, amplitudeBoards: D.amplitudeBoards,
            newListedStocks: D.newListedStocks
          }),
          clear: () => { D.hotBoards = []; D.hotStocks = []; D.preMarketBoards = []; D.amplitudeBoards = []; D.newListedStocks = []; } },
        { id: 'layout', name: '表格列宽', icon: '📐', unit: '列',
          count: v => Object.keys(v.holdingColWidths || {}).length + Object.keys(v.filterColWidths || {}).length
            + Object.keys(v.sectorColWidths || {}).length,
          desc: '你拖动过的列宽记忆（持仓 / 筛选 / 板块详情）',
          raw: () => ({
            holdingColWidths: D.holdingColWidths,
            filterColWidths: D.filterColWidths,
            sectorColWidths: D.sectorColWidths
          }),
          clear: () => { D.holdingColWidths = {}; D.filterColWidths = {}; D.sectorColWidths = {}; } },
        { id: 'financePush', name: '财经推送网址', icon: '📺', unit: '项',
          count: v => ((v && v.url) ? 1 : 0),
          desc: '「财经推送」里嵌入的网址与锁定状态',
          raw: () => D.financePush || {},
          clear: () => { D.financePush = { url: '', locked: false }; } },
        { id: 'settings', name: '系统设置', icon: '⚙️', unit: '项',
          count: v => Object.keys(v || {}).length,
          desc: '新闻代理地址、AI 解读接口与密钥、主题分类等（删除后恢复出厂默认）',
          danger: true, raw: () => D.settings || {},
          // 20261111f：用户显式删除「系统设置」时同步清掉独立备份，避免下次启动又把旧 Key 复活
          clear: () => { D.settings = Store._default().settings; clearPrefsMirror(); } },
        { id: 'authUsers', name: '本机账号表', icon: '👥', unit: '个',
          count: v => (v || []).length,
          desc: '存放在这台设备上的账号（密码只存哈希，不存明文）',
          adminOnly: true, locked: true, danger: true,
          raw: () => ldReadRaw(LD_KEY_USERS) || [], clear: () => { } },
        { id: 'session', name: '登录会话', icon: '🔑', unit: '项',
          count: () => (ldHasKey(LD_KEY_SESSION) ? 1 : 0),
          desc: '当前设备的登录状态；删除后本页立即退出登录，需重新输入密码',
          raw: () => ldReadRaw(LD_KEY_SESSION) || {},
          danger: true,
          clear: () => { try { localStorage.removeItem(LD_KEY_SESSION); } catch (e) { /* ignore */ } } },
        { id: 'cloudCreds', name: '云同步凭据', icon: '☁️', unit: '项',
          count: () => (ldHasKey(ldCloudKey()) ? 1 : 0),
          desc: '本账号（' + (me || '未登录') + '）的 GitHub Gist 同步 Token；删除后需重新填写才能同步',
          raw: () => ldReadRaw(ldCloudKey()) || {},
          danger: true,
          clear: () => { try { localStorage.removeItem(ldCloudKey()); } catch (e) { /* ignore */ } } },
        { id: 'legacyStore', name: '升级前的旧共享数据', icon: '🗃️', unit: '项',
          count: () => (Store.legacyInfo().exists ? 1 : 0),
          desc: '旧版本所有账号共用一份数据时留下的那份记录（已迁移到管理员账号）。确认数据没问题后可删除，普通账号读不到它',
          adminOnly: true, danger: true,
          showIf: () => Store.legacyInfo().exists,
          raw: () => ldReadRaw(Store.legacyInfo().key) || {},
          clear: () => { Store.clearLegacy(); } }
      ].filter(b => (!b.adminOnly || isAdmin) && (!b.showIf || b.showIf()));
    }

    /** localStorage 实际占用（含所有键名与键值，比上面各项相加更准确） */
    function ldStorageUsage() {
      let total = 0;
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          total += ldBytes(k) + ldBytes(localStorage.getItem(k) || '');
        }
      } catch (e) { /* ignore */ }
      return total;
    }

    function refreshLocalDataRows() {
      const rows = ldBuckets().map(b => {
        const raw = b.raw();
        const size = ldBytes(raw);
        return {
          id: b.id, name: b.name, icon: b.icon, desc: b.desc,
          countText: ldCountText(b.count ? b.count(raw) : 1, b.unit),
          sizeText: ldSizeText(size),
          size: size,
          isEmpty: size <= 8,        // [] / {} 序列化后只有 2 字节
          danger: !!b.danger,
          locked: !!b.locked
        };
      });
      localDataRows.value = rows;
      localDataUsageText.value = ldSizeText(ldStorageUsage());
      // 让管理员一眼确认「这份数据挂在哪个键上」——账号隔离是否生效看这里
      const who = (authUser.value && authUser.value.username) || '';
      localDataKeyText.value = Store.STORAGE_KEY + '（当前账号：' + (who || '未登录') + '）';
      return rows;
    }

    function openLocalData() {
      // 双保险：入口按钮已按权限隐藏，这里再挡一次（旧缓存 / 控制台调用都拦得住）
      if (!can('data.clear')) { showToast('本机数据管理仅管理员可用', 'error'); return; }
      localDataModal.previewId = '';
      localDataModal.previewTitle = '';
      localDataModal.previewText = '';
      localDataModal.confirmId = '';
      localDataModal.confirmClear = false;
      refreshLocalDataRows();
      localDataModal.show = true;
    }

    /** 查看原始 JSON（截断到 4000 字符，设置里的 AI Key 做打码） */
    function previewLocalData(row) {
      const b = ldBuckets().find(x => x.id === row.id);
      if (!b) return;
      let text;
      try { text = JSON.stringify(b.raw(), null, 2); } catch (e) { text = String(b.raw()); }
      if (!text) text = '（空）';
      // 任何形如 token / password / hash / key / secret 的字段一律打码，避免在界面上二次泄露
      text = text.replace(
        /"([A-Za-z0-9_]*(?:[Tt]oken|[Pp]assword|[Hh]ash|[Kk]ey|[Ss]ecret)[A-Za-z0-9_]*)"\s*:\s*"[^"]*"/g,
        '"$1": "*** 已隐藏 ***"'
      );
      const LIMIT = 4000;
      if (text.length > LIMIT) text = text.slice(0, LIMIT) + '\n\n…（内容较长，仅显示前 4000 个字符）';
      localDataModal.previewId = row.id;
      localDataModal.previewTitle = row.icon + ' ' + row.name;
      localDataModal.previewText = text;
    }
    function closeLocalDataPreview() {
      localDataModal.previewId = '';
      localDataModal.previewTitle = '';
      localDataModal.previewText = '';
    }

    function askDeleteLocalData(row) {
      localDataModal.confirmId = row.id;
      localDataModal.confirmClear = false;
    }
    function cancelDeleteLocalData() { localDataModal.confirmId = ''; }

    function doDeleteLocalData(row) {
      const b = ldBuckets().find(x => x.id === row.id);
      localDataModal.confirmId = '';
      if (!b || b.locked) return;
      b.clear();
      if (localDataModal.previewId === b.id) closeLocalDataPreview();
      if (b.id === 'session') {           // 删掉会话 = 退出登录（由登录关卡接管）
        try { Store.saveNow(); } catch (e) { /* ignore */ }
        showToast('已删除登录会话，正在退出登录…', 'info');
        doLogout();
        return;
      }
      try { Store.saveNow(); } catch (e) { /* ignore */ }
      refreshLocalDataRows();
      showToast('已删除「' + b.name + '」', 'success');
    }

    function askClearLocalBusinessData() {
      localDataModal.confirmClear = true;
      localDataModal.confirmId = '';
    }
    /** 一键清空业务数据：不动持仓、设置、账号与登录态 */
    function doClearLocalBusinessData() {
      localDataModal.confirmClear = false;
      D.news = [];
      D.stockPools = [];
      D.sectorPools = [];
      D.favorites = [];
      D.dailyData = {};
      D.hotTopicSnapshots = {};
      D.hotBoards = [];
      D.hotStocks = [];
      D.preMarketBoards = [];
      D.amplitudeBoards = [];
      closeLocalDataPreview();
      try { Store.saveNow(); } catch (e) { /* ignore */ }
      refreshLocalDataRows();
      showToast('已清空业务数据（持仓、设置与账号已保留）', 'success');
    }

    const myHoldings = computed(() => {
      const u = authUser.value && authUser.value.username;
      return u ? Store.getUserHoldings(u) : [];
    });

    function holdingDays(h) { return h.entryDate ? Store.daysSince(h.entryDate) : 0; }
    function holdingCost(h) {                 // 成本金额 = 建仓价 × 数量
      const ep = parseFloat(h.entryPrice), sh = parseFloat(h.shares);
      if (isNaN(ep) || isNaN(sh)) return null;
      return ep * sh;
    }
    function holdingMarketValue(h) {          // 市值 = 现价 × 数量
      const cp = parseFloat(h.currentPrice), sh = parseFloat(h.shares);
      if (isNaN(cp) || isNaN(sh)) return null;
      return cp * sh;
    }
    function holdingChangePct(h) {            // 持仓涨跌幅（相对建仓价）
      const ep = parseFloat(h.entryPrice), cp = parseFloat(h.currentPrice);
      if (isNaN(ep) || ep === 0 || isNaN(cp)) return null;
      return (cp - ep) / ep * 100;
    }
    function holdingProfit(h) {               // 盈亏金额（扣手续费）
      const ep = parseFloat(h.entryPrice), cp = parseFloat(h.currentPrice), sh = parseFloat(h.shares);
      const fee = parseFloat(h.fee) || 0;
      if (isNaN(ep) || isNaN(cp) || isNaN(sh)) return null;
      const raw = (cp - ep) * sh;
      return (h.direction === 'short' ? -raw : raw) - fee;
    }
    function holdingProfitPct(h) {            // 盈亏比例 = 盈亏 / 成本
      const cost = holdingCost(h), profit = holdingProfit(h);
      if (cost == null || profit == null || cost === 0) return null;
      return profit / cost * 100;
    }

    const holdingSummary = computed(() => {
      let totalCost = 0, totalMarket = 0, totalProfit = 0, count = 0;
      for (const h of myHoldings.value) {
        const c = holdingCost(h), m = holdingMarketValue(h), p = holdingProfit(h);
        if (c != null) totalCost += c;
        if (m != null) totalMarket += m;
        if (p != null) totalProfit += p;
        count++;
      }
      return { totalCost, totalMarket, totalProfit, pct: totalCost > 0 ? totalProfit / totalCost * 100 : null, count };
    });

    const holdingSortKey = ref('entryDate');
    const holdingSortDir = ref('desc');
    const sortedHoldings = computed(() => {
      const list = [...myHoldings.value];
      const k = holdingSortKey.value, dir = holdingSortDir.value === 'asc' ? 1 : -1;
      list.sort((a, b) => {
        let va, vb;
        if (k === 'days') { va = holdingDays(a); vb = holdingDays(b); }
        else if (k === 'changePct') { va = holdingChangePct(a); vb = holdingChangePct(b); }
        else if (k === 'profit') { va = holdingProfit(a); vb = holdingProfit(b); }
        else if (k === 'marketValue') { va = holdingMarketValue(a); vb = holdingMarketValue(b); }
        else { va = a[k]; vb = b[k]; }
        va = parseFloat(va); vb = parseFloat(vb);
        if (isNaN(va)) va = dir > 0 ? Infinity : -Infinity;
        if (isNaN(vb)) vb = dir > 0 ? Infinity : -Infinity;
        return (va - vb) * dir;
      });
      return list;
    });
    function sortHoldingBy(key) {
      if (holdingSortKey.value === key) holdingSortDir.value = holdingSortDir.value === 'asc' ? 'desc' : 'asc';
      else { holdingSortKey.value = key; holdingSortDir.value = 'desc'; }
    }
    function holdingSortIcon(key) {
      if (holdingSortKey.value !== key) return '⇅';
      return holdingSortDir.value === 'asc' ? '↑' : '↓';
    }

    function onHoldingStockSearch() {
      clearTimeout(holdingModal._t);
      const kw = (holdingModal.stockSearch || '').trim();
      if (!kw) { holdingModal.suggestions = []; return; }
      holdingModal._t = setTimeout(async () => {
        const r = await StockAPI.searchStocks(kw);
        holdingModal.suggestions = (r || []).slice(0, 8);
      }, 300);
    }
    function pickHoldingStock(s) {
      holdingModal.data.code = StockAPI.inferPrefix(s.pureCode || s.code || '');
      holdingModal.data.name = s.name || '';
      holdingModal.stockSearch = s.name ? (s.name + (s.pureCode ? '(' + s.pureCode + ')' : '')) : holdingModal.data.code;
      holdingModal.suggestions = [];
    }
    function openAddHolding() {
      holdingModal.isEdit = false;
      holdingModal.data = blankHolding();
      holdingModal.stockSearch = '';
      holdingModal.suggestions = [];
      holdingModal.show = true;
    }
    function editHolding(h) {
      holdingModal.isEdit = true;
      holdingModal.data = JSON.parse(JSON.stringify(h));
      holdingModal.stockSearch = h.name ? (h.name + (h.code ? '(' + pureCode(h.code) + ')' : '')) : (h.code || '');
      holdingModal.suggestions = [];
      holdingModal.show = true;
    }
    function saveHolding() {
      const d = holdingModal.data;
      if (!d.code) { showToast('请选择股票', 'error'); return; }
      if (!d.entryDate) { showToast('请填写建仓日期', 'error'); return; }
      const ep = parseFloat(d.entryPrice), sh = parseFloat(d.shares), cp = parseFloat(d.currentPrice);
      if (isNaN(ep) || ep <= 0) { showToast('建仓价必须大于 0', 'error'); return; }
      if (isNaN(sh) || sh <= 0) { showToast('持仓数量必须大于 0', 'error'); return; }
      if (d.currentPrice === '' || d.currentPrice == null || isNaN(cp)) d.currentPrice = ep;
      const u = authUser.value && authUser.value.username;
      if (!u) { showToast('未获取到当前用户', 'error'); return; }
      const rec = {
        code: d.code, name: d.name || '', entryDate: d.entryDate,
        entryPrice: ep, currentPrice: parseFloat(d.currentPrice), shares: sh,
        direction: d.direction || 'long', fee: parseFloat(d.fee) || 0, note: (d.note || '').trim()
      };
      if (holdingModal.isEdit) { Store.updateHolding(u, d.id, rec); showToast('已更新持仓', 'success'); }
      else { Store.addHolding(u, rec); showToast('已添加持仓', 'success'); }
      holdingModal.show = false;
    }
    function deleteHoldingRow(h) {
      const u = authUser.value && authUser.value.username;
      if (!u) return;
      if (!confirm('确认删除该持仓？')) return;
      Store.deleteHolding(u, h.id);
      showToast('已删除', 'success');
    }

    // ===== 交易逻辑记录表：增删改 + 右键落点 =====
    function blankTradeLogic() {
      return { id: null, date: Store.today(), marketEnv: [], goodSectors: [], goodStocks: [], turnEnv: [], turnSectors: [], turnStocks: [] };
    }
    // 交易逻辑行：默认按插入序；点击表头「时间」可切换 最新在前 / 最早在前 / 默认
    const tradeLogicRows = computed(() => {
      const list = Store.getUserTradeLogic(Store.account);
      const dir = tradeLogicSortDir.value;
      if (dir === 'none' || !list.length) return list;
      const arr = [...list].sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''), 'zh'));
      return dir === 'asc' ? arr : arr.reverse();
    });
    const tradeLogicSortIcon = computed(() => {
      if (tradeLogicSortDir.value === 'none') return '⇅';
      return tradeLogicSortDir.value === 'asc' ? '▲' : '▼';
    });
    function toggleTradeLogicSort() {
      const cur = tradeLogicSortDir.value;
      tradeLogicSortDir.value = cur === 'none' ? 'desc' : (cur === 'desc' ? 'asc' : 'none');
    }
    function openTradeLogicPanel() { tradeLogicOpen.value = !tradeLogicOpen.value; }
    // 录入行始终可见（表格最后一行），无需点击新增；resetTradeLogicForm 复位为空白新增态
    function resetTradeLogicForm() {
      Object.assign(tradeLogicForm, blankTradeLogic());
      tradeLogicForm.isEdit = false;
      for (const k in tradeLogicInputs) tradeLogicInputs[k] = '';
    }
    function editTradeLogicRow(rec) {
      Object.assign(tradeLogicForm, JSON.parse(JSON.stringify(rec)));
      tradeLogicForm.isEdit = true;
      for (const k in tradeLogicInputs) tradeLogicInputs[k] = '';
    }
    function saveTradeLogic() {
      const d = tradeLogicForm;
      const u = Store.account;
      if (!u) { showToast('未获取到当前用户', 'error'); return; }
      if (!d.date) { showToast('请选择时间', 'error'); return; }
      const rec = {
        date: d.date,
        marketEnv: [...d.marketEnv], goodSectors: [...d.goodSectors], goodStocks: [...d.goodStocks],
        turnEnv: [...d.turnEnv], turnSectors: [...d.turnSectors], turnStocks: [...d.turnStocks]
      };
      if (d.isEdit) { Store.updateTradeLogic(u, d.id, rec); showToast('已更新交易逻辑', 'success'); }
      else { Store.addTradeLogic(u, rec); showToast('已添加交易逻辑', 'success'); }
      resetTradeLogicForm();
      // 已登录云端则立即同步上传，确保云端也留存最新交易逻辑（避免云端为空数组时加载覆盖本地）
      if (cloud && cloud.loggedIn) { try { syncToCloud(); } catch (_) {} }
    }
    function deleteTradeLogicRow(rec) {
      const u = Store.account;
      if (!u) return;
      if (!confirm('确认删除该交易逻辑记录？')) return;
      Store.deleteTradeLogic(u, rec.id);
      showToast('已删除', 'success');
    }
    function addTradeLogicChip(field) {
      const v = (tradeLogicInputs[field] || '').trim();
      if (!v) return;
      if (!tradeLogicForm[field].includes(v)) tradeLogicForm[field].push(v);
      tradeLogicInputs[field] = '';
    }
    function removeTradeLogicChip(field, idx) {
      const arr = tradeLogicForm[field];
      if (arr && arr[idx] != null) arr.splice(idx, 1);
    }
    /** 按建仓日取历史收盘价作为建仓价（不复权真实价） */
    async function fetchEntryPrice() {
      const d = holdingModal.data;
      if (!d.code || !d.entryDate) { showToast('请先选择股票并填写建仓日期', 'error'); return; }
      try {
        const px = await StockAPI.getHistoryClose(StockAPI.inferPrefix(d.code), d.entryDate);
        if (px == null) { showToast('该日无行情（可能停牌或未上市）', 'error'); return; }
        d.entryPrice = +px.toFixed(2);
        if (d.currentPrice == null || d.currentPrice === '') d.currentPrice = +px.toFixed(2);
        showToast('已按建仓日填入收盘价', 'success');
      } catch (e) { showToast('取价失败：' + e.message, 'error'); }
    }
    /** 刷新全部持仓现价（用户手动触发；暂停时同样不发起请求） */
    async function refreshHoldingPrices() {
      const list = myHoldings.value;
      if (!list.length) return;
      if (guardDataUpdate('持仓现价刷新')) return;
      holdingRefreshing.value = true;
      try {
        const codes = [...new Set(list.map(h => StockAPI.inferPrefix(h.code)).filter(Boolean))];
        const quotes = await StockAPI.getQuotes(codes);
        const map = {};
        for (const c of codes) {
          const q = quotes[c];
          if (q && q.price != null && !isNaN(q.price)) map[c] = q.price;
        }
        const u = authUser.value && authUser.value.username;
        Store.setHoldingPrices(u, map);
        const hit = Object.keys(map).length;
        showToast(hit ? `已刷新 ${hit}/${codes.length} 只现价` : '未能获取现价（接口限流或代码无效）', hit ? 'success' : 'error');
      } catch (e) {
        showToast('刷新现价失败：' + e.message, 'error');
      } finally {
        holdingRefreshing.value = false;
      }
    }

    // 为单条新闻补全股价
    async function fillPriceForNews(item, silent) {
      if (guardDataUpdate('股价获取', silent)) return;
      const stocks = parseStocks(item.relatedStocks);
      if (!stocks.length) {
        if (!silent) showToast('该新闻未关联股票', 'error');
        return;
      }
      const primary = stocks[0];
      if (!primary.code) {
        if (!silent) showToast('关联股票代码无效', 'error');
        return;
      }
      if (!silent) showToast('正在获取股价...', 'info');
      try {
        const tasks = [
          StockAPI.getQuote(primary.code),
          StockAPI.get924Price(primary.code),
          StockAPI.getHistoryClose(primary.code, item.date)
        ];
        const [quote, p924, newsDay] = await Promise.all(tasks);
        if (quote) {
          item.todayPrice = quote.price;
          item.todayChange = quote.changePercent;
        }
        if (p924 != null) item.price924 = p924;
        if (newsDay != null) item.newsDayPrice = newsDay;
        item.daysSince = Store.daysSince(item.date);
        // 计算涨幅
        if (item.newsDayPrice && item.todayPrice) {
          item.changeSinceNews = +(((item.todayPrice - item.newsDayPrice) / item.newsDayPrice) * 100).toFixed(2);
        }
        if (item.price924 && item.todayPrice) {
          item.changeSince924 = +(((item.todayPrice - item.price924) / item.price924) * 100).toFixed(2);
        }
        if (!silent) showToast('股价已更新', 'success');
      } catch (e) {
        if (!silent) showToast('股价获取失败', 'error');
      }
    }

    // 批量刷新所有新闻股价
    async function refreshAllPrices() {
      if (guardDataUpdate('批量补价')) return;
      const list = filteredNews.value.filter(n => parseStocks(n.relatedStocks).length);
      if (!list.length) {
        showToast('没有可刷新股价的新闻', 'error');
        return;
      }
      priceLoading.value = true;
      showToast(`正在刷新 ${list.length} 条新闻的股价...`, 'info');
      // 按股票代码分组，避免同一只股票重复请求历史数据
      const stockGroups = {};
      for (const n of list) {
        const s = parseStocks(n.relatedStocks)[0];
        if (!s.code) continue;
        if (!stockGroups[s.code]) stockGroups[s.code] = [];
        stockGroups[s.code].push(n);
      }
      const codes = Object.keys(stockGroups);
      try {
        // 实时行情批量获取
        const quotes = await StockAPI.getQuotes(codes);
        let stockCount = 0;
        for (const [code, newsItems] of Object.entries(stockGroups)) {
          stockCount++;
          showToast(`正在获取 ${code} 的历史价格... (${stockCount}/${codes.length})`, 'info');
          // 924 股价：每只代码只请求一次
          const p924 = await StockAPI.get924Price(code);
          // 新闻日股价：按日期去重，每个日期只请求一次
          const dates = [...new Set(newsItems.map(n => n.date).filter(Boolean))];
          const newsDayPrices = {};
          for (const date of dates) {
            newsDayPrices[date] = await StockAPI.getHistoryClose(code, date);
          }
          const q = quotes[code];
          for (const n of newsItems) {
            if (q) {
              n.todayPrice = q.price;
              n.todayChange = q.changePercent;
            }
            if (p924 != null) n.price924 = p924;
            const nd = newsDayPrices[n.date];
            if (nd != null) n.newsDayPrice = nd;
            n.daysSince = Store.daysSince(n.date);
            if (n.newsDayPrice && n.todayPrice) {
              n.changeSinceNews = +(((n.todayPrice - n.newsDayPrice) / n.newsDayPrice) * 100).toFixed(2);
            }
            if (n.price924 && n.todayPrice) {
              n.changeSince924 = +(((n.todayPrice - n.price924) / n.price924) * 100).toFixed(2);
            }
          }
        }
        showToast(`已刷新 ${list.length} 条新闻股价`, 'success');
      } catch (e) {
        showToast('刷新失败：' + e.message, 'error');
      } finally {
        priceLoading.value = false;
      }
    }

    // ===== 导入新闻 =====
    const importModal = reactive({
      show: false,
      tab: 'paste',
      date: Store.today(),
      text: ''
    });
    function openImportDialog() {
      importModal.date = Store.today();
      importModal.text = '';
      importModal.tab = 'paste';
      importModal.show = true;
    }
    const previewImportCount = computed(() => {
      if (importModal.tab !== 'paste') return 0;
      return importModal.text.split(/\n+/).map(s => s.trim()).filter(Boolean).length;
    });
    function doPasteImport() {
      const lines = importModal.text.split(/\n+/).map(s => s.trim()).filter(Boolean);
      if (!lines.length) {
        showToast('没有可导入的内容', 'error');
        return;
      }
      let added = 0;
      for (const line of lines) {
        Store.addNews({
          date: importModal.date || Store.today(),
          content: line,
          conceptCategory: '',
          industryCategory: '',
          customTag: '',
          relatedStocks: [],
          category: '',
          newsDayPrice: null,
          price924: null,
          todayPrice: null,
          daysSince: Store.daysSince(importModal.date)
        });
        added++;
      }
      showToast(`已导入 ${added} 条新闻`, 'success');
      importModal.show = false;
      // 尝试批量补价（自动补价同样受顶部「暂停」开关控制）
      nextTick(() => {
        const fresh = D.news.slice(0, added);
        if (autoRefreshPaused()) pauseHint('导入后的自动补价');
        else setTimeout(() => refreshAllPrices(), 300);
      });
    }

    // 一键抓取财经快讯（通过 Cloudflare Worker 代理，免费）
    async function doScrapeImport() {
      const date = importModal.date;
      const base = (D.settings.proxyUrl || '').trim().replace(/\/+$/, '');
      if (!base) {
        showToast('请先在「设置」里填写新闻代理地址（免费Cloudflare Worker）', 'error');
        return;
      }
      showToast('正在通过代理抓取财经快讯...', 'info');
      try {
        // 抓取多页以确保覆盖所选日期
        const allItems = [];
        for (let page = 1; page <= 3; page++) {
          const resp = await fetch(`${base}/news?page=${page}&size=50`);
          if (!resp.ok) throw new Error('代理返回错误 ' + resp.status);
          const json = await resp.json();
          const list = (json.data && json.data.list) || [];
          if (!list.length) break;
          allItems.push(...list);
          // 如果最早一条已经早于所选日期，停止翻页
          const oldest = list[list.length - 1];
          if (oldest && oldest.showTime && oldest.showTime.slice(0, 10) < date) break;
        }
        // 按日期过滤
        const dateStr = date || Store.today();
        const filtered = allItems.filter(it => {
          const t = it.showTime || '';
          return t.slice(0, 10) === dateStr;
        });
        const news = (filtered.length ? filtered : allItems.slice(0, 50)).map(it => {
          const title = (it.title || '').trim();
          const summary = (it.summary || '').trim();
          const content = title && summary ? `${title}：${summary}` : (title || summary);
          return makeNewsItem(dateStr, content);
        }).filter(n => n.content);
        if (!news.length) {
          showToast('所选日期暂无快讯，可尝试换一天或用「粘贴导入」', 'error');
          return;
        }
        for (const n of news) Store.addNews(n);
        showToast(`抓取并导入 ${news.length} 条财经快讯`, 'success');
        importModal.show = false;
        if (autoRefreshPaused()) pauseHint('导入后的自动补价');
        else setTimeout(() => refreshAllPrices(), 300);
      } catch (e) {
        showToast('抓取失败：' + e.message + '。请检查代理地址是否正确', 'error');
      }
    }

    function parseScrapedNews(text, source, date) {
      const result = [];
      try {
        const json = JSON.parse(text);
        const list = json.result || json.data || json.list || (json.data && json.data.list) || [];
        for (const item of (Array.isArray(list) ? list : [])) {
          const content = item.title || item.content || item.summary || '';
          if (content) result.push(makeNewsItem(date, content));
        }
      } catch (e) {
        text.split(/\n+/).forEach(line => {
          line = line.trim();
          if (line.length > 5 && line.length < 200) result.push(makeNewsItem(date, line));
        });
      }
      return result;
    }
    function makeNewsItem(date, content) {
      return {
        date: date || Store.today(),
        content,
        conceptCategory: '', industryCategory: '', customTag: '',
        relatedStocks: [], category: '',
        newsDayPrice: null, price924: null, todayPrice: null,
        daysSince: Store.daysSince(date)
      };
    }

    // ============================================================
    //  页面2：股票池
    // ============================================================
    const poolLoading = ref(false);
    const poolModal = reactive({ show: false, isEdit: false, saving: false, data: {} });
    const poolDetail = reactive({ show: false, data: { stocks: [] }, nameEdit: false, nameDraft: '', addText: '', adding: false, noteQuery: '' });
    const poolDetailSort = reactive({ key: 'dailyChange', dir: 'desc' });

    const sortedPools = computed(() => {
      const list = [...D.stockPools];
      list.sort((a, b) => {
        const va = parseFloat(a.avgChange) || -Infinity;
        const vb = parseFloat(b.avgChange) || -Infinity;
        return vb - va; // 降序
      });
      // batch41：一键置顶的股票池恒排在最前，组内仍按平均涨跌幅降序（取消置顶即回到原位置）
      return list.filter(p => p.pinned).concat(list.filter(p => !p.pinned));
    });

    /**
     * 【batch41】一键置顶 / 取消置顶：股票池卡片与「我的概念选股板块」卡片共用（两者数据结构一致）。
     * 只写一个 pinned 标记，不改动任何股票数据；置顶只影响展示顺序，再次点击即可取消。
     */
    function togglePoolPin(pool) {
      if (!pool || !pool.id) return;
      pool.pinned = !pool.pinned;
      // 「置顶」= 排到最前：记录置顶时刻（pinSeq 越大越靠前），再次点击置顶会把它顶到最前；
      // 取消置顶时保留 pinSeq，使板块不会跳回原始位置（排序见 sortedSectorPools / sortedPools）。
      if (pool.pinned) pool.pinSeq = Date.now();
      const nm = pool.name || '未命名板块';
      showToast(pool.pinned ? `已置顶「${nm}」` : `已取消置顶「${nm}」`, 'success');
    }

    function openAddPool() {
      poolModal.isEdit = false;
      poolModal.data = { date: Store.today(), name: '', stockText: '' };
      poolModal.show = true;
    }
    function openEditPool(pool) {
      poolModal.isEdit = true;
      poolModal.saving = false;
      poolModal.data = {
        id: pool.id,
        date: pool.date,
        name: pool.name || '',
        stockText: pool.stocks.map(s => s.name ? `${s.name}(${StockAPI.pureCode(s.code)})` : StockAPI.pureCode(s.code)).join('\n')
      };
      poolModal.show = true;
    }
    /** 创建一个标准的股票池股票对象（初始化所有字段为 null） */
    function _newStock(s) {
      return {
        code: s.code,
        name: s.name || '',
        industry: s.industry || null,   // 所属一级行业
        dailyChange: null,
        amplitude: null,
        capitalFlow: null,
        shareholderCount: null,
        prevShareholderCount: null,
        shareholder924: null,   // 924散户：报告期最接近 2024-09-24 的一期股东户数
        profitYoY: null,
        revenueYoY: null,
        hbGrowth: null,
        kcfYoY: null,        // 扣非净利同比增长率(%)
        revHb: null,         // 营收环比增长率(%)
        kcfHb: null,         // 扣非净利环比增长率(%)
        q24Rev: null,        // 24营率：最新营收 vs 2024同期 增长率(%)
        q24Kcf: null,        // 24扣率：最新扣非 vs 2024同期 增长率(%)
        ztLastYear: null,    // 去年(上一年)涨停天数（腾讯日线按自然年统计，best-effort）
        ztThisYear: null,    // 今年涨停天数
        netProfit: null,       // 净利润(元)
        kcfjcxjlr: null,       // 扣非净利润(元)
        revenue: null,         // 营业收入(元)
        totalMarketCap: null,  // 总市值(亿)
        contractLiab: null,    // 最新合同负债(元)
        todayPrice: null,      // 当日收盘价
        yearStartPrice: null,  // 年初第1个交易日收盘价
        price924: null,        // 2024-09-24 收盘价
        yearChange: null,      // 年初涨跌幅(%)
        change924: null,       // 924涨跌幅(%)
        weekAgoClose: null,    // 一周前(5个交易日前)收盘价
        monthAgoClose: null,   // 一月前(20个交易日前)收盘价
        weekChange: null,      // 一周涨跌：现价 vs 一周前收盘价(%)
        monthChange: null,     // 一月涨跌：现价 vs 一月前收盘价(%)
        turnover: null
      };
    }

    /** 把「只有名称」的条目先弹出生成算一部分：先给提示，再走三级降级补代码 */
    async function savePool() {
      if (poolModal.saving) return;
      const parsed = StockAPI.parseStockInput(poolModal.data.stockText);
      if (!parsed.length) {
        showToast('请输入至少一只股票', 'error');
        return;
      }

      // 只写了名称（没带代码）的先反查成代码，否则后面行情/财务一律拉不到
      const needName = parsed.filter(s => s.name && !s.code);
      if (needName.length) {
        poolModal.saving = true;
        showToast(`正在识别 ${needName.length} 个股票名称...`, 'info');
        try {
          const failed = await StockAPI.resolveStockNames(parsed);
          if (failed.length) {
            const shown = failed.map(s => s.name).filter(Boolean).slice(0, 5).join('、');
            const more = failed.length > 5 ? ` 等 ${failed.length} 个` : '';
            if (failed.length >= parsed.length) {
              showToast(`未能找到「${shown}」${more}对应的股票，请检查名称或改用 6 位代码`, 'error');
              return;
            }
            showToast(`以下名称未识别已跳过：${shown}${more}，其余股票已保存`, 'error');
          }
        } finally {
          poolModal.saving = false;
        }
      }

      const stocks = parsed.filter(s => s.code);
      if (!stocks.length) {
        showToast('未识别到有效股票，请输入 6 位代码或正确的股票名称', 'error');
        return;
      }
      const stockList = stocks.map(s => _newStock(s));
      if (poolModal.isEdit) {
        const existing = D.stockPools.find(p => p.id === poolModal.data.id);
        // 保留已有的手动数据
        if (existing) {
          const map = {};
          existing.stocks.forEach(s => { map[s.code] = s; });
          stockList.forEach(s => {
            if (map[s.code]) {
              const o = map[s.code];
              s.capitalFlow = o.capitalFlow;
              s.shareholderCount = o.shareholderCount;
              s.prevShareholderCount = o.prevShareholderCount;
              s.shareholder924 = o.shareholder924;
              s.profitYoY = o.profitYoY;
              s.revenueYoY = o.revenueYoY;
              s.hbGrowth = o.hbGrowth;
              s.kcfYoY = o.kcfYoY;
              s.revHb = o.revHb;
              s.kcfHb = o.kcfHb;
              s.q24Rev = o.q24Rev;
              s.q24Kcf = o.q24Kcf;
              s.netProfit = o.netProfit;
              s.kcfjcxjlr = o.kcfjcxjlr;
              s.revenue = o.revenue;
              s.totalMarketCap = o.totalMarketCap;
              s.contractLiab = o.contractLiab;
              s.industry = o.industry;
              s.todayPrice = o.todayPrice;
              s.yearStartPrice = o.yearStartPrice;
              s.price924 = o.price924;
              s.yearChange = o.yearChange;
              s.change924 = o.change924;
              s.weekAgoClose = o.weekAgoClose;
              s.monthAgoClose = o.monthAgoClose;
              s.weekChange = o.weekChange;
              s.monthChange = o.monthChange;
            }
          });
        }
        Store.updatePool(poolModal.data.id, { name: (poolModal.data.name || '').trim(), date: poolModal.data.date, stocks: stockList, avgChange: null });
        showToast('股票池已更新', 'success');
      } else {
        Store.addPool({ name: (poolModal.data.name || '').trim(), date: poolModal.data.date, stocks: stockList, avgChange: null });
        showToast('股票池已创建', 'success');
      }
      poolModal.show = false;
      // 自动刷新
      nextTick(() => refreshPoolPrices());
    }
    function deletePool(id) {
      if (!confirm('确认删除该股票池？')) return;
      Store.deletePool(id);
      showToast('已删除', 'success');
    }

    /** 一键选择当日股票明细：从当日新闻关联股票生成，预填到股票列表 */
    function pickDailyStocks() {
      const date = poolModal.data.date;
      if (!date) {
        showToast('请先选择日期', 'error');
        return;
      }
      const dayNews = D.news.filter(n => n.date === date);
      const stockMap = {};
      for (const n of dayNews) {
        const stocks = parseStocks(n.relatedStocks);
        for (const s of stocks) {
          if (s.code && !stockMap[s.code]) stockMap[s.code] = s;
        }
      }
      const list = Object.values(stockMap);
      if (!list.length) {
        showToast(`所选日期（${date}）的新闻中暂无关联股票`, 'error');
        return;
      }
      poolModal.data.stockText = list.map(s =>
        s.name ? `${s.name}(${StockAPI.pureCode(s.code)})` : StockAPI.pureCode(s.code)
      ).join('\n');
      showToast(`已填入 ${list.length} 只当日股票，可再手动增删`, 'success');
    }

    /** 请求U：把股票池里「有名称但没代码（或代码残缺）」的条目反查补全。
     *  resolveStockNames 是原地修改传入对象，所以这里用一层 { name, code: '' } 包装再写回。
     *  @returns {Promise<number>} 成功补全的条数 */
    async function healBrokenCodes(pools) {
      const pend = [];
      (pools || []).forEach(p => (p.stocks || []).forEach(s => {
        if (!s || !s.name) return;
        if (/^(sh|sz|bj)\d{6}$/i.test(String(s.code || ''))) return;   // 正常代码不动
        const w = { name: s.name, code: '' };
        pend.push({ s, w });
      }));
      if (!pend.length) return 0;
      showToast(`正在补全 ${pend.length} 只缺少代码的股票...`, 'info');
      let fixed = 0;
      try {
        await StockAPI.resolveStockNames(pend.map(x => x.w));
        pend.forEach(x => {
          if (x.w.code) { x.s.code = x.w.code; x.s.name = x.w.name || x.s.name; fixed++; }
        });
      } catch (e) { console.warn('补全股票代码失败', e); }
      if (fixed) showToast(`已补全 ${fixed} 只股票的代码`, 'success');
      return fixed;
    }

    // 刷新所有股票池涨跌幅
    async function refreshPoolPrices() {
      if (!D.stockPools.length) {
        showToast('暂无股票池', 'error');
        return;
      }
      poolLoading.value = true;
      showToast('正在刷新股票池行情...', 'info');
      try {
        // 请求U 自愈：历史数据里用「名称」添加过的条目 code 为空（或只有 'sz' 这种残缺值），
        // 行情接口查不到它们 → 这些行永远显示 '-'。每次刷新时用已存的名称反查一次代码，
        // 补上即可恢复正常；补不上的保持原样，不影响其它股票。
        await healBrokenCodes(D.stockPools);
        // 收集所有代码
        const allCodes = new Set();
        D.stockPools.forEach(p => p.stocks.forEach(s => { if (s.code) allCodes.add(s.code); }));
        const quotes = await StockAPI.getQuotes([...allCodes]);
        for (const pool of D.stockPools) {
          let sum = 0, cnt = 0;
          for (const s of pool.stocks) {
            const q = quotes[s.code];
            if (q) {
              s.name = s.name || q.name;
              s.dailyChange = q.changePercent;
              s.amplitude = q.amplitude;
              s.turnover = q.turnover;
              if (q.totalMarketCap) s.totalMarketCap = q.totalMarketCap;   // 总市值(亿)
              if (!isNaN(q.changePercent)) { sum += q.changePercent; cnt++; }
            }
          }
          pool.avgChange = cnt > 0 ? +(sum / cnt).toFixed(2) : null;
        }
        showToast('股票池行情已刷新', 'success');
      } catch (e) {
        showToast('刷新失败', 'error');
      } finally {
        poolLoading.value = false;
      }
    }

    function openPoolDetail(pool) {
      poolDetail.data = pool;
      poolDetail.nameEdit = false;
      poolDetail.nameDraft = pool.name || '';
      poolDetail.addText = '';
      poolDetail.noteQuery = '';   // batch42：备注搜索不跨池残留，每次打开都是全量视图
      poolDetail.show = true;
    }

    /* 在详情弹窗中向当前股票池添加股票（支持多只，用逗号/换行/分号分隔）
     *
     * 请求U 修复：以前这里拿到 parseStockInput 的结果就直接用，纯名称那部分 code 是空串，
     * 于是被当成「新股票」push 进池子（code:''）→ 后面 getQuotes('') 永远拉不到行情，
     * 表现就是「输名称添加成功但刷新不出数据」。现在补上 resolveStockNames 三级降级反查，
     * 与新建股票池（savePool）保持同一套行为；反查不到的直接跳过并提示，不再写脏数据。 */
    async function addPoolStocks() {
      const txt = (poolDetail.addText || '').trim();
      if (!txt) { showToast('请输入要添加的股票代码或名称', 'error'); return; }
      const pool = poolDetail.data;
      const parsed = StockAPI.parseStockInput(txt);
      if (!parsed.length) { showToast('未识别到有效股票', 'error'); return; }

      const needName = parsed.filter(s => s.name && !s.code);
      if (needName.length) {
        poolDetail.adding = true;
        showToast(`正在识别 ${needName.length} 个股票名称...`, 'info');
        try {
          await StockAPI.resolveStockNames(parsed);
        } finally {
          poolDetail.adding = false;
        }
      }

      const failed = parsed.filter(s => !s.code);
      if (failed.length) {
        const shown = failed.map(s => s.name || s.code).filter(Boolean).slice(0, 5).join('、');
        const more = failed.length > 5 ? ` 等 ${failed.length} 个` : '';
        if (failed.length >= parsed.length) {
          showToast(`未能识别「${shown}」${more}对应的股票，请检查名称或改用 6 位代码`, 'error');
          return;
        }
        showToast(`以下未能识别已跳过：${shown}${more}，其余股票已添加`, 'error');
      }

      const existing = new Set((pool.stocks || []).map(s => s.code));
      let added = 0;
      const newStocks = [];
      for (const p of parsed) {
        if (!p.code || existing.has(p.code)) continue;
        const ns = _newStock(p);
        newStocks.push(ns);
        existing.add(p.code);
        added++;
      }
      if (!added) { showToast('这些股票已在该股票池中', 'info'); return; }
      // 补充名称
      try {
        const quotes = await StockAPI.getQuotes(newStocks.map(s => s.code));
        newStocks.forEach(s => { const q = quotes[s.code]; if (q) s.name = s.name || q.name; });
      } catch (e) { console.warn('补充名称失败', e); }
      pool.stocks.push(...newStocks);
      // 同步更新平均涨跌幅
      recomputePoolAvg(pool);
      poolDetail.addText = '';
      showToast(`已添加 ${added} 只股票`, 'success');
    }

    /** 从当前股票池删除一只股票 */
    function removePoolStock(code) {
      const pool = poolDetail.data;
      const idx = (pool.stocks || []).findIndex(s => s.code === code);
      if (idx === -1) return;
      const name = pool.stocks[idx].name || code;
      if (!confirm(`确认从股票池中删除「${name}」？`)) return;
      pool.stocks.splice(idx, 1);
      recomputePoolAvg(pool);
      showToast('已删除', 'success');
    }
    /** 筛选板块：从「当前选中的来源池（股票池或概念板块）」中删除某只股票 */
    function removeFilterStock(code) {
      const id = filterPanel.poolId;
      if (!id) return;
      let pool = null;
      if (id.startsWith('s-')) pool = (D.sectorPools || []).find(p => 's-' + p.id === id);
      else pool = (D.stockPools || []).find(p => 'p-' + p.id === id);
      if (!pool || !pool.stocks) return;
      const idx = pool.stocks.findIndex(s => s.code === code);
      if (idx === -1) return;
      const name = pool.stocks[idx].name || code;
      if (!confirm(`确认从「${pool.name || ''}」中删除「${name}」？`)) return;
      pool.stocks.splice(idx, 1);
      recomputePoolAvg(pool);
      showToast('已删除', 'success');
    }

    /** 重新计算股票池平均涨跌幅（增删股票后调用） */
    function recomputePoolAvg(pool) {
      let sum = 0, cnt = 0;
      (pool.stocks || []).forEach(s => {
        if (s.dailyChange != null && !isNaN(s.dailyChange)) { sum += s.dailyChange; cnt++; }
      });
      pool.avgChange = cnt > 0 ? +(sum / cnt).toFixed(2) : null;
    }

    function startEditPoolName() {
      poolDetail.nameDraft = poolDetail.data.name || '';
      poolDetail.nameEdit = true;
    }
    function savePoolName() {
      poolDetail.data.name = (poolDetail.nameDraft || '').trim();
      poolDetail.nameEdit = false;
      showToast('股票池名称已更新', 'success');
    }

    /**
     * batch53：单个板块「自动补全」的股票数上限。
     * 背景：「人工智能」这类大板块本身就有 700+ 只成员（东财 BK0800 = 751 只），
     *  而 batch53 新增的「板块归属」召回通道会把它们整批带进语义结果 / 保存的板块里。
     *  `refreshPoolDetail` 的补全里有一部分是**逐只**请求（资金流 / 财务 / 季报），
     *  873 只就是数千次请求：浏览器会卡到连截图都超时，也等于在打爆免费接口。
     * 所以超过上限就**不自动补全**，改为明确提示 + 手动点「🔄 刷新行情」（并在服务端可承受时批量补全行业/主营）。
     */
    const AUTO_ENRICH_MAX = 200;

    async function refreshPoolDetail(pool) {
      if (guardDataUpdate('行情刷新')) return;
      showToast('正在刷新行情与财务数据...', 'info');
      const codes = pool.stocks.map(s => s.code).filter(Boolean);
      // 1) 实时行情（腾讯，稳定）—— 无 codes 也能返回空对象
      let quotes = {};
      try {
        quotes = await StockAPI.getQuotes(codes);
      } catch (e) {
        console.warn('实时行情刷新失败', e);
      }
      for (const s of pool.stocks) {
        const q = quotes[s.code];
        if (q) {
          s.name = s.name || q.name;
          s.dailyChange = q.changePercent;
          s.amplitude = q.amplitude;
          s.turnover = q.turnover;
          s.todayPrice = q.price || s.todayPrice;                 // 当日价
          if (q.totalMarketCap) s.totalMarketCap = q.totalMarketCap;   // 总市值(亿)
        }
      }
      // 20261130e：腾讯行情失败时用东财 ulist 补齐现价/涨跌幅/总市值（与板块成分股刷新共用同一兜底）
      await fillQuoteFallback(pool.stocks, quotes);
      // 重新计算平均
      recomputePoolAvg(pool);
      showToast('行情已刷新，正在获取财务/股东数据...', 'info');
      // 2) 补充数据（东方财富，best-effort）：逐只 try/catch，避免单只失败中断整体
      const works = pool.stocks.filter(s => s.code);
      // 2a) batch53：**先把「缺行业 / 缺主营构成」的整批用批量接口补齐**。
      //     原来这两项在下面的逐只循环里各发一次请求 —— 一个 873 只的板块就是约 1800 次请求，
      //     既是「打开详情弹窗就卡死」的主因，也违背「用能承载一万用户的免费接口」这个前提。
      //     批量接口按 80 只一组（batch51 已落地）：873 只只需约 11 + 11 次。
      const needInd = works.filter(s => !s.industry).map(s => s.code);
      const needMb = works.filter(s => !s.mainBusiness).map(s => s.code);
      let indCovered = 0, mbCovered = 0;
      if (needInd.length) {
        try {
          const m = await StockAPI.getIndustriesBatch(needInd);
          if (m && m.size) for (const s of works) { const v = m.get(s.code); if (!s.industry && v) { s.industry = v; indCovered++; } }
        } catch (e) { console.warn('批量行业获取失败', e); }
      }
      if (needMb.length) {
        try {
          const m = await StockAPI.getMainBusinessBatch(needMb);
          if (m && m.size) for (const s of works) { const v = m.get(s.code); if (!s.mainBusiness && v) { s.mainBusiness = v; mbCovered++; } }
        } catch (e) { console.warn('批量主营构成获取失败', e); }
      }
      console.debug('[refreshPoolDetail] 批量补全：行业 ' + indCovered + '/' + needInd.length + '，主营 ' + mbCovered + '/' + needMb.length);
      // 逐只兜底只在**板块不大**时启用：大板块若批量也拿不到，宁可少几个字段，
      // 也不要在弹窗打开时对这个免费接口连发上千次请求。
      const allowPerStockFallback = works.length <= AUTO_ENRICH_MAX;
      for (let i = 0; i < works.length; i++) {
        const s = works[i];
        try {
          const [flow, fin] = await Promise.all([
            StockAPI.getCapitalFlow(s.code),
            StockAPI.getFinance(s.code)
          ]);
          if (flow != null) s.capitalFlow = flow;
          if (fin.profitYoY != null) s.profitYoY = fin.profitYoY;
          if (fin.revenueYoY != null) s.revenueYoY = fin.revenueYoY;
          if (fin.hbGrowth != null) s.hbGrowth = fin.hbGrowth;
          if (fin.kcfYoY != null) s.kcfYoY = fin.kcfYoY;
          if (fin.revHb != null) s.revHb = fin.revHb;
          if (fin.kcfHb != null) s.kcfHb = fin.kcfHb;
          if (fin.netProfit != null) s.netProfit = fin.netProfit;
          if (fin.kcfjcxjlr != null) s.kcfjcxjlr = fin.kcfjcxjlr;
          if (fin.revenue != null) s.revenue = fin.revenue;
          if (fin.contractLiab != null) s.contractLiab = fin.contractLiab;
          if (fin.shareholderCount != null) s.shareholderCount = fin.shareholderCount;
          if (fin.prevShareholderCount != null) s.prevShareholderCount = fin.prevShareholderCount;
          if (fin.shareholder924 != null) s.shareholder924 = fin.shareholder924;
        } catch (e) {
          console.warn('补充数据获取失败', s.code, e);
        }
        // 所属行业（best-effort）：批量没覆盖到、且板块不大时，才逐只补
        try {
          if (!s.industry && allowPerStockFallback) {
            const ind = await StockAPI.getIndustry(s.code);
            if (ind) s.industry = ind;
          }
        } catch (e) {
          console.warn('行业获取失败', s.code, e);
        }
        // 主营构成（公司主业 + 占比，best-effort）：同上
        try {
          if (!s.mainBusiness && allowPerStockFallback) {
            const mb = await StockAPI.getMainBusiness(s.code);
            if (mb) s.mainBusiness = mb;
          }
        } catch (e) {
          console.warn('主营构成获取失败', s.code, e);
        }
        // 24营率 / 24扣率（季报营收/扣非对比2024同期）
        try {
          const q24 = await StockAPI.getQuarterlyFinance(s.code);
          if (q24.q24Rev != null) s.q24Rev = q24.q24Rev;
          if (q24.q24Kcf != null) s.q24Kcf = q24.q24Kcf;
        } catch (e) {
          console.warn('季报对比获取失败', s.code, e);
        }
        // 涨停统计（去年/今年，腾讯日线按自然年数，best-effort）：独立 try，失败不影响其他字段
        try {
          const lu = await StockAPI.computeLimitUp(s.code);
          if (lu.ztLastYear != null) s.ztLastYear = lu.ztLastYear;
          if (lu.ztThisYear != null) s.ztThisYear = lu.ztThisYear;
        } catch (e) { console.warn('涨停统计获取失败', s.code, e); }
        // 历史价：优先「一次请求取四项 + 一周/一月」（getHistoryBundle，请求量降为 1/4 且腾讯优先），
        // 取不到的项再逐项兜底（各自独立 try，互不连坐）。旧实现把三项挤在同一 try 里，
        // 且 924 走 getHistoryClose 的窄窗口取不到 2024-09-24，导致「924涨跌」等字段长期为空。
        // 收藏/热门/筛选页早已改用此模式，唯独本函数（选股 + 股票池详情共用）遗漏。
        try {
          const hb = await StockAPI.getHistoryBundle(s.code);
          if (hb) {
            if (hb.yearStartPrice != null) s.yearStartPrice = hb.yearStartPrice;
            if (hb.price924 != null) s.price924 = hb.price924;
            if (hb.yearHighPrice != null) s.yearHighPrice = hb.yearHighPrice;
            if (hb.yearLowPrice != null) s.yearLowPrice = hb.yearLowPrice;
            if (hb.yearHighDate != null) s.yearHighDate = hb.yearHighDate;
            if (hb.yearLowDate != null) s.yearLowDate = hb.yearLowDate;
            if (hb.weekAgoClose != null) s.weekAgoClose = hb.weekAgoClose;
            if (hb.monthAgoClose != null) s.monthAgoClose = hb.monthAgoClose;
            if (hb.volShrinkD3 != null) s.volShrinkD3 = hb.volShrinkD3;
            if (hb.volShrinkD2 != null) s.volShrinkD2 = hb.volShrinkD2;
            if (hb.volShrinkD1 != null) s.volShrinkD1 = hb.volShrinkD1;
            if (hb.volShrinkD0 != null) s.volShrinkD0 = hb.volShrinkD0;
            if (hb.volShrink3d != null) s.volShrink3d = hb.volShrink3d;
            if (hb.volShrink3dSum != null) s.volShrink3dSum = hb.volShrink3dSum;
            if (hb.volShrinkUnit != null) s.volShrinkUnit = hb.volShrinkUnit;
            for (const k of ['rsBreak', 'rsVol', 'rsStrong', 'rsReso', 'rsPull', 'rsRight', 'volRatio', 'limitUpStreak']) {
              if (hb[k] != null) s[k] = hb[k];
            }
          }
        } catch (e) { console.warn('历史价批量获取失败', s.code, e); }
        // 右侧信号：大盘环境（全局，按日缓存）+ 板块配合（完整版：龙头涨停+梯队，best-effort）
        try { const env = await StockAPI.getMarketEnv(); if (env) s.rsEnv = env; } catch (e) { /* 忽略 */ }
        try { const sp = await StockAPI.getStockSectorProfile(s.code); if (sp) s.rsSector = sp; } catch (e) { /* 忽略 */ }
        if (s.yearStartPrice == null) {
          try {
            const yp = await StockAPI.getYearStartPrice(s.code);
            if (yp != null) s.yearStartPrice = yp;
          } catch (e) { console.warn('年初价获取失败', s.code, e); }
        }
        if (s.price924 == null) {
          try {
            const p924 = await StockAPI.get924Price(s.code);
            if (p924 != null) s.price924 = p924;
          } catch (e) { console.warn('924价获取失败', s.code, e); }
        }
        if (s.yearHighPrice == null || s.yearLowPrice == null) {
          try {
            const yhl = await StockAPI.getYearHighLow(s.code);
            if (yhl) {
              if (yhl.high != null) s.yearHighPrice = yhl.high;
              if (yhl.low != null) s.yearLowPrice = yhl.low;
            }
          } catch (e) { console.warn('今年高低价获取失败', s.code, e); }
        }
        // 重新计算年初涨跌幅、924涨跌幅
        if (s.todayPrice && s.yearStartPrice) {
          s.yearChange = +(((s.todayPrice - s.yearStartPrice) / s.yearStartPrice) * 100).toFixed(2);
        }
        if (s.todayPrice && s.price924) {
          s.change924 = +(((s.todayPrice - s.price924) / s.price924) * 100).toFixed(2);
        }
        // 一周涨跌 / 一月涨跌
        if (s.todayPrice && s.weekAgoClose) {
          s.weekChange = +(((s.todayPrice - s.weekAgoClose) / s.weekAgoClose) * 100).toFixed(2);
        }
        if (s.todayPrice && s.monthAgoClose) {
          s.monthChange = +(((s.todayPrice - s.monthAgoClose) / s.monthAgoClose) * 100).toFixed(2);
        }
        // 每 5 只让出一次事件循环，避免卡顿
        if ((i + 1) % 5 === 0) await new Promise(r => setTimeout(r, 0));
      }
      showToast('数据刷新完成', 'success');
    }

    /** 正数统计：区间字段中「数值为正的个数」与「有数据的字段总数」（空值/非数字不计入总数） */
    function positiveStat(s) {
      let pos = 0, total = 0;
      for (const k of POSITIVE_KEYS) {
        const v = poolVal(s, k);
        if (v == null || v === '' || isNaN(parseFloat(v))) continue;
        total++;
        if (parseFloat(v) > 0) pos++;
      }
      return { pos, total };
    }
    /** 正数统计个数（供排序与区间筛选使用，返回数值） */
    function positiveCount(s) { return positiveStat(s).pos; }
    /** 正数统计展示文本：正数个数 / 有数据字段总数 */
    function positiveCountText(s) {
      const r = positiveStat(s);
      return r.total ? (r.pos + '/' + r.total) : '—';
    }

    /**
     * 公司主业展示文本：取主营构成中占比最高的前 2 项，格式「名称 占比%」。
     * 仅展示，不参与排序/筛选。
     *
     * 🔴 口径（batch46 修正）：mainBusiness[].ratio 是 **0~1 的小数**，不是百分数。
     *   它是东财 RPT_F10_FN_MAINOP 的 MBI_RATIO 原值，实测：
     *     600519 贵州茅台 MBI_RATIO=0.856909 → 茅台酒 85.69%
     *     000001 平安银行 MBI_RATIO=0.461065 → 批发金融业务 46.11%
     *     300308 中际旭创 MBI_RATIO=0.989305 → 光通信收发模块 98.93%
     *   （同文件 `bizRelevanceOf`、stock-api 的 `revenueRelevance`/`reverseBusiness` 都是按
     *    「小数 ×100 得百分数」处理的，只有下面这处老代码误以为「已是百分数」而直接拼 '%'。）
     *   后果：85.69% 被显示成「0.9%」——所有主营业务占比都被压在 1% 以内，
     *   即用户反馈的「很多业务占比才 0.9%，是不是少乘 100 了」。这里补上 ×100。
     */
    function mainBusinessText(s) {
      const arr = s && s.mainBusiness;
      if (!arr || !arr.length) return '';
      // ratio 为 0~1 小数 → ×100 转百分数再显示（勿再按「已是百分数」直接显示）
      return arr.slice(0, 2)
        .map(it => `${it.name} ${it.ratio != null ? (it.ratio * 100).toFixed(1) + '%' : ''}`)
        .join(' · ');
    }

    /** 主营产品（主业）营收占比：取主营构成中占营收比例最高的主营项，返回其占比(%)。
     *  🔴 ratio 为 0~1 小数（同上），此处统一 ×100 输出百分数。
     *  说明：东财主营构成只提供每项产品的「营收占比(MBI_RATIO/MBR_RATIO)」，无分产品扣非净利润占比。 */
    function mainBizShareRatio(s) {
      const arr = s && s.mainBusiness;
      if (!arr || !arr.length) return null;
      const top = [...arr].sort((a, b) => (b.ratio || 0) - (a.ratio || 0))[0];
      return top && top.ratio != null ? Number(top.ratio) * 100 : null;
    }
    /** 主营扣占比 = 主业营收占比 / 主营扣非占比。当前仅有营收占比(见 mainBizShareRatio)；
     *  扣非占比暂无数据源，先以占位符返回，公式与文案保留。 */
    function mainBizKcfRatio(s) {
      const revShare = mainBizShareRatio(s);
      if (revShare == null) return null;
      return { revShare: revShare, kcfShare: null };   // kcfShare 缺失 → 单元格显示占比 + "—"
    }

    // ============================================================
    //  产品业务 → 相关度（主营业务营收占比之和）
    //  与「AI 语义选股」同一口径：相关度 = 命中该产品/业务的主营构成段营收占比之和(%)
    // ============================================================
    /** 把「产品业务」输入切成匹配词：空白 / 逗号 / 顿号 / 分号 / 竖线 / 加号 分隔 */
    function bizKeywords(text) {
      return String(text == null ? '' : text)
        .split(/[\s,，、;；/|｜+＋]+/)
        .map(t => t.trim().toLowerCase())
        .filter(t => t.length > 0);
    }
    /**
     * 按主营构成计算单只股票相对「产品业务」的相关度。
     * 口径：遍历该股最新报告期「按产品」的营收占比构成，段名包含任一匹配词即命中，
     * 命中段的营收占比之和 = 相关度(%)，上限 100；同时给出主营业务命中明细文本。
     * 🔴 batch46 修正：mainBusiness[].ratio 是 0~1 小数（见 mainBusinessText 口径说明），
     *   此处必须 ×100 才能得到百分数——否则「茅台酒 85.69%」会被算成相关度 0.9、明细显示「0.9%」。
     * @param {object} s 股票对象（需已有 s.mainBusiness = [{name, ratio(0~1小数)}]）
     * @param {string[]} kws 已小写的匹配词
     */
    function bizRelevanceOf(s, kws) {
      const arr = (s && s.mainBusiness) || [];
      if (!arr.length || !kws.length) return { relevance: null, hitBusiness: '' };
      let sum = 0;
      const hits = [];
      for (const seg of arr) {
        const nm = String(seg.name || '').trim();
        if (!nm) continue;
        const low = nm.toLowerCase();
        if (!kws.some(k => low.includes(k))) continue;
        const r = Number(seg.ratio || 0) * 100;   // 0~1 小数 → 百分数
        sum += r;
        hits.push(nm + ' ' + r.toFixed(1) + '%');
      }
      if (!hits.length) return { relevance: 0, hitBusiness: '' };
      return { relevance: Math.min(100, Math.round(sum * 10) / 10), hitBusiness: hits.join(' · ') };
    }
    /**
     * 对一组股票批量计算「产品业务相关度」，并顺带补全 现价 / 涨跌幅 / 总市值 / 主营构成。
     * 补全口径与「筛选板块 / 选股板块」的「刷新行情」保持一致，保证同一份数据同一套字段。
     * @returns {Promise<{ok:boolean, hit?:number, total?:number, error?:string}>}
     */
    async function applyBizRelevance(list, keyword, onProgress) {
      const rows = Array.isArray(list) ? list.filter(Boolean) : [];
      const kws = bizKeywords(keyword);
      if (!kws.length) return { ok: false, error: '请先输入用于计算相关度的产品业务' };
      if (!rows.length) return { ok: false, error: '当前没有可计算的股票' };

      // 1) 行情：现价 / 涨跌幅 / 总市值（腾讯接口，批量一次拿回）
      try {
        const codes = rows.map(s => s.code).filter(Boolean);
        if (codes.length) {
          const quotes = await StockAPI.getQuotes(codes);
          rows.forEach(s => {
            const q = quotes && quotes[s.code];
            if (!q) return;
            s.name = s.name || q.name;
            if (q.price != null) s.todayPrice = q.price;
            if (q.changePercent != null) s.dailyChange = q.changePercent;
            if (q.totalMarketCap) s.totalMarketCap = q.totalMarketCap;
          });
        }
      } catch (e) { console.warn('产品业务相关度：行情补全失败', e); }

      // 2) 主营构成（只补缺失的；低并发，避免触发东财限流）
      const missing = rows.filter(s => !s.mainBusiness || !s.mainBusiness.length);
      let done = 0;
      if (missing.length) {
        await runWithConcurrency(missing, 4, async (s) => {
          try {
            const mb = await StockAPI.getMainBusiness(s.code);
            if (mb && mb.length) s.mainBusiness = mb;
          } catch (e) { /* 单只失败忽略 */ }
          done++;
          if (typeof onProgress === 'function') onProgress(done, missing.length);
        });
      }

      // 3) 计算相关度 + 主营业务
      let hit = 0;
      rows.forEach(s => {
        const r = bizRelevanceOf(s, kws);
        s.relevance = r.relevance;
        s.hitBusiness = r.hitBusiness;
        if (r.relevance != null && r.relevance > 0) hit++;
      });
      return { ok: true, hit: hit, total: rows.length };
    }
    /** 概念标签：从该股已保存的行业(industry)与主营产品名中，抽取出最多3个中文概念/行业标签（三行展示）。 */
    function stockConcepts(s) {
      const tags = [];
      const push = t => { t = String(t || '').trim(); if (t && tags.length < 3 && !tags.includes(t)) tags.push(t); };
      push(s && s.industry);
      const arr = s && s.mainBusiness;
      if (arr && arr.length) {
        for (const it of arr) {
          if (tags.length >= 3) break;
          const m = String(it.name || '').replace(/[（(].*?[)）]/g, '').trim();
          // 中文连续片段（长度≥2）作为候选概念词
          const segs = m.match(/[\u4e00-\u9fa5]{2,}/g) || [];
          for (const sg of segs) { if (tags.length < 3) push(sg); }
        }
      }
      return tags;
    }
    /** 合同负债展示：`1.5亿/组内排名`。rank 依据传入列表按合同负债降序。 */
    function contractLiabCell(s, list) {
      if (s.contractLiab == null) return null;
      const val = fmtYi(s.contractLiab);
      if (!Array.isArray(list) || !list.length) return val;
      const ranked = [...list].filter(x => x && x.contractLiab != null)
        .sort((a, b) => (b.contractLiab || 0) - (a.contractLiab || 0));
      const idx = ranked.findIndex(x => x.code === s.code);
      return { text: val, rank: idx >= 0 ? idx + 1 : null, total: ranked.length };
    }
    /** 金额(元) → 亿展示，空则占位 */
    function fmtYiOr(s, v) { return v == null ? '—' : fmtYi(v); }

    // ============================================================
    //  统一股票表列定义（消息7规范，去重后）
    //  前 4 列为冻结列(fixed)：序号/代码/股票名称/正数统计；其余随横条滚动
    // ============================================================
    const STOCK_COLUMNS = [
      { key: '__idx', label: '序号', fixed: true, fixedIndex: 0, width: 50, sortable: true, type: 'idx' },
      { key: 'code', label: '代码', fixed: true, fixedIndex: 1, width: 72, sortable: true, type: 'code' },
      { key: 'name', label: '股票名称', fixed: true, fixedIndex: 2, width: 92, sortable: true, type: 'name' },
      { key: 'positiveCount', label: '统计', fixed: true, fixedIndex: 3, width: 60, sortable: true, type: 'pos' },
      // 财务估值段：净利润 / 扣非 / 相关度 / 市营率 / 市净率 / 市扣率
      // 按需求：24营率、24扣率 紧随「市扣率」之后；「相关度」列位于「市营率」左侧（来自 AI 语义搜索的营收占比相关度）
      { key: 'netProfit', label: '净利润', width: 82, sortable: true, type: 'money' },
      // batch46：列名由「扣非净利润」缩短为「扣非」（**仅改显示名**，key=kcfjcxjlr 与取值口径不变）
      { key: 'kcfjcxjlr', label: '扣非', width: 82, sortable: true, type: 'money' },
      { key: 'relevance', label: '相关度', width: 70, sortable: true, type: 'relevance' },
      // batch50：「主营业务」列（key=hitBusiness，batch46 由「命中…主营业务」改名而来）**已整列删除** ——
      //   它与「主业与主要产品」取的是同一份主营构成，信息重复、还白占一列宽度；
      //   同时把「主业与主要产品」移到原「主营业务」的位置（紧随「相关度」），字段表更紧凑。
      //   注：hitBusiness 这份**数据**仍在 bizRelevanceOf/applyBizRelevance 里照常计算并写回股票对象，
      //       只是不再单独占一列（「板块成分股」勾选弹窗的悬浮提示仍在用它）。
      { key: 'mainBusiness', label: '主业与主要产品', width: 186, sortable: false, type: 'mainbiz' },
      { key: 'prRatio', label: '市营率', width: 72, sortable: true, type: 'ratio' },
      { key: 'pbRatio', label: '市净率', width: 72, sortable: true, type: 'ratio' },
      { key: 'pkRatio', label: '市扣率', width: 72, sortable: true, type: 'ratio' },
      { key: 'q24Rev', label: '24营率', width: 74, sortable: true, type: 'pct' },
      { key: 'q24Kcf', label: '24扣率', width: 74, sortable: true, type: 'pct' },
      // 924涨跌 / 年涨跌：按需求置于「24扣率」右侧（紧贴 24扣率），二者位置互换
      { key: 'change924', label: '924涨跌', width: 78, sortable: true, type: 'pct' },
      // 924散差：按需求置于「924涨跌」右侧 = 今日最新散户数量 − 924散户（计算字段，见 poolVal）
      { key: 'diff924Holder', label: '924散差', width: 82, sortable: true, type: 'diff' },
      // 估值：=(24营率+24扣率)/2（即 924涨跌 与「业绩增幅均值」的比较基准；>0 表示业绩正增长）
      { key: 'valuation', label: '估值', width: 76, sortable: true, type: 'pct' },
      { key: 'yearChange', label: '年涨跌', width: 78, sortable: true, type: 'pct' },
      // 现价：今日实时股价，固定红色显示，便于与各项涨跌幅直接对照
      { key: 'todayPrice', label: '现价', width: 70, sortable: true, type: 'curPrice' },
      // 涨跌幅段（日涨跌紧贴一周涨跌左侧；一周/一月涨跌置于「距高价」左侧）
      // 一周涨跌 = 现价 vs 5 个交易日前收盘价；一月涨跌 = 现价 vs 20 个交易日前收盘价
      { key: 'dailyChange', label: '日涨跌', width: 78, sortable: true, type: 'pct' },
      { key: 'weekChange', label: '一周涨跌', width: 78, sortable: true, type: 'pct' },
      { key: 'monthChange', label: '一月涨跌', width: 78, sortable: true, type: 'pct' },
      { key: 'distToYearHigh', label: '距高价', width: 78, sortable: true, type: 'pct' },
      { key: 'distToYearLow', label: '距低价', width: 78, sortable: true, type: 'pct' },
      { key: 'pyRatio', label: '市净同率', width: 78, sortable: true, type: 'num2' },
      { key: 'pk2Ratio', label: '市扣同率', width: 78, sortable: true, type: 'num2' },
      { key: 'prrRatio', label: '市营同率', width: 78, sortable: true, type: 'num2' },
      { key: 'phRatio', label: '市净环率', width: 78, sortable: true, type: 'num2' },
      { key: 'pkHbRatio', label: '市扣环率', width: 78, sortable: true, type: 'num2' },
      { key: 'ph2Ratio', label: '市营环率', width: 78, sortable: true, type: 'num2' },
      { key: 'profitYoY', label: '净利同比', width: 86, sortable: true, type: 'pct' },
      { key: 'hbGrowth', label: '净利环比', width: 86, sortable: true, type: 'pct' },
      { key: 'kcfYoY', label: '扣非同比', width: 78, sortable: true, type: 'pct' },
      { key: 'kcfHb', label: '扣非环比', width: 78, sortable: true, type: 'pct' },
      { key: 'revenueYoY', label: '营收同比', width: 78, sortable: true, type: 'pct' },
      { key: 'revHb', label: '营收环比', width: 78, sortable: true, type: 'pct' },
      { key: 'amplitude', label: '振幅', width: 70, sortable: true, type: 'num2pct' },
      { key: 'shareholderDiff', label: '散户差额', width: 80, sortable: true, type: 'diff' },
      { key: 'shareholderCount', label: '最新散户', width: 82, sortable: true, type: 'int' },
      { key: 'prevShareholderCount', label: '上期散户', width: 82, sortable: true, type: 'int' },
      // 924散户：按需求置于「上期散户」右侧 = 报告期最接近 2024-09-24 的一期股东户数（东财 RPT_F10_EH_HOLDERNUM）
      { key: 'shareholder924', label: '924散户', width: 82, sortable: true, type: 'int' },
      // 按需求：今年高价、今年低价 置于「换手率」左侧
      { key: 'yearHighPrice', label: '今年高价', width: 78, sortable: true, type: 'price' },
      { key: 'yearHighDays', label: '距高天', width: 64, sortable: true, type: 'days' },
      { key: 'yearLowPrice', label: '今年低价', width: 78, sortable: true, type: 'price' },
      { key: 'yearLowDays', label: '距低天', width: 64, sortable: true, type: 'days' },
      // 缩量金额系列（基于日 K 线成交额/成交量，置于「换手率」左侧）：
      // 大前天/前天/昨天/今天缩量 = 当日成交额(或成交量) − 前一交易日对应值（带符号；负=缩绿 / 正=放红 / 平=灰）。
      // 3日/缩量 = 近 3 个交易日中「缩量(绿)」天数 / 这些绿日缩量金额之差的和（带符号，绿色）；
      //           盘中(当日未收盘)今日不计入3日，盘前或盘后(>=15:00)今日计入。
      { key: 'volShrinkD3', label: '大前天缩量', width: 86, sortable: false, type: 'volshrink' },
      { key: 'volShrinkD2', label: '前天缩量', width: 86, sortable: false, type: 'volshrink' },
      { key: 'volShrinkD1', label: '昨天缩量', width: 86, sortable: false, type: 'volshrink' },
      { key: 'volShrinkD0', label: '今天缩量', width: 86, sortable: false, type: 'volshrink' },
      { key: 'volShrink3d', label: '3日/缩量', width: 92, sortable: true, type: 'volshrink3' },
      { key: 'turnover', label: '换手率', width: 70, sortable: true, type: 'num2pct' },
      // ===== 右侧交易信号（字段 1-5 + 板块 + 右侧汇总）置于换手率右侧；其后为辅助确认字段 =====
      { key: 'rsBreak', label: '突破', width: 52, sortable: true, type: 'flag' },
      { key: 'rsVol', label: '量放大', width: 60, sortable: true, type: 'flag' },
      { key: 'rsStrong', label: '转强', width: 52, sortable: true, type: 'flag' },
      { key: 'rsReso', label: '共振', width: 52, sortable: true, type: 'flag' },
      { key: 'rsPull', label: '回踩', width: 52, sortable: true, type: 'flag' },
      { key: 'rsSector', label: '板块', width: 52, sortable: false, type: 'flag' },
      { key: 'rsRight', label: '右侧', width: 60, sortable: true, type: 'rightside' },
      // ===== 辅助确认字段（提升右侧信号确定性）=====
      { key: 'volRatio', label: '量比', width: 56, sortable: true, type: 'volratio' },
      { key: 'rsFund', label: '资金共振', width: 64, sortable: false, type: 'flag' },
      { key: 'rsEnv', label: '大盘环境', width: 110, sortable: false, type: 'rsenv' },
      { key: 'limitUpStreak', label: '连板', width: 48, sortable: true, type: 'streak' },
      // 按需求：总市值、营业收入 移至「资金流入」左侧
      { key: 'totalMarketCap', label: '总市值', width: 82, sortable: true, type: 'cap' },
      { key: 'revenue', label: '营业收入', width: 86, sortable: true, type: 'money' },
      { key: 'capitalFlow', label: '资金流入', width: 90, sortable: true, type: 'flow' },
      { key: 'contractLiab', label: '合同负债及排名', width: 114, sortable: true, type: 'contractliab' },
      // 涨停：去年涨停数/今年涨停数（腾讯日线按自然年统计，不计算比值）；热度/排名：今年涨停数占本列表今年涨停总数的百分比 + 排名
      { key: 'ztCount', label: '涨停', width: 80, sortable: true, type: 'ztcount' },
      { key: 'heat', label: '热度/排名', width: 96, sortable: true, type: 'heat' },
      // 概念 / 行业：按需求置于字段栏最后（收藏/操作/备注之前）
      // （batch50：「主业与主要产品」已前移到原「主营业务」的位置，即紧随「相关度」列）
      { key: 'concept', label: '概念', width: 112, sortable: false, type: 'concept' },
      { key: 'industry', label: '行业', width: 92, sortable: true, type: 'text' },
      { key: '__fav', label: '收藏', width: 58, sortable: false, type: 'fav' },
      { key: '__action', label: '操作', width: 84, sortable: false, type: 'action' },
      // batch42：备注列默认宽度 132 → 240（用户反馈输入框太短，中文备注两三个词就看不全）。
      // 该宽度是所有股票表（收藏/筛选/股票池详情/概念板块详情/当日明细）的公共默认值；
      // 用户仍可拖拽列右边缘自行调整，拖过的表以保存值为准。
      { key: '__note', label: '备注', width: 240, sortable: false, type: 'note' }
    ];
    /**
     * 统计（正数统计）所覆盖的字段集合（按用户指定口径，共 26 个）：
     * 净利润 / 扣非 / 市营率 / 市净率 / 市扣率 / 24营率 / 24扣率 /
     * 924涨跌 / 年涨跌 / 一周涨跌 / 一月涨跌 / 距高价 / 距低价 /
     * 市净同率 / 市扣同率 / 市营同率 / 市净环率 / 市扣环率 / 市营环率 /
     * 净利同比 / 净利环比 / 扣非同比 / 扣非环比 / 营收同比 / 营收环比 / 散户差额。
     * 【注意】这里用显式清单而非按列顺序切片 —— 列顺序会随需求调整，
     * 若用切片，调整列顺序就会悄悄改变「统计」列的口径。
     */
    const POSITIVE_KEYS = [
      'netProfit', 'kcfjcxjlr', 'prRatio', 'pbRatio', 'pkRatio', 'q24Rev', 'q24Kcf',
      'change924', 'yearChange', 'weekChange', 'monthChange', 'distToYearHigh', 'distToYearLow',
      'pyRatio', 'pk2Ratio', 'prrRatio', 'phRatio', 'pkHbRatio', 'ph2Ratio',
      'profitYoY', 'hbGrowth', 'kcfYoY', 'kcfHb', 'revenueYoY', 'revHb',
      'shareholderDiff'
    ];
    // 收藏板块专属附加列（保留原有「收藏日期/距今」，置于末尾，不丢数据；备注已并入 STOCK_COLUMNS 标准列）
    const FAV_EXTRA_COLUMNS = [
      { key: '__favDate', label: '收藏日期', width: 104, sortable: false, type: 'favDate' },
      // 距添加：(现价 - 添加当日股价) / 添加当日股价，百分比
      { key: '__favGain', label: '距添加', width: 88, sortable: true, type: 'favGain' },
      { key: '__favDays', label: '距今', width: 70, sortable: false, type: 'favDays' }
    ];

    /** HTML 转义，防止股票名/备注中的特殊字符破坏单元格结构 */
    function esc(x) {
      return String(x == null ? '' : x)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    /** 计算「日期当天距离今天多少天」（自然日差，按本地零点对齐，规避时区偏移）。
     *  @param {string} dateStr 'YYYY-MM-DD'；非法或缺失返回 null */
    function daysFromDate(dateStr) {
      if (!dateStr) return null;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
      if (!m) return null;
      const d = new Date(+m[1], +m[2] - 1, +m[3]);
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const diff = Math.round((today - d) / 86400000);
      return isNaN(diff) ? null : diff;
    }
    /** 取某上下文对应的列定义（收藏表额外附加 3 列） */
    function getColumns(ctx) {
      return ctx === 'fav' ? STOCK_COLUMNS.concat(FAV_EXTRA_COLUMNS) : STOCK_COLUMNS;
    }
    /** 单元格内容（HTML 字符串），通过 v-html 渲染 */
    /** 本列表今年涨停总数（热度占比分母）。 */
    function boardZtTotal(list) {
      let t = 0;
      if (list) for (const x of list) { if (x.ztThisYear != null) t += x.ztThisYear; }
      return t;
    }
    /** 个股热度(%)：今年涨停数 / 本列表今年涨停总数 × 100；无数据返回 null。 */
    function ztHeatPct(s, list) {
      if (s.ztThisYear == null || !list || !list.length) return null;
      const t = boardZtTotal(list);
      return t > 0 ? +((s.ztThisYear / t) * 100).toFixed(1) : null;
    }
    /** 个股热排：按今年涨停数在本列表降序排名（并列取较小名次）。无数据返回 null。 */
    function ztRank(s, list) {
      if (s.ztThisYear == null || !list) return null;
      let r = 1;
      for (const x of list) { if (x.ztThisYear != null && x.ztThisYear > s.ztThisYear) r++; }
      return r;
    }
    function cellHtml(col, s, idx, list, ctx) {
      const v = (k) => poolVal(s, k);
      switch (col.type) {
        case 'idx': return String((idx || 0) + 1);
        case 'code': {
          // 涨停高基数 + 低热度 → 股票代码蓝色：去年涨停数+今年涨停数≥10 且 热度≤5%
          const ztSum = (s.ztLastYear || 0) + (s.ztThisYear || 0);
          const hasZt = s.ztLastYear != null || s.ztThisYear != null;
          const heatPct = ztHeatPct(s, list);
          if (hasZt && ztSum >= 10 && heatPct != null && heatPct <= 5) {
            return '<span class="zt-blue">' + esc(s.code || '') + '</span>';
          }
          return esc(s.code || '');
        }
        case 'name': {
          // 热度/排名 位列本表前三 → 股票名称红色
          const rk = ztRank(s, list);
          if (rk != null && rk <= 3) return '<span class="rank-top3">' + esc(s.name || s.code || '') + '</span>';
          return esc(s.name || s.code || '');
        }
        case 'pos': return positiveCountText(s);
        case 'mainbiz':
          return (s.mainBusiness && s.mainBusiness.length) ? esc(mainBusinessText(s)) : '<span class="muted small">—</span>';
        case 'text':
          return (s[col.key] != null && s[col.key] !== '') ? esc(String(s[col.key])) : '—';
        case 'concept': {
          const tags = stockConcepts(s);
          return tags.length ? tags.map(esc).join('<br>') : '<span class="muted small">—</span>';
        }
        case 'contractliab': {
          const c = contractLiabCell(s, list);
          if (!c) return '<span class="muted small">—</span>';
          return esc(c.text) + (c.rank != null ? '<span class="muted small">/' + c.rank + '</span>' : '');
        }
        case 'ztcount': {
          const ly = s.ztLastYear, ty = s.ztThisYear;
          if (ly == null && ty == null) return '<span class="muted small">—</span>';
          return (ly == null ? '—' : ly) + '<span class="muted small">/</span>' + (ty == null ? '—' : ty);
        }
        case 'heat': {
          const h = ztHeatPct(s, list), r = ztRank(s, list);
          if (h == null && r == null) return '<span class="muted small">—</span>';
          return (h == null ? '—' : h + '%') + '<br><span class="muted small">排' + (r == null ? '—' : r) + '</span>';
        }
        case 'pct': { const val = v(col.key); return (val != null && !isNaN(val)) ? '<span class="' + pctClass(val) + '">' + fmtPct(val) + '</span>' : '—'; }
        case 'price': { const val = v(col.key); return (val != null && !isNaN(val)) ? (+val).toFixed(2) : '—'; }
        case 'ratio': { const val = v(col.key); return (val != null && !isNaN(val)) ? (+val).toFixed(2) : '—'; }
        case 'num2': { const val = v(col.key); return (val != null && !isNaN(val)) ? (+val).toFixed(2) : '—'; }
        // 相关度：来自 AI 语义搜索的「营收占比相关度」(命中主营构成段营收占比之和 %)；无语义来源时显示占位
        case 'relevance': { const val = s[col.key]; return (val != null && !isNaN(val)) ? ((+val).toFixed(1) + '%') : '—'; }
        // 命中「主营业务」的明细（段名 + 营收占比，多条换行）。
        // batch50 起「主营业务」列已从 STOCK_COLUMNS 删除，这里**保留**该分支：
        // 数据侧 s.hitBusiness 仍在计算，若日后要恢复该列无需再补渲染逻辑。
        case 'hitbiz': {
          const txt = s.hitBusiness;
          return txt ? esc(txt).split(' · ').join('<br>') : '<span class="muted small">—</span>';
        }
        case 'num2pct': { const val = s[col.key]; return (val != null && !isNaN(val)) ? (+val).toFixed(2) + '%' : '—'; }
        case 'money': { const val = s[col.key]; return (val != null && !isNaN(val)) ? fmtYi(val) : '—'; }
        // 总市值：单位已是「亿元」，直接保留两位小数展示
        case 'cap': { const val = s[col.key]; return (val != null && !isNaN(val)) ? (+val).toFixed(2) + '亿' : '—'; }
        // 现价：今日实时股价，固定红色
        case 'curPrice': { const val = v(col.key); return (val != null && !isNaN(val)) ? '<span class="price-red">' + (+val).toFixed(2) + '</span>' : '—'; }
        case 'int': { const val = s[col.key]; return (val != null && !isNaN(val)) ? Math.round(val).toLocaleString('en-US') : '—'; }
        case 'diff': { const val = v(col.key); return (val != null && !isNaN(val)) ? ((val > 0 ? '+' : '') + Math.round(val).toLocaleString('en-US')) : '—'; }
        case 'flow': {
          const val = s[col.key];
          if (val == null || isNaN(val)) return '—';
          return '<span class="' + numClass(val) + '">' + fmtYi(val) + '</span>';
        }
        // 缩量金额：负=缩(绿) 正=放(红) 平=灰；单位由 s.volShrinkUnit 决定（amt=元 / vol=手）
        case 'volshrink': {
          const v = s[col.key];
          if (v == null || isNaN(v)) return '—';
          const cls = v < 0 ? 'vol-shrink' : (v > 0 ? 'vol-expand' : 'vol-flat');
          return '<span class="' + cls + '">' + fmtShrinkVal(v, s.volShrinkUnit) + '</span>';
        }
        // 3日/缩量 = 近3交易日缩量(绿)天数 / 绿日缩量金额之差的和（带符号，绿色）
        case 'volshrink3': {
          const cnt = s.volShrink3d, sum = s.volShrink3dSum;
          if (cnt == null || isNaN(cnt)) return '—';
          const cls = cnt > 0 ? 'vol-shrink' : 'vol-flat';
          return '<span class="' + cls + '">' + cnt + '/' + fmtShrinkVal(sum, s.volShrinkUnit) + '</span>';
        }
        // 右侧信号布尔列：符合=红✓，不符合=灰—
        case 'flag': {
          let on = false, title = '';
          if (col.key === 'rsFund') { on = !!(s.capitalFlow != null && s.capitalFlow > 0); title = '主力净流入' + (on ? '为正' : '为负/无'); }
          else if (col.key === 'rsSector') {
            const p = s.rsSector;
            on = !!(p && p.rsSector);
            if (p) title = (p.boardName || '') + ' ' + (p.change != null ? (p.change >= 0 ? '+' : '') + p.change.toFixed(2) + '%' : '') +
              ' 领涨:' + (p.leader || '—') + (p.leaderChg != null ? ('+' + p.leaderChg.toFixed(2) + '%') : '') +
              ' 涨/跌家:' + (p.upCount != null ? p.upCount : '—') + '/' + (p.downCount != null ? p.downCount : '—');
          } else { on = !!s[col.key]; }
          if (on) return '<span class="flag-ok" title="' + esc(title) + '">✓</span>';
          return '<span class="flag-no" title="' + esc(title) + '">—</span>';
        }
        // 右侧汇总：前 5 项符合数 /5，≥4 红、=3 橙、≤2 灰
        case 'rightside': {
          const v = s[col.key];
          if (v == null || isNaN(v)) return '—';
          const cls = v >= 4 ? 'rs-5' : (v === 3 ? 'rs-3' : 'rs-low');
          return '<span class="' + cls + '">' + v + '/5</span>';
        }
        // 量比
        case 'volratio': { const v = s[col.key]; return (v != null && !isNaN(v)) ? (v >= 1.5 ? '<span class="vol-ratio-hi">' + v.toFixed(2) + '</span>' : v.toFixed(2)) : '—'; }
        // 连板
        case 'streak': { const v = s[col.key]; return (v && v > 0) ? '<span class="streak-hi">' + v + '板</span>' : '—'; }
        // 大盘环境
        case 'rsenv': {
          const e = s.rsEnv;
          if (!e || !e.ok) return '<span class="muted small">—</span>';
          const cls = e.rsEnvOk ? 'env-up' : 'env-down';
          return '<span class="' + cls + '" title="上证:' + (e.sh != null ? e.sh.toFixed(2) + '%' : '—') + ' 创业板:' + (e.cyb != null ? e.cyb.toFixed(2) + '%' : '—') + '">' + esc(e.label) + '</span>';
        }
        case 'favDate': return esc(s.favDate || '—');
        // 距添加：自加入收藏以来的涨跌幅 (现价-添加日股价)/添加日股价
        case 'favGain': { const val = favGainPct(s); return (val != null && !isNaN(val)) ? '<span class="' + pctClass(val) + '">' + fmtPct(val) + '</span>' : '—'; }
        case 'favDays': { const d = favDays(s); return d != null ? d + '天' : '—'; }
        // 距高天 / 距低天：今年最高/最低价当天距今天数（自然日），无数据占位
        case 'days': { const val = poolVal(s, col.key); return (val != null && !isNaN(val)) ? (val + '天') : '—'; }
        case 'note': {
          // batch41：所有表格（收藏 / 股票池详情 / 概念选股板块详情 / 筛选 / 热门明细）都渲染成可编辑输入框。
          // 用 change 提交（回车或点击别处生效），不在 input 上实时提交 —— v-html 单元格在数据变化时会整段重建，
          // 边打字边提交会把刚聚焦的输入框重建成新节点，光标直接丢失、字也打不全。
          const f = _findFavByCode(s.code);
          const idAttr = (ctx === 'fav') ? (' data-id="' + esc(s.id || (f && f.id) || '') + '"') : '';
          return '<input class="fav-note-input note-input" type="text" data-action="note"' + idAttr
            + ' data-code="' + esc(s.code || '') + '"'
            + ' value="' + esc(stockNoteOf(s.code)) + '"'
            + ' placeholder="备注" title="填写备注，回车或点击别处保存">';
        }
        case 'fav': {
          const on = isFav(s.code);
          return '<button type="button" class="btn-icon fav-btn" data-action="fav" data-code="' + esc(s.code) + '" data-name="' + esc(s.name || '') + '">' + (on ? '★' : '☆') + '</button>';
        }
        case 'action': {
          const label = ctx === 'fav' ? '🗑' : '🗑 删除';
          return '<button type="button" class="btn-icon act-btn" data-action="remove" data-code="' + esc(s.code) + '">' + label + '</button>';
        }
        default: return '—';
      }
    }
    /**
     * 数值列（右对齐）判定 —— 表头与单元格必须共用同一套规则。
     * 原先表头只对部分类型、且排除冻结列才加 num-col，而单元格 cellClass 对更多类型
     * （cap / curPrice / favGain 等）也加 num-cell，导致「表头靠左、数据靠右」，
     * 字段与数据不在同一条中轴线上。这里统一为一份定义。
     */
    const NUMERIC_COL_TYPES = ['pct', 'price', 'ratio', 'num2', 'num2pct', 'money', 'flow', 'int', 'diff', 'cap', 'curPrice', 'favGain', 'relevance', 'ztcount', 'heat'];
    function isNumCol(col) { return !!col && NUMERIC_COL_TYPES.indexOf(col.type) >= 0; }

    /** 单元格 class（冻结列 + 数值列 + 涨跌色 + 多行展示） */
    function cellClass(col, s, idx, list, ctx) {
      const cls = [];
      if (col.fixed) cls.push('col-sticky', 'col-sticky-' + col.fixedIndex);
      // 注意：'pos'(正数统计) 是冻结列且与表头一样居中展示，不能加 num-cell（右对齐），
      // 否则会出现「表头居中、内容靠右」的错位
      if (isNumCol(col)) cls.push('num-cell');
      if (col.type === 'mainbiz') cls.push('mainbiz-cell');
      if (col.type === 'hitbiz') cls.push('mainbiz-cell');
      if (col.type === 'concept') cls.push('concept-cell');
      if (col.type === 'pct') cls.push(pctClass(poolVal(s, col.key)));
      if (col.type === 'favGain') cls.push(pctClass(favGainPct(s)));
      if (col.type === 'flow') cls.push(numClass(s[col.key]));
      if (col.type === 'volshrink' || col.type === 'volshrink3') cls.push('center-cell');
      if (col.type === 'flag' || col.type === 'rightside' || col.type === 'volratio' || col.type === 'streak' || col.type === 'rsenv') cls.push('center-cell');
      if (col.type === 'rightside') { const v = s[col.key]; if (v >= 4) cls.push('rs-cell-5'); else if (v === 3) cls.push('rs-cell-3'); }
      return cls.join(' ');
    }

    // 排序状态：favSort 在此声明；SORT_STATES 延后到各表排序状态都声明之后定义（见下方 col-resize 段落）
    const favSort = reactive({ key: '', dir: 'desc' });
    function onStockSort(col, ctx) {
      if (!col.sortable) return;
      const st = SORT_STATES[ctx];
      if (!st) return;
      if (st.key === col.key) st.dir = st.dir === 'asc' ? 'desc' : 'asc';
      else { st.key = col.key; st.dir = 'desc'; }
    }
    function stockSortIcon(col, ctx) {
      const st = SORT_STATES[ctx];
      if (!st || st.key !== col.key) return '⇅';
      return st.dir === 'asc' ? '↑' : '↓';
    }
    /** 表格点击委托：收藏/删除按钮 */
    function onTableClick(event, ctx, rows) {
      const t = event.target.closest('[data-action]');
      if (!t) return;
      const action = t.getAttribute('data-action');
      const code = t.getAttribute('data-code');
      if (!code) return;
      if (action === 'fav') {
        const s = (rows || []).find(x => x.code === code) || { code: code, name: t.getAttribute('data-name') || code };
        toggleFavorite(s);
      } else if (action === 'remove') {
        if (ctx === 'fav') removeFavorite(code);
        else if (ctx === 'pool') removePoolStock(code);
        else if (ctx === 'sector') removeSectorStock(code);
        else if (ctx === 'filter') removeFilterStock(code);
        else if (ctx === 'hot') removeHotStock(code);
      }
    }
    /**
     * 表格 change 委托：备注输入。
     * batch41：收藏表走 data-id（兼容原有 fav.note 写入路径），其余表格按 data-code 写入通用备注表，
     * 两种路径最终都会把值同步到同一处（收藏记录上的 note 也会一起维护）。
     */
    function onTableChange(event, ctx) {
      const t = event.target.closest('[data-action="note"]');
      if (!t) return;
      const note = t.value;
      const code = t.getAttribute('data-code');
      if (code) {
        if (stockNoteOf(code) === String(note == null ? '' : note).trim()) return;   // 没改动就不写、不弹提示
        setStockNote(code, note);
        return;
      }
      const id = t.getAttribute('data-id');
      const fav = (D.favorites || []).find(f => f.id === id);
      if (fav) updateFavNote(fav, note);
    }
    /**
     * batch41：备注输入框回车即保存。
     * change 只在「失焦」时触发，用户敲完回车以为已经保存、结果还停在输入框里，观感上就像「填不进去」。
     * 这里做一次全局委托：回车把输入框 blur 掉，自然触发 change 完成保存。
     */
    if (typeof document !== 'undefined' && !document.__sntNoteEnterBound) {
      document.__sntNoteEnterBound = true;
      document.addEventListener('keydown', function (e) {
        const t = e.target;
        if (!t || !t.matches || !t.matches('input[data-action="note"]')) return;
        if (e.key === 'Enter') { e.preventDefault(); t.blur(); }
      }, true);
    }

    /** 取股票池详情某列的排序值（含计算字段 市净率/市扣率/市营率/同比/环比系列、散户差额、正数统计） */
    function poolVal(s, key) {
      // 兼容当日股票明细快照里的旧字段名：changePercent→dailyChange、price→todayPrice
      // （否则排序/显示读到 undefined，导致「点列头排序无反应」「数值列显示 —」）
      if (key === 'dailyChange' && s.dailyChange == null) return s.changePercent;
      if (key === 'todayPrice' && s.todayPrice == null) return s.price;
      if (key === 'positiveCount') return positiveCount(s);
      if (key === 'pbRatio' || key === 'pkRatio' || key === 'pyRatio' || key === 'pk2Ratio' || key === 'phRatio' || key === 'prRatio' || key === 'prrRatio' || key === 'ph2Ratio' || key === 'pkHbRatio') {
        const r = sRatio(s);
        return r[key];
      }
      if (key === 'shareholderDiff') {
        return (s.shareholderCount != null && s.prevShareholderCount != null)
          ? +(s.shareholderCount - s.prevShareholderCount) : null;
      }
      // 924散差 = 今日最新散户数量 − 924散户（2024-09-24 附近报告期股东户数）
      if (key === 'diff924Holder') {
        return (s.shareholderCount != null && s.shareholder924 != null)
          ? +(s.shareholderCount - s.shareholder924) : null;
      }
      // 距今年最高/最低价的涨跌幅（%，现价相对今年高低价）
      if (key === 'distToYearHigh') {
        return (s.todayPrice && s.yearHighPrice)
          ? +(((s.todayPrice - s.yearHighPrice) / s.yearHighPrice) * 100).toFixed(2) : null;
      }
      if (key === 'distToYearLow') {
        return (s.todayPrice && s.yearLowPrice)
          ? +(((s.todayPrice - s.yearLowPrice) / s.yearLowPrice) * 100).toFixed(2) : null;
      }
      // 距高天 / 距低天：今年最高价 / 最低价当天，距离今天的自然日数（无极值日期时为 null）
      if (key === 'yearHighDays') return daysFromDate(s.yearHighDate);
      if (key === 'yearLowDays') return daysFromDate(s.yearLowDate);
      if (key === 'valuation') {
        return (s.q24Rev != null && s.q24Kcf != null) ? +((s.q24Rev + s.q24Kcf) / 2).toFixed(2) : null;
      }
      if (key === 'ztCount' || key === 'heat') return s.ztThisYear != null ? s.ztThisYear : null;
      return s[key];
    }

    /**
     * 通用排序比较：字符串按 localeCompare，数值按 parseFloat，
     * 空值（null/undefined/NaN/空串）始终排最后。
     * @returns 负数/0/正数（未乘方向，调用方需乘 dir）
     */
    function compareForSort(a, b, key) {
      const va = poolVal(a, key);
      const vb = poolVal(b, key);
      const na = va == null || va === '' || isNaN(parseFloat(va));
      const nb = vb == null || vb === '' || isNaN(parseFloat(vb));
      if (na && nb) return 0;
      if (na) return 1;
      if (nb) return -1;
      if (typeof va === 'string' || typeof vb === 'string') {
        return String(va).localeCompare(String(vb), 'zh-Hans-CN');
      }
      return parseFloat(va) - parseFloat(vb);
    }

    const sortedPoolDetailStocks = computed(() => {
      const list = [...(poolDetail.data.stocks || [])];
      const k = poolDetailSort.key;
      const dir = poolDetailSort.dir === 'asc' ? 1 : -1;
      if (k === '__idx') {
        const pos = new Map(list.map((s, i) => [s, i]));
        list.sort((a, b) => (pos.get(a) - pos.get(b)) * dir);
      } else {
        list.sort((a, b) => compareForSort(a, b, k) * dir);
      }
      return list;
    });
    /**
     * batch42：股票池详情表的「备注搜索」。
     * 只按备注文本过滤（大小写不敏感的子串匹配），不动其他字段 —— 用户要的是"我记过什么"，
     * 按股票名/代码搜会和已有的「添加股票」框语义打架。
     * 过滤放在排序之后：命中行的相对顺序与当前排序完全一致，清空关键词即还原全量。
     */
    const poolDetailStocksView = computed(() => {
      const q = String(poolDetail.noteQuery || '').trim().toLowerCase();
      const list = sortedPoolDetailStocks.value;
      if (!q) return list;
      return list.filter(s => String(stockNoteOf(s.code) || '').toLowerCase().indexOf(q) >= 0);
    });
    /** 已填写备注的股票数（给搜索框旁边做提示，让用户知道有多少只可被搜到） */
    const poolDetailNoteCount = computed(() =>
      (poolDetail.data.stocks || []).filter(s => String(stockNoteOf(s.code) || '').trim()).length);
    function clearPoolNoteQuery() { poolDetail.noteQuery = ''; }
    function sortPoolDetailBy(key) {
      if (poolDetailSort.key === key) {
        poolDetailSort.dir = poolDetailSort.dir === 'asc' ? 'desc' : 'asc';
      } else {
        poolDetailSort.key = key;
        poolDetailSort.dir = 'desc';
      }
    }
    function poolSortIcon(key) {
      if (poolDetailSort.key !== key) return '⇅';
      return poolDetailSort.dir === 'asc' ? '↑' : '↓';
    }

    // ============================================================
    //  页面2.5：选股
    // ============================================================
    const sectorSearch = ref('');        // 搜索框
    const sectorResults = ref([]);       // 搜索结果
    // 搜索结果按「主行业概念（行业板块）＋ 多个次行业概念（概念板块）」分组（沿用板块自带 type 字段）
  const sectorResultsMain = computed(() => sectorResults.value.filter(s => s.type === '行业'));
  const sectorResultsSub = computed(() => sectorResults.value.filter(s => s.type === '概念'));
  const sectorResultsIdx = computed(() => sectorResults.value.filter(s => s.type === '指数'));
    const sectorSearching = ref(false);
    const sectorLoading = ref(false);    // 板块成分股加载中
    const sectorIndustryOpen = ref(false); // 板块详情内「行业」勾选下拉是否展开
    const sectorPickIndustryOpen = ref(false); // 勾选弹窗内「行业」勾选下拉是否展开
    const sectorDetail = reactive({ show: false, data: { stocks: [] }, nameEdit: false, nameDraft: '' });
    const sectorDetailSort = reactive({ key: 'dailyChange', dir: 'desc' });
    // 板块详情：筛选栏与「字段含义」说明的一键收起/展开（收起以显示更多股票内容）
    const sectorFilterOpen = ref(true);
    // 字段含义与计算规则默认收起，把纵向空间让给个股列表（可一键展开查看）
    const sectorInfoOpen = ref(false);
    // 其余各页/弹窗的「字段含义与计算规则」同样默认隐藏，统一由「刷新行情」左侧的按钮一键切换
    const favInfoOpen = ref(false);
    const filterInfoOpen = ref(false);
    const poolInfoOpen = ref(false);
    // 选股页「用法和说明」折叠面板（默认收起，点击标题展开）
    const sectorUsageOpen = ref(false);
    // 勾选弹窗状态：选择板块成分股时使用
    const sectorPick = reactive({
      show: false, loading: false, name: '', bk: '', type: '', stocks: [], selected: {},
      // batch53：交集筛选时记录「源板块」。交集板块没有公开接口（bk 是前端生成的虚拟码），
      //         记住源板块后即可随时用它们**重算交集**，而不是拿虚拟码去查一个不存在的接口。
      blocks: [],
      // 筛选：去除301/688/北交所/ST；industries=[] 表示不限行业（多选）
      filter: { no301: false, no688: false, noBj: false, noST: false, industries: [] },
      industryLoading: false,   // 是否正在补全行业字段
      industryDone: false,      // 本次弹窗是否已尝试补全过行业
      sortKey: '',              // 勾选弹窗表格排序字段（目前支持 'relevance'）
      sortDir: ''               // 排序方向：'' / 'desc' / 'asc'
    });
    // 板块列表加载失败标志（用于显示重试/加载全部）
    const sectorLoadError = ref(false);
    const sectorLoadingAll = ref(false);

    // ===== 同类股票（同主营业务/产品的 A 股公司） =====
    // 逻辑：以「种子股票」的主营业务/产品为匹配词，扫描 A 股找出经营相同业务的同类公司；
    //      相关度口径与「AI 语义搜索」完全一致（命中主营段营收占比之和 %）。
    const similar = reactive({
      input: '',            // 种子股票代码/名称
      loading: false,
      error: '',
      done: false,
      seedName: '',
      seedCode: '',
      segments: [],         // 种子股票的主营构成（用于展示匹配依据）
      stocks: [],           // 同类公司结果
      minRatio: 10,         // 主营占比阈值(%)：低于该值的公司不纳入（可输入百分比）
      sort: 'ratio',        // 排序方式：'ratio' 按主营业务占比降序
      options: [            // 选项栏：固定项 + 可增删的自定义项
        { id: 'sort', fixed: true, type: 'sort', label: '股票排序方式', value: 'ratio', choices: [{ v: 'ratio', t: '主营业务占比 从大到小' }] },
        { id: 'minRatio', fixed: true, type: 'ratio', label: '主营占比', value: 10 }
      ]
    });
    /** 执行「同类股票」计算 */
    async function runSimilarBusiness() {
      const q = String(similar.input || '').trim();
      if (!q) { showToast('请输入种子股票代码/名称，如 600519 / 贵州茅台', 'error'); return; }
      similar.loading = true;
      similar.error = '';
      similar.done = false;
      similar.stocks = [];
      similar.segments = [];
      try {
        const res = await StockAPI.getSimilarByBusiness({
          code: q,
          minRatio: Number(similar.minRatio) || 0,
          sort: similar.sort || 'ratio'
        });
        if (!res.ok) {
          similar.error = res.error || '计算失败';
          showToast(similar.error, 'error');
        } else {
          similar.seedName = (res.seed && res.seed.name) || '';
          similar.seedCode = (res.seed && res.seed.code) || '';
          similar.segments = res.segments || [];
          similar.stocks = res.stocks || [];
          similar.done = true;
          showToast(`同类股票计算完成：命中 ${similar.stocks.length} 只`, similar.stocks.length ? 'success' : 'info');
        }
      } catch (e) {
        similar.error = '同类股票计算失败：' + (e && e.message ? e.message : e);
        showToast(similar.error, 'error');
        console.warn('同类股票计算失败', e);
      } finally {
        similar.loading = false;
      }
    }
    /** 按当前阈值/排序重排（不重新请求，仅本地过滤+排序） */
    function applySimilarOptions() {
      const th = Number(similar.minRatio) || 0;
      similar.stocks = similar.stocks
        .filter(s => (s.bizRatio || 0) >= th)
        .sort((a, b) => (b.bizRatio || 0) - (a.bizRatio || 0));
      showToast(`已按阈值 ${th}% 过滤，剩 ${similar.stocks.length} 只`, 'info');
    }
    /** 选项栏：新增自定义选项 */
    const similarNewOption = ref('');
    function addSimilarOption() {
      const t = String(similarNewOption.value || '').trim();
      if (!t) return;
      similar.options.push({ id: 'opt_' + Date.now(), fixed: false, type: 'custom', label: t, value: '' });
      similarNewOption.value = '';
    }
    /** 选项栏：删除自定义选项（固定项不可删） */
    function removeSimilarOption(opt) {
      if (!opt || opt.fixed) return;
      const i = similar.options.findIndex(o => o.id === opt.id);
      if (i >= 0) similar.options.splice(i, 1);
    }
    /** 选项栏：修改自定义选项值 */
    function setSimilarOptionValue(opt, v) { if (opt) opt.value = v; }

    // ===== AI 语义选股（自然语言 → 概念交叉 → 核心标的） =====
    const semantic = reactive({
      searching: false,
      error: '',
      query: '',
      concepts: [],
      modifiers: [],
      method: '',       // 'product' | 'deep' | 'revenue' | 'boards' | 'empty'
      productKey: '',
      productDesc: '',
      boards: [],       // 命中的板块（用于透明展示）
      stocks: [],       // 结果股票列表
      matchers: [],     // 营收占比相关度的主营段名匹配词（重算时回传，保持业务意图）
      done: false,
      saved: false,     // 是否已保存到我的板块
      recomputing: false, // 编辑概念/板块后正在按条件重算
      progress: '',     // 深度扫描（全市场主营构成）进度提示
      scan: null        // { pool, deep, matched } 本次检索的扫描范围
    });
    async function semanticSearch(forceDeep) {
      const q = String(sectorSearch.value || '').trim();
      if (!q) { showToast('请输入语义描述，如：谐波减速器 / 主营为ai安全的核心上市公司', 'error'); return; }
      if (semantic.searching) return;
      semantic.searching = true;
      semantic.error = '';
      semantic.boards = [];
      semantic.stocks = [];
      semantic.done = false;
      semantic.saved = false;
      semantic.scan = null;
      semantic.progress = '';
      const t0 = Date.now();
      try {
        const res = await StockAPI.semanticSearch(q, {
          deep: !!forceDeep,
          // 深度扫描要拉全市场 5 万+ 行主营构成（约 100+ 页），必须给用户可见反馈，否则像是卡死
          onProgress: (done, total) => { semantic.progress = `🌐 正在扫描全市场主营构成 ${done}/${total} 页…`; }
        });
        if (!res.ok) {
          semantic.error = res.error || '解析失败';
          showToast(semantic.error, 'error');
        } else {
          semantic.query = res.query;
          semantic.concepts = res.concepts;
          semantic.modifiers = res.modifiers;
          semantic.method = res.method;
          semantic.productKey = res.productKey || '';
          semantic.productDesc = res.productDesc || '';
          semantic.boards = res.boards;
          semantic.stocks = res.stocks;
          semantic.matchers = res.matchers || [];
          semantic.scan = res.scan || null;
          semantic.done = true;
          const m = res.method === 'product' ? '产品级语义命中（同产品族，按营收占比）'
            : res.method === 'deep' ? '全市场深度扫描（同业务/同产品，按营收占比）'
            : res.method === 'boards' ? '按当前板块重算（营收占比相关度）'
            : res.method === 'revenue' ? '营收占比相关度（主营构成匹配）' : '空';
          const secs = ((Date.now() - t0) / 1000).toFixed(1);
          const scope = res.scan ? `，扫描 ${res.scan.pool} 只${res.scan.deep ? '（全市场）' : ''}` : '';
          showToast(`AI语义筛选完成：${m}，命中 ${res.stocks.length} 只${scope}（${secs}s）`, 'success');
        }
      } catch (e) {
        semantic.error = 'AI语义筛选失败：' + (e && e.message ? e.message : e);
        showToast(semantic.error, 'error');
        console.warn('AI语义筛选失败', e);
      } finally {
        semantic.searching = false;
        semantic.progress = '';
      }
    }
    // 把语义筛选结果保存为「我的概念选股板块」
    function saveSemanticAsPool() {
      if (!semantic.stocks.length) { showToast('暂无可保存的结果', 'error'); return; }
      if (semantic.saved) { showToast('该结果已保存', 'info'); return; }
      const conceptLabel = semantic.concepts.join('+') || '语义';
      const modLabel = semantic.modifiers.includes('核心') ? '(核心)' : '';
      const sector = {
        name: `AI语义:${conceptLabel}${modLabel}`,
        bk: 'SEMANTIC_' + Date.now(),
        type: 'AI语义',
        date: Store.today(),
        stocks: semantic.stocks.map(s => ({ code: s.code, name: s.name, relevance: s.relevance != null ? s.relevance : null }))
      };
      Store.addSectorPool(sector);
      recomputePoolAvg(sector);
      semantic.saved = true;
      showToast(`已保存板块「${sector.name}」共 ${sector.stocks.length} 只`, 'success');
    }

    // ===== 反推业务：输入一只股票，反推其主营构成的相关度与热度 =====
    const reverseSort = ref('relevance'); // 'relevance' | 'heat'
    const reverse = reactive({
      loading: false,
      error: '',
      input: '',
      name: '',
      code: '',
      segments: [],
      done: false,
      hotTheme: '',         // 固定首行概念名（反推后自动填入该股最火概念，可改）
      hotConcept: null,     // 固定首行的「该股最火概念」计算数据 {bk,name,corr,heat,boardNames}
      customName: '',       // 固定次行业务名（用户自行填写）
      industry: ''          // 反推个股所属细分行业（明细到最细层级，如「电力设备 / 其他电源设备Ⅱ / 综合电力设备商」）
    });
    function setReverseSort(k) { reverseSort.value = k; }
    // 自定义业务行的计算数据（与下方主营构成行口径完全一致：营收占比/相关度/热度=股票数/对应板块）
    const reverseCustom = reactive({ ratio: null, relevance: null, heat: null, boardNames: [] });
    watch(
      [() => reverse.customName, () => reverse.done, () => reverse.name],
      async () => {
        const cn = (reverse.customName || '').trim();
        if (!reverse.done || !cn) {
          reverseCustom.ratio = null; reverseCustom.relevance = null; reverseCustom.heat = null; reverseCustom.boardNames = [];
          return;
        }
        // 1) 优先匹配该股票已有的主营构成业务，直接复用其计算数据
        const m = (reverse.segments || []).find(s => s.name && (s.name === cn || s.name.includes(cn) || cn.includes(s.name)));
        if (m) {
          reverseCustom.ratio = m.ratio; reverseCustom.relevance = m.relevance; reverseCustom.heat = m.heat; reverseCustom.boardNames = m.boardNames || [];
          return;
        }
        // 2) 否则按业务名解析东财板块，取成分股数作为热度（股票数）
        try {
          const boards = await StockAPI.searchSectors(cn);
          if (boards && boards.length) {
            const cnt = await StockAPI.getSectorStockCount(boards[0].code);
            reverseCustom.heat = cnt || null;
            reverseCustom.boardNames = [boards[0].name];
          } else {
            reverseCustom.heat = null; reverseCustom.boardNames = [];
          }
        } catch (e) {
          reverseCustom.heat = null; reverseCustom.boardNames = [];
        }
        reverseCustom.ratio = null; reverseCustom.relevance = null;
      }
    );
    const reverseSorted = computed(() => {
      const segs = reverse.segments || [];
      const rows = [];
      // ① 固定首行：该股最火概念（标签在股票名称列）
      //    数据取自「与个股日收益率联动最强(相关系数最高)的概念板块」：
      //    营收占比不适用(显示—)，相关度=联动强度(corr%)，热度=该概念板块成分股数。
      const hc = reverse.hotConcept;
      if (hc && hc.name) {
        rows.push({
          type: 'hot',
          name: (reverse.hotTheme || '').trim() || hc.name,
          ratio: null,
          relevance: (hc.corr != null) ? hc.corr : null,
          heat: hc.heat || null,
          boardNames: hc.boardNames || [hc.name]
        });
      } else {
        // 回退口径：主营构成中热度(同业公司数)最高的业务段
        const byHeat = [...segs].sort((a, b) => (b.heat || 0) - (a.heat || 0) || (b.relevance || 0) - (a.relevance || 0));
        let hotSeg = byHeat[0] || null;
        const htName = (reverse.hotTheme || '').trim();
        if (htName && hotSeg) {
          const m = segs.find(s => s.name && (s.name === htName || s.name.includes(htName) || htName.includes(s.name)));
          if (m) hotSeg = m;
        }
        rows.push({
          type: 'hot',
          name: htName || (hotSeg ? hotSeg.name : ''),
          ratio: hotSeg ? hotSeg.ratio : null,
          relevance: hotSeg ? hotSeg.relevance : null,
          heat: hotSeg ? hotSeg.heat : null,
          boardNames: hotSeg ? (hotSeg.boardNames || []) : []
        });
      }
      // ② 固定次行：自定义业务（名称可填，数据口径与下方一致）
      rows.push({
        type: 'custom',
        name: (reverse.customName || '').trim(),
        ratio: reverseCustom.ratio,
        relevance: reverseCustom.relevance,
        heat: reverseCustom.heat,
        boardNames: reverseCustom.boardNames
      });
      // 正常业务结果（排除已固定在首行的主营构成段，避免重复）
      let below = segs;
      if (hc && hc.bk) {
        // 若最火概念恰好命中某主营构成段，下方不再重复列出该段
        const hit = segs.find(s => (s.boardCodes || []).includes(hc.bk));
        if (hit) below = segs.filter(s => s !== hit);
      }
      if (reverseSort.value === 'heat') {
        below.sort((a, b) => (b.heat || 0) - (a.heat || 0) || (b.relevance || 0) - (a.relevance || 0));
      } else {
        below.sort((a, b) => (b.relevance || 0) - (a.relevance || 0) || (b.heat || 0) - (a.heat || 0));
      }
      below.forEach(s => rows.push({ type: 'seg', ...s }));
      return rows;
    });
    async function reverseBusiness() {
      const v = String(reverse.input || '').trim();
      if (!v) { showToast('请输入股票代码或名称，如：掌阅科技 / 603533', 'error'); return; }
      reverse.loading = true; reverse.error = ''; reverse.done = false; reverse.segments = []; reverse.industry = '';
      try {
        const res = await StockAPI.reverseBusiness(v);
        if (!res.ok) {
          reverse.error = res.error || '反推失败';
          showToast(reverse.error, 'error');
        } else {
          reverse.name = res.name; reverse.code = res.code; reverse.segments = res.segments; reverse.hotTheme = res.hotBusiness || ''; reverse.hotConcept = res.hotConcept || null; reverse.done = true;
          reverse.industry = '';
          // 异步补全细分行业（best-effort，不阻塞结果展示）
          try {
            const ind = await StockAPI.getIndustryDetail(res.code);
            if (ind) reverse.industry = ind;
          } catch (e) { console.debug('反推业务细分行业获取失败', res.code, e); }
          showToast(`反推完成：${res.name} 共 ${res.segments.length} 项主营构成`, 'success');
        }
      } catch (e) {
        reverse.error = '反推业务失败：' + (e && e.message ? e.message : e);
        showToast(reverse.error, 'error');
        console.warn('反推业务失败', e);
      } finally {
        reverse.loading = false;
      }
    }
    function reverseSortIcon(k) { return reverseSort.value === k ? '⬇️' : '↕️'; }

    // 用户编辑语义结果后，允许重新保存
    function markSemanticDirty() { semantic.saved = false; }

    // ===== 语义结果「重算引擎」：概念/板块是选股条件，股票列表由它们推导 =====

    // 根据当前概念列表，重新解析出对应的板块集合（替换 semantic.boards）
    async function rebuildBoardsFromConcepts() {
      const resolved = [];
      for (const c of semantic.concepts) {
        const bs = await StockAPI.resolveConceptToBoards(c);
        resolved.push(...bs);
      }
      const map = new Map();
      for (const b of resolved) if (!map.has(b.bk)) map.set(b.bk, b);
      semantic.boards = [...map.values()];
    }

    // 用当前板块 + 修饰词重算符合语义的上市公司
    async function recomputeSemanticStocks() {
      if (!semantic.boards.length) {
        semantic.stocks = [];
        if (semantic.method !== 'product') semantic.method = 'empty';
        semantic.recomputing = false;
        markSemanticDirty();
        showToast('当前没有命中板块，无法重算；请先添加板块或在概念里补充主题', 'info');
        return;
      }
      semantic.recomputing = true;
      try {
        const res = await StockAPI.recomputeSemanticStocks({
          boards: semantic.boards.map(b => ({ bk: b.bk, name: b.name })),
          modifiers: semantic.modifiers,
          concepts: semantic.concepts,
          matchers: semantic.matchers
        });
        semantic.stocks = res.stocks;
        semantic.method = res.method;
        semantic.scan = res.scan || semantic.scan;
        semantic.saved = false;
        const m = res.method === 'intersect' ? '概念交集（同时归属这些板块的公司）'
          : res.method === 'union' ? '概念并集（无完全交集，已展示并集）'
          : res.method === 'single' ? '单板块'
          : res.method === 'deep' ? '全市场深度扫描（营收占比相关度）'
          : res.method === 'product' ? '产品级语义命中（营收占比相关度）'
          : (res.method === 'boards' ? '按当前板块重算（营收占比相关度）' : '空');
        showToast(`已按当前条件重算：${m}，命中 ${res.stocks.length} 只`, 'success');
      } catch (e) {
        showToast('重算失败：' + (e && e.message ? e.message : e), 'error');
        console.warn('语义重算失败', e);
      } finally {
        semantic.recomputing = false;
      }
    }

    // 概念变化：重建板块并立刻重算
    async function onConceptChanged() {
      if (semantic.method === 'product') { markSemanticDirty(); return; } // 产品级结果由产业链库定义，概念仅作标签
      await rebuildBoardsFromConcepts();
      await recomputeSemanticStocks();
    }
    // 板块变化：直接用当前板块重算
    async function onBoardChanged() {
      await recomputeSemanticStocks();
    }

    // ===== 语义结果 增删改：识别概念 =====
    const editingConceptIdx = ref(-1);
    const conceptDraft = ref('');
    const newConceptText = ref('');
    function startEditConcept(i) { editingConceptIdx.value = i; conceptDraft.value = semantic.concepts[i] || ''; }
    async function commitEditConcept() {
      const i = editingConceptIdx.value; const v = conceptDraft.value.trim();
      if (i >= 0 && v) semantic.concepts[i] = v;
      editingConceptIdx.value = -1;
      await onConceptChanged();
    }
    function cancelEditConcept() { editingConceptIdx.value = -1; }
    async function removeConcept(i) { if (i >= 0) semantic.concepts.splice(i, 1); await onConceptChanged(); }
    async function addConcept() {
      const v = newConceptText.value.trim(); if (v) { semantic.concepts.push(v); newConceptText.value = ''; await onConceptChanged(); }
    }

    // ===== 语义结果 增删改：命中板块 =====
    const editingBoardIdx = ref(-1);
    const boardDraft = ref('');
    const boardAddKw = ref('');
    const boardAddMatches = ref([]);
    const boardAdding = ref(false);
    function startEditBoard(i) { editingBoardIdx.value = i; boardDraft.value = semantic.boards[i] ? (semantic.boards[i].name || '') : ''; }
    async function commitEditBoard() {
      const i = editingBoardIdx.value; const v = boardDraft.value.trim();
      if (i >= 0 && semantic.boards[i]) semantic.boards[i].name = v;
      editingBoardIdx.value = -1;
      await onBoardChanged();
    }
    function cancelEditBoard() { editingBoardIdx.value = -1; }
    async function removeBoard(i) { if (i >= 0) semantic.boards.splice(i, 1); await onBoardChanged(); }
    async function searchBoardForAdd() {
      const kw = boardAddKw.value.trim(); if (!kw) { boardAddMatches.value = []; return; }
      boardAdding.value = true;
      try {
        // 优先用「东财业务板块名词典」本地匹配（零网络、不受 push2 限流影响、且含「人工智能/低空经济」等新浪没有的板块）
        const local = StockAPI.searchBoardNames(kw, 8) || [];
        if (local.length) { boardAddMatches.value = local; return; }
        const all = await StockAPI.getAllSectors();
        const k = kw.toLowerCase();
        boardAddMatches.value = all.filter(b => String(b.name || '').toLowerCase().includes(k)).slice(0, 8);
      } catch (e) { boardAddMatches.value = []; }
      finally { boardAdding.value = false; }
    }
    async function addBoard(b) {
      if (!b) return;
      semantic.boards.push({ bk: b.bk, name: b.name });
      boardAddMatches.value = []; boardAddKw.value = '';
      await onBoardChanged();
    }

    /**
     * 「命中来源」文案（batch53）。
     * 为什么需要：深度扫描原先只按「主营构成段名」召回，导致同一行业的公司因**各自给业务线起名不同**
     * 而召回率随机波动 —— 输入「证券」时中国银河、国泰海通这类段名不含「证券」的公司会被静默丢掉。
     * 现在补上「板块成员 / 行业归属」通道，但它们的相关度是 0（不伪造营收占比），
     * 所以必须在界面上说清楚**这一行是靠什么被选出来的**，否则用户会以为相关度算错了。
     */
    function matchKindLabel(s) {
      if (!s) return '—';
      const via = s.matchVia ? '：' + s.matchVia : '';
      switch (s.matchKind) {
        case 'board': return '板块成员' + via;
        case 'industry': return '行业归属' + via;
        case 'product': return '产品库';
        default: return '主营业务';
      }
    }

    // ===== 语义结果 增删改：筛选出的股票 =====
    const editingStockCode = ref('');
    const stockNameDraft = ref('');
    const stockRoleDraft = ref('');
    const stockConceptsDraft = ref('');
    const stockAddCode = ref('');
    const stockAdding = ref(false);
    function startEditStock(s) {
      editingStockCode.value = s.code; stockNameDraft.value = s.name || '';
      stockRoleDraft.value = s.role || ''; stockConceptsDraft.value = (s.concepts || []).join(',');
    }
    function commitEditStock() {
      const s = semantic.stocks.find(x => x.code === editingStockCode.value);
      if (s) {
        s.name = stockNameDraft.value.trim() || s.name;
        s.role = stockRoleDraft.value.trim();
        s.concepts = (stockConceptsDraft.value || '').split(/[,，]/).map(t => t.trim()).filter(Boolean);
      }
      editingStockCode.value = ''; markSemanticDirty();
    }
    function cancelEditStock() { editingStockCode.value = ''; }
    function removeStock(code) {
      const i = semantic.stocks.findIndex(x => x.code === code);
      if (i >= 0) semantic.stocks.splice(i, 1); markSemanticDirty();
    }
    /* 请求U：以前这里只跑 StockAPI.inferPrefix(raw)——非数字输入会被 replace(/\D/g,'') 清空，
     * 所有分支都不匹配，最终落到 return 'sz' + pure，即 code='sz'，行情必然拉不到。
     * 改成走统一的「名称 / 代码」解析，支持 600519 / sh600519 / 贵州茅台 / 贵州茅台(600519)，
     * 多只用逗号、分号或空格分隔。 */
    async function addStockByCode() {
      const raw = stockAddCode.value.trim();
      if (!raw) { showToast('请输入股票代码或名称', 'error'); return; }
      stockAdding.value = true;
      try {
        const parsed = StockAPI.parseStockInput(raw);
        if (!parsed.length) { showToast('未识别到有效股票', 'error'); return; }
        const needName = parsed.filter(s => s.name && !s.code);
        if (needName.length) {
          showToast(`正在识别 ${needName.length} 个股票名称...`, 'info');
          await StockAPI.resolveStockNames(parsed);
        }
        const list = parsed.filter(s => s.code);
        if (!list.length) {
          const names = parsed.map(s => s.name || s.code).slice(0, 3).join('、');
          showToast(`未能识别「${names}」，请检查名称或改用 6 位代码`, 'error');
          return;
        }
        const exist = new Set(semantic.stocks.map(s => s.code));
        const targets = [];
        for (const it of list) {
          if (exist.has(it.code)) continue;
          exist.add(it.code);
          targets.push(it);
        }
        if (!targets.length) { showToast('这些股票已在列表中', 'info'); stockAddCode.value = ''; return; }
        const q = await StockAPI.getQuotes(targets.map(t => t.code)) || {};
        let firstName = '';
        for (const it of targets) {
          const info = q[it.code] || {};
          const name = info.name || it.name || it.code.toUpperCase();
          if (!firstName) firstName = name;
          semantic.stocks.push({
            code: it.code, name,
            price: info.price != null ? info.price : null,
            changePercent: info.changePercent != null ? info.changePercent : null,
            marketCap: info.totalMarketCap != null ? info.totalMarketCap * 1e8 : null,
            role: '手动添加',
            concepts: semantic.concepts.slice(),
            relevance: null
          });
        }
        stockAddCode.value = '';
        // batch60：输入框已移到选股栏——没有语义结果时手动添加，也要把结果面板显示出来
        if (!semantic.done) { semantic.done = true; if (!semantic.query) semantic.query = '手动添加'; }
        showToast(targets.length > 1 ? `已添加 ${targets.length} 只股票，首个：${firstName}` : '已添加 ' + firstName, 'success');
        markSemanticDirty();
      } catch (e) {
        showToast('添加失败：' + (e && e.message ? e.message : e), 'error');
      } finally { stockAdding.value = false; }
    }

    /**
     * batch60：「恢复」按钮（选股栏末尾）——清空搜索词与全部结果，恢复默认状态。
     * 覆盖范围：板块搜索词/搜索结果、AI语义筛选、同类股票、反推业务、手动添加输入框。
     * 不动「我的概念选股板块」等已保存数据（那属于删除操作，不叫恢复默认状态）。
     */
    function resetSectorPanel() {
      sectorSearch.value = '';
      sectorResults.value = [];
      stockAddCode.value = '';
      // AI 语义筛选状态复位
      semantic.searching = false; semantic.error = ''; semantic.query = '';
      semantic.concepts = []; semantic.modifiers = [];
      semantic.method = ''; semantic.productKey = ''; semantic.productDesc = '';
      semantic.boards = []; semantic.stocks = []; semantic.matchers = [];
      semantic.done = false; semantic.saved = false;
      semantic.recomputing = false; semantic.progress = ''; semantic.scan = null;
      // 同类股票状态复位（保留排序方式/占比阈值这两个固定选项的默认值）
      similar.input = ''; similar.loading = false; similar.error = ''; similar.done = false;
      similar.seedName = ''; similar.seedCode = ''; similar.segments = []; similar.stocks = [];
      // 反推业务状态复位
      reverse.input = ''; reverse.loading = false; reverse.error = ''; reverse.done = false;
      reverse.name = ''; reverse.code = ''; reverse.segments = [];
      reverse.hotTheme = ''; reverse.hotConcept = null;
      showToast('已恢复默认状态', 'info');
    }

    // ===== batch60：全局回顶按钮（任何页面向下滚动超过一屏后出现） =====
    const showBackTop = ref(false);
    function scrollToTop() { window.scrollTo({ top: 0, behavior: 'smooth' }); }
    function _updateBackTop() {
      const y = Math.max(window.scrollY || window.pageYOffset || 0,
        document.documentElement.scrollTop || document.body.scrollTop || 0);
      showBackTop.value = y > 400;
    }

    // 已保存板块顺序：一旦用户拖动过卡片（所有板块都有显式 order），就按 order 升序；
    // 否则沿用旧的「按创建时间倒序」（新板块在最前），保证老数据的观感不变。
    // 置顶语义：pinned 板块恒在最前，组内按 pinSeq 倒序（最新置顶的排最前，实现「排到最前」）；
    // 取消置顶不回原位置：unpinned 同样按 pinSeq 倒序（曾置顶的保持在前面），其余回退到基准顺序（拖动排序仍生效）。
    const sortedSectorPools = computed(() => {
      const list = [...D.sectorPools];
      const ordered = list.length > 0 && list.every(p => typeof p.order === 'number' && isFinite(p.order));
      const base = ordered
        ? list.sort((a, b) => a.order - b.order)
        : list
            .map((p, i) => ({ p, i }))
            .sort((a, b) => ((b.p.createdAt || 0) - (a.p.createdAt || 0)) || (b.i - a.i))
            .map(x => x.p);
      const byPinSeq = (a, b) => (b.pinSeq || 0) - (a.pinSeq || 0);
      const pinned = base.filter(p => p.pinned).sort(byPinSeq);
      const unpinned = base.filter(p => !p.pinned).sort(byPinSeq);
      return pinned.concat(unpinned);
    });

    // ===== 板块卡片拖动排序 =====
    const poolDragId = ref('');     // 正在拖动的板块 id
    const poolDropId = ref('');     // 当前落点板块 id（用于高亮插入位置）
    let _poolDragged = false;       // 本次是否真的拖动过（用于拖完不误触发「打开详情」）

    /** 当前展示顺序固化为每个板块的 order 字段（持久化） */
    function _writePoolOrder(list) {
      list.forEach((p, i) => { p.order = i; });
    }
    function onPoolDragStart(pool, e) {
      if (sectorSubKeyword.value.trim()) {
        // 筛选状态下只能看到部分板块，拖动会导致顺序错乱，直接拦掉并说清原因
        showToast('子版块筛选状态下无法拖动排序，请先「✕ 清除筛选」', 'error');
        if (e && e.preventDefault) e.preventDefault();
        return;
      }
      _poolDragged = false;
      poolDragId.value = pool.id;
      if (e && e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', String(pool.id)); } catch (err) { /* 忽略 */ }
      }
    }
    function onPoolDragOver(pool) {
      if (!poolDragId.value || poolDragId.value === pool.id) return;
      _poolDragged = true;
      poolDropId.value = pool.id;
    }
    function onPoolDragEnd() {
      poolDragId.value = '';
      poolDropId.value = '';
      // 延迟复位，避免紧随其后的 click 把「打开详情」触发出来
      setTimeout(() => { _poolDragged = false; }, 60);
    }
    function onPoolDrop(pool) {
      const fromId = poolDragId.value;
      poolDragId.value = '';
      poolDropId.value = '';
      if (!fromId || fromId === pool.id) return;
      const list = sortedSectorPools.value.slice();   // 以当前展示顺序为基准
      const from = list.findIndex(p => p.id === fromId);
      const to = list.findIndex(p => p.id === pool.id);
      if (from === -1 || to === -1) return;
      const [moved] = list.splice(from, 1);
      list.splice(to, 0, moved);
      // batch41：置顶板块始终固定在最前，不参与拖动换位（拖动只会调整「未置顶」板块之间的相对顺序）
      const finalList = list.filter(p => p.pinned).concat(list.filter(p => !p.pinned));
      _writePoolOrder(finalList);
      showToast(`已调整顺序：「${moved.name || '未命名板块'}」移到第 ${finalList.findIndex(p => p.id === moved.id) + 1} 位`, 'success');
    }
    /** 点击卡片打开详情（拖动后不触发，避免「拖一下就弹窗」） */
    function openPoolCard(pool) {
      if (_poolDragged) return;
      openSectorDetail(pool);
    }
    /** 恢复为默认顺序（按创建时间倒序） */
    function resetPoolOrder() {
      D.sectorPools.forEach(p => { delete p.order; });
      showToast('已恢复默认顺序（按创建时间倒序）', 'success');
    }

    // ===== 「我的概念选股板块」一键刷新（只刷新当日涨跌） =====
    const sectorPoolsRefreshing = ref(false);
    /**
     * 一键刷新：只刷新各板块成分股的「当日涨跌幅」（顺带更新现价以便重算平均涨跌幅），
     * 不拉取财务、股东户数、历史价等字段——目的就是快速看板块内当天谁在涨。
     * 代码数量多时按 60 只一批，避免单次 URL 过长被源站拒绝。
     */
    async function refreshSectorPoolsDailyChange() {
      const pools = sortedSectorPools.value;
      if (!pools.length) { showToast('暂无概念选股板块', 'error'); return; }
      if (sectorPoolsRefreshing.value) return;
      const codes = [];
      const seen = new Set();
      pools.forEach(p => (p.stocks || []).forEach(s => {
        if (s.code && !seen.has(s.code)) { seen.add(s.code); codes.push(s.code); }
      }));
      if (!codes.length) { showToast('板块内暂无股票', 'error'); return; }
      sectorPoolsRefreshing.value = true;
      showToast(`正在刷新 ${codes.length} 只股票的当日涨跌...`, 'info');
      try {
        const quotes = {};
        const BATCH = 60;
        for (let i = 0; i < codes.length; i += BATCH) {
          const batch = codes.slice(i, i + BATCH);
          try { Object.assign(quotes, (await StockAPI.getQuotes(batch)) || {}); }
          catch (e) { console.warn('批量行情获取失败', i, e); }
        }
        let hit = 0;
        pools.forEach(pool => {
          (pool.stocks || []).forEach(s => {
            const q = quotes[s.code];
            if (!q) return;
            if (q.changePercent != null && !isNaN(q.changePercent)) { s.dailyChange = q.changePercent; hit++; }
            if (q.price != null) s.todayPrice = q.price;
          });
          recomputePoolAvg(pool);
        });
        if (!hit) showToast('未取到行情（可能受网络限制），请稍后重试', 'error');
        else showToast(`已刷新 ${hit} 只股票的当日涨跌（其余字段未改动）`, 'success');
      } finally {
        sectorPoolsRefreshing.value = false;
      }
    }

    // 子版块搜索：在「我的概念选股板块」列表中，按名称关键字过滤已保存板块（空关键词=不筛选）
    const sectorSubKeyword = ref('');
    const filteredSectorPools = computed(() => {
      const kw = sectorSubKeyword.value.trim();
      if (!kw) return sortedSectorPools.value;
      return sortedSectorPools.value.filter(p => String(p.name || '').includes(kw));
    });
    function searchSubSectors() {
      const kw = String(sectorSearch.value || '').trim();
      if (!kw) {
        if (sectorSubKeyword.value) {
          sectorSubKeyword.value = '';
          showToast('已取消子版块筛选', 'info');
        } else {
          showToast('请先输入板块名称关键字', 'error');
        }
        return;
      }
      sectorSubKeyword.value = kw;
      const n = filteredSectorPools.value.length;
      if (n) showToast(`子版块筛选「${kw}」：命中 ${n} 个板块`, 'success');
      else showToast(`未找到名称含「${kw}」的子板块`, 'info');
    }
    function clearSubSectorSearch() {
      sectorSubKeyword.value = '';
      showToast('已取消子版块筛选', 'info');
    }

    // 搜索板块（防抖由模板 @input 触发，这里直接调用）
    async function searchSector() {
      const kw = sectorSearch.value.trim();
      if (!kw) { sectorResults.value = []; return; }
      sectorSearching.value = true;
      sectorLoadError.value = false;
      try {
        // 🔴 batch44：先直接搜（searchSectors 内部已含「新浪全量本地过滤 + 兜底」），
        // 不再「列表为空 → 直接报加载失败 → 根本不搜」这种一刀切。
        sectorResults.value = (await StockAPI.searchSectors(kw)) || [];
        if (sectorResults.value.length) return;
        // 零结果时才检查板块库本身是否为空，以区分「库没加载出来」与「确实没这个词」
        const all = await StockAPI.getAllSectors(false);
        if (!all.length) {
          sectorLoadError.value = true;
          showToast('板块数据加载失败，请检查网络后重试', 'error');
        } else {
          showToast(`未找到「${kw}」相关板块，可尝试「加载全部板块」`, 'info');
        }
      } catch (e) {
        sectorResults.value = [];
        sectorLoadError.value = true;
        showToast('板块加载失败，请重试', 'error');
        console.warn('板块搜索失败', e);
      } finally {
        sectorSearching.value = false;
      }
    }

    // 强制重新加载板块列表（清除缓存）
    async function reloadSectors() {
      StockAPI._sectorCache = null;
      StockAPI._sectorCacheAt = 0;
      await searchSector();
    }

    // 顶部「刷新数据」：清除板块缓存后重新拉取（有搜索词按词刷新，否则加载全部板块）
    async function refreshSectorData() {
      StockAPI._sectorCache = null;
      StockAPI._sectorCacheAt = 0;
      if (sectorSearch.value.trim()) {
        await searchSector();
      } else {
        await loadAllSectors();
      }
    }

    // 加载全部板块（分页更多，用于搜索冷门概念）
    async function loadAllSectors() {
      sectorLoadingAll.value = true;
      sectorLoadError.value = false;
      showToast('正在加载全部板块，可能需要几秒...', 'info');
      try {
        const all = await StockAPI.getAllSectors(true);
        if (!all.length) {
          sectorLoadError.value = true;
          showToast('板块数据加载失败，请稍后重试', 'error');
          return;
        }
        showToast(`已加载 ${all.length} 个板块`, 'success');
        await searchSector();
      } catch (e) {
        sectorLoadError.value = true;
        showToast('全部板块加载失败，请重试', 'error');
        console.warn('加载全部板块失败', e);
      } finally {
        sectorLoadingAll.value = false;
      }
    }

    // 已选概念：主选板块 + 次选概念列表（用于交集筛选）
    const sectorSel = reactive({ main: null, subs: [] });
    const sectorSelIntersecting = ref(false);
    const sectorSelError = ref('');
    // 已选概念总数（主选+次选）
    const sectorSelCount = computed(() => (sectorSel.main ? 1 : 0) + sectorSel.subs.length);

    // 点击搜索结果板块：设为主选；无次选时直接加载成分股弹出勾选弹窗，有次选时引导交集筛选
    async function addSectorFromSearch(item) {
      // 查重：同名板块已存在则提示
      if (D.sectorPools.some(p => p.bk === item.bk)) {
        showToast('该板块已在列表中', 'info');
        return;
      }
      sectorSel.main = { bk: item.bk, name: item.name, type: item.type || '' };
      if (!sectorSel.subs.length) {
        // 无次选：直接打开单板块勾选弹窗
        await openSectorSelPick(sectorSel.main);
      } else {
        showToast(`已设「${item.name}」为主选，点击「开始交集筛选」得到交集`, 'info');
      }
    }

    // 把搜索项加入次选概念列表（查重，最多支持多个）
    function addSubSector(item) {
      if (sectorSel.subs.some(s => s.bk === item.bk)) {
        showToast(`「${item.name}」已在次选概念中`, 'info');
        return;
      }
      sectorSel.subs.push({ bk: item.bk, name: item.name, type: item.type || '' });
      showToast(`已加入次选概念：${item.name}`, 'success');
    }
    function removeSubSector(bk) {
      const i = sectorSel.subs.findIndex(s => s.bk === bk);
      if (i >= 0) sectorSel.subs.splice(i, 1);
    }
    function clearSectorSel() {
      sectorSel.main = null;
      sectorSel.subs = [];
      sectorSelError.value = '';
    }

    // 把一组板块成分股合并并取交集（同时属于所有板块的股票）
    async function _loadIntersectPick(blocks) {
      sectorPick.show = true;
      sectorPick.loading = true;
      sectorPick.stocks = [];
      sectorPick.selected = {};
      sectorPick.bk = '';
      sectorPick.blocks = (blocks || []).map(b => ({ bk: b.bk, name: b.name, type: b.type || '' }));
      sectorPick.filter.industries = [];      // 切换板块时重置行业筛选
      sectorPick.industryDone = false;
      const names = blocks.map(b => b.name).join(' ∩ ');
      sectorPick.name = names;
      sectorPick.type = '交集筛选';
      try {
        // 并行加载各板块成分股（带上板块名，末档「按名兜底」可用）
        const results = await Promise.all(blocks.map(b => StockAPI.getSectorStocks(b.bk, b.name)));
        if (results.some(r => !r.length)) {
          const miss = blocks.filter((b, i) => !(results[i] && results[i].length)).map(b => b.name).join('、');
          showToast(`部分板块未获取到成分股（${miss}）：${StockAPI.lastSectorDiag() || '接口暂不可达'}`, 'error');
          return;
        }
        // 统计每只股票出现的板块数
        const codeCount = {};
        results.forEach(list => {
          list.forEach(s => {
            const c = String(s.code || '');
            if (c) codeCount[c] = (codeCount[c] || 0) + 1;
          });
        });
        const blockCount = blocks.length;
        // 取交集：出现在所有板块中的股票
        const common = [];
        const seen = {};
        results.forEach(list => {
          list.forEach(s => {
            const c = String(s.code || '');
            if (!c || seen[c]) return;
            seen[c] = true;
            if (codeCount[c] === blockCount) common.push(s);
          });
        });
        if (!common.length) {
          showToast(`未找到同时属于以上 ${blockCount} 个概念的股票（交集为空）`, 'error');
          return;
        }
        // 转成标准股票对象，默认全部勾选
        const list = common.map(s => {
          const ns = _newStock(s);
          ns.dailyChange = s.changePercent;
          ns.todayPrice = s.price;
          return ns;
        });
        sectorPick.stocks = list;
        list.forEach(s => { sectorPick.selected[s.code] = true; });
        loadSectorPickIndustries(true);   // 后台补全行业，供行业下拉筛选
        showToast(`交集筛选完成：${list.length} 只股票（同时属于 ${blockCount} 个概念）`, 'success');
      } catch (e) {
        console.warn('交集筛选失败', e);
        showToast('交集筛选失败，请重试', 'error');
      } finally {
        sectorPick.loading = false;
      }
    }

    // 打开某个已选概念的勾选弹窗（单板块）
    async function openSectorSelPick(block) {
      sectorPick.show = true;
      sectorPick.loading = true;
      sectorPick.sector = block;
      sectorPick.name = block.name;
      sectorPick.bk = block.bk;
      sectorPick.type = block.type || '';
      sectorPick.stocks = [];
      sectorPick.selected = {};
      sectorPick.filter.industries = [];      // 切换板块时重置行业筛选
      sectorPick.industryDone = false;
      showToast(`正在获取「${block.name}」成分股...`, 'info');
      try {
        const stocks = await StockAPI.getSectorStocks(block.bk, block.name);
        if (!stocks.length) {
          // batch53：不再只甩一句无信息量的「未获取到该板块成分股」。
          // 多源链路会把「每一档试了什么、结果如何」记在诊断里，直接展示给用户/便于自查。
          if (StockAPI.isVirtualBoard && StockAPI.isVirtualBoard(block.bk)) {
            showToast(`「${block.name}」是交集筛选生成的虚拟板块，没有对应的板块接口；请点「开始交集筛选」重新生成`, 'error');
          } else {
            const diag = StockAPI.lastSectorDiag ? StockAPI.lastSectorDiag() : '';
            showToast(`未取到「${block.name}」的成分股${diag ? '｜' + diag : ''}`, 'error');
          }
          return;
        }
        const list = stocks.map(s => {
          const ns = _newStock(s);
          ns.dailyChange = s.changePercent;
          ns.todayPrice = s.price;
          return ns;
        });
        sectorPick.stocks = list;
        list.forEach(s => { sectorPick.selected[s.code] = true; });
        loadSectorPickIndustries(true);   // 后台补全行业，供行业下拉筛选
        showToast(`已加载 ${list.length} 只成分股，默认全选`, 'success');
      } catch (e) {
        console.warn('成分股获取失败', e);
        showToast('成分股获取失败，请重试', 'error');
      } finally {
        sectorPick.loading = false;
      }
    }

    // 开始交集筛选：主选 + 所有次选概念的成分股取交集
    async function startIntersectFilter() {
      const blocks = [];
      if (sectorSel.main) blocks.push(sectorSel.main);
      sectorSel.subs.forEach(s => blocks.push(s));
      if (blocks.length < 2) {
        showToast('交集筛选需要至少主选 + 1 个次选概念', 'error');
        return;
      }
      sectorSelIntersecting.value = true;
      sectorSelError.value = '';
      try {
        await _loadIntersectPick(blocks);
      } catch (e) {
        sectorSelError.value = '交集筛选失败，请稍后重试';
        console.warn('交集筛选异常', e);
      } finally {
        sectorSelIntersecting.value = false;
      }
    }

    // 全选 / 全不选
    function toggleSelectAllSector() {
      const stocks = visibleSectorPickStocks.value;
      if (!stocks.length) return;
      const allSel = stocks.every(s => sectorPick.selected[s.code]);
      stocks.forEach(s => { sectorPick.selected[s.code] = !allSel; });
    }
    // 判断股票是否被某筛选规则排除
    function sectorPickFiltered(s) {
      // 代码可能带 sh/sz/bj 前缀，统一取纯数字后再匹配板块规则
      const code = String(pureCode(s.code) || '');
      const name = String(s.name || '');
      const f = sectorPick.filter;
      if (f.no301 && /^30[01]/.test(code)) return true;      // 创业板（300/301）
      if (f.no688 && /^688/.test(code)) return true;          // 科创板
      if (f.noBj && /^(4|8|92)/.test(code)) return true;      // 北交所（4/8/92开头）
      if (f.noST && /ST/i.test(name)) return true;            // ST/*ST
      if (f.industries && f.industries.length && !f.industries.includes(s.industry || '未知')) return true; // 行业多选筛选
      return false;
    }
    /** 当前成分股涉及的全部行业（去重、中文排序），用于下拉选项 */
    const sectorPickIndustries = computed(() => {
      const set = new Set();
      sectorPick.stocks.forEach(s => set.add(s.industry || '未知'));
      return [...set].sort((a, b) => String(a).localeCompare(String(b), 'zh-CN'));
    });
    /** 已获取到真实行业（非「未知」）的股票数量 */
    const sectorPickIndustryLoaded = computed(() => {
      return sectorPick.stocks.filter(s => s.industry).length;
    });
    /** 异步补全缺失的行业字段（best-effort，不阻塞弹窗交互） */
    async function loadSectorPickIndustries(force) {
      if (sectorPick.industryLoading) return;
      const missing = sectorPick.stocks.filter(s => !s.industry && s.code);
      if (!missing.length) { sectorPick.industryDone = true; return; }
      if (!force && sectorPick.industryDone) return;
      sectorPick.industryLoading = true;
      try {
        // 🔴 batch51：先走**批量**接口（东财报表支持 SECUCODE in，实测 200 只 / 166ms）。
        //   旧实现逐只调 getIndustry + getMainBusiness：一个 719 只成分股的板块（如「新能源车」）
        //   要发 ~1400 次请求（CONC=4 串行 180 批），既慢又会把免费接口打爆 —— 这是万级用户下的隐患。
        //   批量后同一板块只需个位数请求。
        const codes = missing.map(s => s.code);
        try {
          const indMap = await StockAPI.getIndustriesBatch(codes);
          if (indMap && indMap.size) missing.forEach(s => { const v = indMap.get(s.code); if (v) s.industry = v; });
        } catch (e) { /* 批量失败 → 落到下面的逐只兜底 */ }
        // 逐只兜底：只处理批量仍没拿到的（正常情况下为空）
        const stillNoInd = missing.filter(s => !s.industry);
        if (stillNoInd.length) {
          const CONC = 4;   // 低并发，避免触发接口限流
          for (let i = 0; i < stillNoInd.length; i += CONC) {
            const batch = stillNoInd.slice(i, i + CONC);
            await Promise.all(batch.map(async s => {
              try {
                const ind = await StockAPI.getIndustry(s.code);
                if (ind) s.industry = ind;
              } catch (e) { /* 单只失败忽略 */ }
            }));
          }
        }
        // 主营构成（字段表「主业与主要产品」列）同样走批量补全
        const noBiz = missing.filter(s => !s.mainBusiness && s.code);
        if (noBiz.length) {
          try {
            const mbMap = await StockAPI.getMainBusinessBatch(noBiz.map(s => s.code));
            if (mbMap && mbMap.size) noBiz.forEach(s => { const v = mbMap.get(s.code); if (v) s.mainBusiness = v; });
          } catch (e) { /* 批量失败：该列显示为空，不影响勾选与保存 */ }
        }
        sectorPick.industryDone = true;
      } finally {
        sectorPick.industryLoading = false;
      }
    }
    // 过滤后可见的成分股列表
    const visibleSectorPickStocks = computed(() => {
      return sectorPick.stocks.filter(s => !sectorPickFiltered(s));
    });
    /**
     * 弹窗「空列表」时的提示文案（batch53）。
     * 区分三种完全不同的原因，不再笼统甩「未获取到该板块成分股，请重试」：
     *   ① 交集筛选虚拟板块 —— 本来就没有接口，应引导重算交集；
     *   ② 筛选条件把股票全隐藏了 —— 应提示清空筛选，而不是让用户以为接口坏了；
     *   ③ 真的没取到 —— 引导重试。
     */
    const sectorPickEmptyHint = computed(() => {
      if (sectorPick.stocks.length && !visibleSectorPickStocks.value.length) {
        return '成分股已取到，但被当前筛选条件全部隐藏了，请清空筛选（去除301/688/北交所/ST 与行业下拉）后查看';
      }
      if (StockAPI.isVirtualBoard && StockAPI.isVirtualBoard(sectorPick.bk)) {
        return '该板块是「交集筛选」生成的虚拟板块，没有对应的板块接口；请关闭后用「开始交集筛选」重新生成';
      }
      return '未获取到该板块成分股';
    });
    /** 成分股行涨跌幅：优先 dailyChange，兼容旧字段 changePercent */
    function pickChg(s) {
      if (!s) return null;
      const v = s.dailyChange != null ? s.dailyChange : s.changePercent;
      return (v == null || isNaN(v)) ? null : +v;
    }
    /**
     * 成分股勾选弹窗：按「产品业务」计算每只成分股的相关度（命中主营构成段营收占比之和）
     * 与主营业务，并补全 现价 / 涨跌幅 / 总市值 —— 口径与选股（筛选）板块完全一致。
     */
    async function computeSectorPickRelevance() {
      const rows = sectorPick.stocks || [];
      if (!rows.length) { showToast('当前没有成分股可计算', 'error'); return; }
      if (!bizKeywords(sectorPick.filter.biz).length) { showToast('请先输入用于计算相关度的产品业务', 'error'); return; }
      if (sectorPick.bizLoading) return;
      sectorPick.bizLoading = true;
      showToast('正在按主营构成计算相关度…', 'info');
      try {
        const r = await applyBizRelevance(rows, sectorPick.filter.biz, (done, total) => {
          if (done % 10 === 0 || done === total) showToast(`正在补全主营构成 ${done}/${total}…`, 'info');
        });
        if (!r.ok) { showToast(r.error, 'error'); return; }
        showToast(`相关度已更新：${r.total} 只中命中 ${r.hit} 只`, 'success');
      } catch (e) {
        console.warn('成分股相关度计算失败', e);
        showToast('计算相关度失败：' + (e && e.message ? e.message : e), 'error');
      } finally {
        sectorPick.bizLoading = false;
      }
    }
    // 已勾选数量（基于过滤后可见股票）
    const sectorPickCount = computed(() => {
      return visibleSectorPickStocks.value.filter(s => sectorPick.selected[s.code]).length;
    });

    // 勾选弹窗表格排序：相关度（升/降序切换，未命中相关度的排末尾）
    const SORT_KEYS = { relevance: s => (s.relevance == null ? null : +s.relevance) };
    function toggleSectorPickSort(key) {
      if (sectorPick.sortKey !== key) { sectorPick.sortKey = key; sectorPick.sortDir = 'desc'; }
      else if (sectorPick.sortDir === 'desc') { sectorPick.sortDir = 'asc'; }
      else if (sectorPick.sortDir === 'asc') { sectorPick.sortKey = ''; sectorPick.sortDir = ''; }
      else { sectorPick.sortDir = 'desc'; }
    }
    function sectorPickSortIcon(key) {
      if (sectorPick.sortKey !== key) return '↕️';
      return sectorPick.sortDir === 'desc' ? '⬇️' : '⬆️';
    }
    const sortedSectorPickStocks = computed(() => {
      const list = visibleSectorPickStocks.value;
      if (!sectorPick.sortKey || !SORT_KEYS[sectorPick.sortKey]) return list;
      // 无相关度视为「最小」（−∞），升序时排最前、降序时排最后，两种方向都符合直觉
      const getv = (s) => { const v = SORT_KEYS[sectorPick.sortKey](s); return (v == null) ? -Infinity : v; };
      const dir = sectorPick.sortDir === 'asc' ? 1 : -1;
      return [...list].sort((a, b) => (getv(a) - getv(b)) * dir);
    });

    // 确认保存勾选的股票到概念选股板块
    function confirmSectorPick() {
      const selected = visibleSectorPickStocks.value.filter(s => sectorPick.selected[s.code]);
      if (!selected.length) { showToast('请至少勾选一只股票', 'error'); return; }
      // 交集筛选场景 bk 为空，生成唯一标识，避免详情刷新时误调用真实板块接口
      const bk = sectorPick.bk || ('INTERSECT_' + Date.now());
      const sector = {
        name: sectorPick.name,
        bk: bk,
        type: sectorPick.type,
        date: Store.today(),
        stocks: selected
      };
      // batch53：交集板块必须带上「源板块」一起保存。
      // 否则虚拟码 INTERSECT_* 永远查不到接口，一旦成分股为空（换设备同步 / 误删）
      // 用户就只能反复看到「未获取到该板块成分股」而无法自愈。
      if (!sectorPick.bk && sectorPick.blocks && sectorPick.blocks.length >= 2) {
        sector.intersectBlocks = sectorPick.blocks.map(b => ({ bk: b.bk, name: b.name, type: b.type || '' }));
      }
      Store.addSectorPool(sector);
      recomputePoolAvg(sector);
      sectorPick.show = false;
      sectorPick.filter = { no301: false, no688: false, noBj: false, noST: false, industries: [], biz: '' };
      sectorResults.value = [];
      sectorSearch.value = '';
      showToast(`已保存板块「${sectorPick.name}」共 ${selected.length} 只股票`, 'success');
    }

    // 拉取某板块全部成分股并填充
    async function loadSectorStocks(sector) {
      sectorLoading.value = true;
      try {
        // batch53：交集板块（bk 形如 INTERSECT_*）没有公开接口，必须用**源板块重算交集**，
        //   否则拿虚拟码去查必然返回 0 → 用户只看到「未获取到该板块成分股」，且无法自愈。
        if (StockAPI.isVirtualBoard && StockAPI.isVirtualBoard(sector.bk)) {
          const blocks = (sector.intersectBlocks || []).filter(b => b && b.bk);
          if (blocks.length < 2) {
            showToast('该板块是交集筛选结果，缺少源板块信息，无法自动重建；请重新执行「开始交集筛选」', 'error');
            return;
          }
          const lists = await Promise.all(blocks.map(b => StockAPI.getSectorStocks(b.bk, b.name)));
          const codeCount = {};
          lists.forEach(list => (list || []).forEach(s => {
            const c = String(s.code || ''); if (c) codeCount[c] = (codeCount[c] || 0) + 1;
          }));
          const base = lists.find(l => l && l.length) || [];
          const common = base.filter(s => codeCount[String(s.code || '')] === blocks.length);
          if (!common.length) { showToast('重算交集为空（源板块构成可能已变化）', 'error'); return; }
          const list = common.map(s => {
            const ns = _newStock(s);
            ns.dailyChange = s.changePercent;
            ns.todayPrice = s.price;
            return ns;
          });
          sector.stocks = list;
          recomputePoolAvg(sector);
          showToast(`已按源板块重算交集：${list.length} 只成分股（${blocks.map(b => b.name).join(' ∩ ')}）`, 'success');
          return;
        }
        const stocks = await StockAPI.getSectorStocks(sector.bk, sector.name);
        if (!stocks.length) {
          const diag = StockAPI.lastSectorDiag ? StockAPI.lastSectorDiag() : '';
          showToast(`未取到「${sector.name}」的成分股${diag ? '｜' + diag : ''}`, 'error');
          return;
        }
        // 转成股票池标准股票对象
        const list = stocks.map(s => {
          const ns = _newStock(s);
          ns.dailyChange = s.changePercent;
          ns.todayPrice = s.price;
          return ns;
        });
        sector.stocks = list;
        recomputePoolAvg(sector);
        showToast(`已加载 ${list.length} 只成分股`, 'success');
      } catch (e) {
        console.warn('成分股获取失败', e);
        showToast('成分股获取失败，请重试', 'error');
      } finally {
        sectorLoading.value = false;
      }
    }

    // 刷新板块成分股的行情与财务数据
    async function refreshSectorDetail(sector) {
      // 若尚未获取到成分股，先重新拉取
      if (!sector.stocks || !sector.stocks.length) {
        await loadSectorStocks(sector);
        return;
      }
      await refreshPoolDetail(sector);
    }

    // 详情弹窗打开
    function openSectorDetail(sector) {
      sectorDetail.data = sector;
      sectorDetail.nameEdit = false;
      sectorDetail.nameDraft = sector.name || '';
      sectorDetail.show = true;
      // batch25：切换板块详情时清空「尾盘选股法」的上次结果与标红标记，避免残留到新板块
      if (typeof clearSectorTailBuy === 'function') clearSectorTailBuy();
      // 打开新板块时重置详情内筛选区间（已固定则保留）
      if (!sectorFilter.locked) resetSectorFilter();
      // 20261011q：应要求关闭「打开子版块即自动刷新/补全数据」——
      // 历史价（今年高价/距高价/今年低价/距低价/年涨跌/924涨跌）若尚未补全，
      // 不再自动发请求补全，改由用户手动点详情里的「🔄 刷新行情」。
      // 仅在确实需要补全时给一句非网络提示，引导用户手动刷新，不再触发任何自动请求。
      if (sector.stocks && sector.stocks.length) {
        const needHist = sector.stocks.some(s =>
          s.yearStartPrice == null || s.yearHighPrice == null || s.price924 == null);
        if (needHist) {
          showToast('该板块历史价字段尚未补全，需要时点「🔄 刷新行情」', 'info');
        }
      }
    }
    function startEditSectorName() {
      sectorDetail.nameDraft = sectorDetail.data.name || '';
      sectorDetail.nameEdit = true;
    }
    function saveSectorName() {
      sectorDetail.data.name = (sectorDetail.nameDraft || '').trim();
      sectorDetail.nameEdit = false;
      showToast('板块名称已更新', 'success');
    }
    function deleteSectorPool(id) {
      if (!confirm('确认删除该概念选股板块？')) return;
      Store.deleteSectorPool(id);
      showToast('已删除', 'success');
    }
    // 一键复制板块内全部股票代码+名称，格式：300369 绿盟科技 002912 中新赛克
    function copyPoolStocks(pool) {
      if (!pool || !Array.isArray(pool.stocks) || !pool.stocks.length) {
        showToast('该板块暂无股票', 'error');
        return;
      }
      const pure = (c) => (StockAPI && StockAPI.pureCode) ? StockAPI.pureCode(c) : (c || '');
      const text = pool.stocks
        .map(s => (pure(s.code) + ' ' + (s.name || '')).trim())
        .join(' ');
      copyText(text, `已复制「${pool.name || '板块'}」全部 ${pool.stocks.length} 只股票代码`);
    }

    /** 取板块详情某列的排序值（含计算字段） */
    function sectorVal(s, key) {
      return poolVal(s, key);
    }
    const sortedSectorDetailStocks = computed(() => {
      const list = [...filteredSectorDetailStocks.value];
      const k = sectorDetailSort.key;
      const dir = sectorDetailSort.dir === 'asc' ? 1 : -1;
      if (k === '__idx') {
        const pos = new Map(list.map((s, i) => [s, i]));
        list.sort((a, b) => (pos.get(a) - pos.get(b)) * dir);
      } else {
        list.sort((a, b) => compareForSort(a, b, k) * dir);
      }
      return list;
    });
    /**
     * 板块详情内的独立筛选状态（字段与筛选板块的 filterPanel 一致，
     * 但不含「板块筛选」选择器——详情页本身已锁定在某个板块）。
     */
    const sectorFilter = reactive({
      locked: false,
      pbMin: null, pbMax: null,
      pkMin: null, pkMax: null,
      prMin: null, prMax: null,
      q24Min: null, q24Max: null,
      q24kMin: null, q24kMax: null,
      posMin: null, posMax: null,
      autoCalc: { key: 'valuation', op1: 'gt', num1: null, conn: 'and', op2: 'lt', num2: null },  // 自动计算筛选（原「比值筛选」升级）
      industry: '',
      industries: []   // 行业多选勾选（与单选 industry 二选一，勾选优先）
    });
    /** 当前板块详情成分股涉及的全部行业（去重、中文排序），供行业下拉筛选 */
    const sectorDetailIndustries = computed(() => {
      const set = new Set();
      (sectorDetail.data.stocks || []).forEach(s => set.add(s.industry || '未知'));
      return [...set].sort((a, b) => String(a).localeCompare(String(b), 'zh-CN'));
    });
    function resetSectorFilter() {
      if (sectorFilter.locked) {
        showToast('板块详情筛选区间已固定，请先取消固定再重置', 'error');
        return;
      }
      sectorFilter.pbMin = null; sectorFilter.pbMax = null;
      sectorFilter.pkMin = null; sectorFilter.pkMax = null;
      sectorFilter.prMin = null; sectorFilter.prMax = null;
      sectorFilter.q24Min = null; sectorFilter.q24Max = null;
      sectorFilter.q24kMin = null; sectorFilter.q24kMax = null;
      sectorFilter.posMin = null; sectorFilter.posMax = null;
      sectorFilter.autoCalc = { key: 'valuation', op1: 'gt', num1: null, conn: 'and', op2: 'lt', num2: null }; sectorFilter.industry = ''; sectorFilter.industries = [];
      sectorFilter.bizKeyword = '';
    }
    function toggleSectorFilterLock() {
      sectorFilter.locked = !sectorFilter.locked;
      showToast(sectorFilter.locked ? '已固定板块详情筛选区间，切换板块/重置将保留' : '已取消固定板块详情筛选区间',
        sectorFilter.locked ? 'success' : 'info');
    }
    /**
     * 板块详情：按筛选栏里的「产品业务」计算每只成分股的相关度（营收占比之和）与主营业务。
     * 计算前会补全行情（现价/涨跌幅/总市值）与主营构成，口径与「筛选板块 → 刷新行情」一致。
     */
    async function computeSectorDetailRelevance() {
      const stocks = (sectorDetail.data && sectorDetail.data.stocks) || [];
      if (!stocks.length) { showToast('当前板块还没有成分股', 'error'); return; }
      if (!bizKeywords(sectorFilter.bizKeyword).length) { showToast('请先输入用于计算相关度的产品业务', 'error'); return; }
      if (sectorFilter.bizLoading) return;
      sectorFilter.bizLoading = true;
      showToast('正在按主营构成计算相关度…', 'info');
      try {
        const r = await applyBizRelevance(stocks, sectorFilter.bizKeyword, (done, total) => {
          if (done % 10 === 0 || done === total) showToast(`正在补全主营构成 ${done}/${total}…`, 'info');
        });
        if (!r.ok) { showToast(r.error, 'error'); return; }
        const sector = D.sectorPools.find(p => p.id === (sectorDetail.data && sectorDetail.data.id));
        if (sector) recomputePoolAvg(sector);
        Store.saveNow();
        showToast(`相关度已更新：${r.total} 只中命中 ${r.hit} 只（按相关度可点表头排序）`, 'success');
      } catch (e) {
        console.warn('计算相关度失败', e);
        showToast('计算相关度失败：' + (e && e.message ? e.message : e), 'error');
      } finally {
        sectorFilter.bizLoading = false;
      }
    }
    /** 板块详情内按筛选条件过滤后的成分股 */
    const filteredSectorDetailStocks = computed(() => {
      return (sectorDetail.data.stocks || []).filter(s => passFilter(s, sectorFilter));
    });
    function sortSectorDetailBy(key) {
      if (sectorDetailSort.key === key) {
        sectorDetailSort.dir = sectorDetailSort.dir === 'asc' ? 'desc' : 'asc';
      } else {
        sectorDetailSort.key = key;
        sectorDetailSort.dir = 'desc';
      }
    }
    function sectorSortIcon(key) {
      if (sectorDetailSort.key !== key) return '⇅';
      return sectorDetailSort.dir === 'asc' ? '↑' : '↓';
    }
    // 板块详情内删除个股（复用股票池删除逻辑）
    function removeSectorStock(code) {
      const sec = sectorDetail.data;
      const idx = (sec.stocks || []).findIndex(s => s.code === code);
      if (idx === -1) return;
      const name = sec.stocks[idx].name || code;
      if (!confirm(`确认从板块中删除「${name}」？`)) return;
      sec.stocks.splice(idx, 1);
      recomputePoolAvg(sec);
      showToast('已删除', 'success');
    }

    // ============================================================
    //  个股搜索添加（三处入口共用同一套逻辑）
    //    · sector：点击「我的概念选股板块」卡片 → 板块详情弹窗「字段含义」左侧
    //    · hot   ：热门板块页「当日股票明细」工具栏「字段含义」左侧
    //    · filter：筛选板块页工具栏「字段含义」左侧
    //  支持：直接输代码（600519 / sh600519）、输入名称联想搜索后点击添加、
    //        多只用逗号/分号/换行分隔；自动去重、自动补名称与当日行情。
    // ============================================================
    const MAX_SUGGESTED_STOCKS = 30;   // 单个板块建议上限（服务器资源有限）
    const quickAdd = reactive({
      sector: { text: '', loading: false, suggestions: [], open: false, timer: null },
      hot: { text: '', loading: false, suggestions: [], open: false, timer: null },
      filter: { text: '', loading: false, suggestions: [], open: false, timer: null }
    });

    /** 该入口当前要往哪个列表里加股票（热门明细与筛选板块都作用于「当前选中的来源」） */
    function quickAddTarget(scope) {
      if (scope === 'sector') return sectorDetail.data.stocks || [];
      const id = filterPanel.poolId;
      // 没选任何来源（例如刚进热门板块页、还没点板块）时返回 null，
      // 由调用方提示「请先选择板块」——否则会把股票加进一个当前不显示的列表里，用户以为没反应。
      if (!id) return null;
      if (id === 'hot') return hotFilterStocks.value || [];
      if (id.startsWith('s-')) {
        const sp = (D.sectorPools || []).find(p => 's-' + p.id === id);
        return sp ? (sp.stocks || []) : null;
      }
      if (id.startsWith('p-')) {
        const pp = (D.stockPools || []).find(p => 'p-' + p.id === id);
        return pp ? (pp.stocks || []) : null;
      }
      return null;
    }
    /** 该入口对应的「板块对象」（用于重算平均涨跌幅；热门板块成分股列表无归属对象，返回 null） */
    function quickAddTargetPool(scope) {
      if (scope === 'sector') return sectorDetail.data;
      const id = filterPanel.poolId;
      if (!id || id === 'hot') return null;
      if (id.startsWith('s-')) return (D.sectorPools || []).find(p => 's-' + p.id === id) || null;
      if (id.startsWith('p-')) return (D.stockPools || []).find(p => 'p-' + p.id === id) || null;
      return null;
    }
    /** 输入变化：代码直接留白，名称走腾讯联想（用户主动操作，不受「暂停刷新」影响） */
    function quickAddSearch(scope) {
      const st = quickAdd[scope];
      clearTimeout(st.timer);
      const kw = String(st.text || '').trim();
      if (!kw || /^(sh|sz|bj)?\d{4,8}$/i.test(kw)) {
        st.suggestions = []; st.open = false; return;
      }
      st.timer = setTimeout(async () => {
        try {
          const hints = await StockAPI.searchStocks(kw);
          st.suggestions = (hints || []).slice(0, 6);
        } catch (e) {
          st.suggestions = [];
        }
        st.open = st.suggestions.length > 0;
      }, 260);
    }
    function quickAddBlur(scope) {
      const st = quickAdd[scope];
      setTimeout(() => { st.open = false; }, 260);
    }
    /** 点击联想项 → 直接加入 */
    function quickAddPick(scope, item) {
      const st = quickAdd[scope];
      if (!item) return;
      st.open = false;
      st.text = '';
      quickAddCommit(scope, [{ code: item.code, name: item.name }]);
    }
    /** 真正写入列表（去重 + 补行情 + 重算平均涨跌幅） */
    async function quickAddCommit(scope, parsed) {
      const st = quickAdd[scope];
      const target = quickAddTarget(scope);
      if (!target) { showToast('请先选择板块（或先点击一个热门板块）再添加个股', 'error'); return; }
      const existing = new Set(target.map(s => s.code));
      const news = [];
      for (const p of (parsed || [])) {
        if (!p || !p.code || existing.has(p.code)) continue;
        news.push(_newStock({ code: p.code, name: p.name || '' }));
        existing.add(p.code);
      }
      if (!news.length) { showToast('未识别到新股票（输入为空或已在列表中）', 'info'); return; }
      st.loading = true;
      try {
        const quotes = await StockAPI.getQuotes(news.map(s => s.code));
        news.forEach(s => {
          const q = quotes[s.code];
          if (!q) return;
          s.name = s.name || q.name || '';
          if (q.changePercent != null) s.dailyChange = q.changePercent;
          if (q.amplitude != null) s.amplitude = q.amplitude;
          if (q.turnover != null) s.turnover = q.turnover;
          if (q.price != null) s.todayPrice = q.price;
          if (q.totalMarketCap) s.totalMarketCap = q.totalMarketCap;
        });
      } catch (e) {
        console.warn('添加个股时行情获取失败', e);
      }
      target.push(...news);
      const pool = quickAddTargetPool(scope);
      if (pool) recomputePoolAvg(pool);
      st.text = ''; st.suggestions = []; st.open = false;
      st.loading = false;
      if (target.length > MAX_SUGGESTED_STOCKS) {
        showToast(`已添加 ${news.length} 只；该板块现有 ${target.length} 只，建议不超过 ${MAX_SUGGESTED_STOCKS} 只（服务器资源有限）`, 'info');
      } else {
        showToast(`已添加 ${news.length} 只股票`, 'success');
      }
    }
    /** 回车 / 点「＋ 添加」：解析输入，名称走联想接口解析成代码后再写入 */
    async function quickAddSubmit(scope) {
      const st = quickAdd[scope];
      const txt = String(st.text || '').trim();
      if (!txt) { showToast('请输入股票代码或名称', 'error'); return; }
      if (!quickAddTarget(scope)) { showToast('请先选择板块（或先点击一个热门板块）再添加个股', 'error'); return; }
      const parsed = StockAPI.parseStockInput(txt);
      if (!parsed.length) { showToast('未识别到有效股票', 'error'); return; }
      const needResolve = parsed.filter(p => !p.code);
      if (needResolve.length) {
        showToast(`正在按名称匹配「${needResolve.map(p => p.name).join('、')}」...`, 'info');
        // 复用统一的名称反查：本机字典 → 全A名单 → 联网联想，比逐只串行快得多
        const failed = await StockAPI.resolveStockNames(parsed);
        const good = parsed.filter(p => p.code);
        if (!good.length) {
          showToast(`未找到股票「${needResolve.map(p => p.name).join('、')}」，请检查名称或直接输入代码`, 'error');
          return;
        }
        if (failed.length) showToast(`部分名称未识别：${failed.map(p => p.name).join('、')}`, 'error');
        await quickAddCommit(scope, good);
        return;
      }
      await quickAddCommit(scope, parsed);
    }

    // ============================================================
    //  页面3：热门板块
    // ============================================================
    const hotDate = ref(Store.today());
    const hotLoading = ref(false);
    const hotBoards = ref([]);
    const hotStocks = ref([]);
    // 20261108d：连板股票分「10日内 / 连板」两种口径，Tab 互斥切换（沿用影响力事件按钮样式）
    //  'days10' = 近 10 个交易日「涨停板数量」从大到小排序（20261109h：允许断板，只按涨停天数排名；
    //             次数相同再看连板数 → 当日涨幅 → 代码，取前 25）
    // 20261108f：'streak' 改为只显示「最新交易日仍涨停 = 未断板」的真实连续涨停股，
    //   断板股连板数归零并剔除；按实际连板数从大到小，最多 50 只。
    // 20261117c：热榜合并板块（同花顺热度榜 / 东方财富人气榜）Tab 切换
    const hotRankTab = ref('ths');
    function setHotRankTab(k) {
      hotRankTab.value = (k === 'em') ? 'em' : 'ths';
      if (D) D.hotRankTab = hotRankTab.value;   // Store autosave 自动落盘 + Gist 同步
    }

    const lianbanTab = ref('days10');
    function setLianbanTab(k) {
      lianbanTab.value = (k === 'streak') ? 'streak' : 'days10';
      if (D) D.lianbanTab = lianbanTab.value;   // Store autosave 自动落盘 + Gist 同步
    }
    const LIANBAN_MAX = 50;
    const lianbanStocks = computed(() => {
      const list = hotStocks.value || [];
      if (lianbanTab.value !== 'streak') {
        // 20261109h：「10日内」= A股近 10 个交易日涨停板数量从大到小（可断板）。
        // 服务端已按自算涨停天数排序，这里再兜底排一次（兼容 Gist/本地旧缓存里未排序的数据）。
        const num = (v) => Number(v) || 0;
        return list
          .slice()
          .sort((a, b) =>
            (num(b.ztCount) - num(a.ztCount)) ||
            (num(b.boardCount) - num(a.boardCount)) ||
            (num(b.change) - num(a.change)) ||
            String(a.code || '').localeCompare(String(b.code || '')))
          .slice(0, 25);
      }
      // 兼容旧缓存 / Gist 同步回来的老数据（无 isContinuous 字段）：回退到旧的 boardCount>=2 过滤，
      // 避免升级后存量用户看到空白列表；新数据一律按「未断板」严格筛选。
      const hasNew = list.some(s => typeof s.isContinuous === 'boolean');
      const boardOf = (s) => Number(hasNew ? (s.streakCount || s.boardCount) : s.boardCount) || 0;
      return list
        .filter(s => (!hasNew || s.isContinuous === true) && boardOf(s) >= 2)
        .slice()
        .sort((a, b) =>
          (boardOf(b) - boardOf(a)) ||                       // 实际连板数从大到小
          ((Number(b.ztCount) || 0) - (Number(a.ztCount) || 0)) ||
          ((Number(b.change) || 0) - (Number(a.change) || 0)) ||
          String(a.code || '').localeCompare(String(b.code || '')))
        .slice(0, LIANBAN_MAX);                             // 不超过 50 只
    });
    const newListedStocks = ref([]);
    const preMarketBoards = ref([]);
    const amplitudeBoards = ref([]);
    const ampLoading = ref(false);
    const hotPanelsHidden = ref(false);
    const financePushHidden = ref(false);
    const hotSort = reactive({ key: 'dailyChange', dir: 'desc' });
    // 全球信息页：火热话题（11 个金融软件热门消息）+ 格隆汇每日快讯分类统计
    const hotTopicsSources = ref([]);
    const hotTopicsMerged = ref([]);
    const hotTopicsLoading = ref(false);
    const hotTopicsUpdated = ref('');

    // ===== 格隆汇每日快讯（「全球信息」页右栏：13 分类统计 + 日期 + 关键词搜索）=====
    const briefDates = ref([]);        // 有快讯数据的日期（来自仓库 index.json 的 briefsDates）
    const briefDate = ref('');         // 当前查看日期
    const briefItems = ref([]);        // 当日全部快讯
    // 闭市周期刷新（日期字段右侧的独立按钮）：
    // 窗口 = [最近一个已过去的 15:00, 现在]，即按股票收盘时刻切分，而不是按自然日。
    const briefWindowItems = ref([]);  // 窗口内的快讯（跨天合并、按时间倒序）
    const briefWindow = reactive({ on: false, start: '', end: '' });
    /* batch16：可编辑的统计时间窗口（三板块统一口径，默认「昨天 15:00 → 现在」）。
     * 以前闭市周期是写死计算的，用户没法改；现在起止都能改，改完点刷新即时重算。 */
    const briefWinStart = ref('');
    const briefWinEnd = ref('');
    // batch73：「上次」对比周期（「昨」排名窗口）—— 仅新闻追踪页每日快讯使用；默认=上次闭市前一交易日→上次闭市
    const briefPrevWinStart = ref('');
    const briefPrevWinEnd = ref('');
    function ht_() { return (typeof HotTopics !== 'undefined') ? HotTopics : null; }
    function resetBriefWin() {
      const HT = ht_();
      if (!HT || !HT.defaultWindowStart) return;
      briefWinStart.value = HT.toLocalInputValue(HT.defaultWindowStart());
      briefWinEnd.value = HT.toLocalInputValue(HT.defaultWindowEnd());
      // batch73：重置时同步把「上次」对比周期恢复为默认（上次闭市前一交易日→上次闭市）
      if (HT.defaultPrevSessionWindow) {
        const pw = HT.defaultPrevSessionWindow();
        briefPrevWinStart.value = HT.toLocalInputValue(pw.start);
        briefPrevWinEnd.value = HT.toLocalInputValue(pw.end);
      }
    }
    resetBriefWin();
    // ===== 20261110a：每日快讯「今天 / 昨天 / 前天」快捷窗口（15:00 收盘换日口径） =====
    // 每天收盘以后，默认窗口即「今天」（新闻统计开始时间 = 上次闭市 15:00）。
    // 「昨天」= 上一个默认的新闻统计开始时间（默认窗口整体前移 1 个交易日）；
    // 「前天」= 上上一个默认的新闻统计开始时间（前移 2 个交易日，跳过周末）。
    // 点击后把起止时间框（及「上次」对比周期）自动填充为对应默认值，仍可在框内手动改。
    const briefWinDay = ref(0);        // 每日快讯面板的快捷口径：0=今天 1=昨天 2=前天；手动改框后变 -1（无高亮）
    /* 20261111i：红框（火热话题标题栏）里的「今天/昨天/前天」独立记录自己的高亮状态，
     * 不再借用每日快讯面板的 briefWinDay；同时把红框内时间框作为该组按钮的直接作用目标。 */
    const htWinDay = ref(0);
    // 20261125b：「上/下」盘中时段快捷口径（与「今天/昨天/前天」互斥）：''=无  'am'=上午9:25-11:30  'pm'=下午11:30-15:00
    const briefSession = ref('');
    const htSession = ref('');
    const dayPresetFlash = ref(false);   // 点击后红框内时间框短暂高亮，直观看到「已应用到本栏时间框」
    let _dayPresetFlashTimer = null;
    function briefShiftedDefaults(k) {
      const HT = ht_();
      if (!HT || !HT.defaultWindowStart || !HT.defaultWindowEnd || !HT.shiftTradingDay) return null;
      const H = HT.WIN_CUTOFF_HOUR;
      if (H == null) return null;
      const atClose = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), H, 0, 0, 0);
      const dayShift = (d, n) => HT.shiftTradingDay(new Date(d.getFullYear(), d.getMonth(), d.getDate()), n);
      const start0 = HT.defaultWindowStart();   // 「今天」窗口起点（上次闭市 15:00）
      const end0 = HT.defaultWindowEnd();       // 「今天」窗口终点（本次闭市 15:00）
      return {
        start: atClose(dayShift(start0, -k)),
        end: atClose(dayShift(end0, -k)),
        // 「上次」对比周期同步推导 = 当前窗口紧邻的前一周期：[前移 k+1 的起点, 前移 k 的起点]
        prevStart: atClose(dayShift(start0, -(k + 1))),
        prevEnd: atClose(dayShift(start0, -k))
      };
    }
    /* 20261124b：「今天/昨天/前天」窗口计算与写入彻底左右解耦：
     *   · 左栏红框按钮 → 只写 dailyWin* / analysisWin*，只高亮 htWinDay；
     *   · 右栏快讯按钮 → 只写 briefWin* / briefPrevWin*，只高亮 briefWinDay；
     *   · 两侧共用同一套隔夜窗口算法 overnightShiftedDefaults(k)，但互不写入对方状态、互不触发对方刷新；
     *   · 手动改某一侧时间框只取消该侧高亮。 */
    /**
     * 20261124b：A股交易日历，依据上海证券交易所《2026年休市安排》（2025-12-22 公告）。
     * 法定休市区间（周末由 getDay 判定）：元旦 01-01~01-03 / 春节 02-15~02-23 / 清明 04-04~04-06
     *   / 劳动节 05-01~05-05 / 端午 06-19~06-21 / 中秋 09-25~09-27 / 国庆 10-01~10-07
     * 来源：https://www.sse.com.cn/disclosure/dealinstruc/closed
     */
    const CN_MARKET_HOLIDAYS_2026 = [
      ['2026-01-01', '2026-01-03'], ['2026-02-15', '2026-02-23'],
      ['2026-04-04', '2026-04-06'], ['2026-05-01', '2026-05-05'],
      ['2026-06-19', '2026-06-21'], ['2026-09-25', '2026-09-27'],
      ['2026-10-01', '2026-10-07']
    ];
    function isTradingDayCN(d) {
      if (!d) return false;
      const day = d.getDay();
      if (day === 0 || day === 6) return false;                     // 周末休市
      if (d.getFullYear() === 2026) {
        const p = n => (n < 10 ? '0' : '') + n;
        const key = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
        for (const h of CN_MARKET_HOLIDAYS_2026) if (key >= h[0] && key <= h[1]) return false;
      }
      return true;
    }
    /** 按 A股开市安排平移 n 个交易日；n=0 且当天休市时向前取最近交易日。 */
    function shiftTradingDayCN(d, n) {
      const cur = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      const step = n > 0 ? 1 : -1;
      while (!isTradingDayCN(cur)) cur.setDate(cur.getDate() + step);
      let left = Math.abs(n);
      while (left > 0) {
        cur.setDate(cur.getDate() + step);
        while (!isTradingDayCN(cur)) cur.setDate(cur.getDate() + step);
        left--;
      }
      return cur;
    }
    /**
     * 20261124b：隔夜窗口按 A股开市安排取 —— 目标交易日 T = 今天往前推 k 个交易日（跳周末+法定节假日），
     * 窗口 = [T 的前一交易日 15:00 收盘, T 当日 9:25 开盘前]。
     * 例：今天 2026-11-24(二) 点「昨天」→ T=11/23(一)，前一交易日=11/20(五) → 11/20 15:00 → 11/23 9:25；
     *     目标交易日为周一 → 上周五 15:00 → 周一 9:25（跨周末，符合用户要求）。
     * 「上次」对比周期 = 上一交易日对应的隔夜窗口。
     */
    function overnightShiftedDefaults(k) {
      const HT = ht_();
      if (!HT || !HT.toLocalInputValue) return null;
      const PREOPEN_H = 9, PREOPEN_M = 25, CLOSE_H = 15;
      const day0 = new Date(); day0.setHours(0, 0, 0, 0);
      const T = shiftTradingDayCN(day0, -k);                        // 目标交易日
      const startDay = shiftTradingDayCN(T, -1);                    // 前一交易日（窗口起点）
      const prevT = shiftTradingDayCN(T, -1);                       // 对比周期的目标交易日
      const prevStartDay = shiftTradingDayCN(prevT, -1);            // 对比周期起点
      const at = (d, h, m) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0, 0);
      return {
        start: at(startDay, CLOSE_H, 0),
        end: at(T, PREOPEN_H, PREOPEN_M),
        prevStart: at(prevStartDay, CLOSE_H, 0),
        prevEnd: at(prevT, PREOPEN_H, PREOPEN_M)
      };
    }
    /**
     * 20261125b：盘中时段窗口 —— 「上」= 当天交易日 09:25-11:30，「下」= 当天交易日 11:30-15:00。
     * 当天交易日按 A股开市安排（休市日向前取最近交易日）。
     * 「上次」对比周期 = 前一交易日同一时段，便于快讯右栏做同时段同比。
     */
    function intradaySessionWindow(part) {
      const HT = ht_();
      if (!HT || !HT.toLocalInputValue) return null;
      const day0 = new Date(); day0.setHours(0, 0, 0, 0);
      const T = shiftTradingDayCN(day0, 0);                       // 当天交易日（休市则向前取最近交易日）
      const prevT = shiftTradingDayCN(T, -1);                     // 前一交易日
      const at = (d, h, m) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0, 0);
      const am = part === 'am';
      return {
        start: at(T, am ? 9 : 11, am ? 25 : 30),
        end: at(T, am ? 11 : 15, am ? 30 : 0),
        prevStart: at(prevT, am ? 9 : 11, am ? 25 : 30),
        prevEnd: at(prevT, am ? 11 : 15, am ? 30 : 0)
      };
    }
    function applyDayPresetValues(k, side) {
      const HT = ht_();
      // 20261124b：隔夜窗口按 A股开市安排（前一交易日15:00 → 目标交易日9:25）
      const w = overnightShiftedDefaults(k);
      if (!w || !HT || !HT.toLocalInputValue) return false;
      const sVal = HT.toLocalInputValue(w.start);
      const eVal = HT.toLocalInputValue(w.end);
      if (side === 'hot') {
        // 左栏「火热话题」：每日话题 + 统计分析两个子页同口径；只写左栏、只高亮左栏
        dailyWinStart.value = sVal;
        dailyWinEnd.value = eVal;
        analysisWinStart.value = sVal;
        analysisWinEnd.value = eVal;
        htWinDay.value = k;
        htSession.value = '';                                     // 与「上/下」互斥
      } else {
        // 右栏「格隆汇每日快讯」：窗口 + 「上次」对比周期；只写右栏、只高亮右栏
        briefWinStart.value = sVal;
        briefWinEnd.value = eVal;
        briefPrevWinStart.value = HT.toLocalInputValue(w.prevStart);
        briefPrevWinEnd.value = HT.toLocalInputValue(w.prevEnd);
        briefWinDay.value = k;
        briefSession.value = '';                                  // 与「上/下」互斥
      }
      return true;
    }
    /** 20261125b：把「上/下」盘中时段写入对应侧时间框（左右独立） */
    function applySessionValues(part, side) {
      const HT = ht_();
      const w = intradaySessionWindow(part);
      if (!w || !HT || !HT.toLocalInputValue) return false;
      const sVal = HT.toLocalInputValue(w.start);
      const eVal = HT.toLocalInputValue(w.end);
      if (side === 'hot') {
        dailyWinStart.value = sVal;
        dailyWinEnd.value = eVal;
        analysisWinStart.value = sVal;
        analysisWinEnd.value = eVal;
        htSession.value = part;
        htWinDay.value = -1;                                      // 与「今天/昨天/前天」互斥
      } else {
        briefWinStart.value = sVal;
        briefWinEnd.value = eVal;
        briefPrevWinStart.value = HT.toLocalInputValue(w.prevStart);
        briefPrevWinEnd.value = HT.toLocalInputValue(w.prevEnd);
        briefSession.value = part;
        briefWinDay.value = -1;                                   // 与「今天/昨天/前天」互斥
      }
      return true;
    }
    function applySession(part, from) {
      if (!applySessionValues(part, from)) return;
      // 左右彻底独立：只有左栏按钮闪左栏时间框
      if (from === 'hot') flashHtWinBoxes();
      const label = part === 'am' ? '上午 09:25-11:30' : '下午 11:30-15:00';
      showToast((from === 'hot' ? '左栏' : '右栏') + '已切换「' + label + '」当天交易时段；仅本栏生效，请点本栏「刷新」统计', 'success');
    }
    function flashHtWinBoxes() {
      dayPresetFlash.value = false;
      if (_dayPresetFlashTimer) clearTimeout(_dayPresetFlashTimer);
      nextTick(() => {
        dayPresetFlash.value = true;
        _dayPresetFlashTimer = setTimeout(() => { dayPresetFlash.value = false; }, 1200);
      });
    }
    function applyDayPreset(k, from) {
      if (!applyDayPresetValues(k, from)) return;
      // 20261124b：左右彻底独立——只有左栏按钮闪左栏时间框；右栏按钮不触碰左栏 UI
      if (from === 'hot') flashHtWinBoxes();
      // 20261124a：只填日期、不自动刷新。用户明确要求：选完日期后由用户点「刷新」按钮再统计。
      const label = ['今天', '昨天', '前天'][k] || '自定义';
      showToast(from === 'hot'
        ? '左栏已切换「' + label + '」隔夜窗口（前一交易日15:00→当日9:25）；仅本栏生效，请点本栏「刷新」统计'
        : '右栏已切换「' + label + '」隔夜窗口（前一交易日15:00→当日9:25）；仅本栏生效，请点本栏「刷新」统计', 'success');
    }
    /** 红框（火热话题标题栏）里的「今天 / 昨天 / 前天」→ 只驱动左栏时间框 */
    function setHtWinDay(k) { applyDayPreset(k, 'hot'); }
    /** 每日快讯面板 / 新闻追踪页顶部的「今天 / 昨天 / 前天」→ 只驱动右栏时间框 */
    function setBriefWinDay(k) { applyDayPreset(k, 'brief'); }
    /** 20261125b：「上 / 下」盘中时段 → 只驱动本侧时间框 */
    function setHtSession(part) { applySession(part, 'hot'); }
    function setBriefSession(part) { applySession(part, 'brief'); }
    /** 手动修改时间框：只取消本侧快捷按钮高亮（左右独立，20261125b 含时段按钮） */
    function onBriefWinManualEdit() { briefWinDay.value = -1; briefSession.value = ''; }
    function onHtWinManualEdit() { htWinDay.value = -1; htSession.value = ''; }
    /** 时间栏文案：'2026年9月16日 15:00 - 2026年9月17日 15:00' */
    const briefWinText = computed(() => {
      const HT = ht_();
      if (!HT || !HT.fromLocalInputValue || !HT.fmtWindowCN) return '';
      const s = HT.fromLocalInputValue(briefWinStart.value);
      const e = HT.fromLocalInputValue(briefWinEnd.value);
      if (!s || !e) return '';
      return HT.fmtWindowCN(s.getTime()) + ' - ' + HT.fmtWindowCN(e.getTime());
    });
    const briefKeyword = ref('');      // 关键词
    const briefLoading = ref(false);
    const briefError = ref('');
    const briefPaused = ref(false);    // 顶部「暂停」生效时不自动去读快讯文件，改为按钮手动加载
    const briefUi = reactive({ open: {}, limit: {} });   // 展开状态与「展开更多」条数（与统计解耦，重算不丢）
    let _briefLoaded = false;          // 已初始化过就不再自动请求（避免每次切页都拉）

    // ===== 快讯来源名（batch15：界面上可改，下拉选预设或自己写）=====
    const BRIEF_SOURCE_PRESETS = ['格隆汇', '今日头条', '财联社', '东方财富', '同花顺', '新浪财经', '路透社', '彭博', '华尔街见闻', '金十数据'];
    const briefSourceName = ref('格隆汇');
    const briefSourceInput = ref('格隆汇');
    const briefSourceCustom = ref(false);
    const briefSourcePresets = BRIEF_SOURCE_PRESETS;
    // 有「实时拉取」路径的来源（浏览器直连其 7×24 快讯接口，不走仓库静态快照文件）：
    //   · 同花顺：news.10jqka.com.cn（CORS 已放开）
    //   · 东方财富：newsapi.eastmoney.com（无 CORS 头，但响应是 `var ajaxResult={...}` 可执行 JS，
    //     用 JSONP script 注入读取，无需代理；已配置新闻代理时失败可回退 Worker 转发）
    const LIVE_BRIEF_SOURCES = new Set(['同花顺', '东方财富']);

    /** 实时来源分发：按来源名调对应 7×24 快讯接口；未知来源返回空数组 */
    function fetchLiveBySource(src, opts) {
      if (src === '东方财富') return StockAPI.fetchEmLiveBriefs(opts || {});
      if (src === '同花顺') return StockAPI.fetchThsLiveBriefs(opts || {});
      return Promise.resolve([]);
    }

    // ===== 快讯分类维度（batch15）：题材归类 / 概念分类 / 行业分类 =====
    const briefDimModes = (typeof HotTopics !== 'undefined' && Array.isArray(HotTopics.BRIEF_MODES))
      ? HotTopics.BRIEF_MODES.map(m => ({ key: m.key, name: m.name }))
      : [{ key: 'theme', name: '题材归类' }];
    const briefDimMode = ref('theme');

    /** 从设置里恢复来源名与分类维度（设置项缺省时给默认值，老数据不受影响） */
    function initBriefPrefs() {
      const s = D.settings || {};
      const src = (typeof s.briefSource === 'string' && s.briefSource.trim()) ? s.briefSource.trim() : '格隆汇';
      briefSourceName.value = src;
      briefSourceInput.value = src;
      briefSourceCustom.value = BRIEF_SOURCE_PRESETS.indexOf(src) < 0;
      const mode = String(s.briefDimMode || '');
      if (briefDimModes.some(m => m.key === mode)) briefDimMode.value = mode;
    }
    initBriefPrefs();

    /** 写入来源名：立即落盘，标题/原文链接文案/前缀剥离都跟着这个名字走 */
    function setBriefSource(name) {
      const n = String(name || '').trim() || '格隆汇';
      briefSourceName.value = n;
      briefSourceInput.value = n;
      briefSourceCustom.value = BRIEF_SOURCE_PRESETS.indexOf(n) < 0;
      D.settings.briefSource = n;
      Store.saveNow();
    }
    function onBriefSourcePick(v) {
      if (v === '__custom__') {
        briefSourceCustom.value = true;
        nextTick(() => {
          const el = document.querySelector('.brief-source-input');
          if (el) { el.focus(); el.select(); }
        });
        return;
      }
      setBriefSource(v);
      showToast('快讯来源已改为「' + v + '」', 'success');
      // 切换来源后必须重算数据（用户反馈：变更统计平台后没重新计算）。
      // 已处于「闭市周期窗口」（点过「刷新」）时，直接重算窗口——refreshBriefCloseWindow 本身会覆盖
      // 「按日全部」回退加载，不要再先调 loadBriefs（其 loading 守卫会误杀本次窗口重算）；
      // 非窗口态才按新来源加载当日数据。
      if (briefWindow.on) refreshBriefCloseWindow();
      else if (briefDate.value) loadBriefs(briefDate.value, v);
    }
    function commitBriefSource() {
      setBriefSource(briefSourceInput.value);
      showToast('快讯来源已改为「' + briefSourceName.value + '」', 'success');
      if (briefWindow.on) refreshBriefCloseWindow();   // 窗口激活：重算，避免统计滞留旧来源
      else if (briefDate.value) loadBriefs(briefDate.value, briefSourceName.value);
    }
    /** 切换分类维度：换维度后原展开项已不属于当前维度，收起更干净 */
    function setBriefDim(mode) {
      if (briefDimMode.value === mode) return;
      briefDimMode.value = mode;
      D.settings.briefDimMode = mode;
      Object.keys(briefUi.open).forEach(k => { briefUi.open[k] = false; });
      Store.saveNow();
    }
    const briefDimLabel = computed(() => {
      const m = briefDimModes.filter(x => x.key === briefDimMode.value)[0];
      return m ? m.name : '题材归类';
    });
    // 火热话题：每日话题 / 统计分析
    const htTab = ref('daily');                 // 'daily' | 'analysis'
    const htMode = ref('live');                 // 'live' | 'history'
    // 点「实时」但实时增强源（代理）不可达时的常驻说明（非错误，仅为解释当前展示的是快照）
    const htLiveNote = ref('');
    const hotTopicDate = ref(fmtDate(new Date()));
    const hotTopicDateHasData = ref(false);
    const htCatFilter = ref('');
    const htCategories = (typeof HotTopics !== 'undefined') ? HotTopics.CATEGORIES : [];
    /* 请求T（20261013）：每日话题「各平台只展示前 N 条 + 滑动条显示全部」。
     * 数据层 refreshDailyTopics 已全量拉取时间段内全部新闻（无上限）；
     * 这里只控制「展示条数」——默认 20，滑块可上探到各平台最大条数（上不封顶），配「全部」按钮。 */
    const htDailyLimit = ref(20);
    const htDailyMax = computed(() => {
      const l = hotTopicsSources.value || [];
      let m = 20;
      for (const s of l) { const n = (s.items || []).length; if (n > m) m = n; }
      return m;
    });
    /* 跨站重合榜 / 主题分类统计 严格按「新闻统计开始时间」窗口统计：
     * 只保留「时段」这一个口径，统计永远只覆盖该窗口内的新闻，与每日快讯同逻辑；
     * 段外新闻一律不纳入（见 runAnalysis 内的严格时间窗精筛，无「兜底」回灌）。 */
    const htRangeOptions = [
      { key: 'win', label: '时段', days: 1 }
    ];
    const analysisRange = ref('win');
    const analysisLoading = ref(false);
    const analysisResult = ref(null);
    /* 请求S：各站分类统计的「分类维度」。默认「概念」——用户要求按概念归类，而不是财经/科技这类 7 大类。
     * 可切到 行业/产品/产业/科技，也可切回原来的 7 大类。切换时用已有扁平数据即时重算，不重新拉快照。 */
    const siteCatDimOptions = [
      { key: 'concept', name: '概念', icon: '💡', color: '#e63525' },
      { key: 'industry', name: '行业', icon: '🏭', color: '#2563eb' },
      { key: 'product', name: '产品', icon: '📦', color: '#0a7d3e' },
      { key: 'chain', name: '产业', icon: '⛓️', color: '#b45309' },
      { key: 'tech', name: '科技', icon: '🔬', color: '#7c3aed' },
      { key: 'cat7', name: '7大类', icon: '🗂️', color: '#6b7280' }
    ];
    const siteStatsDim = ref('concept');
    const siteStatModal = reactive({
      show: false, siteName: '', siteRank: 0, topic: '', dimName: '', color: '#e63525', items: []
    });
    // 20261116a：主题分类统计点子概念 → 多空事件间隔统计弹窗
    //   弹窗两张表：利空事件（事件 / 间隔(交易日) / 板块下跌）、利好事件（事件 / 间隔(交易日) / 板块上涨），
    //   底部统计「平均间隔天数（去除节假日）」——间隔一律按交易日历（上证指数日K日期序列）计，周末与法定节假日自动跳过。
    const themeEventModal = reactive({
      show: false, dimName: '', color: '#e63525', topic: '', winLabel: '',
      loading: false, boardBk: '',           // 匹配到的东财板块代码（BKxxxx）；空=未匹配到
      bullRows: [], bearRows: [], neutralCount: 0,
      avgBull: null, avgBear: null, avgAll: null,
      _token: 0                              // 防串台：连续点开不同子概念时只让最后一次异步回填生效
    });
    let _analysisFlat = [];   // 最近一次统计的扁平数据（不进响应式，避免大数组的代理开销）
    let _analysisWin = null;  // 20261112c：最近一次统计的时间窗口，切换维度/点开弹窗时仍按同一窗口复核
    /* batch16：统计分析（跨站重合榜 / 主题分类统计）的统计时间窗口。
     * 20261202a：默认值改为「隔夜窗口」= 上一交易日 15:00 → 当日 9:25（与红框「今天」按钮完全一致）。
     * 用户明确要求：本栏默认结束时间不能是 15:00，必须是开盘前 9:25。 */
    const analysisWinStart = ref('');
    const analysisWinEnd = ref('');
    function resetAnalysisWin() {
      const HT = ht_();
      const w = overnightShiftedDefaults(0);
      if (!w || !HT || !HT.toLocalInputValue) {
        if (!HT || !HT.defaultWindowStart) return;
        analysisWinStart.value = HT.toLocalInputValue(HT.defaultWindowStart());
        analysisWinEnd.value = HT.toLocalInputValue(HT.defaultWindowEnd());
        return;
      }
      analysisWinStart.value = HT.toLocalInputValue(w.start);
      analysisWinEnd.value = HT.toLocalInputValue(w.end);
      htWinDay.value = 0;                        // 与「今天」按钮高亮一致
      htSession.value = '';
    }
    resetAnalysisWin();
    const analysisWinText = computed(() => {
      const HT = ht_();
      if (!HT || !HT.fromLocalInputValue || !HT.fmtWindowCN) return '';
      const s = HT.fromLocalInputValue(analysisWinStart.value);
      const e = HT.fromLocalInputValue(analysisWinEnd.value);
      if (!s || !e) return '';
      return HT.fmtWindowCN(s.getTime()) + ' - ' + HT.fmtWindowCN(e.getTime());
    });

    /** 请求S：当前「各站分类统计」维度的名称与配色（供模板直接取用） */
    const scDimName = computed(() => {
      const o = siteCatDimOptions.find(x => x.key === siteStatsDim.value);
      return o ? o.name : '概念';
    });
    const scDimColor = computed(() => {
      const o = siteCatDimOptions.find(x => x.key === siteStatsDim.value);
      return o ? o.color : '#e63525';
    });

    /* batch22：每日话题（「每日话题」页签）改用「统计时间段」模式（与快讯 / 统计分析同口径）：
     * 以每天 15:00 换日，起止可改；刷新加载该时间段内跨天合并的火热话题（按源聚合、按窗口时间戳精筛）。 */
    const dailyWinStart = ref('');
    const dailyWinEnd = ref('');
    let _hotTopicsLoaded = false;
    /* 20261202a：「刷新不出内容」诊断条。
     * 只解释「为什么这个时段没有数据」并给出「按数据源最新时刻重算」的一键入口，
     * 不参与任何过滤/统计口径，不把窗口外的新闻塞回列表。 */
    const htDiag = ref({ show: false, text: '', canUseLatest: false });
    let _htDataMaxTs = 0;
    /** 把本栏结束时间对齐到数据源里真正存在的最新时刻，并重算一次（用户主动点击才执行）。 */
    function htUseLatestData() {
      const HT = ht_();
      if (!HT || !HT.toLocalInputValue || !_htDataMaxTs) return;
      const end = new Date(_htDataMaxTs + 60000);
      let start = HT.fromLocalInputValue(dailyWinStart.value);
      if (!start || start.getTime() >= end.getTime()) {
        const cut = HT.WIN_CUTOFF_HOUR == null ? 15 : HT.WIN_CUTOFF_HOUR;
        const dayStart = new Date(end.getFullYear(), end.getMonth(), end.getDate(), cut, 0, 0, 0);
        if (end.getTime() < dayStart.getTime()) dayStart.setDate(dayStart.getDate() - 1);
        start = dayStart;
      }
      dailyWinStart.value = HT.toLocalInputValue(start);
      dailyWinEnd.value = HT.toLocalInputValue(end);
      onHtWinManualEdit();
      showToast('已按数据源最新时刻重算：' + HT.fmtWindowCN(start.getTime()) + ' → ' + HT.fmtWindowCN(end.getTime()), 'info');
      return refreshDailyTopics();
    }
    /* 20261202a：默认时间框改为「隔夜窗口」——上一交易日 15:00 → 当日 9:25，
     * 与红框「今天 / 昨天 / 前天」按钮同一套算法（含法定节假日）。 */
    function resetDailyWin() {
      const HT = ht_();
      const w = overnightShiftedDefaults(0);
      if (!w || !HT || !HT.toLocalInputValue) {
        if (!HT || !HT.defaultWindowStart) return;
        dailyWinStart.value = HT.toLocalInputValue(HT.defaultWindowStart());
        dailyWinEnd.value = HT.toLocalInputValue(HT.defaultWindowEnd());
        return;
      }
      dailyWinStart.value = HT.toLocalInputValue(w.start);
      dailyWinEnd.value = HT.toLocalInputValue(w.end);
      htWinDay.value = 0;
      htSession.value = '';
    }
    resetDailyWin();
    const dailyWinText = computed(() => {
      const HT = ht_();
      if (!HT || !HT.fromLocalInputValue || !HT.fmtWindowCN) return '';
      const s = HT.fromLocalInputValue(dailyWinStart.value);
      const e = HT.fromLocalInputValue(dailyWinEnd.value);
      if (!s || !e) return '';
      return HT.fmtWindowCN(s.getTime()) + ' - ' + HT.fmtWindowCN(e.getTime());
    });

    function catColor(c) {
      // batch32：历史快照里可能还存着旧分类名（如「世界500强领导者动态」），先归一化再取色
      const HT = (typeof HotTopics !== 'undefined') ? HotTopics : null;
      if (!HT) return '#6b7280';
      const key = HT.normalizeCategory ? HT.normalizeCategory(c) : String(c || '');
      return HT.CATEGORY_COLORS[key] || '#6b7280';
    }
    /** batch32：分类标签显示名。历史快照里的旧分类名（如「世界500强领导者动态」）统一显示成新名，
     *  否则同一份列表里新旧两个名字并存，看起来像改名没生效。只影响显示，不动数据。 */
    function catLabel(c) {
      const HT = (typeof HotTopics !== 'undefined') ? HotTopics : null;
      return (HT && HT.normalizeCategory) ? HT.normalizeCategory(c) : String(c || '');
    }
    function htSourceByRank(rank) {
      const list = (typeof HotTopics !== 'undefined' && HotTopics.SOURCE_ORDER) || [];
      return list.find(s => s.rank === rank) || { name: String(rank), color: '#888' };
    }
    function htSourceColor(rank) { return htSourceByRank(rank).color; }
    function htSourceName(rank) { return htSourceByRank(rank).name; }
    function ratioClass(n) { return n >= 8 ? 'hot' : (n >= 4 ? 'warm' : ''); }
    function fmtDate(d) {
      const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
    function dateMinusDays(dateStr, n) {
      const d = new Date(dateStr + 'T00:00:00');
      d.setDate(d.getDate() - n);
      return fmtDate(d);
    }
    const filteredHotSources = computed(() => {
      const list = hotTopicsSources.value || [];
      if (!htCatFilter.value) return list.map(s => ({ ...s, filteredItems: s.items, filteredCount: s.items.length }));
      // batch32：条目可能带旧分类名，比较前先归一化，否则改名后老数据筛不出来
      const HT = (typeof HotTopics !== 'undefined') ? HotTopics : null;
      const norm = c => (HT && HT.normalizeCategory) ? HT.normalizeCategory(c) : String(c || '');
      return list.map(s => {
        const fi = (s.items || []).filter(it => norm(it.cat) === htCatFilter.value);
        return { ...s, filteredItems: fi, filteredCount: fi.length };
      });
    });
    // 点击热门板块 4 个子版块后，成分股同时载入下方「筛选板块」列表（与 filterPanel.poolId='hot' 联动）
    const hotFilterStocks = ref([]);

    // 概念频次（从当日新闻统计）
    const conceptFreq = computed(() => {
      const list = D.news.filter(n => n.date === hotDate.value && n.conceptCategory);
      const map = {};
      for (const n of list) {
        // 概念分类可能含多个，按顿号/逗号分割
        const cats = n.conceptCategory.split(/[、,，/]/).map(s => s.trim()).filter(Boolean);
        for (const c of cats) map[c] = (map[c] || 0) + 1;
      }
      const arr = Object.entries(map).map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count);
      const max = arr.length ? arr[0].count : 1;
      arr.forEach(c => { c.width = Math.max(8, (c.count / max) * 100); });
      return arr;
    });

    // ============================================================
    // 20261109g：舆情洞察面板（热门板块页 · 板块成分股上方）
    // 复刻 WorkBuddy「舆情洞察专家」的结构化输出方法论：
    //  1) 本地舆情统计（免 AI、免配置）：当日新闻概念提及热度榜 + 多空关键词情绪比
    //  2) AI 舆情洞察报告（一键生成）：当日新闻 + 当前选中热门板块 → callOpenAICompat
    //     → 严格按【舆情综述】【热点主题】【利好方向】【利空风险】【板块舆情画像】分段解析渲染
    // 纯展示，不写回新闻数据。
    // ============================================================
    const sentiOpen = ref(true);            // 面板展开/收起
    const sentiStatsOpen = ref(true);       // 本地热度榜展开/收起
    const sentiLoading = ref(false);
    const sentiError = ref('');
    const sentiOverview = ref('');
    const sentiThemes = ref([]);            // [{ name, heat, tone, boards }]
    const sentiBullish = ref('');
    const sentiBearish = ref('');
    const sentiProfile = ref('');
    const sentiBoard = ref('');             // 生成报告时的板块名（快照，不随后续点击变化）
    const sentiAt = ref('');                // 生成时间

    // 多空情绪关键词表（本地规则统计，覆盖常见 A 股财经快讯用语）
    const SENTI_BULL_WORDS = ['利好', '上涨', '涨停', '大涨', '增长', '预增', '突破', '中标', '获批', '签约', '并购', '重组', '回购', '增持', '涨价', '提价', '扩产', '投产', '订单', '超预期', '催化', '新高', '景气'];
    const SENTI_BEAR_WORDS = ['利空', '下跌', '跌停', '大跌', '亏损', '预亏', '下滑', '警告', '处罚', '立案', '减持', '质押', '退市', '诉讼', '仲裁', '降级', '暴雷', '召回', '调查', '警示', '商誉减值', '解除合同'];

    /** 当日新闻（与 conceptFreq 同口径：n.date === hotDate） */
    const sentiNewsOfDay = computed(() => D.news.filter(n => n.date === hotDate.value));
    /** 话题热度榜：直接复用 conceptFreq（当日新闻概念提及次数），取前 10 */
    const sentiTopics = computed(() => conceptFreq.value.slice(0, 10));
    /** 多空关键词计数：逐条新闻统计命中次数 */
    const sentiMood = computed(() => {
      let bull = 0, bear = 0;
      for (const n of sentiNewsOfDay.value) {
        const text = String(n.content || '');
        for (const w of SENTI_BULL_WORDS) { if (text.indexOf(w) >= 0) bull++; }
        for (const w of SENTI_BEAR_WORDS) { if (text.indexOf(w) >= 0) bear++; }
      }
      const total = bull + bear;
      return { bull, bear, total, bullPct: total ? Math.round(bull / total * 100) : 0 };
    });

    /** 解析 AI 返回的【】分段 → 结构化报告 */
    function parseSentimentReport(text) {
      const seg = (name, nextNames) => {
        // 注意：无后续分段时不能写 (?=|$)——空前瞻分支会让惰性捕获恒为空串；
        // 此时也不用惰性分组（没有终止边界，惰性同样恒为空），直接贪婪捕获到文本末尾。
        const look = nextNames.length ? '(?=' + nextNames.map(n => '【\\s*' + n + '\\s*】').join('|') + ')' : '';
        const body = nextNames.length ? '([\\s\\S]*?)' : '([\\s\\S]*)';
        const re = new RegExp('【\\s*' + name + '\\s*】' + body + look);
        const m = text.match(re);
        return m ? m[1].trim() : '';
      };
      const overview = seg('舆情综述', ['热点主题', '利好方向', '利空风险', '板块舆情画像']);
      const themesRaw = seg('热点主题', ['利好方向', '利空风险', '板块舆情画像']);
      const bullish = seg('利好方向', ['利空风险', '板块舆情画像']);
      const bearish = seg('利空风险', ['板块舆情画像']);
      const profile = seg('板块舆情画像', []);
      // 热点主题行解析：主题｜热度｜倾向｜关联板块（容忍 ｜/| 两种分隔符与缺列）
      const themes = [];
      for (const line of themesRaw.split('\n')) {
        const t = line.trim().replace(/^[-•*\d.\s]+/, '');
        if (!t) continue;
        const cols = t.split(/[｜|]/).map(s => s.trim()).filter(Boolean);
        if (!cols.length) continue;
        themes.push({ name: cols[0] || '', heat: cols[1] || '', tone: cols[2] || '', boards: cols[3] || '' });
      }
      return { overview, themes, bullish, bearish, profile };
    }

    /** 一键生成 AI 舆情洞察报告 */
    async function runSentimentInsight() {
      const news = sentiNewsOfDay.value;
      if (!news.length) {
        // 20261110d：不再用"暂无新闻数据"报错占位——口径说明已在面板内常驻展示，
        // 无数据时顶部"共 0 条新闻"+空状态提示已能说明，直接返回避免误导用户。
        return;
      }
      if (!aiConfigured.value) {
        sentiError.value = '未配置 AI 接口（设置 → AI 解读：需填写 API 地址、密钥、模型，或配置 AI 代理地址）';
        return;
      }
      sentiError.value = '';
      sentiLoading.value = true;
      sentiBoard.value = hotBoardActive.value || '';
      try {
        // 新闻摘要：每条截断 100 字，总量封顶（约 60 条 / 12000 字），避免超上下文
        const lines = [];
        let budget = 12000;
        for (const n of news.slice(0, 60)) {
          const cat = (n.conceptCategory || n.category || '').trim();
          const stocks = String(n.relatedStocks || '').trim();
          const body = String(n.content || '').replace(/\s+/g, ' ').trim().slice(0, 100);
          const seg = '· ' + (cat ? '[' + cat + '] ' : '') + body + (stocks ? '（关联：' + stocks + '）' : '');
          if (budget - seg.length < 0) break;
          budget -= seg.length;
          lines.push(seg);
        }
        const boardCtx = (hotBoardActive.value && hotFilterStocks.value.length)
          ? '\n\n用户当前正在查看热门板块「' + hotBoardActive.value + '」，其成分股包括：'
            + hotFilterStocks.value.slice(0, 30).map(s => s.name || s.code).join('、')
          : '';
        const sys = '你是资深 A 股舆情分析师，语言精炼、专业、客观，不夸大、不喊单，输出结构化舆情洞察报告。';
        const user = '以下是 ' + hotDate.value + ' 的财经新闻列表（方括号内为概念/行业分类，末尾括号为关联股票）：\n\n'
          + lines.join('\n') + boardCtx
          + '\n\n请基于以上新闻生成当日舆情洞察报告，严格按下面五个分段输出（保留【】标记，不要使用 Markdown 代码块、不要加额外前后缀）：\n\n'
          + '【舆情综述】\n（用 3-4 句话概括当日整体舆情基调：市场情绪偏多/偏空/分化、主要驱动事件、资金关注焦点）\n\n'
          + '【热点主题】\n（列出 5-8 个当日最热主题，每行严格按「主题｜热度(高/中/低)｜倾向(利好/利空/中性)｜关联板块」格式，用全角｜分隔）\n\n'
          + '【利好方向】\n（当日利好舆情集中的方向：概念/行业 + 一句话理由，多条换行）\n\n'
          + '【利空风险】\n（当日需要警惕的利空与风险提示：概念/行业 + 一句话理由，多条换行；若无则写「暂无明显利空」）\n\n'
          + '【板块舆情画像】\n（结合' + (boardCtx ? '上述板块成分股' : '整体市场') + '，给出该板块/市场的舆情画像与操作参考，3-4 句话）';
        const res = await callOpenAICompat(
          [{ role: 'system', content: sys }, { role: 'user', content: user }],
          { maxTokens: 2000, timeoutMs: 120000 }
        );
        if (!res.ok) { sentiError.value = res.error || 'AI 调用失败'; return; }
        const r = parseSentimentReport(res.content || '');
        if (!r.overview && !r.themes.length) {
          sentiError.value = 'AI 返回内容无法解析为结构化报告，原始内容：' + (res.content || '').slice(0, 200);
          return;
        }
        sentiOverview.value = r.overview;
        sentiThemes.value = r.themes;
        sentiBullish.value = r.bullish;
        sentiBearish.value = r.bearish;
        sentiProfile.value = r.profile;
        sentiAt.value = new Date().toLocaleString('zh-CN', { hour12: false });
      } catch (e) {
        sentiError.value = (e && e.message) ? e.message : String(e);
      } finally {
        sentiLoading.value = false;
      }
    }

    // 当日股票表（从当日新闻关联股票汇总，或手动加载）
    function loadHotData() {
      const daily = Store.getDailyStocks(hotDate.value);
      // 若该日无数据，自动从当日新闻关联股票生成
      if (!daily.stocks.length) {
        const dayNews = D.news.filter(n => n.date === hotDate.value);
        const stockMap = {};
        for (const n of dayNews) {
          const stocks = parseStocks(n.relatedStocks);
          for (const s of stocks) {
            if (s.code && !stockMap[s.code]) {
              stockMap[s.code] = { code: s.code, name: s.name, amplitude: null, dailyChange: null, news: n.content, category: n.category };
            }
          }
        }
        daily.stocks = Object.values(stockMap);
      }
      showToast(`已加载 ${hotDate.value} 的 ${daily.stocks.length} 只股票`, 'success');
      refreshHotStocks();
    }

    const sortedHotStocks = computed(() => {
      const daily = D.dailyData[hotDate.value];
      let list = daily ? [...daily.stocks] : [];
      // 股票查询：按代码 / 名称关键字过滤（两者同时填写时取交集）
      // batch72：本 computed 仅做「过滤」，排序统一下沉到 dailyStockRows，保证两分支（子类/热门板块）排序口径一致
      const codeQ = String(hotSearchCode.value || '').trim().toLowerCase();
      const nameQ = String(hotSearchName.value || '').trim().toLowerCase();
      if (codeQ) list = list.filter(s => String(s.code || '').toLowerCase().indexOf(codeQ) >= 0);
      if (nameQ) list = list.filter(s => String(s.name || '').toLowerCase().indexOf(nameQ) >= 0);
      return list;
    });
    /** batch55：新闻追踪页「当日股票明细」数据源——子类激活时显示其成分股（独立状态），否则沿用热门板块点击载入的股票。
     *  batch72：无论哪个分支，最终都按 hotSort 排序；字符串列（代码/名称/概念/行业）走 localeCompare，
     *  数值列走 parseFloat，彻底修复「点击列头排序无反应」与「名称/代码列点排序不动」两个问题。 */
    const dailyStockRows = computed(() => {
      const base = briefCatActive.value ? (briefCatStocks.value || []) : sortedHotStocks.value;
      const list = base ? [...base] : [];
      const k = hotSort.key;
      const dir = hotSort.dir === 'asc' ? 1 : -1;
      if (!k || k === '__idx') {
        // 序号：asc=原始次序（还原），desc=倒序
        if (dir < 0) list.reverse();
        return list;
      }
      const col = STOCK_COLUMNS.find(c => c.key === k);
      const t = col ? col.type : '';
      const strSort = (t === 'code' || t === 'name' || t === 'concept' || t === 'text');
      list.sort((a, b) => {
        if (strSort) {
          const av = poolVal(a, k);
          const bv = poolVal(b, k);
          const avs = String(av == null ? '' : av);
          const bvs = String(bv == null ? '' : bv);
          if (t === 'code') {
            // 股票代码按数值序（避免 '10' 排在 '2' 之前），含字母的市场代码（如 BJ/SH）兜底走中文序
            const na = parseFloat(avs), nb = parseFloat(bvs);
            if (!isNaN(na) && !isNaN(nb)) return (na - nb) * dir;
          }
          return avs.localeCompare(bvs, 'zh') * dir;
        }
        // 数值列统一走 poolVal：兼容派生列（距高价/估值/距高天…由 todayPrice 等现算）与旧字段名
        const va = poolVal(a, k);
        const vb = poolVal(b, k);
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        return (parseFloat(va) - parseFloat(vb)) * dir;
      });
      return list;
    });
    function sortHotBy(key) {
      if (hotSort.key === key) {
        hotSort.dir = hotSort.dir === 'asc' ? 'desc' : 'asc';
      } else {
        hotSort.key = key;
        hotSort.dir = 'desc';
      }
    }
    function hotSortIcon(key) {
      if (hotSort.key !== key) return '⇅';
      return hotSort.dir === 'asc' ? '↑' : '↓';
    }

    function removeHotStock(code) {
      const daily = D.dailyData[hotDate.value];
      if (daily) {
        daily.stocks = daily.stocks.filter(s => s.code !== code);
        showToast('已移除', 'success');
      }
    }

    // ===== 火热话题本地快照（替代 GitHub Action 的自动历史积累）=====
    const HT_SNAPSHOT_KEEP_DAYS = 60;
    /** 读取某日本地快照 */
    function getLocalHotTopicSnapshot(date) {
      const m = Store.data && Store.data.hotTopicSnapshots;
      return (m && m[date]) || null;
    }
    /** 保存当日本地快照（实时抓取成功后调用；随 localStorage 持久化与云端同步） */
    function saveLocalHotTopicSnapshot(sources) {
      if (!sources || !sources.length) return;
      if (!Store.data.hotTopicSnapshots) Store.data.hotTopicSnapshots = {};
      const slim = sources.map(s => ({
        rank: s.rank, key: s.key, name: s.name, color: s.color,
        items: (s.items || []).map(it => ({ text: it.text, time: it.time, url: it.url, cat: it.cat }))
      }));
      if (!slim.some(s => s.items.length)) return; // 全空则不覆盖已有快照
      const date = fmtDate(new Date());
      Store.data.hotTopicSnapshots[date] = { date, generatedAt: new Date().toISOString(), sources: slim };
      // 仅保留最近 N 天，避免数据过大
      const keys = Object.keys(Store.data.hotTopicSnapshots).sort();
      while (keys.length > HT_SNAPSHOT_KEEP_DAYS) {
        delete Store.data.hotTopicSnapshots[keys.shift()];
      }
    }
    /** 本地快照已有日期（降序） */
    const localSnapshotDates = computed(() => {
      const m = (Store.data && Store.data.hotTopicSnapshots) || {};
      return Object.keys(m).sort().reverse();
    });

    /** 从各源重建「综合最火」合并列表（按时间降序） */
    function buildMergedList(srcs) {
      const m = [];
      for (const s of (srcs || [])) for (const it of (s.items || [])) m.push({ ...it, source: s.name, color: s.color, sourceRank: s.rank });
      m.sort((a, b) => (b.time || '').localeCompare(a.time || ''));
      return m.slice(0, 20);
    }

    /** 20261108e：以 HotTopics.SOURCE_ORDER（11 个平台）为骨架补齐任意快照。
     *  历史快照只落库了当时存在的源（如新增财联社前的 10 个），若直接渲染会让新平台整块消失；
     *  这里统一补成 11 张卡片，缺失的源显示「该日暂无该平台数据」。 */
    function withSourceSkeleton(srcs) {
      const order = (typeof HotTopics !== 'undefined' && Array.isArray(HotTopics.SOURCE_ORDER))
        ? HotTopics.SOURCE_ORDER : [];
      if (!order.length) return srcs || [];
      const byKey = new Map((srcs || []).map(s => [s.key, s]));
      return order.map(s => {
        const base = { rank: s.rank, key: s.key, name: s.name, color: s.color };
        const cur = byKey.get(s.key);
        if (!cur) return { ...base, items: [], loading: false, error: '该日暂无该平台数据' };
        const items = cur.items || [];
        return {
          ...cur, ...base, items, loading: false,
          error: items.length ? null : (cur.error || '该日该源无数据')
        };
      });
    }

    /**
     * 读取「仓库内置的最新可用快照」（同源，GitHub Pages 直出，不依赖任何代理）。
     * 先读清单 data/hot-topics/index.json 定位最新日期，读不到则从今天起向前回溯。
     */
    async function loadLatestRepoSnapshot() {
      const today = fmtDate(new Date());
      let manifest = null;
      try {
        const r = await fetch('./data/hot-topics/index.json', { cache: 'no-store' });
        if (r.ok) manifest = await r.json();
      } catch (e) { /* 忽略，走回溯 */ }
      const dates = (typeof HotTopics !== 'undefined' && HotTopics.snapshotCandidates)
        ? HotTopics.snapshotCandidates(manifest, today, 14)
        : [today];
      for (const d of dates) {
        try {
          const r = await fetch(`./data/hot-topics/${d}.json`, { cache: 'no-store' });
          if (!r.ok) continue;
          const snap = await r.json();
          const srcs = withSourceSkeleton(snap.sources);  // 保证 11 个平台骨架齐全
          if (!srcs.some(s => s.items.length)) continue; // 全空快照跳过
          return { date: d, generatedAt: snap.generatedAt || '', sources: srcs };
        } catch (e) { /* 继续回溯前一天 */ }
      }
      return null;
    }

    // 全球信息页：刷新「火热话题」+「格隆汇每日快讯」
    // 设计要点（合规免费）：
    //   主路径 = 仓库内置最新快照（GitHub Action 每 2 小时服务端自动抓取，同源 GitHub Pages 直出，无需任何代理）。
    //   代理（Cloudflare Worker）仅作为"可选实时增强"——配了且可用才叠加真·实时；不可达不再阻断展示，
    //   而是友好提示并保留已加载的快照。这样即便 workers.dev 在国内被拦截，刷新按钮也能稳定给出最新榜单。
    async function refreshHotTopics() {
      const proxies = String(D.settings.proxyUrl || '').split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
      hotTopicsLoading.value = true;
      let usedSnapshot = false;
      try {
        // 1) 始终先加载仓库内置最新快照（同源、无需代理、合规免费）
        const fb = await loadLatestRepoSnapshot();
        if (fb) {
          hotTopicsSources.value = fb.sources;
          hotTopicsMerged.value = buildMergedList(fb.sources);
          hotTopicDate.value = fb.date;
          hotTopicDateHasData.value = true;
          const when = fb.generatedAt ? new Date(fb.generatedAt).toLocaleString('zh-CN', { hour12: false }) : fb.date;
          hotTopicsUpdated.value = `${when}（自动抓取快照 ${fb.date}）`;
          htMode.value = 'history';
          usedSnapshot = true;
        }

        // 2) 配置了代理 → 尝试真·实时叠加；全部失败则保留快照
        if (proxies.length) {
          for (const p of proxies) {
            const ht = await StockAPI.fetchHotTopics(p);
            if (ht.sources && ht.sources.some(s => s.items.length)) {
              /* 20261108e：按源合并——实时抓取失败的源（代理被源站拦截 / 解析为空）
               * 用已加载的仓库快照对应源补齐，避免「证券时报」这类单源被整体覆盖成空白；
               * 快照里存在但实时列表缺失的新平台（如财联社）也一并保留。 */
              const snapByKey = new Map((fb ? fb.sources : []).map(s => [s.key, s]));
              const seen = new Set();
              const mergedSources = [];
              for (const s of ht.sources) {
                seen.add(s.key);
                if (s.items && s.items.length) mergedSources.push(s);
                else {
                  const prev = snapByKey.get(s.key);
                  mergedSources.push(prev && prev.items && prev.items.length
                    ? { ...s, items: prev.items, loading: false, error: null }
                    : s);
                }
              }
              if (fb) for (const ps of fb.sources) {
                if (!seen.has(ps.key)) mergedSources.push({ ...ps, loading: false, error: null });
              }
              mergedSources.sort((a, b) => (a.rank || 0) - (b.rank || 0));
              hotTopicsSources.value = mergedSources;
              hotTopicsMerged.value = buildMergedList(mergedSources);
              saveLocalHotTopicSnapshot(mergedSources);
              hotTopicsUpdated.value = new Date().toLocaleString('zh-CN', { hour12: false }) + '（实时）';
              htMode.value = 'live';
              htLiveNote.value = '';
              showToast(`已更新为最新实时抓取（${mergedSources.filter(s => (s.items || []).length).length} 个来源）`, 'success');
              return;
            }
          }
          if (usedSnapshot) {
            // 这是**正常回退**而非故障：主路径本来就是「服务端每 2 小时自动抓取的快照」，
            // 代理只是可选的真·实时增强。文案不写「不可用/失败」，避免被误读成功能坏了。
            htMode.value = 'history';
            htLiveNote.value = `实时增强源（代理）当前未连通，已展示最新自动抓取快照（${fb.date}，2 小时内自动更新）。`
              + '国内 *.workers.dev 常被拦截，可在「设置 → 新闻代理地址」换成自有域名；不配置也不影响使用。';
            showToast(`已展示最新自动抓取快照（${fb.date}）· 实时增强源（代理）未连通，不影响使用`, 'info');
          } else {
            htLiveNote.value = '';
            showToast('实时抓取不可用，且暂无可展示的快照；请检查代理地址或稍后重试', 'error');
          }
          return;
        }

        // 3) 未配置代理：快照即最终结果（合规免费，每 2 小时自动更新）
        if (usedSnapshot) {
          htLiveNote.value = '';
          showToast(`已加载最新自动抓取快照（${fb.date}，每 2 小时自动更新）`, 'success');
        } else {
          hotTopicsSources.value = (typeof HotTopics !== 'undefined' ? HotTopics.SOURCE_ORDER : [])
            .map(s => ({ ...s, items: [], loading: false, error: null }));
          htLiveNote.value = '';
          showToast('暂无可展示的快照；请稍后重试或配置代理', 'error');
        }
      } catch (e) {
        showToast('火热话题刷新失败：' + (e && e.message ? e.message : e), 'error');
      } finally {
        hotTopicsLoading.value = false;
      }
    }

    /**
     * 20261203a：每日话题「按时间窗实时补抓」。
     * 服务端快照每 2 小时才生成一次，GitHub Actions 偶发节流时会留下整段窗口空白；
     * 这里用浏览器可直连的实时快讯接口（同花顺 / 东方财富 / 格隆汇）按 [start, end) 抓取补齐，
     * 只负责「把真实新闻取回来」，不改变任何时间过滤、打分、筛选、预测口径。
     * 任一源失败都静默跳过，不影响其余源与快照结果。
     */
    async function fetchDailyLiveForWindow(wStartMs, wEndMs) {
      const HT = ht_();
      const proxies = String((D.settings && D.settings.proxyUrl) || '')
        .split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
      const tasks = [
        { key: 'ths', name: '同花顺', p: StockAPI.fetchThsLiveBriefs({ maxPages: 50, untilTime: wStartMs, endTime: wEndMs }) },
        { key: 'eastmoney', name: '东方财富', p: StockAPI.fetchEmLiveBriefs({ maxPages: 50, untilTime: wStartMs, endTime: wEndMs, proxyUrl: proxies[0] || '' }) },
        { key: 'gelonghui', name: '格隆汇', p: StockAPI.fetchGelonghuiLiveBriefsDirect(40, 50, { untilMs: wStartMs, endMs: wEndMs }) }
      ];
      const settled = await Promise.allSettled(tasks.map(t => t.p));
      const out = [];
      const win = { startMs: wStartMs, endMs: wEndMs };
      for (let i = 0; i < settled.length; i++) {
        const r = settled[i];
        if (!r || r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
        const meta = tasks[i];
        const order = (typeof HotTopics !== 'undefined' && Array.isArray(HotTopics.SOURCE_ORDER))
          ? HotTopics.SOURCE_ORDER.find(s => s.key === meta.key) : null;
        const seen = new Set();
        const items = [];
        r.value.forEach(it => {
          if (!it || !it.time) return;
          const k = (it.id != null ? 'i:' + it.id : 't:' + String(it.text || '') + '|' + it.time);
          if (seen.has(k)) return;
          seen.add(k);
          // 双保险：接口层已按窗口裁剪，这里再按同一口径精筛，区间外一条都不进列表
          if (HT && HT.itemInWin && !HT.itemInWin(it, win)) return;
          items.push(it);
        });
        if (items.length) out.push({
          rank: order ? order.rank : (i + 1),
          key: meta.key,
          name: order ? order.name : meta.name,
          color: order ? order.color : '#888888',
          items
        });
      }
      return out;
    }

    /**
     * 每日话题（时间段模式）：加载该时间段内跨天合并的火热话题。
     * 与统计分析同口径（15:00 换日、起止可改）：按窗口覆盖的日期逐个读快照，
     * 按源聚合、按条目时间戳精筛落在区间内的新闻，最后按源展示（每个源区间内按时间倒序）。
     * 20261203a：快照之外再按同一时间窗实时补抓一次，解决服务端定时抓取节流造成的整段空白。
     */
    async function refreshDailyTopics() {
      const HT = ht_();
      const ws = HT && HT.fromLocalInputValue ? HT.fromLocalInputValue(dailyWinStart.value) : null;
      const we = HT && HT.fromLocalInputValue ? HT.fromLocalInputValue(dailyWinEnd.value) : null;
      if (!ws || !we || ws.getTime() >= we.getTime()) {
        showToast('请先填写完整的统计开始时间与结束时间，且开始必须早于结束', 'error');
        return;
      }
      hotTopicsLoading.value = true;
      htDiag.value = { show: false, text: '', canUseLatest: false };
      _htDataMaxTs = 0;
      try {
        const wStartMs = ws.getTime(), wEndMs = we.getTime();
        const dates = HT.windowSnapshotDates(wStartMs, wEndMs);
        const bySource = new Map();      // 只保留设定时间范围内的条目
        let dayCount = 0;
        let skippedOut = 0;
        const loadedDates = [];
        const missingDates = [];
        for (const d of dates) {
          // 优先仓库内置最新快照（服务端每 2 小时生成，含新增来源如华尔街见闻）；
          // 本地缓存仅作离线回退，避免陈旧缓存（缺 wscn 等新增源）覆盖最新数据。
          let snap = null;
          try {
            const r = await fetch(`./data/hot-topics/${d}.json`, { cache: 'no-store' });
            if (r.ok) snap = await r.json();
          } catch (e) { /* 走本地回退 */ }
          if (!snap || !snap.sources) snap = getLocalHotTopicSnapshot(d);
          if (!snap || !snap.sources) { missingDates.push(d); continue; }
          dayCount++;
          loadedDates.push(d);
          /* 20261112b 时间范围硬约束（用户要求：子类新闻发生时间不得超出设定时间段）。
           * 快照里大量条目没有逐条 time（实测约 72% 为空）。只有该快照的整个自然日
           * 都完全落在 [窗口起点, 窗口终点) 内时，无时间戳条目才能被证明属于窗口；
           * 否则一律排除，绝不靠「取了哪一天的快照」反推新闻发生时刻。
           * 旧版还有「过滤后为空就回灌原始条目」的兜底，等于把段外新闻塞回页面，现已删除。 */
          const dayStart = HT.parseBriefTime ? HT.parseBriefTime(d + ' 00:00') : null;
          const dayEnd = dayStart == null ? null : dayStart + 86400000;
          const dayFullyInside = dayStart != null && dayStart >= wStartMs && dayEnd <= wEndMs;
          for (const s of snap.sources) {
            if (!bySource.has(s.rank)) {
              bySource.set(s.rank, { rank: s.rank, key: s.key, name: s.name, color: s.color, items: [] });
            }
            const all = (s.items || []);
            /* 20261202a：记录数据源里真正存在的最新时刻（不做过滤前判断），
             * 用于「窗口内 0 条」时告诉用户是数据源没覆盖，而不是逻辑出错。 */
            if (HT.parseBriefTime) {
              for (let i = 0; i < all.length; i++) {
                const t0 = all[i].time ? HT.parseBriefTime(all[i].time) : null;
                if (t0 != null && t0 > _htDataMaxTs) _htDataMaxTs = t0;
              }
            }
            const items = all.filter(it => {
              const ts = it.time && HT.parseBriefTime ? HT.parseBriefTime(it.time) : null;
              if (ts != null) return HT.inWindow(ts, wStartMs, wEndMs);
              return dayFullyInside;   // 无精确时间：仅整天在窗口内才可保留
            });
            skippedOut += all.length - items.length;
            bySource.get(s.rank).items.push(...items);
          }
        }

        /* 20261203a：实时补抓并按窗口合并。只叠加「有精确时间且落在窗口内」的新闻；
         * 快照已有的同一条（同 id 或同 文本+时间）不重复计入。 */
        let liveAdded = 0;
        let liveGroups = 0;
        try {
          const groups = await fetchDailyLiveForWindow(wStartMs, wEndMs);
          for (const g of groups) {
            let dst = bySource.get(g.rank);
            if (!dst) {
              dst = { rank: g.rank, key: g.key, name: g.name, color: g.color, items: [] };
              bySource.set(g.rank, dst);
            }
            const seen = new Set(dst.items.map(it => (it.id != null ? 'i:' + it.id : 't:' + String(it.text || '') + '|' + it.time)));
            g.items.forEach(it => {
              const k = (it.id != null ? 'i:' + it.id : 't:' + String(it.text || '') + '|' + it.time);
              if (seen.has(k)) return;
              seen.add(k);
              dst.items.push(it);
              liveAdded++;
              const t0 = it.time && HT.parseBriefTime ? HT.parseBriefTime(it.time) : null;
              if (t0 != null && t0 > _htDataMaxTs) _htDataMaxTs = t0;
            });
            if (g.items.length) liveGroups++;
          }
        } catch (e) { /* 实时源不可达时保留快照结果，不阻断展示 */ }
        const list = [...bySource.values()].sort((a, b) => a.rank - b.rank);
        /* 20261112c 最终保险：与统计分析同一条规则——每日话题列表里每一条新闻
         * 都必须能用逐条 time 证明落在设定窗口内，无时间/解析失败/窗口外一律不展示。 */
        if (HT.itemInWin) {
          const _w = { startMs: wStartMs, endMs: wEndMs };
          for (const s of list) {
            const before = s.items.length;
            s.items = s.items.filter(it => HT.itemInWin(it, _w));
            skippedOut += before - s.items.length;
          }
        }
        list.forEach(s => {
          s.items.sort((a, b) => (b.time || '').localeCompare(a.time || ''));
          s.loading = false;
          s.error = s.items.length ? null : '该时间段内无数据';
        });
        const skeleton = withSourceSkeleton(list);   // 20261108e：稳定显示 11 个平台
        hotTopicsSources.value = skeleton;
        hotTopicsMerged.value = buildMergedList(skeleton);
        const startStr = HT.fmtWindowCN(ws.getTime());
        const endStr = HT.fmtWindowCN(we.getTime());
        const dayNote = dayCount ? `覆盖 ${dayCount} 天` : '快照未覆盖';
        hotTopicsUpdated.value = `${startStr} - ${endStr}（${dayNote}${liveAdded ? ' + 实时补抓 ' + liveAdded + ' 条' : ''}，按时间段合并）`;
        _hotTopicsLoaded = true;
        const total = list.reduce((n, s) => n + s.items.length, 0);
        /* 20261113a：直接反馈「有几个平台在这个时间段里真正拿到了新闻」，
         * 便于一眼看出某个平台是否因抓取失败/无时间戳而缺席（状态提示，非口径说明）。 */
        const srcCount = list.filter(s => s.items.length).length;
        const srcNote = ` · ${srcCount}/${list.length || 11} 个平台有数据`;
        const skipNote = skippedOut ? `；已排除 ${skippedOut} 条不在时间段内/无精确时间的新闻` : '';
        if (!total) {
          /* 20261202a：区分「数据源没覆盖这段时间」和「有其他原因」。
           * 之前只弹一句 toast，用户看不出是抓取没更新还是前端坏了。 */
          let why = '';
          if (_htDataMaxTs && _htDataMaxTs < wStartMs) {
            why = `数据源目前最新只到 ${HT.fmtWindowCN(_htDataMaxTs)}，比本窗口起点（${startStr}）还早 —— `
              + '说明自动抓取还没覆盖这段时间（服务端每 2 小时一次，GitHub 偶发延迟），不是本页逻辑出错。';
          } else if (_htDataMaxTs) {
            why = `数据源最新到 ${HT.fmtWindowCN(_htDataMaxTs)}，但这段时间内没有可证明落在窗口里的条目`
              + (missingDates.length ? `；缺少 ${missingDates.join('、')} 的快照。` : '。');
          } else {
            why = '完全没有取到任何快照（data/hot-topics/*.json 不存在或为空），请稍后重试。';
          }
          why += `；本次已尝试同花顺 / 东方财富 / 格隆汇实时补抓，${liveGroups ? '实时源也未返回窗口内条目' : '实时源当前不可达'}。`;
          htDiag.value = { show: true, text: why, canUseLatest: _htDataMaxTs > 0 };
          showToast(`时间段（${startStr} - ${endStr}）内没有火热话题数据${skipNote}`, 'info');
        } else {
          htDiag.value = { show: false, text: '', canUseLatest: false };
          showToast(`已加载 ${startStr} - ${endStr} 的火热话题（${total} 条${srcNote}${liveAdded ? '，实时补抓 ' + liveAdded + ' 条' : ''}）${skipNote}`, 'success');
        }
      } catch (e) {
        showToast('每日话题刷新失败：' + (e && e.message ? e.message : e), 'error');
      } finally {
        hotTopicsLoading.value = false;
      }
    }

    /**
     * 进入「全球信息」页时自动加载（幂等）。
     * 顺序：本地快照 → 仓库内置最新快照（同源，不依赖代理）→ 已配代理才实时抓取。
     */
    // ===== 格隆汇每日快讯：日期清单 / 加载 / 分类展开 / 关键词高亮 =====
    /** 首次进入「全球信息」页时按需加载。
     *  只读同源静态快照做展示；但顶部「暂停」开关生效时，遵循既有约定「不发起任何自动请求」，
     *  改为在面板里给出「点击加载」按钮，由用户主动触发（主动点击不算自动刷新）。 */
    async function autoLoadBriefs() {
      if (_briefLoaded) return;
      if (autoRefreshPaused()) { briefPaused.value = true; return; }
      await loadBriefsNow();
    }
    /** 用户主动加载该日快讯（暂停状态下也可用） */
    async function loadBriefsNow() {
      _briefLoaded = true;
      briefPaused.value = false;
      await loadBriefDates();
      if (briefDate.value) await loadBriefs(briefDate.value, briefSourceName.value);
    }
    async function loadBriefDates() {
      try {
        const r = await fetch('./data/hot-topics/index.json', { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        const list = (j && Array.isArray(j.briefsDates))
          ? j.briefsDates.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
        briefDates.value = list;
        if (!list.length) { briefError.value = '服务端尚未生成快讯数据（定时任务每 2 小时抓取一次）'; return; }
        if (!briefDate.value || list.indexOf(briefDate.value) < 0) briefDate.value = list[0];
      } catch (e) {
        briefError.value = '快讯日期清单加载失败：' + (e && e.message ? e.message : e);
      }
    }
    /** 按来源选择快讯数据文件：格隆汇沿用历史遗留文件名 briefs-日期.json；
     *  其它来源（今日头条 / 财联社 …）各自独立成文件 briefs-来源-日期.json，
     *  这样切换来源真正加载对应平台的数据，而不是永远显示格隆汇。 */
    function briefFileForSource(source, date) {
      const s = String(source || '').trim();
      if (!s || s === '格隆汇') return `./data/hot-topics/briefs-${date}.json`;
      return `./data/hot-topics/briefs-${encodeURIComponent(s)}-${date}.json`;
    }
    async function loadBriefs(date, source) {
      if (!date) return;
      const src = String(source || briefSourceName.value || '格隆汇');
      briefLoading.value = true;
      briefError.value = '';
      try {
        // 实时来源（同花顺 / 东方财富）：直接拉最新快讯；按所选日期过滤，无匹配则展示最近全部并提示
        if (LIVE_BRIEF_SOURCES.has(src)) {
          // untilTime=所选日期 0 点（固定 +08:00，与快讯 time 的北京口径一致），翻页覆盖到该日为止；
          // 所选日期超出接口缓冲深度（东财约 9 天 / 同花顺约 2~3 周）时展示最新快讯并提示。
          const dayStart = Date.parse(date + 'T00:00:00+08:00');
          const items = await fetchLiveBySource(src, {
            untilTime: dayStart, maxPages: 30,
            proxyUrl: (D.settings && D.settings.proxyUrl) || ''
          });
          if (!items.length) {
            briefItems.value = [];
            briefError.value = `「${src}」实时快讯暂时拉取为空，请稍后重试`;
            return;
          }
          const onDate = items.filter(it => (it.time || '').slice(0, 10) === date);
          briefItems.value = onDate.length ? onDate : items;
          briefError.value = onDate.length
            ? ''
            : `「${src}」为实时快讯（最近 ${items.length} 条），所选日期 ${date} 无历史快照，已展示最新快讯。`;
          return;
        }
        const r = await fetch(briefFileForSource(src, date), { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        briefItems.value = Array.isArray(j.items) ? j.items : [];
        if (!briefItems.value.length) {
          // 该来源当天无数据：明确告知，而不是默默回退到格隆汇
          briefError.value = src === '格隆汇'
            ? `${date} 暂无快讯数据`
            : `「${src}」快讯数据源暂未接入（已提交定时抓取，换个日期或稍后重试）`;
        }
      } catch (e) {
        briefItems.value = [];
        briefError.value = src === '格隆汇'
          ? `${date} 快讯加载失败：` + (e && e.message ? e.message : e)
          : `「${src}」快讯数据源暂未接入（已提交定时抓取，换个日期或稍后重试）`;
      } finally {
        briefLoading.value = false;
      }
    }
    function onBriefDateChange() {
      clearBriefWindow();                 // 手动选日期 = 回到「该日全部」，退出闭市周期视图
      loadBriefs(briefDate.value);
    }

    /* ---------- 闭市周期刷新（按股票收盘时刻切分，不按自然日） ----------
     * 口径（用户指定）：
     *   · 当天 15:00 以前刷新 → 统计 [昨天 15:00, 今天 15:00] 区间（此刻尚未到 15:00，
     *     实际可见数据即 [昨天 15:00, 现在]）
     *   · 当天 15:00 以后刷新 → 统计 [今天 15:00, 刷新时刻]
     * 统一表述：窗口起点 = 最近一个「已经过去」的 15:00（收盘时刻），窗口终点 = 现在。
     * 这样 15:00 之后刷新拿到的是「今日收盘以来」的消息，15:00 之前刷新拿到的是
     * 「昨日收盘以来」的消息（含隔夜与盘前），严格贴合 15:00 闭市 → 次日 9:26 开市的节奏。
     */
    /** 计算闭市周期窗口；返回 { start, end } 两个 Date（可注入 now 便于测试） */
    function briefCloseWindow(now) {
      const n = now ? new Date(now) : new Date();
      const start = new Date(n.getFullYear(), n.getMonth(), n.getDate(), 15, 0, 0, 0);
      // 今天 15:00 还没到 → 上一个周期从昨天 15:00 起算
      if (n.getTime() < start.getTime()) start.setDate(start.getDate() - 1);
      return { start: start, end: n };
    }
    /** 退出闭市周期视图，回到「按日」查看 */
    function clearBriefWindow() {
      briefWindow.on = false;
      briefWindow.start = '';
      briefWindow.end = '';
      briefWindowItems.value = [];
      // 「上期」对比数据（上一个等长窗口 / 上次对比周期）只在闭市周期窗口视图有意义：
      // 回到按日视图后若不清空，「数 = 本期 − 上期」会拿本日全天的数去减一个已失效窗口的数 → 清空后显示「—」
      prevBriefItems.value = [];
      lastBriefItems.value = [];
      _prevKey = '';
      _lastKey = '';
    }
    /** 拉取某日快讯文件；文件不存在或拉取失败都返回空数组（跨天合并时允许缺一天） */
    async function fetchBriefsFile(date, source) {
      try {
        const r = await fetch(briefFileForSource(source, date), { cache: 'no-store' });
        if (!r.ok) return [];
        const j = await r.json();
        return Array.isArray(j.items) ? j.items : [];
      } catch (e) {
        return [];
      }
    }
    // 实时快讯直连抓取 + 5 分钟节流缓存（20260930i：不再依赖代理 Worker；格隆汇 v4 接口已放开 CORS *）
    let _liveCache = [];
    let _lastLiveFetchTs = 0;
    let _liveJustFetched = false;
    function resetLiveFetch() { _liveCache = []; _lastLiveFetchTs = 0; _liveJustFetched = false; }
    function liveFetchInfo() { return { ts: _lastLiveFetchTs, cacheLen: _liveCache.length, ageSec: _lastLiveFetchTs ? Math.round((Date.now() - _lastLiveFetchTs) / 1000) : -1 }; }
    const LIVE_THROTTLE_MS = 5 * 60 * 1000;   // 距上次实拉取超过 5 分钟才重新抓取，期间复用缓存
    // 同花顺实时快讯：同样做 5 分钟节流缓存（与格隆汇同理；浏览器直连同花顺 CORS 已放开）
    let _thsLiveCache = [];
    let _thsLastLiveFetchTs = 0;
    // 20261016e：缓存键改为「窗口起点:终点」复合串——只按起点键会在「同起点改终点」时复用错窗口的缓存
    let _thsCacheWinKey = '';
    let _thsLiveJustFetched = false;
    function resetThsLiveFetch() { _thsLiveCache = []; _thsLastLiveFetchTs = 0; _thsCacheWinKey = ''; _thsLiveJustFetched = false; }
    // 东方财富实时快讯：JSONP 翻页取数，同样 5 分钟同窗节流（与同花顺同款语义）
    let _emLiveCache = [];
    let _emLastLiveFetchTs = 0;
    let _emCacheWinKey = '';
    let _emLiveJustFetched = false;
    function resetEmLiveFetch() { _emLiveCache = []; _emLastLiveFetchTs = 0; _emCacheWinKey = ''; _emLiveJustFetched = false; }
    /**
     * 按「新闻统计开始时间 ~ 结束时间」窗口实时抓取快讯（20261016e）。
     * 口径（用户指定）：刷新时的此刻重新抓取，只抓 [winStartMs, winEndMs] 区间内的新闻，
     * 区间外新闻不获取、不参与计算：
     *   · untilTime = 窗口起点：翻页到更旧即停（不再往回拉历史）；
     *   · endTime   = 窗口终点：晚于它的条目不入列。
     * 格隆汇 v4 / 同花顺 / 东财都是「从最新往回翻」的接口，窗口终点在过去时，
     * 最新若干页必然落在窗口外——这些页的 HTTP 拉取无法跳过，但其条目不会被纳入结果。
     * @param {number} winStartMs 窗口起点(ms)
     * @param {boolean} [force=false] true=用户主动刷新，绕过 5 分钟节流强制重拉
     * @param {number} [winEndMs=0] 窗口终点(ms)；0 表示不设上界（兼容旧调用）
     */
    async function fetchLiveBriefsForWindow(winStartMs, force = false, winEndMs = 0) {
      const winStart = winStartMs || 0;
      const winEnd = winEndMs || 0;
      const winOpts = { untilTime: winStart, endTime: winEnd };
      if (briefSourceName.value === '东方财富') {
        const now = Date.now();
        _emLiveJustFetched = false;
        const key = winStart + ':' + winEnd;
        // 同窗口 5 分钟内复用缓存；窗口变了（含只改终点）则重新翻页抓取（避免宽窗口拿到的是窄窗口缓存的子集）
        if (_emLiveCache.length && _emCacheWinKey === key && !force && now - _emLastLiveFetchTs < LIVE_THROTTLE_MS) return _emLiveCache;
        let items = [];
        // 翻页直到接口缓冲到底 / 翻过窗口起点 / 达到安全阀（maxPages=50，覆盖约 9 天缓冲）
        try {
          items = await fetchLiveBySource('东方财富', Object.assign({
            maxPages: 50,
            proxyUrl: (D.settings && D.settings.proxyUrl) || ''
          }, winOpts));
        } catch (e) { items = []; }
        if (items.length) { _emLiveCache = items; _emCacheWinKey = key; _emLastLiveFetchTs = now; _emLiveJustFetched = true; }
        return _emLiveCache;
      }
      if (briefSourceName.value === '同花顺') {
        const now = Date.now();
        _thsLiveJustFetched = false;
        const key = winStart + ':' + winEnd;
        // 同窗口 5 分钟内复用缓存；窗口变了（含只改终点）则重新翻页抓取（避免宽窗口拿到的是窄窗口缓存的子集）
        if (_thsLiveCache.length && _thsCacheWinKey === key && !force && now - _thsLastLiveFetchTs < LIVE_THROTTLE_MS) return _thsLiveCache;
        let items = [];
        // 翻页直到接口缓冲到底 / 翻过窗口起点 / 达到安全阀；解除原 page=1 的 200 条截断
        try { items = await StockAPI.fetchThsLiveBriefs(Object.assign({ maxPages: 50 }, winOpts)); } catch (e) { items = []; }
        if (items.length) { _thsLiveCache = items; _thsCacheWinKey = key; _thsLastLiveFetchTs = now; _thsLiveJustFetched = true; }
        return _thsLiveCache;
      }
      if (briefSourceName.value !== '格隆汇') return [];
      const now = Date.now();
      _liveJustFetched = false;
      if (_liveCache.length && !force && now - _lastLiveFetchTs < LIVE_THROTTLE_MS) {
        return _liveCache;   // 5 分钟内：直接复用，避免重复抓取（force=true 时用户主动刷新，强制重拉）
      }
      // 直连（CORS 已放开，无需代理）；untilMs=窗口起点（翻到更旧即停）、endMs=窗口终点（更新的不入列）
      // 20261016f：maxPages 12→40——格隆汇服务端每页硬封顶 15 条，12 页只能覆盖约 5 小时，
      // 窗口起点附近（如 15:00→15:56）的新闻会因页数用尽而漏抓；40 页 ≈ 20 小时，配合 untilMs 提前停
      let items = [];
      try { items = await StockAPI.fetchGelonghuiLiveBriefsDirect(40, 50, { untilMs: winStart, endMs: winEnd }); } catch (e) { items = []; }
      // 直连失败（极端网络）则回退代理（若已配）
      if (!items.length) {
        const proxyUrl = String((D.settings && D.settings.proxyUrl) || '')
          .split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)[0] || '';
        if (proxyUrl) {
          try { items = await StockAPI.fetchGelonghuiLiveBriefs(proxyUrl, 40, { untilMs: winStart, endMs: winEnd }); } catch (_) { items = []; }
        }
      }
      if (items.length) { _liveCache = items; _lastLiveFetchTs = now; _liveJustFetched = true; }
      return _liveCache;
    }

    /**
     * 用户主动「刷新（闭市周期）」：以「新闻统计开始时间 ~ 结束时间」为区间，
     * 在刷新时的此刻重新抓取新闻（实时接口 + 窗口覆盖天的仓库快照），
     * 只保留区间内的新闻参与统计计算，区间外新闻不纳入（20261016e）。
     * 实时接口按 [start, end] 双界抓取（翻到窗口起点即停、晚于终点的条目不入列）；
     * 仓库快照按「天」成文件、只能整份拉取，故按窗口交集的自然日取最小文件集，再由条级时间戳精筛。
     * 属于用户主动触发，因此顶部「暂停自动刷新」开关生效时依然可用（与「📥 加载该日快讯」同理）。
     */
    async function refreshBriefCloseWindow() {
      if (briefLoading.value) return;
      // batch16：起止时间改为可编辑；没填 / 填错时给出明确提示，不再悄悄用默认值
      const HT = ht_();
      let s = HT && HT.fromLocalInputValue ? HT.fromLocalInputValue(briefWinStart.value) : null;
      let e = HT && HT.fromLocalInputValue ? HT.fromLocalInputValue(briefWinEnd.value) : null;
      if (!s || !e) { showToast('请先填写完整的统计开始时间与结束时间', 'error'); return; }
      if (s.getTime() >= e.getTime()) { showToast('统计开始时间必须早于结束时间', 'error'); return; }
      const w = { start: s, end: e };
      const startStr = fmtDateTime(w.start);   // 'YYYY-MM-DD HH:mm'，与快讯 time 字段同格式
      const endStr = fmtDateTime(w.end);
      // 以 15:00 换日后窗口可能跨自然日，把覆盖到的每一天都拉来再按时间戳精筛
      const days = (HT && HT.windowSnapshotDates) ? HT.windowSnapshotDates(s.getTime(), e.getTime()) : [];
      if (!days.length) {
        days.push(fmtDate(w.start));
        const endDay = fmtDate(w.end);
        if (days.indexOf(endDay) < 0) days.push(endDay);
      }

      briefLoading.value = true;
      briefError.value = '';
      briefPaused.value = false;
      _briefLoaded = true;
      try {
        // 实时叠加（20260930i → 20261016e）：刷新时的此刻重新抓取，
        // 且只抓 [窗口起点, 窗口终点] 区间内的快讯（untilTime 翻到即停、endTime 晚于终点不入列），
        // 区间外新闻不获取、不参与计算；5 分钟内重复刷新复用缓存（force=true 已强制重拉）。
        const liveItems = await fetchLiveBriefsForWindow(w.start.getTime(), true, w.end.getTime());
        const chunks = await Promise.all(days.map(d => fetchBriefsFile(d, briefSourceName.value)));
        // 20261016f：toast 明示「最新一条时间」——实时条目为倒序（最新在前），
        // 用户可据此确认刷新确实在「此刻」重新抓了（两次刷新若此时间相同，说明期间接口无新快讯）
        const liveNewest = (liveItems && liveItems.length) ? String(liveItems[0].time || '') : '';
        if ((_liveJustFetched || _thsLiveJustFetched || _emLiveJustFetched) && liveItems.length) {
          showToast(`已实时拉取${briefSourceName.value}最近 ${liveItems.length} 条快讯（最新一条 ${liveNewest}）`, 'success');
        }
        // 记录每个拉取日是否有数据（用于回退到「最近真正有数据的一天」）
        const daysWithData = [];
        chunks.forEach((list, i) => { if (list && list.length) daysWithData.push(days[i]); });
        // 用仓库 index.json 的真实日期清单补齐 briefDates（绝不拿窗口推算出的未来日期当回退目标）
        if (!briefDates.value.length) await loadBriefDates();
        const merged = [];
        chunks.forEach(list => list.forEach(it => { if (it && it.time) merged.push(it); }));
        // 叠加实时条目（按 id 去重，快照里已有的不再重复计）
        const seenKey = new Set(merged.map(it => (it.id != null ? 'i:' + it.id : 't:' + it.text + '|' + it.time)));
        let liveAdded = 0;
        (liveItems || []).forEach(it => {
          if (!it || !it.time) return;
          const k = (it.id != null ? 'i:' + it.id : 't:' + it.text + '|' + it.time);
          if (seenKey.has(k)) return;
          seenKey.add(k);
          merged.push(it);
          liveAdded++;
        });
        const inWin = merged
          .filter(it => {
            const t = String(it.time);
            // 20261112b：统一为闭开区间 [start, end)，与 inWindow / briefActiveWindow 一致，
            // 避免「恰好等于结束时间」的一条在快讯列表里保留、在子类统计里被剔除。
            return t >= startStr && t < endStr;
          })
          .sort((a, b) => String(b.time).localeCompare(String(a.time)));
        briefWindowItems.value = inWin;
        // batch73fix：「昨」窗口自动跟随「今」窗口推导 = [今开始 − 时长, 今开始]，
        // 与 batch55「数/增」的前一周期保持同一口径，确保「昨」永远是「新闻统计开始时间」紧邻的前一个周期，
        // 不再锚定到当前日期的闭市（否则改了「新闻统计开始时间」后「昨」会落到错误时段甚至为空）。
        if (HT && HT.toLocalInputValue) {
          const len = w.end - w.start;
          const prevStart = new Date(w.start.getTime() - len);
          briefPrevWinStart.value = HT.toLocalInputValue(prevStart);
          briefPrevWinEnd.value = HT.toLocalInputValue(w.start);
        }
        if (!inWin.length) {
          // 修复：窗口内无快讯时，回退到「最近一天真正有数据的日期」。
          // 旧逻辑曾把窗口推算出的未来日期（如明天）当 latest，导致回退到一个 404 空文件、页面全空。
          if (!briefDates.value.length) await loadBriefDates();
          const todayStr = fmtDate(new Date());
          const cands = [...new Set([...(briefDates.value || []), ...daysWithData.slice().reverse()])]
            .filter(d => d && d <= todayStr);
          const latest = cands[0];
          briefWindowItems.value = [];
          briefWindow.on = false;                 // 关键：停留在「按日」视图，展示最近有数据的快照
          Object.keys(briefUi.open).forEach(k => { briefUi.open[k] = false; });
          if (latest) {
            briefDate.value = latest;
            await loadBriefs(latest);
            briefError.value = `闭市周期（${startStr} → ${endStr}）内暂无可显示快讯；已为你展示最近有数据的快照（${latest}）。如需更早数据，请用上方「日期」或调整「新闻统计开始时间」。`;
            showToast(`该时间段暂无快讯，已展示最近有数据的快照（${latest}）`, 'info');
          } else {
            briefError.value = `闭市周期（${startStr} → ${endStr}）内没有快讯；可换用上方日期查看整日快讯`;
          }
        } else {
          briefWindow.on = true;
          briefWindow.start = startStr;
          briefWindow.end = endStr;
          Object.keys(briefUi.open).forEach(k => { briefUi.open[k] = false; });   // 换窗口后分类先收起
          const hrs = (w.end - w.start) / 3600000;
          showToast(`已刷新：${startStr} → ${endStr}（约 ${hrs.toFixed(1)} 小时）共 ${inWin.length} 条${liveAdded ? '，其中实时叠加 ' + liveAdded + ' 条（最新一条 ' + liveNewest + '）' : ''}；仅统计该区间内新闻，区间外不纳入`, 'success');
        }
        // 窗口状态（briefWindow）已落定后再重算「数/增」(batch55) 与「昨」(batch73)，
        // 这样 batch55 的前一周期会跟随「今」窗口推导（与「昨」同一口径），不会再错用默认闭市窗口。
        loadPrevBriefStats();   // batch55：闭市周期窗口变化后，重算「上一个等长窗口」用于 序/增/数
        loadLastBriefStats();    // batch73：同步拉取「上次」对比周期（「昨」排名窗口，现已自动跟随「今」）
      } catch (e) {
        briefWindowItems.value = [];
        briefError.value = '闭市周期刷新失败：' + (e && e.message ? e.message : e);
      } finally {
        briefLoading.value = false;
      }
    }

    function toggleBriefCat(key, mode) {
      const k = (mode ? mode + '::' : '') + key;
      briefUi.open[k] = !briefUi.open[k];
      if (briefUi.open[k] && !briefUi.limit[k]) briefUi.limit[k] = 30;
    }
    function moreBriefNews(key, mode) {
      const k = (mode ? mode + '::' : '') + key;
      briefUi.limit[k] = (briefUi.limit[k] || 30) + 50;
    }
    /** 关键词高亮：先转义再包 <mark>，避免把外部快讯正文当 HTML 执行 */
    function escapeHtml(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      }[c]));
    }
    function hlBrief(text) {
      // 先剥掉「格隆汇9月16日｜」这类统一前缀（与统计口径一致），再转义、再高亮
      const clean = (typeof HotTopics !== 'undefined' && HotTopics.cleanBriefText)
        ? HotTopics.cleanBriefText(text) : String(text == null ? '' : text);
      const safe = escapeHtml(clean);
      const kw = briefKeyword.value.trim();
      if (!kw) return safe;
      const esc = escapeHtml(kw).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      try { return safe.replace(new RegExp(esc, 'gi'), m => `<mark>${m}</mark>`); }
      catch (e) { return safe; }
    }
    /* 20261111e：AI 情绪标签版本号。AI 批次异步写入 HotTopics 全局缓存后 bump，
     * 让所有依赖 sentiment 的 computed / 模板重新求值（缓存本身不是 Vue 响应式对象）。 */
    const aiSentiVersion = ref(0);
    const aiSentiBusy = ref(false);
    const aiSentiDone = ref(0);
    const aiSentiTotal = ref(0);
    const aiSentiError = ref('');
    /* 20261112d：概念级 AI 判定（「这批新闻对【半导体】整体是利好还是利空」） */
    const aiConceptVersion = ref(0);
    const aiConceptBusy = ref(false);
    const aiConceptDone = ref(0);
    const aiConceptTotal = ref(0);
    const aiConceptDiff = ref(0);
    const aiConceptError = ref('');

    /**
     * 20261112b：当前「设定的时间范围」闭开区间，所有子类统计 / 明细 / 着色统一以此为准。
     *  · 窗口视图（跨天合并）= briefWinStart ~ briefWinEnd；
     *  · 按日视图 = 所选日期 00:00 ~ 次日 00:00（该日的「设定范围」就是这一整天）。
     */
    function briefActiveWindow() {
      const HT = ht_();
      if (!HT || !HT.fromLocalInputValue || !HT.parseBriefTime) return null;
      if (briefWindow.on) {
        const s = HT.fromLocalInputValue(briefWinStart.value), e = HT.fromLocalInputValue(briefWinEnd.value);
        return (s && e && s.getTime() < e.getTime()) ? { startMs: s.getTime(), endMs: e.getTime() } : null;
      }
      const d = String(briefDate.value || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
      const s = HT.parseBriefTime(d + ' 00:00');
      return s == null ? null : { startMs: s, endMs: s + 86400000 };
    }
    /** 当前展示的数据源：闭市周期窗口优先（跨天合并），否则为所选那天的全部快讯。
     *  20261112b：再加一层硬约束——无逐条时间戳、或落在设定范围之外的新闻一律剔除，
     *  保证「全部快讯 / 子类计数 / 子类展开明细 / 红绿着色」用的是同一批窗口内新闻。 */
    const briefBase = computed(() => {
      const HT = ht_();
      const raw = briefWindow.on ? briefWindowItems.value : briefItems.value;
      const w = briefActiveWindow();
      if (!HT || !w || !HT.parseBriefTime || !HT.inWindow) return raw;
      return raw.filter(it => {
        const t = HT.parseBriefTime(it && it.time);
        return t != null && HT.inWindow(t, w.startMs, w.endMs);
      });
    });
    /** batch-senti：每日快讯「共 N 条」总体的多空倾向（利好→红 / 利空→绿），与分类条数同源逻辑 */
    const briefSenti = computed(() => {
      void aiSentiVersion.value;   // AI 标签就绪后重算
      return (typeof HotTopics !== 'undefined' && HotTopics.computeCategorySentiment)
        ? HotTopics.computeCategorySentiment(briefBase.value || []) : 'neutral';
    });
    /** 多空倾向 → 着色 class：利好(bull)→红 / 利空(bear)→绿 / 中性→空（沿用默认/维度色） */
    function sentiClass(s) {
      if (s === 'bull') return 'senti-bull';
      if (s === 'bear') return 'senti-bear';
      return '';
    }
    /** 火热话题某来源的条数多空倾向（受分类筛选影响时取筛选后的集合） */
    function srcSenti(s) {
      void aiSentiVersion.value;   // 模板渲染期读取 → AI 标签就绪后自动重染
      const arr = (s && (s.filteredItems || s.items)) || [];
      return (typeof HotTopics !== 'undefined' && HotTopics.computeCategorySentiment)
        ? HotTopics.computeCategorySentiment(arr) : 'neutral';
    }
    /** 关键词命中判定（正文 / 关联股票 / 关联主题都参与匹配；空关键词视为全部命中）。
     *  本期统计与「上期」对比统计共用，保证搜索状态下两期口径一致。 */
    function briefKeywordHit(it, kw) {
      const k = String(kw || '').toLowerCase();
      if (!k) return true;
      return String(it.text || '').toLowerCase().includes(k) ||
        (it.stocks || []).some(s => String(s).toLowerCase().includes(k)) ||
        (it.subjects || []).some(s => String(s).toLowerCase().includes(k));
    }
    /** 关键词过滤（正文 / 关联股票 / 关联主题都参与匹配） */
    const briefFiltered = computed(() => {
      const kw = briefKeyword.value.trim();
      if (!kw) return briefBase.value;
      return briefBase.value.filter(it => briefKeywordHit(it, kw));
    });
    const briefSearching = computed(() => !!briefKeyword.value.trim());

    /* ============================================================
     * 20261111e：AI 情绪判断 —— 子类红绿着色的判据来源
     *  ① 取「当前时间段内」的全部快讯（与子类统计同口径，关键词过滤后），正文去重；
     *  ② 按 25 条一批交给已配置的 OpenAI 兼容接口，逐条判 bull / bear / neutral；
     *  ③ 标签写入 HotTopics 全局缓存，所有子类 / 三维度 / 统计分析 / 新闻追踪共用；
     *  ④ 每批完成即 bump aiSentiVersion + 重算统计分析，界面渐进变红/绿；
     *  ⑤ 未配置 AI 时不发起任何请求，完全沿用原关键词着色（功能不回退）。
     *  缓存只存正文哈希与标签（不含正文），持久化在 localStorage，换时间段不重复计费。
     * ============================================================ */
    const AI_SENTI_CACHE_KEY = 'stock-news-tracker-ai-senti-v1';
    const AI_SENTI_BATCH = 25;
    let _aiSentiTimer = null;
    let _aiSentiGen = 0;            // 代次：时间段变化时作废旧批次写入
    let _aiSentiInFlight = false;

    function loadAiSentiCache() {
      const HT = ht_();
      if (!HT || !HT.importAiSenti) return;
      try {
        const raw = localStorage.getItem(AI_SENTI_CACHE_KEY);
        if (!raw) return;
        const pairs = JSON.parse(raw);
        if (Array.isArray(pairs)) HT.importAiSenti(pairs);
      } catch (e) { /* 缓存损坏则忽略 */ }
    }
    function saveAiSentiCache() {
      const HT = ht_();
      if (!HT || !HT.exportAiSenti) return;
      try {
        const pairs = HT.exportAiSenti();
        localStorage.setItem(AI_SENTI_CACHE_KEY, JSON.stringify(pairs.slice(-8000))); // 限制体积
      } catch (e) { /* 配额不足则忽略 */ }
    }
    function clearAiSentimentCache() {
      const HT = ht_();
      if (HT && HT.clearAiSenti) HT.clearAiSenti();
      try { localStorage.removeItem(AI_SENTI_CACHE_KEY); } catch (e) {}
      aiSentiDone.value = 0; aiSentiTotal.value = 0; aiSentiError.value = '';
      aiSentiVersion.value++;
      refreshAnalysisSentiment();
    }

    function buildAiSentiMessages(batch) {
      const lines = batch.map((it, i) =>
        (i + 1) + '. ' + String(it.text || '').replace(/\s+/g, ' ').slice(0, 180)).join('\n');
      return [
        { role: 'system', content: '你是资深 A 股财经分析师，只输出结构化标签，不解释、不寒暄。' },
        { role: 'user', content:
          '下面是 ' + batch.length + ' 条财经快讯。请逐条判断它对所涉及的 A 股板块 / 公司 / 概念的短期情绪方向：\n' +
          'bull = 偏利好（业绩增长、中标、提价、扩产、政策扶持、需求旺盛、技术突破、回购增持等）\n' +
          'bear = 偏利空（业绩下滑、亏损、减持、被查、事故、制裁、需求走弱、价格下跌、延期等）\n' +
          'neutral = 中性（纯事实陈述、日程、人事任免、无明显方向的数据披露）\n\n' +
          '严格逐行输出，行号与输入一一对应，格式为「行号:标签」，不要输出任何其它内容：\n' +
          '1:bull\n2:bear\n3:neutral\n...\n\n快讯：\n' + lines }
      ];
    }
    /** 容错解析：接受 "1:bull" / "1：bear" / "1 = neutral" / 逗号分隔等多种返回形态 */
    function parseAiSentiLabels(content, n) {
      const out = new Array(n).fill('');
      const re = /(\d+)\s*[:：=]\s*(bull|bear|neutral)/gi;
      let m;
      while ((m = re.exec(String(content || '')))) {
        const i = parseInt(m[1], 10) - 1;
        if (i >= 0 && i < n) out[i] = m[2].toLowerCase();
      }
      return out;
    }

    /** 统计分析面板是「一次性赋值」而非 computed，AI 标签就绪后需显式重算 sentiment */
    function refreshAnalysisSentiment() {
      const HT = ht_();
      if (!HT || !analysisResult.value || !_analysisFlat.length) return;
      try {
        analysisResult.value.siteStats = (siteStatsDim.value === 'cat7')
          ? HT.siteCategoryStats(_analysisFlat)
          : HT.siteThemeStats(_analysisFlat, siteStatsDim.value);
        const fresh = HT.themeStats(_analysisFlat);
        const fmap = Object.create(null);
        for (const d of fresh) fmap[d.key] = d;
        analysisResult.value.themeStats = analysisResult.value.themeStats.map(d => {
          const f = fmap[d.key];
          if (!f) return d;
          const tmap = Object.create(null);
          for (const t of (f.topics || [])) tmap[t.name] = t;
          return Object.assign({}, d, {
            sentiment: f.sentiment,
            topics: (d.topics || []).map(t => {
              const ft = tmap[t.name];
              return ft ? Object.assign({}, t, { sentiment: ft.sentiment }) : t;
            })
          });
        });
      } catch (e) { /* 重算失败不影响主流程 */ }
    }

    /** 主入口：把当前时间段内尚未判断的新闻批量送 AI；返回本次新增标签数 */
    async function runAiSentimentBatch() {
      const HT = ht_();
      // 20261111g：纯本地模式下零 AI 请求（不发任何大模型调用、也不产生费用）
      if (!HT || !HT.getAiSenti || !aiConfigured.value || sentimentMode.value !== 'ai') return 0;
      const gen = ++_aiSentiGen;      // 每次调用都推进代次，旧批次写入立即作废
      if (_aiSentiInFlight) return 0; // 旧任务退出后由 finally 用最新代次重跑
      const all = (briefFiltered.value || []).filter(it => it && it.text);
      const pending = [];
      const seen = Object.create(null);
      for (const it of all) {
        if (HT.getAiSenti(it.text)) continue;
        const k = HT.aiSentiKey(it.text);
        if (seen[k]) continue;
        seen[k] = 1;
        pending.push(it);
      }
      if (!pending.length) {
        aiSentiDone.value = all.length; aiSentiTotal.value = all.length;
        return 0;
      }
      const batches = [];
      for (let i = 0; i < pending.length; i += AI_SENTI_BATCH) batches.push(pending.slice(i, i + AI_SENTI_BATCH));
      aiSentiBusy.value = true;
      aiSentiError.value = '';
      aiSentiTotal.value = pending.length;
      aiSentiDone.value = 0;
      _aiSentiInFlight = true;
      let cursor = 0, wrote = 0, lastErr = '';
      const worker = async () => {
        while (cursor < batches.length && gen === _aiSentiGen) {
          const batch = batches[cursor++];
          try {
            const res = await callOpenAICompat(buildAiSentiMessages(batch), { timeoutMs: 45000, maxTokens: 900 });
            if (!res.ok) { lastErr = res.error || 'AI 请求失败'; continue; }
            const labels = parseAiSentiLabels(res.content, batch.length);
            const entries = [];
            for (let i = 0; i < batch.length; i++) {
              if (labels[i]) entries.push({ text: batch[i].text, sentiment: labels[i] });
            }
            if (entries.length && gen === _aiSentiGen) {
              wrote += HT.setAiSentiBatch(entries);
              aiSentiDone.value = Math.min(pending.length, aiSentiDone.value + entries.length);
              saveAiSentiCache();
              aiSentiVersion.value++;       // 触发所有依赖 sentiment 的 computed / 模板重染
              refreshAnalysisSentiment();   // 统计分析面板显式重算
            }
          } catch (e) { lastErr = (e && e.message) ? e.message : String(e); }
        }
      };
      try {
        await Promise.all([worker(), worker(), worker()]);
      } finally {
        _aiSentiInFlight = false;
        if (gen === _aiSentiGen) {
          aiSentiBusy.value = false;
          aiSentiError.value = wrote ? '' : (lastErr || 'AI 未返回可解析的标签');
        } else {
          // 期间时间段/配置变了 → 用最新数据再跑一轮
          clearTimeout(_aiSentiTimer);
          _aiSentiTimer = setTimeout(() => { runAiSentimentBatch().catch(() => {}); }, 100);
        }
      }
      return wrote;
    }

    /* ============================================================
     * 20261112d：概念级 AI 判定 —— 让「🤖 大模型」真正按子概念判断
     *  旧实现只有「新闻级」标签（一条新闻一个方向、按正文哈希全局共享），既无法表达
     *  「同一条新闻对不同板块方向相反」，也会在 AI 未配置 / 调用失败时静默回退关键词词典，
     *  于是用户点「大模型」后颜色几乎不变。这里对每个同名子概念（三栏合并后的统一新闻桶）
     *  单独问一次模型：「这批新闻整体对该概念是利好 / 利空 / 分化」，按 概念名+时间窗口 缓存。
     * ============================================================ */
    const AI_CONCEPT_CACHE_KEY = 'stock-news-tracker-ai-concept-v1';
    const AI_CONCEPT_BATCH = 8;
    let _aiConceptTimer = null;
    let _aiConceptGen = 0;
    let _aiConceptInFlight = false;

    function loadAiConceptCache() {
      const HT = ht_();
      if (!HT || !HT.importAiConcept) return;
      try {
        const raw = localStorage.getItem(AI_CONCEPT_CACHE_KEY);
        if (raw) HT.importAiConcept(JSON.parse(raw));
      } catch (e) { /* 缓存损坏则忽略 */ }
    }
    function saveAiConceptCache() {
      const HT = ht_();
      if (!HT || !HT.exportAiConcept) return;
      try { localStorage.setItem(AI_CONCEPT_CACHE_KEY, JSON.stringify(HT.exportAiConcept().slice(-4000))); }
      catch (e) { /* 配额不足则忽略 */ }
    }
    function clearAiConceptCache() {
      const HT = ht_();
      if (HT && HT.clearAiConcept) HT.clearAiConcept();
      try { localStorage.removeItem(AI_CONCEPT_CACHE_KEY); } catch (e) {}
      aiConceptDone.value = 0; aiConceptTotal.value = 0; aiConceptDiff.value = 0;
      aiConceptError.value = '';
      aiConceptVersion.value++;
    }
    function buildAiConceptMessages(group, uni) {
      const blocks = group.map((name, i) => {
        const news = (uni[name] && uni[name].news) || [];
        const lines = news.slice(0, 10).map(it =>
          '  - ' + String(it.text || '').replace(/\s+/g, ' ').slice(0, 110)).join('\n');
        return '【' + (i + 1) + '】' + name + '\n' + lines;
      }).join('\n');
      return [
        { role: 'system', content: '你是资深 A 股行业分析师，只输出结构化标签，不解释、不寒暄。' },
        { role: 'user', content:
          '下面是 ' + group.length + ' 个子版块，以及各自在设定时间段内的新闻。请逐个判断「这批新闻整体对该子版块下一个交易日的情绪主导方向」：\n' +
          'bull = 主导利好（业绩超预期、扩产涨价、资金持续流入、政策扶持、需求旺盛等占主导）\n' +
          'bear = 主导利空（价格下跌、需求走弱、治理危机、制裁、减持、业绩下滑、板块普跌等占主导）\n' +
          'neutral = 多空明显分化 / 中性事实 / 无明显方向\n\n' +
          '必须站在【该子版块】立场判断：同一条新闻对不同板块方向可以相反（例如龙头公司利空对其竞争对手是利好）；' +
          '不要按字面「上涨/增长」机械判断，要看它对这个板块意味着什么；只依据给定新闻，不预测未知事件。\n' +
          '严格逐行输出「序号:标签」，不要输出任何其它内容：\n1:bull\n2:bear\n3:neutral\n...\n\n' + blocks }
      ];
    }
    async function runAiConceptSentiment() {
      const HT = ht_();
      if (!HT || !HT.setAiConceptBatch || !aiConfigured.value || sentimentMode.value !== 'ai') return 0;
      const gen = ++_aiConceptGen;
      if (_aiConceptInFlight) return 0;
      const uni = briefUnified.value.byName;
      const winKey = briefWinKey.value;
      HT.setAiConceptWindow(winKey);
      const names = Object.keys(uni).filter(n => uni[n].count > 0 && !/^其他/.test(n));
      if (!names.length) return 0;
      const pending = names.filter(n => !HT.getEffectiveAiConceptSenti(n, winKey));
      if (!pending.length) {
        aiConceptDone.value = names.length; aiConceptTotal.value = names.length;
        return 0;
      }
      const groups = [];
      for (let i = 0; i < pending.length; i += AI_CONCEPT_BATCH) groups.push(pending.slice(i, i + AI_CONCEPT_BATCH));
      aiConceptBusy.value = true;
      aiConceptError.value = '';
      aiConceptTotal.value = pending.length;
      aiConceptDone.value = 0;
      _aiConceptInFlight = true;
      let cursor = 0, wrote = 0, diff = 0, lastErr = '';
      const worker = async () => {
        while (cursor < groups.length && gen === _aiConceptGen) {
          const group = groups[cursor++];
          try {
            const res = await callOpenAICompat(buildAiConceptMessages(group, uni), { timeoutMs: 45000, maxTokens: 300 });
            if (!res.ok) { lastErr = res.error || 'AI 请求失败'; continue; }
            const labels = parseAiSentiLabels(res.content, group.length);
            const entries = [];
            for (let i = 0; i < group.length; i++) {
              if (!labels[i]) continue;
              // 写入前算一次「本地口径」，用于统计 AI 与本地的差异数（让调用效果可见）
              if (HT.conceptSentiment(group[i], uni[group[i]].news) !== labels[i]) diff++;
              entries.push({ name: group[i], sentiment: labels[i] });
            }
            if (entries.length && gen === _aiConceptGen) {
              wrote += HT.setAiConceptBatch(entries, winKey);
              aiConceptDone.value = Math.min(pending.length, aiConceptDone.value + entries.length);
              aiConceptDiff.value = diff;
              saveAiConceptCache();
              aiConceptVersion.value++;
              aiSentiVersion.value++;   // 让只依赖 aiSentiVersion 的模板/computed 一起重染
              refreshAnalysisSentiment();
            }
          } catch (e) { lastErr = (e && e.message) ? e.message : String(e); }
        }
      };
      try { await Promise.all([worker(), worker(), worker()]); }
      finally {
        _aiConceptInFlight = false;
        if (gen === _aiConceptGen) {
          aiConceptBusy.value = false;
          aiConceptError.value = wrote ? '' : (lastErr || 'AI 未返回可解析的标签');
        } else {
          clearTimeout(_aiConceptTimer);
          _aiConceptTimer = setTimeout(() => { runAiConceptSentiment().catch(() => {}); }, 100);
        }
      }
      return wrote;
    }

    /** 界面「重判」按钮：清缓存后重新用 AI 判断当前时间段（新闻级 + 概念级） */
    async function rerunAiSentiment() {
      if (sentimentMode.value !== 'ai') {
        showToast('当前是「纯本地」着色模式，请先点工具栏的「🤖 大模型」再重判', 'info');
        return;
      }
      if (!aiConfigured.value) {
        showToast('尚未配置 AI 接口：请到「偏好设置 → AI 解读」填写 API 地址 / 模型名 / 密钥或代理', 'info');
        return;
      }
      clearAiSentimentCache();
      clearAiConceptCache();
      await Promise.all([runAiSentimentBatch(), runAiConceptSentiment()]);
    }

    /* ------------------------------------------------------------
     * 20261111g：工具栏「🧮 纯本地 / 🤖 大模型」切换
     *  - 纯本地：HotTopics 看不到 AI 标签 → 一律走关键词词典 + 战争/美债加息特例；
     *    同时作废旧批次、不再发起任何大模型请求（缓存保留，切回可复用、不重复计费）。
     *  - 大模型：恢复 AI 标签口径；若已配置 AI 立即批量判断当前时间段新闻。
     *  两种模式都 bump aiSentiVersion + 显式重算统计分析面板，确保首帧立即重染。
     * ------------------------------------------------------------ */
    function setSentimentMode(m) {
      const mode = normalizeSentimentMode(m);
      // 20261112d：修掉「点大模型没反应」——模块默认就是 'ai'，旧代码在 mode 相同处直接
      // return，用户点击后既不发请求也不给任何反馈。现在同模式点击也会真正发起一次判定。
      const same = mode === sentimentMode.value;
      if (!same) applySentimentMode(mode);
      try { Store.saveNow(); } catch (e) { /* ignore */ }
      ++_aiSentiGen; ++_aiConceptGen;   // 让正在飞行的旧批次写入失效
      aiSentiBusy.value = false;
      aiConceptBusy.value = false;
      aiSentiError.value = '';
      aiConceptError.value = '';
      clearTimeout(_aiSentiTimer);
      clearTimeout(_aiConceptTimer);
      aiSentiVersion.value++;        // 触发所有依赖 sentiment 的 computed / 模板重染
      aiConceptVersion.value++;
      refreshAnalysisSentiment();
      if (mode === 'ai') {
        if (!aiConfigured.value) {
          showToast('🤖 大模型：尚未配置 AI 接口（偏好设置 → AI 解读：API 地址 / 模型名 / 密钥或代理），当前仍用本地关键词口径', 'info');
        } else {
          // 同模式再次点击「🤖 大模型」= 主动重判：清概念级缓存后重跑，必然有可见反馈
          // （新闻级缓存保留，避免重复计费；概念级请求量很小）。
          if (same) clearAiConceptCache();
          showToast('🤖 大模型：正在按子概念判断「这批新闻对该板块整体是利好还是利空」…', 'success');
          _aiSentiTimer = setTimeout(() => {
            runAiSentimentBatch().catch(() => {});
            runAiConceptSentiment().catch(() => {});
          }, 100);
        }
      } else {
        showToast('已切换到「🧮 纯本地」：关键词词典 + 战争/美债加息特例，不再调用大模型', 'success');
      }
    }

    // 启动时恢复缓存；数据加载 / 时间窗口 / AI 配置 / 着色模式变化时防抖触发批量判断
    loadAiSentiCache();
    loadAiConceptCache();
    if (typeof HotTopics !== 'undefined' && HotTopics.aiSentiCount && HotTopics.aiSentiCount()) aiSentiVersion.value++;
    if (typeof HotTopics !== 'undefined' && HotTopics.aiConceptCount && HotTopics.aiConceptCount()) aiConceptVersion.value++;
    watch([briefFiltered, aiConfigured, sentimentMode, briefWinStart, briefWinEnd], () => {
      clearTimeout(_aiSentiTimer);
      _aiSentiTimer = setTimeout(() => { runAiSentimentBatch().catch(() => {}); }, 600);
      clearTimeout(_aiConceptTimer);
      _aiConceptTimer = setTimeout(() => { runAiConceptSentiment().catch(() => {}); }, 800);
    }, { flush: 'post' });

    /* ===================== batch55：每日快讯子类 → 成分股 + 序/增/数 =====================
     * ① 上一个默认时间段（用于「增/数」的排名变化计算）：取与当前窗口等长的「紧邻上一个窗口」。
     *    默认窗口（昨天15:00→现在）→ 上一个 = 前天15:00→昨天15:00（HotTopics.lastClosedWindow）。
     *    自定义闭市周期窗口 → 上一个 = [当前开始−窗口长度, 当前开始)。按 窗口+来源 缓存，不重复请求。 */
    const prevBriefItems = ref([]);
    const prevBriefLoading = ref(false);
    const prevBriefWindow = ref(null);   // 20261112b：上一周期的闭开区间，供统计层做时间硬约束
    let _prevKey = '';
    const prevStats = computed(() => {
      // 与本期同口径：关键词过滤后再统计（否则搜索状态下「数」会拿过滤后的本期数去减未过滤的上期数）
      const kw = briefKeyword.value.trim();
      const raw = prevBriefItems.value;
      const items = kw ? raw.filter(it => briefKeywordHit(it, kw)) : raw;
      const out = { map: {}, max: { theme: 1, concept: 1, industry: 1 }, hasData: raw.length > 0 };
      if (!out.hasData) return out;
      for (const m of ['theme', 'concept', 'industry']) {
        const arr = HotTopics.briefStats(items, m, prevBriefWindow.value);
        let mx = 1;
        arr.forEach((c, i) => {
          out.map[m + '::' + c.key] = { rank: i + 1, count: c.count };
          if (c.count > mx) mx = c.count;
        });
        out.max[m] = mx;
      }
      return out;
    });
    async function loadPrevBriefStats() {
      let pwin;
      if (briefWindow.on) {
        const s = HotTopics.parseBriefTime(briefWindow.start), e = HotTopics.parseBriefTime(briefWindow.end);
        if (s == null || e == null) return;
        const len = e - s; pwin = { startMs: s - len, endMs: e - len };
      } else {
        const lw = HotTopics.lastClosedWindow();
        pwin = { startMs: lw.start.getTime(), endMs: lw.end.getTime() };
      }
      prevBriefWindow.value = { startMs: pwin.startMs, endMs: pwin.endMs };
      const key = (briefWindow.on ? 'win' : 'def') + ':' + briefSourceName.value + ':' + pwin.startMs + '-' + pwin.endMs;
      if (key === _prevKey && prevBriefItems.value.length) return;   // 已缓存，跳过
      _prevKey = key;
      prevBriefLoading.value = true;
      try {
        const dates = HotTopics.windowSnapshotDates(pwin.startMs, pwin.endMs);
        const chunks = await Promise.all(dates.map(d => fetchBriefsFile(d, briefSourceName.value).catch(() => [])));
        let items = [];
        chunks.forEach(c => { if (Array.isArray(c)) items = items.concat(c); });
        items = items.filter(it => {
          const ts = HotTopics.parseBriefTime(it.time);
          return ts != null && ts >= pwin.startMs && ts < pwin.endMs;
        });
        prevBriefItems.value = items;
      } catch (e) {
        prevBriefItems.value = [];
      } finally {
        prevBriefLoading.value = false;
      }
    }

    /* ===================== batch73：「上次」对比周期（「昨」排名）独立拉取 =====================
     * 与上方「上一个等长窗口」(loadPrevBriefStats/prevStats，用于 增/数) 不同：
     * 这里是用户可在刷新按钮左侧手动调整的「上次」开闭市时间段，默认 = 上次闭市前一交易日→上次闭市，
     * 用来给每个归类子类算「昨」排名（上次周期内的名次）。同源、独立缓存。 */
    const lastBriefItems = ref([]);
    const lastBriefLoading = ref(false);
    const lastBriefWindow = ref(null);   // 20261112b：「上次」对比周期闭开区间
    let _lastKey = '';
    const lastStats = computed(() => {
      // 与本期同口径：关键词过滤后再统计（保证搜索状态下 昨/增 与 数 的上期口径一致）
      const kw = briefKeyword.value.trim();
      const raw = lastBriefItems.value;
      const items = kw ? raw.filter(it => briefKeywordHit(it, kw)) : raw;
      const out = { map: {}, max: { theme: 1, concept: 1, industry: 1 }, hasData: raw.length > 0 };
      if (!out.hasData) return out;
      for (const m of ['theme', 'concept', 'industry']) {
        const arr = HotTopics.briefStats(items, m, lastBriefWindow.value);
        let mx = 1;
        arr.forEach((c, i) => {
          out.map[m + '::' + c.key] = { rank: i + 1, count: c.count };
          if (c.count > mx) mx = c.count;
        });
        out.max[m] = mx;
      }
      return out;
    });
    async function loadLastBriefStats() {
      const HT = ht_();
      if (!HT || !HT.fromLocalInputValue || !HT.parseBriefTime) return;
      const s = HT.fromLocalInputValue(briefPrevWinStart.value);
      const e = HT.fromLocalInputValue(briefPrevWinEnd.value);
      if (!s || !e) { lastBriefItems.value = []; return; }
      const startMs = s.getTime(), endMs = e.getTime();
      lastBriefWindow.value = { startMs, endMs };
      const key = briefSourceName.value + ':' + startMs + '-' + endMs;
      if (key === _lastKey && lastBriefItems.value.length) return;   // 已缓存，跳过
      _lastKey = key;
      lastBriefLoading.value = true;
      try {
        const dates = HT.windowSnapshotDates(startMs, endMs);
        const chunks = await Promise.all(dates.map(d => fetchBriefsFile(d, briefSourceName.value).catch(() => [])));
        let items = [];
        chunks.forEach(c => { if (Array.isArray(c)) items = items.concat(c); });
        items = items.filter(it => {
          const ts = HT.parseBriefTime(it.time);
          return ts != null && ts >= startMs && ts < endMs;
        });
        lastBriefItems.value = items;
      } catch (err) {
        lastBriefItems.value = [];
        console.warn('上次对比周期统计失败', err);
      } finally {
        lastBriefLoading.value = false;
      }
    }

    /* ===================== 子类 → 成分股（新闻追踪页当日股票明细，独立于热门板块点击） ===================== */
    const briefCatStocks = ref([]);          // 子类成分股（独立状态，绝不写 daily.stocks）
    const briefCatActive = ref('');          // 当前选中的子类名（驱动新闻页明细表）
    const briefCatLoading = ref(false);
    const briefCatIsFallback = ref(false);   // true=未找到对应板块，回退到新闻关联股票
    // 类别名 → 板块名 的少量纠偏（概念名与板块名不完全一致时用）；其余走 searchSectors 名称匹配
    const BRIEF_CAT_BOARD_OVERRIDE = {
      '人工智能': '人工智能', '算力': '算力', '半导体': '半导体', '芯片': '芯片', '新能源车': '新能源车',
      '锂电池': '锂电池', '光伏': '光伏', '白酒': '白酒', '银行': '银行', '证券': '证券',
      '房地产': '房地产', '军工': '国防军工', '医药': '医药生物', '电子': '电子', '汽车': '汽车整车',
      '食品饮料': '食品饮料', '有色金属': '有色金属', '电力设备': '电力设备', '计算机': '计算机',
      '通信': '通信', '传媒': '传媒', '农林牧渔': '农林牧渔', '化工': '化学制品', '钢铁': '钢铁',
      '煤炭': '煤炭', '家电': '家用电器', '有色': '有色金属', '机器人': '机器人', '储能': '储能'
    };
    async function resolveCatBoard(cat) {
      const name = BRIEF_CAT_BOARD_OVERRIDE[cat.name] || cat.name;
      try {
        const res = await StockAPI.searchSectors(name);
        if (res && res.length && res[0] && res[0].bk) return res[0].bk;
      } catch (e) { /* 搜索失败则回退 */ }
      return null;
    }
    /** 给任意股票列表补全行情与财务（复用 refreshHotStocks 的核心逻辑，但不动 daily.stocks） */
    async function enrichStockList(list) {
      if (!list || !list.length) return;
      const codes = list.map(s => s.code).filter(Boolean);
      try {
        const quotes = await StockAPI.getQuotes(codes);
        for (const s of list) {
          const q = quotes[s.code];
          if (!q) continue;
          if (!s.name && q.name) s.name = q.name;
          s.amplitude = q.amplitude;
          s.dailyChange = q.changePercent;
          s.turnover = q.turnover;
          s.todayPrice = q.price || s.todayPrice;
          if (q.totalMarketCap) s.totalMarketCap = q.totalMarketCap;
        }
      } catch (e) { /* 行情失败不影响成分股本身 */ }
      await runWithConcurrency(list, 6, async (s) => {
        try { await enrichStockFinancials(s); } catch (e) { console.warn('子类成分股财务补全失败', s.code, e); }
      });
    }
    // 请求令牌：加载未完成时用户再点别的子类，新点击应立刻生效（后点覆盖先点），
    // 旧请求的结果作废，不再写回 —— 修复「加载中点击被静默吞掉」的旧行为。
    let briefCatToken = 0;
    /** 按维度+名称在三个归类子类列表里找回分类对象（用于「概念选择」里叠加的其它子类） */
    function findBriefCatByKey(dim, name) {
      const src = dim === 'theme' ? briefThemeStats.value
        : dim === 'concept' ? briefConceptStats.value
        : briefIndustryStats.value;
      return (src || []).find(c => c.name === name) || null;
    }
    /** 收集某子类新闻里关联的股票代码（板块解析失败时的回退来源） */
    function collectCatNewsCodes(cat) {
      const codes = []; const seen = new Set();
      (cat.news || []).forEach(n => (n.stocks || []).forEach(st => { if (!seen.has(st)) { seen.add(st); codes.push(st); } }));
      return codes;
    }
    /** 多个成分股列表按 并集 / 交集 合并（按代码去重） */
    function combineStockLists(lists, mode) {
      if (mode === 'intersect') {
        if (!lists.length) return [];
        const sets = lists.map(l => new Set(l.map(s => s.code)));
        const first = sets[0];
        const inter = [...first].filter(code => sets.every(s => s.has(code)));
        const byCode = new Map(lists[0].map(s => [s.code, s]));
        return inter.map(code => byCode.get(code)).filter(Boolean);
      }
      const map = new Map();
      for (const l of lists) for (const s of l) if (s && s.code && !map.has(s.code)) map.set(s.code, s);
      return [...map.values()];
    }
    /** 按「去除类」剔除（no301/no688/noBj/noST），参数化避免污染热门板块共用的 hotExclude */
    function briefExcluded(s, ex) {
      const code = String(s.code || '');
      const name = String(s.name || '');
      if (ex.no301 && /^301/.test(code)) return true;
      if (ex.no688 && /^688/.test(code)) return true;
      if (ex.noBj  && /^(4|8|92)/.test(code)) return true;
      if (ex.noST  && /ST/i.test(name)) return true;
      return false;
    }
    /**
     * 子类 → 成分股（新闻追踪页当日股票明细，独立于热门板块点击）。
     * opts.concepts：弹框里额外勾选的其它归类子类（key 格式 dim::name），与当前点击子类合并。
     * opts.combine：'union'（并集）/ 'intersect'（交集）。
     * opts.exclude：{ no301, no688, noBj, noST } 去除类。
     */
    async function openBriefCat(cat, dim, opts) {
      opts = opts || {};
      const ex = opts.exclude || {};
      const extra = opts.concepts || [];
      const combine = opts.combine || 'union';
      if (!cat) return;
      // batch71：兜底类（其他题材/其他概念/其他行业）无对应板块，直接提示其新闻数，避免用数百条新闻关联股票造成噪音
      if (cat.key === HotTopics.BRIEF_OTHER_KEY) {
        briefCatActive.value = cat.name;
        briefCatStocks.value = [];
        briefCatIsFallback.value = true;
        briefCatLoading.value = false;
        showToast(`「${cat.name}」为未明确归入具体子类的其余 ${cat.count} 条新闻，无对应板块`, 'info');
        return;
      }
      const my = ++briefCatToken;
      briefCatLoading.value = true;
      briefCatActive.value = cat.name;
      briefCatIsFallback.value = false;
      showToast(`正在获取「${cat.name}」成分股...`, 'info');
      try {
        // 收集要载入的板块：主板块（当前点击）+ 弹框里额外勾选的概念板块
        const targets = [{ cat, dim }];
        for (const key of extra) {
          const i = key.indexOf('::');
          const cdim = i < 0 ? dim : key.slice(0, i);
          const cname = i < 0 ? key : key.slice(i + 2);
          const c = findBriefCatByKey(cdim, cname);
          if (c) targets.push({ cat: c, dim: cdim });
        }
        const lists = [];
        const fallbackCodes = [];
        for (const t of targets) {
          const bk = await resolveCatBoard(t.cat);
          if (my !== briefCatToken) return;   // 已被更新的点击取代，直接放弃旧结果
          if (bk) {
            const all = await StockAPI.getSectorStocks(bk, t.cat.name);
            if (my !== briefCatToken) return;
            if (all && all.length) { lists.push(all); continue; }
          }
          const codes = collectCatNewsCodes(t.cat);
          if (codes.length) fallbackCodes.push(...codes);
        }
        if (!lists.length && !fallbackCodes.length) {
          briefCatStocks.value = [];
          showToast(`「${cat.name}」暂无成分股数据`, 'error');
          return;
        }
        // 合并多个板块成分股（并集/交集），再按「去除类」剔除
        let merged;
        if (lists.length) {
          merged = combineStockLists(lists, combine);
        } else {
          const seenF = new Set(); const fb = [];
          for (const c of fallbackCodes) { if (!seenF.has(c)) { seenF.add(c); fb.push({ code: c, name: '' }); } }
          merged = fb;
        }
        const before = merged.length;
        const kept = merged.filter(s => !briefExcluded(s, ex));
        const removed = before - kept.length;
        briefCatStocks.value = kept.map(s => {
          const ns = _newStock(s);
          ns.dailyChange = s.changePercent;
          ns.todayPrice = s.price;
          return ns;
        });
        briefCatIsFallback.value = (lists.length === 0 && fallbackCodes.length > 0);
        await enrichStockList(briefCatStocks.value);
        showToast(`已载入「${cat.name}」${briefCatStocks.value.length} 只成分股` + (removed ? `（已剔除 ${removed} 只）` : ''), 'success');
      } catch (e) {
        if (my === briefCatToken) {
          console.warn('子类成分股获取失败', e);
          briefCatStocks.value = [];
          showToast('成分股获取失败，请重试', 'error');
        }
      } finally {
        if (my === briefCatToken) briefCatLoading.value = false;
      }
    }
    function clearBriefCat() { briefCatActive.value = ''; briefCatStocks.value = []; }

    /* ===================== 子类点击 → 先弹筛选框（去除类 + 概念选择 并集/交集） ===================== */
    const briefFilter = reactive({
      show: false, cat: null, dim: '',
      no301: false, no688: false, noBj: false, noST: false,   // 去除类（跨会话记忆）
      concepts: [], combine: 'union'                            // 概念选择：额外子类（dim::name）+ 合并方式
    });
    /** 弹框里「概念选择」可勾选的子类列表：排除当前正在点击的子类本身 */
    const briefFilterConcepts = computed(() => {
      const curDim = briefFilter.dim, curName = briefFilter.cat ? briefFilter.cat.name : '';
      const pick = (arr, d) => (arr.value || [])
        .filter(c => !(d === curDim && c.name === curName))
        .map(c => ({ dim: d, name: c.name, count: c.count }));
      return {
        theme:    pick(briefThemeStats, 'theme'),
        concept:  pick(briefConceptStats, 'concept'),
        industry: pick(briefIndustryStats, 'industry')
      };
    });
    /** 点击子类名/📊：不再立即载入，而是弹出筛选框 */
    function openBriefFilter(c, dim) {
      if (!c) return;
      briefFilter.cat = c;
      briefFilter.dim = dim;
      briefFilter.concepts = [];
      briefFilter.combine = 'union';
      // 去除类保留上次选择（与热门板块载入前筛选一致的跨会话记忆）
      briefFilter.show = true;
    }
    function cancelBriefFilter() { briefFilter.show = false; briefFilter.cat = null; }
    /** 弹框「应用并载入」：把筛选条件交给 openBriefCat 真正加载成分股 */
    function confirmBriefFilter() {
      const cat = briefFilter.cat, dim = briefFilter.dim;
      const exclude = { no301: briefFilter.no301, no688: briefFilter.no688, noBj: briefFilter.noBj, noST: briefFilter.noST };
      const concepts = briefFilter.concepts.slice();
      const combine = briefFilter.combine;
      briefFilter.show = false;
      briefFilter.cat = null;
      openBriefCat(cat, dim, { exclude, concepts, combine });
    }

    /* ===================== 子类排序字段 序/增/数（及占比）一键排序 ===================== */
    const briefCatSort = reactive({ field: 'seq', dir: 'asc' });   // 默认按今(序)升序（名次 1 在最前，与「占比由大到小」同向）
    function sortByBriefField(field) {
      if (briefCatSort.field === field) { briefCatSort.dir = briefCatSort.dir === 'asc' ? 'desc' : 'asc'; }
      else { briefCatSort.field = field; briefCatSort.dir = 'desc'; }
    }
    /**
     * 给子类列表附上 今(seq)/昨(prevSeq)/增(inc)/数(cnt)，并按 briefCatSort 排序后返回。
     *  seq(今) = 当前窗口内、本归类下、按新闻出现次数占比由大到小排序后的名次（1 起）。
     *  prevSeq(昨) = 上一个默认闭市周期内、该概念的最终排名（来自「上次对比周期」统计，默认=上次闭市前一交易日→上次闭市）。无数据则 null。
     *  inc(增) = 昨 − 今（prevSeq − seq）：正=今名次比昨更靠后（热度下降），负=更靠前（热度上升）。无「昨」数据则 null。
     *  cnt(数) = 本次该子类新闻数量 − 上次时间段内同一子类的新闻数量（本期减上期，同子类相比）；
     *            「上次时间段」= 新闻统计开始时间紧邻的前一个等长周期（如本次 10/12 15:00→10/13 15:00，
     *            上次 = 10/11 15:00→10/12 15:00）。上期无该子类（本期新出现）按 0 计；无上期数据则 null（显示「—」）。
     */
    /** 20261112d：当前窗口唯一串；概念级 AI 标签按「概念名 + 窗口」缓存，换窗口自动重判 */
    const briefWinKey = computed(() => {
      const w = briefActiveWindow();
      return w ? (w.startMs + '-' + w.endMs) : 'all';
    });
    /**
     * 20261112d：三栏统一统计，修掉「同一个半导体出现两种市场情绪」。
     *  ① 三套 briefStats 一次算完（同数据源、同设定时间窗）；
     *  ② 同名子概念的新闻合并去重后只裁决一次情绪 → 题材/概念/行业三栏颜色一致；
     *  ③ 概念级 AI 标签就绪时 conceptSentiment 直接返回该标签（优先级最高，含战争/美债特例）。
     *  计数仍保留各维度自己的口径（词表不同，本来就该不同），统一的只是「市场情绪」。
     */
    const briefUnified = computed(() => {
      void aiSentiVersion.value;
      void aiConceptVersion.value;
      const HT = ht_();
      if (!HT || !HT.briefStats) return { rowsByMode: {}, byName: {} };
      const win = briefActiveWindow();
      const items = briefFiltered.value;
      HT.setAiConceptWindow(briefWinKey.value);
      const rowsByMode = {};
      for (const mode of ['theme', 'concept', 'industry']) {
        rowsByMode[mode] = HT.briefStats(items, mode, win);
      }
      const byName = HT.unifiedConceptSentiments
        ? HT.unifiedConceptSentiments(rowsByMode, win) : {};
      return { rowsByMode: rowsByMode, byName: byName };
    });
    function buildBriefStats(mode) {
      void aiSentiVersion.value;   // 20261111e：AI 标签就绪后重算子类的红/绿主导
      void aiConceptVersion.value; // 20261112d：概念级 AI 标签就绪后重染
      // 20261112b：把「设定的时间范围」传给统计层，任何来源的段外/无时间戳新闻都进不了子类
      const u = briefUnified.value;
      const base = u.rowsByMode[mode] || [];
      const pv = prevStats.value;
      const ls = lastStats.value;
      // 读取 catMeta（响应式，颜色/备注变更时本 computed 会重排）
      const meta = (Store.data && Store.data.catMeta) || {};
      const enriched = base.map((c, i) => {
        const seq = i + 1;
        // 20261112d：同名子概念三栏共用同一个市场情绪（合并新闻桶 / 概念级 AI 标签）
        const unified = u.byName[c.name];
        // batch73：「昨」= 该子类在上一个默认闭市周期窗口内的最终排名（无数据则 null → 界面显示「—」）
        const lp = ls.hasData ? ls.map[mode + '::' + c.key] : null;
        const prevSeq = lp ? lp.rank : null;
        const prevCnt = lp ? lp.count : null;
        // 增 = 昨 − 今（prevSeq − seq）；无「昨」数据时 null
        const inc = (prevSeq != null) ? (prevSeq - seq) : null;
        const prev = pv.hasData ? pv.map[mode + '::' + c.key] : null;
        // 数 = 本子类本期新闻数 − 本子类上期（上次时间段）新闻数；上期无该子类（本期新出现）按 0 计
        const cnt = pv.hasData ? (c.count - (prev ? prev.count : 0)) : null;
        // 天 / 闻：板块连涨连跌天数、新闻热度连升连降天数（供排序与展示；响应式读取以触发重排）
        const sk = boardStreak[mode + '::' + c.key];
        const nk = newsStreak[mode + '::' + c.key];
        const mk = meta[c.key] || {};
        return Object.assign({}, c, {
          sentiment: unified ? unified.sentiment : c.sentiment,
          seq: seq, inc: inc, cnt: cnt, prevSeq: prevSeq, prevCnt: prevCnt,
          streak: sk ? (sk.state === 'done' ? sk.value : null) : null,
          streakNa: sk ? sk.state === 'na' : false,
          streakLoading: sk ? sk.state === 'loading' : false,
          newsStreak: nk ? (nk.state === 'done' ? nk.value : null) : null,
          newsStreakNa: nk ? nk.state === 'na' : false,
          newsStreakLoading: nk ? nk.state === 'loading' : false,
          userColor: mk.color || '',
          note: mk.note || ''
        });
      });
      const f = briefCatSort.field, dir = briefCatSort.dir === 'asc' ? 1 : -1;
      if (f === 'seq') return enriched.slice().sort((a, b) => (a.seq - b.seq) * dir);   // 序：名次升/降序（dir 控制箭头）
      if (f === 'pct') return enriched.slice().sort((a, b) => (a.count - b.count) * dir); // 占比：按 count 升/降序（与数值路径一致）
      const copy = enriched.slice();
      copy.sort((a, b) => {
        const va = a[f], vb = b[f];
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        return (va - vb) * dir;
      });
      return copy;
    }
    /** 分类统计（关键词过滤后集合上统计；三维度计数各自独立、同名情绪统一，附 序/增/数 且支持一键排序） */
    const briefThemeStats = computed(() => buildBriefStats('theme'));
    const briefConceptStats = computed(() => buildBriefStats('concept'));
    const briefIndustryStats = computed(() => buildBriefStats('industry'));
    // 兼容旧引用（统计面板标题等）
    const briefStatsList = briefThemeStats;
    const briefDimCount = computed(() => briefThemeStats.value.length);

    /* ===================== batch-new：连涨/连跌(天) 与 新闻连升/连降(闻) =====================
     * 天 = 该子类对应板块「连涨/连跌天数」：解析板块 → 拉日K线 → 用收盘价算每日涨跌幅 → 从最新一天往回数连续同号天数。
     *     正=连涨，负=连跌（如 人工智能 −2 = 连跌2天）。无板块映射或拉取失败显示「—」。
     * 闻 = 该子类「新闻热度连升/连降天数」：取近 ~30 个快讯快照日，统计该子类新闻数逐日变化 → 连续上升/下降天数。
     *     正=连升，负=连降。纯本地快照，零行情网络。
     * 二者仅在「新闻追踪」页的概念归类/行业归类子类行展示，且支持点按排序。 */
    const boardStreak = reactive({});   // `${mode}::${key}` -> { state:'loading'|'done'|'na', value:number|null }
    const newsStreak = reactive({});
    const streakBusy = ref(false);       // 天 计算中
    const newsStreakBusy = ref(false);   // 闻 计算中
    let _streakDoneKey = '';             // 防重复：同 (日期|来源|数量) 仅自动算一次
    const _boardResolveCache = new Map();// 名称 → BKxxxx（命中即免网络搜索）

    async function resolveCatBoardCode(cat) {
      const name = cat.name;
      if (_boardResolveCache.has(name)) return _boardResolveCache.get(name);
      const ov = BRIEF_CAT_BOARD_OVERRIDE[name];
      const kw = ov || name;
      const res = await StockAPI.searchSectors(kw).catch(() => []);
      const bk = (res && res[0] && (res[0].bk || res[0].code)) || null;
      _boardResolveCache.set(name, bk);
      return bk;
    }

    // 东财板块日K线（secid=b:BKxxxx），返回统一结构 [{date,open,close,...}]（升序）
    async function fetchBoardKline(bkCode, count) {
      const code = StockAPI._normalizeBoardCode(bkCode);
      if (!code) return [];
      const url = `https://push2his.eastmoney.com/api/qt/stock/kline/get?ut=fa5fd1943c7b386f172d6893dbfba10b&secid=b:${code}` +
        `&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58&klt=101&fqt=0&beg=0&end=20500101&lmt=${count || 45}`;
      const json = await StockAPI._eastGet(url);
      const kl = json && json.data && json.data.klines;
      if (!kl || !kl.length) return [];
      return StockAPI._parseEastKline(kl);
    }

    // 由收盘价序列算连涨/连跌天数（正=连涨，负=连跌；不足两日返回 0）
    function streakFromCloses(bars) {
      if (!bars || bars.length < 2) return 0;
      const chg = [];
      for (let i = 1; i < bars.length; i++) {
        const prev = bars[i - 1].close, cur = bars[i].close;
        chg.push((prev && cur) ? (cur - prev) / prev * 100 : 0);
      }
      const last = chg[chg.length - 1];
      if (!last || isNaN(last)) return 0;
      const dir = last > 0 ? 1 : -1;
      let n = 1;
      for (let i = chg.length - 2; i >= 0; i--) {
        if (!chg[i]) break;
        if ((chg[i] > 0 ? 1 : -1) === dir) n++; else break;
      }
      return dir * n;
    }

    /* ===================== 20261201a：新闻收藏（每日快讯 ⇄ 收藏 Tab） =====================
     * 每条新闻右侧 ☆ 收藏，收藏记录进 D.newsFavorites（Store 自动落盘 + Gist 同步）。
     * 收藏板块按新闻日期分组，列：新闻日期 / 新闻内容（点击打开原文来源）/
     * 概念板块（该新闻涉及到的利好概念）/ 概念日K图（与左侧概念一一对应的东财板块日K，红涨绿跌）/
     * 新闻后续（该概念真实最近新闻）/ 编辑删除。
     * 仅展示与管理，不参与任何筛选/打分/预测，不触碰任何已冻结规则。 */
    const briefMainTab = ref('brief');
    function setBriefMainTab(t) {
      briefMainTab.value = (t === 'fav') ? 'fav' : 'brief';
      if (briefMainTab.value === 'fav') nextTick(() => nfSchedule(false));
    }
    const newsFavs = computed(() => D.newsFavorites || []);
    const newsFavGroups = computed(() => {
      const groups = new Map();
      (newsFavs.value || []).forEach(f => {
        const d = String(f.newsDate || '').slice(0, 10) || '未注明日期';
        if (!groups.has(d)) groups.set(d, []);
        groups.get(d).push(f);
      });
      return Array.from(groups, ([key, items]) => ({
        key, label: key,
        items: items.slice().sort((a, b) => String(b.newsDate || '').localeCompare(String(a.newsDate || '')))
      })).sort((a, b) => String(b.key).localeCompare(String(a.key)));
    });
    const nfVersion = ref(0);
    const nfLoading = ref(false);
    function _nfNewsKey(n) {
      const t = String((n && (n.text || n.content)) || '').trim();
      const tm = String((n && n.time) || '');
      return (tm + '|' + t).slice(0, 300);
    }
    function isNewsFav(n) {
      if (!n) return false;
      const k = _nfNewsKey(n);
      return (D.newsFavorites || []).some(f => f.key === k);
    }
    function toggleNewsFav(n, cat) {
      if (!n) return;
      const k = _nfNewsKey(n);
      const exist = (D.newsFavorites || []).find(f => f.key === k);
      if (exist) {
        Store.removeNewsFavorite(exist.id);
        nfVersion.value++;
        showToast('已取消收藏该新闻', 'info');
        return;
      }
      const ck = String((cat && cat.key) || '');
      const dim = ck.indexOf('theme') === 0 ? '题材' : (ck.indexOf('industry') === 0 ? '行业' : '概念');
      const fav = {
        key: k,
        newsDate: String(n.time || ''),
        concept: (cat && cat.name) || '',
        dim: dim,
        text: String(n.text || '').trim(),
        url: n.url || '',
        note: ''
      };
      const ok = Store.addNewsFavorite(fav);
      nfVersion.value++;
      showToast(ok ? ('已收藏到「收藏」板块：' + (fav.concept || '未填概念')) : '该新闻已收藏', ok ? 'success' : 'info');
    }

    /* 20261201b：影响力事件 / 未来事件的每条新闻加收藏 → 复用上面已冻结的 toggleNewsFav/isNewsFav，
     * 仅做「事件对象 → 新闻对象」的字段适配，不改任何收藏/打分/筛选规则。 */
    function eventNewsOf(e) {
      if (!e) return { text: '', time: '', url: '' };
      const title = String(e.title || e.originTitle || '').trim();
      const summary = String(e.summary || '').trim();
      const text = (title + (summary && summary !== title ? ('：' + summary) : '')).slice(0, 240);
      const time = String(e.reportTime || e.datetime || e.time || e.date || '');
      const url = String(e.url || e.link || e.href || e.sourceUrl || e.newsUrl || e.originUrl || '');
      return { text, time, url };
    }
    function eventFavConceptOf(e) {
      const bull = (e && e.bullConcepts && e.bullConcepts[0]) ? String(e.bullConcepts[0]).trim() : '';
      return bull || String((e && (e.conceptName || e.concept || e.tag)) || '').trim();
    }
    function isEventNewsFav(e) { return isNewsFav(eventNewsOf(e)); }
    function toggleEventNewsFav(e) {
      const concept = eventFavConceptOf(e);
      toggleNewsFav(eventNewsOf(e), { key: 'infl', name: concept || '综合' });
    }

    // 概念日K图：与收藏表左侧「概念板块」一一对应，腾讯板块精确/前缀匹配为主源（东财兜底）→ 近 30 日日K，红涨绿跌；3 并发 + 缓存
    const nfKCache = new Map();
    const nfKBusy = new Set();
    const nfBoardCache = new Map();   // 概念名 → { bk, name }；只缓存成功解析，失败下次仍重试
    const _nfEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    function nfBoardLabel(name) {
      const hit = nfBoardCache.get(String(name || '').trim());
      if (!hit || !hit.name) return '';
      const tip = '与左侧概念一一对应的东财板块：' + hit.name + (hit.bk ? ' ' + hit.bk : '');
      return '<span class="bfav-k-label" title="' + _nfEsc(tip) + '">' + _nfEsc(hit.name) + '</span>';
    }
    async function nfResolveBoard(name, force) {
      const n = String(name || '').trim();
      if (!n) return null;
      if (!force && nfBoardCache.has(n)) return nfBoardCache.get(n);
      // 20261201d：主源改为腾讯板块（用户指定）；词典 12h 缓存 + 失败熔断，不在强制刷新时翻页重拉
      try {
        const boards = await StockAPI.getTencentBoards(false);
        const list = Array.isArray(boards) ? boards : [];
        const kw = n.toLowerCase();
        // 精确同名优先（人形机器人 → pt02GN2238），其次前缀（机器人 → 机器人概念），最后包含
        const hit = list.find(x => String(x.name || '').trim() === n)
          || list.find(x => String(x.name || '').toLowerCase().indexOf(kw) === 0)
          || list.find(x => String(x.name || '').indexOf(n) >= 0);
        if (hit) {
          const out = { bk: String(hit.code), name: String(hit.name), src: 'tx' };
          nfBoardCache.set(n, out);
          return out;
        }
      } catch (e) { /* 腾讯板块词典失败 → 东财兜底 */ }
      let res = [];
      try { res = await StockAPI.searchSectors(n); } catch (e) { res = []; }
      const list = Array.isArray(res) ? res : [];
      const ehit = list.find(x => String((x && x.name) || '').trim() === n) || list[0] || null;
      let bk = ehit && (ehit.bk || ehit.code) ? StockAPI._normalizeBoardCode(ehit.bk || ehit.code) : '';
      if (!bk && BRIEF_CAT_BOARD_OVERRIDE[n]) {
        try {
          const alt = await StockAPI.searchSectors(BRIEF_CAT_BOARD_OVERRIDE[n]).catch(() => []);
          const a = (Array.isArray(alt) ? alt : []).find(x => String((x && x.name) || '').trim() === n) || (Array.isArray(alt) ? alt[0] : null);
          if (a && (a.bk || a.code)) bk = StockAPI._normalizeBoardCode(a.bk || a.code);
        } catch (e) { /* 兜底失败不影响主流程 */ }
      }
      const out = bk ? { bk: bk, name: String((ehit && ehit.name) || n), src: 'east' } : null;
      if (out) nfBoardCache.set(n, out);   // 失败不缓存，手动刷新仍会重试
      return out;
    }
    async function nfKLoad(concept, force) {
      const name = String(concept || '').trim();
      if (!name || nfKBusy.has(name)) return;
      if (force) nfKCache.delete(name);
      else if (nfKCache.has(name)) return;
      nfKBusy.add(name);
      try {
        const bkInfo = await nfResolveBoard(name, !!force);
        // 20261201d：腾讯板块（pt 开头）走腾讯日K；东财 BK 走原东财链路
        let bars = [];
        if (bkInfo && bkInfo.src === 'tx') bars = await StockAPI.getTencentBoardKline(bkInfo.bk, 30).catch(() => []);
        if (!bars.length && bkInfo && bkInfo.src === 'east') bars = await fetchBoardKline(bkInfo.bk, 30).catch(() => []);
        nfKCache.set(name, bars || []);
      } catch (e) { nfKCache.set(name, []); }
      finally { nfKBusy.delete(name); nfVersion.value++; }
    }
    function nfSchedule(force) {
      const names = [];
      (newsFavs.value || []).forEach(f => {
        const n = String(f.concept || '').trim();
        if (n && names.indexOf(n) < 0) names.push(n);
      });
      let i = 0;
      const worker = async () => { while (i < names.length) { await nfKLoad(names[i++], !!force); } };
      for (let k = 0; k < Math.min(3, names.length); k++) worker();
    }
    function nfDayKHtml(f) {
      void nfVersion.value;
      const name = String((f && f.concept) || '').trim();
      const label = nfBoardLabel(name);
      const bars = nfKCache.get(name) || [];
      if (!bars.length) return label + '<span class="ind-wk-na">' + (nfLoading.value ? '⏳' : '暂无日K') + '</span>';
      const W = 92, H = 26, PAD = 2;
      let lo = Infinity, hi = -Infinity;
      bars.forEach(b => {
        const l = Number(b.low), h = Number(b.high);
        if (isFinite(l) && l < lo) lo = l;
        if (isFinite(h) && h > hi) hi = h;
      });
      if (!isFinite(lo) || !isFinite(hi)) return label + '<span class="ind-wk-na">暂无日K</span>';
      if (hi === lo) hi = lo + 1;
      const y = v => PAD + (hi - Number(v)) / (hi - lo) * (H - PAD * 2);
      const step = (W - PAD * 2) / bars.length;
      const bw = Math.max(1.2, Math.min(2.6, step - 0.6));
      let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" preserveAspectRatio="none">';
      bars.forEach((b, i) => {
        const x = PAD + i * step + step / 2;
        const col = Number(b.close) >= Number(b.open) ? '#ef4444' : '#16a34a';
        s += '<line x1="' + x.toFixed(1) + '" y1="' + y(b.high).toFixed(1) + '" x2="' + x.toFixed(1) + '" y2="' + y(b.low).toFixed(1) + '" stroke="' + col + '" stroke-width="0.8"/>';
        const yo = y(b.open), yc = y(b.close);
        s += '<rect x="' + (x - bw / 2).toFixed(1) + '" y="' + Math.min(yo, yc).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, Math.abs(yc - yo)).toFixed(1) + '" fill="' + col + '"/>';
      });
      s += '</svg>';
      const first = bars[0], last = bars[bars.length - 1];
      const pct = (first && Number(first.close)) ? (Number(last.close) - Number(first.close)) / Number(first.close) * 100 : 0;
      return label + '<span class="ind-wk-chart" title="' + _nfEsc((nfBoardCache.get(name) || {}).name || name) + ' 日K（近' + bars.length + '日）· 区间 ' + (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%">' + s + '</span>';
    }

    // 新闻内容：收藏的新闻标题/正文；有原文链接时整段可点击，新标签打开新闻来源
    function nfContentHtml(f) {
      const raw = String((f && (f.text || f.content)) || '').trim();
      if (!raw) return '<span class="bfav-none">—</span>';
      const short = raw.length > 96 ? (raw.slice(0, 96) + '…') : raw;
      const url = String((f && f.url) || '').trim();
      if (/^https?:\/\//i.test(url)) {
        return '<a class="bfav-text-link" href="' + _nfEsc(url) + '" target="_blank" rel="noopener noreferrer" title="' + _nfEsc(raw) + '">' + _nfEsc(short) + '</a>';
      }
      return '<span title="' + _nfEsc(raw) + '">' + _nfEsc(short) + '</span>';
    }

    // 新闻后续：该概念最新的 2 条真实新闻。来源：① 归类明细（概念/行业/题材统计）；
    // ② 当前已加载快讯 briefItems 按概念语义关键词检索；③ 用户新闻池 D.news 兜底。
    function nfFollowHtml(f) {
      void nfVersion.value;
      const name = String((f && f.concept) || '').trim();
      if (!name) return '<span class="bfav-none">暂无后续新闻</span>';
      let news = [];
      const lists = [briefConceptStats.value, briefIndustryStats.value, briefThemeStats.value];
      for (let i = 0; i < lists.length; i++) {
        const hit = (lists[i] || []).find(c => String(c.name || '') === name);
        if (hit && (hit.news || []).length) { news = hit.news.slice(); break; }
      }
      if (!news.length) {
        // 20261201d：按概念本体 + 语义别名（StockAPI.conceptKeywordsOf）在已加载快讯与新闻池里检索
        const kws = (StockAPI.conceptKeywordsOf ? StockAPI.conceptKeywordsOf(name) : null) || [];
        const kwsAll = (kws.length ? kws : [name]);
        if (kwsAll.indexOf(name) < 0) kwsAll.unshift(name);
        const pick = arr => (arr || []).filter(x => {
          const t = String(x.content || x.text || '');
          return kwsAll.some(k => k && t.indexOf(k) >= 0);
        }).map(x => ({ time: x.time || x.date || '', text: x.content || x.text || '', url: x.url || '' }));
        news = pick(briefItems.value);
        if (!news.length) news = pick(D.news || []);
      }
      news = news.slice().sort((a, b) => String(b.time || '').localeCompare(String(a.time || ''))).slice(0, 2);
      if (!news.length) return '<span class="bfav-none">暂无后续新闻</span>';
      const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      return news.map(it => {
        const t = esc(String(it.time || '').slice(5, 16));
        const full = String(it.text || '').trim();
        const short = esc(full.slice(0, 46));
        const url = /^https?:\/\//.test(String(it.url || '')) ? esc(it.url) : '';
        const body = url ? '<a href="' + url + '" target="_blank" rel="noopener" title="' + esc(full) + '">' + short + (full.length > 46 ? '…' : '') + '</a>' : '<span title="' + esc(full) + '">' + short + (full.length > 46 ? '…' : '') + '</span>';
        return '<div class="bfav-follow-item">' + (t ? '<span class="ind-news-time">' + t + '</span>' : '') + body + '</div>';
      }).join('');
    }
    async function newsFavRefresh() {
      nfLoading.value = true;
      try {
        // 20261201d：先确保已加载最新一份快讯（新闻后续在真实快讯里检索），失败不阻塞日K刷新
        try { await loadBriefsNow(); } catch (e) { /* 快讯加载失败不影响日K */ }
        await Promise.all((newsFavs.value || []).map(f => nfKLoad(f.concept, true)));
      }
      finally { nfLoading.value = false; nfVersion.value++; showToast('已刷新概念日K与新闻后续', 'info'); }
    }

    // 编辑 / 删除 / 手动添加
    const nfFormOpen = ref(false);
    const nfFormId = ref('');
    const nfForm = reactive({ newsDate: '', concept: '', dim: '', text: '', url: '', note: '' });
    function openNewsFavForm(f) {
      nfFormId.value = f ? f.id : '';
      nfForm.newsDate = f ? (f.newsDate || '') : '';
      nfForm.concept = f ? (f.concept || '') : '';
      nfForm.dim = f ? (f.dim || '') : '';
      nfForm.text = f ? (f.text || '') : '';
      nfForm.url = f ? (f.url || '') : '';
      nfForm.note = f ? (f.note || '') : '';
      nfFormOpen.value = true;
    }
    function saveNewsFavForm() {
      const concept = String(nfForm.concept || '').trim();
      if (!concept) { showToast('请填写概念板块', 'info'); return; }
      const patch = {
        newsDate: String(nfForm.newsDate || '').trim(),
        concept: concept, dim: nfForm.dim || '',
        text: String(nfForm.text || '').trim(), url: String(nfForm.url || '').trim(),
        note: String(nfForm.note || '').trim()
      };
      if (nfFormId.value) {
        Store.updateNewsFavorite(nfFormId.value, patch);
        showToast('已保存修改', 'success');
      } else {
        const key = 'manual|' + Date.now() + '|' + concept + '|' + patch.newsDate;
        Store.addNewsFavorite(Object.assign({ key: key, favDate: Store.today() }, patch));
        showToast('已添加概念收藏', 'success');
      }
      nfFormOpen.value = false;
      nfVersion.value++;
      nfSchedule(true);
    }
    function delNewsFav(f) {
      if (!f) return;
      if (!confirm('确认删除这条新闻收藏？')) return;
      Store.removeNewsFavorite(f.id);
      nfVersion.value++;
      showToast('已删除收藏', 'info');
    }
    watch(briefMainTab, t => { if (t === 'fav') nextTick(() => nfSchedule(false)); });

    // 天：板块连涨/连跌（按 mode 维度批量，concurrency 受控）
    async function computeBoardStreaksFor(mode, cats) {
      await runWithConcurrency(cats, 3, async (c) => {
        const k = mode + '::' + c.key;
        boardStreak[k] = { state: 'loading', value: null };
        try {
          const bk = await resolveCatBoardCode(c);
          if (!bk) { boardStreak[k] = { state: 'na', value: null }; return; }
          const bars = await fetchBoardKline(bk, 45).catch(() => []);
          if (!bars || bars.length < 2) { boardStreak[k] = { state: 'na', value: null }; return; }
          boardStreak[k] = { state: 'done', value: streakFromCloses(bars) };
        } catch (e) {
          boardStreak[k] = { state: 'na', value: null };
        }
      });
    }

    // 闻：新闻热度连升/连降（近 ~30 个快照日，纯本地快讯文件）
    async function computeNewsStreaksFor(mode) {
      const HT = ht_();
      const today = new Date();
      const startMs = today.getTime() - 35 * 86400000;
      const dates = (HT && HT.windowSnapshotDates) ? HT.windowSnapshotDates(startMs, today.getTime()) : [];
      const dayList = dates.length ? dates
        : Array.from({ length: 30 }, (_, i) => dateMinusDays(fmtDate(today), i)).reverse();
      const history = {};   // key -> [{date,count}]
      for (const d of dayList) {
        const items = await fetchBriefsFile(d, briefSourceName.value).catch(() => []);
        if (!items.length) continue;
        // 20261112b：每个历史日的统计范围就是该自然日，段外条目同样不进入子类
        const dayStart = HotTopics.parseBriefTime(d + ' 00:00');
        const dayWin = dayStart == null ? null : { startMs: dayStart, endMs: dayStart + 86400000 };
        const arr = HotTopics.briefStats(items, mode, dayWin);
        for (const cc of arr) (history[cc.key] = history[cc.key] || []).push({ date: d, count: cc.count });
      }
      const list = mode === 'concept' ? briefConceptStats.value : briefIndustryStats.value;
      for (const c of list) {
        const k = mode + '::' + c.key;
        const ser = history[c.key];
        if (!ser || ser.length < 2) { newsStreak[k] = { state: 'na', value: null }; continue; }
        const deltas = [];
        for (let i = 1; i < ser.length; i++) deltas.push(ser[i].count - ser[i - 1].count);
        const last = deltas[deltas.length - 1];
        if (last === 0) { newsStreak[k] = { state: 'done', value: 0 }; continue; }
        const dir = last > 0 ? 1 : -1;
        let n = 1;
        for (let i = deltas.length - 2; i >= 0; i--) {
          if (deltas[i] === 0) break;
          if ((deltas[i] > 0 ? 1 : -1) === dir) n++; else break;
        }
        newsStreak[k] = { state: 'done', value: dir * n };
      }
    }

    // 统一入口：先计算 闻（离线），再算 天（板块K线）。可在新闻页自动触发，也可由按钮手动重算。
    async function refreshStreaks() {
      if (currentPage.value !== 'news') return;
      const conceptCats = briefConceptStats.value;
      const industryCats = briefIndustryStats.value;
      if (!conceptCats.length && !industryCats.length) return;
      newsStreakBusy.value = true;
      try { await Promise.all([computeNewsStreaksFor('concept'), computeNewsStreaksFor('industry')]); }
      finally { newsStreakBusy.value = false; }
      streakBusy.value = true;
      try {
        await Promise.all([
          computeBoardStreaksFor('concept', conceptCats),
          computeBoardStreaksFor('industry', industryCats)
        ]);
      } finally { streakBusy.value = false; }
    }

    // 进入新闻页且子类统计就绪时自动算一次（同 日期|来源|数量 仅算一次）；手动按钮可随时重算
    watch(() => [currentPage.value, briefConceptStats.value.length, briefIndustryStats.value.length, briefSourceName.value],
      () => {
        if (currentPage.value !== 'news') return;
        const key = fmtDate(new Date()) + '|' + briefSourceName.value + '|' + briefConceptStats.value.length + '|' + briefIndustryStats.value.length;
        if (key === _streakDoneKey) return;
        _streakDoneKey = key;
        refreshStreaks();
      }, { flush: 'post' });

    /* ===================== 子类标注「颜色 / 备注」（仅新闻追踪页·概念归类/行业归类行最右侧） =====================
     * 数据持久化在 Store.data.catMeta（键 = `${dim}::${key}`，值为 {color, note}），localStorage + Gist 同步。 */
    function ensureCatMeta() {
      if (!Store.data.catMeta || typeof Store.data.catMeta !== 'object') Store.data.catMeta = {};
      return Store.data.catMeta;
    }
    // key 即 briefStats 给出的稳定全键（如 'concept::机器人'），无需再拼 dim::
    function setCatColor(key, color) {
      const m = ensureCatMeta();
      if (!m[key]) m[key] = {};
      m[key].color = color;
      Store.saveNow();
    }
    function setCatNote(key, note) {
      const m = ensureCatMeta();
      if (!m[key]) m[key] = {};
      m[key].note = note;
      Store.saveNow();
    }
    // 颜色标注弹层：默认色板（常用预设色）+ 自定义取色 + 消除（还原为无色/默认）
    const catColorPopKey = ref(null);
    const catPresetColors = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#64748b'];
    function toggleCatColorPop(key) {
      catColorPopKey.value = catColorPopKey.value === key ? null : key;
    }
    function closeCatColorPop() { catColorPopKey.value = null; }
    // 选预设色后自动收起弹层
    function pickPreset(key, color) {
      setCatColor(key, color);
      catColorPopKey.value = null;
    }
    // 子类颜色消除：清空自定义色，回到默认（无色）
    function clearCatColor(key) {
      const m = ensureCatMeta();
      if (m[key]) m[key].color = '';
      Store.saveNow();
      catColorPopKey.value = null;
    }

    function autoLoadHotTopics() {
      if (_hotTopicsLoaded || hotTopicsSources.value.length || hotTopicsLoading.value) return;
      // 顶部「暂停」生效时，不发起任何自动抓取（含仓库快照请求）
      if (autoRefreshPaused()) { pauseHint('自动加载热门话题'); return; }
      refreshDailyTopics();
    }

    /** 加载某日历史快照（优先本地快照，回退到仓库内置 data/hot-topics/YYYY-MM-DD.json） */
    async function loadHotTopicHistory(date) {
      // 优先仓库内置最新快照（服务端每 2 小时生成，含新增来源如华尔街见闻）；
      // 本地缓存仅作离线回退，避免陈旧缓存（缺 wscn 等新增源）覆盖最新数据。
      let snap = null, fromLocal = false;
      try {
        const resp = await fetch(`./data/hot-topics/${date}.json`, { cache: 'no-store' });
        if (resp.ok) snap = await resp.json();
      } catch (e) { /* 走本地回退 */ }
      if (!snap || !snap.sources) { snap = getLocalHotTopicSnapshot(date); fromLocal = true; }
      if (snap && snap.sources && snap.sources.length) {
        hotTopicDateHasData.value = true;
        hotTopicsSources.value = withSourceSkeleton(snap.sources);
        hotTopicsUpdated.value = (snap.generatedAt ? new Date(snap.generatedAt).toLocaleString('zh-CN', { hour12: false }) : date) + (fromLocal ? '（本地快照）' : '（历史）');
        return;
      }
      hotTopicDateHasData.value = false;
      hotTopicsSources.value = (typeof HotTopics !== 'undefined' ? HotTopics.SOURCE_ORDER : []).map(s => ({ ...s, items: [], loading: false, error: '该日暂无历史快照' }));
    }

    function setHtMode(m) {
      htMode.value = m;
      if (m === 'history') {
        htLiveNote.value = '';          // 用户明确要看历史，无需再解释「实时源不可达」
        loadHotTopicHistory(hotTopicDate.value);
      } else refreshHotTopics();
    }
    function onHotTopicDateChange() {
      if (htMode.value === 'history') loadHotTopicHistory(hotTopicDate.value);
    }

    /** 统计分析：按时间段加载历史快照，跨站聚类 + 各站分类统计 */
    async function runAnalysis() {
      const opt = htRangeOptions.find(r => r.key === analysisRange.value) || htRangeOptions[0];
      // 统计分析严格绑定「新闻统计开始时间」窗口：只有「时段」一种口径，统计永远只覆盖该窗口内新闻
      const winMode = analysisRange.value === 'win';
      analysisLoading.value = true;
      analysisResult.value = null;
      try {
        // batch16：时间口径改为「统计窗口」（15:00 换日、起止可改）；
        // 现在「时间段」只保留「时段」，等同于始终按窗口精筛（与每日快讯同逻辑）。
        const HT = ht_();
        const ws = (HT && HT.fromLocalInputValue) ? HT.fromLocalInputValue(analysisWinStart.value) : null;
        const we = (HT && HT.fromLocalInputValue) ? HT.fromLocalInputValue(analysisWinEnd.value) : null;
        let dates = [];
        let winStartMs = null, winEndMs = null;
        if (winMode) {
          if (ws && we && ws.getTime() < we.getTime()) {
            winStartMs = ws.getTime();
            winEndMs = we.getTime();
            dates = HT.windowSnapshotDates(winStartMs, winEndMs);
          } else {
            // 窗口没填或填错：提示并回退到当天，避免静默给出误导性结果
            showToast('「时段」需要有效的统计开始/结束时间（开始早于结束），已回退为当天', 'error');
            dates.push(hotTopicDate.value || fmtDate(new Date()));
          }
        } else {
          const today = hotTopicDate.value || fmtDate(new Date());
          for (let i = 0; i < opt.days; i++) dates.push(dateMinusDays(today, i));
        }
        if (!dates.length) dates.push(fmtDate(new Date()));
        const snapshots = await Promise.all(dates.map(async d => {
          // 优先仓库最新快照（含新增来源），本地缓存仅作离线回退
          try {
            const r = await fetch(`./data/hot-topics/${d}.json`, { cache: 'no-store' });
            if (r.ok) return await r.json();
          } catch (e) { /* 走本地回退 */ }
          return getLocalHotTopicSnapshot(d);
        }));
        const flat = [];
        let dayCount = 0;
        let skippedOut = 0;
        /* 20261112b 时间范围硬约束：统计分析里的每个子类（跨站重合榜 / 主题维度 / 7大类）
         * 只能用「设定时间段内」的新闻，不得超出。旧逻辑对无逐条时间戳的条目一律放行，
         * 而快照里约 72% 条目 time 为空，等于把整天甚至跨天的新闻都算了进来。
         * 现在：有 time → 必须 inWindow；无 time → 只有该快照的整个自然日都完全落在
         * 窗口内才可保留，否则排除。不做任何兜底回灌。 */
        const winBySource = new Map();
        const _ensureSrc = (m, s) => {
          if (!m.has(s.key)) m.set(s.key, { rank: s.rank, key: s.key, name: s.name, color: s.color, items: [] });
          return m.get(s.key);
        };
        for (const snap of snapshots) {
          if (!snap || !snap.sources) continue;
          dayCount++;
          const d = String(snap.date || '');
          const dayStart = (HT && HT.parseBriefTime) ? HT.parseBriefTime(d + ' 00:00') : null;
          const dayEnd = dayStart == null ? null : dayStart + 86400000;
          const dayFullyInside = winStartMs != null && dayStart != null
            && dayStart >= winStartMs && dayEnd <= winEndMs;
          for (const s of snap.sources) {
            for (const it of (s.items || [])) {
              const ts = (it.time && HT && HT.parseBriefTime) ? HT.parseBriefTime(it.time) : null;
              if (winStartMs != null) {
                if (ts != null) {
                  if (!HT.inWindow(ts, winStartMs, winEndMs)) { skippedOut++; continue; }
                } else if (!dayFullyInside) { skippedOut++; continue; }
              }
              const base = {
                sourceRank: s.rank, sourceKey: s.key, sourceName: s.name,
                text: it.text, time: it.time, url: it.url, cat: it.cat || '财经', date: snap.date
              };
              _ensureSrc(winBySource, s).items.push(base);
            }
          }
        }
        for (const [, _v] of winBySource) flat.push(..._v.items);
        // 实时叠加：已配置代理 → 拉取 11 个平台此刻真实热点，按 源+文本 去重合并（修复「刷新不拉实时」）
        let liveAdded = 0;
        const _proxies = String(D.settings.proxyUrl || '').split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);
        if (_proxies.length) {
          const _seen = new Set(flat.map(it => it.sourceKey + ' ' + String(it.text || '').trim()));
          for (const _p of _proxies) {
            try {
              const _ht = await StockAPI.fetchHotTopics(_p);
              if (_ht && _ht.sources && _ht.sources.some(s => s.items && s.items.length)) {
                for (const s of _ht.sources) {
                  for (const it of (s.items || [])) {
                    // 20261112b：实时条目同样必须有精确时间且落在窗口内；无时间无法证明，排除
                    if (winStartMs != null) {
                      const ts = (it.time && HT && HT.parseBriefTime) ? HT.parseBriefTime(it.time) : null;
                      if (ts == null || !HT.inWindow(ts, winStartMs, winEndMs)) { skippedOut++; continue; }
                    }
                    const _k = (s.key || '') + ' ' + String(it.text || '').trim();
                    if (_seen.has(_k)) continue;
                    _seen.add(_k);
                    flat.push({
                      sourceRank: s.rank, sourceKey: s.key, sourceName: s.name,
                      text: it.text, time: it.time, url: it.url, cat: it.cat || '财经', date: 'live'
                    });
                    liveAdded++;
                  }
                }
                break; // 第一个成功代理即可
              }
            } catch (e) { /* 尝试下一个代理 */ }
          }
        }
        /* 20261112c 最终保险（用户规则：设定时间范围后，刷新出来的每一条新闻都必须在范围内）。
         * 上游数据可能来自仓库快照、本地离线缓存或实时叠加；无论从哪里来，
         * 只要没有可解析的逐条 time、或 time 落在 [窗口起点, 窗口终点) 之外，一律剔除。
         * 这样跨站重合榜（含展开明细）、主题分类统计、分站统计、点开的新闻弹窗
         * 都只可能出现窗口内的新闻。HotTopics 的四个统计函数同时接收同一个 win 作为第二道保险。 */
        const _win = (winStartMs != null && winEndMs != null) ? { startMs: winStartMs, endMs: winEndMs } : null;
        _analysisWin = _win;
        const finalFlat = (_win && HT.itemInWin) ? flat.filter(it => HT.itemInWin(it, _win)) : flat.slice();
        skippedOut += flat.length - finalFlat.length;
        const clusters = (typeof HotTopics !== 'undefined' ? HotTopics.clusterItems(finalFlat, _win) : []).map(c => ({ ...c, _open: false }));
        _analysisFlat = finalFlat;
        // 请求S：默认按「概念」维度分站统计；切到「7大类」时走原来的互斥分类
        const siteStats = (typeof HotTopics !== 'undefined')
          ? (siteStatsDim.value === 'cat7'
            ? HotTopics.siteCategoryStats(finalFlat, _win)
            : HotTopics.siteThemeStats(finalFlat, siteStatsDim.value, _win))
          : [];
        // 主题维度统计（行业/概念/产品/产业/科技），多标签命中，与跨站重合榜并排展示
        // 20261116a：点击子概念改为弹窗（多空事件间隔统计），不再就地展开
        const themeStats = (typeof HotTopics !== 'undefined' && HotTopics.themeStats ? HotTopics.themeStats(finalFlat, undefined, _win) : [])
          .map(d => ({ ...d, _open: true, showAll: false }));
        // 请求U：主题分类统计的「总条数」= 十个新闻平台在该时间段内的全部新闻条数（与 themeStats 的分母一致，排除无文本条目）
        const themeBaseTotal = (typeof HotTopics !== 'undefined' && HotTopics.themeStats)
          ? finalFlat.filter(it => it && it.text).length
          : finalFlat.length;
        analysisResult.value = { clusters, siteStats, themeStats, dayCount, totalItems: finalFlat.length, themeBaseTotal, skippedOut, liveAdded };
        const _rangeLabel = winMode
          ? (HT.fmtWindowCN(winStartMs) + ' → ' + HT.fmtWindowCN(winEndMs))
          : (opt && opt.label || '近 N 天');
        if (flat.length === 0) showToast(`时间段（${_rangeLabel}）内没有热点数据`, 'info');
        else showToast(`已统计 ${_rangeLabel} 共 ${flat.length} 条${liveAdded ? '，其中实时叠加 ' + liveAdded + ' 条' : ''}${skippedOut ? '；已排除 ' + skippedOut + ' 条不在时间段内/无精确时间的新闻' : ''}`, 'success');
      } catch (e) {
        showToast('统计分析失败：' + (e && e.message ? e.message : e), 'error');
      } finally {
        analysisLoading.value = false;
      }
    }

    /** 请求S：切换「各站分类统计」的维度（概念/行业/产品/产业/科技/7大类）——用已有扁平数据即时重算 */
    function recomputeSiteStats() {
      if (!analysisResult.value || !_analysisFlat.length) return;
      const HT = (typeof HotTopics !== 'undefined') ? HotTopics : null;
      if (!HT) return;
      analysisResult.value.siteStats = (siteStatsDim.value === 'cat7')
        ? HT.siteCategoryStats(_analysisFlat, _analysisWin)
        : HT.siteThemeStats(_analysisFlat, siteStatsDim.value, _analysisWin);
    }
    watch(siteStatsDim, recomputeSiteStats);

    /** 请求S：点某个概念（或分类）条 —— 弹窗列出「该站 + 该概念」命中的全部新闻 */
    function openSiteStatNews(st, d) {
      const dim = siteCatDimOptions.find(o => o.key === siteStatsDim.value) || siteCatDimOptions[0];
      siteStatModal.show = true;
      siteStatModal.siteName = (st && st.name) || '';
      siteStatModal.siteRank = (st && st.rank) || 0;
      siteStatModal.topic = (d && (d.name || d.cat)) || '';
      siteStatModal.dimName = dim.name;
      siteStatModal.color = (siteStatsDim.value === 'cat7') ? ((st && st.color) || dim.color) : dim.color;
      siteStatModal.items = ((d && d.news) || []).slice(0, 300);
    }
    function closeSiteStatNews() { siteStatModal.show = false; }

    /* ===================== 20261116a：子概念多空事件间隔统计弹窗 =====================
     * 点击「主题分类统计」任意子概念 → 弹窗：
     *   ① 利空事件表：事件 / 间隔(与上一条利空事件之间的交易日数) / 板块下跌(事件日板块涨跌幅%)
     *   ② 利好事件表：事件 / 间隔(与上一条利好事件之间的交易日数) / 板块上涨(事件日板块涨跌幅%)
     *   ③ 底部统计：平均间隔天数（去除节假日——间隔按交易日历计，周末与法定节假日自动剔除）
     * 多空方向逐条判定与子概念着色同一套视角（HotTopics.newsSentimentOf）；
     * 板块涨跌 = 按子概念名匹配的东财板块日K线（resolveCatBoardCode，未匹配到则该列显示 —）；
     * 交易日历 = 上证指数日K日期序列（节假日自动不在序列中）。 */
    const _themeModKlineCache = new Map();   // secid → { ts, bars }（10 分钟缓存，弹窗反复点不重复拉）
    async function themeModFetchKline(secid, count) {
      const key = secid + '|' + (count || 200);
      const hit = _themeModKlineCache.get(key);
      if (hit && Date.now() - hit.ts < 10 * 60 * 1000) return hit.bars;
      const url = `https://push2his.eastmoney.com/api/qt/stock/kline/get?ut=fa5fd1943c7b386f172d6893dbfba10b&secid=${secid}` +
        `&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58&klt=101&fqt=0&beg=0&end=20500101&lmt=${count || 200}`;
      const json = await StockAPI._eastGet(url);
      const bars = StockAPI._parseEastKline((json && json.data && json.data.klines) || []);
      if (!bars.length) throw new Error('K线为空');
      _themeModKlineCache.set(key, { ts: Date.now(), bars });
      return bars;
    }
    let _themeModCal = null;                 // 交易日历（上证指数日K日期序列，升序）；失败不缓存以便重试
    async function themeModCalendar() {
      if (_themeModCal && _themeModCal.length) return _themeModCal;
      try {
        const bars = await themeModFetchKline('1:000001', 200);
        if (bars.length >= 2) { _themeModCal = bars.map(b => b.date); return _themeModCal; }
      } catch (e) { /* 回退周一~周五口径 */ }
      return [];
    }
    /** 两个日期之间的交易日间隔（> d1 且 <= d2 的交易日数）；日历不可用或事件早于日历起点时回退「周一~周五」口径 */
    function gapDaysBetween(d1, d2, calDates) {
      if (!d1 || !d2 || d2 <= d1) return 0;
      if (calDates && calDates.length && d1 >= calDates[0]) {
        let n = 0;
        for (const d of calDates) { if (d > d1 && d <= d2) n++; }
        return n;
      }
      let n = 0;
      const t1 = new Date(d1 + 'T00:00:00'), t2 = new Date(d2 + 'T00:00:00');
      if (isNaN(t1) || isNaN(t2)) return 0;
      for (let t = new Date(t1.getTime() + 86400000); t <= t2; t.setTime(t.getTime() + 86400000)) {
        const w = t.getDay(); if (w !== 0 && w !== 6) n++;
      }
      return n;
    }
    /** 事件日 → 板块涨跌幅%（事件日非交易日/盘前时，取其后首个交易日的表现；找不到返回 null） */
    function boardChgOn(date, bars) {
      if (!bars || !bars.length || !date) return null;
      let prev = null;
      for (const b of bars) {
        if (b.date >= date) {
          if (!prev || !prev.close) return null;
          const pct = (b.close - prev.close) / prev.close * 100;
          return isNaN(pct) ? null : { pct: Math.round(pct * 100) / 100, date: b.date };
        }
        prev = b;
      }
      return null;
    }
    /** 点击主题词（半导体 / 人工智能 / 医疗器械 …）：打开多空事件间隔统计弹窗 */
    function openThemeTopicModal(dim, topic) {
      const HT = (typeof HotTopics !== 'undefined') ? HotTopics : null;
      if (!HT || !HT.newsSentimentOf) return;
      const name = (topic && topic.name) || '';
      const news = (topic && topic.news) || [];
      themeEventModal.show = true;
      themeEventModal.dimName = (dim && dim.name) || '';
      themeEventModal.color = (dim && dim.color) || '#e63525';
      themeEventModal.topic = name;
      themeEventModal.winLabel = _analysisWin && HT.fmtWindowCN
        ? (HT.fmtWindowCN(_analysisWin.startMs) + ' → ' + HT.fmtWindowCN(_analysisWin.endMs)) : '';
      themeEventModal.boardBk = '';
      themeEventModal.loading = true;
      themeEventModal.avgBull = null; themeEventModal.avgBear = null; themeEventModal.avgAll = null;
      themeEventModal.neutralCount = 0;
      const token = ++themeEventModal._token;
      // ① 多空逐条判定（与该子概念数字着色同一套视角：AI 标签优先 / 战争 / 美债加息 / 石油特例）
      const bull = [], bear = [];
      let neutral = 0;
      for (const n of news) {
        const s = HT.newsSentimentOf(name, n && n.text);
        if (s === 'bull') bull.push(n); else if (s === 'bear') bear.push(n); else neutral++;
      }
      const byAsc = (a, b) =>
        String(a.date || '').localeCompare(String(b.date || '')) || String(a.time || '').localeCompare(String(b.time || ''));
      bull.sort(byAsc); bear.sort(byAsc);
      const buildRows = (list) => list.map((n, i) => ({
        date: n.date || '', time: n.time || '', text: n.text || '', url: n.url || '',
        sourceName: n.sourceName || '', sourceRank: n.sourceRank || 0,
        prevDate: i > 0 ? (list[i - 1].date || '') : '',   // 首条无「上一条」，间隔显示 —
        gap: null, chg: null
      }));
      themeEventModal.bullRows = buildRows(bull);
      themeEventModal.bearRows = buildRows(bear);
      themeEventModal.neutralCount = neutral;
      // ② 异步补齐：交易日历（间隔列）→ 板块日K（板块下跌/上涨列）→ 平均间隔
      (async () => {
        const cal = await themeModCalendar().catch(() => []);
        if (token !== themeEventModal._token) return;   // 期间用户已点开别的子概念
        const fillGap = (rows) => {
          for (const r of rows) if (r.prevDate && r.date) r.gap = gapDaysBetween(r.prevDate, r.date, cal);
        };
        fillGap(themeEventModal.bullRows);
        fillGap(themeEventModal.bearRows);
        try {
          const bk = await resolveCatBoardCode({ name: themeEventModal.topic });
          if (token !== themeEventModal._token) return;
          if (bk) {
            themeEventModal.boardBk = bk;
            const code = StockAPI._normalizeBoardCode(bk);
            const bars = code ? await themeModFetchKline('b:' + code, 200).catch(() => null) : null;
            if (token !== themeEventModal._token) return;
            const fillChg = (rows) => {
              for (const r of rows) {
                const v = bars ? boardChgOn(r.date, bars) : null;
                r.chg = v ? v.pct : null;
              }
            };
            fillChg(themeEventModal.bullRows);
            fillChg(themeEventModal.bearRows);
          }
        } catch (e) { /* 板块匹配/行情失败 → 该列显示 —，不影响间隔统计 */ }
        const avgOf = (rows) => {
          const gs = rows.map(r => r.gap).filter(g => g != null);
          return gs.length ? Math.round(gs.reduce((a, b) => a + b, 0) / gs.length * 10) / 10 : null;
        };
        if (token !== themeEventModal._token) return;
        themeEventModal.avgBear = avgOf(themeEventModal.bearRows);
        themeEventModal.avgBull = avgOf(themeEventModal.bullRows);
        const all = [];
        themeEventModal.bearRows.forEach(r => { if (r.gap != null) all.push(r.gap); });
        themeEventModal.bullRows.forEach(r => { if (r.gap != null) all.push(r.gap); });
        themeEventModal.avgAll = all.length ? Math.round(all.reduce((a, b) => a + b, 0) / all.length * 10) / 10 : null;
        themeEventModal.loading = false;
      })().catch(() => { if (token === themeEventModal._token) themeEventModal.loading = false; });
    }
    function closeThemeTopicModal() { themeEventModal.show = false; }

    async function fetchHotBoards() {
      hotLoading.value = true;
      showToast('正在获取热门板块...', 'info');
      // 每一路单独限时：某一路接口不可用（限流/非交易时段）时不让它拖住整轮刷新。
      // 典型如「连板股票」要回扫 10 个交易日，东财不可用时每天还要重试 + 退避，
      // 不设上限会把「点一次刷新」拖成几十秒。超时那一路按空处理，其余数据照常渲染。
      const HOT_SRC_TIMEOUT = 6000;
      const withTimeout = (p) => Promise.race([
        Promise.resolve(p).catch(() => null),
        new Promise(r => setTimeout(() => r(null), HOT_SRC_TIMEOUT))
      ]);
      try {
        const [boards, stocks, preBoards, ampBoards, newListed, ths, em, dy] = await Promise.all([
          withTimeout(StockAPI.getBoardRanking()),
          withTimeout(StockAPI.getLimitUpStreak()),
          withTimeout(StockAPI.getPreMarketBoards()),
          withTimeout(StockAPI.getAmplitudeBoards()),
          withTimeout(StockAPI.getNewListedStocks()),
          withTimeout(StockAPI.getThsHotStocks()),
          withTimeout(StockAPI.getEmHotStocks()),
          Promise.resolve(null)
        ]);
        // 各路独立落盘：某一路接口限流返回空时保留旧数据，避免「刷新一次反而清空已有内容」
        if (boards && boards.length) { hotBoards.value = boards; D.hotBoards = boards; }
        if (stocks && stocks.length) { hotStocks.value = stocks; D.hotStocks = stocks; }
        if (preBoards && preBoards.length) { preMarketBoards.value = preBoards; D.preMarketBoards = preBoards; }
        if (ampBoards && ampBoards.length) { amplitudeBoards.value = ampBoards; D.amplitudeBoards = ampBoards; }
        if (newListed && newListed.length) { newListedStocks.value = newListed; D.newListedStocks = newListed; }
        // 20261006h：三平台热度榜独立落盘
        if (ths && ths.length) {
          thsHotStocks.value = ths; D.thsHotStocks = ths;
          try { await enrichThsChange(thsHotStocks.value); } catch (e) { console.warn('同花顺热股实时涨跌幅补全失败', e); }
        }
        if (em && em.length) { emHotStocks.value = em; D.emHotStocks = em; }
        // 任一当前有数据即视为成功（含历史残留），某一路限流不再误报整体失败
        const nBoards = hotBoards.value.length, nPre = preMarketBoards.value.length,
              nAmp = amplitudeBoards.value.length, nStocks = hotStocks.value.length, nNew = newListedStocks.value.length,
              nThs = thsHotStocks.value.length, nEm = emHotStocks.value.length;
        const gotNew = (boards && boards.length) || (stocks && stocks.length) || (preBoards && preBoards.length)
                    || (ampBoards && ampBoards.length) || (newListed && newListed.length)
                    || (ths && ths.length) || (em && em.length);
        const nAll = nBoards + nPre + nAmp + nStocks + nNew + nThs + nEm;
        if (nAll) {
          // 有数据即成功；本轮确实没拿到新数据时补一句「沿用上次」，避免用户误以为刷新没生效
          showToast(`获取到 ${nBoards} 个当日板块、${nPre} 个盘前热点、${nAmp} 个振幅板块、${Math.min(nStocks, 25)} 只连板股票、${nNew} 只新上市股票、同花顺热度 ${nThs} 只、东财人气 ${nEm} 只`
            + (gotNew ? '' : '（本轮未获取到新数据，沿用上次结果）'), 'success');
        } else {
          // 全空：区分「本轮确实没拉到」与「真的一无所有」，给出可操作提示，不再使用已过时的 JSONP 措辞
          showToast('暂未获取到数据（接口限流或非交易时段），请稍后重试', 'error');
        }
      } catch (e) {
        const anyData = hotBoards.value.length || hotStocks.value.length || preMarketBoards.value.length
                     || amplitudeBoards.value.length || newListedStocks.value.length;
        showToast(anyData ? `获取暂未成功，继续沿用上次 ${anyData} 条数据` : '获取失败（网络异常），请稍后重试', anyData ? 'info' : 'error');
      } finally {
        hotLoading.value = false;
      }
    }

    // ===== batch23（请求F）：热门板块下六个子版块的「独立刷新」按钮 =====
    // 六个子版块：① 当日热门板块 ② 新上市股票 ③ 连板股票 ④ 盘前热点板块 ⑤ 尾盘买入法 ⑥ 振幅板块
    // 每个子版块各有一个独立刷新按钮，只刷新自己那一路数据，互不影响。
    const hotBoardsLoading = ref(false);
    const newListedLoading = ref(false);
    const hotStocksLoading = ref(false);
    const preMarketLoading = ref(false);

    // 20261006h：三平台热度股票排行榜（同花顺 / 东方财富 / 豆包搜索）
    const thsHotStocks = ref([]);
    const thsHotLoading = ref(false);
    const emHotStocks = ref([]);
    const emHotLoading = ref(false);
    // ============ 影响力事件（双指标：影响人数 / 影响股民数；分 中国 / 美国 / 全世界 三个子版块） ============
    // 数据由本地整理样例提供，并预留后端接口：refreshInfluence() 内可改为 fetch 真实事件源后合并。
    // region: 'cn'(中国) | 'us'(美国) | 'world'(全世界)
    //
    // ===== 双指标计算模型（20261108a 新增「影响人数」；20261112a 与区域分类彻底解耦）=====
    //  · 影响股民数 S：投资该事件所涉「概念板块」相关股票的股民人数（财务直接暴露人群，沿用 20261107b 口径）。
    //  · 影响人数   A：该事件影响到「生产 + 生活」的全部相关人数，且包含股民数（S ⊆ A）。
    //
    //  ⚠️ 20261112a 修复的逻辑错误：旧公式 A = max(REGION_POP[e.region] × r, S)，
    //     直接拿「事件被归到哪个页签」的人口当影响人群基数 →
    //     「美国通胀反弹，降息预期落空」被算成 3.4亿 × 0.80 = 2.72亿人，
    //     等于把美国通胀/降息预期这种全球定价锚的影响人群锁死在美国人口内。
    //     用户明确指出：cn 中国 / us 美国 / world 全世界 **只是分类**，只用于页签筛选、配色和文案，
    //     **不得参与影响人数的计算逻辑**。
    //
    //  新公式：A = max(round(SCOPE_POP[c.scope] × c.r), S)
    //     · c.scope = 该「概念性质」决定的影响范围（global 全球传导 / cn 中国境内民生 / us 美国境内民生），
    //       是概念自身的属性（写在 CONCEPT_SCOPE 里），不读 e.region；
    //     · c.r = 该范围内的生产生活触达率；SCOPE_POP 只是三档人群基数常量；
    //     · max 保证 S ⊆ A 不会出现股民数大于影响人数；股民占比 = S / A。
    //  · 全球传导型概念（美债/利率/通胀/芯片出口/原油/跨境贸易…）按全球人口估算，
    //    境内民生型概念（医保/房贷/短剧/本地零售…）按该概念真实覆盖的境内人群估算；
    //    同一条事件无论放在 cn / us / world 哪个页签，A 都完全相同。
    //  · 例：美股宏观/利率「美国通胀反弹」→ 全球传导，r=0.44 → A = max(82亿×0.44, 8000万) = 36.08 亿人；
    //    中国「AI 短剧审核监管」→ 境内民生，r=0.70 → A = max(14.1亿×0.70, 3500万) = 9.87 亿人。
    const SCOPE_POP = {
      global: 8200000000,   // 全球人口：跨境传导型概念
      cn:     1410000000,   // 中国境内民生覆盖人群（由概念语义限定，与事件页签无关）
      us:      340000000    // 美国境内民生覆盖人群（同上）
    };
    // CONCEPT_SCOPE[词表][概念] = { name 概念名, n 影响股民数 S, r 触达率, scope? 影响范围 }
    // scope 省略时按概念性质取默认：world 词表=global（全球）、cn 词表=cn（中国境内）、us 词表=us（美国境内）。
    // 显式写 scope:'global' 的概念 = 该事件影响跨境传导，不受所属页签人口限制，r 用全球口径重标。
    const CONCEPT_SCOPE = {
      world: {
        ai:      { name: 'AI / 算力',         n: 360000000, r: 0.58 },
        finance: { name: '全球金融 / 利率',   n: 320000000, r: 0.62 },
        trade:   { name: '全球贸易 / 出口链', n: 280000000, r: 0.55 },
        aiApp:   { name: 'AI 应用 / 软件',    n: 250000000, r: 0.60 },
        energy:  { name: '能源 / 贵金属',     n: 200000000, r: 0.64 },
        macro:   { name: '全球宏观 / 周期',   n: 180000000, r: 0.61 },
        // 20261108c：全世界补足 20 条（股民数递减，r 均 ≤0.55 以保持「按影响人数」#1 仍为能源事件）
        semi:    { name: '全球半导体 / 芯片', n: 165000000, r: 0.42 },
        green:   { name: '全球新能源 / 光伏', n: 150000000, r: 0.38 },
        idc:     { name: '全球数据中心 / 算力', n: 140000000, r: 0.35 },
        ship:    { name: '全球航运 / 运价',   n: 125000000, r: 0.30 },
        grain:   { name: '全球粮食 / 农业',   n: 110000000, r: 0.52 },
        pharma:  { name: '全球医药 / 医保',   n: 100000000, r: 0.50 },
        rare:    { name: '稀土 / 关键矿产',   n:  90000000, r: 0.28 },
        crypto:  { name: '数字货币 / 稳定币', n:  80000000, r: 0.33 },
        climate: { name: '全球气候 / 减排',   n:  70000000, r: 0.55 },
        ecom:    { name: '跨境电商 / 物流',   n:  60000000, r: 0.40 },
        sat:     { name: '卫星互联网 / 通信', n:  50000000, r: 0.25 },
        cyber:   { name: '网络安全 / 数据',   n:  42000000, r: 0.45 },
        // 20261204b：量子科技 / 后量子加密（抗量子密码迁移属制度级科技主题，全球传导）
        quantum: { name: '全球量子科技 / 加密', n: 55000000, r: 0.30, scope: 'global' },
        luxury:  { name: '全球消费 / 奢侈品', n:  35000000, r: 0.32 },
        sports:  { name: '赛事经济 / 文旅',   n:  28000000, r: 0.36 }
      },
      cn: {
        broker:     { name: '券商 / 资本市场',  n: 190000000, r: 0.32 },
        bank:       { name: '银行 / 流动性',    n: 170000000, r: 0.45 },
        property:   { name: '房地产链',         n: 110000000, r: 0.58 },
        // 20261112a：跨境/全球产业链型概念按全球口径估算；其余仍是境内民生型（中国境内覆盖人群）
        nev:        { name: '新能源车 / 电池',  n:  80000000, r: 0.12, scope: 'global' },
        core:       { name: '外资核心资产',     n:  60000000, r: 0.22 },
        shortDrama: { name: 'AI 短剧 / 微短剧', n:  35000000, r: 0.70 }, // 生活消费型：看短剧的人极多、持股者很少
        // 20261108c：中国补足 20 条（20261112a 起跨境概念按全球口径，境内民生概念不变）
        llm:        { name: '国产大模型 / AI',  n:  30000000, r: 0.14, scope: 'global' },
        semiEq:     { name: '半导体设备 / 国产', n:  27000000, r: 0.12, scope: 'global' },
        vbp:        { name: '医保集采 / 医药',  n:  24000000, r: 0.60 },
        consume:    { name: '首发经济 / 消费',  n:  21000000, r: 0.55 },
        lowAlt:     { name: '低空经济 / 通航',  n:  18000000, r: 0.22 },
        elec:       { name: '电力市场 / 公用',  n:  15000000, r: 0.48 },
        dataEl:     { name: '数据要素 / 确权',  n:  13000000, r: 0.30 },
        crossEcom:  { name: '跨境电商 / 出海',  n:  11000000, r: 0.18, scope: 'global' },
        robot:      { name: '人形机器人',       n:   9000000, r: 0.20 },
        silver:     { name: '银发经济 / 养老',  n:   7500000, r: 0.58 },
        seed:       { name: '种业 / 农业',      n:   6000000, r: 0.40 },
        compute:    { name: '算力券 / 智算',    n:   4500000, r: 0.18 },
        metro:      { name: '城轨 / 基建',      n:   3200000, r: 0.50 },
        dramaOut:   { name: '短剧出海 / 传媒',  n:   2000000, r: 0.11, scope: 'global' },
        // 20261204b：量子科技 / 信息安全（国产量子通信、抗量子密码迁移）
        quantum:    { name: '量子科技 / 信息安全', n: 12000000, r: 0.22, scope: 'global' }
      },
      us: {
        // 20261112a：以下概念是「全球传导型」——美债/通胀/降息、芯片出口、原油、跨境上市与支付等，
        // 影响人群由概念性质决定，按全球人口估算（scope:'global'），不再被 us 页签的 3.4 亿人口锁死。
        // r 已按全球口径重标（远低于原「美国人口内触达率」），避免把全球 82 亿人一律算进去。
        usFinance: { name: '美债 / 金融',      n: 90000000, r: 0.42, scope: 'global' },
        usMacro:   { name: '美股宏观 / 利率',  n: 80000000, r: 0.44, scope: 'global' },
        usBank:    { name: '银行股',           n: 70000000, r: 0.62 },
        adr:       { name: '中概股',           n: 50000000, r: 0.15, scope: 'global' },
        chip:      { name: '半导体',           n: 45000000, r: 0.20, scope: 'global' },
        // 20261108c：美国补足 20 条（20261112a 起，按影响人数排序由全球传导型概念居前）
        aiCapex:   { name: '美股AI资本开支',   n: 40000000, r: 0.22, scope: 'global' },
        medicare:  { name: '美国医保 / 医疗',  n: 36000000, r: 0.68 },
        shale:     { name: '页岩油 / 能源',    n: 32000000, r: 0.24, scope: 'global' },
        retail:    { name: '美国零售 / 消费',  n: 28000000, r: 0.70 },
        mortgage:  { name: '美国房贷 / 地产',  n: 25000000, r: 0.60 },
        evTax:     { name: '美国电动车 / 补贴', n: 22000000, r: 0.35 },
        defense:   { name: '美国军工 / 国防',  n: 19000000, r: 0.30 },
        antitrust: { name: '美国反垄断 / 科技', n: 16000000, r: 0.28, scope: 'global' },
        stable:    { name: '美国稳定币 / 支付', n: 14000000, r: 0.11, scope: 'global' },
        power:     { name: '美国电力 / 公用',  n: 12000000, r: 0.38 },
        agri:      { name: '美国农业 / 出口',  n: 10000000, r: 0.14, scope: 'global' },
        stream:    { name: '美国流媒体 / 传媒', n:  8500000, r: 0.16, scope: 'global' },
        airline:   { name: '美国航空 / 出行',  n:  7000000, r: 0.48 },
        endow:     { name: '美国高校基金 / 税', n:  5000000, r: 0.22 },
        space:     { name: '美国商业航天',     n:  3500000, r: 0.18 },
        // 20261204b：量子 / 加密安全（NSA 后量子迁移、科技巨头加密标准倡议）
        quantum:   { name: '美国量子 / 加密安全', n: 16000000, r: 0.20, scope: 'global' }
      }
    };
    /* 20261112a：概念索引扁平化——60 个概念键全局唯一，按「概念」查，不再按「事件所属页签」查。
     * 这样 e.region 从影响人数的计算链路上被彻底移除：它只用于页签筛选 / 配色 / 文案。
     * scope 默认由概念本身所在的词表决定（world=全球传导，cn/us=境内民生），
     * 显式写 scope:'global' 的概念表示跨境传导，按全球人口基数估算。 */
    const CONCEPT_INDEX = (() => {
      const idx = Object.create(null);
      for (const group of Object.keys(CONCEPT_SCOPE)) {
        const defScope = group === 'world' ? 'global' : group;
        for (const key of Object.keys(CONCEPT_SCOPE[group])) {
          idx[key] = { ...CONCEPT_SCOPE[group][key], scope: CONCEPT_SCOPE[group][key].scope || defScope };
        }
      }
      return idx;
    })();
    function conceptOf(e) { return CONCEPT_INDEX[e.concept] || null; }
    // 归一双指标：affected=影响股民数 S，affectedPeople=影响人数 A(含 S)，investorShare=股民占比(%)
    // ⚠️ 本函数不得读取 e.region：cn/us/world 只是分类，不是影响人数的计算依据。
    function resolveInfluence(e) {
      const c = conceptOf(e);
      const S = c ? c.n : 0;
      const base = c ? (SCOPE_POP[c.scope] || 0) : 0;
      const A = Math.max(S, Math.round(base * (c ? c.r : 0)));   // A = max(概念影响范围人口 × r, S)，保证 S ⊆ A
      return {
        ...e,
        affected: S,                                                  // 影响股民数（默认排序口径）
        affectedPeople: A,                                           // 影响人数（生产生活全部相关人数，含股民）
        investorShare: A > 0 ? Math.round(S / A * 1000) / 10 : 0,   // 股民占影响人数的比例
        conceptName: c ? c.name : '综合',
        impactScope: c ? c.scope : 'global'                           // 便于界面/排查说明口径
      };
    }
    const INFLUENCE_EVENTS_SEED = [
      // —— 全世界：全球主要市场投资该概念相关股票的股民数 ——
      { id: 'w1', region: 'world', concept: 'ai', title: '特朗普中期选举失利，民主党推动暂停AI发展', date: '2026-11-05', source: '综合外媒',
        summary: '美国中期选举结果冲击全球科技与AI产业链预期，民主党主导的AI监管暂停提案直接影响全球投资 AI / 算力相关股票的股民，涉及概念投资者数量居首。', relatedStocks: ['英伟达', '台积电', '微软'] },
      { id: 'w2', region: 'world', concept: 'finance', title: '美联储超预期大幅加息，全球流动性收紧', date: '2026-10-28', source: '美联储',
        summary: '美联储加息幅度超预期，全球风险资产估值承压，直接影响投资全球金融 / 利率相关股票的股民。', relatedStocks: ['苹果', '特斯拉'] },
      { id: 'w3', region: 'world', concept: 'trade', title: '美国对等关税全面升级，全球贸易链重构', date: '2026-10-15', source: '白宫',
        summary: '对等关税覆盖主要贸易伙伴，全球供应链与出口链成本上升，影响投资全球贸易 / 出口链相关股票的股民。', relatedStocks: ['比亚迪', '宁德时代'] },
      { id: 'w4', region: 'world', concept: 'aiApp', title: '生成式AI全球协同监管落地，科技股价值重估', date: '2026-09-30', source: '多国监管',
        summary: '欧美中同步出台AI内容与安全监管框架，算力与模型合规成本上升，影响投资 AI 应用 / 软件相关股票的股民。', relatedStocks: ['英伟达', '百度'] },
      { id: 'w5', region: 'world', concept: 'energy', title: '地缘冲突外溢，原油与黄金剧烈波动', date: '2026-09-12', source: '国际新闻',
        summary: '中东局势升级推升能源与避险资产波动，影响投资能源 / 贵金属相关股票的股民。', relatedStocks: ['中国海油', '山东黄金'] },
      { id: 'w6', region: 'world', concept: 'macro', title: '全球主要经济体同步衰退预警', date: '2026-08-20', source: 'IMF',
        summary: 'IMF下调全球增长预期，周期与消费板块承压，影响投资全球宏观 / 周期相关股票的股民。', relatedStocks: ['贵州茅台', '招商银行'] },
      // 20261108c 扩充：全世界再补 14 条（股民数 1.65 亿 → 0.28 亿递减，r 均 ≤0.55）
      { id: 'w7', region: 'world', concept: 'semi', title: '全球半导体库存周期见底，晶圆厂扩产提速', date: '2026-08-08', source: 'SEMI',
        summary: '库存去化结束叠加AI芯片需求，全球晶圆厂资本开支上修，影响投资半导体产业链的股民。', relatedStocks: ['台积电', '中芯国际'] },
      { id: 'w8', region: 'world', concept: 'green', title: '全球光伏装机预期上调，组件价格企稳', date: '2026-07-26', source: 'IEA',
        summary: '主要经济体上调新能源装机目标，组件价格触底回升，影响投资光伏与新能源相关股票的股民。', relatedStocks: ['隆基绿能', '阳光电源'] },
      { id: 'w9', region: 'world', concept: 'idc', title: '全球AI数据中心用电激增，电网投资加码', date: '2026-07-12', source: '国际能源署',
        summary: '算力需求推升数据中心电力消耗，多国追加电网与储能投资，影响投资算力基础设施的股民。', relatedStocks: ['英伟达', '施耐德电气'] },
      { id: 'w10', region: 'world', concept: 'ship', title: '红海航线复航预期反复，集运运价大幅波动', date: '2026-06-28', source: '航运交易所',
        summary: '关键航道通行不确定导致运价与保费剧烈波动，影响投资航运与出口链相关股票的股民。', relatedStocks: ['中远海控', '马士基'] },
      { id: 'w11', region: 'world', concept: 'grain', title: '全球粮食减产预警，农产品期货走高', date: '2026-06-15', source: '联合国粮农组织',
        summary: '极端天气扰动主产区供给，粮价与农资成本上行，影响投资农业与食品相关股票的股民。', relatedStocks: ['先正达', '中粮糖业'] },
      { id: 'w12', region: 'world', concept: 'pharma', title: '全球药价谈判机制扩围，仿制药格局重塑', date: '2026-05-30', source: 'WHO',
        summary: '多国联合议价压低专利药价格，仿制药与CXO分工变化，影响投资医药相关股票的股民。', relatedStocks: ['恒瑞医药', '药明康德'] },
      { id: 'w13', region: 'world', concept: 'rare', title: '关键矿产出口管制升级，稀土供应链重构', date: '2026-05-16', source: '综合外媒',
        summary: '稀土与锂钴等关键矿产管制加码，下游磁材与电池成本承压，影响投资资源类股票的股民。', relatedStocks: ['北方稀土', '赣锋锂业'] },
      { id: 'w14', region: 'world', concept: 'crypto', title: '多国稳定币牌照落地，跨境支付格局变化', date: '2026-05-02', source: '各国央行',
        summary: '稳定币合规化推进，传统清算与支付机构面临分流，影响投资金融科技相关股票的股民。', relatedStocks: ['Visa', 'Coinbase'] },
      { id: 'w15', region: 'world', concept: 'climate', title: '全球气候峰会达成减排新协议', date: '2026-04-18', source: 'UNFCCC',
        summary: '新一轮减排承诺覆盖钢铁、水泥等高耗能行业，影响投资碳交易与环保相关股票的股民。', relatedStocks: ['宁德时代', '比亚迪'] },
      { id: 'w16', region: 'world', concept: 'ecom', title: '跨境电商小额包裹税改全面实施', date: '2026-04-04', source: 'WTO',
        summary: '多国取消小额包裹免税，直邮模式成本抬升，影响投资跨境电商与物流相关股票的股民。', relatedStocks: ['亚马逊', '顺丰控股'] },
      { id: 'w17', region: 'world', concept: 'sat', title: '低轨卫星频谱分配落定，直连手机商用提速', date: '2026-03-21', source: 'ITU',
        summary: '频谱与轨道资源落定推动卫星互联网商用，影响投资通信与卫星制造相关股票的股民。', relatedStocks: ['中国卫通', 'SpaceX 产业链'] },
      { id: 'w18', region: 'world', concept: 'cyber', title: '跨国企业大规模数据泄露事件', date: '2026-03-08', source: '综合外媒',
        summary: '云服务与身份系统遭攻击引发合规整改，影响投资网络安全相关股票的股民。', relatedStocks: ['奇安信', 'Palo Alto'] },
      { id: 'w19', region: 'world', concept: 'luxury', title: '全球奢侈品消费增速放缓', date: '2026-02-22', source: '贝恩',
        summary: '高净值消费趋于谨慎，奢侈品集团下调指引，影响投资可选消费相关股票的股民。', relatedStocks: ['LVMH', '贵州茅台'] },
      { id: 'w20', region: 'world', concept: 'sports', title: '国际大型赛事带动文旅与转播产业链', date: '2026-02-08', source: '综合外媒',
        summary: '赛事周期拉动转播权、广告与出境游需求，影响投资文旅传媒相关股票的股民。', relatedStocks: ['分众传媒', '携程'] },
      // —— 美国：美股市场投资该概念相关股票的股民数 ——
      { id: 'u1', region: 'us', concept: 'usFinance', title: '美国债务上限危机，政府停摆风险升温', date: '2026-11-01', source: '美国国会',
        summary: '债务上限谈判僵局推升美债收益率与避险情绪，影响投资美债 / 金融相关股票的股民。', relatedStocks: ['苹果', '微软'] },
      { id: 'u2', region: 'us', concept: 'usMacro', title: '美国通胀反弹，降息预期落空', date: '2026-10-22', source: '美国劳工部',
        summary: '核心CPI超预期，市场下修降息次数，影响投资美股宏观 / 利率敏感股票的股民。', relatedStocks: ['特斯拉', '英伟达'] },
      { id: 'u3', region: 'us', concept: 'usBank', title: '美国区域性银行挤兑，信贷紧缩担忧', date: '2026-10-08', source: 'FDIC',
        summary: '中小银行流动性事件引发信贷收缩预期，影响投资银行股的股民。', relatedStocks: ['摩根大通'] },
      { id: 'u4', region: 'us', concept: 'adr', title: '纳斯达克上市规则调整，中概股承压', date: '2026-09-18', source: 'NASDAQ',
        summary: '审计与上市门槛变化影响在美中概股估值，影响投资中概股的股民。', relatedStocks: ['阿里巴巴', '京东'] },
      { id: 'u5', region: 'us', concept: 'chip', title: '美国芯片出口管制再升级', date: '2026-08-30', source: 'BIS',
        summary: '先进制程与设备出口限制扩大，半导体供应链重构，影响投资半导体相关股票的股民。', relatedStocks: ['中芯国际', '北方华创'] },
      // 20261108c 扩充：美国再补 15 条（股民数 4000 万 → 350 万递减，r 均 ≤0.70）
      { id: 'u6', region: 'us', concept: 'aiCapex', title: '美股科技巨头上调AI资本开支指引', date: '2026-08-20', source: '公司财报',
        summary: '云厂商集体上修算力投入，服务器与光模块需求外溢，影响投资AI资本开支链条的股民。', relatedStocks: ['微软', '英伟达'] },
      { id: 'u7', region: 'us', concept: 'medicare', title: '美国医保控费新规压低药企报价', date: '2026-08-06', source: 'CMS',
        summary: '医保谈判目录扩容压缩专利药利润，影响投资医疗与保险相关股票的股民。', relatedStocks: ['联合健康', '礼来'] },
      { id: 'u8', region: 'us', concept: 'shale', title: '美国页岩油产量创历史新高', date: '2026-07-24', source: 'EIA',
        summary: '供给增加压制油价，页岩油资本纪律与炼化价差变化，影响投资能源股的股民。', relatedStocks: ['埃克森美孚', '雪佛龙'] },
      { id: 'u9', region: 'us', concept: 'retail', title: '美国零售销售连续两月下滑', date: '2026-07-10', source: '美国商务部',
        summary: '居民消费走弱拖累可选零售业绩，影响投资消费与信用卡相关股票的股民。', relatedStocks: ['沃尔玛', '亚马逊'] },
      { id: 'u10', region: 'us', concept: 'mortgage', title: '美国30年期房贷利率重回高位', date: '2026-06-26', source: '房地美',
        summary: '按揭成本上行抑制成屋成交，影响投资地产链与房贷金融相关股票的股民。', relatedStocks: ['富国银行', '莱纳房产'] },
      { id: 'u11', region: 'us', concept: 'evTax', title: '美国电动车税收抵免退坡', date: '2026-06-12', source: '美国财政部',
        summary: '购车补贴退坡压制短期需求，影响投资电动车与充电网络相关股票的股民。', relatedStocks: ['特斯拉', 'Rivian'] },
      { id: 'u12', region: 'us', concept: 'defense', title: '美国国防授权法案扩大军工订单', date: '2026-05-29', source: '五角大楼',
        summary: '预算倾斜导弹与无人系统采购，影响投资国防军工相关股票的股民。', relatedStocks: ['洛克希德·马丁', '雷神'] },
      { id: 'u13', region: 'us', concept: 'antitrust', title: '美国司法部对科技巨头提起反垄断诉讼', date: '2026-05-15', source: 'DOJ',
        summary: '平台分发与广告业务面临拆分压力，影响投资大型科技股的股民。', relatedStocks: ['谷歌', 'Meta'] },
      { id: 'u14', region: 'us', concept: 'stable', title: '美国稳定币监管框架立法通过', date: '2026-05-01', source: '美国国会',
        summary: '储备与发行规则明确，银行与支付机构加速入场，影响投资金融科技股的股民。', relatedStocks: ['Circle', '摩根大通'] },
      { id: 'u15', region: 'us', concept: 'power', title: '美国数据中心用电挤占居民电网容量', date: '2026-04-17', source: 'FERC',
        summary: '区域电价上行推动公用事业与储能投资，影响投资电力股与用电企业的股民。', relatedStocks: ['杜克能源', '特斯拉'] },
      { id: 'u16', region: 'us', concept: 'agri', title: '美国农产品出口订单大幅下滑', date: '2026-04-03', source: 'USDA',
        summary: '海外采购放缓压低大豆玉米价格，影响投资农业与农机相关股票的股民。', relatedStocks: ['迪尔', '邦吉'] },
      { id: 'u17', region: 'us', concept: 'stream', title: '美国主流流媒体平台集体涨价', date: '2026-03-20', source: '公司公告',
        summary: '订阅提价与广告套餐并行，ARPU 提升但流失率承压，影响投资传媒股的股民。', relatedStocks: ['奈飞', '迪士尼'] },
      { id: 'u18', region: 'us', concept: 'airline', title: '美国航空安全事件引发监管排查', date: '2026-03-06', source: 'FAA',
        summary: '机队检查与航班削减推高运营成本，影响投资航空与旅出游行相关股票的股民。', relatedStocks: ['达美航空', '波音'] },
      { id: 'u19', region: 'us', concept: 'endow', title: '美国高校捐赠基金投资收益税上调', date: '2026-02-20', source: '美国国税局',
        summary: '税负上升改变长期资产配置，影响投资资管与私募相关股票的股民。', relatedStocks: ['贝莱德', '高盛'] },
      { id: 'u20', region: 'us', concept: 'space', title: '美国商业航天发射牌照审批放宽', date: '2026-02-06', source: 'FAA',
        summary: '发射频次上限提高带动卫星与地面设备需求，影响投资商业航天相关股票的股民。', relatedStocks: ['Rocket Lab', '铱星'] },
      // —— 中国：A 股市场投资该概念相关股票的股民数 ——
      { id: 'c1', region: 'cn', concept: 'broker', title: '证监会活跃资本市场一揽子新规（降印花税/T+0讨论）', date: '2026-11-03', source: '证监会',
        summary: '交易端与融资端政策齐发，市场活跃度与风险偏好提升，影响投资券商 / 资本市场相关股票的股民。', relatedStocks: ['中信证券', '东方财富'] },
      { id: 'c2', region: 'cn', concept: 'bank', title: '央行降准降息超预期，市场流动性宽松', date: '2026-10-25', source: '央行',
        summary: '全面降准降息释放长期资金，股债双牛预期升温，影响投资银行 / 流动性相关股票的股民。', relatedStocks: ['招商银行', '宁德时代'] },
      { id: 'c3', region: 'cn', concept: 'property', title: '房地产一揽子救市政策出台', date: '2026-10-12', source: '住建部',
        summary: '城中村改造与白名单融资扩围，地产链估值修复，影响投资房地产链相关股票的股民。', relatedStocks: ['保利发展', '万科A'] },
      { id: 'c4', region: 'cn', concept: 'nev', title: '新能源车购置补贴延续', date: '2026-09-15', source: '工信部',
        summary: '以旧换新与购置税减免延续，整车与电池需求预期改善，影响投资新能源车 / 电池相关股票的股民。', relatedStocks: ['比亚迪', '宁德时代'] },
      { id: 'c5', region: 'cn', concept: 'core', title: '北向资金单日大幅净流入创新高', date: '2026-08-28', source: '沪深港通',
        summary: '外资回流共振风险偏好，影响投资外资核心资产相关股票的股民。', relatedStocks: ['贵州茅台', '中国平安'] },
      { id: 'c6', region: 'cn', concept: 'shortDrama', title: 'AI 短剧审核监管新规落地，微短剧行业全面合规整改', date: '2026-11-01', source: '广电总局',
        summary: 'AI 生成短剧纳入内容审核与标识管理，海量短剧观众、创作者、平台从业者与广告主的生产生活均受影响，但其中真正投资短剧 / 影视传媒概念股的股民只是很小一部分。', relatedStocks: ['中文在线', '掌阅科技', '芒果超媒'] },
      // 20261108c 扩充：中国再补 14 条（股民数 3000 万 → 200 万递减，r 均 <0.70）
      { id: 'c7', region: 'cn', concept: 'llm', title: '国产大模型全面开源，应用生态加速落地', date: '2026-08-18', source: '工信部',
        summary: '基础模型开源降低调用门槛，政企应用与智能体加速铺开，影响投资国产AI相关股票的股民。', relatedStocks: ['科大讯飞', '金山办公'] },
      { id: 'c8', region: 'cn', concept: 'semiEq', title: '半导体设备国产化率突破关键节点', date: '2026-08-04', source: '行业协会',
        summary: '刻蚀、薄膜与量测设备验证通过，产线招标向本土厂商倾斜，影响投资半导体设备股的股民。', relatedStocks: ['北方华创', '中微公司'] },
      { id: 'c9', region: 'cn', concept: 'vbp', title: '医保集采扩围至高值耗材', date: '2026-07-21', source: '国家医保局',
        summary: '集采规则调整压低耗材价格，医院与患者覆盖面广、但持股人群相对有限。', relatedStocks: ['迈瑞医疗', '乐普医疗'] },
      { id: 'c10', region: 'cn', concept: 'consume', title: '首发经济与消费券政策落地', date: '2026-07-07', source: '商务部',
        summary: '首店首展与消费补贴刺激线下客流，影响投资零售与消费服务相关股票的股民。', relatedStocks: ['永辉超市', '中国中免'] },
      { id: 'c11', region: 'cn', concept: 'lowAlt', title: '低空经济试点城市扩容', date: '2026-06-23', source: '民航局',
        summary: 'eVTOL 航线与起降点审批放开，影响投资通航、无人机与空管相关股票的股民。', relatedStocks: ['亿航智能', '中信海直'] },
      { id: 'c12', region: 'cn', concept: 'elec', title: '电力市场化交易规则修订', date: '2026-06-09', source: '国家能源局',
        summary: '现货与绿电交易机制完善，发电侧电价弹性提升，影响投资电力与公用事业股的股民。', relatedStocks: ['长江电力', '国电南瑞'] },
      { id: 'c13', region: 'cn', concept: 'dataEl', title: '数据要素入表试点扩围', date: '2026-05-26', source: '财政部',
        summary: '数据资源可确权入表，运营商与政务数据厂商估值重估，影响投资数据要素股的股民。', relatedStocks: ['易华录', '数据港'] },
      { id: 'c14', region: 'cn', concept: 'crossEcom', title: '跨境电商综合试验区再扩容', date: '2026-05-12', source: '国务院',
        summary: '通关与退税便利化扩至更多城市，影响投资跨境电商与海外仓相关股票的股民。', relatedStocks: ['跨境通', '顺丰控股'] },
      { id: 'c15', region: 'cn', concept: 'robot', title: '人形机器人量产线投产', date: '2026-04-28', source: '工信部',
        summary: '整机成本下探带动零部件订单，影响投资减速器、伺服与传感器相关股票的股民。', relatedStocks: ['汇川技术', '三花智控'] },
      { id: 'c16', region: 'cn', concept: 'silver', title: '银发经济支持政策出台', date: '2026-04-14', source: '国务院',
        summary: '适老化改造与养老服务补贴覆盖面广，影响投资养老、康复与保险相关股票的股民。', relatedStocks: ['中国平安', '鱼跃医疗'] },
      { id: 'c17', region: 'cn', concept: 'seed', title: '种业振兴行动推进，生物育种审批提速', date: '2026-03-31', source: '农业农村部',
        summary: '转基因品种审定扩容，影响投资种业与农化相关股票的股民。', relatedStocks: ['隆平高科', '大北农'] },
      { id: 'c18', region: 'cn', concept: 'compute', title: '多地发放算力券补贴智算需求', date: '2026-03-17', source: '地方发改委',
        summary: '智算中心利用率提升，影响投资IDC与服务器相关股票的股民。', relatedStocks: ['浪潮信息', '光环新网'] },
      { id: 'c19', region: 'cn', concept: 'metro', title: '城市轨道交通新线审批提速', date: '2026-03-03', source: '发改委',
        summary: '基建投资前置带动车辆与信号系统订单，影响投资轨交装备相关股票的股民。', relatedStocks: ['中国中车', '交控科技'] },
      { id: 'c20', region: 'cn', concept: 'dramaOut', title: '网络短剧出海扶持计划发布', date: '2026-02-18', source: '广电总局',
        summary: '译制与海外发行补贴落地，观众覆盖面大但投资相关概念股的股民很少。', relatedStocks: ['中文在线', '芒果超媒'] }
    ];

    // ===== 未来事件（20261108j → 20261109a）：突发 + 未来 两个独立子版块 =====
    //  · 突发：全球当前正在发生的大事件（运行时从 data/breaking-events.json 实时拉取，含黄仁勋等真实事件；下方 SEED 为拉取失败兜底）
    //  · 未来：未来三个月内全球将要发生的大事件，显示「日期」与「距今天数」倒计时
    // 与左侧「影响力事件」完全解耦：拥有独立的 futureRegion 与 futureEvents，不共享任何状态。
    // 双指标（影响人数 / 影响股民数）复用「影响力事件」同一套计算逻辑（resolveInfluence）：
    // 20261112a 起 A = max(SCOPE_POP[概念.scope] × r, S)，只认概念不认区域分类。
    // 事件 display region（欧洲/美国/全球/…）仅用于配色 class；CONCEPT_INDEX 按概念键查 n(S)/r/scope。
    const FUTURE_REGION_MAP = {
      '欧洲': 'world', '美国': 'us', '全球': 'world', '中国': 'cn',
      '华盛顿': 'us', '纽约': 'us', '迈阿密': 'us', '拉斯维加斯': 'us',
      '迪拜': 'world', '阿布扎比': 'world', '悉尼': 'world', '多哈': 'world', '达沃斯': 'world'
    };
    // 突发事件兜底种子（与 data/breaking-events.json 核心重合；fetch 失败时回退到此）
    const BREAKING_EVENTS_SEED = [
      { id: 'b1', title: '欧洲15国爆发反AI数据中心抗议浪潮', tag: '社会/环保抗议', region: '欧洲', concept: 'idc', time: '2026-11-06 起 · 进行中', source: '路透/联合早报/中国日报',
        summary: '数百人闯入微软阿姆斯特丹数据中心工地、喷涂反AI标语并爬上起重机；"停止肮脏数据中心"联盟在英国、爱尔兰、法国、德国、波兰、丹麦、意大利等15国协同示威。都柏林约2000人游行、赫尔辛基约1300人集会；苏格兰75个组织计划11月14日在爱丁堡再游行，要求暂停大型数据中心建设。',
        relatedStocks: ['微软', '英伟达', '电力/公用事业'],
        datetime: '2026-11-06 09:00',
        bullConcepts: ['绿电', '环保', '节能'],
        bearConcepts: ['数据中心', 'AI算力', '云计算'],
        bullIndustries: ['环保工程', '电力运营'],
        bearIndustries: ['数据中心建设', '算力基础设施'],
        heat: 80, momentum: 50 },
      { id: 'b2', title: '美股11月5日暴跌，AI板块领跌', tag: '金融市场', region: '美国', concept: 'aiCapex', time: '2026-11-05', source: '美联社/商业内幕',
        summary: '美国三大股指创2025年4月以来最大单日跌幅，冲击集中在AI相关领域；分析指与民主党中期选举大胜、市场预期AI监管趋严有关，科技股市值大幅缩水，英伟达单日重挫约9%。',
        relatedStocks: ['英伟达', '微软', 'Meta', '特斯拉'],
        datetime: '2026-11-05 16:00',
        bullConcepts: ['黄金', '防御板块'],
        bearConcepts: ['AI算力', '半导体', '云计算'],
        bullIndustries: ['黄金', '公用事业'],
        bearIndustries: ['半导体', '消费电子'],
        heat: 85, momentum: 70 },
      { id: 'b3', title: '美国AI监管立法潮升温，反数据中心候选人进入国会', tag: '政治/监管', region: '美国', concept: 'usMacro', time: '2026-11 起', source: '综合外媒',
        summary: '中期选举后，以反对数据中心为核心主张的候选人击败现任议员；民主党准备2027年1月掌控国会后推出AI立法潮，CoreWeave等云厂商承诺"负责任开发"，信贷市场开始给数据中心项目重新定价。',
        relatedStocks: ['AI算力', '云厂商'],
        datetime: '2026-11-06 12:00',
        bullConcepts: ['网络安全', '合规'],
        bearConcepts: ['AI算力', '云计算'],
        bullIndustries: ['网络安全', '法律合规服务'],
        bearIndustries: ['AI应用', '算力扩张'],
        heat: 78, momentum: 60 },
      { id: 'b4', title: '谷歌芬兰数据中心遭刑事调查', tag: '监管/环保', region: '欧洲', concept: 'idc', time: '2026-11', source: '路透',
        summary: '谷歌在芬兰的数据中心项目因土地清理问题面临刑事调查；意大利、葡萄牙同步收紧数据中心环保法规，微软退出英国一处因基建延误的数据中心项目。',
        relatedStocks: ['谷歌', '数据中心'],
        datetime: '2026-11-04 10:30',
        bullConcepts: ['绿电', '环保'],
        bearConcepts: ['数据中心', '云计算'],
        bullIndustries: ['环保'],
        bearIndustries: ['数据中心', '互联网服务'],
        heat: 62, momentum: 40 },
      { id: 'b5', title: '全球AI算力基建进入"有约束增长"期', tag: '产业/资本', region: '全球', concept: 'ai', time: '2026-11-07', source: '今日头条/路透',
        summary: '街头、选票、企业公关与信贷市场同时指向同一判断：AI算力基建"无约束扩张"阶段结束，进入由民意、政治与资本共同定价的"有约束增长"期，选址逻辑从电价/税收转向社区接受度与电网接入。',
        relatedStocks: ['算力', '电力', '地产'],
        datetime: '2026-11-07 15:00',
        bullConcepts: ['电网', '储能', '电力'],
        bearConcepts: ['盲目扩张算力', '高耗能数据中心'],
        bullIndustries: ['电力设备', '储能'],
        bearIndustries: ['无合规高耗能项目'],
        heat: 88, momentum: 65 },
      { id: 'b6', title: '欧盟呼吁加快自建数据中心算力', tag: '政策', region: '欧洲', concept: 'idc', time: '2026-11', source: '路透',
        summary: '欧盟技术事务主管表示欧洲需要更多数据中心以支撑AI发展，但强调须以"不推高居民电价、不造成停电、不破坏环境"为前提，在AI竞争力与公众保护间求平衡。',
        relatedStocks: ['欧洲科技', '电力'],
        datetime: '2026-11-03 18:00',
        bullConcepts: ['数据中心', 'AI算力', '电力'],
        bearConcepts: ['高耗能不合规数据中心'],
        bullIndustries: ['数据中心', '电力'],
        bearIndustries: ['无合规中小数据中心'],
        heat: 55, momentum: 30 }
    ];
    const UPCOMING_EVENTS = [
      {
        "id": "uc1",
        "title": "2026太空云产业生态大会暨中科星云成立大会",
        "tag": "会议/商业航天",
        "date": "2026-11-09",
        "endDate": "2026-11-09",
        "region": "中国",
        "scope": "cn",
        "location": "合肥·中安创谷科技园",
        "concept": "lowAlt",
        "source": "合肥发布/澎湃新闻/观点网",
        "importance": 95,
        "summary": "今日举行。主题「太空云生·星云筑基」，由合肥市政府与中科院空天信息创新研究院联合主办，围绕太空算力网、太空云技术体系、星载智能感知与计算、天地协同应用展开，并举行中科星云成立仪式与成果发布。",
        "relatedStocks": [
          "中科星图",
          "商业航天",
          "卫星互联网",
          "算力"
        ]
      },
      {
        "id": "uc2",
        "title": "第31届联合国气候变化大会（COP31）",
        "tag": "峰会/气候",
        "date": "2026-11-09",
        "endDate": "2026-11-20",
        "region": "全球",
        "scope": "world",
        "location": "土耳其安塔利亚",
        "concept": "climate",
        "source": "联合国/UNFCCC",
        "importance": 96,
        "summary": "11月9日开幕、会期至20日。198个缔约方谈判气候资金、能源转型与适应议题，11月11-12日举行世界领导人峰会；澳大利亚担任谈判主席，土耳其主办。",
        "relatedStocks": [
          "光伏",
          "绿电",
          "碳交易",
          "新能源"
        ]
      },
      {
        "id": "uc3",
        "title": "第九届中国国际进口博览会（进博会）",
        "tag": "展会/开放",
        "date": "2026-11-05",
        "endDate": "2026-11-10",
        "region": "中国",
        "scope": "cn",
        "location": "上海·国家会展中心",
        "concept": "consume",
        "source": "商务部/上海市政府",
        "importance": 90,
        "summary": "会期至11月10日，4142家境外企业参展，六大展区聚焦医疗器械、智能出行、技术装备与消费品，虹桥国际经济论坛同期举行并发布《世界开放报告2026》。",
        "relatedStocks": [
          "消费",
          "医疗器械",
          "跨境电商",
          "物流"
        ]
      },
      {
        "id": "uc4",
        "title": "2026商业航天论坛",
        "tag": "会议/商业航天",
        "date": "2026-11-09",
        "endDate": "2026-11-10",
        "region": "中国",
        "scope": "cn",
        "location": "武汉",
        "concept": "lowAlt",
        "source": "上海证券报财经日历",
        "importance": 82,
        "summary": "与太空云产业生态大会同期，聚焦商业航天发射、卫星互联网与空天信息产业链，为国内商业航天板块密集催化窗口。",
        "relatedStocks": [
          "商业航天",
          "卫星互联网",
          "航天装备"
        ]
      },
      {
        "id": "uc5",
        "title": "中国10月CPI、PPI数据发布",
        "tag": "数据/宏观",
        "date": "2026-11-09",
        "region": "中国",
        "scope": "cn",
        "location": "北京",
        "concept": "broker",
        "source": "国家统计局",
        "importance": 88,
        "summary": "今日公布10月通胀数据，是判断四季度货币政策空间与顺周期板块定价的关键依据。",
        "relatedStocks": [
          "A股宽基",
          "消费",
          "周期股"
        ]
      },
      {
        "id": "uc6",
        "title": "美国10月CPI数据发布",
        "tag": "数据/通胀",
        "date": "2026-11-10",
        "region": "美国",
        "scope": "us",
        "location": "华盛顿",
        "concept": "usMacro",
        "source": "美国劳工统计局(BLS)",
        "importance": 94,
        "summary": "北京时间11月10日晚公布，前值同比3.7%。为12月FOMC是否继续按兵不动的核心输入，直接牵动美债收益率与全球风险资产。",
        "relatedStocks": [
          "美股科技",
          "美债",
          "黄金"
        ]
      },
      {
        "id": "uc7",
        "title": "中国10月进出口数据发布",
        "tag": "数据/外贸",
        "date": "2026-11-10",
        "region": "中国",
        "scope": "cn",
        "location": "北京",
        "concept": "crossEcom",
        "source": "海关总署",
        "importance": 80,
        "summary": "公布10月进出口与贸易顺差，观察外需韧性、出海链与汇率预期。",
        "relatedStocks": [
          "跨境电商",
          "航运",
          "出口链"
        ]
      },
      {
        "id": "uc8",
        "title": "第108届中国电子展（CEF）",
        "tag": "展会/电子",
        "date": "2026-11-10",
        "endDate": "2026-11-12",
        "region": "中国",
        "scope": "cn",
        "location": "上海",
        "concept": "semiEq",
        "source": "上海证券报财经日历",
        "importance": 72,
        "summary": "国内电子元器件与半导体产业链年度展会，新型储能、功率半导体与国产设备为焦点。",
        "relatedStocks": [
          "半导体设备",
          "元器件",
          "储能"
        ]
      },
      {
        "id": "uc9",
        "title": "Web Summit 2026",
        "tag": "会议/科技",
        "date": "2026-11-09",
        "endDate": "2026-11-12",
        "region": "欧洲",
        "scope": "world",
        "location": "里斯本",
        "concept": "aiApp",
        "source": "全球科技活动日历",
        "importance": 84,
        "summary": "全球最大科技创业峰会之一，AI、互联网与创投议题集中，欧洲AI监管与融资环境为关注点。",
        "relatedStocks": [
          "AI应用",
          "创投",
          "云计算"
        ]
      },
      {
        "id": "uc10",
        "title": "KubeCon + CloudNativeCon 北美大会",
        "tag": "会议/云",
        "date": "2026-11-09",
        "endDate": "2026-11-12",
        "region": "美国",
        "scope": "us",
        "location": "盐湖城",
        "concept": "aiCapex",
        "source": "全球科技活动日历",
        "importance": 70,
        "summary": "云原生与AI基础设施年度会议，通常伴随头部云厂商发布新算力/推理平台。",
        "relatedStocks": [
          "云计算",
          "AI算力",
          "微软",
          "谷歌"
        ]
      },
      {
        "id": "uc11",
        "title": "COP31 世界领导人峰会",
        "tag": "峰会/气候",
        "date": "2026-11-11",
        "endDate": "2026-11-12",
        "region": "全球",
        "scope": "world",
        "location": "土耳其安塔利亚",
        "concept": "climate",
        "source": "UNFCCC",
        "importance": 88,
        "summary": "COP31框架下的国家与政府首脑峰会，气候融资与能源转型承诺为市场关注焦点。",
        "relatedStocks": [
          "绿电",
          "碳交易",
          "新能源"
        ]
      },
      {
        "id": "uc12",
        "title": "electronica 2026 与 SEMICON Europa 2026",
        "tag": "展会/半导体",
        "date": "2026-11-10",
        "endDate": "2026-11-13",
        "region": "欧洲",
        "scope": "world",
        "location": "德国慕尼黑",
        "concept": "semi",
        "source": "全球科技活动日历",
        "importance": 78,
        "summary": "欧洲最大电子展与半导体设备展同期举行，汽车电子、功率半导体、先进封装与制造设备为主要议题。",
        "relatedStocks": [
          "半导体设备",
          "功率半导体",
          "汽车电子"
        ]
      },
      {
        "id": "uc13",
        "title": "百度世界2026",
        "tag": "发布会/AI",
        "date": "2026-11-12",
        "region": "中国",
        "scope": "cn",
        "location": "北京",
        "concept": "llm",
        "source": "每日经济新闻财经日历",
        "importance": 82,
        "summary": "百度年度技术大会，通常发布文心大模型、智能云与自动驾驶/智能体最新进展。",
        "relatedStocks": [
          "百度",
          "国产大模型",
          "智能驾驶"
        ]
      },
      {
        "id": "uc14",
        "title": "国内成品油调价窗口",
        "tag": "政策/能源",
        "date": "2026-11-12",
        "region": "中国",
        "scope": "cn",
        "location": "北京",
        "concept": "elec",
        "source": "上海证券报财经日历",
        "importance": 66,
        "summary": "新一轮成品油价格调整窗口开启，影响炼化、物流与交运成本端。",
        "relatedStocks": [
          "中国石油",
          "炼化",
          "物流"
        ]
      },
      {
        "id": "uc15",
        "title": "美国10月PPI数据发布",
        "tag": "数据/通胀",
        "date": "2026-11-13",
        "region": "美国",
        "scope": "us",
        "location": "华盛顿",
        "concept": "usMacro",
        "source": "美国劳工统计局(BLS)",
        "importance": 76,
        "summary": "生产者物价指数，用于校验CPI传导与上游价格压力。",
        "relatedStocks": [
          "美股",
          "美债",
          "大宗商品"
        ]
      },
      {
        "id": "uc16",
        "title": "SC26 国际超级计算大会",
        "tag": "会议/算力",
        "date": "2026-11-15",
        "endDate": "2026-11-20",
        "region": "美国",
        "scope": "us",
        "location": "芝加哥",
        "concept": "aiCapex",
        "source": "全球科技活动日历",
        "importance": 84,
        "summary": "全球HPC与GPU顶级会议，英伟达等厂商常在此发布新一代GPU路线与集群方案。",
        "relatedStocks": [
          "英伟达",
          "AI算力",
          "液冷",
          "HBM"
        ]
      },
      {
        "id": "uc17",
        "title": "金融机构外汇存款准备金率上调至6%",
        "tag": "政策/汇率",
        "date": "2026-11-15",
        "region": "中国",
        "scope": "cn",
        "location": "北京",
        "concept": "bank",
        "source": "中国人民银行",
        "importance": 78,
        "summary": "央行上调外汇存款准备金率2个百分点，影响人民币汇率预期与银行外汇流动性。",
        "relatedStocks": [
          "银行",
          "人民币汇率",
          "出口链"
        ]
      },
      {
        "id": "uc18",
        "title": "中国10月经济数据 + 国新办新闻发布会",
        "tag": "数据/宏观",
        "date": "2026-11-16",
        "region": "中国",
        "scope": "cn",
        "location": "北京",
        "concept": "broker",
        "source": "国家统计局/国新办",
        "importance": 84,
        "summary": "公布规上工业增加值、社零、固定资产投资与70城房价，是四季度稳增长政策力度的观察窗口。",
        "relatedStocks": [
          "A股宽基",
          "地产链",
          "消费"
        ]
      },
      {
        "id": "uc19",
        "title": "英伟达(NVIDIA) 2027财年Q3财报",
        "tag": "企业活动/财报",
        "date": "2026-11-17",
        "region": "美国",
        "scope": "us",
        "location": "加州圣克拉拉",
        "concept": "aiCapex",
        "source": "公司日历（预计，以公告为准）",
        "importance": 96,
        "summary": "AI芯片龙头披露季度业绩与下季指引，为全球AI资本开支链最重要的风向标（日期按历年规律预计）。",
        "relatedStocks": [
          "英伟达",
          "AI算力",
          "台积电",
          "HBM"
        ]
      },
      {
        "id": "uc20",
        "title": "APEC 工商领导人峰会",
        "tag": "峰会/经济",
        "date": "2026-11-17",
        "endDate": "2026-11-18",
        "region": "中国",
        "scope": "cn",
        "location": "深圳",
        "concept": "core",
        "source": "中国贸促会/每日经济新闻",
        "importance": 88,
        "summary": "APEC领导人会议配套活动，全球工商领袖聚焦亚太供应链、数字经济与AI合作。",
        "relatedStocks": [
          "外贸",
          "数字经济",
          "深圳本地股"
        ]
      },
      {
        "id": "uc21",
        "title": "Microsoft Ignite 2026",
        "tag": "会议/AI",
        "date": "2026-11-17",
        "endDate": "2026-11-20",
        "region": "美国",
        "scope": "us",
        "location": "旧金山",
        "concept": "aiCapex",
        "source": "全球科技活动日历",
        "importance": 80,
        "summary": "微软企业云与AI Agent年度大会，Azure AI基建与Copilot商业化进度为焦点。",
        "relatedStocks": [
          "微软",
          "云计算",
          "AI应用"
        ]
      },
      {
        "id": "uc22",
        "title": "2026中国国际光伏与储能产业大会",
        "tag": "会议/新能源",
        "date": "2026-11-17",
        "endDate": "2026-11-20",
        "region": "中国",
        "scope": "cn",
        "location": "成都",
        "concept": "elec",
        "source": "每日经济新闻财经日历",
        "importance": 74,
        "summary": "光伏与储能产业链年度大会，关注反内卷、价格自律与新型储能装机预期。",
        "relatedStocks": [
          "光伏",
          "储能",
          "逆变器"
        ]
      },
      {
        "id": "uc23",
        "title": "APEC 第三十三次领导人非正式会议",
        "tag": "峰会/外交",
        "date": "2026-11-18",
        "endDate": "2026-11-19",
        "region": "中国",
        "scope": "cn",
        "location": "深圳",
        "concept": "core",
        "source": "外交部/中国日报",
        "importance": 98,
        "summary": "中国第三次担任APEC东道主，主题「建设亚太共同体，促进共同繁荣」，21个成员经济体领导人出席，聚焦贸易开放、数字经济与人工智能合作。",
        "relatedStocks": [
          "外贸",
          "人工智能",
          "跨境电商",
          "深圳本地股"
        ]
      },
      {
        "id": "uc24",
        "title": "Singapore FinTech Festival 2026",
        "tag": "会议/金融科技",
        "date": "2026-11-18",
        "endDate": "2026-11-20",
        "region": "全球",
        "scope": "world",
        "location": "新加坡",
        "concept": "finance",
        "source": "全球科技活动日历",
        "importance": 72,
        "summary": "亚洲最大金融科技盛会，聚焦金融AI、数字支付与央行数字货币。",
        "relatedStocks": [
          "金融科技",
          "数字支付",
          "银行IT"
        ]
      },
      {
        "id": "uc25",
        "title": "Slush 2026 科技创业大会",
        "tag": "会议/创投",
        "date": "2026-11-18",
        "endDate": "2026-11-19",
        "region": "欧洲",
        "scope": "world",
        "location": "赫尔辛基",
        "concept": "aiApp",
        "source": "全球科技活动日历",
        "importance": 64,
        "summary": "欧洲顶级创业与风险投资大会，早期AI与深科技项目集中亮相。",
        "relatedStocks": [
          "创投",
          "AI应用"
        ]
      },
      {
        "id": "uc26",
        "title": "虹桥国际科技周",
        "tag": "展会/科技",
        "date": "2026-11-20",
        "endDate": "2026-11-22",
        "region": "中国",
        "scope": "cn",
        "location": "上海",
        "concept": "robot",
        "source": "全球科技活动日历",
        "importance": 68,
        "summary": "聚焦AI、机器人与智能工业，承接进博会技术溢出效应。",
        "relatedStocks": [
          "机器人",
          "AI",
          "智能装备"
        ]
      },
      {
        "id": "uc27",
        "title": "美国Q3 GDP二次估计与9月PCE物价指数",
        "tag": "数据/宏观",
        "date": "2026-11-25",
        "region": "美国",
        "scope": "us",
        "location": "华盛顿",
        "concept": "usMacro",
        "source": "美国经济分析局(BEA)",
        "importance": 82,
        "summary": "同日公布GDP与个人收入支出（含PCE），叠加美联储褐皮书，构成12月议息前的完整宏观图像。",
        "relatedStocks": [
          "美股",
          "美债",
          "美元"
        ]
      },
      {
        "id": "uc28",
        "title": "第二十八届中国国际高新技术成果交易会（高交会）",
        "tag": "展会/科技",
        "date": "2026-11-26",
        "endDate": "2026-11-28",
        "region": "中国",
        "scope": "cn",
        "location": "深圳",
        "concept": "semiEq",
        "source": "全球科技活动日历",
        "importance": 80,
        "summary": "中国规模最大科技成果展，半导体、商业航天、机器人与低空经济为热门展区。",
        "relatedStocks": [
          "半导体",
          "商业航天",
          "机器人",
          "低空经济"
        ]
      },
      {
        "id": "uc29",
        "title": "AWS re:Invent 2026",
        "tag": "会议/云",
        "date": "2026-11-30",
        "endDate": "2026-12-04",
        "region": "美国",
        "scope": "us",
        "location": "拉斯维加斯",
        "concept": "aiCapex",
        "source": "全球科技活动日历",
        "importance": 82,
        "summary": "亚马逊云科技年度大会，自研AI芯片、推理服务与资本开支指引常在此发布。",
        "relatedStocks": [
          "亚马逊",
          "云计算",
          "AI芯片"
        ]
      },
      {
        "id": "uc30",
        "title": "Blockchain Life 2026",
        "tag": "会议/加密",
        "date": "2026-12-01",
        "region": "全球",
        "scope": "world",
        "location": "迪拜",
        "concept": "crypto",
        "source": "会议官网",
        "importance": 62,
        "summary": "全球区块链与加密资产大会，聚焦合规稳定币与RWA。",
        "relatedStocks": [
          "Coinbase",
          "加密",
          "稳定币"
        ]
      },
      {
        "id": "uc31",
        "title": "美国11月非农就业报告",
        "tag": "数据/就业",
        "date": "2026-12-04",
        "region": "美国",
        "scope": "us",
        "location": "华盛顿",
        "concept": "usMacro",
        "source": "美国劳工统计局(BLS)",
        "importance": 90,
        "summary": "12月FOMC前最重要的就业数据，影响降息路径与美元流动性定价。",
        "relatedStocks": [
          "美股",
          "美债",
          "黄金"
        ]
      },
      {
        "id": "uc32",
        "title": "NeurIPS 2026（全球AI顶会）",
        "tag": "会议/AI",
        "date": "2026-12-06",
        "region": "全球",
        "scope": "world",
        "location": "悉尼",
        "concept": "ai",
        "source": "会议官网",
        "importance": 78,
        "summary": "人工智能与机器学习顶级学术会议，前沿模型与智能体研究集中发布。",
        "relatedStocks": [
          "AI",
          "算力",
          "大模型"
        ]
      },
      {
        "id": "uc33",
        "title": "第十六届中国国际航空航天博览会（珠海航展）",
        "tag": "展会/军工",
        "date": "2026-12-07",
        "endDate": "2026-12-13",
        "region": "中国",
        "scope": "cn",
        "location": "广东珠海",
        "concept": "lowAlt",
        "source": "中国经济网/航展组委会",
        "importance": 94,
        "summary": "中国航展三十周年，超1100家企业参展、室内展览面积超15万平方米，空军海军多型新装备同台亮相，「一展三区」新格局。",
        "relatedStocks": [
          "军工",
          "商业航天",
          "航空装备",
          "无人机"
        ]
      },
      {
        "id": "uc34",
        "title": "Bitcoin MENA 2026",
        "tag": "会议/加密",
        "date": "2026-12-07",
        "region": "全球",
        "scope": "world",
        "location": "阿布扎比",
        "concept": "crypto",
        "source": "会议官网",
        "importance": 56,
        "summary": "中东数字资产大会，聚焦比特币与合规框架。",
        "relatedStocks": [
          "比特币",
          "加密"
        ]
      },
      {
        "id": "uc35",
        "title": "GITEX Global 2026",
        "tag": "会议/科技",
        "date": "2026-12-07",
        "region": "全球",
        "scope": "world",
        "location": "迪拜",
        "concept": "ai",
        "source": "会议官网",
        "importance": 58,
        "summary": "中东最大科技展，AI、网络安全与初创生态集中展示（日期以官方公告为准）。",
        "relatedStocks": [
          "AI",
          "网络安全"
        ]
      },
      {
        "id": "uc36",
        "title": "美联储FOMC 12月议息会议（含SEP与点阵图）",
        "tag": "会议/利率",
        "date": "2026-12-08",
        "endDate": "2026-12-09",
        "region": "美国",
        "scope": "us",
        "location": "华盛顿",
        "concept": "usFinance",
        "source": "美联储官方日历",
        "importance": 98,
        "summary": "12月8-9日两天会议，9日公布利率决议、经济预测与点阵图并举行主席发布会；为2026年最后一次议息，决定全球流动性年末基调。",
        "relatedStocks": [
          "美债",
          "美股",
          "黄金",
          "美元"
        ]
      },
      {
        "id": "uc37",
        "title": "The AI Summit New York 2026",
        "tag": "会议/AI",
        "date": "2026-12-09",
        "region": "美国",
        "scope": "us",
        "location": "纽约",
        "concept": "aiCapex",
        "source": "会议官网",
        "importance": 60,
        "summary": "北美AI产业峰会，企业级AI落地与治理议题。",
        "relatedStocks": [
          "AI",
          "企业软件"
        ]
      },
      {
        "id": "uc38",
        "title": "G20 第四次协调人（Sherpa）会议",
        "tag": "政治/经济",
        "date": "2026-12-10",
        "endDate": "2026-12-12",
        "region": "美国",
        "scope": "us",
        "location": "迈阿密",
        "concept": "usMacro",
        "source": "G20 官网",
        "importance": 74,
        "summary": "领导人峰会前最后一次协调会议，敲定公报与政策议程。",
        "relatedStocks": [
          "全球宏观"
        ]
      },
      {
        "id": "uc39",
        "title": "中央经济工作会议（预计）",
        "tag": "政策/顶层会议",
        "date": "2026-12-10",
        "endDate": "2026-12-12",
        "region": "中国",
        "scope": "cn",
        "location": "北京",
        "concept": "broker",
        "source": "历年惯例（日期预计，以官方公告为准）",
        "importance": 96,
        "summary": "通常在12月中旬举行，部署次年经济工作与财政货币政策基调，对A股来年主线有决定性影响（日期按历年惯例预计）。",
        "relatedStocks": [
          "A股宽基",
          "内需消费",
          "基建",
          "券商"
        ]
      },
      {
        "id": "uc40",
        "title": "美国11月CPI数据发布",
        "tag": "数据/通胀",
        "date": "2026-12-10",
        "region": "美国",
        "scope": "us",
        "location": "华盛顿",
        "concept": "usMacro",
        "source": "美国劳工统计局(BLS)",
        "importance": 84,
        "summary": "12月FOMC决议次日公布，属于决议后的新增信息，可能引发利率预期再定价。",
        "relatedStocks": [
          "美股",
          "美债",
          "黄金"
        ]
      },
      {
        "id": "uc41",
        "title": "G20 领导人峰会 2026",
        "tag": "峰会/政治",
        "date": "2026-12-14",
        "endDate": "2026-12-15",
        "region": "美国",
        "scope": "us",
        "location": "迈阿密·特朗普国家多拉尔",
        "concept": "usMacro",
        "source": "美国国务院/G20 官网",
        "importance": 98,
        "summary": "美国总统特朗普主持，21个成员经济体领导人出席，三大议程为消除监管负担、可负担能源供应链、新技术与创新；聚焦供应链、能源与金融治理。",
        "relatedStocks": [
          "全球宏观",
          "能源",
          "美股"
        ]
      },
      {
        "id": "uc42",
        "title": "美国11月PPI数据发布",
        "tag": "数据/通胀",
        "date": "2026-12-15",
        "region": "美国",
        "scope": "us",
        "location": "华盛顿",
        "concept": "usMacro",
        "source": "美国劳工统计局(BLS)",
        "importance": 70,
        "summary": "生产者物价指数，补充验证年末通胀黏性。",
        "relatedStocks": [
          "美股",
          "美债"
        ]
      },
      {
        "id": "uc43",
        "title": "美国11月PCE与Q3 GDP终值",
        "tag": "数据/宏观",
        "date": "2026-12-23",
        "region": "美国",
        "scope": "us",
        "location": "华盛顿",
        "concept": "usFinance",
        "source": "美国经济分析局(BEA)",
        "importance": 78,
        "summary": "美联储最看重的通胀指标与GDP终值同日公布。",
        "relatedStocks": [
          "美债",
          "美元",
          "美股"
        ]
      },
      {
        "id": "uc44",
        "title": "美联储12月FOMC会议纪要",
        "tag": "会议/纪要",
        "date": "2026-12-30",
        "region": "美国",
        "scope": "us",
        "location": "华盛顿",
        "concept": "usFinance",
        "source": "美联储官方日历",
        "importance": 68,
        "summary": "披露12月议息讨论细节与委员分歧，影响来年一季度降息预期。",
        "relatedStocks": [
          "美债",
          "美股",
          "黄金"
        ]
      },
      {
        "id": "uc45",
        "title": "CES 2027（国际消费电子展）",
        "tag": "展会/科技",
        "date": "2027-01-06",
        "region": "美国",
        "scope": "us",
        "location": "拉斯维加斯",
        "concept": "aiCapex",
        "source": "CES 官网（日期按惯例）",
        "importance": 92,
        "summary": "全球最大消费电子展，AI终端、智能汽车与机器人新品集中发布，为年初科技股重要催化。",
        "relatedStocks": [
          "消费电子",
          "AI终端",
          "机器人"
        ]
      },
      {
        "id": "uc46",
        "title": "世界经济论坛年会 2027（达沃斯）",
        "tag": "经济/政治",
        "date": "2027-01-18",
        "region": "欧洲",
        "scope": "world",
        "location": "瑞士达沃斯",
        "concept": "macro",
        "source": "WEF 官网（日期按惯例）",
        "importance": 88,
        "summary": "全球政商领袖年会，议题涵盖AI治理、能源转型与地缘经济，影响全年风险偏好。",
        "relatedStocks": [
          "全球宏观"
        ]
      },
      {
        "id": "uc47",
        "title": "美股科技巨头财报季（特斯拉/Meta/苹果/微软/谷歌）",
        "tag": "企业活动/财报",
        "date": "2027-01-27",
        "endDate": "2027-02-03",
        "region": "美国",
        "scope": "us",
        "location": "美国",
        "concept": "aiCapex",
        "source": "公司日历（按历年规律预计）",
        "importance": 90,
        "summary": "2027年1月下旬至2月初，苹果、微软、亚马逊、谷歌、Meta、特斯拉陆续披露假期季业绩与AI资本开支指引（日期为预计）。",
        "relatedStocks": [
          "苹果",
          "微软",
          "谷歌",
          "Meta",
          "特斯拉"
        ]
      },
      {
        "id": "uc48",
        "title": "美联储FOMC 2027年1月议息会议",
        "tag": "会议/利率",
        "date": "2027-01-26",
        "region": "美国",
        "scope": "us",
        "location": "华盛顿",
        "concept": "usFinance",
        "source": "美联储日历（预计）",
        "importance": 84,
        "summary": "2027年首次议息，公布利率决议与前瞻指引。",
        "relatedStocks": [
          "美债",
          "美股",
          "黄金"
        ]
      },
      {
        "id": "uc49",
        "title": "Web Summit Qatar 2027",
        "tag": "会议/科技",
        "date": "2027-01-31",
        "region": "全球",
        "scope": "world",
        "location": "多哈",
        "concept": "ai",
        "source": "会议官网",
        "importance": 60,
        "summary": "中东科技与创业峰会，全球创始人与投资人汇聚。",
        "relatedStocks": [
          "科技",
          "创投"
        ]
      }
    ];
    // 人物板块：全球名人发言 / 重大新闻（与 breaking 同结构，fetch 失败时回退到此）
    const CELEBRITY_EVENTS_SEED = [
      { id: 'p1', title: '马斯克：xAI 将深度整合进特斯拉，年内目标全自动驾驶', tag: '科技/AI', region: '美国', concept: 'aiCapex', time: '2026-11-09', datetime: '2026-11-09 10:00', source: '路透/特斯拉官网',
        summary: '马斯克在财报电话会上表示，xAI 大模型将全面接入特斯拉车机与 Optimus 机器人，并宣称 2027 年前实现全自动驾驶（FSD）规模化落地。',
        relatedStocks: ['特斯拉', 'AI芯片'], heat: 92, momentum: 85,
        bullConcepts: ['自动驾驶', 'AI应用', '机器人'], bearConcepts: ['传统车企'],
        bullIndustries: ['智能驾驶', 'AI应用'], bearIndustries: ['传统汽车制造'] },
      { id: 'p2', title: '特朗普：将对AI芯片出口实施新的配额管制', tag: '政治/科技', region: '美国', concept: 'usMacro', time: '2026-11-09', datetime: '2026-11-09 08:30', source: '白宫/彭博',
        summary: '特朗普宣布对高端 AI 芯片及半导体设备出口设置新的国别配额，英伟达与 AMD 对华及部分第三方市场出货预期承压。',
        relatedStocks: ['英伟达', 'AMD', '半导体'], heat: 90, momentum: 80,
        bullConcepts: ['国产替代', '半导体设备'], bearConcepts: ['英伟达', 'AI算力出口'],
        bullIndustries: ['半导体设备(国产)', '信创'], bearIndustries: ['AI芯片出口链'] },
      { id: 'p3', title: '黄仁勋在SC26公布下一代GPU路线图，强调「主权AI」', tag: '科技/AI', region: '美国', concept: 'aiCapex', time: '2026-11-07', datetime: '2026-11-07 20:00', source: '英伟达/财联社',
        summary: '黄仁勋在超算大会（SC26）演讲中发布下一代 GPU 架构路线图，提出「主权 AI」将成各国刚需。',
        relatedStocks: ['英伟达', 'AI芯片'], heat: 86, momentum: 70,
        bullConcepts: ['AI算力', '先进封装', 'HBM'], bearConcepts: [],
        bullIndustries: ['AI芯片', '先进封装', '存储'], bearIndustries: [] },
      { id: 'p4', title: '巴菲特：伯克希尔Q3减持苹果至历史低位，现金储备创新高', tag: '投资/市场', region: '美国', concept: 'usFinance', time: '2026-11-06', datetime: '2026-11-06 19:00', source: '伯克希尔13F/ CNBC',
        summary: '伯克希尔披露三季度继续大幅减持苹果，现金等价物规模刷新历史纪录；巴菲特称「在估值高位保持耐心是纪律」。',
        relatedStocks: ['苹果', '美股'], heat: 70, momentum: 45,
        bullConcepts: ['高股息', '防御板块'], bearConcepts: ['苹果', '科技龙头'],
        bullIndustries: ['公用事业', '银行'], bearIndustries: ['消费电子', '科技巨头'] },
      { id: 'p5', title: '普京：俄方愿就能源出口与 OPEC+ 协调减产', tag: '地缘/能源', region: '全球', concept: 'energy', time: '2026-11-08', datetime: '2026-11-08 15:00', source: '克里姆林宫/塔斯社',
        summary: '普京在能源论坛表示，俄罗斯准备与 OPEC+ 协调原油产量以稳定价格，言论提振油价与避险资产。',
        relatedStocks: ['中国海油', '山东黄金'], heat: 80, momentum: 75,
        bullConcepts: ['石油', '天然气'], bearConcepts: ['航空', '化工(成本端)'],
        bullIndustries: ['石油开采', '能源设备'], bearIndustries: ['航空运输', '化工'] },
      { id: 'p6', title: '拜登签署AI安全行政令补充条款，强化前沿模型审查', tag: '政治/科技', region: '美国', concept: 'usMacro', time: '2026-11-05', datetime: '2026-11-05 14:00', source: '白宫',
        summary: '拜登政府发布 AI 安全行政令补充条款，要求万亿参数以上前沿模型在训练前须向联邦报备。',
        relatedStocks: ['AI', '云计算'], heat: 65, momentum: 40,
        bullConcepts: ['合规', '网络安全'], bearConcepts: ['AI算力', '大模型'],
        bullIndustries: ['网络安全', '法律合规'], bearIndustries: ['AI应用', '云平台'] },
      { id: 'p7', title: '马云：AI 将重塑中小企业出海，阿里通义继续开源', tag: '科技/AI', region: '中国', concept: 'llm', time: '2026-11-09', datetime: '2026-11-09 11:00', source: '阿里云栖/新华社',
        summary: '马云在云栖大会视频致辞中称，AI 让中小企业第一次具备「全球货架」能力，阿里通义千问将坚持开源路线。',
        relatedStocks: ['阿里巴巴', '阿里云'], heat: 78, momentum: 72,
        bullConcepts: ['国产大模型', '跨境电商'], bearConcepts: [],
        bullIndustries: ['AI应用', '跨境电商', '云服务'], bearIndustries: [] },
      { id: 'p8', title: '雷军：小米汽车10月交付破3万，智驾全量推送', tag: '科技/汽车', region: '中国', concept: 'nev', time: '2026-11-08', datetime: '2026-11-08 20:00', source: '小米/财联社',
        summary: '雷军宣布小米汽车单月交付突破 3 万台，城市 NOA 智驾功能已全量推送，首款增程 SUV 将于次年一季度上市。',
        relatedStocks: ['小米集团', '智能驾驶'], heat: 82, momentum: 78,
        bullConcepts: ['智能驾驶', '新能源车'], bearConcepts: [],
        bullIndustries: ['新能源车', '智能驾驶'], bearIndustries: [] },
      { id: 'p9', title: 'Altman：AGI 或于2027年到来，OpenAI 将设安全委员会', tag: '科技/AI', region: '美国', concept: 'aiCapex', time: '2026-11-07', datetime: '2026-11-07 22:00', source: 'OpenAI/彭博',
        summary: '萨姆·奥尔特曼在公开访谈中表示通用人工智能（AGI）有望在 2027 年前后出现，OpenAI 将成立独立安全委员会。',
        relatedStocks: ['AI', '算力'], heat: 75, momentum: 68,
        bullConcepts: ['AI算力', '云计算'], bearConcepts: [],
        bullIndustries: ['AI', '算力基础设施'], bearIndustries: [] },
      { id: 'p10', title: '扎克伯格：Meta 开源 Llama 4 多模态版本', tag: '科技/AI', region: '美国', concept: 'aiCapex', time: '2026-11-06', datetime: '2026-11-06 10:00', source: 'Meta/路透',
        summary: '扎克伯格宣布 Meta 开源 Llama 4 多模态大模型，支持图像、视频与语音统一理解，并计划嵌入 Meta 全系应用。',
        relatedStocks: ['Meta', 'AI'], heat: 68, momentum: 50,
        bullConcepts: ['AI应用', '开源生态'], bearConcepts: [],
        bullIndustries: ['AI应用', '社交广告'], bearIndustries: [] },
      { id: 'p11', title: '库克：苹果 Apple Intelligence 明年覆盖全系设备', tag: '科技/消费电子', region: '美国', concept: 'aiCapex', time: '2026-11-05', datetime: '2026-11-05 09:00', source: '苹果/彭博',
        summary: '蒂姆·库克在投资者日上表示，Apple Intelligence 将于明年覆盖全系设备，并深度整合 Siri。',
        relatedStocks: ['苹果', '消费电子'], heat: 60, momentum: 38,
        bullConcepts: ['AI终端', '消费电子'], bearConcepts: [],
        bullIndustries: ['消费电子', 'AI终端'], bearIndustries: [] },
      { id: 'p12', title: '贝佐斯：蓝色起源将承接 NASA 登月着陆器大单', tag: '科技/航天', region: '美国', concept: 'usMacro', time: '2026-11-07', datetime: '2026-11-07 12:00', source: '蓝色起源/NASA',
        summary: '贝佐斯旗下蓝色起源宣布获 NASA 新一代登月着陆器主合同，带动航天产业链与卫星互联网板块情绪。',
        relatedStocks: ['亚马逊', '卫星互联网'], heat: 64, momentum: 55,
        bullConcepts: ['商业航天', '卫星互联网'], bearConcepts: [],
        bullIndustries: ['航天装备', '卫星互联网'], bearIndustries: [] },
      { id: 'p13', title: '孙正义：软银拟设千亿美元 AI 产业基金', tag: '投资/AI', region: '美国', concept: 'aiCapex', time: '2026-11-09', datetime: '2026-11-09 09:30', source: '软银/日经',
        summary: '孙正义宣布软银将牵头设立规模达千亿美元的 AI 产业基金，重点投向算力、机器人与能源基础设施。',
        relatedStocks: ['AI', '算力'], heat: 70, momentum: 66,
        bullConcepts: ['AI算力', '机器人', '能源'], bearConcepts: [],
        bullIndustries: ['AI', '算力基础设施', '机器人'], bearIndustries: [] },
      { id: 'p14', title: '索罗斯基金：警告美股AI估值过热，减持科技龙头', tag: '投资/市场', region: '美国', concept: 'usFinance', time: '2026-11-04', datetime: '2026-11-04 16:00', source: '13F/金融时报',
        summary: '索罗斯基金管理公司最新持仓显示，其大幅减持多家科技龙头并增持黄金与公用事业，警示市场拥挤交易风险。',
        relatedStocks: ['美股科技', '黄金'], heat: 58, momentum: 35,
        bullConcepts: ['黄金', '防御板块'], bearConcepts: ['AI科技股', '半导体'],
        bullIndustries: ['黄金', '公用事业'], bearIndustries: ['科技龙头', '半导体'] }
    ];
    // 运行时拉取人物榜单（data/celebrity-news.json）；失败回退 CELEBRITY_EVENTS_SEED
    async function fetchCelebrityNews(seq) {
      try {
        const r = await fetch('data/hot-topics/celebrity-news.json?_=' + Date.now(), { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        const arr = Array.isArray(j) ? j : (j && j.events) || [];
        // 20261109d：抓取脚本写入 generatedAt，用于面板展示「数据自动更新时间」
        // 20261109f：过期请求不得覆盖新请求的数据时间
        if (seq === undefined || seq === futureLoadSeq) futureDataTime.value = (!Array.isArray(j) && j && j.generatedAt) || '';
        return (arr && arr.length) ? arr : null;
      } catch (e) { return null; }
    }
    // ===== 20261110c：新闻范围（近 N 日）——两个面板各自独立设置 =====
    // 位置：影响力事件 / 未来事件 两个面板标题行「🔄 刷新数据」左侧各有一个选择框，各管各的，互不同步。
    // 语义：'' / null = 不选（影响力事件仍按默认 10 交易日窗口，突发/人物不限范围）；
    //       20261125b：选了 N 日 = 只统计「近 N 个收盘日窗口」内的条目。
    //       一个交易日 = 上次收盘 15:00 → 本次收盘 15:00；15:00 以后为第二天（换日）。
    //       近 N 交易日窗口 = [本次收盘往前 N 个交易日 15:00, 现在]（详见 rangeWindow）。
    //       例：现在 11/24(二)14:41 选 1 → [11/23(一)15:00, 现在]；选 2 → [11/20(五)15:00, 现在]。
    // 作用范围：inflRangeDays 管影响力事件（按事件日期）；futureRangeDays 管突发/人物（按新闻 datetime）。
    //       「未来」子版块改用 futureWithinDays：事件日期落在「今天 ~ 今天+N 个自然日」内（含进行中）。
    const NEWS_RANGE_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
    // 一次性迁移：旧版是单一共享值 newsRangeDays，升级后拆成两侧独立设置，把旧值继承给两边（之后各改各的）。
    // 迁移标记与 newsRangeDays 一并落盘（Store autosave），重复执行也安全（legacy 已清空则不会覆盖用户后续改动）。
    if (D && !D.newsRangeMigrated) {
      const legacy = Number(D.newsRangeDays) || null;
      if (legacy) {
        if (!Number(D.inflRangeDays)) D.inflRangeDays = legacy;
        if (!Number(D.futureRangeDays)) D.futureRangeDays = legacy;
      }
      D.newsRangeDays = null;
      D.newsRangeMigrated = true;
    }
    const inflRangeDays = ref((D && Number(D.inflRangeDays)) ? Number(D.inflRangeDays) : null);
    const futureRangeDays = ref((D && Number(D.futureRangeDays)) ? Number(D.futureRangeDays) : null);
    /** 20261125b：突发 = 正在发生、还没完、未来还会生变、走势突变性大的全球大事件。
     *  这类事件的判定信号（数据无 status 字段，从 time/tag/momentum/summary 推断）：
     *   ① time 含延续/后续词（起 / 进行中 / 预计 / 拟 / 持续 / 将至 / 谈判 / 调查…）→ 事态未完、还会生变；
     *   ② momentum >= 50（扩散速度快）→ 走势突变性强；
     *   ③ tag 含 地缘/冲突/监管/抗议/调查/IPO/制度/危机/诉讼/立法/炸弹/袭击 等持续演变类。
     *  满足任一即视为「进行中·会生变」，不因首报时间落在交易日窗口外而被误杀。 */
    function breakingIsOngoing(e) {
      if (!e) return false;
      const time = String(e.time || '');
      const tag = String(e.tag || '');
      const title = String(e.title || '');
      const summary = String(e.summary || '');
      // ① 延续/后续语义（time 字段最权威）
      if (/\d{4}-\d{2}(-\d{2})?\s*起|进行中|持续|预计|拟于|拟在|计划|将至|即将|谈判|磋商|调查|发酵|升温|浪潮|蔓延|升级|续|未完|尚未/.test(time)) return true;
      // ② 走势突变性：扩散速度快
      if ((Number(e.momentum) || 0) >= 50) return true;
      // ③ 持续演变类标签/标题
      if (/地缘|冲突|袭击|爆炸|战争|监管|立法|抗议|示威|调查|诉讼|IPO|上市|制度|改革|危机|制裁|关税|谈判|峰会|断电|罢工/.test(tag + ' ' + title)) return true;
      // ④ 正文里明确的进行/后续动词（保守：需出现"将/继续/后续/尚未/仍"等）
      if (/将继续|后续|尚未|仍在|仍将|预计将于|有可能进一步|或将|有望/.test(summary)) return true;
      return false;
    }
    /** 20261125b：进行中事件的延续状态文案 + 突变性徽标（供卡片展示） */
    function breakingOngoingBadge(e) {
      if (!breakingIsOngoing(e)) return null;
      const time = String(e.time || '');
      const mom = Number(e.momentum) || 0;
      if (/\d{4}-\d{2}(-\d{2})?\s*起|进行中|持续|升温|浪潮|蔓延|升级/.test(time)) return { text: '🔄 进行中·会生变', cls: 'ongoing' };
      if (mom >= 70) return { text: '⚡ 走势突变·高发散', cls: 'volatile' };
      if (/预计|拟于|拟在|计划|将至|即将|IPO|上市|制度/.test(time) || /预计|拟/.test(String(e.tag || ''))) return { text: '⏳ 后续待发生', cls: 'pending' };
      return { text: '🔄 发酵中·有后续', cls: 'ongoing' };
    }
    /** 事件/新闻时间是否落在「近 n 交易日（上次收盘 ~ 本次收盘，15:00 换日）」范围内；n 为空时恒为 true。
     *  时间字段优先级：datetime（新闻精确时间）> time > date（事件日期）。
     *  20261201c：选了范围后严格判定——无有效时间即不展示，避免旧闻/无日期条目混入交易日窗口。 */
    function newsInRange(e, n) {
      const days = Number(n) || 0;
      if (!days) return true;
      const raw = (e && (e.datetime || e.time || e.date)) || '';
      if (!raw) return false;
      const t = new Date(String(raw).replace(' ', 'T')).getTime();
      if (isNaN(t)) return false;
      const w = rangeWindow(days);
      return t >= w.startMs && t <= w.endMs;
    }
    /** 选择框显示文案：n 为空 = 不选（默认） */
    function rangeLabel(n) {
      const days = Number(n) || 0;
      return days ? ('近 ' + days + ' 日') : '不选（默认）';
    }
    const inflRangeLabel = computed(() => rangeLabel(inflRangeDays.value));
    const futureRangeLabel = computed(() => rangeLabel(futureRangeDays.value));
    /** 影响力事件：改自己的范围 → 只重算影响力列表（不影响右侧未来事件） */
    function setInflRangeDays(v) {
      const n = Number(v);
      inflRangeDays.value = (n > 0) ? n : null;
      if (D) D.inflRangeDays = inflRangeDays.value;
      loadInfluenceAsync();
    }
    /** 未来事件：改自己的范围 → 只重算未来事件列表（不影响左侧影响力事件） */
    function setFutureRangeDays(v) {
      const n = Number(v);
      futureRangeDays.value = (n > 0) ? n : null;
      if (D) D.futureRangeDays = futureRangeDays.value;
      loadFutureData();
    }
    const futureRegion = ref('breaking');   // 'breaking' 突发 | 'future' 未来 | 'people' 人物
    const futureEvents = ref([]);
    const futureLoading = ref(false);
    const futureError = ref('');
    const futureDate = ref('');
    const futureLastRefresh = ref('');
    // 20261109d：数据文件由 GitHub Actions 每小时自动抓取生成，记录其 generatedAt
    const futureDataTime = ref('');
    // 20261109a：双指标排序口径（与影响力事件同逻辑）：'investors' 按影响股民数 | 'people' 按影响人数 | 'date' 仅未来子版块可用（按日期升序）
    const futureSortBy = ref('investors');
    // 20261109a：突发自动刷新（每 futureRefreshMs 拉取 data/breaking-events.json，新出现事件红色标识）
    const futureAutoRefresh = ref(true);
    const futureRefreshMs = ref(600000);      // 默认 10 分钟；可选 3600000（1 小时）
    const futureSeenIds = ref(new Set());      // 已展示过的突发 id（用于判断「新」）
    let futureRefreshTimer = null;
    // 20261109f：异步加载序号。快速切换子版块 / 覆盖范围时，旧请求后返回会覆盖新结果，
    // 这里用 seq 丢弃过期响应，保证「中国/美国/全球」筛选始终与当前选择一致。
    let futureLoadSeq = 0;
    function futureRegionLabel(r) { return r === 'breaking' ? '突发' : (r === 'people' ? '人物' : '未来'); }
    // ===== 20261109e：未来事件「中国 / 美国 / 全球」全覆盖 + 过期过滤 =====
    // 根因：原「未来」子版块只是 17 条写死的数组，无中国会议、无自动抓取、无日期过滤，
    // 导致 11/9 当天在合肥举办的「太空云产业生态大会」等同日/进行中事件完全不展示。
    // 现在：运行时读多源聚合快照（财经日历 + 6 路新闻 + 精选底库），并统一按今天过滤。
    const futureScope = ref('all');      // all | cn | us | world（仅未来子版块生效）
    const futureAllEvents = ref([]);     // 区域筛选前的全量，用于按钮上的计数
    function todayISO() {
      const d = new Date();
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    // 20261110k：股市收盘窗口（近 N 日）。以每天 15:00 收盘为边界、跳过周末（周六/周日）的交易日窗口。
    // 近 N 日 = 起点（第 N-1 个交易日前那天的 15:00 收盘）→ 终点（现在）。
    //   选 1 = 今天（或最近交易日）15:00 ~ 现在；选 2 = 昨天（或最近交易日）15:00 ~ 现在；以此类推。
    function _isoOf(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    /** 取 base 当天或之前最近的一个交易日（跳过周六/周日），返回 Date（零点） */
    function mostRecentTradingDay(base) {
      const d = new Date(base); d.setHours(0, 0, 0, 0);
      while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
      return d;
    }
    /** k=0 → 今天（或最近交易日）；k>=1 → 再向前数 k 个完整交易日，返回 YYYY-MM-DD */
    function tradingDayOffsetISO(k) {
      const d = mostRecentTradingDay(new Date());
      for (let i = 0; i < (k | 0); i++) {
        do { d.setDate(d.getDate() - 1); } while (d.getDay() === 0 || d.getDay() === 6);
      }
      return _isoOf(d);
    }
    /** 20261125b：统一「近 N 交易日」窗口 = 上次收盘(15:00) ~ 本次收盘(15:00)。
     *  用户定义：一个交易日 = 上次收盘至今天收盘期间的新闻；收盘 15:00 以后为第二天。
     *  口径与全站 HotTopics.defaultWindowEnd/Start 完全一致（15:00 换日、跳周末）：
     *    本次收盘 = 未到今天 15:00 → 今天 15:00；已过 → 下一交易日 15:00；
     *    上次收盘 = 本次收盘的前一交易日 15:00。
     *  近 N 交易日起点 = 本次收盘往前 N 个交易日的 15:00（即第 N 个「上次收盘」）。
     *  例：现在 11/24(二)14:41 选「近1」→ 起点 11/23(一)15:00，本次收盘 11/24 15:00；
     *      盘中取数到「现在」，故实际区间 = 11/23 15:00 ~ 11/24 14:41。
     *  （修复前起点误取「今天 15:00」，盘中 14:41 时起点>终点 → 空集 → 无数据。） */
    function rangeWindow(n) {
      const days = Math.max(1, Number(n) || 1);
      const HT = ht_();
      if (HT && HT.defaultWindowEnd && HT.shiftTradingDay && HT.WIN_CUTOFF_HOUR != null) {
        const H = HT.WIN_CUTOFF_HOUR;
        const close = HT.defaultWindowEnd();                       // 本次收盘 Date（15:00）
        const closeDay = new Date(close.getFullYear(), close.getMonth(), close.getDate());
        const startDay = HT.shiftTradingDay(closeDay, -days);      // 往前 N 个交易日
        const atH = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), H, 0, 0, 0);
        return { startMs: atH(startDay).getTime(), endMs: close.getTime(), startISO: _isoOf(startDay), endISO: _isoOf(closeDay) };
      }
      // 回退（HotTopics 未加载时）：等价的 15:00 换日 + 跳周末算法
      const now = new Date();
      const H = 15;
      const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const todayClose = new Date(now.getFullYear(), now.getMonth(), now.getDate(), H, 0, 0, 0);
      const sh = (d, delta) => { const c = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const step = delta > 0 ? 1 : -1; let left = Math.abs(delta); while (left > 0) { c.setDate(c.getDate() + step); if (c.getDay() !== 0 && c.getDay() !== 6) left--; } return c; };
      const closeDay = now.getTime() < todayClose.getTime() ? today0 : sh(today0, 1);
      const startDay = sh(closeDay, -days);
      const atH = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), H, 0, 0, 0);
      return { startMs: atH(startDay).getTime(), endMs: atH(closeDay).getTime(), startISO: _isoOf(startDay), endISO: _isoOf(closeDay) };
    }
    /** 近 n 交易日窗口起点（毫秒）：本次收盘往前 n 个交易日 15:00 */
    function rangeStartMs(n) { const w = rangeWindow(n); return isNaN(w.startMs) ? 0 : w.startMs; }
    /** 近 n 交易日窗口起点日期（YYYY-MM-DD），用于按日期比较 / 文案 */
    function rangeStartISO(n) { return rangeWindow(n).startISO; }
    /** 近 n 交易日窗口终点日期（YYYY-MM-DD）= 本次收盘日（15:00 换日后） */
    function rangeEndISO(n) { return rangeWindow(n).endISO; }
    /** 未来子版块：事件日期落在「今天 ~ 今天+N 个自然日」内（含进行中、含第 N 天）。
     *   开始时间不超过 N 天、结束时间不早于今天，即视为「未来 N 日内」。n 为空时恒 true。 */
    function futureWithinDays(e, n) {
      const days = Number(n) || 0;
      if (!days) return true;
      const dStart = daysFromToday(e && e.date);
      const dEnd = daysFromToday((e && e.endDate) || (e && e.date));
      if (dStart === null || dEnd === null) return true;
      return dStart <= days && dEnd >= 0;
    }
    // 进行中的会期（date 已过但 endDate 未过）必须保留；已结束的直接淘汰
    function isUpcoming(e) { return !!(e && e.date && (e.endDate || e.date) >= todayISO()); }
    function futureIsOngoing(e) {
      const d = daysFromToday(e && e.date);
      return d !== null && d < 0 && !!(e && e.endDate && e.endDate >= todayISO());
    }
    function upcomingScope(e) {
      const s = e && e.scope;
      if (s === 'cn' || s === 'us' || s === 'world') return s;
      const ir = FUTURE_REGION_MAP[e && e.region] || 'world';
      return ir === 'cn' ? 'cn' : (ir === 'us' ? 'us' : 'world');
    }
    function futureScopeCounts() {
      const c = { all: 0, cn: 0, us: 0, world: 0 };
      futureAllEvents.value.forEach(e => { c.all++; const s = upcomingScope(e); if (c[s] !== undefined) c[s]++; });
      return c;
    }
    function futureScopeLabel() {
      return ({ all: '全部', cn: '中国', us: '美国', world: '全球' })[futureScope.value] || '全部';
    }
    // 距今天数：以本地零点对齐，避免时区导致 ±1 天误差
    function daysFromToday(iso) {
      const now = new Date(); now.setHours(0, 0, 0, 0);
      const d = new Date(iso + 'T00:00:00');
      if (isNaN(d.getTime())) return null;
      return Math.round((d - now) / 86400000);
    }
    // 复用「影响力事件」同一套双指标计算（A = max(概念影响范围人口 × r, S)、股民占比 S/A）；
    // 20261112a：影响人数与区域分类无关，display region 只保留给配色 class。
    function resolveFutureImpact(e) {
      const ir = FUTURE_REGION_MAP[e.region] || 'world';
      const r = resolveInfluence({ ...e, region: ir, concept: e.concept });
      r.region = e.region;   // 还原展示用 region 文案
      r._ir = ir;            // 影响区域口径（用于配色 class）
      return r;
    }
    function futureSortLabel() {
      const k = futureSortBy.value;
      if (k === 'date') return '日期';
      if (k === 'time') return '时间';
      if (k === 'surge') return '冲击度';
      if (k === 'cnimp') return '对中国';
      return (k === 'people') ? '影响人数' : '影响股民数';
    }
    // 20261203b：飙升度 → 冲击度。口径（用户 2026-12-03 明确）：
    //   冲击度 = 突发事件对「过去制度 / 既有规则秩序」的冲击程度，0~100。
    //   ① 制度冲击 0~50：是否推翻 / 废止 / 替代 / 重构既有制度、规则、标准、秩序；
    //      20261203c：临界主题（抗量子/后量子密码替代现有加密体系等）直接取满 50，
    //      使这类新闻按冲击度排序时排第一；词典可扩充，以后同类主题自动生效。
    //   ② 全球报道密度 0~30：从全球新闻池（11 平台快照 + 今日头条 + 今日头条前50热榜 + 同花顺，
    //      最近一个月）按时间段统计语义同题报道条数，体现「新闻铺天盖地」；
    //   ③ 社会反应 0~20：各国重视 / 股市反应 / 资本反应 / 专家反应（辅助信号，权重低于制度冲击）。
    // 不按时间衰减——时间窗口由新闻池筛选保证，冲击度只衡量「冲击了什么、冲击多大」。
    function _evtTimeMs(e) {
      const s = e && (e.datetime || e.time);
      if (!s) return null;
      const t = new Date(String(s).replace(' ', 'T'));
      return isNaN(t.getTime()) ? null : t.getTime();
    }
    // 20261203c：制度级「临界冲击」主题（整条改写既有规则/标准，如后量子密码替代 RSA）直接取满 50，
    // 使这类全网大热事件按冲击度排序时排在一般强/中冲击事件之前；词典可扩展，后续同类主题自动生效。
    // 20261205b：新增全球级科学突破词典（用户指示：OpenAI 攻克庞加莱猜想这类新闻必须冲击度第一），
    //   与抓取脚本 SHOCK_CRITICAL_RE 同口径。
    const SHOCK_CRITICAL_RE = /抗量子|后量子|量子加密|量子密码|量子安全|格密码|post[- ]?quantum|PQC|NIST.*(密码|加密)|quantum.*(crypt|encrypt|secur)|加密体系|密码体系|RSA-?\d{3,4}|换密码|推翻.*制度|废除.*制度|修宪|军事政变|猜想|证伪|数学突破|数学证明|庞加莱|哥德巴赫|黎曼猜想|诺贝尔奖|菲尔兹奖|科学突破|攻克.{0,12}(猜想|难题|世纪难题)|首次证明|核聚变|常温超导|室温超导|引力波|暗物质|外星生命|AGI|超级智能/i;
    // 制度冲击词典：强冲击（推翻/废止/替代/量子加密体系等）25 分，中冲击 12，弱冲击 6，累计封顶 50。
    const SHOCK_STRONG_RE = /推翻|颠覆|废止|废除|取缔|政变|修宪|退群|协议破裂|制度变革|标准更替|替代现有|淘汰现有|解禁|禁令|制裁|脱钩|断供|出口管制|量子|加密|密码|quantum|后量子/i;
    const SHOCK_MID_RE = /改革|重构|重写|新规|监管|立法|限制|审查|调查|起诉|下台|辞职|调整|新标准|问责/i;
    const SHOCK_WEAK_RE = /变化|变动|升级|表态|警告|争议|博弈/i;
    // 社会反应四类辅助信号，各 5 分，累计封顶 20。
    const SHOCK_STATE_RE = /联合国|G7|G20|欧盟|白宫|国会|央行|各国|多国|政府|监管层/i;
    const SHOCK_MARKET_RE = /股价|涨停|跌停|暴跌|大涨|市值|A股|美股|港股|板块异动|概念股|期货|金价|油价/i;
    const SHOCK_CAPITAL_RE = /融资|估值|收购|并购|基金|风投|资本|投资|上市|IPO/i;
    const SHOCK_EXPERT_RE = /专家|分析师|学者|研究|警告|报告|机构/i;
    /** 全球新闻池里与该事件语义同题的报道条数（复用影响力事件的语义词集，口径一致） */
    function _shockSameNewsCount(e) {
      const title = String(e && (e.title || e.originTitle) || '');
      if (!title || !Array.isArray(_inflNewsFlat) || !_inflNewsFlat.length) return 0;
      const A = semTokensMemo(title);
      if (!A.size) return 0;
      let n = 0;
      for (const it of _inflNewsFlat) {
        const B = semTokensMemo(String(it && it.text || ''));
        if (!B.size) continue;
        let inter = 0;
        A.forEach(x => { if (B.has(x)) inter++; });
        if (inter / Math.min(A.size, B.size) >= SEM_SAME_THRESHOLD) n++;
      }
      return n;
    }
    /** 20261203c：今日头条前 50 热榜中与事件同题的条数（榜位越靠前越能体现「全网火热」） */
    function _shockHotBoardCount(e) {
      const title = String(e && (e.title || e.originTitle) || '');
      if (!title || !Array.isArray(_inflHotBoard) || !_inflHotBoard.length) return 0;
      const A = semTokensMemo(title);
      if (!A.size) return 0;
      let n = 0;
      for (const h of _inflHotBoard) {
        const B = semTokensMemo(String(h && h.title || ''));
        if (!B.size) continue;
        let inter = 0;
        A.forEach(x => { if (B.has(x)) inter++; });
        if (inter / Math.min(A.size, B.size) >= SEM_SAME_THRESHOLD) n++;
      }
      return n;
    }
    function computeShock(e) {
      if (!e) return 0;
      const text = String(e.title || '') + ' ' + String(e.summary || '');
      // ① 制度冲击（0~50）：临界主题（后量子密码迁移等）取满，其它按强/中/弱累计。
      let institution = 0;
      if (SHOCK_CRITICAL_RE.test(text)) institution = 50;
      else {
        if (SHOCK_STRONG_RE.test(text)) institution += 25;
        if (SHOCK_MID_RE.test(text)) institution += 12;
        if (SHOCK_WEAK_RE.test(text)) institution += 6;
        institution = Math.min(50, institution);
      }
      // ② 全球报道密度（0~30）：全球新闻池同题报道 + 今日头条前 50 热榜同题条数（最多折算 3 条）
      const n = _shockSameNewsCount(e) + Math.min(3, _shockHotBoardCount(e));
      const density = n >= 8 ? 30 : n >= 4 ? 22 : n >= 2 ? 14 : n >= 1 ? 8 : 0;
      // ③ 社会反应（0~20）
      let reaction = 0;
      if (SHOCK_STATE_RE.test(text)) reaction += 5;
      if (SHOCK_MARKET_RE.test(text)) reaction += 5;
      if (SHOCK_CAPITAL_RE.test(text)) reaction += 5;
      if (SHOCK_EXPERT_RE.test(text)) reaction += 5;
      return Math.max(5, Math.min(100, Math.round(institution + density + reaction)));
    }
    /** 兼容旧字段名：surge 继续写入，供既有模板 / 旧测试读取，数值与冲击度一致 */
    function computeSurge(e) { return computeShock(e); }
    /** 调试/验证用：今日头条前 50 热榜中与事件同题的条数 */
    function shockHotBoardCount(e) { return _shockHotBoardCount(e); }
    // 冲击度配色：≥80 红(强冲击) / ≥60 橙(中等冲击) / 其余 蓝(一般)
    function shockClass(s) {
      s = Number(s) || 0;
      if (s >= 80) return 'surge-hot';
      if (s >= 60) return 'surge-warm';
      return 'surge-normal';
    }
    const surgeClass = shockClass;
    function _evtSortTime(e) { const ms = _evtTimeMs(e); return ms == null ? 0 : ms; }
    function sortFuture(list) {
      const k = futureSortBy.value;
      const arr = [...(list || [])];
      // 20261109e：同日事件按重要度降序（人工精选底库 > 自动抓取条目），今日/进行中的排最前
      if (k === 'date') return arr.sort((a, b) => (a.date || '').localeCompare(b.date || '')
        || (Number(b.importance) || 0) - (Number(a.importance) || 0));
      if (k === 'time') return arr.sort((a, b) => _evtSortTime(b) - _evtSortTime(a));   // 离现在最近在前
      if (k === 'surge') return arr.sort((a, b) => (Number(b.surge) || 0) - (Number(a.surge) || 0));
      if (k === 'cnimp') return arr.sort((a, b) => (Number(b.cnImp && b.cnImp.score) || 0) - (Number(a.cnImp && a.cnImp.score) || 0));
      const key = (k === 'people') ? 'affectedPeople' : 'affected';
      return arr.sort((a, b) => (Number(b[key]) || 0) - (Number(a[key]) || 0));
    }
    function persistFutureSeen() {
      if (D) D.futureSeenIds = Array.from(futureSeenIds.value);
      if (typeof Store !== 'undefined' && Store.saveNow) Store.saveNow();
    }
    // 20261109e：运行时拉取「未来事件」多源聚合快照（财经日历 + 6 路新闻 + 精选底库）。
    // fetch 失败时回退内嵌 UPCOMING_EVENTS（同样含太空云大会 / COP31 / APEC深圳 / G20 / FOMC）。
    async function fetchUpcomingEvents(seq) {
      try {
        const r = await fetch('data/hot-topics/upcoming-events.json?_=' + Date.now(), { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        const arr = Array.isArray(j) ? j : (j && j.events) || [];
        if (seq === undefined || seq === futureLoadSeq) futureDataTime.value = (!Array.isArray(j) && j && j.generatedAt) || '';
        return (arr && arr.length) ? arr : null;
      } catch (e) { return null; }
    }
    // 运行时拉取实时突发数据源（data/breaking-events.json）；失败回退 BREAKING_EVENTS_SEED
    async function fetchBreakingEvents(seq) {
      try {
        const r = await fetch('data/hot-topics/breaking-events.json?_=' + Date.now(), { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        const arr = Array.isArray(j) ? j : (j && j.events) || [];
        // 20261109d：抓取脚本写入 generatedAt，用于面板展示「数据自动更新时间」
        if (seq === undefined || seq === futureLoadSeq) futureDataTime.value = (!Array.isArray(j) && j && j.generatedAt) || '';
        return (arr && arr.length) ? arr : null;
      } catch (e) { return null; }
    }
    /** 20261119a：未来事件（突发/人物）语义首报锚定。
     *  口径：语义相同（含义相同，非字面百分比）的新闻视为同一新闻；同一新闻在不同平台/时间报道
     *  （误差几小时~几天）一律按首次报道时间锚定；很多年前的同类旧闻不参与锚定。
     *  做法：对事件列表按标题语义聚类，每组取组内最早的 datetime 作为首报时间，
     *  把组内每条事件的时间统一为该首报（影响排序/范围筛选/卡片展示），
     *  同时记录 _origDatetime（各条原本时间）与 _sameNewsCount（同新闻跨平台报道条数）供展示。
     *  超出最近一个月的旧事件直接排除。 */
    function futureAnchorFirstReport(src) {
      const oneMonthAgo = dateOffsetISO(30);
      const arr = Array.isArray(src) ? src.map(e => ({ ...e })) : [];
      // 只保留最近一个月内发生的事件（首报新鲜口径）
      const fresh = arr.filter(e => {
        const t = String(hfeiEvtDateOf(e) || (e.datetime || e.time || e.date || ''));
        return t && t >= oneMonthAgo;
      });
      // 语义聚类：标题语义相同 → 同一新闻组
      const groups = [];
      fresh.forEach(e => {
        const title = String(e.title || '');
        let g = groups.find(gr => gr.title && semIsSameNews(gr.title, title));
        if (!g) { g = { title, members: [] }; groups.push(g); }
        g.members.push(e);
      });
      const out = [];
      groups.forEach(g => {
        // 组内最早报道时间 = 首报时间
        const sorted = g.members.slice().sort((a, b) => {
          const ta = String(a.datetime || a.time || ''), tb = String(b.datetime || b.time || '');
          return ta.localeCompare(tb);
        });
        const firstMs = sorted[0] ? _evtTimeMs(sorted[0]) : null;
        const firstISO = sorted[0] ? String(sorted[0].datetime || sorted[0].time || '') : '';
        sorted.forEach(e => {
          e._origDatetime = String(e.datetime || e.time || '');   // 各条原始报道时间
          e._sameNewsCount = sorted.length;                        // 同一新闻跨平台/时间报道条数
          e._firstReport = true;
          if (firstISO) { e.datetime = firstISO; e.time = firstISO; }  // 统一锚定到首报时间
          if (firstMs != null) e._timeKey = firstISO;
          out.push(e);
        });
      });
      return out;
    }
    async function loadFutureData({ initial = false } = {}) {
      // 20261109f：每次加载分配序号；快速切换子版块/覆盖范围时，旧请求后返回不得覆盖新结果
      const seq = ++futureLoadSeq;
      const reg = futureRegion.value;
      const scopeAtStart = futureScope.value;
      let list = [];
      let allUpcoming = null;
      if (reg === 'breaking') {
        // 20261203b：冲击度的「全球报道密度」依赖全球新闻池，先确保池已加载（缓存命中后极快）
        const [remote] = await Promise.all([fetchBreakingEvents(seq), inflEnsureNews()]);
        // 20261120g：突发子版块剔除指数类新闻（ETF/涨跌停连板/股指播报）
        const rawAll0 = (remote && remote.length) ? remote : BREAKING_EVENTS_SEED;
        // 20261203c：全球新闻池里的制度级高冲击主题（后量子密码迁移等）实时补录进突发池，
        // 抓取快照未及时更新时也能出现，并按冲击度排序置顶。
        const rawAll = buildShockBreakingEvents(rawAll0);
        const raw = rawAll.filter(e => !inflIsEvtIndexNews(e));
        // 20261119a：先按语义首报锚定（同义新闻取最早报道时间、排除一个月外旧闻），
        // 再用首报时间参与本面板自己的「近 N 日」范围筛选（不影响左侧影响力事件）
        // 20261201c：突发 = 已发生 + 正在发生 + 未来还会生变 + 走势突变 的全球大事件。
        //   「进行中·会生变」仅作卡片徽标，不再豁免交易日窗口——用户明确要求：选了「近 N 交易日」
        //   后列表里的每条新闻首报时间都必须落在窗口内，禁止 11-08 这类旧闻混入「近 1 交易日」。
        const src0 = futureAnchorFirstReport(raw);
        src0.forEach(e => {
          e._ongoing = breakingIsOngoing(e);
          e._ongoingBadge = breakingOngoingBadge(e);
        });
        const src = Number(futureRangeDays.value)
          ? src0.filter(e => newsInRange(e, futureRangeDays.value))
          : src0;
        // initial：首屏把这些 id 标记为已见，避免初始事件被误标红；非 initial：新 id 标红，加载后延迟标记为已见
        if (initial) { src0.forEach(e => futureSeenIds.value.add(e.id)); persistFutureSeen(); }
        // 20261204b：突发卡片的利好/利空也走主体校正——新闻主体所属子概念（如后量子加密→量子科技）
        //   必须排在第一位，抓取快照里的粗粒度主题模板不再顶掉真正的主体受益方。
        list = src.map(e => inflWithBullBear(withCnImp(resolveFutureImpact(e))));
        list.forEach(e => { e.shock = computeShock(e); e.surge = e.shock; e._new = !futureSeenIds.value.has(e.id); });
        list = sortFuture(list);
        if (!initial) {
          setTimeout(() => { src0.forEach(e => futureSeenIds.value.add(e.id)); persistFutureSeen(); }, 80);
        }
      } else if (reg === 'people') {
        const [remote] = await Promise.all([fetchCelebrityNews(seq), inflEnsureNews()]);
        // 20261120g：人物子版块同样剔除指数类新闻
        const rawAll = (remote && remote.length) ? remote : CELEBRITY_EVENTS_SEED;
        const raw = rawAll.filter(e => !inflIsEvtIndexNews(e));
        const src0 = futureAnchorFirstReport(raw);
        const src = Number(futureRangeDays.value) ? src0.filter(e => newsInRange(e, futureRangeDays.value)) : src0;
        list = src.map(e => inflWithBullBear(withCnImp(resolveFutureImpact(e))));
        list.forEach(e => { e.shock = computeShock(e); e.surge = e.shock; e._new = false; });   // 人物为静态榜单，不标红
        list = sortFuture(list);
      } else {
        // 20261109e：优先用多源聚合快照；失败回退内嵌精选底库（同样覆盖中美及全球重大事件）
        const remote = await fetchUpcomingEvents(seq);
        // 20261120g：未来子版块剔除指数类新闻（宏观数据「成屋签约销售指数/PCE物价指数」豁免保留）
        const srcAll = (remote && remote.length) ? remote : UPCOMING_EVENTS;
        const src = srcAll.filter(e => !inflIsEvtIndexNews(e));
        // 统一按「今天」过滤：已结束剔除，今日举行与会期进行中的一律保留
        // 20261110k：若设置了「近 N 日」范围，「未来」子版块只保留距今不超过 N 天的事件
        const all = src.filter(isUpcoming).filter(e => futureWithinDays(e, futureRangeDays.value)).map(e => withCnImp(resolveFutureImpact(e)));
        all.forEach(e => { e._scope = upcomingScope(e); e.shock = computeShock(e); e.surge = e.shock; });
        allUpcoming = all;
        list = (scopeAtStart === 'all') ? [...all] : all.filter(e => e._scope === scopeAtStart);
        list = sortFuture(list);
      }
      if (seq !== futureLoadSeq) return;   // 过期响应直接丢弃
      futureAllEvents.value = (reg === 'future' && allUpcoming) ? allUpcoming : [];
      futureEvents.value = list;
      // 20261109e：三个子版块都展示抓取快照真实更新时间；未来事件不再是静态编排
      if (reg === 'future') futureDate.value = futureDataTime.value
        ? ('多源实时聚合 · 中国/美国/全球 · 数据更新于 ' + futureDataTime.value)
        : '多源实时聚合 · 中国/美国/全球（本地精选底库）';
      else futureDate.value = futureDataTime.value
        ? ('多源实时聚合 · 数据更新于 ' + futureDataTime.value)
        : '实时整理';
      futureError.value = '';
      futureLastRefresh.value = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    }
    function setFutureRegion(r) {
      futureRegion.value = r;
      if (D && D.futureRegion !== undefined) D.futureRegion = r;
      // 20261117a：排序依据条移到子版块上方，统一对三个子版块生效——切换子版块不再重置排序口径
      loadFutureData();
    }
    // 20261109e：未来子版块的覆盖范围筛选（全部 / 中国 / 美国 / 全球），持久化到 Store.data
    function setFutureScope(s) {
      if (s !== 'all' && s !== 'cn' && s !== 'us' && s !== 'world') s = 'all';
      futureScope.value = s;
      if (D) D.futureScope = s;
      loadFutureData();
    }
    function setFutureSort(k) {
      if (k !== 'date' && k !== 'people' && k !== 'investors' && k !== 'surge' && k !== 'time' && k !== 'cnimp') k = 'investors';
      futureSortBy.value = k;
      if (D && D.futureSortBy !== undefined) D.futureSortBy = k;
      loadFutureData();
    }
    function startFutureAutoRefresh() {
      stopFutureAutoRefresh();
      if (!futureAutoRefresh.value) return;
      futureRefreshTimer = setInterval(() => {
        if (futureRegion.value === 'breaking') refreshFuture(true);
      }, futureRefreshMs.value);
    }
    function stopFutureAutoRefresh() {
      if (futureRefreshTimer) { clearInterval(futureRefreshTimer); futureRefreshTimer = null; }
    }
    function setFutureAutoRefresh(on) {
      futureAutoRefresh.value = !!on;
      if (D) D.futureAutoRefresh = futureAutoRefresh.value;
      if (futureAutoRefresh.value) startFutureAutoRefresh(); else stopFutureAutoRefresh();
      showToast(futureAutoRefresh.value ? '已开启突发自动刷新' : '已暂停突发自动刷新', 'info');
    }
    function setFutureRefreshMs(ms) {
      futureRefreshMs.value = ms;
      if (D) D.futureRefreshMs = ms;
      startFutureAutoRefresh();   // 用新间隔重启轮询
    }
    async function refreshFuture(silent) {
      if (futureLoading.value) return;
      futureLoading.value = true;
      try {
        await loadFutureData();
        const reg = futureRegionLabel(futureRegion.value);
        const newCount = futureEvents.value.filter(e => e._new).length;
        if (!silent) {
          let msg = `已刷新未来事件（${futureEvents.value.length} 条，${reg}）`;
          if (futureRegion.value === 'breaking' && newCount > 0) msg += `，🔴 新突发 ${newCount} 条`;
          showToast(msg, 'success');
        } else if (futureRegion.value === 'breaking' && newCount > 0) {
          showToast(`突发自动刷新：发现 ${newCount} 条新事件`, 'success');
        }
      } catch (e) {
        futureError.value = (e && e.message) || '未来事件获取失败';
        if (!silent) showToast('未来事件获取失败：' + (e && e.message || e), 'error');
      } finally { futureLoading.value = false; }
    }

    const inflRegion = ref('world');   // 'cn' | 'us' | 'world'
    const inflSortBy = ref('investors'); // 'investors' 按影响股民数排序 | 'people' 按影响人数排序
    const inflEvents = ref([]);        // 当前区域已按 inflSortBy 指定指标降序排列的事件
    const inflLoading = ref(false);
    const inflError = ref('');
    const inflDate = ref('');          // 数据整理时间
    // 20261108b：口径说明可一键隐藏（按钮在说明文字左侧）；状态写入 Store.data，由 autosave 落盘并随 Gist 同步
    const inflInfoHidden = ref(false);
    function toggleInflInfo() {
      inflInfoHidden.value = !inflInfoHidden.value;
      if (D) D.inflInfoHidden = inflInfoHidden.value;
    }
    function regionLabel(r) { return r === 'cn' ? '中国' : r === 'us' ? '美国' : '全世界'; }
    // ===== 20261204d：「对中国」比例（排序指标 cnimp）=====
    // 字段含义：新闻事件对中国受影响概念/行业市场的影响比例（%），按比例从大到小排序。
    // 计算逻辑（用户 2026-12-04 指定）：对中国比例 = 中国受影响市场规模 ÷ 中国该概念/行业市场总规模 × 100。
    //   例：算力市场中国 1 万亿美元；美国禁止英伟达服务器对华供给，中国采用英伟达服务器产生的算力
    //       有 8000 亿美元 → 8000/10000 = 80%，利好国产替代与华为昇腾。
    // 估算方式（可解释规则，不引外部数据）：
    //   ① 显式金额：文本中出现「X 亿美元 / X 万亿美元」→ 作为受影响规模，÷ 市场规模表 → 精确比例；
    //   ② 无显式金额 → 按事件强度分级：强冲击（断供/禁售/出口管制/制裁/脱钩/禁止）80%；
    //      中冲击（限制/审查/关税/调查/暂停）50%；弱冲击（呼吁/表态/关注/拟/计划）25%；
    //      未命中中国概念/行业词 → 5%（对中国市场基本无影响）；
    //   ③ 有显式金额但查不到市场规模 → 取 max(40%, 强度分级)，金额 ≥500 亿美元按 80% 计。
    // 字段键 cnimp 与旧数据契约不变，score = 对中国比例（%）；dir 判定沿用：利好红 / 利空绿。
    const CN_INDUSTRY_WORDS = ['国产替代','信创','稀土','军工','电网','储能','光伏','锂电','新能源','医保','房贷','白酒','消费','跨境电商','人民币','基建','钢铁','煤炭','电力','环保','绿电','芯片','半导体','算力','数据中心','数字经济','低空经济','机器人','汽车','新能源车','地产','银行','保险','农业','大飞机','北斗','5G','6G','短剧','游戏','影视','旅游','免税','一带一路','中欧班列','出口','关税','能源安全','粮食安全','科技自主','碳交易','环保工程','电力运营','电力设备','智能驾驶','AI应用','先进封装','高股息','医药','医疗','人工智能','量子','核电','风电','氢能','消费电子','食品饮料','化工','机械','传媒','教育'];
    const CN_STOCK_WORDS = ['A股','沪深','上证','深证','创业板','科创板','北交所','港股','中概股','H股','涨停','跌停','成交额','北向资金','两融','融资融券','IPO','新股','券商','基金','险资','股民','市值','指数','大盘','上证指数','深证成指','创业板指','恒生指数','定增','减持','增持','回购','分红','财报','业绩','龙头股','概念股','股价'];
    const CN_IMPACT_WORDS = CN_INDUSTRY_WORDS.concat(CN_STOCK_WORDS);
    // 20261128d：三个子版块的重要程度口径——
    //   中国新闻：只统计中国境内新闻，重要程度 = 中国境内范围的影响程度（中国产业 + A股等中国市场词）；
    //   美国新闻 / 世界新闻：只统计世界境内新闻，重要程度 = 世界境内范围的影响程度（全球产业 + 全球市场词）。
    const WORLD_INDUSTRY_WORDS = ['全球','世界','美国','美联储','美元','美股','欧洲','欧盟','欧元','日本','韩国','印度','中东','原油','黄金','大宗商品','海运','贸易','关税','供应链','气候','联合国','G20','WTO','IMF','AI','人工智能','芯片','半导体','算力','新能源','电动车','光伏','储能','军工','医药','通胀','降息','加息','汇率','科技','互联网','云计算','量子','航天'];
    const WORLD_MARKET_WORDS = ['全球市场','世界市场','美股','欧股','日经','纳斯达克','标普','道指','美元指数','美债','国债收益率','原油期货','黄金期货','汇率','降息预期','加息预期','资金流向','风险资产','大宗商品','指数','股市','股价','财报','业绩'];
    function inflImportanceScopeOf(e) {
      const r = String((e && (e._ir || e.region)) || '');
      return r === 'cn' ? 'cn' : 'world';
    }
    function _impWordSets(scope) {
      return scope === 'cn'
        ? { ind: CN_INDUSTRY_WORDS, mkt: CN_STOCK_WORDS, iBit: 1, mBit: 2 }
        : { ind: WORLD_INDUSTRY_WORDS, mkt: WORLD_MARKET_WORDS, iBit: 4, mBit: 8 };
    }
    /** 统计文本命中的不同词个数（同词只计一次，封顶 cap） */
    function _cnCountHits(text, words, cap) {
      const s = String(text || '');
      let n = 0;
      for (const w of words) if (s.indexOf(w) >= 0 && ++n >= cap) break;
      return n;
    }
    function _cnHitCount(list) {
      let n = 0;
      (list || []).forEach(t => { const s = String(t); if (CN_IMPACT_WORDS.some(w => s.indexOf(w) >= 0)) n++; });
      return n;
    }
    // 新闻池佐证索引：按全网新闻版本号 + 条数缓存一次，避免每条事件重复遍历上万条新闻。
    // 倒排索引只收长度 <=600 的 2-gram，避免「中国/市场」等泛词把候选集撑爆。
    let _cnImpPoolCache = { ver: -1, len: -1, texts: [], flags: [], inverted: new Map() };
    function _cnImpEnsurePool() {
      const ver = Number(_inflSeedRepVer) || 0;
      const len = _inflNewsFlat.length;
      if (_cnImpPoolCache.ver === ver && _cnImpPoolCache.len === len) return _cnImpPoolCache;
      const texts = [], flags = [], inverted = new Map();
      for (let i = 0; i < len; i++) {
        const txt = String((_inflNewsFlat[i] && _inflNewsFlat[i].text) || '');
        texts.push(txt);
        if (!txt) { flags.push(0); continue; }
        const f = (_cnCountHits(txt, CN_INDUSTRY_WORDS, 1) ? 1 : 0)
          | (_cnCountHits(txt, CN_STOCK_WORDS, 1) ? 2 : 0)
          | (_cnCountHits(txt, WORLD_INDUSTRY_WORDS, 1) ? 4 : 0)
          | (_cnCountHits(txt, WORLD_MARKET_WORDS, 1) ? 8 : 0);
        flags.push(f);
        const toks = semTokensMemo(txt);
        toks.forEach(g => {
          let arr = inverted.get(g);
          if (!arr) { arr = []; inverted.set(g, arr); }
          if (arr.length < 600) arr.push(i);
        });
      }
      _cnImpPoolCache = { ver, len, texts, flags, inverted };
      return _cnImpPoolCache;
    }
    /** 新闻池中同题报道及其在所属子版块范围内（中国境内 / 世界境内）的命中情况；
     *  新闻池未加载时回退到自动事件报道数。 */
    function _cnPoolCorroboration(e, scope) {
      const out = { related: 0, industry: 0, market: 0 };
      const ev = e || {};
      const sets = _impWordSets(scope);
      if (!_inflNewsFlat.length) {
        const n = Math.min(10, Number(ev.autoReports) || 0);
        out.related = n;
        const txt = [ev.title, ev.summary, ev.conceptName].filter(Boolean).join(' ');
        out.industry = n && _cnCountHits(txt, sets.ind, 1) ? n : 0;
        out.market = n && _cnCountHits(txt, sets.mkt, 1) ? n : 0;
        return out;
      }
      const pool = _cnImpEnsurePool();
      const A = semTokensMemo(String(ev.title || ev.originTitle || '') + ' ' + String(ev.conceptName || ''));
      if (!A.size) return out;
      const cand = new Map();
      A.forEach(g => {
        const arr = pool.inverted.get(g);
        if (arr) arr.forEach(i => cand.set(i, (cand.get(i) || 0) + 1));
      });
      cand.forEach((shared, i) => {
        if (out.related >= 10 || shared < 2) return;
        const B = semTokensMemo(pool.texts[i]);
        if (!B.size) return;
        if (shared / Math.min(A.size, B.size) < 0.18) return;  // 语义包含度阈值，同义不同措辞亦可命中
        out.related++;
        if (pool.flags[i] & sets.iBit) out.industry++;
        if (pool.flags[i] & sets.mBit) out.market++;
      });
      return out;
    }
    function computeChinaImpact(e) {
      const ev = e || {};
      const tagBull = [].concat(ev.bullConcepts || [], ev.bullIndustries || []);
      const tagBear = [].concat(ev.bearConcepts || [], ev.bearIndustries || []);
      const stocks = Array.isArray(ev.relatedStocks) ? ev.relatedStocks : [];
      const text = [ev.title, ev.summary, ev.conceptName].concat(tagBull, tagBear, stocks).filter(Boolean).join(' ');
      const scope = inflImportanceScopeOf(ev);
      const corr = _cnPoolCorroboration(ev, scope);
      // ① 显式金额（亿美元）：优先取「受影响语义分句」（采用/依赖/受影响/受损/损失/替代/缺口…），
      //    其次中国相关分句；避免把“中国市场总规模 1 万亿美元”这类背景数字误当作受影响规模。
      const reAmt = /([\d,.]+)\s*(万亿|亿)\s*美元/g;
      const scanAmt = s => {
        let v = 0, m;
        reAmt.lastIndex = 0;
        while ((m = reAmt.exec(s)) !== null) {
          const x = parseFloat(String(m[1]).replace(/,/g, ''));
          if (isFinite(x)) v = Math.max(v, m[2] === '万亿' ? x * 10000 : x);
        }
        return v;
      };
      const P1_RE = /采用|依赖|受影响|受损|损失|替代|缺口|用到|需要|涉及/;
      const CN_RE = /中国|对华|国产|华为|大陆/;
      let amtP1 = 0, amtCN = 0;
      String(text || '').split(/[，,。；;！!？?\n\r]/).forEach(cl => {
        const a = scanAmt(cl);
        if (!a) return;
        if (P1_RE.test(cl)) amtP1 = Math.max(amtP1, a);
        else if (CN_RE.test(cl)) amtCN = Math.max(amtCN, a);
      });
      const amount = amtP1 || amtCN || scanAmt(text);
      // ② 中国市场规模表（亿美元，中国市场口径；算力 1 万亿美元为用户 2026-12-04 指定锚点，其余为可调整估值）
      const CN_MARKET_SIZE = [
        [/算力|数据中心|IDC|智算/, 10000],
        [/新能源车|电动汽车|智能驾驶|汽车/, 1600],
        [/半导体|芯片|晶圆|光刻|集成电路|先进封装/, 1800],
        [/军工|国防|战机|导弹/, 2000],
        [/人工智能|大模型|AI应用|\bAI\b/, 900],
        [/国产替代|信创|自主可控|科技自主/, 800],
        [/光伏|硅料|硅片/, 800],
        [/储能|锂电|电池|固态电池/, 700],
        [/机器人|人形机器人|具身智能/, 300],
        [/卫星互联网|商业航天|低轨卫星/, 200],
        [/低空经济|飞行汽车|eVTOL/i, 100],
        [/网络安全|信息安全|数据要素/, 150],
        [/稀土|永磁/, 60]
      ];
      let marketSize = null;
      for (const pair of CN_MARKET_SIZE) { if (pair[0].test(text)) marketSize = Math.max(marketSize || 0, pair[1]); }
      // ③ 强度分级（无显式金额时的可解释估算）
      const STRONG_RE = /断供|禁售|停售|停止(供货|租赁|销售|服务)|禁止(出口|销售|租赁|供应|向中国|对华)|不得(向中国|对华)|对华(禁令|限制|出口管制|断供)|出口管制|制裁|脱钩|断链|禁令|禁止|叫停/;
      const MID_RE = /限制|审查|加征关税|关税|调查|暂停|收紧|否决|阻断/;
      const WEAK_RE = /呼吁|表态|关注|拟|计划|研究|考虑|讨论|评估|预期|传闻|消息人士/;
      const cnWordHit = _cnCountHits(text, CN_INDUSTRY_WORDS, 1) > 0 || /中国|对华|华 |沪深|A股/i.test(text);
      // 强度分级只对「与中国市场有关」的事件生效；未命中中国概念/行业词 → 5%（对中国市场基本无影响）
      const tier = !cnWordHit ? 5
        : STRONG_RE.test(text) ? 80 : MID_RE.test(text) ? 50 : WEAK_RE.test(text) ? 25 : 20;
      // ④ 对中国比例（%）：显式金额优先精确计算，其次强度分级
      let pct;
      if (amount > 0 && marketSize) {
        pct = Math.max(5, Math.min(100, Math.round(amount / marketSize * 100)));
      } else if (amount > 0) {
        pct = Math.min(100, Math.max(40, tier, amount >= 500 ? 80 : Math.round(amount / 100)));
      } else {
        pct = tier;
      }
      const score = pct;
      let dir;
      const cb = _cnHitCount(tagBull), cx = _cnHitCount(tagBear);
      if (cb || cx) dir = (cb >= cx) ? 'bull' : 'bear';
      else if (tagBull.length || tagBear.length) dir = (tagBull.length >= tagBear.length) ? 'bull' : 'bear';
      else {
        try {
          const s = (typeof HotTopics !== 'undefined' && HotTopics.newsSentimentOf)
            ? HotTopics.newsSentimentOf(String(ev.conceptName || ''), String(ev.title || '') + ' ' + String(ev.summary || '')) : null;
          dir = (s === 'bear') ? 'bear' : 'bull';
        } catch (err) { dir = 'bull'; }
      }
      return { score, dir, pct, detail: {
        pct, amount: amount || null, marketSize: marketSize || null,
        tier, reports: corr.related,
        scope, scopeLabel: scope === 'cn' ? '中国境内' : '世界境内'
      } };
    }
    /** 在 resolve 之后给事件挂上 cnImp（重要程度 + 方向），供排序与卡片展示 */
    function withCnImp(e) { e.cnImp = computeChinaImpact(e); return e; }

    /** 20261128e：影响天数 = DeepSeek 式量化多因子预测的「该新闻驱动的相关概念预计上涨交易日数」。
     *  量化假设（事件 alpha 衰减模型）：题材持续天数 = 催化层级 × 叙事想象空间 × 板块接力容量 × 市场热度
     *    × 事件新鲜度（半衰期），再按「预期 vs 兑现」做反转校准，最后非线性映射到交易日。
     *  六因子各 0~100、加权得综合分 S(0~100)，S 非线性映射 1~10 交易日（A股题材炒作多数 1~5 日，强政策主题可达 8~10）。
     *  全部分项写入 detail，供卡片 title 悬停查看——量化模型必须可解释、可复现、无未来函数。
     *  因子权重：催化层级 .26 / 叙事想象 .26 / 板块容量 .16 / 市场热度 .16 / 事件新鲜度 .16；确定性为乘性校准 .85~1.15。 */
    const IMPACT_GENERIC_CONCEPT = new Set(['券商','资本市场','防御板块','大盘','权重','蓝筹','指数','A股','市场','金融','地产','消费','医药','商业航天']);
    /** 首报距今的交易日数（跳周末）；用于新鲜度半衰期，避免用自然日夸大旧题材的剩余空间 */
    function _impactTradingAge(fromISO) {
      const s = String(fromISO || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return 99;
      const today = todayISO();
      if (s >= today) return 0;
      const d = new Date(s + 'T12:00:00');
      let n = 0, guard = 0;
      while (_isoOf(d) < today && guard++ < 62) {
        d.setDate(d.getDate() + 1);
        if (d.getDay() !== 0 && d.getDay() !== 6) n++;
      }
      return n;
    }
    function _impactCatalyst(t) {
      if (/国常会|国务院常务|中央经济工作会议|政治局|五年规划|全会|习近平|李强/.test(t)) return { v: 95, k: '国家最高层决策' };
      if (/国务院|中共中央|发改委|工信部|财政部|央行|人民银行|证监会|国资委|科技部|商务部|部委/.test(t)) return { v: 78, k: '中央部委政策' };
      if (/规划|方案|政策|改革|试点|部署|条例|法案|中长期|指导意见/.test(t)) return { v: 66, k: '产业政策' };
      if (/突破|首次|量产|中标|订单|签约|投产|上线/.test(t)) return { v: 58, k: '产业事件' };
      if (/涨价|提价|供需|缺货|减产|价格/.test(t)) return { v: 52, k: '供需变化' };
      if (/财报|业绩|会议|会谈|发布会|公告/.test(t)) return { v: 38, k: '公司/一般事件' };
      return { v: 30, k: '一般新闻' };
    }
    function _impactNarrative(t) {
      if (/国产替代|自主可控|卡脖子|中美|出口管制|断供|实体清单|制裁|国产化|信创/.test(t)) return { v: 95, k: '国产替代/中美博弈叙事' };
      if (/人工智能|AI|算力|机器人|低空经济|商业航天|可控核聚变|量子|新质生产力|大模型|自动驾驶|脑机/.test(t)) return { v: 85, k: '前沿科技叙事' };
      if (/首次|全球首|突破|从0到1|颠覆|新赛道|原创|首创/.test(t)) return { v: 78, k: '突破性叙事' };
      if (/半导体|芯片|新能源|储能|光伏|锂电|创新药|军工|大飞机|北斗/.test(t)) return { v: 72, k: '国家战略产业叙事' };
      if (/并购重组|央企|国企改革|整合|重组/.test(t)) return { v: 66, k: '国企改革叙事' };
      if (/涨价|提价|订单|中标|业绩|财报|营收|净利/.test(t)) return { v: 50, k: '业绩驱动' };
      return { v: 40, k: '一般叙事' };
    }
    function _impactBreadth(ev) {
      const cs = (ev.bullConcepts || []).filter(x => !IMPACT_GENERIC_CONCEPT.has(String(x))).length;
      const is = (ev.bullIndustries || []).length;
      const ss = (ev.relatedStocks || []).length;
      const v = Math.max(15, Math.min(100, cs * 13 + is * 9 + ss * 5));
      return { v, k: '利好概念' + cs + '·行业' + is + '·个股' + ss };
    }
    function _impactHeat(ev) {
      const rep = Number((ev.cnImp && ev.cnImp.detail && ev.cnImp.detail.reports) || ev.autoReports || 0);
      let v = rep >= 6 ? 95 : rep >= 4 ? 82 : rep >= 2 ? 66 : rep >= 1 ? 52 : 36;
      const share = parseFloat(String(ev.investorShare || '')) || 0;
      if (share >= 40) v += 8; else if (share >= 20) v += 4;
      const ppl = Number(ev.affectedPeople) || 0;
      if (ppl >= 1e8) v += 6; else if (ppl >= 1e7) v += 3;
      if (rep >= 8) v -= 12;   // 量化反转：报道过热往往接近情绪顶，剩余上涨空间打折
      return { v: Math.max(20, Math.min(100, v)), k: '同题报道' + rep + '条·股民占比' + share + '%' };
    }
    function _impactFresh(ev) {
      const iso = ev.reportTime || ev._timeKey || ev.date || ev.datetime || ev.time;
      const age = _impactTradingAge(iso);
      const v = age <= 0 ? 100 : age === 1 ? 90 : age === 2 ? 76 : age === 3 ? 62 : age === 4 ? 48 : 32;
      return { v, k: '首报距今' + age + '交易日' };
    }
    function _impactCertainty(t) {
      if (/拟|计划|目标|预期|预计|有望|力争|传闻|消息/.test(t)) return { m: 1.10, k: '预期驱动·想象空间大' };
      if (/兑现|已实现|完成/.test(t)) return { m: 0.90, k: '利好兑现·易出尽' };
      return { m: 1.00, k: '中性' };
    }
    function computeImpactDaysDetailed(e) {
      const ev = e || {};
      const t = [ev.title, ev.originTitle, ev.summary, ev.conceptName]
        .concat(ev.bullConcepts || [], ev.bullIndustries || []).filter(Boolean).join(' ');
      const dir = (ev.cnImp && ev.cnImp.dir) || 'bull';
      const catalyst = _impactCatalyst(t);
      const narrative = _impactNarrative(t);
      const breadth = _impactBreadth(ev);
      const heat = _impactHeat(ev);
      const freshness = _impactFresh(ev);
      const certainty = _impactCertainty(t);
      const s0 = catalyst.v * 0.26 + narrative.v * 0.26 + breadth.v * 0.16 + heat.v * 0.16 + freshness.v * 0.16;
      const score = Math.max(0, Math.min(100, Math.round(s0 * certainty.m)));
      let days = score >= 88 ? 10 : score >= 80 ? 9 : score >= 72 ? 8 : score >= 64 ? 7
        : score >= 56 ? 6 : score >= 48 ? 5 : score >= 42 ? 4 : score >= 38 ? 3 : score >= 24 ? 2 : 1;
      // 结构化预计天数仅在文本因子整体失信号时兜底（正常一律由量化模型决定）
      const explicit = Number((ev.impact && ev.impact.days) || ev.impactDays || ev.durationDays || 0);
      if (explicit > 0 && catalyst.v <= 30 && narrative.v <= 40 && breadth.v <= 20) {
        days = Math.max(1, Math.min(15, Math.round(explicit)));
      }
      const level = score >= 80 ? 'S' : score >= 64 ? 'A' : score >= 48 ? 'B' : 'C';
      const why = catalyst.k + ' + ' + narrative.k + ' + ' + breadth.k + '；' + freshness.k + '；' + certainty.k;
      return {
        days, score, level, dir,
        dirWord: dir === 'bear' ? '利空概念预计发酵' : '利好概念预计上涨',
        why: why,
        f: { catalyst: catalyst.v, narrative: narrative.v, breadth: breadth.v, heat: heat.v, freshness: freshness.v, certainty: certainty.m }
      };
    }
    function computeImpactDays(e) { return computeImpactDaysDetailed(e).days; }

    /* ===== 20261202c：影响对象 + 长周期影响天数（用户本次明确授权的冻结算法变更） =====
     * 用户口径：在「影响天数」前新增「影响对象」指标——这条新闻影响的是谁（整个A股 / AI算力板块 / 全球市场 …）；
     *   影响天数 = 这条新闻对其「影响对象」产生的上涨或下跌持续交易日数（可到 180，不再是旧的 1~10）。
     *   例：国常会 → 影响对象「整个A股」→ 影响天数 180 交易日（示例，具体由量化模型推理）。
     * 实现：
     *   · 同步本地量化推理（确定性、无 Key 也能用、列表立刻有数据可排序）——不依赖任何外部模型；
     *   · 若用户已在「设置→AI解读」配置大模型（DeepSeek 等），异步 3 并发调用大模型精修影响对象与天数，
     *     结果按事件 id 缓存进 D.inflImpactAi（随 Store 落盘/云同步），完成后重算一次列表；
     *   · 大模型失败/未配置 → 保留本地结果，不报错、不空值；不改动任何打分/筛选/预测/其他规则。 */
    const INFL_TARGET_MACRO = [
      [/国常会|国务院常务|中央经济工作会议|政治局会议|五年规划|全会|习近平|李强/, '整个A股', 'A股大盘'],
      [/国务院|中共中央|证监会|央行|人民银行|财政部|降准|降息|印花税|注册制|资本市场/, '整个A股', 'A股大盘'],
      [/美联储|美国国债|美债|美元|纳斯达克|标普|道琼斯|鲍威尔/, '美股/全球市场', '全球市场'],
      [/全球|全世界|中东|俄乌|原油|OPEC|黄金|关税|贸易战/, '全球市场', '全球市场']
    ];
    const INFL_TARGET_CONCEPT = [
      [/人工智能|AI|算力|大模型|GPT|DeepSeek|智能体/, 'AI/算力板块'],
      [/机器人|具身智能|减速器/, '机器人板块'],
      [/半导体|芯片|光刻|晶圆|国产替代|信创/, '半导体/国产替代板块'],
      [/新能源车|电动车|锂电|固态电池|充电桩/, '新能源车板块'],
      [/光伏|储能|风电|核电|电力|电网/, '新能源/电力板块'],
      [/军工|航天|导弹|大飞机|低空经济/, '军工/低空板块'],
      [/创新药|疫苗|医药|医疗|CXO/, '医药生物板块'],
      [/房地产|楼市|房贷|地产/, '房地产板块'],
      [/白酒|消费|零售|食品|旅游/, '消费板块'],
      [/银行|券商|保险|金融/, '大金融板块'],
      [/稀土|有色|黄金|煤炭|钢铁|化工/, '资源周期板块'],
      [/国企改革|央企|中特估|并购重组/, '国企改革板块']
    ];
    /** 本地量化：影响对象（谁）+ 长周期影响天数（对该对象涨跌持续交易日）。纯函数、可解释。 */
    function computeImpactTargetDetailed(e) {
      const ev = e || {};
      const t = [ev.title, ev.originTitle, ev.summary, ev.conceptName]
        .concat(ev.bullConcepts || [], ev.bullIndustries || []).filter(Boolean).join(' ');
      const dir = (ev.cnImp && ev.cnImp.dir) || (computeImpactDaysDetailed(ev).dir) || 'bull';
      let target = '', basis = '';
      for (const [re, tg, bs] of INFL_TARGET_MACRO) if (re.test(t)) { target = tg; basis = bs; break; }
      if (!target) {
        for (const [re, tg] of INFL_TARGET_CONCEPT) if (re.test(t)) { target = tg; basis = '概念/行业'; break; }
      }
      if (!target) {
        const c = String(ev.conceptName || '').trim();
        target = (c && c !== '综合') ? (c + '板块') : ((ev.region === 'us' || ev.region === 'world') ? '全球市场' : '整个A股');
        basis = '涉及概念/区域';
      }
      // 长周期天数：催化层级 × 叙事想象空间 × 对象广度；对象越宏观、催化越强 → 持续越久。
      const base = computeImpactDaysDetailed(ev);   // 复用已冻结六因子得分，不改其口径
      let days;
      if (basis === 'A股大盘') days = Math.round(90 + base.score * 0.9);      // 90~180
      else if (basis === '全球市场') days = Math.round(60 + base.score * 0.8); // 60~140
      else if (/板块/.test(target)) days = Math.round(20 + base.score * 0.7);  // 20~90
      else days = Math.round(10 + base.score * 0.6);                            // 10~70
      days = Math.max(1, Math.min(250, days));
      return {
        target, days, dir, basis, source: 'local',
        why: '量化推理｜对象：' + target + '（' + basis + '）· ' + (dir === 'bear' ? '下跌' : '上涨') + '持续 ' + days + ' 交易日',
        score: base.score
      };
    }
    function computeImpactTarget(e) { return computeImpactTargetDetailed(e).target; }
    /** 事件稳定 key：优先 id，回退 首报时间+标题 */
    function inflImpactKey(e) {
      const ev = e || {};
      if (ev.id) return String(ev.id);
      return String(ev.reportTime || ev._timeKey || ev.date || '') + '|' + String(ev.title || ev.originTitle || '');
    }
    /** 取影响对象信息：优先大模型缓存，回退本地量化 */
    function impactTargetInfoOf(e) {
      const ev = e || {};
      const cached = (D.inflImpactAi || {})[inflImpactKey(ev)];
      if (cached && cached.target && Number(cached.days) > 0) {
        return {
          target: String(cached.target), days: Math.max(1, Math.min(250, Math.round(Number(cached.days)))),
          dir: cached.dir === 'bear' ? 'bear' : 'bull', basis: '大模型', source: 'ai',
          why: '大模型推理｜对象：' + cached.target + ' · ' + (cached.dir === 'bear' ? '下跌' : '上涨') + '持续 ' + cached.days + ' 交易日'
            + (cached.reason ? '（' + String(cached.reason).slice(0, 60) + '）' : ''),
          score: (computeImpactTargetDetailed(ev).score)
        };
      }
      return computeImpactTargetDetailed(ev);
    }
    /** 异步：用用户配置的大模型精修影响对象与长周期天数（3 并发 + 缓存，失败静默回退本地） */
    const inflAiBusy = new Set();
    let inflAiVer = 0;
    async function inferOneImpactTarget(ev) {
      const key = inflImpactKey(ev);
      if (!key || !aiConfigured.value || inflAiBusy.has(key)) return false;
      const local = computeImpactTargetDetailed(ev);
      inflAiBusy.add(key);
      try {
        const t = [ev.title, ev.originTitle, ev.summary, ev.conceptName]
          .concat(ev.bullConcepts || [], ev.bullIndustries || []).filter(Boolean).join(' ').slice(0, 600);
        const sys = '你是资深 A 股量化分析师。判断这条新闻的影响对象与其产生的上涨/下跌持续交易日数。只输出 JSON，不要 Markdown 代码块、不要解释。';
        const user = '新闻：' + t + '\n涉及区域：' + String(ev.region || '') + '\n'
          + '请输出 JSON：{"target":"影响对象（如 整个A股 / AI算力板块 / 全球市场）","days":整数(1~250),"dir":"bull或bear","reason":"一句话理由(30字内)"}\n'
          + '参考：本地量化初判对象=' + local.target + '、天数=' + local.days + '（不必照搬，独立判断即可）。';
        const res = await callOpenAICompat([{ role: 'system', content: sys }, { role: 'user', content: user }],
          { maxTokens: 200, timeoutMs: 60000 });
        if (!res.ok) return false;
        const mm = res.content.match(/\{[\s\S]*\}/);
        if (!mm) return false;
        let j = null; try { j = JSON.parse(mm[0]); } catch (e) { return false; }
        const target = String(j.target || '').trim().slice(0, 24);
        const days = Math.round(Number(j.days));
        if (!target || !isFinite(days) || days < 1 || days > 250) return false;
        if (!D.inflImpactAi || typeof D.inflImpactAi !== 'object') D.inflImpactAi = {};
        D.inflImpactAi[key] = {
          target, days, dir: j.dir === 'bear' ? 'bear' : 'bull',
          reason: String(j.reason || '').slice(0, 80), at: Date.now(),
          model: D.settings.aiModel || 'AI'
        };
        inflAiVer++;
        return true;
      } catch (e) { return false; }
      finally { inflAiBusy.delete(key); }
    }
    async function scheduleInferImpactTargets(list) {
      if (!aiConfigured.value || !(list || []).length) return;
      const todo = (list || []).filter(e => !(D.inflImpactAi || {})[inflImpactKey(e)]);
      if (!todo.length) return;
      let i = 0;
      const worker = async () => {
        while (i < todo.length) {
          const ev = todo[i++];
          await inferOneImpactTarget(ev);
        }
      };
      await Promise.all([0, 1, 2].map(worker));
      // 全部完成后重算一次列表，让 AI 结果落到卡片（inflAiVer 供 E2E/调试读取）
      if (inflAiVer > 0) loadInfluence();
    }
    function inflAiVersion() { return inflAiVer; }

    // ===== 20261119a：语义首报锚定引擎（影响力事件 / 未来事件 两个板块共用） =====
    // 用户口径：搜索范围=最近一个月发生的全网新闻；「文字不是百分比相同但含义相同」=同一新闻；
    //   同一新闻在不同平台/时间（误差几小时~几天）一律按首次报道时间锚定；
    //   「很多年前有过这个新闻，但不符合锚定时间」→ 一个月外的旧报道一律不参与锚定。
    // 实现：语义相似度（归一化 + 2-gram 词集 + 同义词归一键 + 包含度）判定「同一新闻」，
    //   再在时间升序的报道集中取该新闻语义命中的最早一条，作为首报锚点。
    const SEM_STOP_WORDS = new Set([
      '格隆','隆汇','新浪','财经','证券','时报','记者','报道','消息','获悉','表示','称','称','的','了','和','与','在','是','有','为','将','被','把','对','从','等','及','或',
      '公司','方面','相关','情况','进行','通过','关于','人士','今日','近日','分析','分析师','指出','认为','预计','市场','投资者','公告','影响','概念','板块','涨停','大涨',
      '月日','日前','这个','可能','已经','还是','有关','其中','目前','此外','同时','但是','不过','因此','所以','如果','虽然','需要','可以','之后','之前','以来'
    ]);
    // 同义/近义归一：含义相同但字面不同的词 → 同一语义键（值以 @ 开头，避免与字面 2-gram 冲突）
    const SEM_SYNONYM = {
      '辞职':'辞任','辞去':'辞任','离任':'辞任','卸任':'辞任','去职':'辞任','离职':'辞任','请辞':'辞任','下台':'辞任',
      '微短剧':'短剧','网络短剧':'短剧','短剧行业':'短剧','漫剧':'短剧','微剧':'短剧',
      '暴跌':'大跌','重挫':'大跌','下挫':'大跌','跳水':'大跌','崩盘':'大跌','闪崩':'大跌',
      '监管':'审核','整治':'审核','整改':'审核','审查':'审核','合规':'审核','治理':'审核',
      '涨价':'提价','上涨':'拉升','走强':'上涨','飙升':'上涨','新高':'上涨',
      '新规':'政策','一揽子':'系列','关税':'贸易','降准':'宽松','降息':'宽松'
    };
    /** 文本归一化：去来源前缀/日期/数字/标点，保留中文语义主干 */
    function semNorm(text) {
      let t = String(text || '');
      t = t.replace(/^[^｜|]{0,24}[｜|]/, '');                       // 去「格隆汇11月13日｜」等来源前缀
      t = t.replace(/\d{4}[年\-]\d{1,2}[月\-]\d{1,2}日?/g, '');     // 去日期
      t = t.replace(/[0-9A-Za-z%．.、，,。；;：:！!？?（）()\[\]【】"'""''\-—｜|·\s]/g, '');
      return t;
    }
    /** 语义词集：2-gram 主干 + 同义词归一键 */
    function semTokens(text) {
      const t = semNorm(text);
      const s = new Set();
      for (let i = 0; i + 1 < t.length; i++) {
        const g = t.slice(i, i + 2);
        if (!SEM_STOP_WORDS.has(g) && !/^\d/.test(g)) s.add(g);
      }
      for (const k in SEM_SYNONYM) { if (t.indexOf(k) >= 0) s.add('@' + SEM_SYNONYM[k]); }
      return s;
    }
    /** 语义包含度：交集 / 较小词集大小（短新闻被长标题覆盖的比例） */
    function semSimilarity(a, b) {
      const A = semTokens(a), B = semTokens(b);
      if (!A.size || !B.size) return 0;
      let inter = 0; A.forEach(x => { if (B.has(x)) inter++; });
      return inter / Math.min(A.size, B.size);
    }
    /** 同一新闻判定：语义包含度达阈值。SELF 标题较长，用较小词集做分母，短报道也易命中。 */
    const SEM_SAME_THRESHOLD = 0.13;
    function semIsSameNews(a, b, threshold) {
      return semSimilarity(a, b) >= (Number(threshold) || SEM_SAME_THRESHOLD);
    }
    /** 从时间升序报道集中，取与 seed 语义相同的最早一条的 time；无命中返回 null。
     *  withinOneMonth=true 时只认「最近一个月」内的报道（锚定新鲜发生，排除多年前旧闻翻炒）。 */
    function semEarliestReport(title, newsFlat, withinOneMonth, threshold) {
      if (!title || !Array.isArray(newsFlat) || !newsFlat.length) return null;
      const cutoff = withinOneMonth ? dateOffsetISO(30) : '0000-00-00';
      // 20261120h：性能优化——标题 token 只算一次，新闻 token 走 semTokensMemo 缓存复用。
      //   旧实现每条新闻都重算两侧 semTokens（60 seed × 近万条新闻 ≈ 58 万次正则归一化，
      //   实测 Node 1663ms，手机端 3~5 倍更慢，是刷新卡顿的主因之一），比对逻辑与结果完全不变。
      const A = semTokensMemo(title);
      if (!A.size) return null;                        // 词集为空 → 不可能与任何新闻同义（与旧逻辑一致）
      const th = Number(threshold) || SEM_SAME_THRESHOLD;
      for (const it of newsFlat) {                       // newsFlat 已按 time 升序
        const t = String(it.time || '');
        if (t.slice(0, 10) < cutoff) continue;           // 一个月外旧报道不参与锚定
        const B = semTokensMemo(it.text);
        if (!B.size) continue;                           // 空词集 → 语义包含度为 0，不同义
        let inter = 0; A.forEach(x => { if (B.has(x)) inter++; });
        if (inter / Math.min(A.size, B.size) >= th) return t;
      }
      return null;
    }

    function sortLabel() {
      const k = inflSortBy.value;
      if (k === 'time') return '时间';
      if (k === 'cnimp') return '重要程度';
      if (k === 'impactDays') return '影响天数';
      return k === 'people' ? '影响人数' : '影响股民数';
    }
    function sortInfluence(list) {
      const by = inflSortBy.value;
      if (by === 'time') {
        // 按时间：以「全网最早报道时间」为准，新的在前（降序）；无全网报道者回退到整理日期
        return [...(list || [])].sort((a, b) => String(b._timeKey || b.date).localeCompare(String(a._timeKey || a.date)));
      }
      if (by === 'cnimp') return [...(list || [])].sort((a, b) => (Number(b.cnImp && b.cnImp.score) || 0) - (Number(a.cnImp && a.cnImp.score) || 0));
      if (by === 'impactDays') return [...(list || [])].sort((a, b) => (Number(b.impactDays) || 0) - (Number(a.impactDays) || 0));
      const key = by === 'people' ? 'affectedPeople' : 'affected';
      return [...(list || [])].sort((a, b) => (Number(b[key]) || 0) - (Number(a[key]) || 0));
    }
    // ===== 20261109i：影响力事件只统计「距今 10 交易日内」（含今天）的事件 =====
    // 口径：事件日期落在「(N-1) 个交易日前 15:00 ~ 现在」的收盘窗口内才展示并计入排行（N 默认 10）。
    // 20261110c：默认 10 交易日；选了本面板自己的新闻范围后窗口跟随选择（见 inflDays()）。
    // 20261110k：窗口改为股市收盘窗口（tradingDayOffsetISO / rangeStartISO），按交易日而非自然日。
    const INFL_WINDOW_DAYS = 10;
    /** 影响力事件当前生效的窗口天数：选了「近 N 日」用它，未选则用默认 10 日 */
    function inflDays() { return Number(inflRangeDays.value) || INFL_WINDOW_DAYS; }
    /** 取「今天往前 daysAgo 天」的 YYYY-MM-DD（用正午时刻，规避时区/夏令时跨日） */
    function dateOffsetISO(daysAgo) {
      const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - Number(daysAgo || 0));
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    /** 20261125e：事件时间戳（精确到分钟）。仅有日期时按窗口边界归一：
     *  起始日=窗口起点(15:00)、结束日=窗口终点(15:00)、中间日=12:00，避免边界日混入窗口外信息。 */
    function inflStampOf(e, w) {
      const raw = String((e && (e.datetime || e.reportTime || e._timeKey || e.time || e.date)) || '');
      const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(raw);
      if (!m) return null;
      const iso = m[1] + '-' + m[2] + '-' + m[3];
      if (m[4] == null) {
        if (w && iso === w.startISO) return w.startMs;
        if (w && iso === w.endISO) return w.endMs;
        const t = new Date(iso + 'T12:00:00').getTime();
        return isNaN(t) ? null : t;
      }
      const t = new Date(iso + 'T' + String(m[4]).padStart(2, '0') + ':' + m[5] + ':00').getTime();
      return isNaN(t) ? null : t;
    }
    /** 20261125e：是否落在「近 N 交易日（上次收盘 15:00 ~ 本次收盘 15:00）」窗口内，精确到分钟。 */
    function inflInWindow(e) {
      const w = rangeWindow(inflDays());
      const t = inflStampOf(e, w);
      return t != null && t >= w.startMs && t <= w.endMs;
    }
    const inflWindowDays = computed(() => inflDays());
    const inflWindowLabel = computed(() => rangeStartISO(inflDays()) + ' 15:00 ~ ' + rangeEndISO(inflDays()) + ' 15:00（收盘窗口）');

    // ===== 20261117n：影响力事件时间口径改为「全网最早报道时间」=====
    // 需求：影响力事件下的时间逻辑，以全网最早的报道时间为准进行逻辑筛选。
    // 实现：加载当前筛选窗口内的全网新闻集合（11 平台快照 + 同花顺实时快讯 + 今日头条新闻，每条带精确 time），用事件的
    //       相关股票 / 标题关键词匹配报道，取最早一条的 time 作为该事件的时间；
    //       命中 → date = 报道日期、reportTime = 完整时间、dateSource='report'；
    //       未命中 → 回退到重锚日期、dateSource='fallback'（精选事件不因快照缺口消失）。
    // 窗口筛选与「按时间排序」均使用这个口径；卡片展示「全网首报」时间。
    let _inflNewsFlat = [];        // 全历史全网新闻（含 time），非响应式避免大数组代理开销
    let _inflHotBoard = [];        // 20261203c：今日头条前 50 热榜（rank/title/hot），并入新闻池并参与冲击度
    let _inflNewsLoading = false;
    /** 生成 [fromISO, toISO] 之间的日期列表（含两端） */
    function inflDateRangeISO(fromISO, toISO) {
      const out = [];
      const a = new Date(String(fromISO) + 'T12:00:00');
      const b = new Date(String(toISO) + 'T12:00:00');
      if (isNaN(a.getTime()) || isNaN(b.getTime())) return out;
      const cur = new Date(a);
      let guard = 0;
      while (cur <= b && guard++ < 90) {
        out.push(cur.getFullYear() + '-' + String(cur.getMonth() + 1).padStart(2, '0') + '-' + String(cur.getDate()).padStart(2, '0'));
        cur.setDate(cur.getDate() + 1);
      }
      return out;
    }
    /** 20261119a：新闻搜索范围与筛选窗口解耦，但锚定范围锁定「最近一个月」。
     *  用户口径：两个板块搜索的全网新闻都是「最近一个月发生的新闻」，锚定也只认一个月内新鲜报道，
     *  很多年前的同类旧闻不参与锚定。加载最近 30 天快照一次，缓存复用；按 time 升序排列，
     *  便于 semEarliestReport 取「语义命中的最早一条」。与「近 N 交易日」筛选窗口无关。 */
    let _inflNewsAllLoaded = false;
    // 20261120h：seed 首报锚定结果缓存——loadInfluence 每次调用都对全部 seed 全量跑语义匹配
    //   （切区域/切排序/刷新前后各渲染一次都会重算），实测单次 1.6s+。按标题缓存结果，
    //   全网新闻重建（强制刷新）时 bump 版本号使缓存失效，比对口径不变。
    let _inflSeedRepVer = 0;
    const _inflSeedRepCache = new Map();
    // 20261120e：修复「刷新数据无响应」竞态——旧实现用布尔锁，加载期间并发调用直接 return，
    //   导致 loadInfluenceAsync 的第二次 loadInfluence 仍拿到空快照 → 面板显示「暂无影响力事件」，
    //   而后台加载完成后不再重算，列表永远空。改为 Promise 复用：并发调用 await 同一个加载任务。
    let _inflNewsPromise = null;
    async function inflEnsureNews() {
      if (_inflNewsAllLoaded) return;
      if (_inflNewsPromise) { await _inflNewsPromise; return; }   // 已有加载在跑 → 等它完成
      _inflNewsPromise = (async () => {
      _inflNewsLoading = true;
      try {
        // 只加载最近一个月（30 天自然日）的新闻，越界即旧闻，不参与锚定。
        // 20261128a：新闻集合在 11 平台每日快照之外，补充两类可筛选来源——
        //   ① 同花顺 7×24 实时快讯（StockAPI.fetchThsLiveBriefs，滚动缓冲约 2~3 周；更早日期仍由每日快照覆盖）；
        //   ② 今日头条新闻（briefs-今日头条-日期.json，按来源拆分的完整头条新闻集合）。
        // 用途与原有快照完全一致：语义首报锚定 + 自动新鲜事件聚类 + 近 N 交易日窗口筛选。
        const dates = inflDateRangeISO(dateOffsetISO(30), todayISO()).reverse();
        const todayKey = todayISO();
        const fromMs = new Date(String(dateOffsetISO(30)) + 'T00:00:00').getTime();
        const toMs = Date.now();
        const flat = [];
        // 20261120h：性能优化（口径不变）——
        //   ① 30 个快照请求一次并发（HTTP/2 多路复用；旧实现 15 个一批串行两轮，多等一个 RTT）；
        //   ② 历史日快照（< 今天）改用浏览器 HTTP 缓存（cache:'default'，GitHub Pages
        //      max-age=600 + ETag，10 分钟内零请求、过期后 304 协商）。历史文件由抓取脚本
        //      「只写当天、永不回写」（fetch-hot-topics.mjs main() 仅 isToday 才落盘），缓存安全；
        //      只有当天文件继续 no-store 强制拉新。重复刷新下载量从 ~4.7MB 降到当天 ~150KB。
        const dailyPromise = Promise.all(dates.map(async d => {
          try {
            const r = await fetch('./data/hot-topics/' + d + '.json',
              { cache: d === todayKey ? 'no-store' : 'default' });
            return r.ok ? await r.json() : null;
          } catch (e) { return null; }
        }));
        const toutiaoPromise = Promise.all(dates.map(async d => {
          try {
            const r = await fetch('./data/hot-topics/briefs-' + encodeURIComponent('今日头条') + '-' + d + '.json',
              { cache: d === todayKey ? 'no-store' : 'default' });
            return r.ok ? await r.json() : null;
          } catch (e) { return null; }
        }));
        // 20261215b：新闻池四源补齐 —— 同花顺要闻 / 东方财富 24h / 格隆汇电报各自独立全量落盘（保留 30 天）。
        // 头条(briefs-今日头条-日期.json) 上面已加载；格隆汇沿用历史文件名 briefs-日期.json。
        // 三源均随定时任务落盘、随 Pages 发布；失败不影响其余源与原有口径。
        const sourceBriefPromise = (name) => Promise.all(dates.map(async d => {
          try {
            const file = (name === '格隆汇')
              ? './data/hot-topics/briefs-' + d + '.json'
              : './data/hot-topics/briefs-' + encodeURIComponent(name) + '-' + d + '.json';
            const r = await fetch(file, { cache: d === todayKey ? 'no-store' : 'default' });
            return r.ok ? await r.json() : null;
          } catch (e) { return null; }
        }));
        const thsBriefPromise = sourceBriefPromise('同花顺');
        const emBriefPromise = sourceBriefPromise('东方财富');
        const ghBriefPromise = sourceBriefPromise('格隆汇');
        const thsPromise = (typeof StockAPI !== 'undefined' && StockAPI && StockAPI.fetchThsLiveBriefs)
          ? StockAPI.fetchThsLiveBriefs({ maxPages: 12, untilTime: fromMs, endTime: toMs }).catch(() => [])
          : Promise.resolve([]);
        // 20261215b：点「刷新数据」时实时抓四源最新快讯并入新闻池（落盘快照每 2h 才更新，实时抓取补齐新鲜度）。
        // 同花顺(thsPromise)/头条热榜(hotBoardPromise,no-store) 已有；这里补东方财富 24h + 格隆汇电报实时。
        // 浏览器直连：东财走 JSONP、格隆汇 v4 接口 CORS 已放开；任一失败静默跳过，不影响其余源。
        const liveProxy = String((D.settings && D.settings.proxyUrl) || '').split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)[0] || '';
        const emLivePromise = (typeof StockAPI !== 'undefined' && StockAPI && StockAPI.fetchEmLiveBriefs)
          ? StockAPI.fetchEmLiveBriefs({ maxPages: 12, untilTime: fromMs, endTime: toMs, proxyUrl: liveProxy }).catch(() => [])
          : Promise.resolve([]);
        const ghLivePromise = (typeof StockAPI !== 'undefined' && StockAPI && StockAPI.fetchGelonghuiLiveBriefsDirect)
          ? StockAPI.fetchGelonghuiLiveBriefsDirect(20, 50, { untilMs: fromMs, endMs: toMs }).catch(() => [])
          : Promise.resolve([]);
        // 20261203c：今日头条前 50 热榜（榜位 + HotValue）并入新闻池，参与冲击度同题报道密度。
        // 快照由 scripts/fetch-breaking-events.mjs 落盘，随 GitHub Pages 一起发布；失败不影响原新闻池。
        const hotBoardPromise = fetch('./data/hot-topics/toutiao-hotboard.json', { cache: 'no-store' })
          .then(r => r.ok ? r.json() : null).catch(() => null);
        const [snaps, toutiaoSnaps, thsLive, hotBoard, thsSnaps, emSnaps, ghSnaps, emLive, ghLive] = await Promise.all([
          dailyPromise, toutiaoPromise, thsPromise, hotBoardPromise, thsBriefPromise, emBriefPromise, ghBriefPromise,
          emLivePromise, ghLivePromise
        ]);
        snaps.forEach(s => {
          if (!s || !s.sources) return;
          // 20261119b：带上来源平台名（src.name），供自动聚合事件展示「来源」用
          s.sources.forEach(src => {
            const srcName = String(src.name || '');
            (src.items || []).forEach(it => {
              if (it && it.text && it.time) flat.push({ text: String(it.text), time: String(it.time), src: srcName });
            });
          });
        });
        // 今日头条：按来源拆分的完整新闻集合（每日快照只保留 TopN，这里补齐全量）
        toutiaoSnaps.forEach(j => {
          const srcName = String((j && j.sourceName) || '今日头条');
          ((j && j.items) || []).forEach(it => {
            if (it && it.text && it.time) flat.push({ text: String(it.text), time: String(it.time), src: srcName });
          });
        });
        // 同花顺快讯：实时滚动缓冲补充最新快讯（失败不影响原快照口径）
        (thsLive || []).forEach(it => {
          if (it && it.text && it.time) flat.push({ text: String(it.text), time: String(it.time), src: '同花顺快讯' });
        });
        // 20261215b：四源独立全量落盘并入新闻池（同花顺要闻 / 东方财富 24h / 格隆汇电报）。
        // 头条全量在上面已并入；这里补齐另外三源，确保新闻池覆盖完整四源、且可回溯 30 天。
        const pushSourceSnaps = (snaps, fallbackName) => {
          (snaps || []).forEach(j => {
            const srcName = String((j && j.sourceName) || fallbackName);
            ((j && j.items) || []).forEach(it => {
              if (it && it.text && it.time) flat.push({ text: String(it.text), time: String(it.time), src: srcName });
            });
          });
        };
        pushSourceSnaps(thsSnaps, '同花顺');
        pushSourceSnaps(emSnaps, '东方财富');
        pushSourceSnaps(ghSnaps, '格隆汇');
        // 20261215b：实时抓取的东财 / 格隆汇最新快讯并入（同花顺实时已在上面 thsLive 并入）
        (emLive || []).forEach(it => {
          if (it && it.text && it.time) flat.push({ text: String(it.text), time: String(it.time), src: '东方财富' });
        });
        (ghLive || []).forEach(it => {
          if (it && it.text && it.time) flat.push({ text: String(it.text), time: String(it.time), src: '格隆汇' });
        });
        // 今日头条前 50 热榜：榜位与热度值单独留档供冲击度计算；文本并入新闻池。
        _inflHotBoard = (Array.isArray(hotBoard && hotBoard.items) ? hotBoard.items : [])
          .filter(h => h && h.title).slice(0, 100)
          .map(h => ({ rank: Number(h.rank) || 0, title: String(h.title), hot: Number(h.hot) || 0, url: String(h.url || ''), src: String(h.source || '') }));
        const hotTime = String((hotBoard && hotBoard.generatedAt) || '').slice(0, 16) || new Date().toLocaleString('zh-CN', { hour12: false });
        // 20261205b：热榜来源名用快照里的 source 字段（百度热搜并入后不再硬编码头条）
        _inflHotBoard.forEach(h => flat.push({ text: h.title, time: hotTime, src: String(h.src || ('今日头条热榜Top' + h.rank)) }));
        // 新增来源可能与快照重复；按「正文 + 分钟级时间」去重，保留最早报道，不改变首报口径
        const seenNews = new Set();
        const uniqFlat = [];
        for (const it of flat) {
          const key = String(it.text || '').replace(/\s+/g, '').slice(0, 180) + '|' + String(it.time || '').slice(0, 16);
          if (!key || seenNews.has(key)) continue;
          seenNews.add(key);
          uniqFlat.push(it);
        }
        uniqFlat.sort((a, b) => String(a.time).localeCompare(String(b.time)));  // 升序：最早在前
        _inflNewsFlat = uniqFlat;
        _inflNewsAllLoaded = true;
        _inflSeedRepVer++;                       // 20261120h：新闻重建 → seed 首报缓存全部失效
        _inflSeedRepCache.clear();
      } catch (e) {
        _inflNewsFlat = [];   // 加载失败 → 全部回退 seed 真实日期
      } finally {
        _inflNewsLoading = false;
      }
      })();
      await _inflNewsPromise;
    }
    /* 20261203c：全球新闻池 → 突发事件的通用高冲击补录。
     * 以后只要某主题命中 SHOCK_CRITICAL_RE（制度级改写，如抗量子/后量子密码替代现有加密体系），
     * 即使抓取快照尚未生成对应事件，也会按所选时间窗从全球新闻池实时聚类成突发事件，
     * 并按 computeShock 的 50 分制度冲击排到「按冲击度」第一位。 */
    /* 20261204b：制度级主题 → 利好/利空标签（与抓取脚本 TOPICS、主体规则同口径）。
     * 根因：新闻池补录的事件标题被截到 60 字，可能不含「量子」等主体词，
     *   只靠标题做动态扫描会漏掉真正的主体受益方（用户实测：抗量子加密新闻被标成 AI算力/半导体）。
     * 现在按「制度级主题」直接给定主体概念，标题截断不影响判定。 */
    const SHOCK_TOPIC_TAGS = {
      '后量子密码迁移': {
        concept: 'quantum', tag: '科技/量子',
        bullC: ['量子科技', '网络安全', '国产替代'], bearC: ['传统加密体系'],
        bullI: ['电子', '计算机', '通信'], bearI: ['传统IT服务']
      },
      '制度重构': {
        concept: 'macro', tag: '宏观/制度冲击',
        bullC: ['防御板块'], bearC: ['周期股'], bullI: ['公用事业'], bearI: ['顺周期']
      },
      '国际规则冲击': {
        concept: 'trade', tag: '贸易/供应链',
        bullC: ['国产替代', '内需'], bearC: ['出口链'], bullI: ['内需消费'], bearI: ['出口制造', '航运']
      },
      // 20261205b：全球级科学突破（如 OpenAI 攻克庞加莱猜想）——主体利好人工智能/AI算力
      '重大科学突破': {
        concept: 'ai', tag: '科技/科学突破',
        bullC: ['人工智能', 'AI算力', '国产替代'], bearC: [], bullI: ['AI应用', '算力基础设施', '计算机'], bearI: []
      }
    };
    function shockTopicKey(text) {
      const s = String(text || '');
      if (/抗量子|后量子|量子加密|量子密码|量子安全|格密码|post[- ]?quantum|PQC|NIST|quantum|加密体系|密码体系|RSA-?\d{3,4}|换密码/i.test(s)) return '后量子密码迁移';
      if (/修宪|军事政变|废除.*制度|推翻.*制度/.test(s)) return '制度重构';
      if (/退群|退出.*协定|协议破裂|断交|贸易战|出口管制|断供/.test(s)) return '国际规则冲击';
      // 20261205b：全球级科学突破（庞加莱猜想等）——量子判断在前，含 AI 主体的科学新闻不会被抢走
      if (/猜想|证伪|数学突破|数学证明|庞加莱|哥德巴赫|黎曼猜想|诺贝尔奖|菲尔兹奖|科学突破|攻克.{0,12}(猜想|难题)|首次证明|核聚变|常温超导|室温超导|引力波|暗物质|外星生命|AGI|超级智能/i.test(s)) return '重大科学突破';
      return '';
    }
    function buildShockBreakingEvents(raw) {
      const out = Array.isArray(raw) ? [...raw] : [];
      if (!_inflNewsAllLoaded || !_inflNewsFlat.length) return out;
      const days = Number(futureRangeDays.value) || 0;
      const w = days ? rangeWindow(days) : null;
      const groups = new Map();
      for (const it of _inflNewsFlat) {
        const text = String(it && it.text || '');
        const key = shockTopicKey(text);
        if (!key) continue;
        const t = new Date(String(it.time || '').replace(' ', 'T')).getTime();
        if (isNaN(t)) continue;
        if (w) { if (t < w.startMs || t > w.endMs) continue; }
        else if (t < Date.now() - 7 * 86400000) continue;   // 未选范围只收最近 7 天
        const g = groups.get(key) || { key, items: [] };
        g.items.push({ it, t });
        groups.set(key, g);
      }
      let made = 0;
      for (const g of groups.values()) {
        if (made >= 6) break;
        const items = g.items.sort((a, b) => a.t - b.t);
        let rep = items[0].it;
        for (const x of items) if (String(x.it.text || '').length > String(rep.text || '').length) rep = x.it;
        const title = String(rep.text || '').slice(0, 60);
        const first = String(items[0].it.time || '').slice(0, 16);
        // 同一制度级主题若抓取快照里已有事件，只补充报道数，不再生成近似重复卡片
        const dup = out.find(e => shockTopicKey(String(e && e.title || '')) === g.key
          || semSimilarity(String(e && e.title || ''), title) >= 0.45);
        if (dup) {
          dup._shockReports = Math.max(Number(dup._shockReports) || 0, items.length);
          continue;
        }
        const region = /美国|白宫|NSA|NIST|硅谷|美股|美联储/.test(title) ? '美国' : '全球';
        const ttags = SHOCK_TOPIC_TAGS[g.key] || null;
        const ev = {
          id: 'shock-' + g.key + '-' + String(items[0].t).slice(0, 10).replace(/-/g, ''),
          title,
          summary: String(rep.text || '').slice(0, 160) + (items.length > 1 ? `（全网 ${items.length} 条同题报道）` : ''),
          tag: ttags ? ttags.tag : (g.key === '后量子密码迁移' ? '科技/制度冲击' : '宏观/制度冲击'),
          region,
          concept: ttags ? ttags.concept : (g.key === '后量子密码迁移' ? 'ai' : 'macro'),
          time: first, datetime: first,
          source: Array.from(new Set(items.map(x => String(x.it.src || '').replace(/Top\d+$/, '')).filter(Boolean))).slice(0, 3).join('·') || '全球新闻池',
          relatedStocks: [],
          url: String(rep.url || ''),
          shockHint: 50,
          bullConcepts: ttags ? [...ttags.bullC] : undefined,
          bearConcepts: ttags ? [...ttags.bearC] : undefined,
          bullIndustries: ttags ? [...ttags.bullI] : undefined,
          bearIndustries: ttags ? [...ttags.bearI] : undefined,
          _shockReports: items.length,
          _globalShock: true,
          _auto: true
        };
        out.unshift(ev);
        made++;
      }
      return out;
    }
    /** 20261119a：语义首报匹配——「含义相同（非字面百分比相同）即为同一新闻」。
     *  用语义引擎（2-gram 词集 + 同义词归一键 + 包含度）匹配该事件标题，
     *  只认最近一个月内新鲜报道，取语义命中的最早一条时间。返回 'YYYY-MM-DD HH:mm' 或 null。
     *  不再用相关股票名单匹配——否则股票异动新闻会被误当成事件首报。 */
    function inflEarliestOf(e) {
      if (!e) return null;
      const key = String(e.title || e.originTitle || '');
      const hit = _inflSeedRepCache.get(key);
      if (hit && hit.ver === _inflSeedRepVer) return hit.val;   // 20261120h：缓存命中直接返回
      const val = semEarliestReport(e.title || e.originTitle, _inflNewsFlat, true);
      _inflSeedRepCache.set(key, { ver: _inflSeedRepVer, val });
      return val;
    }
    // ===== 20261119b：自动新鲜事件轨（修复「刷新后无新闻」） =====
    // 根因：20261119a 起 seed 精选事件按「真实首报 + 一个月新鲜(_tooOld) + 近 N 交易日窗口」
    //       三重过滤，而 seed 真实日期最晚只到 2026-11-05；窗口起点随交易日滚动前移，
    //       到 11-19 时窗口起点已是 11-06，seed 全部落在窗口外 → 列表必然为空。
    // 修复：窗口内的「新鲜事件」必须直接从最近一个月全网快照自动聚合而来（首报锚定口径不变）：
    //       对近 N 交易日窗口内的全网新闻做语义聚类（2-gram 词集 + 倒排索引加速），
    //       ≥2 条报道的语义簇视为一个「事件」，首报时间 = 簇内最早 time，标题取簇内最长报道。
    //       seed 与自动事件语义重复时保留 seed（字段更全）。中国/美国/全世界按关键词分区，
    //       概念映射到 CONCEPT_INDEX 词表，保证双指标（影响人数/股民数）照常计算。
    const _semTokCache = new Map();
    function semTokensMemo(text) {
      const k = String(text || '');
      let t = _semTokCache.get(k);
      if (!t) { t = semTokens(k); if (_semTokCache.size < 20000) _semTokCache.set(k, t); }
      return t;
    }
    // 自动事件概念映射：按特异性从高到低排列，第一个命中的生效；未命中用区域默认概念
    const INFL_AUTO_CONCEPT_HINTS = [
      // 20261204b：量子/后量子加密必须排在数字货币之前，且裸「加密」不再等同加密货币
      [/抗量子|后量子|量子加密|量子密码|量子安全|量子计算|量子通信|量子科技|格密码|PQC|RSA|加密体系|密码体系/i, 'quantum'],
      [/稳定币|比特币|以太坊|加密货币|加密资产|数字货币|区块链/, 'crypto'],
      [/稀土|锂矿|关键矿产|钨|钴/, 'rare'],
      [/网络安全|数据泄露|黑客攻击/, 'cyber'],
      [/卫星互联网|低轨卫星|星链/, 'sat'],
      [/跨境电商|小额包裹|海外仓/, 'ecom'],
      [/奢侈品|名表|名牌包/, 'luxury'],
      [/奥运会|世界杯|亚运会|赛事/, 'sports'],
      [/航运|集运|运价|港口|红海/, 'ship'],
      [/粮食|种业|农产品|转基因|玉米|大豆/, 'seed'],
      [/光伏|组件|硅片|风电|新能源装机/, 'green'],
      [/数据中心|IDC|智算|算力中心/, 'idc'],
      [/半导体|晶圆|光刻|芯片|存储|封测/, 'semi'],
      [/医保|集采|创新药|仿制药|药监|疫苗/, 'vbp'],
      [/原油|石油|OPEC|天然气|黄金|贵金属/, 'energy'],
      [/大模型|AI应用|生成式|ChatGPT|智能体/, 'llm'],
      [/AI|算力|英伟达|GPU|人工智能/, 'ai'],
      [/关税|贸易|出口管制|进口|外贸|WTO/, 'trade'],
      [/房地产|楼市|房贷|房企|住房/, 'property'],
      [/机器人|人形|具身智能/, 'robot'],
      [/低空|无人机|通航|eVTOL/, 'lowAlt'],
      [/电网|电力|电价|特高压/, 'elec'],
      [/短剧|微短剧/, 'shortDrama'],
      [/养老|银发|养老金/, 'silver'],
      [/数据要素|数据确权|数据交易/, 'dataEl'],
      [/降息|加息|LPR|利率|美债|国债收益率/, 'usFinance'],
      [/美联储|非农|CPI|PPI|通胀|FOMC/, 'usMacro'],
      [/美股|纳斯达克|标普|道琼斯|华尔街/, 'usMacro'],
      [/券商|A股|沪深|IPO|资本市场|股市/, 'broker'],
      [/央行|降准|信贷|社融|流动性|M2/, 'bank'],
      [/消费|零售|首发经济|免税/, 'consume'],
      [/中概|金龙指数|港股互联网/, 'adr'],
      [/页岩油|EIA|原油产量/, 'shale'],
      [/医保改革|FDA|美国医疗/, 'medicare'],
      [/资本开支|数据中心投资|云厂商资本/, 'aiCapex'],
      [/财政|基建|专项债|城轨|国债/, 'metro']
    ];
    const INFL_AUTO_REGION_HINTS = {
      // 20261120c：移除「可转债」——它是通用融资工具，SK海力士(韩)/铠侠(日)的可转债新闻
      //   曾因这个词被误判为「中国境内」。中国归属只认境内主体/政策/市场信号。
      cn: /中国|央行|A股|沪深|证监会|人民币|国务院|发改委|财政部|国内|北向资金|港股|京市|深市|沪市/,
      us: /美国|美联储|美股|白宫|美元|纳斯达克|华尔街|五角大楼|硅谷|特朗普政府|华盛顿/
    };
    // 20261120c：境外企业/机构主体——其商业行为（发债/股价/目标价/财报等）不属于「发生在中国境内」的事件。
    //   即使正文偶带「A股/沪指」等市场词，只要主体是境外企业且无中国政策/部门/企业动作，就归境外(-us/world)。
    const INFL_FOREIGN_SUBJECT_RE = /SK海力士|海力士|铠侠|三星电子|三星|Samsung|英伟达|NVIDIA|苹果公司|苹果|Apple|特斯拉|Tesla|台积电|TSMC|美光|Micron|英特尔|Intel|AMD|微软|微软公司|谷歌|亚马逊|Meta|OpenAI|Anthropic|阿斯麦|ASML|丰田|本田|索尼|松下|现代汽车|摩根士丹利|高盛集团|花旗集团|瑞银集团/;
    // 20261120g：非美外资企业主体——SK海力士(韩)/铠侠(日)/三星/台积电/丰田/索尼等
    //   即使同文提及英伟达/美股（如「英伟达财报带动美股AI硬件走高，SK海力士、铠侠涨近2%」），
    //   只要命中非美外资主体且无中国强主体，就归「全世界」而非「美国」（用户口径：海力士类新闻归境外非美板块）。
    const INFL_WORLD_SUBJECT_RE = /SK海力士|海力士|铠侠|三星电子|三星|Samsung|台积电|TSMC|阿斯麦|ASML|丰田|本田|索尼|松下|现代汽车/;
    // 20261120j：严格三区域互斥口径——
    //   cn 中国 = 仅中国境内主体/政策/市场的新闻，与他国无关；
    //   us 美国 = 仅美国主体/政策/市场的新闻；
    //   world 全世界 = 排除中国、美国之外的其他国家新闻 + 中美混合的全球性新闻。
    // 旧实现把裸「央行」当作中国专属信号，导致「日本央行加息」「欧洲央行加息」误入 cn；
    //   现在外国央行/政府主体优先判 world，只有无外国修饰的裸「央行」才按中国央行处理。
    // ① 外国（非中美）央行 / 政府 / 机构主体——命中即归 world，杜绝进 cn/us
    const INFL_WORLD_GOV_RE = /日本央行|欧洲央行|英国央行|韩国央行|印度央行|俄罗斯央行|澳洲联储|澳联储|加拿大央行|瑞士央行|新西兰联储|日本政府|日本财务省|欧洲议会|欧盟委员会|欧委会|欧洲理事会|德国政府|法国政府|英国政府|韩国政府|欧元区|欧盟/;
    // ② 外国（非中美）国家/地区词——兜底识别第三国新闻（无中美主体时归 world）
    const INFL_WORLD_COUNTRY_RE = /日本|欧洲|英国|韩国|朝鲜|印度|俄罗斯|乌克兰|德国|法国|意大利|西班牙|荷兰|瑞士|瑞典|挪威|加拿大|澳大利亚|澳洲|巴西|阿根廷|墨西哥|中东|以色列|伊朗|伊拉克|沙特|土耳其|埃及|南非|越南|泰国|新加坡|马来西亚|印尼|菲律宾|巴基斯坦|孟加拉|尼日利亚|哈萨克斯坦|白俄罗斯|波兰|捷克|匈牙利|希腊|葡萄牙|奥地利|比利时|丹麦|芬兰|爱尔兰|新西兰/;
    // 20261125f：外国国名 + 央行/政府/财政部等机构搭配（如「澳大利亚央行一位高级官员」）
    //   不能因为含裸「央行/财政部」就被判成中国主体，必须先归 world（美国主体由 INFL_US_STRONG_RE 单独处理）。
    const INFL_FOREIGN_GOV_PHRASE_RE = /(?:日本|欧洲|英国|韩国|朝鲜|印度|俄罗斯|乌克兰|德国|法国|意大利|西班牙|荷兰|瑞士|瑞典|挪威|加拿大|澳大利亚|澳洲|巴西|阿根廷|墨西哥|以色列|伊朗|伊拉克|沙特|土耳其|埃及|南非|越南|泰国|新加坡|马来西亚|印尼|菲律宾|巴基斯坦|孟加拉|尼日利亚|哈萨克斯坦|白俄罗斯|波兰|捷克|匈牙利|希腊|葡萄牙|奥地利|比利时|丹麦|芬兰|爱尔兰|新西兰)(?:央行|联储|储备银行|政府|财政部|商务部|议会|法院|总统|首相|高级官员|官员|大臣)/;
    // ③ 中国政府部门/机构作为动作主体的严格信号（不含泛化「中国/国家/国内」）——
    //   只有政府部门直接出手（发改委印发/央行降准/证监会新规）才能压过外国词判 cn；
    //   「中国与日本会谈」「日本加息A股承压」这类被动提及不算中国主体，仍归 world。
    const INFL_CN_GOV_RE = /国务院|发改委|国家发展改革委|财政部|央行|人民银行|中国人民银行|证监会|工信部|商务部|科技部|自然资源部|住建部|交通运输部|农业农村部|国家能源局|国家医保局|广电总局|民航局|税务总局|海关总署|银保监会|金融监管总局|中央政治局|中共中央|部委/;
    // 中国境内「强主体」信号：政府部门/国家主体直接作为动作主体时才允许压过「境外企业主体」规则。
    //   市场板块词（A股/沪指/港股等）只是被动提及（如「SK海力士跌，A股存储跟跌」），不放进强主体。
    const INFL_CN_STRONG_RE = /国务院|发改委|财政部|央行|人民银行|证监会|工信部|商务部|国家|国内|中国|我国/;
    // 美国主体信号（用于境外企业内部再分 us / world）
    const INFL_US_STRONG_RE = /美国|美联储|美股|白宫|美元|纳斯达克|华尔街|五角大楼|硅谷|特朗普|华盛顿|英伟达|苹果|特斯拉|微软|谷歌|亚马逊|美光|英特尔|AMD|Meta|OpenAI/;
    /** 簇文本 → 概念 key（映射不到用区域默认） */
    function inflAutoConceptOf(text, region) {
      for (const [re, key] of INFL_AUTO_CONCEPT_HINTS) { if (re.test(text)) return key; }
      return region === 'cn' ? 'broker' : (region === 'us' ? 'usMacro' : 'macro');
    }
    /** 簇文本 → 区域（20261120j 严格三区域互斥）：
     *   cn=仅中国境内主体；us=仅美国主体；world=排除中美之外的其他国家 + 中美混合全球事件。
     *   优先级：①外国央行/政府/非美外资企业 → world（杜绝境外主体混入 cn/us）
     *           ②中国政府部门「强主体」直接作为动作主体（如央行降准/发改委印发）→ cn
     *           ③中美信号同时出现 → world；仅中国 → cn；仅美国 → us；无明确主体 → world。
     */
    // 20261128b：美国政府机构/部门短语——「美国财政部 / 美国商务部 / 美国国务院 / 美联储 …」
    //   绝不能因裸词「财政部 / 商务部 / 国务院 / 央行」命中 INFL_CN_GOV_RE / cn 正则。
    //   做法：从判定文本里剔除这些完整短语（保留一条空格），再跑中国/第三国信号；美国信号仍在原文上判定。
    const INFL_US_GOV_PHRASE_RE = /美国(?:财政部|商务部|国务院|司法部|能源部|国防部|劳工部|农业部|国税局|证监会|证券交易委员会|国会|央行|联邦储备委员会|白宫|FDA|SEC|EPA|贸易代表办公室)|美联储|五角大楼|白宫|华盛顿|纳斯达克|硅谷|华尔街/g;
    function inflAutoRegionOf(text) {
      const t = String(text || '');
      if (!t) return 'world';
      // ① 外国政府/央行主体（日本央行/欧洲央行/欧盟…）或非美外资企业（SK海力士/三星/台积电…）→ world
      //    核心修复：这些主体即使带「加息/降息/央行/A股」等词也绝不进 cn/us。
      if (INFL_WORLD_GOV_RE.test(t) || INFL_WORLD_SUBJECT_RE.test(t) || INFL_FOREIGN_GOV_PHRASE_RE.test(t)) return 'world';
      // ② 明确美国政府机构主体（美国财政部/商务部/美联储/五角大楼…）——
      //    用「去掉 g 标志」的副本检测，避免全局正则 lastIndex 状态污染；
      //    这类主体即便正文带裸中国词（对华/中方）也只能进 us，绝不串入 cn/world。
      const usGovHit = new RegExp(INFL_US_GOV_PHRASE_RE.source).test(t);
      const tNoUsGov = t.replace(INFL_US_GOV_PHRASE_RE, ' '); // 剔除美国机构短语，避免裸词误命中中国信号
      const cnGov = INFL_CN_GOV_RE.test(tNoUsGov);          // 中国政府部门作为动作主体（严格）
      const cn = INFL_AUTO_REGION_HINTS.cn.test(tNoUsGov); // 中国关键词（含裸「央行」）
      const us = INFL_US_STRONG_RE.test(t);                 // 美国信号（含美企：英伟达/苹果/特斯拉…）
      const foreign = INFL_WORLD_COUNTRY_RE.test(tNoUsGov);// 第三国国家词
      // ③ 美国政府主体优先归 us（用户口径：美国子板块只放美国主体的新闻）
      //    例外：若同时命中中国政府部门强主体（如「中美谈判，国务院 vs 美国商务部」）→ 全球混合 world
      if (usGovHit && !cnGov) return 'us';
      // ④ 中美同时出现 → 全球事件
      if (cn && us) return 'world';
      // ⑤ 纯美国信号（无中国词、无第三国词）→ us
      if (us && !cn && !foreign) return 'us';
      // ⑥ 出现第三国国家词：只有中国政府部门直接出手才判 cn，否则归 world
      //    （「日本加息，A股承压」「中国与日本会谈」都不是纯中国境内事件）
      if (foreign && !cnGov) return 'world';
      // ⑦ 中国信号（政府部门/裸央行/A股等）→ cn
      if (cn || cnGov) return 'cn';
      // ⑧ 兜底：美国 / 未知 → us / world
      if (us) return 'us';
      return 'world';
    }
    /** 20261128b 三子版块地域硬校验：用事件「标题 + 摘要 + 来源机构」文本重新判定真实归属。
     *  作用于全部进入 中国/美国/全世界 三个子版块的事件——自动聚合轨与 seed 精选轨一视同仁，
     *  杜绝某条新闻因硬编码 region 或簇代表文本偏差而串进不属于它的子版块。
     *  · cn 中国    = 仅中国境内主体/政策/市场的新闻（与他国无关）
     *  · us 美国    = 仅美国主体/政策/市场的新闻
     *  · world 全世界 = 排除中美之外的其他国家新闻 + 中美混合的全球性新闻
     */
    function inflStrictRegionOf(e) {
      const t = e || {};
      // 自动聚合轨用生成时的判定原文（_regionText），保证与初次判定幂等；
      // 拼接 summary 会混入多条异域新闻，导致主题事件被误杀（如华为发布会拼接美国芯片新闻）。
      const text = t._regionText || [t.title, t.summary, t.source].filter(Boolean).join(' ');
      return inflAutoRegionOf(text);
    }
    // 20261120c：行情播报噪声过滤——股指开盘/收盘、概念涨跌、涨停连板、指数点位等
    //   属于「盘面播报」而非「具体大事件」，不进入影响力事件板块。
    //   白名单（实质事件信号）优先：政策/部门/印发/批复/并购/召回/立案/事故/社会热点等命中即保留。
    const INFL_QUOTE_NOISE_RE = /(开盘|收盘|午盘|尾盘|早盘|盘前|盘后|三大指数|股指|沪指|深成指|创业板指|科创50|北证50|涨停|跌停|连板|封板|炸板|低开|高开|平开|收涨|收跌|涨逾|跌逾|集体低开|集体高开|概念.*(走强|走弱|拉升|低开|高开|调整|异动)|低开回开|概念股|复盘|涨跌家数|两市成交|成交额.*亿|北向资金.*(流入|流出))/;
    const INFL_SUBSTANTIVE_RE = /(印发|发布|出台|实施|批复|批准|核准|国务院|发改委|财政部|央行|人民银行|证监会|工信部|商务部|部委|召开|会议|政策|规划|方案|意见|通知|部署|签署|签约|收购|重组|破产|立案|调查|处罚|罚款|事故|爆炸|地震|洪水|抗议|罢工|访华|会谈|降息|加息|降准|LPR|GDP|CPI|PMI|社融|财报|业绩预告|重大合同|中标|召回|上市|退市|监管|禁令|制裁|关税|反垄断|裁员|关闭|停产|交付|新品发布)/;
    // 20261120g：指数类新闻统一剔除——六个子版块（影响力事件 中国/美国/全世界 + 未来事件 突发/未来/人物）
    //   都不允许出现「XX指数涨/跌」「ETF 资金」「涨停连板牛股」等盘面/指数播报。
    // ① 宏观经济指数豁免：成屋签约销售指数/PCE物价指数/PMI 等是经济数据事件，不是盘面播报，保留。
    const INFL_ECON_INDEX_RE = /(成屋|物价指数|通胀|景气|信心指数|消费者|消费指数|采购经理|制造业指数|非制造业|PMI|CPI|PPI|PCE|领先指标)/;
    // ② 中外主要股指名——命中后只要带行情动作词即判指数播报。
    const INFL_IDX_NAME_RE = /(纳斯达克|标普|道琼斯|道指|罗素|恒生指数|恒指|日经|富时|A50|DAX|斯托克|VIX|恐慌指数|美元指数|金龙指数|三大指数|股指|沪指|上证|沪证|深成指|深证|沪深|创业板指|中证[0-9A-Za-z]|科创50|科创综指|北证50|万得全A|指数期货|龙头指数|综合指数)/;
    // ③ 行情动作词（配合股指名判定）。
    const INFL_IDX_MOVE_RE = /(跌幅|涨幅|扩大|收窄|触及|下挫|回落|上升|上涨|下跌|升[至达]|降[至达]|创(新高|新低)|涨超|跌超|涨|跌|走强|走弱|翻红|翻绿|低开|高开|平开|收涨|收跌|涨逾|跌逾|报\s*[0-9])/;
    // ④ 指数结构类——ETF 资金/涨跌停连板/成分股权重/纳入指数等，无论有无动作词都算指数类。
    const INFL_IDX_STRUCT_RE = /(ETF|涨停|跌停|连板|封板|炸板|停牌核查|牛股|成分股|权重股|纳入.{0,8}指数|指数.{0,6}纳入|指数编制|指数调样|资金净(流入|流出))/;
    /** 是否指数类新闻（是→六个子版块统一剔除）。宏观指数豁免优先于泛化「指数」判定。 */
    function inflIsIndexNews(text) {
      const t = String(text || '');
      if (!t) return false;
      if (INFL_IDX_STRUCT_RE.test(t)) return true;            // ETF/涨跌停/连板/成分股/纳入指数等结构类
      if (INFL_IDX_NAME_RE.test(t)) {                         // 股指名 + 行情动作 → 播报
        // 「标普下调评级」「恒生银行公告」等非行情用法不带行情动作词 → 不误杀
        return INFL_IDX_MOVE_RE.test(t);
      }
      if (/指数/.test(t)) {
        if (INFL_ECON_INDEX_RE.test(t)) return false;         // 宏观数据指数（成屋/PCE/PMI…）豁免
        return INFL_IDX_MOVE_RE.test(t);                      // 其他「XX指数」+动作 → 同样剔除
      }
      return false;
    }
    /** 事件对象（title + summary/text）是否指数类——六个子版块统一入口。 */
    function inflIsEvtIndexNews(e) {
      if (!e) return false;
      const t = [e.title, e.summary || e.text || e.description || e.name || ''].filter(Boolean).join(' ');
      return inflIsIndexNews(t);
    }
    /** 是否纯行情播报噪声（是→不进影响力事件板块）。实质事件白名单命中即保留。 */
    function inflIsQuoteNoise(text) {
      const t = String(text || '');
      // 20261120g：指数类优先剔除，且不受实质白名单豁免——
      //   否则「美联储会议纪要公布后，标普500指数下跌0.1%」会因「会议」命中白名单而漏网。
      if (inflIsIndexNews(t)) return true;
      if (!INFL_QUOTE_NOISE_RE.test(t)) return false;      // 无盘面特征，非噪声
      if (INFL_SUBSTANTIVE_RE.test(t)) return false;       // 有实质事件信号，保留
      // 纯「XX股/概念 + 涨跌%」的短播报（多为盘中快讯，无事件主体动作）→ 噪声
      return true;
    }
    // 20261125e：「刷新数据」必须纳入窗口内**所有重大新闻**（含晚间发布会），
    // 不能只靠 2-gram 聚类（≥2 条措辞近似报道）——「华为发布会」这类同一主题、
    // 各平台措辞不同的单点大事件会被漏掉，进而让合肥模式缺少真实利好概念。
    const INFL_MAJOR_SIGNAL_RE = /发布|推出|上市|开售|首发|售价|定价|首创|全新|新一代|突破|中标|签约|签订|战略合作|获批|核准|批复|量产|投产|扩产|涨价|提价|订单|预增|扭亏|增持|回购|降准|降息|印发|出台|全面实施|试点|扩围|补贴|减税|反制|制裁|管制|调查|立案|处罚|停产|召回|破产|收购|并购|重组|创新高|新纪录|大会|峰会|发布会|搭载|官宣/;
    // 主题键：同一主体在短时间内多条不同角度报道 → 合并为一个「大事件」。
    // 规则顺序 = 特异性优先，避免「华为算力概念异动」把整个算力板块并进华为。
    const INFL_TOPIC_RULES = [
      [/华为|鸿蒙|Mate\s?X|余承东|昇腾/, '华为'],
      [/小米|雷军|SU7|YU7/, '小米'],
      [/苹果|Apple|iPhone|iOS/, '苹果'],
      [/特斯拉|Tesla|马斯克/, '特斯拉'],
      [/英伟达|NVIDIA|Blackwell/, '英伟达'],
      [/OpenAI|ChatGPT|GPT-|Sora/, 'OpenAI'],
      [/国务院|发改委|财政部|工信部|商务部|中国人民银行|央行|证监会|金融监管总局/, '中国政策'],
      [/美联储|FOMC|鲍威尔/, '美联储']
    ];
    function inflTopicKey(text) {
      const t = String(text || '');
      for (const [re, key] of INFL_TOPIC_RULES) if (re.test(t)) return key;
      return '';
    }
    function inflHasMajorSignal(text) { return INFL_MAJOR_SIGNAL_RE.test(String(text || '')); }
    let _inflAutoCache = { key: null, list: [] };
    /** 对指定（或当前）交易日窗口内的全网新闻做语义聚类 + 主题聚合，生成新鲜事件。
     *  20261125e：winOverride 供合肥模式传入自己的目标日窗口，与面板同源但不受面板选择影响。 */
    function buildAutoInflEvents(winOverride) {
      if (!_inflNewsAllLoaded || !_inflNewsFlat.length) return [];
      const w = winOverride || rangeWindow(inflDays());
      const key = winOverride ? ('w:' + w.startMs + '-' + w.endMs) : inflDays();
      if (_inflAutoCache.key === key) return _inflAutoCache.list;
      // 20261120c：先剔除纯行情播报（股指/概念涨跌/涨停连板），只让「具体大事件」进入聚类；
      // 20261125e：窗口改为分钟级 [15:00,15:00]，不再只看日期，杜绝边界日早盘新闻混入。
      const news = _inflNewsFlat.filter(it => {
        const t = new Date(String(it.time || '').replace(' ', 'T')).getTime();
        return !isNaN(t) && t >= w.startMs && t <= w.endMs && !inflIsQuoteNoise(it.text);
      });  // 已按 time 升序
      const clusters = [];
      const inverted = new Map();     // 2-gram → 簇下标列表（倒排索引，避免两两比对）
      const AUTO_THRESHOLD = 0.35;
      for (const it of news) {
        const toks = semTokensMemo(it.text);
        if (!toks.size) continue;
        // 候选簇：与该新闻共享任一 2-gram 的簇（中文 2-gram 区分度高，候选通常极少）
        const cand = new Map();
        toks.forEach(g => {
          const arr = inverted.get(g);
          if (arr) arr.forEach(i => cand.set(i, (cand.get(i) || 0) + 1));
        });
        let best = -1, bestSim = 0;
        cand.forEach((_, i) => {
          const c = clusters[i];
          const B = c.tokens;
          let inter = 0; toks.forEach(x => { if (B.has(x)) inter++; });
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
      // ① 语义簇事件：≥2 条措辞近似报道，按首报时间升序输出
      const base = clusters
        .filter(c => c.count >= 2 && c.repText.length >= 8)
        .map((c, i) => {
          const rep = c.firstTime;
          const region = inflAutoRegionOf(c.repText);
          return {
            id: 'auto-' + String(rep).replace(/[^0-9]/g, '') + '-' + i,
            region,
            _regionText: c.repText,   // 20261128b：保存地域判定原文，供子版块硬校验幂等复用
            concept: inflAutoConceptOf(c.repText, region),
            title: c.repText.slice(0, 60),
            date: String(rep).slice(0, 10),
            source: [...c.sources].filter(Boolean).slice(0, 3).join('·') || '全网聚合',
            summary: c.repText.length > 120 ? c.repText.slice(0, 117) + '…' : c.repText,
            relatedStocks: [],
            reportTime: rep,
            dateSource: 'report',
            _timeKey: rep,
            auto: true,
            autoReports: c.count
          };
        });
      // ② 20261125e 主题聚合：同一主体（华为/小米/政策…）多条不同角度报道合并成一个大事件；
      //    单点但含重大信号（发布会/突破/政策落地…）也保留。解决「措辞不同 → 语义簇漏掉」的问题。
      const topicMap = new Map();
      for (const it of news) {
        const k = inflTopicKey(it.text);
        if (!k) continue;
        const g = topicMap.get(k) || { key: k, items: [] };
        g.items.push(it);
        topicMap.set(k, g);
      }
      const topicEvents = [];
      for (const g of topicMap.values()) {
        const items = g.items.slice().sort((a, b) => String(a.time).localeCompare(String(b.time)));
        const hasMajor = items.some(it => inflHasMajorSignal(it.text));
        if (items.length < 2 && !hasMajor) continue;
        let rep = items[0];
        for (const it of items) if (String(it.text || '').length > String(rep.text || '').length) rep = it;
        const text = String(rep.text || '');
        // 与语义簇重复时「合并增强」而不是丢弃——簇代表文本常常就是该主题最重要的一条，
        // 直接丢弃会让华为发布会这类事件从列表消失。跨主题（苹果 vs 华为）不得因通用词误判同义。
        let merged = false;
        for (const e of base) {
          const sim = semSimilarity(e.title, text);
          const sameTopic = !!(e.topic && e.topic === g.key);
          if (!((sameTopic && sim >= 0.5) || sim >= 0.8)) continue;
          const extra = [];
          for (const it of items) {
            const t2 = String(it.text || '');
            if (t2 && t2 !== text && extra.indexOf(t2) < 0) extra.push(t2.slice(0, 46));
            if (extra.length >= 5) break;
          }
          if (extra.length) e.summary = (e.summary ? e.summary + '；' : '') + extra.join('；');
          e.major = true;
          e.topic = g.key;
          e.autoReports = Math.max(Number(e.autoReports) || 0, items.length);
          merged = true;
          break;
        }
        if (merged) continue;
        const firstTime = items[0].time;
        const region = inflAutoRegionOf(text);
        const srcs = [];
        for (const it of items) { if (it.src && srcs.indexOf(String(it.src)) < 0) srcs.push(String(it.src)); }
        topicEvents.push({
          id: 'topic-' + g.key + '-' + String(firstTime).replace(/[^0-9]/g, ''),
          region,
          _regionText: text,        // 20261128b：保存地域判定原文，避免拼接 summary 引入异域词误杀
          concept: inflAutoConceptOf(text, region),
          title: text.slice(0, 60),
          date: String(firstTime).slice(0, 10),
          source: srcs.slice(0, 3).join('·') || '全网聚合',
          summary: items.length > 1
            ? items.slice(0, 4).map(x => String(x.text || '').slice(0, 46)).join('；')
            : (text.length > 120 ? text.slice(0, 117) + '…' : text),
          relatedStocks: [],
          reportTime: firstTime,
          dateSource: 'report',
          _timeKey: firstTime,
          auto: true,
          major: true,
          topic: g.key,
          autoReports: items.length
        });
      }
      const out = base.concat(topicEvents).sort((a, b) => String(a._timeKey).localeCompare(String(b._timeKey)));
      _inflAutoCache = { key, list: out };
      return out;
    }
    // 样例数据的事件原始日期跨度数月（最早 2026-02），若直接按窗口过滤会只剩 1~2 条。
    // 故加载时把「同一区域」的事件按原时间先后重锚到最近 N 个自然日内（每天约 2 条），
    // 让窗口口径下列表仍保持完整内容；将来接入真实事件源时真实日期本就在窗口内，重锚不会改动它们。
    // 20261110b：重锚天数跟随当前窗口（按天数分别缓存），选「近 3 日」时 20 条会均匀落到 3 天内。
    const _inflAnchorCache = {};
    function inflAnchoredSeed() {
      const n = inflDays();
      if (_inflAnchorCache[n]) return _inflAnchorCache[n];
      const byReg = {};
      INFLUENCE_EVENTS_SEED.forEach(e => { (byReg[e.region] = byReg[e.region] || []).push(e); });
      const out = [];
      Object.keys(byReg).forEach(reg => {
        // 按原始日期从新到旧，保证重锚后的事件先后顺序与原来一致
        const list = byReg[reg].slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
        list.forEach((e, i) => {
          const daysAgo = Math.min(n - 1,
            Math.round(i * (n - 1) / Math.max(1, list.length - 1)));
          // 20261118f：originDate = seed 原始真实日期（首次出现/整理日），供影响力事件按真实首报时间筛选排序。
          // date 仍重锚给「合肥模式」等依赖方使用；影响力事件链路(loadInfluence)会改用 originDate/全网首报，
          // 绝不再用重锚日期——重锚会把 11-01 首报的新闻伪装成今天，违背「以首次出现时间为准」的口径。
          out.push({ ...e, originDate: e.date, date: tradingDayOffsetISO(daysAgo), dateSource: 'fallback' });
        });
      });
      _inflAnchorCache[n] = out;
      return out;
    }
    // ===== 20261117b：影响力事件「利好/利空 概念与行业」标签 =====
    // 每条影响力事件（w1~w20 / u1~u20 / c1~c20，各对应唯一概念）预置一组与该事件语义一致的标签：
    //   good = 利好（受益方）→ 卡片显示「🔼 利好概念 / 🔼 利好行业」
    //   bad  = 利空（受损方）→ 卡片显示「🔽 利空概念 / 🔽 利空行业」
    // 事件自带标签（bullConcepts 等）优先；无自带标签时按 事件id → 概念键 兜底查表。
    const INFL_BB_TAGS = {
      // —— 全世界 w1~w20 ——
      w1: { good: { c: ['网络安全', '防御板块'], i: ['网络安全', '公用事业'] }, bad: { c: ['AI算力', '半导体', 'AI应用'], i: ['AI芯片', '软件服务'] } },
      w2: { good: { c: ['高股息', '黄金'], i: ['银行', '贵金属'] }, bad: { c: ['成长股', '地产'], i: ['券商', '地产'] } },
      w3: { good: { c: ['国产替代', '内需消费'], i: ['内需零售', '食品饮料'] }, bad: { c: ['跨境电商', '出口链'], i: ['航运', '外贸'] } },
      w4: { good: { c: ['网络安全', '合规'], i: ['网络安全', '法律合规服务'] }, bad: { c: ['AI应用', '软件'], i: ['软件服务', '云计算'] } },
      w5: { good: { c: ['石油', '黄金'], i: ['石油开采', '贵金属'] }, bad: { c: ['航空', '化工'], i: ['航空运输', '炼化'] } },
      w6: { good: { c: ['高股息', '防御板块'], i: ['公用事业', '黄金'] }, bad: { c: ['周期股', '消费'], i: ['有色', '钢铁'] } },
      w7: { good: { c: ['半导体', '芯片'], i: ['晶圆代工', '半导体设备'] }, bad: { c: [], i: [] } },
      w8: { good: { c: ['光伏', '新能源'], i: ['光伏组件', '逆变器'] }, bad: { c: [], i: [] } },
      w9: { good: { c: ['电网', '储能', '算力'], i: ['电力设备', 'IDC'] }, bad: { c: [], i: [] } },
      w10: { good: { c: ['航运', '港口'], i: ['航运', '港口'] }, bad: { c: ['进出口贸易'], i: ['货代', '外贸'] } },
      w11: { good: { c: ['农业', '种业'], i: ['农化', '种业'] }, bad: { c: ['食品加工'], i: ['食品加工', '养殖'] } },
      w12: { good: { c: ['仿制药', 'CXO'], i: ['仿制药', 'CXO'] }, bad: { c: ['专利药'], i: ['创新药'] } },
      w13: { good: { c: ['稀土', '锂矿'], i: ['稀土永磁', '锂矿'] }, bad: { c: ['磁材', '电池'], i: ['磁材', '新能源车'] } },
      w14: { good: { c: ['数字货币', '稳定币'], i: ['金融科技', '交易所'] }, bad: { c: ['传统支付'], i: ['清算结算'] } },
      w15: { good: { c: ['碳交易', '绿电', '环保'], i: ['环保工程', '新能源'] }, bad: { c: ['高耗能', '钢铁'], i: ['钢铁', '水泥'] } },
      w16: { good: { c: ['海外仓'], i: ['海外仓'] }, bad: { c: ['跨境电商', '直邮'], i: ['跨境电商', '快递物流'] } },
      w17: { good: { c: ['卫星互联网', '通信'], i: ['卫星制造', '通信设备'] }, bad: { c: [], i: [] } },
      w18: { good: { c: ['网络安全', '数据安全'], i: ['网络安全', '安全服务'] }, bad: { c: [], i: [] } },
      w19: { good: { c: [], i: [] }, bad: { c: ['奢侈品', '可选消费'], i: ['奢侈品', '零售'] } },
      w20: { good: { c: ['文旅', '传媒'], i: ['旅游', '广告'] }, bad: { c: [], i: [] } },
      // —— 美国 u1~u20 ——
      u1: { good: { c: ['黄金', '防御板块'], i: ['贵金属', '公用事业'] }, bad: { c: ['美债', '金融'], i: ['银行', '投行'] } },
      u2: { good: { c: ['高股息', '能源'], i: ['公用事业', '能源'] }, bad: { c: ['成长股', '利率敏感'], i: ['科技股', '地产'] } },
      u3: { good: { c: ['大型银行', '防御板块'], i: ['国有大行', '公用事业'] }, bad: { c: ['银行股', '信贷'], i: ['区域银行', '金融'] } },
      u4: { good: { c: ['港股互联网'], i: ['港股科技'] }, bad: { c: ['中概股'], i: ['中概互联网'] } },
      u5: { good: { c: ['国产替代', '半导体设备国产'], i: ['半导体设备(国产)', '信创'] }, bad: { c: ['AI算力', '先进封装'], i: ['AI芯片', '存储'] } },
      u6: { good: { c: ['AI算力', '光模块'], i: ['服务器', '光模块'] }, bad: { c: [], i: [] } },
      u7: { good: { c: ['仿制药', 'CXO'], i: ['仿制药'] }, bad: { c: ['美国医保', '专利药'], i: ['创新药', '药企'] } },
      u8: { good: { c: ['炼化', '化工'], i: ['炼化', '航空'] }, bad: { c: ['页岩油', '油田服务'], i: ['油服', '石油开采'] } },
      u9: { good: { c: ['折扣零售', '必需消费'], i: ['折扣店', '超市'] }, bad: { c: ['美国零售', '可选消费'], i: ['零售', '电商'] } },
      u10: { good: { c: ['高股息'], i: ['公用事业'] }, bad: { c: ['美国房贷', '地产'], i: ['地产', '建筑'] } },
      u11: { good: { c: ['混动'], i: ['混动车型'] }, bad: { c: ['美国电动车', '电池'], i: ['整车', '锂电池'] } },
      u12: { good: { c: ['美国军工', '国防'], i: ['军工', '防务电子'] }, bad: { c: [], i: [] } },
      u13: { good: { c: ['网络安全', '中小企业软件'], i: ['软件服务'] }, bad: { c: ['科技巨头', '互联网平台'], i: ['科技巨头'] } },
      u14: { good: { c: ['稳定币', '数字支付'], i: ['金融科技', '交易所'] }, bad: { c: ['传统支付'], i: ['清算结算'] } },
      u15: { good: { c: ['电网', '储能'], i: ['电力设备', '公用事业'] }, bad: { c: ['数据中心'], i: ['IDC'] } },
      u16: { good: { c: ['农业种植'], i: ['农化'] }, bad: { c: ['美国农业', '农产品'], i: ['农业', '化肥'] } },
      u17: { good: { c: ['流媒体', '传媒'], i: ['流媒体', '内容制作'] }, bad: { c: [], i: [] } },
      u18: { good: { c: [], i: [] }, bad: { c: ['航空', '出行'], i: ['航空', '旅游'] } },
      u19: { good: { c: [], i: [] }, bad: { c: ['高校基金', '教育'], i: ['教育服务'] } },
      u20: { good: { c: ['商业航天', '卫星'], i: ['航天', '火箭制造'] }, bad: { c: [], i: [] } },
      // —— 中国 c1~c20 ——
      c1: { good: { c: ['券商', '资本市场'], i: ['券商', '多元金融'] }, bad: { c: [], i: [] } },
      c2: { good: { c: ['券商', '地产', '消费'], i: ['券商', '地产'] }, bad: { c: ['银行息差'], i: ['银行'] } },
      c3: { good: { c: ['房地产', '地产链'], i: ['地产开发', '家居'] }, bad: { c: [], i: [] } },
      c4: { good: { c: ['新能源车', '电池'], i: ['整车', '锂电池'] }, bad: { c: ['燃油车'], i: ['传统车企'] } },
      c5: { good: { c: ['外资重仓', '核心资产'], i: ['白马股', '大金融'] }, bad: { c: [], i: [] } },
      c6: { good: { c: ['合规', '内容审核'], i: ['内容审核', '国有传媒'] }, bad: { c: ['AI短剧', '微短剧'], i: ['短剧平台'] } },
      c7: { good: { c: ['国产大模型', 'AI应用'], i: ['AI软件', '云计算'] }, bad: { c: ['海外闭源模型'], i: ['算力进口'] } },
      c8: { good: { c: ['半导体设备', '国产替代'], i: ['半导体设备', '零部件'] }, bad: { c: ['进口设备'], i: ['海外设备商'] } },
      c9: { good: { c: ['创新药', 'CXO'], i: ['创新药'] }, bad: { c: ['医保集采', '高值耗材'], i: ['医疗器械', '仿制药'] } },
      c10: { good: { c: ['首发经济', '消费'], i: ['零售', '餐饮'] }, bad: { c: [], i: [] } },
      c11: { good: { c: ['低空经济', '通航'], i: ['无人机', '通航'] }, bad: { c: [], i: [] } },
      c12: { good: { c: ['电力市场', '绿电'], i: ['电力', '新能源运营'] }, bad: { c: ['火电'], i: ['火电'] } },
      c13: { good: { c: ['数据要素', '数字经济'], i: ['数据服务', '软件'] }, bad: { c: [], i: [] } },
      c14: { good: { c: ['跨境电商', '出海'], i: ['跨境电商', '物流'] }, bad: { c: ['传统外贸'], i: ['境内同质电商'] } },
      c15: { good: { c: ['人形机器人', '机器人'], i: ['减速器', '伺服'] }, bad: { c: [], i: [] } },
      c16: { good: { c: ['银发经济', '养老'], i: ['养老服务', '医疗器械'] }, bad: { c: [], i: [] } },
      c17: { good: { c: ['种业', '农业'], i: ['种业', '农化'] }, bad: { c: [], i: [] } },
      c18: { good: { c: ['算力', '智算'], i: ['IDC', '服务器'] }, bad: { c: [], i: [] } },
      c19: { good: { c: ['城轨', '基建'], i: ['轨交设备', '建筑施工'] }, bad: { c: [], i: [] } },
      c20: { good: { c: ['短剧出海', '传媒'], i: ['短剧平台', '出海服务'] }, bad: { c: [], i: [] } }
    };
    /* ===== 20261204b：通用「新闻主体 → 子概念」规则 =====
     * 用户口径：一条新闻的最大利好，必须是它报道的**主体所属子概念**。
     *   例：抗量子 / 后量子加密 → 量子科技（而不是笼统的「AI算力 / 半导体」）。
     * 主体被明确打压（管制/禁令/制裁/停产/亏损…）时，主体概念改判「利空」。
     * 规则表按「主体优先级」排列：越靠前越接近新闻主体，会排在利好/利空第一位。
     * 与抓取脚本 scripts/fetch-breaking-events.mjs 的 SUBJECT_RULES 同一口径，两端一致。 */
    const INFL_SUBJECT_RULES = [
      // 20261204d（用户指定）：对华断供/禁售场景 → 利好国产替代与华为昇腾（例：禁止英伟达服务器对华，中国算力 8000/10000=80%）
      { re: /(英伟达|NVIDIA|AMD|英特尔|高通|美光|台积电|ASML|超微|甲骨文|IBM|微软|惠普|戴尔)[^。；]{0,60}(断供|禁售|停售|停止(供货|租赁|销售|服务)|禁止(出口|销售|租赁|供应|向中国|对华)|不得(向中国|对华)|对华(禁令|限制|出口管制|断供))|美国(禁止|限制|要求)[^。；]{0,60}(中国|对华|英伟达|NVIDIA|AI芯片|算力|服务器)|对华(断供|禁售|限售)/i, c: ['国产替代', '华为昇腾'], i: ['计算机', '通信'] },
      { re: /抗量子|后量子|量子加密|量子密码|量子安全|格密码|PQC|post[- ]?quantum|量子密钥|RSA|加密体系|密码体系/i, c: ['量子科技', '网络安全'], i: ['电子', '计算机', '通信'] },
      { re: /量子计算|量子比特|量子芯片|量子通信|量子科技|量子技术|量子保密|量子股/, c: ['量子科技'], i: ['电子', '计算机'] },
      { re: /网络攻击|黑客攻击|数据泄露|信息泄露|勒索软件|网络入侵|APT攻击/i, c: ['网络安全'], i: ['计算机'] },
      { re: /比特币|加密货币|加密资产|稳定币|区块链|数字资产|代币/, c: ['数字货币'], i: ['计算机'] },
      { re: /人形机器人|具身智能|Optimus/i, c: ['人形机器人', '机器人'], i: ['机械设备'] },
      { re: /固态电池|半固态|全固态/, c: ['固态电池'], i: ['电力设备'] },
      { re: /稀土|永磁|钕铁硼/, c: ['稀土永磁'], i: ['有色金属'] },
      { re: /光模块|CPO|硅光/, c: ['光通信'], i: ['通信'] },
      { re: /创新药|ADC|GLP-1|减肥药|单抗/i, c: ['创新药'], i: ['医药生物'] },
      { re: /疫苗|mRNA/i, c: ['疫苗'], i: ['医药生物'] },
      { re: /军工|导弹|战机|国防|军演/, c: ['军工'], i: ['国防军工'] },
      { re: /黄金|金价|贵金属/, c: ['贵金属'], i: ['有色金属'] },
      { re: /原油|油价|OPEC|页岩油/i, c: ['石油'], i: ['石油石化'] },
      { re: /光伏|硅料|硅片/, c: ['光伏'], i: ['电力设备'] },
      { re: /储能|工商业储/, c: ['储能'], i: ['电力设备'] },
      { re: /卫星互联网|星链|低轨卫星/, c: ['卫星互联网'], i: ['通信'] },
      { re: /商业航天|民营火箭|火箭发射/, c: ['商业航天'], i: ['国防军工'] },
      { re: /低空经济|eVTOL|飞行汽车/i, c: ['低空经济'], i: ['国防军工'] },
      { re: /数据要素|数据确权|数据交易/, c: ['数据要素'], i: ['计算机'] },
      { re: /半导体|芯片|晶圆|光刻|集成电路/, c: ['半导体'], i: ['电子'] },
      { re: /大模型|OpenAI|Anthropic|ChatGPT|Claude|Gemini|DeepSeek|\bAI\b/i, c: ['人工智能'], i: ['计算机'] },
      { re: /算力|数据中心|IDC|智算/i, c: ['算力'], i: ['计算机', '通信'] }
    ];
    const INFL_SUBJECT_BEAR_RE = /出口管制|禁止出口|禁令|制裁|限制出口|下架|处罚|罚款|立案|调查|停产|裁员|退市|暴跌|大跌|亏损|暂停|末日|崩盘|归零|恐慌|抛售|被破解|被攻破|遭破解|失守|跌破|跌向|下探|下跌|下行|跳水|重挫|下挫|走低|腰斩|承压|破位|抛压/;
    /** 按新闻主体返回受益 / 受损概念与行业（去重，保持规则表顺序 = 主体优先级）
     *  利空判定：负面词只归属于「离它最近的那个主体」，不会串到别的主体头上。
     *   例：「比特币失守5.1万美元，Anthropic成果触及密码体系」——失守算比特币(利空)，Anthropic 仍利好。 */
    function inflSubjectTags(text) {
      const s = String(text || '');
      const hits = [];
      for (const r of INFL_SUBJECT_RULES) {
        const m = s.match(r.re);
        if (m) hits.push({ r, i: m.index, L: m[0].length });
      }
      const bull = [], bear = [], bullInd = [], bearInd = [];
      if (!hits.length) return { bull, bear, bullInd, bearInd };
      const bearRe = new RegExp(INFL_SUBJECT_BEAR_RE.source, 'g');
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
          return !hits.some((o, j) => j !== k && p >= o.i - 2 && p <= o.i + o.L + 2);
        });
        (neg ? bear : bull).push(...h.r.c);
        (neg ? bearInd : bullInd).push(...(h.r.i || []));
      });
      const uniq = a => Array.from(new Set(a.filter(Boolean)));
      return { bull: uniq(bull), bear: uniq(bear), bullInd: uniq(bullInd), bearInd: uniq(bearInd) };
    }
    /** 把主体概念并入事件的利好/利空（主体永远排在第一位），并保证同一概念不会同时出现在两边 */
    function inflApplySubject(e, text) {
      const s = (text == null) ? (String(e.title || '') + ' ' + String(e.summary || '')) : String(text || '');
      const st = inflSubjectTags(s);
      if (!st.bull.length && !st.bear.length) return e;
      const uniq = a => Array.from(new Set(a.filter(Boolean)));
      const curB = Array.isArray(e.bullConcepts) ? e.bullConcepts : [];
      const curX = Array.isArray(e.bearConcepts) ? e.bearConcepts : [];
      const curBI = Array.isArray(e.bullIndustries) ? e.bullIndustries : [];
      const curXI = Array.isArray(e.bearIndustries) ? e.bearIndustries : [];
      const bullC = uniq([...st.bull, ...curB]).slice(0, 6);
      const bearC = uniq([...st.bear, ...curX]).filter(x => bullC.indexOf(x) < 0).slice(0, 6);
      const bullI = uniq([...st.bullInd, ...curBI]).slice(0, 6);
      const bearI = uniq([...st.bearInd, ...curXI]).filter(x => bullI.indexOf(x) < 0).slice(0, 6);
      e.bullConcepts = bullC; e.bearConcepts = bearC;
      e.bullIndustries = bullI; e.bearIndustries = bearI;
      return e;
    }

    /** 20261120f：按事件新闻内容动态计算「利好/利空 概念与行业」——
     *   用 hot-topics 的概念/行业词表扫描事件文本，命中即候选；方向用 conceptSentiment 裁决
     *   （含战争/加息/石油特例视角 + 通用多空词典），bull→利好、bear→利空、neutral→不计。
     *   自动聚合事件（auto-）没有静态标签，必须走这里才能在卡片下显示四行利好/利空。 */
    function inflDynBullBear(e) {
      const text = String(e.title || '') + ' ' + String(e.summary || '');
      if (!text || text.trim().length < 6) return null;
      const HT = ht_();
      if (!HT || !HT.BRIEF_CONCEPT_DIMS || !HT.BRIEF_CONCEPT_KEYWORDS) return null;
      // 噪声控制：排除「指数指标/各市股指」行情指标类；过泛短词（品牌/内容/出海等）须 ≥3 字才认
      const GENERIC_SHORT = new Set(['品牌', '内容', '出海', '跨境', '投放', '营销', '直播', '购物', 'IP', '供应链', '出口', '零售', '商业', '集团', '综合', '概念', '平台', '标的', '概念股']);
      const SKIP_NAME = /指数指标|各市股指|军事战争/;
      // 并购语境下「重组」专指资产重组——跳过生物类概念（重组蛋白）误命中
      const MNA_RE = /资产重组|并购重组|重大资产重组|国企重组/;
      const MNA_SKIP_KEY = /^c_086$/;
      // 事件级补充词典（仅本功能使用）：公告/监管类文本通用词典覆盖不足时的方向兜底
      const EV_BULL = ['重大资产重组','重组','并购','收购','中标','签约','签订','战略合作','获批','核准','批复','涨价','提价','提价函','订单','预增','预盈','扭亏','扩产','供不应求','增持','回购','出口订单','满产','印发','出台','全面实施','试点','扩围','准入','放开','补贴','减税','降准','支持','联合研发','研发成功','新一代','量产','技术突破','首发','交付','国产替代'];
      const EV_BEAR = ['立案','处罚','罚款','减持','质押爆仓','退市','警示','亏损','下滑','召回','破产','重整失败','诉讼','仲裁','降价','库存积压','关停','停产','裁减','欠薪','资金链','爆雷','违约','下跌','大跌','收紧','限制','整顿','暂停','叫停','约谈'];
      // 歧义关键词：短词在特定长语境下含义不同——长语境命中时跳过该词（避免「重大资产重组」误命中「疫苗(重组蛋白)」）
      const AMBIG_KW = { '重组': /重组蛋白|基因重组/, '注射': /注射美容/, '整合': /三网整合|积分整合/ };
      const arr = [{ text }];
      const dirOf = (nm) => {
        const s = HT.conceptSentiment(nm, arr);
        if (s === 'bull' || s === 'bear') return s;
        for (const w of EV_BEAR) if (text.indexOf(w) >= 0) return 'bear';
        for (const w of EV_BULL) if (text.indexOf(w) >= 0) return 'bull';
        return 'neutral';
      };
      const scan = (dims, dict, max) => {
        const bull = [], bear = [];
        for (const d of dims) {
          if (SKIP_NAME.test(d.name || '')) continue;
          const kws = dict[d.key];
          if (!kws) continue;
          for (const kw of kws) {
            if (kw.length >= 2 && text.indexOf(kw) >= 0 && !(GENERIC_SHORT.has(kw) && kw.length < 3)) {
              const amb = AMBIG_KW[kw];
              if (amb && amb.test(text)) continue;   // 歧义语境：该词在此处含义不同，不认定命中
              if (kw === '重组' && MNA_RE.test(text) && MNA_SKIP_KEY.test(d.key)) continue;
              const s = dirOf(d.name);
              if (s === 'bull') bull.push(String(d.name || '').replace(/[ⅡⅢ]+$/, ''));
              else if (s === 'bear') bear.push(String(d.name || '').replace(/[ⅡⅢ]+$/, ''));
              break;   // 该概念/行业命中任一关键词即可，方向统一按整条事件文本裁决
            }
          }
        }
        return { bull: bull.slice(0, max), bear: bear.slice(0, max) };
      };
      const C = scan(HT.BRIEF_CONCEPT_DIMS, HT.BRIEF_CONCEPT_KEYWORDS, 6);
      const I = scan(HT.BRIEF_INDUSTRY_DIMS, HT.BRIEF_INDUSTRY_KEYWORDS, 6);
      const st = inflSubjectTags(text);
      if (!C.bull.length && !C.bear.length && !I.bull.length && !I.bear.length
        && !st.bull.length && !st.bear.length) return null;
      // 20261204b：主体概念优先——先放主体（量子科技等），再放词表扫描结果
      return inflApplySubject({
        bullConcepts: C.bull, bearConcepts: C.bear,
        bullIndustries: I.bull, bearIndustries: I.bear
      }, text);
    }
    /** 给影响力事件补齐「利好/利空 概念与行业」标签：seed 用静态表（人工校准）→ 动态内容判定兜底；
     *  自动聚合事件（auto）动态内容判定优先 → 静态概念键兜底。 */
    function inflWithBullBear(e) {
      const has = (e.bullConcepts && e.bullConcepts.length) || (e.bearConcepts && e.bearConcepts.length)
        || (e.bullIndustries && e.bullIndustries.length) || (e.bearIndustries && e.bearIndustries.length);
      if (!has) {
        if (e.auto) {
          const dyn = inflDynBullBear(e);
          if (dyn) { Object.assign(e, dyn); return e; }
          const t = INFL_BB_TAGS[e.concept] || null;
          if (t) {
            e.bullConcepts = [...t.good.c]; e.bearConcepts = [...t.bad.c];
            e.bullIndustries = [...t.good.i]; e.bearIndustries = [...t.bad.i];
          }
        } else {
          const t = INFL_BB_TAGS[e.id] || INFL_BB_TAGS[e.concept] || null;
          if (t) {
            e.bullConcepts = [...t.good.c]; e.bearConcepts = [...t.bad.c];
            e.bullIndustries = [...t.good.i]; e.bearIndustries = [...t.bad.i];
          } else {
            const dyn = inflDynBullBear(e);
            if (dyn) Object.assign(e, dyn);
          }
        }
      }
      // 20261204b：无论标签来自静态表还是动态扫描，都做一次「主体概念校正」——
      //   保证新闻主体所属子概念（如后量子加密 → 量子科技）永远出现在利好/利空第一位，
      //   旧的粗粒度主题模板（AI算力/半导体/国产替代）不会再顶掉真正的主体受益方。
      return inflApplySubject(e);
    }
    function loadInfluence() {
      const reg = inflRegion.value;
      // 三个子版块互斥：中国/美国/全世界各自只展示本区域事件，点击哪个就展现哪个
      // 双指标同时存在：影响股民数 S（投资该概念股票的股民）+ 影响人数 A（生产生活全部相关人数，含 S）
      // 20261109i：只统计距今 10 日内（含今天）的事件，更早的旧事件不展示也不参与排行
      // 20261110b：窗口天数可由「新闻范围」选择框调整（未选仍是默认 10 日）
      // 20261117n：用全网最早报道时间覆盖占位日期，再按该时间做窗口筛选与排序。
      // 若全网新闻尚未加载完成（异步），先按占位日期渲染，加载完成后由回调再刷一次（见 loadInfluenceAsync）。
      const oneMonthAgo = dateOffsetISO(30);
      const seedFiltered = inflAnchoredSeed()
        .map(e => {
          // 20261119a：首报时间 = 最近一个月内语义最早报道 vs seed 原始日期，取更早者。
          // 口径：新闻一定符合「最近一个月发生」；很多年前的同类旧闻不参与锚定。
          // 绝不使用重锚 date——它把 11-01 首报的新闻伪装成今天。
          const origin = String(e.originDate || e.date);           // seed 真实日期（未重锚前）
          e.originTitle = e.originTitle || e.title;                // 语义匹配用原始标题
          const rep = inflEarliestOf(e);                           // 最近一个月内语义命中的最早报道
          let firstISO;
          if (rep && String(rep).slice(0, 10) < origin) {
            // 一个月内语义报道比 seed 更早 → 以全网首报为准
            firstISO = String(rep).slice(0, 10);
            e.reportTime = rep;
            e.dateSource = 'report';
            e._timeKey = rep;
          } else {
            // 未匹配或 seed 本身更早 → 用 seed 真实日期
            firstISO = origin;
            e.dateSource = rep ? 'report' : 'seed';
            e._timeKey = rep || origin;
            if (rep) e.reportTime = rep; else delete e.reportTime;
          }
          e.date = firstISO;                                       // 窗口筛选(inflInWindow)以此为准
          // 「很多年前发生」的 seed 旧事件不属于最近一个月新闻，排除（一个月新鲜口径）
          e._tooOld = firstISO < oneMonthAgo;
          return e;
        })
        // 20261128b：seed 精选样例按「影响范围」预置 region（如特朗普/美联储属全球传导型→world），
        //   保留其硬编码归类，不做文本地域硬校验（否则会误杀这类全球传导样例）。
        //   地域纯净的硬校验只作用于「自动聚合真实新闻轨」，见下方 autoForReg。
        .filter(e => e.region === reg && !e._tooOld && inflInWindow(e)
          // 20261120g：seed 精选事件同样不允许指数类混入（保险层）
          && !inflIsEvtIndexNews(e));
      // 20261119b：自动新鲜事件轨——窗口内全网新闻语义聚合，保证「中国/美国/全世界不可能没有新闻」。
      //   与 seed 语义重复（标题包含度 ≥0.5）时保留 seed（字段更全），丢弃自动事件。
      //   20261120a：自动事件按报道数降序截 Top 60——千条级簇列表会卡 UI 且不可读。
      const AUTO_MAX = 60;
      const autoAll = buildAutoInflEvents().filter(e => inflInWindow(e));
      const autoForReg = autoAll
        // 20261128b：自动聚合轨同样按文本硬校验地域，保证三个子版块互斥且只含本区域新闻
        .filter(e => e.region === reg && inflStrictRegionOf(e) === reg && !seedFiltered.some(s => semSimilarity(s.title || s.originTitle || s.title, e.title) >= 0.5))
        .sort((a, b) => {
          // 20261125e：重大主题事件（晚间发布会/政策落地）必须留在列表里，
          // 先按「报道数 + 重大信号加权」避免被普通簇挤掉，再按时间新→旧。
          const sa = (Number(a.autoReports) || 0) + (a.major ? 3 : 0);
          const sb = (Number(b.autoReports) || 0) + (b.major ? 3 : 0);
          if (sb !== sa) return sb - sa;
          return String(b._timeKey || '').localeCompare(String(a._timeKey || ''));
        })
        .slice(0, AUTO_MAX);
      const filtered = [...seedFiltered, ...autoForReg]
        .map(e => {
          const x = inflWithBullBear(withCnImp(resolveInfluence(e)));
          const _id = computeImpactDaysDetailed(x);   // 20261128e：量化多因子六因子明细（已冻结，保留供解释）
          x.impactDaysInfo = _id;
          // 20261202c：影响对象 + 长周期影响天数（对该对象涨跌持续交易日，1~250）
          const _it = impactTargetInfoOf(x);
          x.impactTarget = _it.target;
          x.impactDays = _it.days;
          x.impactDir = _it.dir;
          x.impactTargetInfo = _it;
          return x;
        });
      inflEvents.value = sortInfluence(filtered);
      // 20261202c：配置了大模型时异步精修影响对象/天数（不阻塞列表；结果缓存后自动重算一次）
      scheduleInferImpactTargets(filtered);
      const _repN = filtered.filter(e => e.dateSource === 'report').length;
      const _autoN = autoForReg.length;
      inflDate.value = '全网首报时间（真实首次出现）· 近 ' + inflDays() + ' 交易日窗口（'
        + _repN + '/' + filtered.length + ' 条匹配全网报道，其中自动聚合新鲜事件 ' + _autoN + ' 条）';
      inflError.value = '';
    }
    /** 异步加载全网新闻后重算影响力事件（保证首报口径生效），加载前后各渲染一次避免空白 */
    async function loadInfluenceAsync() {
      loadInfluence();
      await inflEnsureNews();
      loadInfluence();
    }
    function setInflRegion(r) { inflRegion.value = r; if (D && D.inflRegion !== undefined) D.inflRegion = r; loadInfluence(); }
    function setInflSort(k) {
      if (k === 'time') inflSortBy.value = 'time';
      else if (k === 'cnimp') inflSortBy.value = 'cnimp';
      else if (k === 'impactDays') inflSortBy.value = 'impactDays';
      else inflSortBy.value = (k === 'people') ? 'people' : 'investors';
      if (D && D.inflSortBy !== undefined) D.inflSortBy = inflSortBy.value;
      loadInfluence();
    }
    async function refreshInfluence() {
      if (inflLoading.value) return;
      inflLoading.value = true;
      try {
        // 20261118f：强制重新拉取全历史全网快照后按真实首报时间重算
        _inflNewsAllLoaded = false;
        _inflNewsFlat = [];
        _inflHotBoard = [];
        _inflNewsPromise = null;                     // 20261120e：清空旧加载Promise，确保强制重载真正发起新请求
        _inflAutoCache = { key: null, list: [] };   // 20261119b：快照重建后自动聚合缓存一并失效
        _inflSeedRepVer++;                          // 20261120h：强制刷新 → seed 首报缓存一并失效
        await loadInfluenceAsync();
        showToast(`已刷新影响力事件（${inflEvents.value.length} 条，按${sortLabel()}从大到小排序）`, 'success');
      } catch (e) {
        inflError.value = (e && e.message) || '影响力事件获取失败';
        showToast('影响力事件获取失败：' + (e && e.message || e), 'error');
      } finally { inflLoading.value = false; }
    }
    // 20261112a：影响范围（由概念性质决定，不是事件所属页签）
    function impactScopeLabel(s) {
      return s === 'cn' ? '中国境内' : s === 'us' ? '美国境内' : '全球传导';
    }
    // 格式化人数（影响人数 / 影响股民数通用）：≥1亿→x.xx 亿；≥1万→x.x 万；否则原值
    function fmtAffected(n) {
      const x = Number(n) || 0;
      if (x >= 1e8) return (x / 1e8).toFixed(2) + ' 亿';
      if (x >= 1e4) return (x / 1e4).toFixed(1) + ' 万';
      return String(x);
    }

    // ===== 20261117e：用户页「合肥模式」——每交易日盘前预测报告（大模型生成） =====
    // 需求：在「用户」页新增「合肥模式」报告。每个交易日开盘前，按系统统一的「时间段」口径
    //   （每天 15:00 换日、起止可改，另有 今天/昨天/前天 快捷），取该时间段内
    //   「影响力事件（中国/美国/全世界）＋ 未来事件（突发/未来/人物）」共 6 个子版块的事件，
    //   结合最近 3 个交易日的大盘情绪，用大模型预测即将开盘交易日的板块方向，
    //   重点研判对中国影响最大的事件，给出利好 / 利空板块与 10 只标的股。
    const HF_PREOPEN_START = 7 * 60 + 30;   // 盘前自动生成窗口起点 07:30
    const HF_PREOPEN_END = 9 * 60 + 30;     // 开盘 09:30：此后生成的报告面向下一交易日
    const hfeiPanelOpen = ref(false);
    const hfeiLoading = ref(false);
    const hfeiStep = ref('');
    const hfeiError = ref('');
    const hfeiWinStart = ref('');
    const hfeiWinEnd = ref('');
    const hfeiWinDay = ref(0);              // 0=今天 1=昨天 2=前天；-1=自定义
    const hfeiReport = ref(null);           // 当前展示的报告
    const hfeiHistShow = ref(false);

    /** 报告仓库：按「目标交易日」存，最多保留 20 份（随 Store 自动落盘 / 云同步） */
    function hfeiAll() {
      if (!D.hfeiReports || typeof D.hfeiReports !== 'object') D.hfeiReports = {};
      return D.hfeiReports;
    }
    function hfeiReportOf(dateKey) { const m = hfeiAll(); return (dateKey && m[dateKey]) ? m[dateKey] : null; }
    function hfeiHistList() {
      const m = hfeiAll();
      return Object.keys(m).sort().reverse().map(k => m[k]).filter(Boolean);
    }
    function hfeiIsTradingDay(d) {
      const HT = ht_();
      return (HT && HT.isTradingDay) ? HT.isTradingDay(d) : (d.getDay() !== 0 && d.getDay() !== 6);
    }
    function hfeiDateISO(d) {
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    /**
     * 目标交易日：由「统计结束时间」（时间行第二个输入框 / 红框）确定。
     * 20261125b 盘前口径：结束时间 = 目标交易日的 9:25 开盘前，故直接取该日期即目标交易日。
     * 若该日非交易日（用户手动改到周末）顺延到其后第一个交易日。
     * 例：结束 2026-11-24 09:25 → 目标交易日 2026-11-24；结束周六 → 顺延到周一。
     * 结束时间缺失（极端情况）时回退旧口径：按系统当前时间推算。
     */
    function hfeiTargetTradingDay(now) {
      const HT = ht_();
      const eD = (HT && HT.fromLocalInputValue) ? HT.fromLocalInputValue(hfeiWinEnd.value) : null;
      if (eD && !isNaN(eD.getTime())) {
        const base = new Date(eD.getFullYear(), eD.getMonth(), eD.getDate());
        if (!hfeiIsTradingDay(base)) {
          do { base.setDate(base.getDate() + 1); } while (!hfeiIsTradingDay(base));
        }
        return hfeiDateISO(base);
      }
      // 回退：结束时间未设置时，按系统当前时间（交易日 09:30 前 = 今天，否则下一交易日）
      const n = now ? new Date(now.getTime()) : new Date();
      const today = new Date(n.getFullYear(), n.getMonth(), n.getDate());
      const mins = n.getHours() * 60 + n.getMinutes();
      if (hfeiIsTradingDay(today) && mins < HF_PREOPEN_END) return hfeiDateISO(today);
      const t = new Date(today.getTime());
      do { t.setDate(t.getDate() + 1); } while (!hfeiIsTradingDay(t));
      return hfeiDateISO(t);
    }
    /** 时间行实时预览：当前结束时间对应的目标交易日（随 v-model 变化即时更新） */
    const hfeiTargetPreview = computed(() => {
      try { return hfeiTargetTradingDay(); } catch (e) { return ''; }
    });
    /** 是否处于「交易日盘前」自动生成窗口（07:30 ~ 09:30） */
    function hfeiInPreOpen(now) {
      const n = now ? new Date(now.getTime()) : new Date();
      const mins = n.getHours() * 60 + n.getMinutes();
      return hfeiIsTradingDay(n) && mins >= HF_PREOPEN_START && mins <= HF_PREOPEN_END;
    }
    /** 20261125b：默认时间段 = 盘前隔夜窗口（前一交易日 15:00 收盘 → 目标交易日 9:25 开盘）。
     *  合肥模式是「盘前预测」，只对「上一交易日收盘 ~ 当日开盘」之间的信息进行搜集与逻辑判断，
     *  故复用系统 overnightShiftedDefaults（已按 A股开市安排跳周末+法定节假日），不影响其他面板。 */
    function hfeiResetWin() {
      const HT = ht_();
      const w = overnightShiftedDefaults(0);
      if (!w || !HT || !HT.toLocalInputValue) return;
      hfeiWinStart.value = HT.toLocalInputValue(w.start);
      hfeiWinEnd.value = HT.toLocalInputValue(w.end);
      hfeiWinDay.value = 0;
    }
    hfeiResetWin();
    /** 20261125b：今天/昨天/前天 = 对应目标交易日的盘前隔夜窗口（前一交易日 15:00 → 当日 9:25） */
    function hfeiSetWinDay(k) {
      const HT = ht_();
      const w = overnightShiftedDefaults(k);
      if (!w || !HT || !HT.toLocalInputValue) return;
      hfeiWinStart.value = HT.toLocalInputValue(w.start);
      hfeiWinEnd.value = HT.toLocalInputValue(w.end);
      hfeiWinDay.value = k;
    }
    const hfeiWinText = computed(() => {
      const HT = ht_();
      if (!HT || !HT.fromLocalInputValue || !HT.fmtWindowCN) return '';
      const s = HT.fromLocalInputValue(hfeiWinStart.value);
      const e = HT.fromLocalInputValue(hfeiWinEnd.value);
      if (!s || !e) return '';
      return HT.fmtWindowCN(s.getTime()) + ' - ' + HT.fmtWindowCN(e.getTime());
    });
    function hfeiToggle() {
      hfeiPanelOpen.value = !hfeiPanelOpen.value;
      if (hfeiPanelOpen.value && !hfeiReport.value) {
        const old = hfeiReportOf(hfeiTargetTradingDay());
        if (old) hfeiReport.value = old;
      }
      if (hfeiPanelOpen.value) { hfeiLoadReview(hfeiReport.value); hfeiLoadDailyState(); }
    }
    /** 载入当前面板日期对应的今日复盘 + 迭代版报告列表 */
    function hfeiLoadDailyState() {
      try {
        const day = (hfeiReport.value && hfeiReport.value.targetDate) ? hfeiReport.value.targetDate : hfeiReviewDay();
        hfeiTodayReview.value = hfeiAllDaily()[day] || hfeiAllDaily()[hfeiReviewDay()] || null;
        hfeiLoadIterOf(day);
        hfeiIterSettingsSync();
      } catch (e) { /* ignore */ }
    }
    function hfeiPickHistory(dateKey) {
      const r = hfeiReportOf(dateKey);
      if (r) { hfeiReport.value = r; hfeiHistShow.value = false; hfeiLoadReview(r); hfeiLoadDailyState(); }
    }
    /** 「🔄 刷新行情」：重取 10 只标的的最近价 / 当日涨幅 / 距今涨幅 */
    const hfeiQuoting = ref(false);
    async function hfeiRefreshCurrent() {
      const rec = hfeiReport.value;
      if (!rec || hfeiQuoting.value) return;
      hfeiQuoting.value = true;
      try {
        await hfeiRefreshPicks(rec);
        try { Store.saveNow(); } catch (e) { /* ignore */ }
        // 触发模板刷新（D 非响应式）
        hfeiReport.value = JSON.parse(JSON.stringify(rec));
        showToast('行情已刷新', 'success');
      } catch (e) {
        showToast('刷新失败：' + ((e && e.message) ? e.message : e), 'error');
      } finally { hfeiQuoting.value = false; }
    }
    function hfeiDeleteReport(dateKey) {
      const m = hfeiAll();
      if (!m[dateKey]) return;
      delete m[dateKey];
      try { Store.saveNow(); } catch (e) { /* ignore */ }
      if (hfeiReport.value && hfeiReport.value.targetDate === dateKey) hfeiReport.value = null;
      showToast('已删除 ' + dateKey + ' 的合肥模式报告', 'info');
    }

    // ================= 预测逻辑版本化：6 个子版块权重 + 历史经验条款 =================
    // 「一键迭代」会依据历史复盘的命中情况自动调整权重、凝练经验条款，版本号递增并留档，
    // 下一次生成报告时整段注入提示词 —— 这就是「越跑越准」的实现方式。
    const HF_BLOCKS = [
      { key: 'cn', tag: '影响力·中国' },
      { key: 'us', tag: '影响力·美国' },
      { key: 'world', tag: '影响力·全世界' },
      { key: 'breaking', tag: '未来·突发' },
      { key: 'future', tag: '未来·未来' },
      { key: 'people', tag: '未来·人物' }
    ];
    const hfeiStratRef = ref(null);     // 策略镜像（D 非响应式，靠它驱动模板刷新）
    const hfeiStratShow = ref(false);   // 策略明细展开/收起
    function hfeiStrategy() {
      let s = D.hfeiStrategy;
      if (!s || typeof s !== 'object') { s = {}; D.hfeiStrategy = s; }
      if (!s.version) s.version = 1;
      s.weights = Object.assign({ cn: 1, us: 1, world: 1, breaking: 1, future: 1, people: 1 }, s.weights || {});
      if (!Array.isArray(s.lessons)) s.lessons = [];
      if (!Array.isArray(s.log)) s.log = [];
      return s;
    }
    function hfeiStratSync() {
      try { hfeiStratRef.value = JSON.parse(JSON.stringify(hfeiStrategy())); } catch (e) { hfeiStratRef.value = null; }
    }
    hfeiStratSync();
    /** 注入提示词的策略段（版本 / 权重 / 经验条款） */
    function hfeiStrategyPrompt() {
      const s = hfeiStrategy();
      const w = HF_BLOCKS.map(b => b.tag + ' ' + Number(s.weights[b.key] || 1).toFixed(2)).join(' · ');
      const lessons = s.lessons.slice(-8).map((x, i) => (i + 1) + '. ' + x).join('\n');
      const cm = s.correctionModel || null;
      const anchor = s.reverse || null;
      return '【策略版本】v' + s.version
        + (s.updatedAt ? '（' + new Date(s.updatedAt).toLocaleDateString('zh-CN') + ' 迭代）' : '（初始版）')
        + '\n【子版块权重】' + w + '　权重 >1 = 历史上该子版块主导时预测更准，研判时应加重；<1 = 该子版块常失效，不要让它单独决定结论。'
        + '\n【使用规则】权重 <0.9 的子版块不得单独作为主导（除非当日出现全新硬证据）；权重 >1.15 的子版块若与主导方向冲突，以主导为准，但要降低整体仓位判断的确定性。'
        + (lessons ? '\n【历史迭代经验（逐条遵守，这是过往复盘得出的硬约束）】\n' + lessons : '')
        + (anchor && ((anchor.upConcepts || []).length || (anchor.downConcepts || []).length)
          ? '\n【最近一次真实方向锚】优先关注：' + ((anchor.upConcepts || []).join('/') || '—') + '；严格规避：' + ((anchor.downConcepts || []).join('/') || '—') + '；仅在当日窗口出现更强已落地证据时才可覆盖，并须说明原因。'
          : '')
        + (cm && (cm.hardRules || []).length
          ? '\n【完整修正逻辑（用户框架＋量化回灌，逐条遵守）】\n' + cm.hardRules.slice(0, 8).map((x, i) => (i + 1) + '. ' + x).join('\n')
          + (cm.dominantEvent ? '\n主导事件判定：' + cm.dominantEvent + '｜叙事：' + ((cm.narrative && cm.narrative.type) || '—') + '｜中美映射：' + ((cm.mapping && cm.mapping.conclusion) || '—') : '')
          : '');
    }
    function hfeiFmtPct(x) {
      return (x == null || isNaN(x)) ? '—' : ((x >= 0 ? '+' : '') + Number(x).toFixed(2) + '%');
    }
    function hfeiFetchJson(path) {
      return fetch(path + '?_=' + Date.now(), { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(j => {
          const arr = Array.isArray(j) ? j : (j && j.events) || null;
          return (arr && arr.length) ? arr : null;
        })
        .catch(() => null);
    }
    /** 事件日期（datetime / time / date 三种字段里取第一个可用的 YYYY-MM-DD） */
    function hfeiEvtDateOf(e) {
      const m = /^(\d{4}-\d{2}-\d{2})/.exec(String((e && (e.datetime || e.time || e.date)) || ''));
      return m ? m[1] : '';
    }
    /** 20261125c：把当前输入框解析成完整统计窗口（精确到分钟） */
    function hfeiWindowFromInputs() {
      const HT = ht_();
      const s = (HT && HT.fromLocalInputValue) ? HT.fromLocalInputValue(hfeiWinStart.value) : null;
      const e = (HT && HT.fromLocalInputValue) ? HT.fromLocalInputValue(hfeiWinEnd.value) : null;
      if (!s || !e || isNaN(s.getTime()) || isNaN(e.getTime()) || s.getTime() >= e.getTime()) return null;
      return { startMs: s.getTime(), endMs: e.getTime(), startISO: hfeiDateISO(s), endISO: hfeiDateISO(e) };
    }
    /** 20261125c：事件时间戳。仅有日期时按窗口边界归一（起始日=15:00，结束日=9:25），避免边界日混入窗口外信息。 */
    function hfeiEvtStampOf(e, w) {
      const raw = String((e && (e.datetime || e.time || e.date || e.reportTime || e._timeKey)) || '');
      const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(raw);
      if (!m) return null;
      const iso = m[1] + '-' + m[2] + '-' + m[3];
      if (m[4] == null) {
        if (w && iso === w.startISO) return w.startMs;
        if (w && iso === w.endISO) return w.endMs;
        const t = new Date(iso + 'T12:00:00').getTime();
        return isNaN(t) ? null : t;
      }
      const t = new Date(iso + 'T' + String(m[4]).padStart(2, '0') + ':' + m[5] + ':00').getTime();
      return isNaN(t) ? null : t;
    }
    /** 20261125c：普通新闻必须落在统计窗口内（含边界）；无时间信息一律不采用，杜绝回测穿越。 */
    function hfeiInStatWindow(e, w) {
      const t = hfeiEvtStampOf(e, w);
      return t != null && w && t >= w.startMs && t <= w.endMs;
    }
    /** 20261125c：日期加减（本地零点，避免时区偏移） */
    function hfeiAddDaysISO(iso, days) {
      const d = new Date(String(iso || '') + 'T00:00:00');
      if (isNaN(d.getTime())) return String(iso || '');
      d.setDate(d.getDate() + Number(days || 0));
      return hfeiDateISO(d);
    }
    /** 20261125c：仅「未来·未来」子版块可超窗口——事件在目标日仍在执行/尚未发生，且不晚于目标日+horizon。 */
    function hfeiFutureRelevant(e, targetISO, horizon) {
      const s = String((e && (e.date || e.datetime || e.time)) || '').slice(0, 10);
      const en = String((e && (e.endDate || e.date || e.datetime || e.time)) || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(en)) return false;
      const last = hfeiAddDaysISO(targetISO, horizon);
      return en >= targetISO && s <= last;
    }
    /** 标题归一（用于校验 AI topEvents 必须来自实际喂给它的事件） */
    function hfeiEventKey(t) {
      return String(t || '').replace(/[\s，。！？、：；（）()\[\]{}“”"—_\/·,.!?:;-]/g, '').slice(0, 48);
    }
    /** 20261125c：影响力精选库按「本次目标日统计窗口」重锚，不再跟随系统今天；顺序仍按原日期从新到旧。 */
    function hfeiTargetAnchoredSeed(w) {
      const byReg = {};
      INFLUENCE_EVENTS_SEED.forEach(e => { (byReg[e.region] = byReg[e.region] || []).push(e); });
      const out = [];
      Object.keys(byReg).forEach(reg => {
        const list = byReg[reg].slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
        const span = Math.max(1, list.length - 1);
        list.forEach((e, i) => {
          const ratio = (span - i) / span;
          const t = w.startMs + ratio * (w.endMs - w.startMs);
          const d = new Date(t);
          const hh = String(d.getHours()).padStart(2, '0');
          const mm = String(d.getMinutes()).padStart(2, '0');
          const dt = hfeiDateISO(d) + ' ' + hh + ':' + mm;
          out.push({ ...e, originDate: e.date, date: hfeiDateISO(d), time: dt, datetime: dt, dateSource: 'hfei-window' });
        });
      });
      return out;
    }
    /**
     * 汇总 6 个子版块的事件（每块按「对中影响度」降序取前 10 条）
     * 20261125c 时间硬约束：
     *  - 影响力中国/美国/全世界、未来·突发、未来·人物：必须落在目标日统计窗口内；
     *  - 仅「未来·未来」允许超出窗口（目标日起 horizon 日内、仍在执行/尚未发生），用于预防止损；
     *  - 回测前天/昨天时按「该目标交易日」重算窗口，绝不引入窗口之后的行情与新闻。
     */
    async function hfeiCollectEvents(targetDate) {
      const out = { cn: [], us: [], world: [], breaking: [], future: [], people: [] };
      const w = hfeiWindowFromInputs();
      if (!w) return out;
      const horizon = Math.max(7, Math.min(30, Number(futureRangeDays.value) || 15));
      const topBy = (arr, mode) => (arr || [])
        .filter(e => (mode === 'future') ? hfeiFutureRelevant(e, targetDate, horizon) : hfeiInStatWindow(e, w))
        .map(e => withCnImp(resolveFutureImpact(e)))
        .sort((a, b) => (Number(b.cnImp && b.cnImp.score) || 0) - (Number(a.cnImp && a.cnImp.score) || 0))
        .slice(0, 10);
      try {
        const anchored = hfeiTargetAnchoredSeed(w);
        ['cn', 'us', 'world'].forEach(reg => {
          const pool = anchored
            .filter(e => e.region === reg)
            .map(e => inflWithBullBear(withCnImp(resolveInfluence(e))))
            .filter(e => hfeiInStatWindow(e, w))
            .sort((a, b) => (Number(b.cnImp && b.cnImp.score) || 0) - (Number(a.cnImp && a.cnImp.score) || 0));
          out[reg] = pool.slice(0, 10);
        });
      } catch (err) { /* 事件库异常不阻断报告 */ }
      // 20261125e：把「刷新数据」同一套真实新鲜事件（含晚间发布会/政策落地）并入 6 子版块，
      // 不再只喂重锚后的精选底库；按目标日窗口精确到分钟过滤，回测前天同样不穿越。
      try {
        await inflEnsureNews();
        const fresh = buildAutoInflEvents(w).filter(e => hfeiInStatWindow(e, w));
        ['cn', 'us', 'world'].forEach(reg => {
          const room = Math.max(0, 10 - out[reg].length);
          if (!room) return;
          const seen = {};
          out[reg].forEach(e => { const k = hfeiEventKey(e.title); if (k) seen[k] = 1; });
          fresh
            .filter(e => e.region === reg && !seen[hfeiEventKey(e.title)])
            .map(e => inflWithBullBear(withCnImp(resolveFutureImpact(e))))
            .filter(e => hfeiInStatWindow(e, w))
            .sort((a, b) => (Number(b.cnImp && b.cnImp.score) || 0) - (Number(a.cnImp && a.cnImp.score) || 0))
            .slice(0, room)
            .forEach(e => out[reg].push(e));
        });
      } catch (err) { /* 新鲜事件不可用时不阻断底库报告 */ }
      const b = await hfeiFetchJson('data/hot-topics/breaking-events.json');
      out.breaking = topBy((b && b.length) ? b : BREAKING_EVENTS_SEED, 'news');
      const p = await hfeiFetchJson('data/hot-topics/celebrity-news.json');
      out.people = topBy((p && p.length) ? p : CELEBRITY_EVENTS_SEED, 'news');
      const u = await hfeiFetchJson('data/hot-topics/upcoming-events.json');
      const upSrc = (u && u.length) ? u : UPCOMING_EVENTS;
      // 目标日口径：只保留目标日仍在执行或尚未发生、且落在目标日+horizon 内的日程事件。
      const upLive = upSrc.filter(e => hfeiFutureRelevant(e, targetDate, horizon));
      out.future = topBy(upLive.length ? upLive : upSrc, 'future');
      // 本次实际喂给模型的所有事件日期（去重、升序）与标题索引：用于校验模型没有引用窗口外/未提供的事件。
      const ds = {}, titleDate = {};
      ['cn', 'us', 'world', 'breaking', 'future', 'people'].forEach(k => {
        (out[k] || []).forEach(e => {
          const t = hfeiEvtStampOf(e, w);
          const d = hfeiEvtDateOf(e) || (t == null ? '' : hfeiDateISO(new Date(t)));
          if (d) ds[d] = 1;
          const key = hfeiEventKey(e && e.title);
          if (key && d && !titleDate[key]) titleDate[key] = d;
        });
      });
      out.dates = Object.keys(ds).sort();
      out.titleDate = titleDate;
      out.horizon = horizon;
      out.window = { startISO: w.startISO, endISO: w.endISO, startMs: w.startMs, endMs: w.endMs };
      return out;
    }
    /** 截至目标交易日「前一交易日收盘」的最近 3 个交易日大盘情绪；回测绝不读取目标日及其后行情 */
    async function hfeiMarketMood(targetDate) {
      const mood = { rows: [], cybRows: [], breadth: null, text: '', ok: false, cutoff: targetDate || '' };
      const cutoff = targetDate || hfeiTodayISO();
      const series = async (code, name) => {
        let bars = [];
        try { bars = await StockAPI.getKline(code, '', '', 16); } catch (e) { bars = []; }
        if (!bars || bars.length < 2) return null;
        // 20261125c：历史回测只保留目标日之前的K线，杜绝未来行情泄漏。
        const past = bars.filter(b => !b.date || b.date < cutoff);
        const tail = past.slice(-4);            // 多取一根用于算第一天量能环比
        const rows = [];
        for (let i = 1; i < tail.length; i++) {
          const b = tail[i], pv = tail[i - 1];
          if (!pv.close || !b.close) continue;
          rows.push({
            date: b.date,
            close: b.close,
            chg: (b.close / pv.close - 1) * 100,
            vol: b.volume || 0,
            volChg: (pv.volume && b.volume) ? (b.volume / pv.volume - 1) * 100 : null
          });
        }
        return { name, rows: rows.slice(-3) };
      };
      const pair = await Promise.all([series('sh000001', '上证指数'), series('sz399006', '创业板指')]);
      const sh = pair[0], cyb = pair[1];
      // 涨跌家数是实时快照：只有目标日 >= 今天才可能是当时可知的数据；回测一律留空，不编造。
      try {
        if (cutoff >= hfeiTodayISO() && typeof StockAPI._eastGet === 'function') {
          const j = await StockAPI._eastGet('https://push2.eastmoney.com/api/qt/stock/get?secid=1.000001&fields=f43,f104,f105,f106');
          const d = j && j.data;
          if (d && (d.f104 != null || d.f105 != null)) mood.breadth = { up: d.f104, down: d.f105, flat: d.f106 };
        }
      } catch (e) { /* 接口不可用则略过，不编造数字 */ }
      const lines = [];
      if (sh && sh.rows.length) {
        lines.push('上证指数（截至 ' + cutoff + ' 前一交易日）：' + sh.rows.map(r => r.date + ' ' + r.close.toFixed(2) + '点 ' + hfeiFmtPct(r.chg)
          + (r.volChg == null ? '' : '（量' + (r.volChg >= 0 ? '增' : '缩') + Math.abs(r.volChg).toFixed(0) + '%）')).join('；'));
      }
      if (cyb && cyb.rows.length) {
        lines.push('创业板指：' + cyb.rows.map(r => r.date + ' ' + r.close.toFixed(2) + '点 ' + hfeiFmtPct(r.chg)).join('；'));
      }
      if (mood.breadth) lines.push('最新涨跌家数：上涨 ' + mood.breadth.up + ' / 下跌 ' + mood.breadth.down + ' / 平盘 ' + mood.breadth.flat);
      mood.rows = (sh && sh.rows) || [];
      mood.cybRows = (cyb && cyb.rows) || [];
      mood.ok = !!(sh || cyb);
      mood.text = lines.length ? lines.join('\n') : '（行情接口暂不可用：本次未取得目标日前的 3 个交易日大盘数据）';
      return mood;
    }
    /** 单条事件的提示词行（压缩到 1 行，控制 token） */
    function hfeiEventLine(tag, e) {
      const dir = (e.cnImp && e.cnImp.dir === 'bear') ? '利空' : '利好';
      const good = [].concat(e.bullConcepts || [], e.bullIndustries || []).filter(Boolean).slice(0, 3).join('/');
      const bad = [].concat(e.bearConcepts || [], e.bearIndustries || []).filter(Boolean).slice(0, 3).join('/');
      return '[' + tag + '] ' + (hfeiEvtDateOf(e) || '') + ' ' + String(e.title || '').slice(0, 60)
        + '｜概念:' + (e.conceptName || '—') + '｜对中' + ((e.cnImp && e.cnImp.score) || '—') + '分(' + dir + ')'
        + (good ? '｜利好:' + good : '') + (bad ? '｜利空:' + bad : '');
    }
    /** 今天的 YYYY-MM-DD */
    function hfeiTodayISO() { return hfeiDateISO(new Date()); }
    /** 收盘后的判定：非交易日算「已收盘之外的日期」，交易日 15:00 后算已收盘 */
    function hfeiAfterClose(dateISO, now) {
      const n = now ? new Date(now.getTime()) : new Date();
      const today = hfeiDateISO(n);
      if (dateISO < today) return true;
      if (dateISO > today) return false;
      const mins = n.getHours() * 60 + n.getMinutes();
      return !hfeiIsTradingDay(n) ? true : mins >= 15 * 60;
    }
    /** 代码转腾讯/东财通用前缀（sh600519 / sz000001 / bj8xxxxx） */
    function hfeiFCode(code) {
      const c = String(code || '').replace(/\D/g, '');
      if (!/^\d{6}$/.test(c)) return '';
      return (StockAPI.inferPrefix ? StockAPI.inferPrefix(c) : c);
    }
    /** 取某个日期（或之前最近一个交易日）的收盘价，用于「距今涨幅」的基准 */
    async function hfeiBaseClose(fc, dateISO) {
      if (!fc || !dateISO) return null;
      try {
        const v = await StockAPI.getHistoryClose(fc, dateISO);
        return (v == null || isNaN(v)) ? null : Number(v);
      } catch (e) { return null; }
    }
    /** 某只股票在指定交易日的涨跌幅（%）：当日/未来日 = 实时；历史日 = 日K 收盘对前收 */
    async function hfeiDayChgOf(fc, dateISO, quote, todayISO) {
      if (!fc) return null;
      const t = todayISO || hfeiTodayISO();
      if (!dateISO || dateISO >= t) {
        return (quote && quote.changePercent != null && !isNaN(quote.changePercent))
          ? Number(quote.changePercent) : null;
      }
      try {
        const bars = await StockAPI.getKline(fc, '', '', 60);
        if (!bars || bars.length < 2) return null;
        let idx = -1;
        for (let i = 0; i < bars.length; i++) { if (bars[i].date === dateISO) { idx = i; break; } }
        if (idx < 0) {          // 目标日非交易日（或数据未含当日）：取其后最近的交易日
          for (let i = 0; i < bars.length; i++) { if (bars[i].date > dateISO) { idx = i; break; } }
        }
        if (idx <= 0) return null;
        const c = bars[idx].close, p = bars[idx - 1].close;
        if (!c || !p) return null;
        return (c / p - 1) * 100;
      } catch (e) { return null; }
    }
    /**
     * 刷新报告里 10 只标的的行情三件套：最近价 / 当日涨幅 / 距今涨幅
     *  - 当日涨幅：目标交易日当天的涨跌幅（目标日为今天=实时；历史报告=当日K线）
     *  - 距今涨幅：最新价 ÷ 新闻日收盘 − 1（即新闻发生以来到现在累计涨跌）
     * 任一环节取不到就留空，不编数字。
     */
    async function hfeiRefreshPicks(rec) {
      if (!rec || !rec.ai || !Array.isArray(rec.ai.picks) || !rec.ai.picks.length) return false;
      const picks = rec.ai.picks;
      const todayISO = hfeiTodayISO();
      const fcs = picks.map(p => hfeiFCode(p.code));
      let q = null;
      try {
        const uniq = Array.from(new Set(fcs.filter(Boolean)));
        if (uniq.length) q = await StockAPI.getQuotes(uniq);
      } catch (e) { q = null; }
      let okAny = false;
      for (let i = 0; i < picks.length; i++) {
        const p = picks[i], fc = fcs[i];
        const v = (q && fc) ? q[fc] : null;
        const prev = p.live || {};
        const price = (v && v.price != null) ? Number(v.price)
          : (prev.price != null ? prev.price : ((p.quote && p.quote.price != null) ? Number(p.quote.price) : null));
        const quote = { price: price, changePercent: (v && v.changePercent != null) ? Number(v.changePercent) : null };
        const dayChg = await hfeiDayChgOf(fc, rec.targetDate, quote, todayISO);
        const base = p.newsDate ? await hfeiBaseClose(fc, p.newsDate) : null;
        p.live = {
          at: Date.now(),
          price: (price == null || isNaN(price)) ? null : price,
          dayChg: (dayChg == null || isNaN(dayChg)) ? null : Number(dayChg.toFixed(2)),
          dayDate: rec.targetDate,
          baseClose: base,
          sincePct: (base && price) ? Number(((price / base - 1) * 100).toFixed(2)) : null,
          quoteChg: quote.changePercent
        };
        if (v && v.price != null) { p.quote = { price: v.price, changePercent: v.changePercent }; okAny = true; }
      }
      rec.picksAt = Date.now();
      return okAny;
    }
    /** ===== 20261126a：概念 → 真实成分股 → 当日涨幅最优标的 =====
     *  用户口径：后面的股票必须是前面概念里性价比最好的股票，不能跨概念塞无关行业股。
     *  只用公开板块成分股接口，取不到就留空，绝不编造。 */
    const _hfeiConceptPoolCache = {};
    function hfeiRankConceptStocks(list, n) {
      const take = n || 3;
      return (Array.isArray(list) ? list : [])
        .filter(s => s && /^\d{6}$/.test(String(s.code || '')) && !/ST|退市|\*/.test(String(s.name || ''))
          && s.chg != null && !isNaN(Number(s.chg)))
        .map(s => ({ code: String(s.code), name: String(s.name || ''), chg: Number(s.chg),
                     price: (s.price == null || isNaN(Number(s.price))) ? null : Number(s.price) }))
        .slice().sort((a, b) => (b.chg - a.chg) || ((a.price == null ? 1e9 : a.price) - (b.price == null ? 1e9 : b.price)))
        .slice(0, take);
    }
    /** ===== 20261126b：盘前（目标日 9:25 前）无穿越选股排序 =====
     *  硬约束：禁止使用目标日开盘后的任何数据（当日涨幅 / 当日资金流 / 当日K线）。
     *  只用两类信息：
     *    ① 个股过去信息：截止目标日前一日的日K（近20日强弱、近5日量能、波动）与市值；
     *    ② 窗口新闻大环境：上一交易日 15:00 → 目标日 9:25 内的事件文本对个股 / 概念的直接命中。
     *  返回结构与 hfeiRankConceptStocks 对齐，额外带 why（入选逻辑）与 preScore。
     */
    async function hfeiPreopenRankConceptStocks(list, ctx, n) {
      const take = n || 3;
      const o = ctx || {};
      const target = String(o.targetDate || hfeiTodayISO());
      const newsText = (Array.isArray(o.newsTexts) ? o.newsTexts : []).map(x => String(x || '')).join(' ');
      const concept = String(o.concept || '');
      const prevISO = (function () {
        const d = new Date(target + 'T12:00:00');
        if (isNaN(d.getTime())) return target;
        d.setDate(d.getDate() - 1);
        return hfeiDateISO(d);
      })();
      const base = (Array.isArray(list) ? list : [])
        .filter(s => s && /^\d{6}$/.test(String(s.code || '')) && !/ST|退市|\*/.test(String(s.name || '')))
        .map(s => ({
          code: String(s.code), name: String(s.name || ''),
          price: (s.price == null || isNaN(Number(s.price))) ? null : Number(s.price),
          marketCap: (s.marketCap == null || isNaN(Number(s.marketCap))) ? null : Number(s.marketCap)
        }));
      const coreWord = function (name) {
        return String(name || '').replace(/(股份|科技|集团|电子|医药|有限|控股|发展|实业|国际)/g, '').slice(0, 2);
      };
      // 静态预筛：市值适中 + 新闻直接命中，最多 12 只进入历史K线精算（避免全量拉K线限流）
      const staticScore = function (s) {
        let v = 0;
        const yi = s.marketCap ? s.marketCap / 1e8 : 0;
        if (yi >= 100 && yi <= 800) v += 12;
        else if (yi > 800 && yi <= 2000) v += 6;
        else if (yi > 2000) v -= 8;
        else if (yi >= 30 && yi < 100) v += 6;
        else if (yi > 0) v -= 4;
        if (s.name && newsText.indexOf(s.name) >= 0) v += 18;
        else { const cw = coreWord(s.name); if (cw && newsText.indexOf(cw) >= 0) v += 12; }
        return v;
      };
      const candidates = base.slice().sort((a, b) => staticScore(b) - staticScore(a)).slice(0, 12);
      const scored = await Promise.all(candidates.map(async function (s) {
        const why = [];
        let score = staticScore(s);
        const yi = s.marketCap ? s.marketCap / 1e8 : 0;
        if (yi >= 100 && yi <= 800) why.push('市值' + yi.toFixed(0) + '亿适中');
        else if (yi > 800 && yi <= 2000) why.push('市值偏大弹性降权');
        else if (yi > 2000) why.push('超大市值弹性钝化（降权）');
        else if (yi > 0 && yi < 100) why.push('中小市值弹性好');
        if (s.name && newsText.indexOf(s.name) >= 0) why.push('窗口新闻点名' + s.name);
        else { const cw = coreWord(s.name); if (cw && newsText.indexOf(cw) >= 0) why.push('窗口新闻直接涉及'); }
        if (concept && newsText.indexOf(concept) >= 0) { score += 5; why.push('窗口新闻强化' + concept + '大环境'); }
        let bars = [];
        try { bars = await StockAPI.getKline(hfeiFCode(s.code), '', prevISO, 32) || []; } catch (e) { bars = []; }
        // 二次防穿越：任何日期 >= 目标日的K线一律不用
        const hist = bars.filter(b => String(b.date || '') < target);
        if (hist.length >= 6) {
          const tail = hist.slice(-21);
          const f = Number(tail[0].close), l = Number(tail[tail.length - 1].close);
          const ret20 = (f && l) ? (l / f - 1) * 100 : 0;
          score += Math.max(-10, Math.min(15, ret20 / 2));
          why.push('近20日' + (ret20 >= 0 ? '强势+' : '累计') + ret20.toFixed(1) + '%（历史）');
          const vols = tail.map(b => Number(b.volume) || 0);
          const v20 = vols.reduce((a, b) => a + b, 0) / (vols.length || 1);
          const v5 = vols.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, vols.length);
          const vr = v20 ? v5 / v20 : 1;
          if (vr >= 1.05 && vr <= 2.2) { score += 8; why.push('近5日温和放量（历史）'); }
          else if (vr > 2.2) { score += 2; why.push('近5日放量偏猛（历史）'); }
          else if (vr < 0.8) { score -= 4; why.push('近5日缩量（历史）'); }
          let worst = 0;
          for (let i = 1; i < tail.length; i++) {
            const pc = Number(tail[i - 1].close), cc = Number(tail[i].close);
            if (pc && cc) worst = Math.min(worst, (cc / pc - 1) * 100);
          }
          if (worst < -9) { score -= 4; why.push('历史波动偏大'); }
        } else {
          why.push('历史K线不足，按市值/新闻确定性优选');
        }
        return Object.assign({}, s, { preScore: score, why: why.join('、') || '概念成分股，历史与新闻综合居前' });
      }));
      scored.sort((a, b) => (b.preScore - a.preScore) || ((a.price == null ? 1e9 : a.price) - (b.price == null ? 1e9 : b.price)));
      return scored.slice(0, take).map((s, i) => Object.assign({}, s, { rankInConcept: i + 1 }));
    }
    function hfeiConceptScore(a, b) {
      const na = String(a || '').replace(/[\s（）()·、/]/g, ''), nb = String(b || '').replace(/[\s（）()·、/]/g, '');
      if (!na || !nb) return 0;
      if (na === nb) return 100;
      if (na.indexOf(nb) >= 0 || nb.indexOf(na) >= 0) return 70;
      return 0;
    }
    async function hfeiConceptCandidates(concept) {
      const key = String(concept || '').trim();
      if (!key) return { name: '', bk: '', list: [] };
      const cached = _hfeiConceptPoolCache[key];
      if (cached && (Date.now() - cached.at) < 10 * 60 * 1000) return cached;
      let cands = [];
      try { cands = await StockAPI.searchSectors(key) || []; } catch (e) { cands = []; }
      const rank = (s) => (String(s.name || '') === key ? 0 : 1) * 10 + (s.type === '概念' ? 0 : 1);
      cands = cands.slice().sort((a, b) => rank(a) - rank(b));
      let out = { name: '', bk: '', list: [], at: Date.now() };
      for (const c of cands.slice(0, 3)) {
        try {
          const ss = await StockAPI.getSectorStocks(c.bk, c.name) || [];
          const list = ss.map(s => ({
            code: String(s.code || '').replace(/^(sh|sz|bj)/i, '').replace(/\D/g, '').slice(0, 6),
            name: String(s.name || ''),
            chg: (s.changePercent == null || isNaN(Number(s.changePercent))) ? null : Number(Number(s.changePercent).toFixed(2)),
            price: (s.price == null || isNaN(Number(s.price))) ? null : Number(s.price),
            // 20261126b：市值属于「个股过去信息」，盘前可用；当日涨幅 chg 只供复盘，盘前禁用
            marketCap: (s.marketCap == null || isNaN(Number(s.marketCap))) ? null : Number(s.marketCap)
          })).filter(s => /^\d{6}$/.test(s.code) && s.name);
          if (list.length) { out = { name: c.name, bk: c.bk, list: list, at: Date.now() }; break; }
        } catch (e) { /* 换下一个候选板块 */ }
      }
      _hfeiConceptPoolCache[key] = out;
      return out;
    }
    /**
     * 20261123b / 20261126a：校验大模型给的 9 只核心标的（3 核心概念 × 每概念 3 只）。
     * 代码格式 + 新闻日期 + 概念归属；20261126a 起增加**真实成分股校验与概念内优选**：
     * 每只股票必须出现在对应概念的成分股里，且优先取当日涨幅最高、价格适中的 3 只；
     * AI 给出的跨概念幻觉股（如「新能源车」里塞银行股）会被确定性替换。
     */
    async function hfeiVerifyPicks(list, ctx) {
      const c = ctx || {};
      // 20261126b：盘前模式只用「个股过去信息 + 窗口新闻大环境」，严禁目标日开盘后数据；
      //   复盘 / 迭代新表保持原口径（按目标日真实涨幅硬对齐）。
      const preopen = c.mode === 'preopen';
      const okDates = c.dates || [];
      const dateSet = {};
      okDates.forEach(d => { if (d) dateSet[d] = 1; });
      const fallbackDate = c.fallbackDate || okDates[okDates.length - 1] || '';
      const allowed = (Array.isArray(c.concepts) ? c.concepts : []).filter(Boolean).slice(0, 3);
      // 20261126a：先取 3 个概念的真实成分股池（并行），用于校验/替换模型给的股票。
      const pools = {};
      if (allowed.length) {
        const arr = await Promise.all(allowed.map(k => hfeiConceptCandidates(k)));
        allowed.forEach((k, i) => { pools[k] = arr[i]; });
      }
      const byConcept = {};
      allowed.forEach(k => { byConcept[k] = []; });
      for (const p of (list || []).slice(0, 15)) {
        const raw = String((p && p.concept) || '').trim();
        let k = allowed.indexOf(raw) >= 0 ? raw : '';
        if (!k && allowed.length) {
          let best = -1, score = 0;
          allowed.forEach((a, i) => { const sc = hfeiConceptScore(raw, a); if (sc > score) { score = sc; best = i; } });
          if (best >= 0) k = allowed[best];
        }
        if (!k) k = raw || (allowed[0] || '');
        if (!byConcept[k]) byConcept[k] = [];
        if (byConcept[k].length < 3) byConcept[k].push(p);
      }
      const normDate = function (p) {
        const nd = String((p && (p.newsDate || p.date)) || '');
        const nm = /^(\d{4})-(\d{2})-(\d{2})/.exec(nd);
        return (nm && dateSet[nm[1] + '-' + nm[2] + '-' + nm[3]]) ? (nm[1] + '-' + nm[2] + '-' + nm[3]) : fallbackDate;
      };
      const out = [];
      const used = {};
      for (const k of allowed) {
        const pool = pools[k] || { name: '', bk: '', list: [] };
        const preCtx = {
          targetDate: c.targetDate || fallbackDate,
          newsTexts: c.newsTexts || [],
          concept: k
        };
        // 盘前：历史量价 + 窗口新闻；复盘：目标日真实涨幅 —— 两条路径严格隔离
        const top = preopen
          ? await hfeiPreopenRankConceptStocks(pool.list, preCtx, 6)
          : hfeiRankConceptStocks(pool.list, 6);
        const chosen = [];
        for (const p of (byConcept[k] || [])) {
          let item = {
            code: String((p && p.code) || '').replace(/\D/g, '').slice(0, 6),
            name: String((p && p.name) || ''),
            sector: String((p && p.sector) || ''),
            concept: k,
            core: Math.max(1, Math.min(5, Math.round(Number(p && p.core) || 3))),
            side: 'bull',
            reason: preopen ? '' : String((p && p.reason) || ''),
            newsDate: normDate(p), quote: null, live: null, verified: false
          };
          if (!/^\d{6}$/.test(item.code) && item.name) {
            try {
              const r = await StockAPI.searchStocks(item.name);
              if (r && r.length) item.code = String(r[0].code || '').replace(/\D/g, '').slice(0, 6);
            } catch (e) { /* 保持原样 */ }
          }
          if (!item.name && /^\d{6}$/.test(item.code)) item.name = item.code;
          const idx = top.findIndex(x => x.code === item.code || (item.name && x.name === item.name));
          if (idx >= 0) {
            item.code = top[idx].code; item.name = top[idx].name;
            item.sector = pool.name || k;
            item.core = Math.max(2, 5 - Math.floor(idx / 2));
            item.rankInConcept = idx + 1;
            item.verified = true;
            item.quote = preopen ? { price: top[idx].price } : { price: top[idx].price, changePercent: top[idx].chg };
            if (preopen) item.reason = top[idx].why || (k + '概念历史量价与窗口新闻综合居前');
            else if (!item.reason) item.reason = k + '概念内当日涨幅第' + (idx + 1) + '名，性价比最优';
          } else if (top.length) {
            continue;   // 跨概念幻觉股（如新能源车里塞银行股）：直接丢弃，用成分股前排补
          }
          if (used[item.code]) continue;
          if (preopen && !item.reason) item.reason = k + '概念候选（成分股接口暂不可用，未校验）';
          used[item.code] = 1;
          chosen.push(item);
        }
        // 概念内前 3 名兜底/补足：保证每概念恰好 3 只且都是该概念当日最强
        for (let i = 0; i < top.length && chosen.length < 3; i++) {
          const s = top[i];
          if (used[s.code]) continue;
          used[s.code] = 1;
          chosen.push({
            code: s.code, name: s.name, sector: pool.name || k, concept: k,
            core: Math.max(2, 5 - chosen.length), side: 'bull',
            reason: preopen ? (s.why || (k + '概念历史量价与窗口新闻综合居前')) : (k + '成分股当日涨幅第' + (i + 1) + '名，性价比最优'),
            newsDate: fallbackDate,
            quote: preopen ? { price: s.price } : { price: s.price, changePercent: s.chg },
            live: null, verified: true, rankInConcept: i + 1
          });
        }
        // 盘前必须按「历史+新闻」评分顺序输出，不能被 AI 给出的人力顺序覆盖
        if (preopen) chosen.sort((a, b) => (a.rankInConcept || 99) - (b.rankInConcept || 99));
        out.push(...chosen.slice(0, 3));
      }
      return out.slice(0, 9);
    }
    /**
     * 生成报告（silent=true 时不弹「请先配置 AI」的跳转，用于盘前自动触发）
     * 流程：汇总事件 → 取大盘情绪 → 大模型 → 解析 JSON → 校验标的股 → 落盘
     */
    async function generateHefeiReport(silent) {
      if (hfeiLoading.value) return;
      hfeiPanelOpen.value = true;
      if (!aiConfigured.value) {
        hfeiError.value = '未配置 AI 接口：请在「偏好设置 → AI 解读」填入 API 地址、密钥与模型后重试';
        if (!silent) { showToast('请先在「偏好设置 → AI 解读」配置 AI 接口', 'info'); showPrefs.value = true; }
        return;
      }
      const win = hfeiWindowFromInputs();
      if (!win) {
        hfeiError.value = '时间段无效：开始时间需早于结束时间';
        if (!silent) showToast('时间段无效：开始时间需早于结束时间', 'error');
        return;
      }
      hfeiLoading.value = true;
      hfeiError.value = '';
      hfeiStep.value = '① 汇总 6 个子版块的事件（严格按目标日统计窗口）…';
      try {
        const targetDate = hfeiTargetTradingDay();
        const ev = await hfeiCollectEvents(targetDate);
        hfeiStep.value = '② 读取目标日前最近 3 个交易日的大盘情绪…';
        const mood = await hfeiMarketMood(targetDate);
        hfeiStep.value = '③ 大模型研判中（通常 30~90 秒）…';
        const model = D.settings.aiModel || 'AI';
        const blocks = [
          ['影响力·中国', ev.cn], ['影响力·美国', ev.us], ['影响力·全世界', ev.world],
          ['未来·突发', ev.breaking], ['未来·未来', ev.future], ['未来·人物', ev.people]
        ];
        // 按策略权重降序喂料：权重高的子版块排在前面（模型对前置信息更敏感），
        // 每个块标题都标出权重，便于模型按迭代后的口径分配注意力。
        const stratW = hfeiStrategy().weights || {};
        blocks.sort((a, b) => (Number(stratW[hfeiBlockKeyOf(a[0])] || 1) - Number(stratW[hfeiBlockKeyOf(b[0])] || 1)));
        blocks.reverse();
        const evText = blocks.map(function (pair) {
          const list = pair[1];
          const wv = Number(stratW[hfeiBlockKeyOf(pair[0])] || 1).toFixed(2);
          const scope = pair[0] === '未来·未来' ? '｜仅此块可超窗口（目标日起 ' + (ev.horizon || 15) + ' 日内）' : '｜严格窗口内';
          return '【' + pair[0] + '｜权重' + wv + scope + '】共 ' + list.length + ' 条\n'
            + (list.length ? list.map(e => hfeiEventLine(pair[0], e)).join('\n') : '（该时间段内暂无）');
        }).join('\n\n');
        const sys = '你是 A 股盘前策略分析师，擅长把全球新闻事件映射到 A 股板块与个股。'
          + '你只能基于用户给出的事件清单与大盘数据推理：不得编造清单里没有的消息，不得虚构股票代码，不确定的宁可不写。'
          + '【数据时间硬约束】影响力·中国/美国/全世界、未来·突发、未来·人物的每条新闻都必须落在【统计时间段】内；'
          + '只有「未来·未来」允许引用超出统计窗口、但在目标日起 ' + (ev.horizon || 15) + ' 日内仍在执行或尚未发生的事件（用于预防止损）。'
          + '不得引用上面清单以外的任何事件/日期，大盘数据也只截至目标交易日前一交易日收盘。'
          + '输出必须是严格的 JSON 对象（不要 markdown 代码块、不要任何多余文字），结构如下：\n'
          + '{"mood":{"label":"强势/偏强/中性/偏弱/弱势","score":0-100,"comment":"对最近3个交易日大盘情绪的2-3句研判"},'
          + '"dominant":{"source":"主导市场总情绪的新闻事件（从事件清单里选那一条具体事件，写事件简称，15字内）","block":"该事件所属子版块（影响力·中国/影响力·美国/影响力·全世界/未来·突发/未来·未来/未来·人物）","why":"为什么这条事件主导市场总情绪、并决定次日A股定价，60字内","weight":1-5},'
          + '"topEvents":[{"source":"6个子版块之一","title":"事件标题","score":0-100,"dir":"bull或bear","why":"对中国行业/概念的具体影响，40字内"}],'
          + '"bullSectors":[{"name":"板块名","level":1-5,"why":"利好逻辑，30字内"}],'
          + '"bearSectors":[{"name":"板块名","level":1-5,"why":"利空逻辑，30字内"}],'
          + '"picks":[{"code":"6位A股代码","name":"股票简称","concept":"所属核心概念（必须取自actionConcepts）","core":1-5,"sector":"所属板块","side":"bull","newsDate":"驱动该股的那条事件的日期 YYYY-MM-DD","reason":"为何是该概念最核心标的，30字内"}],'
          + '"impact":{"days":1-30,"from":"YYYY-MM-DD","to":"YYYY-MM-DD"},'
          + '"actionConcepts":["概念板块1","概念板块2","概念板块3"],'
          + '"summary":"对即将开盘交易日的整体研判，150-250字","risk":"风险提示，60字内"}\n'
          + '硬性要求：'
          + '① 先判定「主导市场总情绪的新闻事件」：从事件清单里选出最能改变次日 A 股整体风险偏好/资金定价的那一条具体新闻，把事件简称写进 dominant.source，其所属子版块写进 dominant.block；不得只写「影响力·中国」这类版块名，也不得编造清单外的事件；'
          + '判断依据是「哪条线索会真正改变资金对板块的定价」——政策/产业订单/龙头业绩改变基本面 > 海外情绪扰动 > 日程预期；'
          + '有历史迭代经验的，经验条款优先于你的直觉；'
          + '② topEvents 3-6 条，其中至少 2 条必须与 dominant.source 是同一事件或同一条主线，且必须覆盖「对中国影响最大」的事件（对中分越高越优先），dir 为该事件主导方向；'
          + '③ bullSectors 3-6 个、bearSectors 2-5 个，用 A 股常用板块名（如 半导体设备、光模块、稀土永磁、光伏、军工、券商、创新药、白酒、电力、机器人、算力租赁、消费电子）；'
          + '④ picks 必须正好 9 只、且全部 side=bull（聚焦利好上涨方向）：严格按 actionConcepts 的 3 个核心概念分组，每个概念恰好 3 只**该概念真实成分股中，依据历史量价与窗口新闻大环境判断性价比最优**的股票；concept 字段原样填对应概念名，core 填 1-5 的核心度；'
          + '⛔ 时间纪律（最高优先级，违反即无效）：这是目标交易日 9:25 开盘前的预测，严禁使用任何目标日开盘后的数据——当日涨幅、当日资金流、当日涨停、当日K线、实时行情一律不得作为判断依据；你只能依据个股「过去的历史量价」与「上一交易日15:00→目标日9:25 窗口内的新闻大环境」选股；reason 里不得出现「当日涨幅/今日涨停/今日资金流入」等表述；'
          + '🔴 硬性反幻觉：股票必须真实属于它标注的概念（如「新能源车」只能选新能源车成分股，绝不能塞银行/地产/券商股）；系统会自动用概念成分股榜校验并替换不匹配的标的；'
          + '「最核心」判定标准（务必据此筛选，这是命中率的关键）：a.概念纯度——主营业务真实属于该概念且有营收/产品/订单支撑，坚决排除仅蹭概念、名称联想、互动平台随口宣称的公司；b.龙头地位——该概念内市值/市占率/技术/客户处于前列，是资金公认的辨识度标的（行业龙头、细分冠军、机构重仓优先），排除边缘跟风股；c.事件直接性——直接受益于 dominant 主导事件（供货关系、在手订单、产能投放、政策直接点名），优于仅靠情绪间接受益；d.弹性与流动性——历史上成交活跃、股性未被充分透支、流通市值适中，排除超大市值钝化权重（如茅台、中信证券、民生银行这类难以快速大涨的巨无霸）与主业和概念明显不符者；'
          + 'reason 必须写清「它在该概念里最核心的具体依据」（订单/份额/技术/供货/产能），不得写泛泛的行业受益套话；'
          + '⑤ code 必须是真实的 6 位 A 股代码（沪市 60/68 开头、深市 00/30 开头、北交所 8 开头），名称与代码必须对应，写不准就换一只；'
          + 'newsDate 必须取自上面事件清单里出现过的日期，不许自己编日期；'
          + '⑥ 只讲方向与逻辑，不承诺收益、不写目标价；'
          + '⑦ impact 为本轮主导事件的预计影响：days 填 1-30 的整数；from 填影响起始日（目标交易日或其前的事件日，YYYY-MM-DD）；to 填影响结束日（= from + (days-1) 个自然日，YYYY-MM-DD）；'
          + 'actionConcepts 必须正好 3 个 A 股概念板块名（字符串数组），是当前事件下最值得操作的方向，3 个不得重复，须能从上面事件与 bullSectors 逻辑中推出。';
        const user = '【目标交易日】' + targetDate + '（即将开盘的交易日）\n'
          + '【统计时间段】' + (hfeiWinText.value || (hfeiWinStart.value + ' ~ ' + hfeiWinEnd.value))
          + '（盘前口径：上一交易日 15:00 收盘 → 目标交易日 9:25 开盘；普通新闻严格仅据此区间，未来日程例外）\n'
          + hfeiStrategyPrompt() + '\n\n'
          + '【最近 3 个交易日大盘情绪（截至 ' + targetDate + ' 前一交易日收盘，未使用目标日及之后的行情）】\n' + mood.text + '\n\n'
          + '【6 个子版块事件（普通事件严格在统计窗口内；仅「未来·未来」可超窗口，按对中影响度降序，最多每块 10 条）】\n' + evText + '\n\n'
          + '请综合上面的事件与大盘情绪，先判定「主导市场总情绪的新闻事件」，再给出对 ' + targetDate + ' 开盘的板块预测，严格按要求输出 JSON。';
        const res = await callOpenAICompat(
          [{ role: 'system', content: sys }, { role: 'user', content: user }],
          { maxTokens: 4000, timeoutMs: 180000 }
        );
        if (!res.ok) throw new Error(res.error || 'AI 调用失败');
        let j = null;
        const mm = String(res.content || '').match(/\{[\s\S]*\}/);
        if (mm) { try { j = JSON.parse(mm[0]); } catch (e) { j = null; } }
        if (!j) throw new Error('AI 返回内容无法解析为 JSON（可点「生成盘前报告」重试）：' + String(res.content || '').slice(0, 100));
        hfeiStep.value = '④ 校验 9 只核心标的（3 概念 × 3 股）…';
        const arrOf = (a) => Array.isArray(a) ? a : [];
        const clamp100 = (x) => Math.max(0, Math.min(100, Math.round(Number(x) || 0)));
        const section = (a, max) => arrOf(a).slice(0, max).map(x => ({
          name: String((x && x.name) || ''),
          level: Math.max(1, Math.min(5, Math.round(Number(x && x.level) || 3))),
          why: String((x && x.why) || '')
        })).filter(x => x.name);
        // 20261123b：先归一化 3 个核心概念，再据此约束标的股分组
        const actConcepts = (function () {
          const raw = arrOf(j.actionConcepts);
          const out = [];
          for (let i = 0; i < raw.length && out.length < 3; i++) {
            const x = raw[i];
            const s = String((x && x.name) || (typeof x === 'string' ? x : '') || '').trim();
            if (s && out.indexOf(s) < 0) out.push(s);
          }
          return out;
        })();
        // 20261125c：AI 的 topEvents 只能来自本次实际喂给它的事件（标题归一匹配，或日期在事件日期清单内）。
        const allowedDates = {};
        (ev.dates || []).forEach(d => { if (d) allowedDates[d] = 1; });
        const titleDate = ev.titleDate || {};
        const topEvents = arrOf(j.topEvents).slice(0, 8).map(x => {
          const dm = /^(\d{4}-\d{2}-\d{2})/.exec(String((x && (x.newsDate || x.date)) || ''));
          const key = hfeiEventKey(x && x.title);
          const matched = titleDate[key] || '';
          const date = (dm ? dm[1] : '') || matched;
          return {
            source: String((x && x.source) || ''),
            title: String((x && x.title) || ''),
            score: clamp100(x && x.score),
            dir: (x && x.dir === 'bear') ? 'bear' : 'bull',
            why: String((x && x.why) || ''),
            date: date
          };
        }).filter(x => x.title && ((x.date && allowedDates[x.date]) || titleDate[hfeiEventKey(x.title)]));
        // 20261126b：盘前选股的新闻依据 = 本次真正喂给模型的窗口内事件文本
        const pickNewsTexts = (function () {
          const arr = [];
          ['cn', 'us', 'world', 'breaking', 'future', 'people'].forEach(function (key) {
            (ev[key] || []).forEach(function (e) {
              if (e && e.title) arr.push(String(e.title));
              if (e && e.summary) arr.push(String(e.summary));
            });
          });
          (topEvents || []).forEach(function (t) { if (t && t.title) arr.push(String(t.title)); });
          return arr;
        })();
        const picks = await hfeiVerifyPicks(arrOf(j.picks), {
          mode: 'preopen',
          targetDate: targetDate,
          newsTexts: pickNewsTexts,
          dates: ev.dates || [],
          concepts: actConcepts,
          fallbackDate: (ev.dates && ev.dates.length ? ev.dates[ev.dates.length - 1] : '') || targetDate
        });
        const domTag = String((j.dominant && j.dominant.source) || '');
        // 20261125f：dominant.source 现在是「新闻事件简称」，权重键取模型给的所属子版块，
        //   缺失时回退到事件简称/首条 topEvents 的版块，避免权重匹配失效。
        const domBlock = String((j.dominant && j.dominant.block) || domTag
          || ((topEvents[0] && topEvents[0].source) || ''));
        const domKey = hfeiBlockKeyOf(domBlock) || hfeiBlockKeyOf(domTag)
          || hfeiBlockKeyOf((topEvents[0] && topEvents[0].source) || '');
        const rec = {
          id: 'hf_' + Date.now(),
          targetDate: targetDate,
          generatedAt: Date.now(),
          generatedAtText: new Date().toLocaleString('zh-CN', { hour12: false }),
          windowStart: hfeiWinStart.value,
          windowEnd: hfeiWinEnd.value,
          windowText: hfeiWinText.value,
          windowRule: '普通新闻严格落在统计窗口内；仅「未来·未来」允许目标日起 ' + (ev.horizon || 15) + ' 日内事件（预防止损）；大盘数据截至目标日前一交易日',
          model: model,
          strategyVersion: hfeiStrategy().version,
          market: { text: mood.text, rows: mood.rows, cybRows: mood.cybRows, breadth: mood.breadth },
          events: {
            cn: ev.cn.length, us: ev.us.length, world: ev.world.length,
            breaking: ev.breaking.length, future: ev.future.length, people: ev.people.length
          },
          ai: {
            mood: {
              label: String((j.mood && j.mood.label) || '中性'),
              score: clamp100(j.mood && j.mood.score),
              comment: String((j.mood && j.mood.comment) || '')
            },
            dominant: {
              source: domTag,
              why: String((j.dominant && j.dominant.why) || ''),
              weight: Math.max(1, Math.min(5, Math.round(Number(j.dominant && j.dominant.weight) || 3))),
              key: domKey,
              block: domBlock
            },
            topEvents: topEvents,
            bullSectors: section(j.bullSectors, 8),
            bearSectors: section(j.bearSectors, 8),
            // 20261123a：主导事件预计影响 + 建议操作的三个概念板块（旧报告无此字段时不影响渲染）
            impact: (function () {
              const im = (j && j.impact) || {};
              let days = Math.round(Number(im.days) || 0);
              if (!(days >= 1 && days <= 30)) days = 3;
              const normDate = function (v) {
                const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
                return m ? m[1] + '-' + m[2] + '-' + m[3] : '';
              };
              const fromRaw = normDate(im.from);
              const from = (fromRaw && (allowedDates[fromRaw] || fromRaw === targetDate)) ? fromRaw : targetDate;
              let to = normDate(im.to);
              if (!to) {
                const d = new Date(from + 'T00:00:00');
                if (!isNaN(d.getTime())) {
                  d.setDate(d.getDate() + days - 1);
                  to = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
                }
              }
              return { days: days, from: from, to: to };
            })(),
            actionConcepts: actConcepts,
            picks: picks,
            summary: String(j.summary || ''),
            risk: String(j.risk || '')
          }
        };
        hfeiStep.value = '⑤ 取标的股实时价与新闻日基准价…';
        try { await hfeiRefreshPicks(rec); } catch (e) { /* 行情缺失不影响报告 */ }
        hfeiAll()[targetDate] = rec;
        const keys = Object.keys(hfeiAll()).sort();
        while (keys.length > 20) { delete hfeiAll()[keys.shift()]; }
        try { Store.saveNow(); } catch (e) { /* ignore */ }
        hfeiReport.value = rec;
        hfeiLoadReview(rec);
        hfeiStep.value = '';
        showToast('合肥模式报告已生成：目标交易日 ' + targetDate, 'success');
      } catch (e) {
        hfeiError.value = '生成失败：' + ((e && e.message) ? e.message : e);
        if (!silent) showToast(hfeiError.value, 'error');
      } finally {
        hfeiLoading.value = false;
      }
    }
    /** 盘前自动生成：交易日 07:30~09:30 打开用户页时，若当日盘前报告还没生成就自动跑一次 */
    function hfeiMaybeAutoGenerate() {
      try {
        if (hfeiLoading.value || !aiConfigured.value) return;
        if (!hfeiInPreOpen()) return;
        const t = hfeiTargetTradingDay();
        const old = hfeiReportOf(t);
        if (old) { if (!hfeiReport.value) hfeiReport.value = old; return; }
        generateHefeiReport(true);
      } catch (e) { /* 自动触发失败不影响页面 */ }
    }
    // 页面长时间挂着时也能在盘前自动完成：每 10 分钟自查一次（只在交易日 07:30~09:30 且当日报告缺失时才真正发起）
    try { setInterval(hfeiMaybeAutoGenerate, 10 * 60 * 1000); } catch (e) { /* ignore */ }

    // ================= 收盘复盘：预测的利好/利空板块 vs 当日实际涨幅 =================
    // 复盘按「目标交易日」存 D.hfeiReviews，历史报告可回看；复盘产出的经验条款回灌策略版本，
    // 「一键迭代」即把复盘结果转成权重调整 + 提示词条款。
    const hfeiReview = ref(null);
    const hfeiReviewing = ref(false);
    const hfeiReviewStep = ref('');
    const hfeiIterating = ref(false);
    const hfeiIterateStep = ref('');
    function hfeiReviewAll() {
      if (!D.hfeiReviews || typeof D.hfeiReviews !== 'object') D.hfeiReviews = {};
      return D.hfeiReviews;
    }
    function hfeiReviewOf(d) { const m = hfeiReviewAll(); return (d && m[d]) ? m[d] : null; }
    function hfeiLoadReview(rec) {
      hfeiReview.value = rec ? hfeiReviewOf(rec.targetDate) : null;
      hfeiReviewStep.value = '';
      hfeiMaybeAutoReview(rec);
    }
    /** 已经收盘且还没有复盘的报告：自动跑一次复盘（同一份报告本页只自动尝试一次） */
    let _hfeiRVTried = '';
    function hfeiMaybeAutoReview(rec) {
      try {
        if (!rec || hfeiReviewing.value || hfeiLoading.value) return;
        if (!hfeiAfterClose(rec.targetDate)) return;
        if (hfeiReviewOf(rec.targetDate)) return;
        if (_hfeiRVTried === rec.targetDate) return;
        _hfeiRVTried = rec.targetDate;
        setTimeout(function () { if (hfeiReport.value === rec) hfeiRunReview(); }, 500);
      } catch (e) { /* 自动复盘失败不影响页面 */ }
    }
    /** 当前报告是否已到可复盘时点（目标交易日收盘后） */
    const hfeiCanReview = computed(() => {
      const rec = hfeiReport.value;
      if (!rec || !rec.targetDate) return false;
      return hfeiAfterClose(rec.targetDate);
    });
    /** 标的股「涨幅」列的表头：历史报告=当日涨幅，今天/未来=今日涨幅 */
    const hfeiChgLabel = computed(() => {
      const rec = hfeiReport.value;
      if (!rec || !rec.targetDate) return '今日涨幅';
      return (rec.targetDate < hfeiTodayISO()) ? '当日涨幅' : '今日涨幅';
    });
    /**
     * 20261123b：把标的股按「核心概念」分组展示（3 概念 × 3 股）。
     * 概念顺序优先取 actionConcepts，未归入任一概念的票按出现顺序补在后面；
     * 旧报告（无 concept 字段）整体归入「其他标的」，保持原样展示。
     */
    const hfeiPickGroups = computed(() => {
      const rec = hfeiReport.value;
      const picks = (rec && rec.ai && Array.isArray(rec.ai.picks)) ? rec.ai.picks : [];
      const concepts = (rec && rec.ai && Array.isArray(rec.ai.actionConcepts)) ? rec.ai.actionConcepts : [];
      const groups = [];
      const idx = {};
      concepts.forEach(c => { idx[c] = groups.length; groups.push({ concept: c, items: [] }); });
      const other = { concept: '其他标的', items: [] };
      let otherIdx = -1;
      picks.forEach(p => {
        const c = String((p && p.concept) || '');
        if (c && idx[c] != null) groups[idx[c]].items.push(p);
        else {
          if (otherIdx < 0) { groups.push(other); otherIdx = groups.length - 1; }
          groups[otherIdx].items.push(p);
        }
      });
      return groups.filter(g => g.items.length).map(g => ({
        concept: g.concept,
        items: g.items,
        hit: g.items.filter(p => p.live && p.live.dayChg != null && p.live.dayChg > 0).length,
        n: g.items.filter(p => p.live && p.live.dayChg != null).length
      }));
    });
    /** 全市场板块快照：东财概念板块(m:90+t:3) + 行业板块(t:2)，带当日涨跌幅 */
    let _hfeiBoardCache = { at: 0, data: null };
    async function hfeiBoardSnapshot() {
      if (_hfeiBoardCache.data && (Date.now() - _hfeiBoardCache.at) < 10 * 60 * 1000) return _hfeiBoardCache.data;
      const grab = async (tp, type) => {
        const url = 'https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=400&po=1&np=1&fltt=2&invt=2&fid=f3'
          + '&fs=m:90+t:' + tp + '&fields=f2,f3,f12,f14';
        try {
          const j = await StockAPI._eastGet(url);
          const d = j && j.data && j.data.diff;
          if (!d) return [];
          const arr = Array.isArray(d) ? d : Object.keys(d).map(k => d[k]);
          return arr.map(it => ({
            bk: String(it.f12 || ''), name: String(it.f14 || ''), type: type,
            chg: (it.f3 == null || it.f3 === '-' || isNaN(Number(it.f3))) ? null : Number(it.f3)
          })).filter(b => b.name);
        } catch (e) { return []; }
      };
      const pair = await Promise.all([grab('3', '概念'), grab('2', '行业')]);
      const data = { list: pair[0].concat(pair[1]), at: Date.now() };
      if (data.list.length) _hfeiBoardCache = data;
      return data;
    }
    const HF_SEC_NOISE = /(板块|行业|概念|指数|主题|相关|龙头|产业链|设备|服务)/g;
    const HF_SEC_ALIAS = {
      '券商': ['证券', '证券Ⅱ', '非银金融'], '证券': ['券商'],
      '光模块': ['光通信', 'CPO', '通信设备'], '算力租赁': ['算力', '数据中心', '云计算'],
      '创新药': ['生物制品', '化学制药', '生物医药'], '军工': ['国防军工', '航天航空', '航空装备'],
      '稀土永磁': ['稀土', '小金属'], '白酒': ['酿酒', '食品饮料'], '光伏': ['太阳能', '光伏'],
      '储能': ['电池', '电力设备'], '半导体设备': ['半导体', '专用设备'], '机器人': ['机器人概念', '通用设备'],
      '电力': ['电力行业', '公用事业'], '消费电子': ['消费电子', '电子元件'], '化工': ['化学制品', '化工原料']
    };
    function hfeiNormSec(s) {
      return String(s || '').replace(/[\s\-—·、，,／\/（）()【】\[\]]/g, '').replace(HF_SEC_NOISE, '');
    }
    /** 板块名模糊匹配（完全一致 100；包含 55~90；否则 null），匹配不到不编数字 */
    function hfeiMatchBoard(name, list) {
      const n = hfeiNormSec(name);
      if (!n) return null;
      const cands = [n];
      (HF_SEC_ALIAS[String(name || '').trim()] || []).forEach(a => { const x = hfeiNormSec(a); if (x && cands.indexOf(x) < 0) cands.push(x); });
      let best = null, bestScore = 0;
      for (const b of (list || [])) {
        const bn = hfeiNormSec(b.name);
        if (!bn) continue;
        for (const c of cands) {
          let score = 0;
          if (bn === c) score = 100;
          else if (bn.indexOf(c) >= 0 || c.indexOf(bn) >= 0) {
            const l = Math.min(bn.length, c.length) / Math.max(bn.length, c.length);
            score = 55 + Math.round(l * 35);
          }
          if (score > bestScore) { bestScore = score; best = b; }
        }
      }
      return bestScore >= 55 ? best : null;
    }
    /** 板块在指定交易日的涨跌幅：当日/未来用快照实时值；历史日用板块日K */
    async function hfeiBoardChgOn(board, dateISO) {
      if (!board) return null;
      const todayISO = hfeiTodayISO();
      if (!dateISO || dateISO >= todayISO) return board.chg;
      try {
        const bars = await StockAPI.getBoardReturns(board.bk);
        if (!bars || bars.length < 2) return null;
        let idx = -1;
        for (let i = 0; i < bars.length; i++) { if (bars[i].date === dateISO) { idx = i; break; } }
        if (idx <= 0) return null;
        const c = bars[idx].close, p = bars[idx - 1].close;
        return (c && p) ? (c / p - 1) * 100 : null;
      } catch (e) { return null; }
    }
    /** 子版块标签 → 权重键 */
    function hfeiBlockKeyOf(tag) {
      const t = String(tag || '');
      for (const b of HF_BLOCKS) { if (t.indexOf(b.tag.replace('影响力·', '').replace('未来·', '')) >= 0) return b.key; }
      // 兜底：中文关键词
      if (/中国/.test(t)) return 'cn';
      if (/美国/.test(t)) return 'us';
      if (/全球|世界/.test(t)) return 'world';
      if (/突发/.test(t)) return 'breaking';
      if (/人物|名人|CEO/.test(t)) return 'people';
      if (/未来|日程|会议/.test(t)) return 'future';
      return '';
    }
    /** 纯数值复盘（不依赖大模型）：板块方向命中 + 标的股当日涨跌命中 */
    /** 20261126a：某概念在指定交易日的成分股前三名（真实成分股 + 目标日真实涨跌，不编数字） */
    async function hfeiConceptReviewStocks(concept, dateISO, n) {
      const pool = await hfeiConceptCandidates(concept);
      const top = hfeiRankConceptStocks(pool.list, n || 3);
      const todayISO = hfeiTodayISO();
      const rows = await Promise.all(top.map(async (s, i) => {
        const fc = hfeiFCode(s.code);
        const dayChg = await hfeiDayChgOf(fc, dateISO, { price: s.price, changePercent: s.chg }, todayISO);
        return {
          code: s.code, name: s.name, side: 'bull', rank: i + 1,
          chg: (dayChg == null || isNaN(Number(dayChg))) ? null : Number(Number(dayChg).toFixed(2)),
          sincePct: null
        };
      }));
      return rows;
    }
    async function hfeiBuildReview(rec) {
      const target = rec.targetDate;
      const snap = await hfeiBoardSnapshot();
      const list = snap.list || [];
      const rv = {
        date: target, at: Date.now(), atText: new Date().toLocaleString('zh-CN', { hour12: false }),
        boardTotal: list.length, bull: [], bear: [], picks: [],
        stats: { bullN: 0, bullHit: 0, bullAvg: null, bearN: 0, bearHit: 0, bearAvg: null, pickN: 0, pickHit: 0, pickAvg: null, overallN: 0, overallHit: 0, overallRate: null },
        ai: null, lessons: []
      };
      const rowsOf = async (arr, pred) => {
        const out = [];
        for (const s of (arr || [])) {
          const b = hfeiMatchBoard(s.name, list);
          const chgRaw = b ? await hfeiBoardChgOn(b, target) : null;
          const chg = (chgRaw == null || isNaN(chgRaw)) ? null : Number(chgRaw.toFixed(2));
          out.push({
            name: String(s.name || ''), level: s.level || 3, why: s.why || '',
            board: b ? b.name : '', bk: b ? b.bk : '', chg: chg,
            hit: (chg == null) ? null : (pred === 'bull' ? chg > 0 : chg < 0)
          });
        }
        return out;
      };
      // 20261126a：利好表改为「实际概念」——目标日真正涨幅前 5 的概念，
      // 每行并入该概念真实成分股中当日最强的 3 只（替换原「标的股 · 当日实际」独立表）。
      const actualTop = (snap.list || []).filter(b => b.type === '概念' && b.chg != null)
        .slice().sort((a, b) => b.chg - a.chg).slice(0, 5);
      const predBull = (rec.ai && rec.ai.bullSectors) || [];
      rv.bull = await Promise.all(actualTop.map(async b => {
        const chgRaw = await hfeiBoardChgOn(b, target);
        const chg = (chgRaw == null || isNaN(chgRaw)) ? null : Number(chgRaw.toFixed(2));
        let matched = null;
        for (const s of predBull) { if (hfeiMatchBoard(s.name, [b])) { matched = s; break; } }
        return {
          name: String(b.name || ''), level: matched ? (matched.level || 3) : '—',
          why: matched ? String(matched.why || '') : '',
          board: matched ? String(matched.name || '') : '', bk: String(b.bk || ''), chg: chg,
          hit: (chg == null) ? null : (matched ? chg > 0 : null),
          stocks: await hfeiConceptReviewStocks(b.name, target, 3)
        };
      }));
      rv.bear = await rowsOf(rec.ai && rec.ai.bearSectors, 'bear');
      // 标的股：用目标交易日的实际涨跌
      try { await hfeiRefreshPicks(rec); } catch (e) { /* 行情缺失不影响复盘骨架 */ }
      (rec.ai && rec.ai.picks || []).forEach(p => {
        const chg = (p.live && p.live.dayChg != null) ? Number(p.live.dayChg) : null;
        rv.picks.push({
          code: p.code, name: p.name, sector: p.sector || '', side: p.side,
          concept: String((p && p.concept) || ''),
          chg: chg, hit: (chg == null) ? null : (p.side === 'bear' ? chg < 0 : chg > 0),
          sincePct: (p.live && p.live.sincePct != null) ? p.live.sincePct : null
        });
      });
      const st = rv.stats;
      const agg = (arr, nKey, hKey, aKey) => {
        const v = arr.filter(x => x.hit != null);
        st[nKey] = v.length;
        st[hKey] = v.filter(x => x.hit).length;
        const vs = v.map(x => x.chg).filter(x => x != null);
        st[aKey] = vs.length ? Number((vs.reduce((a, b) => a + b, 0) / vs.length).toFixed(2)) : null;
      };
      agg(rv.bull, 'bullN', 'bullHit', 'bullAvg');
      agg(rv.bear, 'bearN', 'bearHit', 'bearAvg');
      agg(rv.picks, 'pickN', 'pickHit', 'pickAvg');
      st.overallN = st.bullN + st.bearN + st.pickN;
      st.overallHit = st.bullHit + st.bearHit + st.pickHit;
      st.overallRate = st.overallN ? Math.round(st.overallHit / st.overallN * 100) : null;
      return rv;
    }
    /** 大模型复盘：对错归因 + 可执行的改进条款 */
    async function hfeiAIReview(rec, rv) {
      if (!aiConfigured.value) return null;
      const line = (x, tag) => tag + x.name + '｜预测' + (x.hit === null ? '（无对应板块数据）' : (x.hit ? '命中' : '未命中'))
        + '｜实际' + (x.chg == null ? '—' : (x.chg >= 0 ? '+' : '') + x.chg + '%')
        + (x.board ? '（对应板块 ' + x.board + '）' : '（未匹配到板块）');
      const bullTxt = rv.bull.map(x => line(x, '利好·')).join('\n') || '（无）';
      const bearTxt = rv.bear.map(x => line(x, '利空·')).join('\n') || '（无）';
      const pickTxt = rv.picks.map(p => '标的·' + p.code + ' ' + p.name
        + (p.concept ? '【核心概念·' + p.concept + '】' : '')
        + '（' + (p.side === 'bear' ? '利空' : '利好') + '）实际 '
        + (p.chg == null ? '—' : (p.chg >= 0 ? '+' : '') + p.chg + '%') + '｜' + (p.hit === null ? '无数据' : (p.hit ? '命中' : '未命中'))).join('\n') || '（无）';
      const conceptStat = (function () {
        const m = {};
        rv.picks.forEach(p => {
          const k = p.concept || '未分组';
          if (!m[k]) m[k] = { n: 0, hit: 0 };
          if (p.hit != null) { m[k].n++; if (p.hit) m[k].hit++; }
        });
        return Object.keys(m).map(k => k + ' ' + m[k].hit + '/' + m[k].n).join('、');
      })();
      const sys = '你是 A 股策略复盘教练。用户会给出「盘前预测」与「当日实际结果」，你要做三件事：'
        + '① 判断整体判断对不对（哪些板块真的涨了、哪些没兑现）；② 归因——错在事件解读、板块映射，还是大盘情绪判断；'
        + '③ 提炼「下次必须遵守」的改进条款（每条一句话、可执行、针对具体错误模式，不要空话）。'
        + '输出严格 JSON：{"verdict":"一句话结论（30字内）","right":"判对的地方，60字内","wrong":"判错的地方与原因，90字内",'
        + '"lessons":["改进条款1","改进条款2","改进条款3"]}  不要 markdown、不要多余文字。';
      const user = '【目标交易日】' + rv.date
        + '\n【当日预测】主导市场总情绪的新闻事件：' + ((rec.ai && rec.ai.dominant && rec.ai.dominant.source) || '未标注')
        + '；利好板块 ' + (rec.ai && rec.ai.bullSectors || []).map(s => s.name).join('/')
        + '；利空板块 ' + (rec.ai && rec.ai.bearSectors || []).map(s => s.name).join('/')
        + '\n【预测摘要】' + String((rec.ai && rec.ai.summary) || '').slice(0, 300)
        + '\n【利好板块 · 实际】\n' + bullTxt
        + '\n【利空板块 · 实际】\n' + bearTxt
        + '\n【标的股 · 实际】\n' + pickTxt
        + '\n【命中率】板块 ' + (rv.stats.bullHit) + '/' + (rv.stats.bullN) + '（利好）、' + (rv.stats.bearHit) + '/' + (rv.stats.bearN)
        + '（利空）；标的股 ' + (rv.stats.pickHit) + '/' + (rv.stats.pickN) + '；综合 ' + (rv.stats.overallRate == null ? '—' : rv.stats.overallRate + '%')
        + '\n【核心概念命中（3 概念 × 3 股）】' + (conceptStat || '—')
        + '\n复盘时须逐概念评估：该概念选的 3 只是否真为龙头、是否有蹭概念/超钝化权重混入、为何该涨未涨或未涨反涨，并据此提炼「下次选核心标的必须遵守」的条款。'
        + '\n请输出复盘 JSON。';
      const res = await callOpenAICompat([{ role: 'system', content: sys }, { role: 'user', content: user }], { maxTokens: 1200, timeoutMs: 150000 });
      if (!res || !res.ok) return null;
      let j = null;
      const mm = String(res.content || '').match(/\{[\s\S]*\}/);
      if (mm) { try { j = JSON.parse(mm[0]); } catch (e) { j = null; } }
      if (!j) return null;
      const arrOf = a => (Array.isArray(a) ? a : []);
      return {
        verdict: String(j.verdict || ''),
        right: String(j.right || ''),
        wrong: String(j.wrong || ''),
        lessons: arrOf(j.lessons).map(x => String(x || '').slice(0, 110)).filter(Boolean).slice(0, 6)
      };
    }
    /** 「🔍 收盘复盘」：算命中 → 让模型复盘 → 按日期存档 */
    async function hfeiRunReview() {
      const rec = hfeiReport.value;
      if (!rec || hfeiReviewing.value) return;
      if (!hfeiAfterClose(rec.targetDate)) { showToast('复盘需在 ' + rec.targetDate + ' 收盘（15:00）后进行', 'info'); return; }
      hfeiReviewing.value = true;
      hfeiReviewStep.value = '① 取当日板块与标的行情…';
      try {
        const rv = await hfeiBuildReview(rec);
        if (!rv.boardTotal && !rv.picks.length) {
          throw new Error('行情接口暂不可用，未取到板块与个股数据，稍后再试');
        }
        hfeiReviewStep.value = '② 大模型复盘归因…';
        const ai = await hfeiAIReview(rec, rv);
        if (ai) { rv.ai = ai; rv.lessons = ai.lessons || []; }
        hfeiReviewAll()[rec.targetDate] = rv;
        const keys = Object.keys(hfeiReviewAll()).sort();
        while (keys.length > 40) { delete hfeiReviewAll()[keys.shift()]; }
        try { Store.saveNow(); } catch (e) { /* ignore */ }
        hfeiReview.value = rv;
        const rate = rv.stats.overallRate;
        showToast('复盘完成：综合命中 ' + (rate == null ? '—' : rate + '%') + '（板块+标的）', 'success');
      } catch (e) {
        showToast('复盘失败：' + ((e && e.message) ? e.message : e), 'error');
      } finally {
        hfeiReviewing.value = false;
        hfeiReviewStep.value = '';
      }
    }
    /** 大模型凝练经验条款（跨多次复盘，输出 ≤6 条硬约束） */
    async function hfeiAIDistill(revs) {
      if (!aiConfigured.value) return [];
      const sample = (revs || []).slice(-10);
      const lines = sample.map(r => {
        const rec = hfeiReportOf(r.date);
        const dom = (rec && rec.ai && rec.ai.dominant && rec.ai.dominant.source) || '—';
        const miss = []
          .concat((r.bull || []).filter(x => x.hit === false).map(x => '利好·' + x.name + '未涨(' + (x.chg == null ? '—' : x.chg + '%') + ')'))
          .concat((r.bear || []).filter(x => x.hit === false).map(x => '利空·' + x.name + '未跌(' + (x.chg == null ? '—' : x.chg + '%') + ')'))
          .slice(0, 6).join('；');
        return r.date + '｜主导:' + dom + '｜综合命中 ' + (r.stats.overallRate == null ? '—' : r.stats.overallRate + '%')
          + (miss ? '｜错判:' + miss : '')
          + ((r.ai && r.ai.wrong) ? '｜归因:' + String(r.ai.wrong).slice(0, 80) : '');
      }).join('\n');
      const sys = '你是量化策略迭代器。根据多份「盘前预测 vs 当日实际」的复盘记录，提炼出能让下一次预测更准的硬约束条款。'
        + '要求：① 每条一句话、不超过 40 字、可执行；② 必须是可检验的规则（例如「当主导事件为美国政策时，A 股同链条板块高开低走概率大，应降低强度」），不要「加强研究」这类空话；'
        + '③ 只输出与命中率直接相关的 3~6 条；④ 输出严格 JSON：{"lessons":["…","…"]}。';
      const res = await callOpenAICompat([{ role: 'system', content: sys }, { role: 'user', content: '复盘记录：\n' + lines }], { maxTokens: 900, timeoutMs: 150000 });
      if (!res || !res.ok) return [];
      let j = null;
      const mm = String(res.content || '').match(/\{[\s\S]*\}/);
      if (mm) { try { j = JSON.parse(mm[0]); } catch (e) { j = null; } }
      if (!j) return [];
      return (Array.isArray(j.lessons) ? j.lessons : []).map(x => String(x || '').slice(0, 110)).filter(Boolean).slice(0, 6);
    }
    /** 「♻️ 一键迭代」：按子版块历史命中率调权重 + 凝练经验条款 + 版本 +1 */
    async function hfeiIterate() {
      if (hfeiIterating.value) return;
      const all = hfeiReviewAll();
      const revs = Object.keys(all).sort().map(k => all[k]).filter(r => r && r.stats && r.stats.overallN);
      if (!revs.length) { showToast('还没有可用的复盘：先在收盘后点「🔍 收盘复盘」，再迭代', 'info'); return; }
      hfeiIterating.value = true;
      hfeiIterateStep.value = '① 统计 6 个子版块历史命中率…';
      try {
        const s = hfeiStrategy();
        const agg = {}; HF_BLOCKS.forEach(b => { agg[b.key] = { n: 0, sum: 0 }; });
        revs.slice(-30).forEach(r => {
          const rec = hfeiReportOf(r.date);
          const dom = rec && rec.ai && rec.ai.dominant && rec.ai.dominant.source;
          const domMeta = rec && rec.ai && rec.ai.dominant;
          const key = (domMeta && domMeta.key) || hfeiBlockKeyOf((domMeta && domMeta.block) || dom);
          if (!key) return;
          agg[key].n += 1; agg[key].sum += (r.stats.overallRate || 0) / 100;
        });
        const prevW = Object.assign({}, s.weights);
        const nextW = {};
        HF_BLOCKS.forEach(b => {
          const a = agg[b.key];
          if (!a.n) { nextW[b.key] = Number(Number(prevW[b.key] || 1).toFixed(2)); return; }
          const acc = a.sum / a.n;                        // 该子版块主导时的平均综合命中率
          const shrink = Math.min(1, a.n / 3);            // 样本 <3 次时向 1 收缩，避免过拟合
          const target = 0.55 + acc * 0.9;                // 0.55 ~ 1.45
          let w = prevW[b.key] * (1 - shrink * 0.5) + target * shrink * 0.5;
          nextW[b.key] = Number(Math.max(0.5, Math.min(1.6, w)).toFixed(2));
        });
        s.weights = nextW;
        hfeiIterateStep.value = '② 大模型凝练经验条款…';
        const fresh = await hfeiAIDistill(revs);
        if (fresh && fresh.length) {
          const seen = {}, merged = [];
          fresh.concat(s.lessons).forEach(x => {
            const t = String(x || '').trim();
            const k = t.replace(/\s/g, '').slice(0, 36);
            if (!k || seen[k]) return;
            seen[k] = 1; merged.push(t.slice(0, 110));
          });
          s.lessons = merged.slice(0, 10);
        }
        s.version = Number(s.version || 1) + 1;
        s.updatedAt = Date.now();
        s.log.push({ v: s.version, at: s.updatedAt, n: revs.length, weights: JSON.parse(JSON.stringify(nextW)), lessons: s.lessons.length });
        while (s.log.length > 30) s.log.shift();
        try { Store.saveNow(); } catch (e) { /* ignore */ }
        hfeiStratSync();
        showToast('预测逻辑已迭代到 v' + s.version + '（基于 ' + revs.length + ' 次复盘）', 'success');
      } catch (e) {
        showToast('迭代失败：' + ((e && e.message) ? e.message : e), 'error');
      } finally {
        hfeiIterating.value = false;
        hfeiIterateStep.value = '';
      }
    }
    /** 复盘覆盖的报告数（用于策略卡提示） */
    function hfeiReviewCount() {
      const m = hfeiReviewAll();
      return Object.keys(m).filter(k => m[k] && m[k].stats && m[k].stats.overallN).length;
    }
    /** 6 个子版块当前权重（模板渲染用） */
    const hfeiWeightRows = computed(() => {
      const s = hfeiStratRef.value;
      const w = (s && s.weights) || {};
      return HF_BLOCKS.map(b => ({ tag: b.tag, key: b.key, w: Number(w[b.key] || 1) }));
    });

    // ============================================================================
    // 20261125b：今日收盘复盘 → 反推正确逻辑 → 修正整个模式 → 生成迭代新表 → 每日迭代
    // 与 ⑦ 的「目标日复盘」不同：这里复盘的是「今日真实收盘行情」（涨跌板块/个股），
    // 用真实结果反推「什么样的逻辑才是正确的」，再回灌策略并生成一份新的此表（不覆盖原报告）。
    // ============================================================================
    const hfeiTodayReview = ref(null);       // 今日复盘结果
    const hfeiTodayReviewing = ref(false);
    const hfeiTodayStep = ref('');
    const hfeiIterReports = ref([]);          // 迭代版报告列表（当前目标日）
    const hfeiIterActive = ref(null);         // 当前查看的迭代版报告
    const hfeiIteratingTable = ref(false);
    const hfeiIterTableStep = ref('');
    const hfeiIterSettingsRef = ref({ auto: true, lastRunDate: '' });
    const hfeiDailyHistShow = ref(false);

    function hfeiIterSettings() {
      if (!D.hfeiIterSettings || typeof D.hfeiIterSettings !== 'object') D.hfeiIterSettings = { auto: true, lastRunDate: '' };
      if (D.hfeiIterSettings.auto == null) D.hfeiIterSettings.auto = true;
      return D.hfeiIterSettings;
    }
    function hfeiIterSettingsSync() {
      try { hfeiIterSettingsRef.value = JSON.parse(JSON.stringify(hfeiIterSettings())); } catch (e) { hfeiIterSettingsRef.value = { auto: true }; }
    }
    hfeiIterSettingsSync();
    function hfeiToggleAutoIter() {
      const s = hfeiIterSettings();
      s.auto = !s.auto;
      hfeiIterSettingsSync();
      try { Store.saveNow(); } catch (e) { /* ignore */ }
      showToast(s.auto ? '每日收盘自动迭代：已开启' : '每日收盘自动迭代：已关闭', 'info');
    }
    function hfeiAllDaily() {
      if (!D.hfeiDailyReviews || typeof D.hfeiDailyReviews !== 'object') D.hfeiDailyReviews = {};
      return D.hfeiDailyReviews;
    }
    function hfeiAllIter() {
      if (!D.hfeiIterReports || typeof D.hfeiIterReports !== 'object') D.hfeiIterReports = {};
      return D.hfeiIterReports;
    }
    function hfeiIterOf(dateKey) { const m = hfeiAllIter(); return Array.isArray(m[dateKey]) ? m[dateKey] : []; }
    function hfeiDailyHist() {
      return Object.keys(hfeiAllDaily()).sort().reverse().map(k => hfeiAllDaily()[k]).filter(Boolean);
    }
    /** 今日复盘的目标日：交易日且已过收盘→今天；未收盘/非交易日→回退最近交易日 */
    function hfeiReviewDay(now) {
      const n = now ? new Date(now.getTime()) : new Date();
      let d = new Date(n.getFullYear(), n.getMonth(), n.getDate());
      const mins = n.getHours() * 60 + n.getMinutes();
      // 交易日 15:00 前用前一个交易日；非交易日也回退
      if ((!hfeiIsTradingDay(d)) || mins < 15 * 60) {
        do { d.setDate(d.getDate() - 1); } while (!hfeiIsTradingDay(d));
      }
      return hfeiDateISO(d);
    }
    /** 取全市场板块涨跌榜（概念 + 行业），带真实涨跌幅；失败时留空数组，不编数字 */
    async function hfeiMarketBoards() {
      const [concept, industry] = await Promise.all([
        (async () => { try { return await StockAPI.getPreMarketBoards() || []; } catch (e) { return []; } })(),
        (async () => { try { return await StockAPI.getBoardRanking() || []; } catch (e) { return []; } })()
      ]);
      const norm = (arr, type) => (Array.isArray(arr) ? arr : []).map(b => ({
        name: String(b.name || ''), bk: String(b.bk || ''),
        chg: (b.change == null || isNaN(Number(b.change))) ? null : Number(Number(b.change).toFixed(2)),
        type: type
      })).filter(b => b.name && b.chg != null);
      return { concept: norm(concept, '概念'), industry: norm(industry, '行业') };
    }
    /** 取个股涨幅榜 / 跌幅榜（沪深主板+创业板+科创板），各取前 N
     *  20261125b：涨幅榜改用 StockAPI.getStockRanking()（新浪 jsonp 优先，github.io 下稳定），
     *  不再直连 push2.eastmoney.com（该 host 在 github.io 环境 ERR_EMPTY_RESPONSE 取不到数据）；
     *  跌幅榜先试东财 po=0，失败则用「涨幅榜里涨幅最低者」作参考并标注 approx，不编造数字。 */
    async function hfeiMarketStocks(n) {
      const take = n || 8;
      // 涨幅榜：优先项目现成的多源竞速排行（新浪→东财兜底）
      let up = [];
      try {
        const rk = await StockAPI.getStockRanking() || [];
        up = rk.map(it => ({
          code: String(it.code || '').replace(/^(sh|sz|bj)/i, ''),
          name: String(it.name || ''),
          chg: (it.change == null || isNaN(Number(it.change))) ? null : Number(Number(it.change).toFixed(2)),
          sector: '', price: null
        })).filter(s => s.code && s.chg != null).slice(0, take);
      } catch (e) { up = []; }
      // 跌幅榜：东财 po=0 直连（能取到则用真实数据）
      const down = [];
      try {
        const fs = 'm:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23';
        const url = 'https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=' + take + '&po=0'
          + '&np=1&fltt=2&invt=2&fid=f3&fs=' + fs + '&fields=f2,f3,f12,f14,f100';
        const j = await StockAPI._eastGet(url);
        const d = j && j.data && j.data.diff;
        const arr = Array.isArray(d) ? d : Object.keys(d || {}).map(k => d[k]);
        down.push(...arr.map(it => ({
          code: String(it.f12 || ''), name: String(it.f14 || ''),
          chg: (it.f3 == null || it.f3 === '-' || isNaN(Number(it.f3))) ? null : Number(Number(it.f3).toFixed(2)),
          sector: String(it.f100 || ''), price: (it.f2 == null || it.f2 === '-') ? null : Number(it.f2)
        })).filter(s => s.code && s.chg != null).slice(0, take));
      } catch (e) { /* 跌幅榜拿不到就留空，不编造 */ }
      return { up: up, down: down };
    }
    /** ===== 20261125d：完整修正逻辑（主导事件 → 虚实叙事 → 中美映射 → 量化评分 → 硬约束） =====
     *  用户口径：一键完整迭代不是换个说法，而要把「预测利好概念/股 = 目标日大涨概念/股、
     *  预测利空概念 = 目标日大跌概念」写成可审阅、可回灌、可执行的完整逻辑。
     */
    /** 中文二元组：用于概念名与个股所属板块的粗粒度匹配 */
    function hfeiTokens(s) {
      const t = String(s || '').replace(/[\s（）()·、\/]/g, '');
      const out = [];
      for (let i = 0; i + 1 < t.length; i++) out.push(t.slice(i, i + 2));
      return out;
    }
    function hfeiConceptConfirm(concept, sector) {
      const a = hfeiTokens(concept), b = String(sector || '');
      if (!b) return false;
      return a.some(x => b.indexOf(x) >= 0) || b.indexOf(String(concept || '')) >= 0;
    }
    /** 虚实叙事判定：已发生/落地=实，预期/拟/传闻=虚；中美竞争与国产替代双向映射 */
    function hfeiClassifyNarrative(text) {
      const t = String(text || '');
      const realized = /落地|已发布|已签|签约|中标|订单|投产|量产|开工|完工|交付|出货|业绩|财报|涨价|获批|批复|获准|实施|兑现|生效|减产|停产|涨价函/.test(t);
      const expected = /预计|拟于|拟在|计划|有望|或将|预期|传闻|消息称|远期|规划|可能|或将|即将|或将|如果|若/.test(t);
      const usRival = /美国|美方|白宫|美联储|出口管制|制裁|限制|关税|补贴|法案|芯片法案|对华|中美/.test(t);
      const substitution = /国产替代|自主可控|国产化|替代|信创|国产|突围|内循环|自主/.test(t);
      let type = '待判定', certainty = '待确认', score = 0;
      const evidence = [];
      if (realized && expected) {
        type = '半实半虚（必须核对落地证据）'; certainty = '部分确定'; score += 4;
        evidence.push('同时出现已落地与预期措辞：按半实半虚处理，不能当纯利好追高');
      } else if (realized) {
        type = '实（已发生/已落地）'; certainty = '确定利好/实利空'; score += 18;
        evidence.push('命中已发生/落地证据词：订单、中标、投产、财报、涨价、政策生效等');
      } else if (expected) {
        type = '虚（预期/不确定）'; certainty = '不确定预期'; score -= 12;
        evidence.push('仅出现预计/拟/有望/规划等预期词：降级为观察，不单独决定主导');
      } else {
        evidence.push('未发现明确虚实措辞：按中性叙事处理，必须以真实涨跌榜确认');
      }
      if (usRival) {
        score -= 5;
        evidence.push('中美竞争关系：美国大利好不可直接等同中国同链条利好，直接映射降权');
      }
      if (substitution) {
        score += 12;
        evidence.push('国产替代/自主可控：美国限制或领先会反向强化中国替代链，真正受益方向需切到替代端');
      }
      return { type: type, certainty: certainty, score: Math.max(-20, Math.min(30, score)), evidence: evidence, realized: realized, expected: expected, usRival: usRival, substitution: substitution };
    }
    /** 中美竞争映射：把用户给的对抗/国产替代逻辑显式写进修正结论 */
    function hfeiChinaMapping(text, cls) {
      const t = String(text || '');
      const usRival = cls && cls.usRival || /美国|美方|出口管制|制裁|限制|关税|补贴|法案|对华|中美/.test(t);
      const substitution = cls && cls.substitution || /国产替代|自主可控|国产化|替代|信创|自主/.test(t);
      return {
        direct: usRival
          ? '美国大利好不等于中国同链条利好：美国同链条大涨不能直接映射中国。中美是竞争关系，若伴随限制/制裁，同链条中国企业反而承压。'
          : '事件不带明显中美竞争属性，按常规产业链传导处理。',
        substitution: substitution
          ? '国产替代受益成立：美国领先或封锁越狠，中国自主可控/国产替代的确定性与紧迫性越高，真正受益方向落在替代端而非原映射端。'
          : '未见明确国产替代线索，不强行套用替代逻辑。',
        conclusion: (usRival && substitution)
          ? '先判美国事件虚实，再切到中国受益端：直接映射降级、国产替代升级，用今日真实领涨概念验证是否切对。'
          : '按「事件虚实 → 中国受益端 → 真实涨跌验证」三步处理。'
      };
    }
    /** 多因子量化评分（参考 DeepSeek 类量化研究常用因子框架，本地可计算，不依赖外部模型） */
    function hfeiQuantScoreConcepts(data, direction, cls) {
      const up = direction === 'up';
      const boards = up ? ((data.boards && data.boards.conceptUp) || []) : ((data.boards && data.boards.conceptDown) || []);
      const stocks = up ? ((data.stocks && data.stocks.up) || [])
        : (((data.stocks && data.stocks.down && data.stocks.down.length) ? data.stocks.down : (((data.stocks && data.stocks.up) || []).slice().sort((a, b) => Number(a.chg) - Number(b.chg)))));
      const narrative = (cls && Number(cls.score)) || 0;
      return boards.slice(0, 6).map((b, i) => {
        const rankScore = Math.max(5, 30 - i * 5);
        const chgScore = Math.min(25, Math.abs(Number(b.chg) || 0) * 5);
        const confirms = (stocks || []).filter(s => hfeiConceptConfirm(b.name, s.sector || ''));
        const capital = Math.min(20, confirms.length * 10);
        const breadth = confirms.length >= 2 ? 15 : (confirms.length === 1 ? 8 : 0);
        const narrativeScore = Math.max(-12, Math.min(18, narrative));
        const total = Math.round(rankScore + chgScore + capital + breadth + narrativeScore);
        return {
          name: b.name, chg: b.chg,
          rankScore: rankScore, chgScore: Math.round(chgScore), capital: capital,
          breadth: breadth, narrative: narrativeScore, total: total,
          stocks: confirms.slice(0, 3).map(s => s.name + '(' + s.code + ') ' + ((s.chg >= 0 ? '+' : '') + s.chg) + '%')
        };
      }).sort((a, b) => b.total - a.total);
    }
    /** 汇总完整修正逻辑，随复盘存档并回灌策略/迭代表 */
    function hfeiBuildFullCorrection(data, ai) {
      const j = ai || {};
      const rec = hfeiReportOf(data.date) || (hfeiReport.value && hfeiReport.value.targetDate === data.date ? hfeiReport.value : null);
      const topEv = ((rec && rec.ai && rec.ai.topEvents) || [])[0] || null;
      const dominantEvent = String(j.dominantEvent || (topEv && topEv.title) || j.upLogic || '未识别到明确主导新闻').slice(0, 180);
      const dominantSource = String(j.dominantSource || (topEv && topEv.source) || ((rec && rec.ai && rec.ai.dominant && rec.ai.dominant.source) || '') || '未标注').slice(0, 40);
      const cls = hfeiClassifyNarrative(dominantEvent + ' ' + (j.narrativeNote || '') + ' ' + (j.upLogic || ''));
      const mapping = hfeiChinaMapping(dominantEvent + ' ' + (j.cnMapping || ''), cls);
      const quantUp = hfeiQuantScoreConcepts(data, 'up', cls);
      const quantDown = hfeiQuantScoreConcepts(data, 'down', cls);
      const hardRules = [
        '主导事件必须能解释今日真实领涨/领跌概念；解释不了的降为噪音，不得写进主导判定。',
        '虚实叙事分两级：已发生的订单、中标、投产、财报、涨价、政策生效=实，优先定价；预计、拟、有望、规划、传闻=虚，降级为观察。',
        '中美对抗下，美国大利好不等于中国同链条利好；竞争关系若带来限制/制裁，直接映射降级甚至反向。',
        '国产替代是反向受益端：美国越封锁或领先，中国自主可控/国产替代链受益确定性越高，须切换到替代端选概念。',
        '利好概念只能取今日真实概念涨幅前三，利空概念只能取跌幅前三；自选概念一律无效。',
        '个股必须在今日涨幅榜/领涨板块成分中出现，且主营与概念匹配；无资金确认的只列观察，不进 3×3 核心表。',
        '虚实评分、资金确认、概念纯度三项同时过线才给核心仓位；虚叙事+无资金确认不得作为主导。'
      ];
      const fullText = [
        '【1 决定市场的主导新闻事件】' + dominantEvent + '（来源：' + dominantSource + '）',
        '【2 虚实叙事判定】' + cls.type + '｜确定性：' + cls.certainty + '｜叙事分：' + cls.score + '。' + cls.evidence.join('；'),
        '【3 中美竞争映射】直接映射：' + mapping.direct + ' 国产替代：' + mapping.substitution + ' 结论：' + mapping.conclusion,
        '【4 量化评分（类 DeepSeek 多因子）】领涨：' + quantUp.slice(0, 3).map(x => x.name + ' ' + x.total + '分(排名' + x.rankScore + '+涨幅' + x.chgScore + '+资金' + x.capital + '+广度' + x.breadth + '+叙事' + x.narrative + ')').join('；'),
        '领跌：' + quantDown.slice(0, 3).map(x => x.name + ' ' + x.total + '分(排名' + x.rankScore + '+跌幅' + x.chgScore + '+资金' + x.capital + '+广度' + x.breadth + '+叙事' + x.narrative + ')').join('；'),
        '【5 下次必须执行的硬约束】' + hardRules.join(' '),
        '【6 最终对齐目标】预测利好概念 = 今日真实大涨概念；利好概念内个股 = 今日涨幅榜核心股；预测利空概念 = 今日真实大跌概念。'
      ].join('\n');
      return { dominantEvent: dominantEvent, dominantSource: dominantSource, narrative: cls, mapping: mapping, quantUp: quantUp, quantDown: quantDown, hardRules: hardRules, fullText: fullText };
    }
    /** 大模型反推「正确逻辑」：从今日真实涨跌榜倒推出下次应遵守的判据与修正条款 */
    async function hfeiAIReverseLogic(dateISO, data) {
      if (!aiConfigured.value) return null;
      const line = (x) => x.name + ' ' + ((x.chg >= 0 ? '+' : '') + x.chg + '%');
      // 20261125b：兼容读取——优先全量数组，缺失时回退 top 子集，避免 undefined.slice() 报错
      const b = data.boards || {};
      const conceptAll = Array.isArray(b.concept) ? b.concept : (b.conceptUp || []).concat(b.conceptDown || []);
      const industryAll = Array.isArray(b.industry) ? b.industry : (b.industryUp || []).concat(b.industryDown || []);
      const cUp = (conceptAll.slice(0, 6).map(line).join('、') || '—');
      const cDn = (conceptAll.slice().sort((a, b2) => a.chg - b2.chg).slice(0, 6).map(line).join('、') || '—');
      const iUp = (industryAll.slice(0, 5).map(line).join('、') || '—');
      const sUp = (data.stocks.up.slice(0, 6).map(x => x.name + '(' + x.code + ') ' + line(x)).join('、') || '—');
      const sDn = (data.stocks.down.slice(0, 6).map(x => x.name + '(' + x.code + ') ' + line(x)).join('、') || '—');
      // 带入最近的盘前预测，做「预测 vs 真实」的对照，反推更精准
      const rec = hfeiReportOf(dateISO) || (hfeiReport.value && hfeiReport.value.targetDate === dateISO ? hfeiReport.value : null);
      const pred = rec ? ('主导:' + ((rec.ai && rec.ai.dominant && rec.ai.dominant.source) || '—')
        + '｜利好板块:' + ((rec.ai && rec.ai.bullSectors || []).map(s => s.name).join('/') || '—')
        + '｜建议概念:' + ((rec.ai && rec.ai.actionConcepts || []).join('/') || '—')) : '（当日无盘前报告）';
      const predEvents = ((rec && rec.ai && rec.ai.topEvents) || []).slice(0, 6)
        .map(e => (e.source || '') + '·' + (e.title || '') + (e.date ? '(' + e.date + ')' : '')).join('；') || '—';
      const sys = '你是 A 股收盘复盘与量化策略迭代专家。用户会给出某交易日「真实的板块/个股涨跌榜」与「当日盘前预测及候选新闻」，'
        + '你要从真实结果**反推出正确的逻辑**：为什么这些概念领涨、那些领跌；盘前判断哪里对、哪里错、错在哪个环节（事件解读/板块映射/情绪判断/选股纯度）；'
        + '并提炼出能让下一次盘前预测更准的可执行条款。'
        + '输出严格 JSON：{"verdict":"一句话复盘结论(30字内)","dominantEvent":"真正决定今日市场的主导新闻事件（必须来自候选新闻，50字内）",'
        + '"dominantSource":"该事件所属子版块","narrativeNote":"该事件是已落地实利好/已发生实利空，还是不确定预期；给出证据词",'
        + '"cnMapping":"若涉及美国/中美竞争，写出对中国同链条与国产替代的双向映射；否则写无",'
        + '"upLogic":"今日领涨的真实驱动逻辑(60字内)",'
        + '"downLogic":"今日领跌的真实原因(60字内)","predCheck":"盘前预测对照点评(60字内)",'
        + '"upConcepts":["领涨概念1","领涨概念2","领涨概念3"],"downConcepts":["领跌概念1","领跌概念2","领跌概念3"],'
        + '"lessons":["下次必须遵守的条款1","条款2","条款3"]}  不要 markdown、不要多余文字。'
        + '硬性要求：① upConcepts 必须**只从用户给出的「概念板块涨幅前6」中挑涨幅最高的 3 个**（名称原样照抄，不得臆造、不得选跌幅榜里的概念）；'
        + '② downConcepts 只从「概念板块跌幅前6」中挑跌幅最大的 3 个；'
        + '③ dominantEvent 必须来自候选新闻或明确写「未见明确主导新闻」，且必须能解释今日真实涨跌榜；'
        + '④ 叙事判断必须区分已发生实际利好（订单/中标/投产/财报/涨价/政策生效）与不确定预期利好（预计/拟/有望/规划/传闻）；'
        + '⑤ 涉及美国大利好时必须判断中美竞争下的直接映射是否失效，并指出国产替代是否是真正受益端。';
      const user = '【交易日】' + dateISO
        + '\n【盘前预测】' + pred
        + '\n【盘前候选新闻事件（dominantEvent 只能从此选或写未见明确主导新闻）】' + predEvents
        + '\n【概念板块涨幅前6（今日真正领涨，upConcepts 只能从这里选涨幅最高的3个）】' + cUp
        + '\n【概念板块跌幅前6（downConcepts 只从这里选跌幅最大的3个）】' + cDn
        + '\n【行业板块涨幅前5】' + iUp
        + '\n【个股涨幅前6（今日真正大涨，含各自所属板块）】' + sUp
        + '\n【个股跌幅前6】' + sDn
        + '\n请从真实结果反推正确逻辑并输出 JSON。';
      const res = await callOpenAICompat([{ role: 'system', content: sys }, { role: 'user', content: user }], { maxTokens: 1200, timeoutMs: 150000 });
      if (!res || !res.ok) return null;
      let j = null;
      const mm = String(res.content || '').match(/\{[\s\S]*\}/);
      if (mm) { try { j = JSON.parse(mm[0]); } catch (e) { j = null; } }
      if (!j) return null;
      const arrOf = a => Array.isArray(a) ? a : [];
      // 20261125b：upConcepts 只能取今日真实涨幅榜里的概念（模型若臆造则按真实榜单纠正），
      // 保证「迭代逻辑指向的概念 = 今日真正大涨的概念」；downConcepts 同理取跌幅榜。
      const realUpNames = conceptAll.slice().sort((a, b) => b.chg - a.chg).slice(0, 8).map(b => b.name).filter(Boolean);
      const realDnNames = conceptAll.slice().sort((a, b) => a.chg - b.chg).slice(0, 8).map(b => b.name).filter(Boolean);
      // 20261125d：严格对齐目标日真实前三——模型给的只作候选，不在前三的一律丢弃，再用真实前三补足。
      const pickReal = (given, real) => {
        const out = [];
        arrOf(given).forEach(x => {
          const s = String(x || '').trim();
          if (s && out.indexOf(s) < 0 && out.length < 3 && real.slice(0, 3).indexOf(s) >= 0) out.push(s);
        });
        for (const nm of real.slice(0, 3)) { if (out.length >= 3) break; if (out.indexOf(nm) < 0) out.push(nm); }
        return out.slice(0, 3);
      };
      const logic = {
        verdict: String(j.verdict || ''),
        dominantEvent: String(j.dominantEvent || ''),
        dominantSource: String(j.dominantSource || ''),
        narrativeNote: String(j.narrativeNote || ''),
        cnMapping: String(j.cnMapping || ''),
        upLogic: String(j.upLogic || ''),
        downLogic: String(j.downLogic || ''),
        predCheck: String(j.predCheck || ''),
        upConcepts: pickReal(j.upConcepts, realUpNames),
        downConcepts: pickReal(j.downConcepts || j.bearConcepts, realDnNames),
        lessons: arrOf(j.lessons).map(x => String(x || '').slice(0, 110)).filter(Boolean).slice(0, 6)
      };
      // 完整修正逻辑：用户框架 + 本地多因子量化，不依赖 AI 是否返回全部字段
      logic.correction = hfeiBuildFullCorrection(data, j);
      return logic;
    }
    /** 「📊 目标日复盘」主流程：取选定目标日真实涨跌 → 大模型反推 → 按日存档 */
    async function hfeiRunTodayReview() {
      if (hfeiTodayReviewing.value) return;
      hfeiTodayReviewing.value = true;
      const dateISO = hfeiReviewDay();
      try {
        hfeiTodayStep.value = '① 取目标日全市场板块与个股涨跌榜…';
        const boards = await hfeiMarketBoards();
        const stocks = await hfeiMarketStocks(8);
        if (!boards.concept.length && !boards.industry.length && !stocks.up.length && !stocks.down.length) {
          throw new Error('行情接口暂不可用，未取到板块与个股涨跌数据');
        }
        const data = {
          date: dateISO,
          boards: {
            // 20261125b：同时提供全量 concept/industry（反推函数读取）与 top 子集（展示/迭代表用）
            concept: boards.concept, industry: boards.industry,
            conceptUp: boards.concept.slice(0, 8),
            conceptDown: boards.concept.slice().sort((a, b) => a.chg - b.chg).slice(0, 8),
            industryUp: boards.industry.slice(0, 6),
            industryDown: boards.industry.slice().sort((a, b) => a.chg - b.chg).slice(0, 6)
          },
          stocks: stocks,
          totalBoards: boards.concept.length + boards.industry.length
        };
        hfeiTodayStep.value = '② 大模型从真实结果反推正确逻辑…';
        const ai = await hfeiAIReverseLogic(dateISO, data);
        if (ai) data.logic = ai;
        else {
          // 未配置/AI 调用失败时仍给出确定性修正逻辑，保证「完整迭代」可审阅、可执行。
          const correction = hfeiBuildFullCorrection(data, {});
          data.logic = {
            verdict: '按真实涨跌榜建立确定性修正逻辑（未调用大模型）',
            upLogic: '今日领涨：' + (data.boards.conceptUp || []).slice(0, 3).map(b => b.name + ' ' + b.chg + '%').join('、'),
            downLogic: '今日领跌：' + (data.boards.conceptDown || []).slice(0, 3).map(b => b.name + ' ' + b.chg + '%').join('、'),
            predCheck: '以今日真实领涨/领跌概念作为下次预测硬锚；模型未参与归因。',
            upConcepts: (data.boards.conceptUp || []).slice(0, 3).map(b => b.name),
            downConcepts: (data.boards.conceptDown || []).slice(0, 3).map(b => b.name),
            lessons: correction.hardRules.slice(0, 6),
            correction: correction
          };
        }
        data.at = Date.now();
        data.atText = new Date().toLocaleString('zh-CN', { hour12: false });
        hfeiAllDaily()[dateISO] = data;
        const keys = Object.keys(hfeiAllDaily()).sort();
        while (keys.length > 60) { delete hfeiAllDaily()[keys.shift()]; }
        try { Store.saveNow(); } catch (e) { /* ignore */ }
        hfeiTodayReview.value = data;
        hfeiIterSettings().lastRunDate = dateISO;
        hfeiIterSettingsSync();
        showToast('目标日复盘完成：已反推正确逻辑（' + dateISO + '）', 'success');
      } catch (e) {
        showToast('复盘失败：' + ((e && e.message) ? e.message : e), 'error');
      } finally {
        hfeiTodayReviewing.value = false;
        hfeiTodayStep.value = '';
      }
    }
    /** 把反推逻辑回灌策略：调整 6 子版块权重 + 注入经验条款 + 版本 +1（复用已有策略结构） */
    function hfeiApplyLogicToStrategy(logic) {
      if (!logic) return null;
      const s = hfeiStrategy();
      const merged = (logic.lessons || []).concat((logic.upLogic ? ['领涨主线：' + logic.upLogic] : []),
        (logic.downLogic ? ['领跌规避：' + logic.downLogic] : []));
      const seen = {}, list = [];
      // 先把已有条款计入 seen，避免二次迭代时同一条款重复膨胀
      (s.lessons || []).forEach(x => {
        const k = String(x || '').trim().replace(/\s/g, '').slice(0, 36);
        if (k) seen[k] = 1;
      });
      merged.forEach(x => {
        const t = String(x || '').trim();
        const k = t.replace(/\s/g, '').slice(0, 36);
        if (!k || seen[k]) return;
        seen[k] = 1; list.push(t.slice(0, 110));
      });
      s.lessons = list.concat(s.lessons || []).slice(0, 12);
      // 反推的领涨/领跌概念写入策略的「概念方向」，生成报告时优先操作领涨、规避领跌
      s.reverse = {
        date: hfeiReviewDay(),
        upConcepts: (logic.upConcepts || []).slice(0, 3),
        downConcepts: (logic.downConcepts || []).slice(0, 3),
        verdict: logic.verdict || '',
        correction: logic.correction ? {
          dominantEvent: logic.correction.dominantEvent || '',
          narrativeType: (logic.correction.narrative || {}).type || '',
          narrativeScore: (logic.correction.narrative || {}).score || 0,
          chinaMapping: (logic.correction.mapping || {}).conclusion || '',
          upScores: (logic.correction.quantUp || []).slice(0, 3),
          downScores: (logic.correction.quantDown || []).slice(0, 3),
          fullText: logic.correction.fullText || ''
        } : null
      };
      // 完整修正逻辑独立存档：不被经验条款去重删掉，prompt 每次生成都读它
      if (logic.correction) s.correctionModel = JSON.parse(JSON.stringify(logic.correction));
      s.version = Number(s.version || 1) + 1;
      s.updatedAt = Date.now();
      s.log.push({ v: s.version, at: s.updatedAt, n: 1, weights: JSON.parse(JSON.stringify(s.weights)), lessons: s.lessons.length, via: '今日反推' });
      while (s.log.length > 30) s.log.shift();
      try { Store.saveNow(); } catch (e) { /* ignore */ }
      hfeiStratSync();
      return s;
    }
    /** 生成「迭代版此表」：基于反推逻辑，用大模型重新组织 3 概念 × 3 股（不覆盖原报告） */
    async function hfeiGenerateIterTable() {
      if (hfeiIteratingTable.value) return;
      const rv = hfeiTodayReview.value;
      if (!rv || !rv.logic) { showToast('请先做「目标日复盘」并拿到反推逻辑', 'info'); return; }
      if (!aiConfigured.value) { showToast('请先在「偏好设置 → AI 解读」配置大模型接口', 'info'); showPrefs.value = true; return; }
      hfeiIteratingTable.value = true;
      const dateISO = rv.date;
      try {
        hfeiIterTableStep.value = '① 应用反推逻辑修正模型（权重 + 经验条款）…';
        const strat = hfeiApplyLogicToStrategy(rv.logic);
        hfeiIterTableStep.value = '② 按修正逻辑重组 3 核心概念 × 各 3 只核心股…';
        const upC = (rv.logic.upConcepts || []).slice(0, 3);
        const dnC = (rv.logic.downConcepts || []).slice(0, 3);
        const correction = rv.logic.correction || {};
        const cUpNames = (rv.boards.conceptUp || []).slice(0, 8).map(b => b.name + ' ' + ((b.chg >= 0 ? '+' : '') + b.chg + '%')).join('、');
        const sUpNames = (rv.stocks.up || []).slice(0, 8).map(s => s.name + '(' + s.code + ') ' + ((s.chg >= 0 ? '+' : '') + s.chg + '%') + (s.sector ? '[' + s.sector + ']' : '')).join('、');
        const sys = '你是 A 股选股专家。基于「今日收盘反推出的正确逻辑」与「今日真实领涨概念/个股」，'
          + '为下一个交易日重组一张「对应标的股表」：3 个最值得操作的核心概念，每个概念选 3 只最核心、最可能继续领涨的 A 股。'
          + '核心股判定：必须是该概念的真实成分股，且是其中当日涨幅最高、性价比最好的 3 只（概念纯度高、龙头地位、有资金异动、弹性适中）；'
          + '严禁把银行/地产等无关行业股票塞进其它概念，系统会自动按概念成分股榜校验并替换。'
          + '严禁编造代码；不确定就换一只。输出严格 JSON：'
          + '{"actionConcepts":["概念1","概念2","概念3"],'
          + '"bearConcepts":["利空概念1","利空概念2","利空概念3"],'
          + '"picks":[{"code":"6位代码","name":"简称","concept":"必须取自actionConcepts","core":1-5,"sector":"所属板块","reason":"为何是该概念最核心标的，30字内"}]}'
          + '  硬性要求：① actionConcepts 必须**原样取自「必须操作的3个领涨概念」**，不得换成别的、不得臆造；'
          + '② bearConcepts 必须原样取自「必须规避的3个领跌概念」，这是利空预测，不得漏写；'
          + '③ picks 每只股的 concept 必须属于这 3 个概念之一，且优先从「今日个股涨幅榜」里挑选属于这些概念的强势股（今日已大涨、资金已介入的更可能延续）；'
          + '④ picks 正好 9 只、每概念恰好 3 只、全部 bull、不要 markdown。';
        const user = '【复盘交易日】' + dateISO
          + '\n【反推结论】' + (rv.logic.verdict || '')
          + '\n【主导新闻事件】' + (correction.dominantEvent || '—') + '（' + (correction.dominantSource || '—') + '）'
          + '\n【虚实叙事判定】' + ((correction.narrative || {}).type || '—') + '｜' + ((correction.narrative || {}).certainty || '—') + '｜' + ((correction.narrative || {}).evidence || []).join('；')
          + '\n【中美竞争/国产替代映射】' + ((correction.mapping || {}).conclusion || '—')
          + '\n【量化评分前列】' + (correction.quantUp || []).slice(0, 3).map(x => x.name + ' ' + x.total + '分').join('、')
          + '\n【领涨逻辑】' + (rv.logic.upLogic || '')
          + '\n【领跌规避】' + (rv.logic.downLogic || '')
          + '\n【修正后须遵守的条款】' + (rv.logic.lessons || []).join('；')
          + '\n【迭代后策略版本】v' + (strat ? strat.version : '—')
          + '\n【必须操作的3个领涨概念（原样照抄，actionConcepts 只能用这些）】' + (upC.join(' / ') || '—')
          + '\n【必须规避的3个领跌概念（原样照抄，bearConcepts 只能用这些）】' + (dnC.join(' / ') || '—')
          + '\n【今日概念板块涨幅榜（真实）】' + (cUpNames || '—')
          + '\n【今日个股涨幅榜（真实，含所属板块；优先从中选股）】' + (sUpNames || '—')
          + '\n请输出迭代版标的股 JSON。';
        const res = await callOpenAICompat([{ role: 'system', content: sys }, { role: 'user', content: user }], { maxTokens: 3000, timeoutMs: 180000 });
        if (!res || !res.ok) throw new Error(res.error || 'AI 调用失败');
        let j = null;
        const mm = String(res.content || '').match(/\{[\s\S]*\}/);
        if (mm) { try { j = JSON.parse(mm[0]); } catch (e) { j = null; } }
        if (!j) throw new Error('AI 返回无法解析为 JSON');
        const arrOf = a => Array.isArray(a) ? a : [];
        const actConcepts = (function () {
          const out = [];
          arrOf(j.actionConcepts).forEach(x => {
            const s = String((x && x.name) || (typeof x === 'string' ? x : '') || '').trim();
            if (s && out.indexOf(s) < 0 && out.length < 3) out.push(s);
          });
          // 20261125b：强制对齐今日真实领涨概念——模型给的若不在 upC 内则丢弃，用 upC 补足，
          // 确保迭代预测的概念 = 今日大涨的概念（这是"预测与今日大涨相符"的关键约束）。
          const allow = upC.filter(Boolean);
          const aligned = out.filter(s => allow.indexOf(s) >= 0);
          for (const nm of allow) { if (aligned.length >= 3) break; if (aligned.indexOf(nm) < 0) aligned.push(nm); }
          return aligned.slice(0, 3);
        })();
        // 利空概念同样强制对齐今日真实跌幅前三（AI 给的只是候选，不在前三的一律丢弃）。
        const bearConcepts = (function () {
          const allow = dnC.filter(Boolean);
          const out = [];
          arrOf(j.bearConcepts).forEach(x => {
            const s = String((x && x.name) || (typeof x === 'string' ? x : '') || '').trim();
            if (s && allow.indexOf(s) >= 0 && out.indexOf(s) < 0 && out.length < 3) out.push(s);
          });
          for (const nm of allow) { if (out.length >= 3) break; if (out.indexOf(nm) < 0) out.push(nm); }
          return out.slice(0, 3);
        })();
        const picks = await hfeiVerifyPicks(arrOf(j.picks).map(p => Object.assign({}, p, { side: 'bull', newsDate: dateISO })), {
          dates: [dateISO], concepts: actConcepts, fallbackDate: dateISO
        });
        const iterRec = {
          id: 'it_' + Date.now(),
          baseDate: dateISO,
          version: strat ? strat.version : 1,
          createdAt: Date.now(),
          createdAtText: new Date().toLocaleString('zh-CN', { hour12: false }),
          logic: JSON.parse(JSON.stringify(rv.logic || {})),
          ai: { actionConcepts: actConcepts, bearConcepts: bearConcepts, picks: picks }
        };
        try { await hfeiRefreshPicks(iterRec); } catch (e) { /* 行情缺失不影响表格 */ }
        const arr = hfeiIterOf(dateISO);
        arr.unshift(iterRec);
        while (arr.length > 12) arr.pop();
        hfeiAllIter()[dateISO] = arr;
        try { Store.saveNow(); } catch (e) { /* ignore */ }
        hfeiIterReports.value = arr.slice();
        hfeiIterActive.value = iterRec;
        showToast('迭代版标的股表已生成（逻辑 v' + iterRec.version + '，原报告未覆盖）', 'success');
      } catch (e) {
        showToast('生成迭代表失败：' + ((e && e.message) ? e.message : e), 'error');
      } finally {
        hfeiIteratingTable.value = false;
        hfeiIterTableStep.value = '';
      }
    }
    /** 一键完整迭代：今日复盘 → 反推 → 修正 → 生成新表 */
    async function hfeiFullIterate() {
      const day = hfeiReviewDay();
      if (!hfeiAllDaily()[day] || !hfeiAllDaily()[day].logic) await hfeiRunTodayReview();
      if (hfeiTodayReview.value && hfeiTodayReview.value.logic) await hfeiGenerateIterTable();
    }
    /** 切换查看某日迭代版报告列表 */
    function hfeiLoadIterOf(dateISO) {
      hfeiIterReports.value = hfeiIterOf(dateISO).slice();
      hfeiIterActive.value = hfeiIterReports.value.length ? hfeiIterReports.value[0] : null;
    }
    /** 每日自动迭代：交易日收盘后（≥15:30）打开页面自动跑一次完整闭环（每日仅一次） */
    function hfeiMaybeAutoIterate() {
      try {
        const st = hfeiIterSettings();
        if (!st.auto || !aiConfigured.value) return;
        if (hfeiTodayReviewing.value || hfeiIteratingTable.value) return;
        const n = new Date();
        const mins = n.getHours() * 60 + n.getMinutes();
        if (!hfeiIsTradingDay(n) || mins < 15 * 60 + 30) return;   // 收盘后 15:30 起
        const day = hfeiReviewDay();
        if (st.lastRunDate === day) return;
        if (hfeiAllDaily()[day] && hfeiIterOf(day).length) { st.lastRunDate = day; hfeiIterSettingsSync(); return; }
        st.lastRunDate = day;
        hfeiIterSettingsSync();
        try { Store.saveNow(); } catch (e) { /* ignore */ }
        setTimeout(() => { hfeiFullIterate().catch(() => {}); }, 800);
      } catch (e) { /* 自动触发失败不影响页面 */ }
    }
    try { setInterval(hfeiMaybeAutoIterate, 10 * 60 * 1000); } catch (e) { /* ignore */ }
    setTimeout(hfeiMaybeAutoIterate, 3000);
    /** 迭代版报告的分组（复用 3 概念 × 3 股展示结构） */
    const hfeiIterPickGroups = computed(() => {
      const rec = hfeiIterActive.value;
      const picks = (rec && rec.ai && Array.isArray(rec.ai.picks)) ? rec.ai.picks : [];
      const concepts = (rec && rec.ai && Array.isArray(rec.ai.actionConcepts)) ? rec.ai.actionConcepts : [];
      const groups = [], idx = {};
      concepts.forEach(c => { idx[c] = groups.length; groups.push({ concept: c, items: [] }); });
      const other = { concept: '其他标的', items: [] };
      let oi = -1;
      picks.forEach(p => {
        const c = String((p && p.concept) || '');
        if (c && idx[c] != null) groups[idx[c]].items.push(p);
        else { if (oi < 0) { groups.push(other); oi = groups.length - 1; } groups[oi].items.push(p); }
      });
      return groups.filter(g => g.items.length).map(g => ({
        concept: g.concept, items: g.items,
        hit: g.items.filter(p => p.live && p.live.dayChg != null && p.live.dayChg > 0).length,
        n: g.items.filter(p => p.live && p.live.dayChg != null).length
      }));
    });

    /** 20261125b：完整迭代逻辑思维链 —— 把「今日真实涨跌 → 反推逻辑 → 修正策略 → 迭代新表 → 命中验证」
     *  串成一条可展示的链，让用户看到预测为何这样下、依据哪条真实数据、修正了什么、是否对上今日大涨。 */
    const hfeiIterChain = computed(() => {
      const rv = hfeiTodayReview.value;
      const act = hfeiIterActive.value;
      if (!rv) return null;
      const lg = rv.logic || {};
      const upConcepts = (lg.upConcepts || []).slice(0, 3);
      const dnConcepts = (lg.downConcepts || []).slice(0, 3);
      // ① 今日真实领涨概念 / 个股（用于对照）
      const cUp = ((rv.boards && rv.boards.conceptUp) || []).slice(0, 8).map(b => ({ name: b.name, chg: b.chg }));
      const cDn = ((rv.boards && rv.boards.conceptDown) || []).slice(0, 8).map(b => ({ name: b.name, chg: b.chg }));
      const sUp = ((rv.stocks && rv.stocks.up) || []).slice(0, 8).map(s => ({ name: s.name, code: s.code, chg: s.chg, sector: s.sector || '' }));
      // ② 迭代新表的概念与个股
      const itConcepts = (act && act.ai && Array.isArray(act.ai.actionConcepts)) ? act.ai.actionConcepts.slice() : [];
      const itBear = (act && act.ai && Array.isArray(act.ai.bearConcepts)) ? act.ai.bearConcepts.slice() : [];
      const itPicks = (act && act.ai && Array.isArray(act.ai.picks)) ? act.ai.picks : [];
      const correction = (lg.correction && typeof lg.correction === 'object') ? lg.correction : null;
      // ③ 命中验证：迭代概念是否落在今日真实领涨概念内；选中个股是否在今日涨幅榜内
      const upNames = cUp.map(b => b.name);
      const conceptHit = itConcepts.map(c => ({ name: c, inTop: upNames.indexOf(c) >= 0 }));
      const topStockCodes = {};
      sUp.forEach(s => { topStockCodes[String(s.code).replace(/^(sh|sz|bj)/i, '')] = s; });
      const stockHit = itPicks.map(p => {
        const code = String((p && p.code) || '').replace(/^(sh|sz|bj)/i, '');
        const t = topStockCodes[code];
        return { code: code, name: (p && p.name) || '', inTop: !!t, todayChg: t ? t.chg : null };
      });
      const conceptMatch = conceptHit.filter(x => x.inTop).length;
      const stockMatch = stockHit.filter(x => x.inTop).length;
      const dnNames = cDn.map(b => b.name);
      const bearHit = itBear.map(c => ({ name: c, inTop: dnNames.indexOf(c) >= 0 }));
      const bearMatch = bearHit.filter(x => x.inTop).length;
      // ④ 修正后的策略摘要
      const strat = hfeiStratRef.value || {};
      const lessons = ((strat.lessons || []).slice(0, 4));
      const fullyAligned = conceptHit.length === 3 && conceptMatch === 3 && (!itBear.length || (bearHit.length === 3 && bearMatch === 3));
      return {
        date: rv.date,
        hasLogic: !!(lg.verdict || lg.upLogic || lg.lessons),
        verdict: lg.verdict || '', upLogic: lg.upLogic || '', downLogic: lg.downLogic || '', predCheck: lg.predCheck || '',
        lessons: lessons, correction: correction,
        dominantEvent: lg.dominantEvent || (correction && correction.dominantEvent) || '',
        narrative: correction ? correction.narrative : null,
        mapping: correction ? correction.mapping : null,
        quantUp: correction ? (correction.quantUp || []).slice(0, 3) : [],
        quantDown: correction ? (correction.quantDown || []).slice(0, 3) : [],
        hardRules: correction ? (correction.hardRules || []) : [],
        upConcepts: upConcepts, dnConcepts: dnConcepts,
        cUp: cUp, cDn: cDn, sUp: sUp,
        hasIter: !!act,
        iterVersion: act ? act.version : null,
        itConcepts: itConcepts,
        itBear: itBear,
        conceptHit: conceptHit, stockHit: stockHit, bearHit: bearHit,
        conceptMatch: conceptMatch, stockMatch: stockMatch, bearMatch: bearMatch,
        conclusion: fullyAligned
          ? ('已完全对齐：预测利好 3/3 = 今日真实领涨；预测利空 ' + bearMatch + '/' + bearHit.length + ' = 今日真实领跌；个股命中 ' + stockMatch + '/' + stockHit.length)
          : ('当前对齐：利好 ' + conceptMatch + '/' + conceptHit.length + '、利空 ' + bearMatch + '/' + bearHit.length + '、个股 ' + stockMatch + '/' + stockHit.length + '，点「♻️ 一键完整迭代」重新修正')
      };
    });

    // ============ 豆包榜「用户自带 Key」：每用户各自消耗自己账户 500 次/月免费额度 ============
    const doubaoKeyInput = ref('');        // 输入框临时值（不进 localStorage，保存时才写 D.settings.doubaoKey）
    const doubaoKeyFormShow = ref(false);  // 内联 Key 表单展开/收起
    const doubaoGuideShow = ref(false);    // 「如何获取 Key」教程弹窗
    const doubaoKeyActive = computed(() => !!(D.settings.doubaoKey && D.settings.doubaoKey.trim()));
    function toggleDoubaoKeyForm() {
      doubaoKeyFormShow.value = !doubaoKeyFormShow.value;
      if (doubaoKeyFormShow.value) doubaoKeyInput.value = D.settings.doubaoKey || '';
    }
    function saveDoubaoKey() {
      const v = (doubaoKeyInput.value || '').trim();
      D.settings.doubaoKey = v; Store.saveNow(); doubaoKeyFormShow.value = false;
      if (v) { showToast('已保存你的专属 Key，豆包榜将使用你的额度', 'success'); }
      else showToast('已清除专属 Key，将使用共享额度', 'info');
    }
    function clearDoubaoKey() {
      D.settings.doubaoKey = ''; doubaoKeyInput.value = ''; Store.saveNow();
      showToast('已清除专属 Key，将使用共享额度', 'info');
    }
    function openDoubaoGuide() { doubaoGuideShow.value = true; }

    /** ① 只刷新「当日热门板块」 */
    async function refreshHotBoardsOnly() {
      if (hotBoardsLoading.value) return;
      hotBoardsLoading.value = true;
      const prevLen = hotBoards.value.length; // 刷新前的旧数据条数，用于区分「沿用」与「真失败」
      showToast('正在刷新当日热门板块...', 'info');
      try {
        const list = await StockAPI.getBoardRanking();
        if (list && list.length) {
          hotBoards.value = list;
          D.hotBoards = list;
          showToast(`已刷新 ${list.length} 个当日热门板块`, 'success');
        } else if (prevLen) {
          // 这次没拿到新数据（限流/非交易时段接口空），本地还有上次数据 → 沿用，不算失败
          showToast(`未获取到新数据，继续沿用上次 ${prevLen} 条`, 'info');
        } else {
          showToast('刷新失败（网络/接口限流），请稍后重试', 'error');
        }
      } catch (e) {
        if (prevLen) showToast(`刷新暂未成功，继续沿用上次 ${prevLen} 条`, 'info');
        else showToast('刷新失败（网络/接口限流），请稍后重试', 'error');
      } finally {
        hotBoardsLoading.value = false;
      }
    }

    /** 20261013：同花顺热度榜「涨跌幅」实时化。
     * 旧问题：s.change 直接来自 Worker /rank/ths 的 rise_and_fall（同花顺热股榜是小时级快照，
     * 盘中基本不变），点「刷新数据」后涨跌幅看起来永远不更新。
     * 修复：用腾讯实时行情 getQuotes 补 real-time 涨跌幅覆盖快照值（快照值作兜底）。
     * 同花顺返回的 code 是纯数字（如 600519），需 inferPrefix 补 sh/sz/bj 前缀才能查腾讯行情。 */
    async function enrichThsChange(list) {
      if (!list || !list.length) return;
      const map = Object.create(null);
      for (const s of list) {
        const fc = (StockAPI.inferPrefix && StockAPI.inferPrefix(s.code)) || s.code;
        if (fc) map[fc] = s;
      }
      const codes = Object.keys(map);
      if (!codes.length) return;
      try {
        const quotes = await StockAPI.getQuotes(codes);
        for (const fc of codes) {
          const q = quotes[fc], s = map[fc];
          if (!q) continue;
          if (q.changePercent != null) s.change = q.changePercent;  // 实时涨跌幅覆盖快照值
          if (q.price != null) s.price = q.price;
        }
      } catch (e) { console.warn('同花顺热股实时涨跌幅补全失败', e); }
    }
    /** 20261006h ③ 只刷新「同花顺热度榜」 */
    async function refreshThsHotOnly() {
      if (thsHotLoading.value) return;
      thsHotLoading.value = true;
      showToast('正在刷新同花顺热股榜...', 'info');
      try {
        const list = await StockAPI.getThsHotStocks();
        if (list && list.length) {
          await enrichThsChange(list);   // 先补实时涨跌幅，再整体替换（避免先显示旧值）
          thsHotStocks.value = list; D.thsHotStocks = list;
          showToast(`已刷新 ${list.length} 只同花顺热股`, 'success');
        }
        else showToast('同花顺热股榜暂为空', 'info');
      } catch (e) { showToast('同花顺热股榜刷新失败：' + (e.message || e), 'error'); }
      finally { thsHotLoading.value = false; }
    }
    /** 20261006h ④ 只刷新「东方财富人气榜」 */
    async function refreshEmHotOnly() {
      if (emHotLoading.value) return;
      emHotLoading.value = true;
      showToast('正在刷新东方财富人气榜...', 'info');
      try {
        const list = await StockAPI.getEmHotStocks();
        if (list && list.length) { emHotStocks.value = list; D.emHotStocks = list; showToast(`已刷新 ${list.length} 只东方财富人气股`, 'success'); }
        else showToast('东方财富人气榜暂为空', 'info');
      } catch (e) { showToast('东方财富人气榜刷新失败：' + (e.message || e), 'error'); }
      finally { emHotLoading.value = false; }
    }
    /** 从搜索结果中抽取「上市公司」并按提及次数排名（非上市公司不计入）。
     *  @param {Array<{title,site,url,snippet}>} rawList 某平台原始搜索结果
     *  @returns {Promise<Array<{code,name,count}>>} 降序取前 20 */

    // ============ 同花顺热门板块（行业 / 概念）：刷新后显示当前同花顺热门行业与概念 ============
    // 20261108c：行业 / 概念 改为 Tab 互斥切换（与影响力事件三个子版块同一套按钮样式），点击哪个显示哪个
    const thsSectorTab = ref('industry');  // 'industry' 行业板块 | 'concept' 概念板块
    function setThsSectorTab(k) {
      thsSectorTab.value = (k === 'concept') ? 'concept' : 'industry';
      if (D) D.thsSectorTab = thsSectorTab.value;   // Store autosave 自动落盘 + Gist 同步
    }
    const thsSectors = ref({ industries: [], concepts: [] });  // {industries:[...], concepts:[...]}
    const thsSectorsLoading = ref(false);
    const thsSectorsError = ref('');
    async function refreshThsSectorsOnly() {
      if (thsSectorsLoading.value) return;
      thsSectorsLoading.value = true; thsSectorsError.value = '';
      showToast('正在刷新同花顺热门板块（行业/概念）...', 'info');
      try {
        const data = await StockAPI.getThsSectors();
        const nInd = (data.industries || []).length, nCon = (data.concepts || []).length;
        if (nInd || nCon) {
          thsSectors.value = data; D.thsSectors = data;
          showToast(`已刷新同花顺热门行业 ${nInd} 个、概念 ${nCon} 个`, 'success');
        } else {
          thsSectorsError.value = '同花顺热门板块暂为空';
          showToast('同花顺热门板块暂为空', 'info');
        }
      } catch (e) {
        thsSectorsError.value = '同花顺热门板块获取失败：' + (e.message || e);
        showToast('同花顺热门板块刷新失败：' + (e.message || e), 'error');
      } finally { thsSectorsLoading.value = false; }
    }

    /** ② 只刷新「新上市股票」（失败时保留上次数据） */
    async function refreshNewListedStocks() {
      if (newListedLoading.value) return;
      newListedLoading.value = true;
      const prevLen = newListedStocks.value.length; // 刷新前的旧数据条数，用于区分「沿用」与「真失败」
      showToast('正在刷新新上市股票...', 'info');
      try {
        const list = await StockAPI.getNewListedStocks();
        if (list && list.length) {
          newListedStocks.value = list;
          D.newListedStocks = list;
          showToast(`已刷新 ${list.length} 只新上市股票`, 'success');
        } else if (prevLen) {
          // 这次没拿到新数据（限流/非交易时段接口空），本地还有上次数据 → 沿用，不算失败
          showToast(`未获取到新数据，继续沿用上次 ${prevLen} 条`, 'info');
        } else {
          showToast('刷新失败（网络/接口限流），请稍后重试', 'error');
        }
      } catch (e) {
        if (prevLen) showToast(`刷新暂未成功，继续沿用上次 ${prevLen} 条`, 'info');
        else showToast('刷新失败（网络/接口限流），请稍后重试', 'error');
      } finally {
        newListedLoading.value = false;
      }
    }

    /** ③ 只刷新「连板股票」（近 10 个交易日涨停板数量从大到小，可断板，取前 25） */
    async function refreshHotStocksOnly() {
      if (hotStocksLoading.value) return;
      hotStocksLoading.value = true;
      const prevLen = hotStocks.value.length; // 刷新前的旧数据条数，用于区分「沿用」与「真失败」
      showToast('正在刷新连板股票...', 'info');
      try {
        const list = await StockAPI.getLimitUpStreak();
        if (list && list.length) {
          hotStocks.value = list;
          D.hotStocks = list;
          const nStreak = list.filter(s => s.isContinuous === true && (Number(s.streakCount) || 0) >= 2).length;
          showToast(`已刷新连板股票（10日内 ${Math.min(list.length, 25)} 只 / 未断板连板 ${nStreak} 只）`, 'success');
        } else if (prevLen) {
          // 这次没拿到新数据（限流/非交易时段接口空），本地还有上次数据 → 沿用，不算失败
          showToast(`未获取到新数据，继续沿用上次 ${prevLen} 条`, 'info');
        } else {
          showToast('刷新失败（网络/接口限流），请稍后重试', 'error');
        }
      } catch (e) {
        if (prevLen) showToast(`刷新暂未成功，继续沿用上次 ${prevLen} 条`, 'info');
        else showToast('刷新失败（网络/接口限流），请稍后重试', 'error');
      } finally {
        hotStocksLoading.value = false;
      }
    }

    /** ④ 只刷新「盘前热点板块」 */
    async function refreshPreMarketBoards() {
      if (preMarketLoading.value) return;
      preMarketLoading.value = true;
      const prevLen = preMarketBoards.value.length; // 刷新前的旧数据条数，用于区分「沿用」与「真失败」
      showToast('正在刷新盘前热点板块...', 'info');
      try {
        const list = await StockAPI.getPreMarketBoards();
        if (list && list.length) {
          preMarketBoards.value = list;
          D.preMarketBoards = list;
          showToast(`已刷新 ${list.length} 个盘前热点板块`, 'success');
        } else if (prevLen) {
          // 这次没拿到新数据（限流/非交易时段接口空），本地还有上次数据 → 沿用，不算失败
          showToast(`未获取到新数据，继续沿用上次 ${prevLen} 条`, 'info');
        } else {
          showToast('刷新失败（网络/接口限流），请稍后重试', 'error');
        }
      } catch (e) {
        if (prevLen) showToast(`刷新暂未成功，继续沿用上次 ${prevLen} 条`, 'info');
        else showToast('刷新失败（网络/接口限流），请稍后重试', 'error');
      } finally {
        preMarketLoading.value = false;
      }
    }

    async function refreshAmplitudeBoards() {
      ampLoading.value = true;
      const prevLen = amplitudeBoards.value.length;
      showToast('正在刷新振幅板块...', 'info');
      try {
        const list = await StockAPI.getAmplitudeBoards();
        amplitudeBoards.value = list || [];
        D.amplitudeBoards = list || [];
        if (list && list.length) {
          showToast(`已刷新 ${list.length} 个振幅板块`, 'success');
        } else if (prevLen) {
          showToast(`未获取到新数据，继续沿用上次 ${prevLen} 条`, 'info');
        } else {
          showToast('刷新失败（网络/接口限流），请稍后重试', 'error');
        }
      } catch (e) {
        if (prevLen) showToast(`刷新暂未成功，继续沿用上次 ${prevLen} 条`, 'info');
        else showToast('刷新失败', 'error');
      } finally {
        ampLoading.value = false;
      }
    }

    /**
     * 以固定并发度执行异步任务。
     * 板块成分股动辄上百只，若逐只串行补全（每只约 7 次请求），总耗时与失败率都会急剧上升，
     * 是「今年高价/距高价/今年低价/距低价/年涨跌/924涨跌」六个字段长期刷新不出的主因；
     * 但若一次性全并发又会被接口限流。这里取折中并发度（默认 6）。
     * @param {Array} items 待处理项
     * @param {number} limit 并发度
     * @param {(item:any, index:number)=>Promise<any>} worker 处理函数
     */
    async function runWithConcurrency(items, limit, worker) {
      const list = items || [];
      if (!list.length) return;
      const n = Math.max(1, Math.min(limit || 6, list.length));
      let idx = 0;
      const runners = [];
      for (let w = 0; w < n; w++) {
        runners.push((async () => {
          for (;;) {
            const i = idx++;
            if (i >= list.length) return;
            try { await worker(list[i], i); }
            catch (e) { console.warn('并发补全任务失败', e); }
          }
        })());
      }
      await Promise.all(runners);
    }

    async function refreshHotStocks() {
      const daily = D.dailyData[hotDate.value];
      if (!daily || !daily.stocks.length) {
        showToast('请先加载当日数据', 'error');
        return;
      }
      hotLoading.value = true;
      showToast('正在刷新股票行情...', 'info');
      const codes = daily.stocks.map(s => s.code).filter(Boolean);
      const quotes = await StockAPI.getQuotes(codes);
      for (const s of daily.stocks) {
        const q = quotes[s.code];
        if (q) {
          s.name = s.name || q.name;
          s.amplitude = q.amplitude;
          s.dailyChange = q.changePercent;
          s.turnover = q.turnover;
          s.todayPrice = q.price || s.todayPrice;
          if (q.totalMarketCap) s.totalMarketCap = q.totalMarketCap;
        }
      }
      showToast('行情已刷新，正在获取财务数据...', 'info');
      // 财务/股东/历史价（东财，best-effort，复用共享补全逻辑）
      // 并发补全：成分股数量多时串行会显著拖慢并触发限流，导致六项历史价字段取不到
      let done = 0;
      await runWithConcurrency(daily.stocks, 6, async (s) => {
        try { await enrichStockFinancials(s); } catch (e) { console.warn('热门股财务补全失败', s.code, e); }
        done++;
        // 给出进度提示
        if (done % 25 === 0) showToast(`已补全 ${done}/${daily.stocks.length} 只...`, 'info');
      });
      hotLoading.value = false;
      showToast('行情已刷新', 'success');
    }

    // 当日股票明细的「股票查询」条件：按代码 / 按名称关键字过滤
    const hotSearchCode = ref('');
    const hotSearchName = ref('');
    /** 清空股票查询条件 */
    function clearHotSearch() {
      hotSearchCode.value = '';
      hotSearchName.value = '';
    }
    // batch72：当日股票明细「刷新数据」按钮状态 + 处理函数
    // 子类激活 → 重补全该子类成分股行情；其余（热门板块/个股/当日数据）→ 刷新当日行情
    const dailyStockRefreshing = ref(false);
    async function refreshDailyStockRows() {
      if (briefCatActive.value) {
        if (!briefCatStocks.value || !briefCatStocks.value.length) { showToast('当前子类无成分股可刷新', 'warn'); return; }
        dailyStockRefreshing.value = true;
        try {
          await enrichStockList(briefCatStocks.value);
          showToast('成分股行情已刷新', 'success');
        } catch (e) {
          console.warn('子类成分股刷新失败', e);
          showToast('刷新失败，请重试', 'error');
        } finally {
          dailyStockRefreshing.value = false;
        }
      } else {
        dailyStockRefreshing.value = true;
        try {
          await refreshHotStocks();
        } finally {
          dailyStockRefreshing.value = false;
        }
      }
    }
    /**
     * 新闻追踪页「当日股票明细」工具栏「存为板块」按钮：
     * 把当前明细表（已按查询/排序后的 dailyStockRows）里的股票，作为子版块保存到「我的概念选股板块」。
     * 去重按代码；自动命名（子类/板块名·明细，否则 当日股票明细 + 时间戳），可到板块页改名。
     */
    function saveDailyAsSectorBoard() {
      const rows = dailyStockRows.value || [];
      if (!rows.length) { showToast('当前「股票明细」没有可保存的股票', 'error'); return; }
      const seen = new Set();
      const stocks = [];
      for (const s of rows) {
        const code = s.code;
        if (!code || seen.has(code)) continue;
        seen.add(code);
        stocks.push({
          code,
          name: s.name || '',
          dailyChange: (s.dailyChange != null) ? s.dailyChange
            : (s.changePercent != null ? s.changePercent : null)
        });
      }
      if (!stocks.length) { showToast('当前明细的股票缺少代码，无法保存', 'error'); return; }
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
      let label = '股票明细';
      let type = '当日明细';
      if (briefCatActive.value) { label = briefCatActive.value + '·明细'; type = '子类明细'; }
      else if (hotBoardActive.value) { label = hotBoardActive.value + '·明细'; type = '板块明细'; }
      const sector = {
        name: `${label}-${ts}`,
        bk: 'DAILY_' + Date.now(),
        type,
        date: Store.today(),
        stocks
      };
      Store.addSectorPool(sector);
      recomputePoolAvg(sector);
      showToast(`已保存「${sector.name}」共 ${stocks.length} 只到「我的概念选股板块」`, 'success');
    }
    /**
     * 把当前「板块成分股」列（filterPoolStocks：热门板块成分股 / 概念板块 / 股票池）整批，
     * 作为子版块添加到「我的概念选股板块」。点击入口：热门板块页板块成分股工具栏「刷新行情」左侧。
     * 命名沿用手头板块名（热门板块名 / 概念板块名 / 股票池名），到板块页可改名。
     */
    function saveFilterStocksToBoard() {
      const id = filterPanel.poolId;
      const pool = filterPoolStocks.value || [];
      if (!id) { showToast('请先在上方「板块筛选」选择板块，或点击热门板块载入成分股', 'error'); return; }
      if (!pool.length) { showToast('当前板块成分股为空，无可添加的股票', 'error'); return; }
      // 命名：优先用当前板块名
      let label = '';
      if (id === 'hot') label = hotBoardActive.value || '热门板块成分股';
      else if (id.startsWith('s-')) { const sp = (D.sectorPools || []).find(p => 's-' + p.id === id); label = sp ? sp.name : '概念板块成分股'; }
      else { const pp = (D.stockPools || []).find(p => 'p-' + p.id === id); label = pp ? pp.name : '股票池成分股'; }
      const seen = new Set();
      const stocks = [];
      for (const s of pool) {
        const code = s.code;
        if (!code || seen.has(code)) continue;
        seen.add(code);
        stocks.push({
          code,
          name: s.name || '',
          dailyChange: (s.dailyChange != null) ? s.dailyChange
            : (s.changePercent != null ? s.changePercent : null)
        });
      }
      if (!stocks.length) { showToast('当前板块成分股缺少股票代码，无法添加', 'error'); return; }
      const sector = {
        name: label,
        bk: 'CONST_' + Date.now(),
        type: '板块成分股',
        date: Store.today(),
        stocks
      };
      Store.addSectorPool(sector);
      recomputePoolAvg(sector);
      showToast(`已添加「${label}」共 ${stocks.length} 只到「我的概念选股板块」`, 'success');
    }
    // 当前选中的热门板块名（用于高亮与表头提示）
    const hotBoardActive = ref('');
    const hotBoardLoading = ref(false);
    // true=当前明细展示的是「单只个股」；false=展示的是「板块成分股」
    const hotDetailIsStock = ref(false);

    /**
     * 热门板块：点击子版块后的「去除股票」选项弹窗状态。
     * 四个子版块（当日热门板块 / 盘前热点板块 / 振幅板块 / 连板股票）共用这一份勾选，
     * 勾选结果在本次会话内记住，不必每次重选。
     */
    const hotExclude = reactive({
      show: false,
      label: '',
      kind: 'board',                                        // 'board' | 'stock'
      no301: false, no688: false, noBj: false, noST: false,  // 四种剔除规则
      pending: null                                         // 待载入的目标 { type, board|stock }
    });

    /**
     * 点击「当日热门板块」中的某个板块（入口）：
     * 先弹出「去除股票」选项，确认后再真正载入 —— 保证剔除发生在「筛选板块」出现内容之前。
     */
    function askHotExclude(payload) {
      if (!payload) return;
      if (payload.type === 'board' && (!payload.board || !payload.board.bk)) {
        showToast('该板块缺少板块代码，请重新「获取热门板块」', 'error');
        return;
      }
      if (payload.type === 'stock' && (!payload.stock || !payload.stock.code)) {
        showToast('该股票缺少代码，请点击「获取热门板块」或「刷新数据」重新加载', 'error');
        return;
      }
      hotExclude.pending = payload;
      hotExclude.kind = payload.type;
      hotExclude.label = payload.type === 'stock'
        ? (payload.stock.name || payload.stock.code)
        : payload.board.name;
      hotExclude.show = true;
    }
    function cancelHotExclude() {
      hotExclude.show = false;
      hotExclude.pending = null;
    }
    async function confirmHotExclude() {
      const p = hotExclude.pending;
      hotExclude.show = false;
      hotExclude.pending = null;
      if (!p) return;
      // 若上一批成分股仍在补全字段（hotBoardLoading=true），openHotBoard 会直接 return，
      // 用户会觉得「点了应用并载入却毫无反应」。这里先等它收尾，最多等 30s。
      var waited = 0;
      while (hotBoardLoading.value && waited < 30000) {
        await new Promise(function (r) { setTimeout(r, 200); });
        waited += 200;
      }
      if (hotBoardLoading.value) {
        showToast('上一批仍在加载中，请稍候再试', 'warn');
        return;
      }
      if (p.type === 'board') await openHotBoard(p.board);
      else await openHotStock(p.stock);
    }
    /**
     * 热门页「去除股票」规则判定。
     * 需求口径：去除301 = 代码以 301 开头；去除688 = 代码以 688 开头；
     * 去除北交所 = 4/8/92 开头；去除ST = 名称含 ST/*ST。
     */
    function hotExcluded(s) {
      if (!s) return false;
      const code = String(pureCode(s.code) || '');
      const name = String(s.name || '');
      if (hotExclude.no301 && /^301/.test(code)) return true;
      if (hotExclude.no688 && /^688/.test(code)) return true;
      if (hotExclude.noBj && /^(4|8|92)/.test(code)) return true;
      if (hotExclude.noST && /ST/i.test(name)) return true;
      return false;
    }

    /**
     * 退市 / 已进入退市整理期股票的判定（尾盘买入法筛选前剔除）。
     * 口径：
     *   ① 名称含「退」——A 股退市整理期与已退市股票的标准标记（如「退市XX」「XX退」「XX退1」）；
     *   ② 名称/行情无有效价格（现价为空或 ≤0）且无有效涨跌幅——退市股通常已无心价数据。
     * 命中任一条即视为退市股，在筛选时剔除。
     * @param {object} s 股票对象（需含 name / code，可选 todayPrice / price / dailyChange）
     * @returns {boolean}
     */
    function isDelistedStock(s) {
      if (!s) return false;
      const name = String(s.name || '').trim();
      // ① 名称含「退」（退市/退市整理期标准标记）
      if (/退/.test(name)) return true;
      // ② 无有效价格：现价缺失或 ≤0，且涨跌幅也无效 → 视为已无行情的退市股
      const price = Number(s.todayPrice != null ? s.todayPrice : (s.price != null ? s.price : NaN));
      const chg = Number(s.dailyChange != null ? s.dailyChange : (s.changePercent != null ? s.changePercent : NaN));
      if ((!isFinite(price) || price <= 0) && !isFinite(chg)) return true;
      return false;
    }

    /**
     * 点击「当日热门板块」中的某个板块：
     * 把该板块的全部成分股载入下方「当日股票明细」，字段与格式与筛选板块完全一致。
     */
    async function openHotBoard(b) {
      if (!b) return;
      if (!b.bk) {
        showToast('该板块缺少板块代码，请重新「获取热门板块」', 'error');
        return;
      }
      if (hotBoardLoading.value) return;
      hotBoardLoading.value = true;
      showToast(`正在获取「${b.name}」成分股...`, 'info');
      try {
        const all = await StockAPI.getSectorStocks(b.bk);
        if (!all || !all.length) {
          showToast('未获取到成分股（可能受网络限制），可稍后重试', 'error');
          return;
        }
        // 载入前先按弹窗勾选的规则剔除，避免先展示再删
        const list = all.filter(s => !hotExcluded({ code: s.code, name: s.name }));
        const removed = all.length - list.length;
        if (!list.length) {
          showToast('成分股已被所选「去除股票」规则全部剔除，请放宽条件后重试', 'error');
          return;
        }
        const daily = Store.getDailyStocks(hotDate.value);
        daily.stocks = list.map(s => {
          const ns = _newStock(s);
          ns.dailyChange = s.changePercent;
          ns.todayPrice = s.price;
          return ns;
        });
        hotBoardActive.value = b.name;
        hotDetailIsStock.value = false;
        // 联动：把成分股同时载入下方「筛选板块」列表（尊重「固定筛选」区间）
        if (!filterPanel.locked) resetHotFilterRanges();
        filterPanel.poolId = 'hot';
        hotFilterStocks.value = daily.stocks;
        showToast(`已载入「${b.name}」${daily.stocks.length} 只成分股`
          + (removed ? `（已剔除 ${removed} 只）` : '') + '，正在补全字段...', 'success');
        await refreshHotStocks();
      } catch (e) {
        console.warn('板块成分股获取失败', e);
        showToast('成分股获取失败，请重试', 'error');
      } finally {
        hotBoardLoading.value = false;
      }
    }

    /** 清除板块/个股选择，恢复当日新闻关联的股票 */
    function clearHotBoard() {
      hotBoardActive.value = '';
      hotDetailIsStock.value = false;
      hotFilterStocks.value = [];
      if (!filterPanel.locked) filterPanel.poolId = '';
      const daily = D.dailyData[hotDate.value];
      if (daily) daily.stocks = [];
      showToast('已清除选择', 'success');
    }

    /**
     * 点击「连板股票」中的某只个股：
     * 把该个股单独载入下方「当日股票明细」，字段与格式与筛选板块完全一致。
     * 与 openHotBoard（板块→成分股）互补：这里展示的是单只个股本身。
     */
    async function openHotStock(s) {
      if (!s) return;
      const code = s.code;
      if (!code) {
        showToast('该股票缺少代码，请点击「获取热门板块」或「刷新数据」重新加载', 'error');
        return;
      }
      // 与板块成分股同一套「去除股票」规则：勾选了规则且该股命中时，直接不载入
      if (hotExcluded({ code: code, name: s.name })) {
        showToast(`「${s.name || code}」命中所选「去除股票」规则，已跳过载入`, 'warn');
        return;
      }
      if (hotBoardLoading.value) return;
      hotBoardLoading.value = true;
      const label = s.name || code;
      showToast(`正在获取「${label}」的行情与财务数据...`, 'info');
      try {
        const daily = Store.getDailyStocks(hotDate.value);
        const ns = _newStock({ code, name: s.name });
        if (s.change != null) ns.dailyChange = s.change;
        daily.stocks = [ns];
        hotBoardActive.value = label;
        briefCatActive.value = '';   // batch55：热门个股点击载入时，清除新闻子类选择，保持两张表隔离
        hotDetailIsStock.value = true;
        // 联动：把个股同时载入下方「筛选板块」列表（尊重「固定筛选」区间）
        if (!filterPanel.locked) resetHotFilterRanges();
        filterPanel.poolId = 'hot';
        hotFilterStocks.value = daily.stocks;
        showToast(`已载入个股「${label}」，正在补全字段...`, 'success');
        await refreshHotStocks();
      } catch (e) {
        console.warn('个股载入失败', e);
        showToast('个股载入失败，请重试', 'error');
      } finally {
        hotBoardLoading.value = false;
      }
    }

    /**
     * 20261130a：产业投资表点击「上市公司」（名称 / 代码）→ 导航栏「板块成分」页展示该股详尽信息。
     * 复用已有的 openHotStock 单股明细链路：同一套指标列 + 同一轮行情/财务字段补全，
     * 不改变任何已冻结的打分、筛选、预测规则；仅做页面跳转与个股载入。
     */
    async function openIndStock(p) {
      if (!p) return;
      const code = pureCode(p.code);
      if (!code) {
        showToast('该产业投资项目未填写有效股票代码，无法查看个股明细', 'error');
        return;
      }
      goPage('filter');
      await openHotStock({ code: code, name: p.name || '' });
    }

    // 初始化时若有缓存的热门数据则恢复
    if (D.hotBoards && D.hotBoards.length) hotBoards.value = D.hotBoards;
    if (D.hotStocks && D.hotStocks.length) hotStocks.value = D.hotStocks;
    // 20261108d：恢复上次选中的「10日内 / 连板」口径
    if (D.lianbanTab === 'streak' || D.lianbanTab === 'days10') lianbanTab.value = D.lianbanTab;
    if (D.preMarketBoards && D.preMarketBoards.length) preMarketBoards.value = D.preMarketBoards;
    if (D.amplitudeBoards && D.amplitudeBoards.length) amplitudeBoards.value = D.amplitudeBoards;
    if (D.newListedStocks && D.newListedStocks.length) newListedStocks.value = D.newListedStocks;
    // 20261006h：三平台热度榜缓存恢复
    if (D.thsHotStocks && D.thsHotStocks.length) thsHotStocks.value = D.thsHotStocks;
    if (D.emHotStocks && D.emHotStocks.length) emHotStocks.value = D.emHotStocks;
    if (D.hotRankTab === 'ths' || D.hotRankTab === 'em') hotRankTab.value = D.hotRankTab;
    // 影响力事件：恢复上次选择的区域与排序口径，并加载对应事件（数据来自本地整理样例，非日期维度）
    if (D.inflRegion === 'cn' || D.inflRegion === 'us' || D.inflRegion === 'world') inflRegion.value = D.inflRegion;
    if (D.inflSortBy === 'people' || D.inflSortBy === 'investors' || D.inflSortBy === 'time' || D.inflSortBy === 'cnimp') inflSortBy.value = D.inflSortBy;
    // 20261108b：恢复「口径说明」的隐藏状态（用户上次点了隐藏，刷新后仍保持隐藏）
    if (typeof D.inflInfoHidden === 'boolean') inflInfoHidden.value = D.inflInfoHidden;
    loadInfluenceAsync();   // 20261117n：首屏即加载全网快照并按首报时间渲染
    // 未来事件（20261109a）：恢复子版块 / 排序口径 / 自动刷新设置 / 已见集合，并加载（首屏 seed 已见以免误标红），启动自动刷新轮询
    if (D.futureRegion === 'breaking' || D.futureRegion === 'future' || D.futureRegion === 'people') futureRegion.value = D.futureRegion;
    if (D.futureSortBy === 'date' || D.futureSortBy === 'investors' || D.futureSortBy === 'people' || D.futureSortBy === 'surge' || D.futureSortBy === 'time' || D.futureSortBy === 'cnimp') futureSortBy.value = D.futureSortBy;
    if (typeof D.futureAutoRefresh === 'boolean') futureAutoRefresh.value = D.futureAutoRefresh;
    if (D.futureRefreshMs) futureRefreshMs.value = D.futureRefreshMs;
    if (D.futureScope === 'all' || D.futureScope === 'cn' || D.futureScope === 'us' || D.futureScope === 'world') futureScope.value = D.futureScope;
    if (Array.isArray(D.futureSeenIds)) D.futureSeenIds.forEach(x => futureSeenIds.value.add(x));
    loadFutureData({ initial: true });
    startFutureAutoRefresh();
    // 同花顺热门板块（行业/概念）缓存恢复
    if (D.thsSectors && ((D.thsSectors.industries || []).length || (D.thsSectors.concepts || []).length)) thsSectors.value = D.thsSectors;
    // 20261108c：恢复上次选中的「行业 / 概念」Tab
    if (D.thsSectorTab === 'concept' || D.thsSectorTab === 'industry') thsSectorTab.value = D.thsSectorTab;

    // ===== 尾盘买入法筛选（batch19 + batch22）：对当前「当日股票明细」按 8 项条件筛选 =====
    // 条件：涨幅 3%-5% / 换手率 5%-10% / 量比 1.5-2.5 / 市值 50亿-200亿 /
    //       20日线以上 / 成交量持续放大 / 分时图在黄色均价线上方 / 尾盘回抽均价线
    // 数据口径：涨幅/换手率/市值/分时与尾盘用实时行情（均价代理）；均线与成交量用 20 日K线；
    // 量比用「今日量 / 交易分钟 ÷ 近5日均量 / 240」代理（软条件，仅展示不硬筛）。
    // batch22：已配置 AI 接口时，先算好每只候选的实时特征，交给 AI 按 8 项条件精准判定；
    //         未配置或 AI 不可用时，回退到上面的规则硬筛（逻辑不变）。
    const tailBuyList = ref([]);
    const tailBuyLoading = ref(false);
    const tailBuyTotal = ref(0);
    const tailBuyNote = ref('');
    /** 命中的尾盘买入法股票代码集合（用于在「筛选板块」表里标红命中行） */
    const tailBuyHit = reactive({ codes: {}, show: false });
    /** 从结果列表 / 原始对象列表里提取纯代码（去前缀），用于跨表匹配 */
    function tailBuyPureCode(x) {
      const c = String((x && (x.code || x)) || '').trim();
      return String(pureCode(c) || c);
    }
    /** 清空命中标记（每次开筛前调用，避免旧结果残留） */
    function clearTailBuyHits() {
      Object.keys(tailBuyHit.codes).forEach(k => { delete tailBuyHit.codes[k]; });
      tailBuyHit.show = false;
    }
    /** 把命中结果写入标记，供表格行标红 */
    function markTailBuyHits(list) {
      const arr = list || [];
      arr.forEach(x => { tailBuyHit.codes[tailBuyPureCode(x)] = true; });
      tailBuyHit.show = arr.length > 0;
    }
    /** 该行是否为尾盘买入法命中（供模板 :class 使用） */
    function isTailBuyHit(s) {
      if (!tailBuyHit.show || !s) return false;
      return !!tailBuyHit.codes[tailBuyPureCode(s)];
    }

    // ===== batch25：选股页「尾盘选股法」——对当前「概念选股板块详情」的成分股跑同一套 8 项条件 =====
    // 与热门板块页的 runTailBuyFilter 算法完全一致（同一套特征口径、同一套 AI/规则分支），
    // 只是作用对象不同：这里针对 sectorDetail.data.stocks（选股页当前打开的概念选股板块详情）。
    const sectorTailBuyList = ref([]);
    const sectorTailBuyLoading = ref(false);
    const sectorTailBuyTotal = ref(0);
    const sectorTailBuyNote = ref('');

    async function runTailBuyForSector() {
      if (sectorTailBuyLoading.value) return;
      const rawPool = ((sectorDetail.data && sectorDetail.data.stocks) || []).slice();
      const pool = rawPool.filter(x => !isDelistedStock(x));
      const delistedCnt = rawPool.length - pool.length;
      sectorTailBuyList.value = []; sectorTailBuyTotal.value = 0; sectorTailBuyNote.value = '';
      if (!rawPool.length) {
        showToast('当前概念选股板块还没有成分股：请先在上方搜索板块 / 语义搜索并打开板块详情，再点「尾盘选股法」', 'error');
        return;
      }
      if (!pool.length) {
        showToast(`候选股票均为退市股（已剔除 ${delistedCnt} 只），无可筛选标的`, 'error');
        return;
      }
      sectorTailBuyLoading.value = true;
      clearTailBuyHits();
      showToast(`尾盘选股法：范围 = 当前板块 ${rawPool.length} 只，正在联网取实时行情与 20 日K线…`
        + (delistedCnt ? `（已先剔除 ${delistedCnt} 只退市股）` : ''), 'info');
      try {
        const norm = (x) => StockAPI.inferPrefix(String((x && x.code) || ''));
        const codes = pool.map(norm).filter(Boolean);
        let qmap = {};
        try { qmap = await StockAPI.getQuotes(codes); } catch (e) { qmap = {}; }
        const end = fmtDate(new Date());
        const start = fmtDate(new Date(Date.now() - 40 * 86400000));
        const feats = [];
        for (const x of pool) {
          const ncode = norm(x);
          const q = (qmap && qmap[ncode]) || x;
          const change = Number(q.changePercent != null ? q.changePercent : x.dailyChange);
          const turnover = Number(q.turnover != null ? q.turnover : (x.turnover || NaN));
          const cap = Number(q.totalMarketCap != null ? q.totalMarketCap : (x.totalMarketCap || NaN));
          const price = Number(q.price != null ? q.price : x.todayPrice);
          const amount = Number(q.amount || 0);
          const vol = Number(q.volume || 0);
          const low = Number(q.low || 0);
          const avg = (amount > 0 && vol > 0) ? (amount * 100 / vol) : 0;
          const aboveAvg = avg > 0 && price > avg;
          const pullback = avg > 0 && low < avg && price >= avg;
          let aboveMa = false, volRising = false, ma20 = NaN, vr = null, klineOk = true;
          let kline = [];
          try { kline = await StockAPI.getKline(ncode, start, end, 30); } catch (e) { kline = []; }
          if (!kline || kline.length < 20) { klineOk = false; }
          else {
            const closes = kline.map(k => Number(k.close));
            const vols = kline.map(k => Number(k.volume));
            ma20 = closes.slice(-20).reduce((a, b) => a + b, 0) / 20;
            aboveMa = price > ma20;
            const vN = vols[vols.length - 1], v1 = vols[vols.length - 2], v2 = vols[vols.length - 3];
            volRising = vN > v1 && v1 > v2;
            try {
              const now = new Date();
              let mins = now.getHours() * 60 + now.getMinutes() - (9 * 60 + 30);
              if (now.getHours() >= 12) mins -= 60;
              mins = Math.max(1, mins);
              const avg5 = vols.slice(-6, -1).reduce((a, b) => a + b, 0) / 5;
              if (avg5 > 0) vr = (vN / mins) / (avg5 / 240);
            } catch (e) {}
          }
          feats.push({ code: ncode, name: x.name || q.name || ncode, change, turnover, cap, price, ma20, aboveAvg, pullback, aboveMa, volRising, vr, klineOk });
        }
        sectorTailBuyTotal.value = pool.length;
        const fmtN = (x, d) => (isFinite(x) ? x.toFixed(d) : 'NA');
        const mkResult = (f) => ({
          code: f.code, name: f.name, changePercent: f.change,
          tip: `涨幅 ${fmtN(f.change, 2)}% · 换手 ${fmtN(f.turnover, 2)}% · 市值 ${fmtN(f.cap, 0)}亿`
            + (f.vr != null ? ` · 量比 ${fmtN(f.vr, 2)}` : '') + ` · 现价 ${fmtN(f.price, 2)} / 20日线 ${fmtN(f.ma20, 2)}`
        });
        // ① AI 精准筛选（与热门板块页同一口径）
        if (aiConfigured.value) {
          const pick = feats.slice(0, 50);
          const table = pick.map(f =>
            `${f.code} ${f.name} 涨幅=${fmtN(f.change, 2)}% 换手=${fmtN(f.turnover, 2)}% 市值=${fmtN(f.cap, 0)}亿 均价线上方=${f.aboveAvg ? '是' : '否'} 尾盘回抽=${f.pullback ? '是' : '否'} 20日线上方=${f.aboveMa ? '是' : '否'} 量能递增=${f.volRising ? '是' : '否'} 量比=${fmtN(f.vr, 2)}`
          ).join('\n');
          const sys = '你是资深 A 股量化选股助手，只依据下面给定的实时特征严格判定，不臆造数据、不列出特征表以外的股票。';
          const user = '尾盘买入法 8 项条件：①涨幅 3%-5% ②换手率 5%-10% ③市值 50亿-200亿 ④分时图在黄色均价线上方 ⑤尾盘回抽均价线 ⑥股价在 20 日线以上 ⑦近 3 日成交量持续放大 ⑧量比 1.5-2.5（量比仅供参考，不硬筛）。\n\n下面是候选股票的实时特征（已算好），请只保留**同时满足 ①②④⑤⑥⑦** 的股票（③市值若轻微超范围可放宽到 40亿-220亿，但需在 reason 里说明；⑧量比仅参考）：\n\n' + table + '\n\n请严格只输出一个 JSON 对象：{"pass":["股票代码",...],"reason":"一句话说明筛选口径与放宽项"}。不要输出 JSON 以外的任何内容。';
          const res = await callOpenAICompat([{ role: 'system', content: sys }, { role: 'user', content: user }], { timeoutMs: 60000, maxTokens: 500 });
          const byCode = {}; feats.forEach(f => { byCode[f.code] = f; });
          let passCodes = [];
          if (res.ok) {
            try {
              const m = res.content.match(/\{[\s\S]*\}/);
              const o = m ? JSON.parse(m[0]) : null;
              passCodes = (o && Array.isArray(o.pass)) ? o.pass.map(String) : [];
              sectorTailBuyNote.value = (o && o.reason ? o.reason : 'AI 精准筛选');
            } catch (e) { sectorTailBuyNote.value = 'AI 返回解析失败，已回退规则筛选'; }
          } else { sectorTailBuyNote.value = 'AI 筛选不可用（' + res.error + '），已回退规则筛选'; }
          const results = passCodes.map(c => byCode[c]).filter(Boolean).map(mkResult);
          sectorTailBuyList.value = results;
          markTailBuyHits(results);
          showToast(`AI 尾盘选股命中 ${results.length} 只（已在板块成分股中标红）`, results.length ? 'success' : 'info');
          return;
        }
        // ② 规则法
        const realtime = feats.filter(f =>
          f.change >= 3 && f.change <= 5 && f.turnover >= 5 && f.turnover <= 10
          && f.cap >= 50 && f.cap <= 200 && f.aboveAvg && f.pullback);
        if (!realtime.length) {
          sectorTailBuyNote.value = '实时行情条件（涨幅3-5% / 换手率5-10% / 市值50-200亿 / 分时均价线上方 / 尾盘回抽）无命中';
          showToast('尾盘选股法：实时行情条件无命中', 'info');
          return;
        }
        const results = [];
        let noKline = 0;
        for (const f of realtime) {
          if (!f.klineOk) { noKline++; continue; }
          if (!(f.aboveMa && f.volRising)) continue;
          results.push(mkResult(f));
        }
        sectorTailBuyList.value = results;
        markTailBuyHits(results);
        const delistedTag = delistedCnt ? `已剔除 ${delistedCnt} 只退市股 · ` : '';
        if (noKline) sectorTailBuyNote.value = delistedTag + `${noKline} 只因K线不足 20 日跳过（上市未满 20 日）`;
        else if (!results.length) sectorTailBuyNote.value = delistedTag + '均线 / 成交量条件无命中';
        else sectorTailBuyNote.value = delistedCnt ? `已剔除 ${delistedCnt} 只退市股` : '';
        showToast(`尾盘选股法：命中 ${results.length} 只（已在板块成分股中标红）`, results.length ? 'success' : 'info');
      } catch (e) {
        console.warn('尾盘选股法筛选失败', e);
        showToast('尾盘选股法筛选失败：' + (e && e.message ? e.message : e), 'error');
      } finally {
        sectorTailBuyLoading.value = false;
      }
    }
    /** 清空选股页尾盘选股法结果（切换板块详情时调用，避免旧结果残留） */
    function clearSectorTailBuy() {
      sectorTailBuyList.value = []; sectorTailBuyTotal.value = 0; sectorTailBuyNote.value = '';
      clearTailBuyHits();
    }

    async function runTailBuyFilter() {
      if (tailBuyLoading.value) return;
      // 筛选范围 = 下方「板块成分股」成分表**当前实际显示的**股票。
      // batch27 修复：原来直接读 hotFilterStocks，只覆盖「热门板块 / 全A筛选」这一条载入路径；
      // 当用户通过尾盘面板的「筛选板块」下拉选了「我的概念选股板块」（poolId = 's-<id>'）时，
      // 成分表能显示（filterPoolStocks 的 's-<id>' 分支），但 hotFilterStocks 仍为空 →
      // 误报「暂无股票」。现改为统一取 filterPoolStocks（已支持 hot / s-<id> / p-<id> 三种来源），
      // 与成分表所见完全一致。
      const rawPool = (filterPoolStocks.value || []).slice();
      // 兜底：若 poolId 未设置但 hotFilterStocks 有数据（历史路径），仍按热门明细筛选
      if (!rawPool.length && (hotFilterStocks.value || []).length) {
        rawPool.push(...hotFilterStocks.value);
      }
      // 筛选前先剔除退市股票（名称含「退」或已无有效行情），避免退市股进入候选
      const pool = rawPool.filter(s => !isDelistedStock(s));
      const delistedCnt = rawPool.length - pool.length;
      clearTailBuyHits();
      if (!rawPool.length) {
        tailBuyList.value = []; tailBuyTotal.value = 0; tailBuyNote.value = '';
        showToast('「板块成分股」暂无股票：请先用上方「筛选板块」下拉选择板块（或在热门板块页点板块 / 个股载入成分股），再开始筛选', 'error');
        return;
      }
      if (!pool.length) {
        tailBuyList.value = []; tailBuyTotal.value = 0; tailBuyNote.value = '';
        showToast(`候选股票均为退市股（已剔除 ${delistedCnt} 只），无可筛选标的`, 'error');
        return;
      }
      const scopeTag = `板块成分股${rawPool.length} 只`;
      tailBuyLoading.value = true;
      tailBuyList.value = []; tailBuyNote.value = '';
      showToast(`尾盘买入法：范围 = ${scopeTag}，正在联网取实时行情与 20 日K线…`
        + (delistedCnt ? `（已先剔除 ${delistedCnt} 只退市股）` : ''), 'info');
      try {
        const norm = (s) => StockAPI.inferPrefix(String((s && s.code) || ''));
        const codes = pool.map(norm).filter(Boolean);
        let qmap = {};
        try { qmap = await StockAPI.getQuotes(codes); } catch (e) { qmap = {}; }
        // 1) 给每只候选计算 8 项实时特征向量（与规则法同口径，一次性算好，AI 与规则法共用）
        const end = fmtDate(new Date());
        const start = fmtDate(new Date(Date.now() - 40 * 86400000));
        const feats = [];
        for (const s of pool) {
          const ncode = norm(s);
          const q = (qmap && qmap[ncode]) || s;
          const change = Number(q.changePercent != null ? q.changePercent : s.dailyChange);
          const turnover = Number(q.turnover != null ? q.turnover : (s.turnover || NaN));
          const cap = Number(q.totalMarketCap != null ? q.totalMarketCap : (s.totalMarketCap || NaN)); // 亿
          const price = Number(q.price != null ? q.price : s.todayPrice);
          const amount = Number(q.amount || 0);   // 万
          const vol = Number(q.volume || 0);       // 手
          const low = Number(q.low || 0);
          const avg = (amount > 0 && vol > 0) ? (amount * 100 / vol) : 0;  // 当日均价（元）
          const aboveAvg = avg > 0 && price > avg;                  // 分时图在黄色均价线上方
          const pullback = avg > 0 && low < avg && price >= avg;    // 尾盘回抽均价线
          let aboveMa = false, volRising = false, ma20 = NaN, vr = null, klineOk = true;
          let kline = [];
          try { kline = await StockAPI.getKline(ncode, start, end, 30); } catch (e) { kline = []; }
          if (!kline || kline.length < 20) { klineOk = false; }
          else {
            const closes = kline.map(k => Number(k.close));
            const vols = kline.map(k => Number(k.volume));
            ma20 = closes.slice(-20).reduce((a, b) => a + b, 0) / 20;
            aboveMa = price > ma20;                       // 20日线以上
            const vN = vols[vols.length - 1], v1 = vols[vols.length - 2], v2 = vols[vols.length - 3];
            volRising = vN > v1 && v1 > v2;               // 成交量持续放大（近 3 日递增）
            try {
              const now = new Date();
              let mins = now.getHours() * 60 + now.getMinutes() - (9 * 60 + 30);
              if (now.getHours() >= 12) mins -= 60;       // 扣除午休
              mins = Math.max(1, mins);
              const avg5 = vols.slice(-6, -1).reduce((a, b) => a + b, 0) / 5;
              if (avg5 > 0) vr = (vN / mins) / (avg5 / 240);  // 量比代理
            } catch (e) {}
          }
          feats.push({ code: ncode, name: s.name || q.name || ncode, change, turnover, cap, price, ma20, aboveAvg, pullback, aboveMa, volRising, vr, klineOk });
        }
        tailBuyTotal.value = pool.length;
        const fmtN = (x, d) => (isFinite(x) ? x.toFixed(d) : 'NA');
        // 2) 已配置 AI 接口 → 交 AI 按 8 项条件精准判定
        if (aiConfigured.value) {
          const pick = feats.slice(0, 50);
          const usedCap = feats.length > 50;
          const table = pick.map(f =>
            `${f.code} ${f.name} 涨幅=${fmtN(f.change, 2)}% 换手=${fmtN(f.turnover, 2)}% 市值=${fmtN(f.cap, 0)}亿 均价线上方=${f.aboveAvg ? '是' : '否'} 尾盘回抽=${f.pullback ? '是' : '否'} 20日线上方=${f.aboveMa ? '是' : '否'} 量能递增=${f.volRising ? '是' : '否'} 量比=${fmtN(f.vr, 2)}`
          ).join('\n');
          const sys = '你是资深 A 股量化选股助手，只依据下面给定的实时特征严格判定，不臆造数据、不列出特征表以外的股票。';
          const user = '尾盘买入法 8 项条件：①涨幅 3%-5% ②换手率 5%-10% ③市值 50亿-200亿 ④分时图在黄色均价线上方 ⑤尾盘回抽均价线 ⑥股价在 20 日线以上 ⑦近 3 日成交量持续放大 ⑧量比 1.5-2.5（量比仅供参考，不硬筛）。\n\n下面是候选股票的实时特征（已算好），请只保留**同时满足 ①②④⑤⑥⑦** 的股票（③市值若轻微超范围可放宽到 40亿-220亿，但需在 reason 里说明；⑧量比仅参考）：\n\n' + table + '\n\n请严格只输出一个 JSON 对象：{"pass":["股票代码",...],"reason":"一句话说明筛选口径与放宽项"}。不要输出 JSON 以外的任何内容。';
          const res = await callOpenAICompat([
            { role: 'system', content: sys },
            { role: 'user', content: user }
          ], { timeoutMs: 60000, maxTokens: 500 });
          const byCode = {};
          feats.forEach(f => { byCode[f.code] = f; });
          let passCodes = [];
          if (res.ok) {
            try {
              const m = res.content.match(/\{[\s\S]*\}/);
              const o = m ? JSON.parse(m[0]) : null;
              passCodes = (o && Array.isArray(o.pass)) ? o.pass.map(String) : [];
              tailBuyNote.value = `范围：概念选股板块（${scopeTag}） · ` + (o && o.reason ? o.reason : 'AI 精准筛选')
                + (usedCap ? '（候选超 50 只，已对前 50 只精筛）' : '');
            } catch (e) {
              passCodes = [];
              tailBuyNote.value = `范围：概念选股板块（${scopeTag}） · AI 返回解析失败，已回退规则筛选`;
            }
          } else {
            tailBuyNote.value = `范围：概念选股板块（${scopeTag}） · AI 筛选不可用（` + res.error + '），已回退规则筛选';
          }
          const results = passCodes.map(c => byCode[c]).filter(Boolean).map(f => ({
            code: f.code, name: f.name, changePercent: f.change,
            tip: `涨幅 ${fmtN(f.change, 2)}% · 换手 ${fmtN(f.turnover, 2)}% · 市值 ${fmtN(f.cap, 0)}亿`
              + (f.vr != null ? ` · 量比 ${fmtN(f.vr, 2)}` : '') + ` · 现价 ${fmtN(f.price, 2)} / 20日线 ${fmtN(f.ma20, 2)}`
          }));
          tailBuyList.value = results;
          markTailBuyHits(results);
          showToast(`AI 精准筛选命中 ${results.length} 只（已在下表标红）`, results.length ? 'success' : 'info');
          return;
        }
        // 3) 规则法（未配置 AI 时回退，与 batch19 原逻辑一致）
        const realtime = feats.filter(f =>
          f.change >= 3 && f.change <= 5 && f.turnover >= 5 && f.turnover <= 10
          && f.cap >= 50 && f.cap <= 200 && f.aboveAvg && f.pullback);
        if (!realtime.length) {
          tailBuyNote.value = '实时行情条件（涨幅3-5% / 换手率5-10% / 市值50-200亿 / 分时均价线上方 / 尾盘回抽）无命中';
          showToast('尾盘买入法：实时行情条件无命中', 'info');
          return;
        }
        const results = [];
        let noKline = 0;
        for (const f of realtime) {
          if (!f.klineOk) { noKline++; continue; }
          if (!(f.aboveMa && f.volRising)) continue;
          results.push({
            code: f.code, name: f.name, changePercent: f.change,
            tip: `涨幅 ${fmtN(f.change, 2)}% · 换手 ${fmtN(f.turnover, 2)}% · 市值 ${fmtN(f.cap, 0)}亿`
              + (f.vr != null ? ` · 量比 ${fmtN(f.vr, 2)}` : '') + ` · 现价 ${fmtN(f.price, 2)} / 20日线 ${fmtN(f.ma20, 2)}`
          });
        }
        tailBuyList.value = results;
        markTailBuyHits(results);
        const delistedTag = `范围：概念选股板块（${scopeTag}） · ` + (delistedCnt ? `已剔除 ${delistedCnt} 只退市股 · ` : '');
        if (noKline) tailBuyNote.value = delistedTag + `${noKline} 只因K线不足 20 日跳过（上市未满 20 日）`;
        else if (!results.length) tailBuyNote.value = delistedTag + '均线 / 成交量条件无命中';
        else tailBuyNote.value = delistedCnt ? `已剔除 ${delistedCnt} 只退市股` : '';
        showToast(`尾盘买入法：命中 ${results.length} 只${delistedCnt ? `（已剔除 ${delistedCnt} 只退市股）` : ''}`, results.length ? 'success' : 'info');
      } catch (e) {
        console.warn('尾盘买入法筛选失败', e);
        showToast('尾盘买入法筛选失败：' + (e && e.message ? e.message : e), 'error');
      } finally {
        tailBuyLoading.value = false;
      }
    }

    // ===== 尾盘买入法 · 对 A 股全部股票筛选（先弹窗选剔除规则，再全网拉取并载入「筛选板块」） =====
    // 需求：对 A 股所有股票进行筛选，筛选前弹窗提示，可去除①北交所 ②688开头 ③科创板 ④创业板 ⑤ST股；
    // 符合条件的股票放进下方「板块成分股」显示。
    const allAFilter = reactive({
      show: false,
      loading: false,
      // 剔除规则（默认全部勾选，符合「先剔除」的诉求；会话内记住）
      noBj: true,        // 去除北交所（4/8/92 开头）
      no688: true,       // 去除 688 开头
      noStar: true,      // 去除科创板（688/689）
      noChiNext: true,   // 去除创业板（300/301）
      noST: true         // 去除 ST/*ST
    });
    /** 打开「对 A 股全部股票筛选」弹窗（筛选前提示） */
    function askAllAFilter() {
      if (allAFilter.loading) return;
      allAFilter.show = true;
    }
    // ===== batch26：尾盘买入法面板内的「筛选板块」下拉 =====
    // 需求：把原「🌐 对A股全部股票筛选」按钮改为下拉菜单；下拉列出「我的概念选股板块」的各板块，
    // 选中后该板块成分股直接展示在下方成分表（sortedFilterStocks）中。
    // batch27：按用户要求去除「全市场」项，下拉只剩「我的概念选股板块」。
    // （askAllAFilter / confirmAllAFilter 保留为内部能力，当前无 UI 入口调用。）
    const tailPoolPick = ref('');
    function onTailPoolChange() {
      const v = tailPoolPick.value;
      if (!v) {
        // 取消选择：清空成分表
        filterPanel.poolId = '';
        hotFilterStocks.value = [];
        tailBuyList.value = []; tailBuyTotal.value = 0; tailBuyNote.value = '';
        clearTailBuyHits();
        return;
      }
      // 我的概念选股板块：直接把 poolId 指到该板块，成分表自动渲染其成分股（filterPoolStocks 已支持 's-<id>'）
      if (!filterPanel.locked) resetHotFilterRanges();
      filterPanel.poolId = v;
      const sp = (D.sectorPools || []).find(p => 's-' + p.id === v);
      const n = sp ? (sp.stocks || []).length : 0;
      // 让「板块成分股」表所在面板同步滚动可见（与栏目联动）
      hotBoardActive.value = sp ? sp.name : '';
      tailBuyList.value = []; tailBuyTotal.value = 0; tailBuyNote.value = '';
      clearTailBuyHits();
      if (sp && !n) {
        showToast(`「${sp.name}」暂无成分股：请到「选股」页打开该板块并补充成分股`, 'error');
      } else if (sp) {
        showToast(`已载入「${sp.name}」成分股 ${n} 只，显示在下方成分表`, 'success');
      }
    }
    function cancelAllAFilter() { allAFilter.show = false; }
    /**
     * A 股全网筛选：拉取全部 A 股 → 按弹窗勾选的规则剔除 → 载入下方「板块成分股」。
     * 与「热门板块」载入成分股同一套写入路径（hotFilterStocks + Store daily stocks），
     * 保证字段与格式完全一致。
     */
    async function confirmAllAFilter() {
      allAFilter.show = false;
      if (allAFilter.loading) return;
      allAFilter.loading = true;
      tailBuyLoading.value = true;   // 复用尾盘面板的 loading 展示
      hotFilterStocks.value = [];
      tailBuyList.value = []; tailBuyTotal.value = 0; tailBuyNote.value = '';
      showToast('正在拉取 A 股全部股票行情…', 'info');
      try {
        const all = await StockAPI.getAllAStocks((done, total) => {
          if (done % 500 === 0) showToast(`正在拉取 A 股全部股票… ${done}/${total}`, 'info');
        });
        if (!all || !all.length) {
          showToast('未获取到 A 股行情（可能受网络/接口限流），请稍后重试', 'error');
          return;
        }
        // 剔除规则判定（代码前缀 + 名称 + 退市）
        const excluded = (s) => {
          const pure = String(pureCode(s.code) || '');
          const name = String(s.name || '');
          if (isDelistedStock({ name: name, code: s.code, price: s.price, changePercent: s.changePercent })) return true; // 退市股始终剔除
          if (allAFilter.noBj && /^(4|8|92)/.test(pure)) return true;
          if (allAFilter.noStar && /^(688|689)/.test(pure)) return true;
          if (allAFilter.no688 && /^688/.test(pure)) return true;
          if (allAFilter.noChiNext && /^(300|301)/.test(pure)) return true;
          if (allAFilter.noST && /ST/i.test(name)) return true;
          return false;
        };
        const list = all.filter(s => !excluded(s));
        const removed = all.length - list.length;
        if (!list.length) {
          showToast('全部股票均被所选规则剔除，请放宽条件后重试', 'error');
          return;
        }
        // 载入「板块成分股」，字段与热门板块成分股一致
        const daily = Store.getDailyStocks(hotDate.value);
        daily.stocks = list.map(s => {
          const ns = _newStock(s);
          ns.dailyChange = s.changePercent;
          ns.todayPrice = s.price;
          if (s.marketCap != null) ns.totalMarketCap = s.marketCap;
          return ns;
        });
        hotBoardActive.value = `A股全部（剔除后 ${list.length} 只）`;
        hotDetailIsStock.value = false;
        if (!filterPanel.locked) resetHotFilterRanges();
        filterPanel.poolId = 'hot';
        tailPoolPick.value = '__allA__';   // batch26：同步尾盘面板下拉显示
        hotFilterStocks.value = daily.stocks;
        showToast(`A 股全部筛选完成：保留 ${list.length} 只（已剔除 ${removed} 只），已载入「板块成分股」`, 'success');
        // 复用既有补全逻辑刷新字段
        await refreshHotStocks();
      } catch (e) {
        console.warn('A 股全部筛选失败', e);
        showToast('A 股全部筛选失败：' + (e && e.message ? e.message : e), 'error');
      } finally {
        allAFilter.loading = false;
        tailBuyLoading.value = false;
      }
    }

    // ============================================================
    //  筛选板块（热门板块页 · 板块筛选 + 市值比区间筛选）
    // ============================================================
    const filterPanel = reactive({
      show: false,
      poolId: '',       // 's-板块id' 或 'p-股票池id'
      locked: false,      // 是否固定筛选区间（切换板块/重置时保持不变）
      pbMin: null, pbMax: null,   // 市净率区间
      pkMin: null, pkMax: null,   // 市扣率区间
      prMin: null, prMax: null,   // 市营率区间
      q24Min: null, q24Max: null,   // 24营率区间
      q24kMin: null, q24kMax: null, // 24扣率区间
      posMin: null, posMax: null,   // 正数统计区间（今涨跌→扣非环比 中为正的字段个数）
      autoCalc: { key: 'valuation', op1: 'gt', num1: null, conn: 'and', op2: 'lt', num2: null },  // 自动计算筛选（原「比值筛选」升级）
      industry: '',                  // 行业筛选（单选下拉，兼容旧值）
      industries: [],                // 行业筛选（多选勾选，与 sector 详情一致；勾选优先于 industry）
      mainBusiness: ''               // 主业产品筛选：关键字模糊匹配「主业与主要产品」文本，'' 表示不限
    });
    const filterIndustryOpen = ref(false); // 筛选栏「行业」勾选下拉是否展开
    // 各表初始列宽（px）：与 STOCK_COLUMNS 宽度一一对应（见下方 SORT_STATES 之后的定义）。

    // 列宽拖拽调整（鼠标拖动非冻结列右边缘）。通用：传入表格选择器、对应的存储键、
    // 以及初始列宽数组，以便「筛选板块」与「概念板块详情弹窗」各自独立保存列宽，
    // 且首次打开即有贴合内容的合理初始宽度。
    /**
     * 按 <colgroup> 各列「实际宽度」累加，动态写入冻结列的 left 偏移。
     * 冻结列宽度可被用户拖拽改变，若 left 仍用硬编码值，就会出现表头与内容错位、
     * 冻结列相互重叠或与滚动列之间留出无法消除的空档——故每次列宽变化后都必须同步。
     */
    function syncStickyOffsets(table) {
      if (!table) return;
      const cols = table.querySelectorAll('colgroup col');
      if (!cols.length) return;
      let acc = 0;
      for (let i = 0; i < cols.length; i++) {
        const cells = table.querySelectorAll('.col-sticky-' + i);
        if (!cells.length) break;                 // 已越过最后一个冻结列
        const left = acc + 'px';
        cells.forEach(c => { c.style.left = left; });
        acc += parseFloat(cols[i].style.width) || cols[i].getBoundingClientRect().width || 0;
      }
    }

    function initColResize(tableSelector, storageKey, defaultWidths) {
      const table = document.querySelector(tableSelector);
      if (!table) return;
      const header = table.querySelector('thead tr');
      if (!header) return;
      const ths = [...header.children];
      const thead = table.querySelector('thead');
      let colgroup = table.querySelector('colgroup');
      if (!colgroup) { colgroup = document.createElement('colgroup'); table.insertBefore(colgroup, thead); }
      const saved = Store.data[storageKey] || {};
      ths.forEach((th, i) => {
        // 列宽按「列 key」存储（而非索引），这样重排列后已保存的自定义宽度仍能正确对应到列
        const m = th.className.match(/col-([A-Za-z0-9_]+)/);
        const key = th.getAttribute('data-colkey') || (m ? m[1] : null);
        let col = colgroup.children[i];
        if (!col) { col = document.createElement('col'); colgroup.appendChild(col); }
        if (key) col.setAttribute('data-colkey', key);
        let w;
        if (key != null && saved[key] != null) w = saved[key];
        else if (defaultWidths && defaultWidths[i] != null) w = defaultWidths[i];
        else w = Math.round(th.getBoundingClientRect().width);
        col.style.width = w + 'px';
      });
      while (colgroup.children.length > ths.length) colgroup.removeChild(colgroup.lastChild);
      const applyTotal = () => {
        let total = 0;
        [...colgroup.children].forEach(c => { total += parseFloat(c.style.width) || 0; });
        table.style.width = total + 'px';
        // 表格总宽变化后，同步刷新屏幕最下方横向滚动条的可滚动宽度
        if (window.__ghostSync) window.__ghostSync();
      };
      applyTotal();
      syncStickyOffsets(table);
      ths.forEach((th, i) => {
        // 冻结列同样可拖拽调宽（拖后由 syncStickyOffsets 实时重算 left，保证不错位）
        if (th.querySelector('.col-resize-handle')) return;
        const h = document.createElement('div');
        h.className = 'col-resize-handle';
        h.addEventListener('mousedown', e => startColResize(e, i, table, applyTotal, storageKey));
        th.appendChild(h);
      });
    }
    function startColResize(e, colIndex, table, applyTotal, storageKey) {
      e.preventDefault(); e.stopPropagation();
      const col = table.querySelector('colgroup').children[colIndex];
      const startX = e.clientX;
      const startW = parseFloat(col.style.width) || 80;
      const colKey = col.getAttribute('data-colkey');
      const onMove = ev => {
        const w = Math.max(40, startW + (ev.clientX - startX));
        col.style.width = w + 'px';
        applyTotal();
        syncStickyOffsets(table);
      };
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        const widths = Object.assign({}, Store.data[storageKey] || {});
        if (colKey != null) widths[colKey] = parseFloat(col.style.width);
        else widths[colIndex] = parseFloat(col.style.width);
        Store.data[storageKey] = widths;
        Store.saveNow();   // 立即落盘，避免刷新后列宽丢失
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    }
    /** 当前板块成分股涉及的全部行业（去重、中文排序），供行业下拉筛选 */
    const filterIndustries = computed(() => {
      const set = new Set();
      filterPoolStocks.value.forEach(s => set.add(s.industry || '未知'));
      return [...set].sort((a, b) => String(a).localeCompare(String(b), 'zh-CN'));
    });
    function openFilterPanel() {
      filterPanel.show = true;
    }
    /** 一键固定/取消固定筛选区间：固定后切换板块、重置均不再清空已填的区间值 */
    function toggleFilterLock() {
      filterPanel.locked = !filterPanel.locked;
      if (filterPanel.locked) {
        showToast('已固定筛选区间，切换板块/重置将保留当前区间', 'success');
      } else {
        showToast('已取消固定筛选区间', 'info');
      }
    }
    function resetFilter() {
      if (filterPanel.locked) {
        showToast('筛选区间已固定，请先点击「固定筛选」解锁后再重置', 'error');
        return;
      }
      filterPanel.poolId = '';
      filterPanel.pbMin = null; filterPanel.pbMax = null;
      filterPanel.pkMin = null; filterPanel.pkMax = null;
      filterPanel.prMin = null; filterPanel.prMax = null;
      filterPanel.q24Min = null; filterPanel.q24Max = null;
      filterPanel.q24kMin = null; filterPanel.q24kMax = null;
      filterPanel.posMin = null; filterPanel.posMax = null;
      filterPanel.autoCalc = { key: 'valuation', op1: 'gt', num1: null, conn: 'and', op2: 'lt', num2: null }; filterPanel.industry = '';
      filterPanel.industries = []; filterPanel.mainBusiness = '';
      hotFilterStocks.value = [];   // 同步清空热门板块联动的筛选列表
    }
    /** 切换板块后重置区间筛选；若已固定则保留区间 */
    function applyFilterPool() {
      if (filterPanel.locked) return;
      filterPanel.pbMin = null; filterPanel.pbMax = null;
      filterPanel.pkMin = null; filterPanel.pkMax = null;
      filterPanel.prMin = null; filterPanel.prMax = null;
      filterPanel.q24Min = null; filterPanel.q24Max = null;
      filterPanel.q24kMin = null; filterPanel.q24kMax = null;
      filterPanel.posMin = null; filterPanel.posMax = null;
      filterPanel.autoCalc = { key: 'valuation', op1: 'gt', num1: null, conn: 'and', op2: 'lt', num2: null }; filterPanel.industry = '';
      filterPanel.industries = []; filterPanel.mainBusiness = '';
    }
    /** 切换热门板块时清空筛选区间（不触碰 poolId，由调用方设置）；调用方需自行判断「固定筛选」开关 */
    function resetHotFilterRanges() {
      filterPanel.pbMin = null; filterPanel.pbMax = null;
      filterPanel.pkMin = null; filterPanel.pkMax = null;
      filterPanel.prMin = null; filterPanel.prMax = null;
      filterPanel.q24Min = null; filterPanel.q24Max = null;
      filterPanel.q24kMin = null; filterPanel.q24kMax = null;
      filterPanel.posMin = null; filterPanel.posMax = null;
      filterPanel.autoCalc = { key: 'valuation', op1: 'gt', num1: null, conn: 'and', op2: 'lt', num2: null }; filterPanel.industry = '';
      filterPanel.industries = []; filterPanel.mainBusiness = '';
    }
    /** 区间判断工具：v 在 [min,max] 内（含边界），边界均为空则不限（含 null） */
    function inRange(v, min, max) {
      if (min == null && max == null) return true;   // 未设边界，全部通过
      if (v == null || isNaN(v)) return false;
      if (min != null && v < min) return false;
      if (max != null && v > max) return false;
      return true;
    }
    /** 所选板块的所有原始股票 */
    const filterPoolStocks = computed(() => {
      const id = filterPanel.poolId;
      if (!id) return [];
      if (id === 'hot') return hotFilterStocks.value;   // 点击热门板块 4 子版块载入的成分股
      if (id.startsWith('s-')) {
        const sp = (D.sectorPools || []).find(p => 's-' + p.id === id);
        return sp ? (sp.stocks || []) : [];
      }
      const pp = (D.stockPools || []).find(p => 'p-' + p.id === id);
      return pp ? (pp.stocks || []) : [];
    });
    /**
     * 通用区间/比值/行业筛选：对单只股票 s 应用筛选对象 f。
     * f 需包含 pbMin/pbMax/pkMin/pkMax/prMin/prMax/q24Min/q24Max/q24kMin/q24kMax/
     * posMin/posMax/autoCalc/industry。筛选板块与板块详情共用同一套规则。
     */
    /** 自动计算字段取值（被「自动计算筛选」使用）。无数据/无法计算返回 null。 */
    function autoCalcValue(s, key) {
      if (key === 'valuation') return (s.q24Rev != null && s.q24Kcf != null) ? +((s.q24Rev + s.q24Kcf) / 2).toFixed(2) : null;
      if (key === 'diff924Val') return (s.change924 != null && s.q24Rev != null && s.q24Kcf != null) ? +(s.change924 - (s.q24Rev + s.q24Kcf) / 2).toFixed(2) : null;
      if (key === 'change924') return s.change924;
      if (key === 'yearChange') return s.yearChange;
      if (key === 'distToYearHigh') return poolVal(s, 'distToYearHigh');
      if (key === 'distToYearLow') return poolVal(s, 'distToYearLow');
      if (key === 'ztThisYear') return s.ztThisYear;
      if (key === 'ztLastYear') return s.ztLastYear;
      if (key === 'positiveCount') return positiveCount(s);
      return s[key];
    }
    /** 数值比较：op ∈ gt/gte/lt/lte/eq/ne。 */
    function cmpOp(v, op, n) {
      if (n == null || isNaN(n)) return true;
      if (op === 'gt') return v > n;
      if (op === 'gte') return v >= n;
      if (op === 'lt') return v < n;
      if (op === 'lte') return v <= n;
      if (op === 'eq') return v === n;
      if (op === 'ne') return v !== n;
      return true;
    }
    function passFilter(s, f) {
      const r = sRatio(s);
      if (!inRange(r.pbRatio, f.pbMin, f.pbMax)) return false;
      if (!inRange(r.pkRatio, f.pkMin, f.pkMax)) return false;
      if (!inRange(r.prRatio, f.prMin, f.prMax)) return false;
      if (!inRange(s.q24Rev, f.q24Min, f.q24Max)) return false;
      if (!inRange(s.q24Kcf, f.q24kMin, f.q24kMax)) return false;
      if (!inRange(positiveCount(s), f.posMin, f.posMax)) return false;
      // 行业筛选
      // 行业筛选：兼容「单选字符串(industry)」与「多选勾选(industries 数组)」
      {
        const multi = (f.industries && f.industries.length) ? f.industries : null;
        const picked = multi || (f.industry ? [f.industry] : []);
        if (picked.length && picked.indexOf(s.industry || '未知') === -1) return false;
      }
      // 自动计算筛选（原「比值筛选」升级）：对所选自动计算字段做 数值1 [且/或] 数值2 比较
      if (f.autoCalc && (f.autoCalc.num1 != null || f.autoCalc.num2 != null)) {
        const v = autoCalcValue(s, f.autoCalc.key);
        if (v == null || isNaN(v)) return false;
        const ok1 = f.autoCalc.num1 != null ? cmpOp(v, f.autoCalc.op1, f.autoCalc.num1) : true;
        const ok2 = f.autoCalc.num2 != null ? cmpOp(v, f.autoCalc.op2, f.autoCalc.num2) : true;
        const ok = f.autoCalc.conn === 'or' ? (ok1 || ok2) : (ok1 && ok2);
        if (!ok) return false;
      }
      // 主业产品筛选：关键字模糊匹配「主业与主要产品」文本（mainBusiness 为 {name,ratio} 数组）
      if (f.mainBusiness && f.mainBusiness.trim()) {
        const kw = f.mainBusiness.trim();
        const mb = s.mainBusiness;
        const text = Array.isArray(mb)
          ? mb.map(x => (x && x.name) || x).join(' ')
          : (mb ? String(mb) : '');
        if (text.indexOf(kw) === -1) return false;
      }
      return true;
    }
    /** 按板块 + 市净率/市扣率/市营率/24营率/24扣率区间过滤后的股票 */
    const filteredFilterStocks = computed(() => {
      return filterPoolStocks.value.filter(s => passFilter(s, filterPanel));
    });

    // 筛选结果排序
    const filterSort = reactive({ key: 'dailyChange', dir: 'desc' });
    const sortedFilterStocks = computed(() => {
      const list = [...filteredFilterStocks.value];
      const k = filterSort.key;
      const dir = filterSort.dir === 'asc' ? 1 : -1;
      if (k === '__idx') {
        const pos = new Map(list.map((s, i) => [s, i]));
        list.sort((a, b) => (pos.get(a) - pos.get(b)) * dir);
      } else {
        list.sort((a, b) => compareForSort(a, b, k) * dir);
      }
      return list;
    });
    function sortFilterBy(key) {
      if (filterSort.key === key) {
        filterSort.dir = filterSort.dir === 'asc' ? 'desc' : 'asc';
      } else {
        filterSort.key = key;
        filterSort.dir = 'desc';
      }
    }
    function filterSortIcon(key) {
      if (filterSort.key !== key) return '⇅';
      return filterSort.dir === 'asc' ? '↑' : '↓';
    }

    // 四表排序状态汇总（此时 filterSort/poolDetailSort/sectorDetailSort 均已声明）
    const SORT_STATES = { fav: favSort, filter: filterSort, pool: poolDetailSort, sector: sectorDetailSort, hot: hotSort };

    // 列宽默认值：与 STOCK_COLUMNS 宽度一一对应（收藏表额外 3 列）
    const STOCK_COL_WIDTHS = STOCK_COLUMNS.map(c => c.width);
    const FAV_COL_WIDTHS = STOCK_COL_WIDTHS.concat(FAV_EXTRA_COLUMNS.map(c => c.width));
    const FILTER_DEFAULT_COL_WIDTHS = STOCK_COL_WIDTHS;
    const SECTOR_DEFAULT_COL_WIDTHS = STOCK_COL_WIDTHS;
    const POOL_DEFAULT_COL_WIDTHS = STOCK_COL_WIDTHS;
    const FAV_DEFAULT_COL_WIDTHS = FAV_COL_WIDTHS;
    const HOT_DEFAULT_COL_WIDTHS = STOCK_COL_WIDTHS;
    // 列宽拖拽：初次挂载、切到对应页/打开弹窗、以及列表变化后均重新初始化（幂等）
    // 五张股票表（筛选 / 概念详情 / 股票池详情 / 收藏 / 当日股票明细）各自独立保存列宽
    const initResizeFor = (sel, key, widths) => {
      const el = document.querySelector(sel);
      if (el) initColResize(sel, key, widths);
    };
    /**
     * 把表格的横向滚动条「复制」一份固定在屏幕最下方：
     * 表格自带横向滚动条位于容器底部，纵向翻页时会随容器一起上移甚至移出视口，
     * 想左右拉动就得先滚到容器底部。这里用一个 fixed 底栏与真实滚动容器双向同步 scrollLeft，
     * 使其永远停留在屏幕最下方。
     */
    function initGhostHScroll() {
      let bar = document.getElementById('ghost-hscroll');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'ghost-hscroll';
        bar.innerHTML = '<div class="ghs-spacer"></div>';
        document.body.appendChild(bar);
      }
      const spacer = bar.querySelector('.ghs-spacer');
      let target = null;    // 当前同步的真实滚动容器
      let lock = false;     // 防止双向同步互相触发形成回环
      let queued = false;

      /** 向上找到真正产生横向滚动的容器 */
      const containerOf = (tb) => {
        let el = tb.parentElement;
        while (el && el !== document.body) {
          const ox = getComputedStyle(el).overflowX;
          if (ox === 'auto' || ox === 'scroll') return el;
          el = el.parentElement;
        }
        return null;
      };
      /** 选取当前视口内可见面积最大、且确实横向溢出的表格容器 */
      const pick = () => {
        const vh = window.innerHeight || document.documentElement.clientHeight;
        const vw = window.innerWidth || document.documentElement.clientWidth;
        // 有弹窗打开时，只认最上层弹窗内的表格（否则会误选被遮住的页面表格）
        const overlays = [...document.querySelectorAll('.modal-overlay')].filter(o => o.offsetParent !== null);
        const scope = overlays.length ? overlays[overlays.length - 1] : document;
        let best = null, bestArea = 0;
        for (const tb of scope.querySelectorAll('.pool-detail-table')) {
          if (!tb.offsetParent) continue;
          const box = containerOf(tb);
          if (!box || box.scrollWidth - box.clientWidth < 4) continue;
          const r = tb.getBoundingClientRect();
          const visible = Math.min(r.bottom, vh) - Math.max(r.top, 0);
          if (visible <= 0) continue;
          const area = visible * Math.min(r.width, vw);
          if (area > bestArea) { bestArea = area; best = box; }
        }
        return best;
      };
      const sync = () => {
        const t = pick();
        target = t;
        if (!t) { bar.classList.remove('show'); return; }
        bar.classList.add('show');
        spacer.style.width = t.scrollWidth + 'px';
        if (Math.abs(bar.scrollLeft - t.scrollLeft) > 1) {
          lock = true;
          bar.scrollLeft = t.scrollLeft;
          requestAnimationFrame(() => { lock = false; });
        }
      };
      const scheduleSync = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; sync(); });
      };

      // 拖动底栏 → 同步给真实表格容器
      bar.addEventListener('scroll', () => {
        if (lock || !target) return;
        lock = true;
        target.scrollLeft = bar.scrollLeft;
        requestAnimationFrame(() => { lock = false; });
      });
      // scroll 事件不冒泡，用捕获阶段统一监听（页面滚动 / 弹窗内滚动 / 容器横向滚动）
      document.addEventListener('scroll', (e) => {
        if (lock) return;
        if (e.target === target) {
          lock = true;
          bar.scrollLeft = e.target.scrollLeft;
          requestAnimationFrame(() => { lock = false; });
        } else {
          scheduleSync();
        }
      }, true);
      window.addEventListener('resize', scheduleSync);
      // 弹窗开关、翻页、数据刷新等 DOM 变化后重新判定当前该同步哪张表
      if (window.MutationObserver) {
        new MutationObserver(scheduleSync).observe(document.body, { childList: true, subtree: true });
      }
      window.__ghostSync = scheduleSync;   // 供列宽拖拽后主动刷新底栏宽度
      sync();
    }

    onMounted(() => {
      // 颜色标注弹层：点击页面其它区域时收起
      document.addEventListener('click', closeCatColorPop);
      // batch57：防御浏览器「表单自动填充 / 会话恢复」把上次搜过的关键词回填进搜索框。
      // 业务上 briefKeyword 默认就是空，这里挂载时再强行清一次，保证两个每日快讯搜索框在任意设备都默认为空。
      try { briefKeyword.value = ''; } catch (e) { /* ignore */ }
      // 进入系统后补写本次登录的 IP / 归属地 / 设备（异步、失败不影响使用）
      syncLoginMeta();
      // 账号隔离上线后，本账号的持仓若是从旧共享数据里认领过来的，明确告知一声
      // （旧版本所有账号共用一份数据，只有持仓本来就是按用户名分开存的）
      if (Store.migratedHoldings) {
        showToast('已把你在旧版本的 ' + Store.migratedHoldings + ' 条持仓搬到本账号；其他数据属于各自账号，不会互相继承', 'info');
      }
      nextTick(() => {
        initGhostHScroll();
        // batch42：备注列默认宽度 132 → 240。若用户曾在旧版拖窄过备注列，Store 里存着的旧宽度会盖掉新默认值，
        // 表现就是"明明说要加长，怎么没变"。这里一次性清掉五张表里 __note 这一列的旧存值（只清这一列，不动别的），
        // 用 noteColW2 标记保证只跑一次 —— 之后用户再拖会正常记住，不会被每次刷新重置。
        // 只清「比新默认值小的」存值：用户要是自己拖得更宽，那是他的选择，保留。
        try {
          if (Store.data && !Store.data.noteColW2) {
            for (const k of ['favColWidths', 'filterColWidths', 'poolColWidths', 'sectorColWidths', 'hotColWidths']) {
              const m = Store.data[k];
              if (m && typeof m === 'object' && typeof m.__note === 'number' && m.__note < 240) delete m.__note;
            }
            Store.data.noteColW2 = true;
          }
        } catch (e) { /* 老数据异常不影响使用 */ }
        initResizeFor('.filter-scroll table', 'filterColWidths', FILTER_DEFAULT_COL_WIDTHS);
        if (currentPage.value === 'filter') {
          initResizeFor('.fav-panel table', 'favColWidths', FAV_DEFAULT_COL_WIDTHS);
        }
        if (currentPage.value === 'hot') {
          initResizeFor('.hot-stock-table', 'hotColWidths', HOT_DEFAULT_COL_WIDTHS);
        }
      });
      // 点击页面其他位置时收起用户菜单（菜单内部与触发按钮已用 @click.stop 阻止冒泡）
      document.addEventListener('click', () => { userMenuOpen.value = false; });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') userMenuOpen.value = false;
      });

      // batch60：回顶按钮——监听页面滚动（passive，不阻塞滚动渲染）
      window.addEventListener('scroll', _updateBackTop, { passive: true });
      _updateBackTop();

      // ===== 注册申请提醒 =====
      // 初次扫描（例如刷新页面后发现有待审核）＋ 消费注册者发来的导入链接
      scanPending();
      // 页面已经开着时点导入链接只换 hash、浏览器不会重载，交给这个回调处理
      if (typeof AuthUI !== 'undefined' && AuthUI.setImportHandler) {
        AuthUI.setImportHandler(consumeImportLink);
      }
      consumeImportLink();
      // 同一浏览器其他标签页写入账号表（同设备另开窗口注册）时立即刷新
      window.addEventListener('storage', (e) => {
        if (e.key === 'snt-auth-users-v1') scanPending();
      });
      // 兜底轮询：**只读 localStorage，不产生任何网络请求**，因此与
      // 「暂停数据刷新」的约定（进入页面不自动抓取数据）不冲突
      setInterval(scanPending, 8000);

      // 20261018h：开机 + 定时把「已处理但云端未写成功」的审核申请补传上去。
      // 只有队列非空时才发请求（绝大多数情况零网络开销），保证「审核过就再也不回审核区」
      // 即使在开通当次网络抖动 / 后端地址失效的情况下也能自愈。
      setTimeout(() => { try { flushClaimResolveQueue(); } catch (e) {} }, 2500);
      setInterval(() => {
        try { if (claimQueue.length) flushClaimResolveQueue(); } catch (e) {}
      }, 5 * 60 * 1000);
      // 浏览器会把后台标签页的定时器节流（可能拖到每分钟一次），
      // 所以「切回本站 / 重新聚焦窗口」时立刻补扫一次——管理员从微信点完链接切回来就能看到
      document.addEventListener('visibilitychange', () => { if (!document.hidden) scanPending(); });
      window.addEventListener('focus', scanPending);
    });
    watch(currentPage, (k) => {
      if (k === 'finance') autoLoadHotTopics();
      maybeAutoLoadBriefs(k);   // batch52：新闻追踪 / 全球信息 两页都要加载每日快讯
    }, { immediate: true });
    watch(sortedFilterStocks, () => nextTick(() => initResizeFor('.filter-scroll table', 'filterColWidths', FILTER_DEFAULT_COL_WIDTHS)), { flush: 'post' });
    watch(currentPage, (k) => {
      if (k === 'filter') {
        nextTick(() => initResizeFor('.filter-scroll table', 'filterColWidths', FILTER_DEFAULT_COL_WIDTHS));
        nextTick(() => initResizeFor('.fav-panel table', 'favColWidths', FAV_DEFAULT_COL_WIDTHS));
      }
      if (k === 'hot') {
        nextTick(() => initResizeFor('.hot-stock-table', 'hotColWidths', HOT_DEFAULT_COL_WIDTHS));
      }
    });
    // 当日股票明细表（hot 页）：列表变化后重新初始化列宽拖拽
    watch(sortedHotStocks, () => {
      if (currentPage.value === 'hot') nextTick(() => initResizeFor('.hot-stock-table', 'hotColWidths', HOT_DEFAULT_COL_WIDTHS));
    }, { flush: 'post' });
    // 概念板块详情弹窗：打开弹窗、排序/筛选结果变化后，重新初始化列宽拖拽
    watch(() => sectorDetail.show, (v) => {
      if (v) nextTick(() => initResizeFor('.sector-detail-modal .pool-detail-table', 'sectorColWidths', SECTOR_DEFAULT_COL_WIDTHS));
    });
    watch(sortedSectorDetailStocks, () => {
      if (sectorDetail.show) nextTick(() => initResizeFor('.sector-detail-modal .pool-detail-table', 'sectorColWidths', SECTOR_DEFAULT_COL_WIDTHS));
    }, { flush: 'post' });
    // 股票池详情弹窗
    watch(() => poolDetail.show, (v) => {
      if (v) nextTick(() => initResizeFor('.pool-detail-modal .pool-detail-table', 'poolColWidths', POOL_DEFAULT_COL_WIDTHS));
    });
    watch(sortedPoolDetailStocks, () => {
      if (poolDetail.show) nextTick(() => initResizeFor('.pool-detail-modal .pool-detail-table', 'poolColWidths', POOL_DEFAULT_COL_WIDTHS));
    }, { flush: 'post' });
    // 收藏板块（已移至「用户」页，持仓表下方）
    watch(sortedFavorites, () => {
      if (currentPage.value === 'holdings') nextTick(() => initResizeFor('.fav-panel table', 'favColWidths', FAV_DEFAULT_COL_WIDTHS));
    }, { flush: 'post' });

    // 刷新筛选板块下所有股票的行情/财务数据
    const filterRefreshing = ref(false);
    // 筛选板块页：顶部筛选栏与「字段含义」说明的一键收起/展开（收起以显示更多股票内容）
    const filterFilterOpen = ref(true);
    // 收藏板块折叠开关（收藏板块位于「用户」页持仓表下方，可通过「收起收藏」隐藏）
    const favPanelOpen = ref(true);
    async function refreshFilterStocks() {
      const list = filterPoolStocks.value;
      if (!list || !list.length) {
        showToast('请先选择板块', 'error');
        return;
      }
      if (guardDataUpdate('行情刷新')) return;
      if (filterRefreshing.value) return;
      filterRefreshing.value = true;
      showToast(`正在刷新 ${list.length} 只股票...`, 'info');
      try {
        // 1) 实时行情（腾讯）
        const codes = list.map(s => s.code).filter(Boolean);
        let quotes = {};
        try { quotes = await StockAPI.getQuotes(codes); } catch (e) { console.warn('实时行情刷新失败', e); }
        for (const s of list) {
          const q = quotes[s.code];
          if (q) {
            s.name = s.name || q.name;
            s.dailyChange = q.changePercent;
            s.amplitude = q.amplitude;
            s.turnover = q.turnover;
            s.todayPrice = q.price || s.todayPrice;
            if (q.totalMarketCap) s.totalMarketCap = q.totalMarketCap;
          }
        }
        // 20261130e：腾讯行情失败时用东财 ulist 补齐现价/涨跌幅/总市值（与选股板块刷新共用同一兜底）
        await fillQuoteFallback(list, quotes);
        // 2) 补充财务/股东数据（东方财富，best-effort）
        const works = list.filter(s => s.code);
        // 并发补全：成分股数量多时串行会显著拖慢并触发限流
        let done = 0;
        await runWithConcurrency(works, 6, async (s) => {
          try {
            const [flow, fin] = await Promise.all([
              StockAPI.getCapitalFlow(s.code),
              StockAPI.getFinance(s.code)
            ]);
            if (flow != null) s.capitalFlow = flow;
            if (fin.profitYoY != null) s.profitYoY = fin.profitYoY;
            if (fin.revenueYoY != null) s.revenueYoY = fin.revenueYoY;
            if (fin.hbGrowth != null) s.hbGrowth = fin.hbGrowth;
            if (fin.kcfYoY != null) s.kcfYoY = fin.kcfYoY;
            if (fin.revHb != null) s.revHb = fin.revHb;
            if (fin.kcfHb != null) s.kcfHb = fin.kcfHb;
            if (fin.netProfit != null) s.netProfit = fin.netProfit;
            if (fin.kcfjcxjlr != null) s.kcfjcxjlr = fin.kcfjcxjlr;
            if (fin.revenue != null) s.revenue = fin.revenue;
            if (fin.contractLiab != null) s.contractLiab = fin.contractLiab;
            if (fin.shareholderCount != null) s.shareholderCount = fin.shareholderCount;
            if (fin.prevShareholderCount != null) s.prevShareholderCount = fin.prevShareholderCount;
            if (fin.shareholder924 != null) s.shareholder924 = fin.shareholder924;
          } catch (e) {
            console.warn('财务数据获取失败', s.code, e);
          }
          // 所属行业（best-effort）
          try {
            if (!s.industry) {
              const ind = await StockAPI.getIndustry(s.code);
              if (ind) s.industry = ind;
            }
          } catch (e) {
            console.warn('行业获取失败', s.code, e);
          }
          // 主营构成（公司主业 + 占比，best-effort）
          try {
            if (!s.mainBusiness) {
              const mb = await StockAPI.getMainBusiness(s.code);
              if (mb) s.mainBusiness = mb;
            }
          } catch (e) {
            console.warn('主营构成获取失败', s.code, e);
          }
          // 24营率 / 24扣率（季报对比2024同期）
          try {
            const q24 = await StockAPI.getQuarterlyFinance(s.code);
            if (q24.q24Rev != null) s.q24Rev = q24.q24Rev;
            if (q24.q24Kcf != null) s.q24Kcf = q24.q24Kcf;
          } catch (e) {
            console.warn('季报对比获取失败', s.code, e);
          }
          // 历史价：优先「一次请求取四项」，取不到的项再逐项兜底（各自独立 try，互不连坐）
          try {
            const hb = await StockAPI.getHistoryBundle(s.code);
            if (hb) {
              if (hb.yearStartPrice != null) s.yearStartPrice = hb.yearStartPrice;
              if (hb.price924 != null) s.price924 = hb.price924;
              if (hb.yearHighPrice != null) s.yearHighPrice = hb.yearHighPrice;
              if (hb.yearLowPrice != null) s.yearLowPrice = hb.yearLowPrice;
              if (hb.yearHighDate != null) s.yearHighDate = hb.yearHighDate;
              if (hb.yearLowDate != null) s.yearLowDate = hb.yearLowDate;
              if (hb.weekAgoClose != null) s.weekAgoClose = hb.weekAgoClose;
              if (hb.monthAgoClose != null) s.monthAgoClose = hb.monthAgoClose;
              if (hb.volShrinkD3 != null) s.volShrinkD3 = hb.volShrinkD3;
              if (hb.volShrinkD2 != null) s.volShrinkD2 = hb.volShrinkD2;
              if (hb.volShrinkD1 != null) s.volShrinkD1 = hb.volShrinkD1;
              if (hb.volShrinkD0 != null) s.volShrinkD0 = hb.volShrinkD0;
              if (hb.volShrink3d != null) s.volShrink3d = hb.volShrink3d;
              if (hb.volShrink3dSum != null) s.volShrink3dSum = hb.volShrink3dSum;
              if (hb.volShrinkUnit != null) s.volShrinkUnit = hb.volShrinkUnit;
              for (const k of ['rsBreak', 'rsVol', 'rsStrong', 'rsReso', 'rsPull', 'rsRight', 'volRatio', 'limitUpStreak']) {
                if (hb[k] != null) s[k] = hb[k];
              }
            }
          } catch (e) {
            console.warn('历史价批量获取失败', s.code, e);
          }
          // 右侧信号：大盘环境（全局，按日缓存）+ 板块配合（完整版：龙头涨停+梯队，best-effort）
          try { const env = await StockAPI.getMarketEnv(); if (env) s.rsEnv = env; } catch (e) { /* 忽略 */ }
          try { const sp = await StockAPI.getStockSectorProfile(s.code); if (sp) s.rsSector = sp; } catch (e) { /* 忽略 */ }
          if (s.yearStartPrice == null) {
            try {
              const yp = await StockAPI.getYearStartPrice(s.code);
              if (yp != null) s.yearStartPrice = yp;
            } catch (e) {
              console.warn('年初价获取失败', s.code, e);
            }
          }
          if (s.price924 == null) {
            try {
              const p924 = await StockAPI.get924Price(s.code);
              if (p924 != null) s.price924 = p924;
            } catch (e) {
              console.warn('924价获取失败', s.code, e);
            }
          }
          // 今年最高/最低价（用于「今年高价 / 距高价 / 今年低价 / 距低价」字段）
          if (s.yearHighPrice == null || s.yearLowPrice == null) {
            try {
              const yhl = await StockAPI.getYearHighLow(s.code);
              if (yhl) {
                if (yhl.high != null) s.yearHighPrice = yhl.high;
                if (yhl.low != null) s.yearLowPrice = yhl.low;
              }
            } catch (e) {
              console.warn('今年高低价获取失败', s.code, e);
            }
          }
          if (s.todayPrice && s.yearStartPrice) {
            s.yearChange = +(((s.todayPrice - s.yearStartPrice) / s.yearStartPrice) * 100).toFixed(2);
          }
          if (s.todayPrice && s.price924) {
            s.change924 = +(((s.todayPrice - s.price924) / s.price924) * 100).toFixed(2);
          }
          // 一周涨跌 / 一月涨跌
          if (s.todayPrice && s.weekAgoClose) {
            s.weekChange = +(((s.todayPrice - s.weekAgoClose) / s.weekAgoClose) * 100).toFixed(2);
          }
          if (s.todayPrice && s.monthAgoClose) {
            s.monthChange = +(((s.todayPrice - s.monthAgoClose) / s.monthAgoClose) * 100).toFixed(2);
          }
          done++;
          if (done % 25 === 0) showToast(`已补全 ${done}/${works.length} 只...`, 'info');
        });
        showToast('刷新完成', 'success');
      } finally {
        filterRefreshing.value = false;
      }
    }

    // ============================================================
    //  设置 / 导入导出
    // ============================================================
    const showSettings = ref(false);
    const showPrefs = ref(false);
    const settingsText = ref('');
    const proxyUrl = ref('');
    // batch29：行情加速站点地址（可选，留空即完全走原直连线路）
    const accelBase = ref('');
    const aiEndpoint = ref('');
    const aiKey = ref('');
    const aiModel = ref('');
    const aiProxy = ref('');   // 可选：AI 代理 Worker 地址，填后 AI 调用走它（解决 CORS + 隐藏 Key）
    // 跨设备免码登录（GitHub 注册表）配置：独立本地键，不进 D.settings（避免随设置导出泄露）
    const authAdminToken = ref('');
    // 20261018e：管理员「重置密码」密钥（与 Cloudflare Worker 的 ADMIN_RESET_KEY 环境变量对应）。
    // 无 GitHub 令牌时，改密码经 /auth/admin-reset 通道把新哈希写进云端注册表，对方设备才能用新密码登录。
    const adminResetKey = ref('');
    const remotePending = ref([]);
    const remotePendingLoading = ref(false);

    /* ---------- AI 解读：常见厂商一键预设 + 连接测试 ----------
     * 下列国内厂商的接口**允许浏览器直连**（经真实浏览器实测：CORS 预检通过、
     * 带 Authorization 的 POST 能拿到可读响应体），所以在国内无需任何代理即可用。
     * Google Gemini 的 OpenAI 兼容接口也支持浏览器直连（CORS 通过），但其域名
     * googleapis.com 在中国大陆通常被墙——需自备 VPN/代理才能访问；免费档额度有限
     * （Gemini 2.5 Flash 约 15 RPM / 1500 RPD），多用户/高频场景易触发 429。
     * OpenAI 则被拦截（8s 无响应），列出来只为提示风险，模型名用户可以自己改。 */
    const AI_PRESETS = [
      { name: '智谱 GLM', endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4-flash', tip: '国内 · glm-4-flash 永久免费 · 需填「AI 代理地址」绕 CORS' },
      { name: 'DeepSeek', endpoint: 'https://api.deepseek.com/v1/chat/completions', model: 'deepseek-flash', tip: '国内 · 新户有免费额度 · 需填「AI 代理地址」绕 CORS' },
      { name: '硅基流动', endpoint: 'https://api.siliconflow.cn/v1/chat/completions', model: 'Qwen/Qwen2.5-7B-Instruct', tip: '国内 · 注册有免费额度 · 需填「AI 代理地址」绕 CORS' },
      { name: '阿里百炼', endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen-plus', tip: '国内 · 需填「AI 代理地址」绕 CORS' },
      { name: 'Kimi', endpoint: 'https://api.moonshot.cn/v1/chat/completions', model: 'moonshot-v1-8k', tip: '国内 · 需填「AI 代理地址」绕 CORS' },
      { name: 'Google Gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: 'gemini-2.5-flash', tip: '免费档 · 需能访问 Google 网络(VPN)' },
      { name: 'OpenAI', endpoint: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini', tip: '⚠️ 国内无法直连，需自备代理' }
    ];
    const aiTesting = ref(false);
    const aiTestResult = reactive({ state: '', text: '' });

    /** 点厂商名 → 填入接口地址与模型名（Key 必须用户自己填，不能代填） */
    function applyAiPreset(p) {
      aiEndpoint.value = p.endpoint;
      aiModel.value = p.model;
      aiTestResult.state = '';
      aiTestResult.text = '';
      showToast('已填入「' + p.name + '」的接口地址与模型名。请再填你的 API Key（或填「AI 代理地址」并把 Key 存进 Worker Secret）', 'success');
    }

    /**
     * 「🧪 测试连接」：分两步定位问题，而不是笼统报「失败」。
     *   第 1 步 no-cors 探针 → 判网络层通不通（被墙/DNS 失败在这一步就会被抓出来）
     *   第 2 步 真实最小调用 → 判 Key / 模型 / 额度（能拿到状态码就说明 CORS 是通的）
     */
    async function aiTestConnection() {
      const ep = (aiEndpoint.value || '').trim();
      const key = (aiKey.value || '').trim();
      const model = (aiModel.value || '').trim();
      const proxy = (aiProxy.value || '').trim();
      if (!ep || !model || (!key && !proxy)) {
        aiTestResult.state = 'fail';
        aiTestResult.text = '请先填「API 地址 / 模型名」' + (proxy ? '' : ' 以及 API Key') + '，再点测试。'
          + (proxy ? '（已填代理地址时 Key 可留空，由 Worker 服务端注入）' : '');
        return;
      }
      aiTesting.value = true;
      aiTestResult.state = '';
      // 代理模式：第 1 步探 Worker（应可达）；非代理模式：探真实上游。
      const probeTarget = proxy ? (proxy.replace(/\/+$/, '') + '/proxy?up=' + encodeURIComponent(ep)) : ep;
      aiTestResult.text = '第 1 步：检查网络能否连通' + (proxy ? ' AI 代理 Worker' : '该地址') + '…';
      try {
        const net = await probeEndpointReachable(probeTarget, 8000);
        if (!net.ok) {
          aiTestResult.state = 'fail';
          aiTestResult.text = net.timeout
            ? '❌ 第 1 步不通过：8 秒内没有任何响应，' + (proxy ? 'AI 代理 Worker 可能未部署或地址填错。' : '该域名在当前网络多半被拦截——请在「AI 代理地址」填 Cloudflare 代理 Worker。')
            : '❌ 第 1 步不通过：地址解析不到或网络已断开（' + net.error + '）。请检查地址是否拼错、网络是否正常。';
          return;
        }
        aiTestResult.text = '✅ 第 1 步通过：网络可达。第 2 步：' + (proxy ? '经代理 Worker ' : '用你的 Key ') + '真实调用一次…';
        const t0 = Date.now();
        const res = await callOpenAICompat(
          [{ role: 'user', content: '只回复两个字：收到' }],
          { maxTokens: 16, timeoutMs: 30000, cfg: { endpoint: ep, key, model, proxy } }
        );
        const ms = Date.now() - t0;
        if (res.ok) {
          const changed = ep !== (D.settings.aiEndpoint || '') || model !== (D.settings.aiModel || '') || key !== (D.settings.aiKey || '');
          aiTestResult.state = 'ok';
          aiTestResult.text = '🎉 全部通过（' + ms + 'ms）。模型回复：' + res.content.trim().slice(0, 40)
            + (changed ? '　——注意：改动还没保存，记得点右下角「保存设置」。' : '');
        } else {
          aiTestResult.state = 'fail';
          aiTestResult.text = '❌ 第 1 步网络可达（说明 CORS 是通的），但第 2 步调用失败：' + res.error;
        }
      } finally {
        aiTesting.value = false;
      }
    }

    /* 20261111f：把已保存的设置回填到表单。
     * 原来只 watch(showSettings)，但「API 地址 / 模型名 / API Key / 代理地址」
     * 这些字段全在 showPrefs（偏好设置）弹窗里 —— 打开它时表单 ref 仍是初始空串，
     * 于是刷新后看起来「设置消失了」，而且此时点保存还会用空串把已存的值覆盖掉。
     * 现在两个弹窗打开时都回填，并在 setup 阶段先回填一次兜底。 */
    function hydrateSettingsForm() {
      settingsText.value = (D.settings.categories || []).join('\n');
      proxyUrl.value = D.settings.proxyUrl || '';
      accelBase.value = (typeof StockAPI !== 'undefined' && StockAPI && StockAPI.getAccelBase)
        ? StockAPI.getAccelBase() : '';
      aiEndpoint.value = D.settings.aiEndpoint || '';
      aiKey.value = D.settings.aiKey || '';
      aiModel.value = D.settings.aiModel || '';
      aiProxy.value = D.settings.aiProxy || '';
      aiTesting.value = false;
      try {
        authAdminToken.value = (localStorage.getItem('snt-auth-admin-token') || '').trim();
        adminResetKey.value = (localStorage.getItem('snt-admin-reset-key') || '').trim();
      } catch (e) { /* ignore */ }
      aiTestResult.state = '';
      aiTestResult.text = '';
    }
    hydrateSettingsForm();
    watch(showSettings, v => { if (v) hydrateSettingsForm(); });
    watch(showPrefs, v => { if (v) hydrateSettingsForm(); });

    /** 表单里是否有尚未点「保存设置」的改动（给用户一个明确的未保存提示） */
    const prefsDirty = computed(() => {
      let accelSaved = '';
      try {
        accelSaved = (typeof StockAPI !== 'undefined' && StockAPI && StockAPI.getAccelBase)
          ? StockAPI.getAccelBase() : '';
      } catch (e) { /* ignore */ }
      let tokSaved = '', resetSaved = '';
      try {
        tokSaved = localStorage.getItem('snt-auth-admin-token') || '';
        resetSaved = localStorage.getItem('snt-admin-reset-key') || '';
      } catch (e) { /* ignore */ }
      return aiEndpoint.value !== (D.settings.aiEndpoint || '') ||
        aiKey.value !== (D.settings.aiKey || '') ||
        aiModel.value !== (D.settings.aiModel || '') ||
        aiProxy.value !== (D.settings.aiProxy || '') ||
        proxyUrl.value !== (D.settings.proxyUrl || '') ||
        settingsText.value !== (D.settings.categories || []).join('\n') ||
        (accelBase.value || '').replace(/\/+$/, '') !== accelSaved ||
        (authAdminToken.value || '').trim() !== tokSaved ||
        (adminResetKey.value || '').trim() !== resetSaved;
    });
    const dataStats = computed(() => ({
      news: D.news.length,
      pools: D.stockPools.length
    }));
    function saveSettings() {
      const cats = settingsText.value.split('\n').map(s => s.trim()).filter(Boolean);
      if (!cats.length) {
        showToast('至少保留一个分类', 'error');
        return;
      }
      Store.setCategories(cats);
      // 保存代理地址（去除末尾斜杠）
      D.settings.proxyUrl = (proxyUrl.value || '').trim().replace(/\/+$/, '');
      // 保存行情加速站点（可选；存独立本地键，不进 D.settings）
      try {
        if (typeof StockAPI !== 'undefined' && StockAPI && StockAPI.setAccelBase) {
          StockAPI.setAccelBase((accelBase.value || '').trim().replace(/\/+$/, ''));
        }
      } catch (e) { console.warn('保存行情加速地址失败', e); }
      // 保存 AI 解读配置
      D.settings.aiEndpoint = (aiEndpoint.value || '').trim();
      D.settings.aiKey = (aiKey.value || '').trim();
      D.settings.aiModel = (aiModel.value || '').trim();
      D.settings.aiProxy = (aiProxy.value || '').trim();
      // 保存跨设备登录令牌（独立键，不进 D.settings）
      try {
        localStorage.setItem('snt-auth-admin-token', (authAdminToken.value || '').trim());
        localStorage.setItem('snt-admin-reset-key', (adminResetKey.value || '').trim());
      } catch (e) { /* ignore */ }
      // 20261111f：立刻落盘（原先只靠 Store 的 300ms 防抖 + beforeunload，
      // 保存后马上刷新/浏览器异常退出都有丢数据的窗口），并写一份独立备份。
      try { Store.saveNow(); } catch (e) { /* ignore */ }
      writePrefsMirror();
      // 20261215a：已登录云同步时，AI 配置自动同步到云端偏好（静默 best-effort，
      // 不阻塞弹窗关闭；失败不影响本机保存）。换设备登录后点「📥 一键填入」即可。
      if (cloud.token) {
        Promise.resolve().then(() => syncAiCloudPref(true)).catch(() => {});
      }
      showToast('设置已保存：API 地址 / 模型名 / 密钥已写入本机，刷新页面不会丢失', 'success');
      // 两个弹窗共用 saveSettings，必须都关掉（原来只关 showSettings，
      // 在「偏好设置」里点保存后弹窗一直不关，容易被误以为没保存成功）
      showSettings.value = false;
      showPrefs.value = false;
    }

    /* 20261215a：AI 配置云端偏好（用户要求「保存设置后存到偏好设置，方便一键填写」）。
     *  · saveAiCloudPref：把 AI 四项快照存到用户自己的 GitHub 私有 Gist（独立文件
     *    snt-ai-config.json，不污染主数据文件）；saveSettings 已自动静默同步，
     *    此按钮用于手动补存/更新。
     *  · fillAiFromCloudPref：换设备/换浏览器登录后一键拉取并填入表单，
     *    核对后点「保存设置」落本机。云端无数据时回退读本机独立备份。 */
    const aiCloudPref = reactive({ saving: false, loading: false, note: '' });
    function aiCfgSnapshot() {
      return {
        aiEndpoint: (D.settings.aiEndpoint || '').trim(),
        aiKey: (D.settings.aiKey || '').trim(),
        aiModel: (D.settings.aiModel || '').trim(),
        aiProxy: (D.settings.aiProxy || '').trim(),
        savedAt: new Date().toLocaleString('zh-CN', { hour12: false })
      };
    }
    async function saveAiCloudPref() {
      if (!cloud.token) { showToast('请先登录「云端同步」（GitHub Token），AI 配置才能存到云端偏好', 'info'); return; }
      // 表单里有未保存改动时先落本机，保证存的是最新四项
      if (prefsDirty.value) { saveSettings(); return; }
      aiCloudPref.saving = true;
      try {
        const newId = await CloudSync.saveAiConfig(cloud.token, cloud.gistId, aiCfgSnapshot());
        if (newId && newId !== cloud.gistId) {
          cloud.gistId = newId;
          CloudSync.setCreds({ token: cloud.token, gistId: cloud.gistId, autoSync: cloud.autoSync, lastSync: cloud.lastSync });
        }
        aiCloudPref.note = '已存云端 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });
        showToast('AI 配置已存到云端偏好 ✓ 换设备登录后点「📥 一键填入」即可', 'success');
      } catch (e) {
        aiCloudPref.note = '';
        showToast('云端保存失败：' + e.message, 'error');
      } finally {
        aiCloudPref.saving = false;
      }
    }
    async function fillAiFromCloudPref() {
      if (!cloud.token) { showToast('请先登录「云端同步」（GitHub Token），才能读取云端 AI 偏好', 'info'); return; }
      aiCloudPref.loading = true;
      try {
        const cfg = await CloudSync.loadAiConfig(cloud.token, cloud.gistId);
        if (!cfg) { showToast('云端还没有 AI 配置偏好：先在已配置的设备上点「☁️ 存到云端」', 'info'); return; }
        // 只填表单，不直接写存储 —— 用户核对后点「保存设置」落本机
        aiEndpoint.value = String(cfg.aiEndpoint || '');
        aiKey.value = String(cfg.aiKey || '');
        aiModel.value = String(cfg.aiModel || '');
        aiProxy.value = String(cfg.aiProxy || '');
        aiCloudPref.note = '已填入云端偏好（' + (cfg.savedAt || '') + '），核对后请点「保存设置」';
        showToast('已一键填入云端 AI 配置（' + (cfg.savedAt || '') + '），核对后请点「保存设置」', 'success');
      } catch (e) {
        showToast('读取云端 AI 配置失败：' + e.message, 'error');
      } finally {
        aiCloudPref.loading = false;
      }
    }
    // saveSettings 里静默同步用的别名（保持单一实现）
    function syncAiCloudPref(silent) {
      if (silent) {
        return CloudSync.saveAiConfig(cloud.token, cloud.gistId, aiCfgSnapshot())
          .then(newId => {
            if (newId && newId !== cloud.gistId) {
              cloud.gistId = newId;
              CloudSync.setCreds({ token: cloud.token, gistId: cloud.gistId, autoSync: cloud.autoSync, lastSync: cloud.lastSync });
            }
            aiCloudPref.note = '已存云端 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });
            return true;
          })
          .catch(() => false);
      }
      return saveAiCloudPref();
    }
    function clearAllData() {
      if (!confirm('确认清空全部数据？此操作不可恢复！建议先导出备份。')) return;
      Store.clearAll();
      showToast('已清空全部数据', 'success');
      showSettings.value = false;
    }

    function exportData() {
      const blob = new Blob([Store.exportJSON()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `stock-news-backup-${Store.today()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('数据已导出', 'success');
    }
    function importData(e) {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = ev => {
        try {
          Store.importJSON(ev.target.result);
          showToast('数据已导入', 'success');
        } catch (err) {
          showToast('导入失败：文件格式错误', 'error');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    }

    // ============================================================
    //  云端登录与数据同步（GitHub Gist）
    // ============================================================
    const cloud = reactive({
      loggedIn: false,
      user: '',
      token: '',
      gistId: '',
      autoSync: false,
      lastSync: '',
      syncing: false
    });
    const cloudModal = reactive({ show: false, token: '' });
    let _autoSyncTimer = null;
    let _autoSyncUnwatch = null;

    // 初始化：恢复登录状态
    (function initCloud() {
      // 云同步凭据同样按账号隔离（普通账号拿不到管理员的 Token）
      CloudSync.setAccount(A && A.user ? A.user.username : '');
      CloudSync.adoptLegacyCreds(A && A.user ? A.user.role : '');
      const creds = CloudSync.getCreds();
      if (creds && creds.token) {
        cloud.token = creds.token;
        cloud.gistId = creds.gistId || '';
        cloud.autoSync = creds.autoSync || false;
        // 后台验证 token 是否仍然有效
        CloudSync.verifyToken(creds.token).then(u => {
          cloud.loggedIn = true;
          cloud.user = u.name || u.login;
          cloud.lastSync = creds.lastSync || '';
          if (cloud.autoSync) setupAutoSync();
        }).catch(() => {
          // token 失效，清除
          CloudSync.clearCreds();
        });
      }
    })();

    function openCloudModal() {
      cloudModal.token = cloud.token || '';
      cloudModal.show = true;
    }

    async function cloudLogin() {
      const token = (cloudModal.token || '').trim();
      if (!token) { showToast('请输入 GitHub Token', 'error'); return; }
      cloud.syncing = true;
      try {
        const result = await CloudSync.loginAndLoad(token);
        cloud.token = token;
        cloud.user = result.user.name || result.user.login;
        cloud.gistId = result.gistId || '';
        cloud.loggedIn = true;
        CloudSync.setCreds({ token, gistId: cloud.gistId, autoSync: cloud.autoSync, lastSync: cloud.lastSync });
        // 如果云端有数据，提示加载
        if (result.cloudData) {
          if (confirm('云端已有数据，是否加载到本地？（会覆盖当前本地数据）')) {
            loadCloudData(result.cloudData);
            cloud.lastSync = new Date().toLocaleString('zh-CN');
            CloudSync.setCreds({ token, gistId: cloud.gistId, autoSync: cloud.autoSync, lastSync: cloud.lastSync });
            showToast('已从云端加载数据', 'success');
          }
        } else {
          showToast('登录成功！可点「保存到云端」备份当前数据', 'success');
        }
        cloudModal.show = false;
      } catch (e) {
        showToast('登录失败：' + e.message, 'error');
      } finally {
        cloud.syncing = false;
      }
    }

    async function syncToCloud() {
      if (guardDataUpdate('云端同步')) return;
      if (!cloud.token) { showToast('请先登录', 'error'); return; }
      cloud.syncing = true;
      try {
        const newId = await CloudSync.save(cloud.token, cloud.gistId, Store.exportJSON() ? JSON.parse(Store.exportJSON()) : D);
        cloud.gistId = newId;
        cloud.lastSync = new Date().toLocaleString('zh-CN');
        CloudSync.setCreds({ token: cloud.token, gistId: cloud.gistId, autoSync: cloud.autoSync, lastSync: cloud.lastSync });
        showToast('已保存到云端 ✓', 'success');
      } catch (e) {
        showToast('保存失败：' + e.message, 'error');
      } finally {
        cloud.syncing = false;
      }
    }

    async function syncFromCloud() {
      if (!cloud.token || !cloud.gistId) { showToast('云端暂无数据，请先保存', 'error'); return; }
      if (!confirm('从云端加载会覆盖当前本地数据，是否继续？')) return;
      cloud.syncing = true;
      try {
        const data = await CloudSync.loadGist(cloud.token, cloud.gistId);
        loadCloudData(data);
        cloud.lastSync = new Date().toLocaleString('zh-CN');
        CloudSync.setCreds({ token: cloud.token, gistId: cloud.gistId, autoSync: cloud.autoSync, lastSync: cloud.lastSync });
        showToast('已从云端加载 ✓', 'success');
      } catch (e) {
        showToast('加载失败：' + e.message, 'error');
      } finally {
        cloud.syncing = false;
      }
    }

    function loadCloudData(data) {
      // 用云端数据覆盖本地
      if (data.news) { D.news.splice(0, D.news.length, ...data.news); }
      if (data.stockPools) { D.stockPools.splice(0, D.stockPools.length, ...data.stockPools); }
      // 恢复「选股」板块（含 AI 语义搜索保存的板块及其相关度字段），否则跨设备从云端加载会丢失
      if (data.sectorPools) { D.sectorPools.splice(0, D.sectorPools.length, ...data.sectorPools); }
      if (data.dailyData) { Object.keys(D.dailyData).forEach(k => delete D.dailyData[k]); Object.assign(D.dailyData, data.dailyData); }
      if (data.settings) { Object.assign(D.settings, data.settings); }
      if (data.hotBoards) D.hotBoards = data.hotBoards;
      if (data.hotStocks) D.hotStocks = data.hotStocks;
      if (data.preMarketBoards) D.preMarketBoards = data.preMarketBoards;
      if (data.amplitudeBoards) D.amplitudeBoards = data.amplitudeBoards;
      // 新上市股票：保留云端最后一次刷新的数据（与热门板块同口径恢复）
      if (data.newListedStocks) { D.newListedStocks = data.newListedStocks; newListedStocks.value = data.newListedStocks; }
      // 交易逻辑记录表：云端按用户名隔离；本地已有记录按 id 保留，云端同 id 覆盖（合并而非整份替换）。
      // 注意：云端该用户若是「空数组」视为「未提供该用户数据」，绝不能据此清空本地（否则历史上传遗留的空数组会在刷新时抹掉本地记录）。
      if (data.tradeLogic && typeof data.tradeLogic === 'object') {
        const local = D.tradeLogic || {};
        const merged = Object.assign({}, local);
        for (const uname of Object.keys(data.tradeLogic)) {
          const remoteList = data.tradeLogic[uname];
          if (!Array.isArray(remoteList) || remoteList.length === 0) continue; // 空数组/非数组：本地优先，不覆盖
          const localList = Array.isArray(local[uname]) ? local[uname] : [];
          const map = new Map(localList.map(r => [r.id, r]));
          for (const r of remoteList) { if (r && r.id) map.set(r.id, r); }
          merged[uname] = Array.from(map.values());
        }
        D.tradeLogic = merged;
      }
      // 迁移 relatedStocks
      D.news.forEach(n => {
        if (typeof n.relatedStocks === 'string') n.relatedStocks = StockAPI.parseStockInput(n.relatedStocks);
        else if (!Array.isArray(n.relatedStocks)) n.relatedStocks = [];
      });
      // 云端覆盖后立即落盘，避免依赖 300ms 防抖 watch（否则刷新时可能读到的还是覆盖前/覆盖中的旧值）
      Store.saveNow();
    }

    function cloudLogout() {
      CloudSync.clearCreds();
      stopAutoSync();
      cloud.loggedIn = false;
      cloud.user = '';
      cloud.token = '';
      cloud.gistId = '';
      cloud.autoSync = false;
      showToast('已退出云端登录', 'info');
    }

    function toggleAutoSync() {
      CloudSync.setCreds({ token: cloud.token, gistId: cloud.gistId, autoSync: cloud.autoSync, lastSync: cloud.lastSync });
      if (cloud.autoSync) { setupAutoSync(); showToast('已开启自动同步', 'success'); }
      else { stopAutoSync(); showToast('已关闭自动同步', 'info'); }
    }

    function setupAutoSync() {
      if (_autoSyncUnwatch) { _autoSyncUnwatch(); _autoSyncUnwatch = null; }
      if (_autoSyncTimer) clearTimeout(_autoSyncTimer);
      _autoSyncUnwatch = Vue.watch(() => JSON.stringify(D), () => {
        if (!cloud.loggedIn || !cloud.autoSync) return;
        // 暂停自动刷新时同步暂停「自动云同步」（手动点「立即同步」仍可用）
        if (autoRefreshPaused()) return;
        clearTimeout(_autoSyncTimer);
        _autoSyncTimer = setTimeout(() => {
          syncToCloud();
        }, 10000); // 数据变化后 10 秒自动同步
      }, { deep: true });
    }

    function stopAutoSync() {
      if (_autoSyncUnwatch) { _autoSyncUnwatch(); _autoSyncUnwatch = null; }
      if (_autoSyncTimer) { clearTimeout(_autoSyncTimer); _autoSyncTimer = null; }
    }

    // 暴露到模板
    // ============ 量化板块（选股页右侧）：盘后 / 盘中 每日操作信号打分 ============
    // 内容严格按需求原文；盘中板块按市面常见盘中量化指标补全（与盘后同构，便于统一打分）。
    const QUANT = {
      post: {
        label: '盘后板块',
        order: [
          '先看指数和涨跌家数（情绪底色）',
          '再看主力资金 / ETF 份额（钱是真的假的）',
          '翻当日涨停 / 连板 / 炸板（短线赚钱效应）',
          '扫板块成交额排名 + 换手（是不是拥挤）',
          '查今晚公告 / 业绩预告 / 次日解禁（有没有雷或催化）',
          '填当日打分表，给出次日操作档位'
        ],
        signals: [
          { no: 1, name: '情绪修复', desc: '风险偏好是否在回升', rows: [
            { track: '全市场上涨家数', where: '行情软件涨跌家数', good: '>3000 家上涨', warn: '<1500 家、普跌' },
            { track: '跌停家数', where: '同上', good: '<10 家', warn: '>30 家、有大面积跌停' },
            { track: '连板高度', where: '涨停复盘', good: '出现 3 板以上梯队、断层小', warn: '最高板被砸、断板潮' },
            { track: '炸板率', where: '涨停复盘', good: '<30%', warn: '>45%（承接差、易冲高回落）' },
            { track: '涨跌停比 / 昨日涨停今表现', where: '复盘工具', good: '昨日涨停今日多数红盘', warn: '打板/追高普遍亏钱' },
            { track: '避险资产', where: '银行/红利指数、国债、美元', good: '防守板块走弱=进攻信号', warn: '银行红利逆势走强=避险' }
          ]},
          { no: 2, name: '资金持续', desc: '放量还是缩量、钱往哪去', rows: [
            { track: '两市成交额', where: '行情首页', good: '较前日放量、且维持高位（如持续 2 万亿级）', warn: '反弹却缩量=无量反弹不接力' },
            { track: '主力净流入方向', where: '资金流向榜', good: '资金持续流入某主线（如半导体/光模块）', warn: '主线单日净流出、尾盘跳水' },
            { track: '宽基 / 行业 ETF 份额', where: 'ETF 净值与份额', good: '主线 ETF 连续申购=机构加仓', warn: '高位 ETF 被大幅赎回' },
            { track: '北向 / 外资（如仍可看）', where: '沪深股通', good: '持续净买入', warn: '连续净流出' },
            { track: '融资余额', where: '两融数据', good: '稳步上升=杠杆资金进场', warn: '快速回落=去杠杆' }
          ]},
          { no: 3, name: '业绩兑现', desc: '涨的有没有基本面撑腰', rows: [
            { track: '当晚业绩预告 / 快报', where: '交易所公告、巨潮', good: '上涨主线里有公司业绩超预期', warn: '高位股业绩暴雷、商誉减值' },
            { track: '主线龙头订单/产能公告', where: '公司公告、新闻', good: '龙头集中发订单、回购、扩产=景气强化', warn: '澄清公告、减持、风险提示' },
            { track: '机构研报评级', where: '研报平台', good: '多家投行上调某板块目标价', warn: '一致看多后开始"拥挤预警"' },
            { track: '业绩真空期时点', where: '财报日历', good: '处于真空期=题材活跃窗口', warn: '财报披露窗口=杀业绩风险' }
          ]},
          { no: 4, name: '板块拥挤度', desc: '是否已经涨过头', rows: [
            { track: '板块成交额占比', where: '板块行情', good: '占比适中、刚抬头', warn: '单一板块占比冲历史高位=过热' },
            { track: '板块换手率', where: '板块排行', good: '温和放量', warn: '换手飙升、放量滞涨' },
            { track: '龙头位置', where: 'K线', good: '刚突破、离前高有空间', warn: '连续大涨、乖离过大、加速赶顶' },
            { track: '筹码/获利比例', where: '筹码分布', good: '获利盘未极致', warn: '获利盘>90% 且放巨量' },
            { track: '同题材扩散度', where: '涨停分布', good: '梯队健康、有补涨接力', warn: '只剩杂毛跟风、龙头熄火' }
          ]}
        ],
        usageTitle: '次日/本周/本月怎么用这份清单',
        usage: [
          { t: '看次日', d: '重点看①情绪 + ②资金当天有没有同步转强，共振则次日反弹延续概率高。' },
          { t: '看本周', d: '连续 2–3 天②资金和③业绩都拿 2 分，才算"结构行情"成立，可跟主线轮动。' },
          { t: '看本月', d: '把每天合计分连成一条曲线——分数中枢持续抬升 = 趋势性机会；分数反复在 3–4 分震荡 = 只做波段、不做趋势。' }
        ],
        note: '情绪决定敢不敢干，资金决定能不能持续，业绩决定能走多远，拥挤度决定该不该止盈。四个信号里只要"资金"和"业绩"双双背离，即使情绪很热也只当反弹做，不重仓过夜。'
      },
      // 20261117f：原「盘中板块」整体替换为「产业投资」——全国上市公司工厂/产能投放进度跟踪。
      // 该子版块的打分表不适用（不是每日信号打分，而是项目节点跟踪），故 signals/order 留空，
      // 页面用 v-if 切换为独立的产业投资面板；原 intraday 打分数据与历史记录仍保留在 Store 中不删。
      invest: {
        label: '产业投资',
        order: [],
        signals: [],
        usageTitle: '',
        usage: [],
        note: '产业投资面板跟踪的是「未来 12 个月上市公司工厂/产能投放节点」，不是每日交易信号，因此不走四信号打分。'
      }
    };

    /**
     * 把 QUANT 每个「跟踪项」映射到 StockAPI.quantData() 返回的指标键 + 自动打分函数。
     * 仅收录「可由行情数据端口直接算出」的跟踪项；其余无实时可靠数据源，标记为 manual。
     * 主力资金说明：免费接口（新浪/腾讯）无「板块级主力净流入」，统一用代理口径
     *   topFundBoardPct = 资金进攻板块（成交额前 10 中涨幅最高者）的涨幅% 来判定方向。
     * score(v)：好信号→2，警惕信号→0，中性→1；v==null 表示数据未取到，不参与自动打分。
     */
    const QM = (m, score) => ({ m, score });
    const QUANT_METRIC = {
      post: {
        1: {
          '全市场上涨家数': QM('upCount', v => v > 3000 ? 2 : v >= 1500 ? 1 : 0),
          '跌停家数': QM('limitDownCount', v => v <= 10 ? 2 : v <= 30 ? 1 : 0),
          '涨跌停比 / 昨日涨停今表现': QM('limitUpDownRatio', v => v >= 2 ? 2 : v >= 1 ? 1 : 0),
          '避险资产': QM('safeGap', v => v > 0.3 ? 2 : v >= -0.3 ? 1 : 0)
        },
        2: {
          '两市成交额': QM('amountYi', v => v >= 18000 ? 2 : v >= 10000 ? 1 : 0),
          '主力净流入方向': QM('topFundBoardPct', v => v > 2 ? 2 : v >= 0 ? 1 : 0)
        },
        3: {
          '业绩真空期时点': QM('vacuum', v => v >= 1 ? 2 : 0)
        },
        4: {
          '板块成交额占比': QM('topAmtBoardRatio', v => v < 0.08 ? 2 : v <= 0.15 ? 1 : 0),
          '板块换手率': QM('topAmtBoardTurnover', v => v < 4 ? 2 : v <= 8 ? 1 : 0)
        }
      },
      intraday: {
        1: {
          '涨跌家数（实时）': QM('ratioUp', v => v > 55 ? 2 : v > 45 ? 1 : 0),
          '涨停封板率（实时）': QM('limitUpDownRatio', v => v >= 2.5 ? 2 : v >= 1.5 ? 1 : 0),
          '指数分时（黄白线）': QM('ratioUp', v => v > 55 ? 2 : v > 45 ? 1 : 0),
          '主力/北向分时净流入': QM('topFundBoardPct', v => v > 2 ? 2 : v >= 0 ? 1 : 0)
        },
        2: {
          '主力净流入（实时）': QM('topFundBoardPct', v => v > 2 ? 2 : v >= 0 ? 1 : 0),
          '成交金额（实时）': QM('amountYi', v => v >= 18000 ? 2 : v >= 10000 ? 1 : 0)
        },
        3: {
          '涨停分布（实时）': QM('limitUpCount', v => v > 80 ? 2 : v > 30 ? 1 : 0),
          '热点集中度': QM('topAmtBoardRatio', v => (v >= 0.05 && v <= 0.13) ? 2 : (v <= 0.18 ? 1 : 0))
        },
        4: {
          '炸板率（实时）': QM('limitUpDownRatio', v => v >= 2.5 ? 2 : v >= 1.5 ? 1 : 0),
          '避险资产（实时）': QM('safeGap', v => v > 0.3 ? 2 : v >= -0.3 ? 1 : 0)
        }
      }
    };

    // ========================================================================
    // 量化板块「产业投资」：全国上市公司工厂 / 产能投放进度跟踪（20261117f）
    // 口径：公开公告 + 环评/能评公示 + 地方重大项目清单整理的「计划节点」跟踪稿。
    //   日期是计划节点（不是公司承诺日期），以最新公告为准；页面内可编辑 / 新增 / 删除，
    //   修改后写入本地 Store（D.indProjects）并随云同步；「恢复内置样例」可回到初始基准库。
    // 字段：代码, 公司, 项目, 投资主体, 投资性质, 投资额(亿元), 产品/产能, 省份, 产业,
    //       当前阶段, 下一节点日期, 下一节点, 确定性, 开工日期
    // ========================================================================
    const IND_SEED_RAW = [
      ['688981','中芯国际','中芯京城 12 英寸二期','中芯京城集成电路制造（北京）有限公司','合资建设',497,'12 英寸晶圆 10 万片/月','北京','半导体','设备搬入','2026-12-08','试产','中','2024-06-20'],
      ['601689','拓普集团','宁波一体化压铸基地','拓普电动车底盘系统（宁波）有限公司','定增募投',40,'一体化压铸底盘 120 万套/年','浙江','锂电与新能源车','试产','2026-12-12','小批量','高','2025-03-10'],
      ['600690','海尔智家','胶州上合冰箱互联工厂','海尔智家（胶州）有限公司','自建',25,'高端冰箱 300 万台/年','山东','消费与轻工','安装调试','2026-12-15','量产','高','2024-11-08'],
      ['688012','中微公司','南昌半导体设备产业园','中微半导体设备（南昌）有限公司','自建',30,'MOCVD / 刻蚀设备 800 台/年','江西','半导体','试产','2026-12-18','量产','中','2025-05-16'],
      ['300122','智飞生物','合肥疫苗产业基地','安徽智飞龙科马生物制药有限公司','自建',30,'重组蛋白疫苗 1 亿剂/年','安徽','医药生物','安装调试','2026-12-20','试产','中','2024-09-12'],
      ['601012','隆基绿能','铜川 HPBC 电池基地','隆基乐叶光伏科技（铜川）有限公司','自建',60,'HPBC 电池 12GW','陕西','新能源（光储风）','小批量','2026-12-25','量产','高','2025-02-18'],
      ['000063','中兴通讯','南京滨江 5G 与算力基地二期','中兴通讯（南京）有限责任公司','自建',40,'服务器 / 基站整机','江苏','AI 与算力','封顶','2026-12-28','设备搬入','中','2025-07-22'],
      ['300750','宁德时代','洛阳基地二期','中州时代新能源科技有限公司','自建',140,'动力电池 30GWh','河南','锂电与新能源车','安装调试','2026-12-30','量产','高','2024-12-06'],
      ['002812','恩捷股份','玉溪隔膜基地','云南恩捷新材料股份有限公司','自建',45,'湿法隔膜 20 亿平米/年','云南','锂电与新能源车','试产','2027-01-08','量产','中','2025-04-15'],
      ['601138','工业富联','郑州 AI 服务器制造基地','富士康工业互联网（郑州）有限公司','自建',60,'AI 服务器 20 万台/年','河南','AI 与算力','安装调试','2027-01-10','量产','中','2025-06-10'],
      ['601899','紫金矿业','巨龙铜矿二期','西藏巨龙铜业有限公司','自建',180,'铜精矿 20 万吨/年','西藏','有色与资源','小批量','2027-01-15','量产','中','2024-08-20'],
      ['002156','通富微电','南通先进封装基地','通富微电子股份有限公司','定增募投',78,'2.5D / Chiplet 先进封装','江苏','半导体','封顶','2027-01-20','设备搬入','中','2025-03-28'],
      ['600887','伊利股份','呼和浩特智慧健康谷二期','内蒙古伊利实业集团股份有限公司','自建',45,'乳制品 120 万吨/年','内蒙古','消费与轻工','安装调试','2027-01-25','试产','高','2024-10-15'],
      ['600089','特变电工','昌吉新能源装备基地','特变电工新疆新能源股份有限公司','自建',50,'变压器 / 新能源装备','新疆','电力与公用','试产','2027-02-08','量产','中','2025-01-12'],
      ['688599','天合光能','淮安 210 组件基地二期','天合光能（淮安）光电有限公司','定增募投',55,'210 组件 15GW','江苏','新能源（光储风）','试产','2027-02-10','量产','中','2025-02-25'],
      ['600426','华鲁恒升','荆州基地二期','华鲁恒升（荆州）有限公司','自建',100,'己二酸 / 尼龙 66','湖北','化工新材料','安装调试','2027-02-18','量产','中','2025-04-08'],
      ['002371','北方华创','亦庄半导体设备基地二期','北京北方华创微电子装备有限公司','自建',45,'刻蚀 / 薄膜设备 1200 台/年','北京','半导体','封顶','2027-02-26','设备搬入','中','2025-08-15'],
      ['000333','美的集团','佛山库卡智能制造基地二期','库卡机器人（广东）有限公司','自建',30,'工业机器人 3 万台/年','广东','军工与高端制造','试产','2027-02-28','量产','高','2024-12-20'],
      ['002594','比亚迪','郑州工厂三期','比亚迪汽车工业（郑州）有限公司','自建',150,'新能源整车 40 万辆/年','河南','锂电与新能源车','设备搬入','2027-03-05','试产','高','2025-05-20'],
      ['603799','华友钴业','印尼华飞湿法二期','华飞镍钴（印尼）有限公司','合资建设',90,'硫酸镍 6 万吨/年','印尼','有色与资源','安装调试','2027-03-08','试产','中','2025-03-18'],
      ['002202','金风科技','包头风电装备基地','金风科技（包头）有限公司','自建',35,'风机主机 5GW/年','内蒙古','新能源（光储风）','试产','2027-03-12','量产','中','2025-06-28'],
      ['688347','华虹公司','无锡 12 英寸二期','华虹半导体制造（无锡）有限公司','自建',470,'12 英寸晶圆 8.3 万片/月','江苏','半导体','土建','2027-03-15','设备搬入','中','2025-01-08'],
      ['002463','沪电股份','泰国 PCB 基地','沪士电子（泰国）有限公司','自建',30,'高阶 PCB（通信 / 服务器）','泰国','半导体','小批量','2027-03-20','量产','中','2024-11-25'],
      ['300274','阳光电源','合肥储能装备基地三期','阳光电源股份有限公司','自建',35,'储能系统 20GWh/年','安徽','新能源（光储风）','安装调试','2027-03-28','量产','高','2025-04-22'],
      ['002475','立讯精密','昆山 AI 硬件智造基地','立讯精密工业（昆山）有限公司','自建',55,'高速互连 / 服务器精密件','江苏','AI 与算力','安装调试','2027-04-05','试产','中','2025-07-10'],
      ['600438','通威股份','包头 20 万吨高纯晶硅','通威高纯晶硅（包头）有限公司','自建',100,'多晶硅 20 万吨/年','内蒙古','新能源（光储风）','设备搬入','2027-04-12','试产','中','2025-05-06'],
      ['603993','洛阳钼业','刚果（金）TFM 混合矿扩产','TFM 控股子公司','自建',180,'铜 20 万吨/年','刚果（金）','有色与资源','试产','2027-04-20','量产','中','2024-07-15'],
      ['300666','江丰电子','宁波超高纯溅射靶材基地','宁波江丰电子材料股份有限公司','定增募投',20,'超高纯溅射靶材','浙江','半导体','安装调试','2027-04-22','试产','中','2025-06-18'],
      ['300014','亿纬锂能','荆门 60GWh 储能电池','湖北亿纬动力有限公司','自建',108,'储能电池 60GWh','湖北','锂电与新能源车','设备搬入','2027-04-28','量产','高','2025-02-12'],
      ['300207','欣旺达','枣庄动力电池三期','欣旺达动力科技（枣庄）有限公司','合资建设',80,'动力电池 30GWh','山东','锂电与新能源车','土建','2027-05-06','设备搬入','低','2025-08-08'],
      ['002714','牧原股份','南阳肉食加工产业园','牧原肉食品有限公司','自建',30,'屠宰 / 肉制品加工','河南','消费与轻工','安装调试','2027-05-15','试产','中','2025-03-05'],
      ['600584','长电科技','江阴晶圆级封装四期','长电科技管理有限公司','自建',100,'WLP / TSV 先进封装','江苏','半导体','设备搬入','2027-05-18','试产','中','2025-04-30'],
      ['603259','药明康德','泰兴新药研发生产基地','药明康德新药开发有限公司','自建',55,'CDMO 原料药 / 制剂','江苏','医药生物','土建','2027-05-25','试产','中','2025-09-12'],
      ['600031','三一重工','长沙电动工程机械基地','三一重工股份有限公司','定增募投',50,'电动挖机 / 装载机 2 万台/年','湖南','军工与高端制造','安装调试','2027-06-05','试产','中','2025-05-15'],
      ['601127','赛力斯','重庆超级工厂二期','赛力斯汽车有限公司','自建',90,'增程 / 纯电整车 20 万辆','重庆','锂电与新能源车','设备搬入','2027-06-10','量产','中','2024-12-12'],
      ['600760','中航沈飞','沈阳航空产业园','沈阳飞机工业（集团）有限公司','自建',60,'航空整机结构件','辽宁','军工与高端制造','封顶','2027-06-18','设备搬入','中','2025-06-06'],
      ['688249','晶合集成','合肥 40nm OLED 驱动芯片扩产','合肥晶合集成电路股份有限公司','自建',210,'40nm 驱动芯片 4 万片/月','安徽','半导体','土建','2027-06-20','设备搬入','低','2025-10-10'],
      ['600309','万华化学','蓬莱新材料一体化二期','万华化学（蓬莱）有限公司','自建',320,'POE / 高端聚烯烃','山东','化工新材料','设备搬入','2027-06-30','试产','中','2024-09-28'],
      ['000977','浪潮信息','济南算力装备产业园','浪潮电子信息产业股份有限公司','政府代建',35,'AI 服务器 / 液冷整机柜','山东','AI 与算力','土建','2027-07-08','量产','低','2025-11-05'],
      ['002074','国轩高科','合肥新站 20GWh 半固态','合肥国轩高科动力能源有限公司','定增募投',68,'半固态电池 20GWh','安徽','锂电与新能源车','土建','2027-07-15','试产','低','2025-09-20'],
      ['600989','宝丰能源','内蒙古三期烯烃','内蒙古宝丰煤基新材料有限公司','自建',400,'烯烃 300 万吨/年','内蒙古','化工新材料','安装调试','2027-07-28','量产','中','2024-06-15'],
      ['600276','恒瑞医药','连云港生物医药产业园','江苏恒瑞医药股份有限公司','自建',40,'生物药原液 / 制剂','江苏','医药生物','封顶','2027-08-08','设备搬入','中','2025-07-28'],
      ['002459','晶澳科技','鄂尔多斯一体化基地','晶澳太阳能（内蒙古）有限公司','自建',120,'硅片 / 电池 / 组件一体化','内蒙古','新能源（光储风）','土建','2027-08-15','设备搬入','低','2025-10-20'],
      ['600585','海螺水泥','芜湖绿色建材产业园','安徽海螺水泥股份有限公司','自建',40,'骨料 / 绿色水泥','安徽','建材与建筑','安装调试','2027-08-20','量产','中','2025-04-18'],
      ['600893','航发动力','西安航空发动机产业基地','中国航发动力股份有限公司','自建',85,'航发关键零部件','陕西','军工与高端制造','土建','2027-09-05','设备搬入','中','2025-08-25'],
      ['688126','沪硅产业','上海临港 300mm 大硅片二期','上海新昇半导体科技有限公司','定增募投',132,'300mm 硅片 60 万片/月','上海','半导体','土建','2027-09-10','设备搬入','低','2025-11-18'],
      ['600741','华域汽车','上海临港智能座舱工厂','华域汽车系统股份有限公司','自建',25,'座舱域控 300 万套/年','上海','锂电与新能源车','土建','2027-09-22','封顶','低','2025-12-06'],
      ['002493','荣盛石化','舟山炼化三期','浙江石油化工有限公司','合资建设',600,'炼化一体化（乙烯 / PX）','浙江','化工新材料','土建','2027-10-15','设备搬入','低','2025-06-30'],
      ['600905','三峡能源','库布其光伏治沙基地','三峡新能源（内蒙古）有限公司','自建',260,'光伏 8GW','内蒙古','电力与公用','土建','2027-10-28','并网','低','2025-03-20'],
      ['601766','中国中车','株洲轨道交通装备基地','中车株洲电力机车有限公司','自建',45,'轨道交通装备','湖南','军工与高端制造','土建','2027-11-05','试产','低','2025-10-28'],
      ['000725','京东方Ａ','成都 8.6 代 AMOLED 二期','成都京东方光电科技有限公司','政府代建',630,'8.6 代 AMOLED 面板 3.2 万片/月','四川','半导体','土建','2027-11-25','设备搬入','低','2025-04-10'],
      ['601985','中国核电','漳州核电 3 号机组','中核国电漳州能源有限公司','合资建设',400,'核电 1218MW','福建','电力与公用','安装调试','2027-11-15','并网','中','2021-06-30'],
      // —— 同一上市公司的第二 / 第三个项目（跟踪表要能看出「一家公司多主体、多节点」）——
      ['300750','宁德时代','宜宾三江新区 30GWh','四川时代新能源科技有限公司','自建',120,'动力电池 30GWh','四川','锂电与新能源车','设备搬入','2027-05-20','试产','中','2025-01-20'],
      ['002594','比亚迪','济南工厂二期','比亚迪汽车工业（济南）有限公司','自建',100,'新能源整车 30 万辆/年','山东','锂电与新能源车','土建','2027-04-18','设备搬入','低','2025-09-15'],
      ['601012','隆基绿能','鄂尔多斯单晶硅片基地','隆基绿能科技（鄂尔多斯）有限公司','自建',80,'单晶硅片 30GW','内蒙古','新能源（光储风）','设备搬入','2027-08-28','试产','中','2025-06-12'],
      ['600438','通威股份','乐山 12 万吨高纯晶硅','四川永祥新能源有限公司','自建',70,'多晶硅 12 万吨/年','四川','新能源（光储风）','试产','2027-02-20','量产','中','2024-10-08'],
      // —— 20261117j：跟踪窗口从 12 个月延长到 24 个月，补齐 2027-12 ~ 2028-10 节点 ——
      ['688347','华虹公司','无锡 12 英寸三期','华虹半导体制造（无锡）有限公司','定增募投',380,'12 英寸晶圆 6 万片/月','江苏','半导体','土建','2027-12-08','设备搬入','中','2026-03-18'],
      ['600030','中信证券','深圳总部第二园区','中信证券股份有限公司','自建',60,'办公 / 交易数据中心','广东','电力与公用','封顶','2027-12-18','设备搬入','高','2025-08-12'],
      ['002466','天齐锂业','遂宁安居锂盐二期','遂宁天齐锂业有限公司','自建',48,'碳酸锂 3 万吨/年','四川','有色与资源','安装调试','2028-01-10','试产','中','2025-11-20'],
      ['603986','兆易创新','合肥存储芯片研发基地','合肥兆易创新电子有限公司','自建',55,'NOR / DRAM 存储芯片','安徽','半导体','设备搬入','2028-01-22','试产','中','2026-01-15'],
      ['601857','中国石油','揭阳炼化一体化二期','中国石油天然气股份有限公司','合资建设',520,'乙烯 / 芳烃一体化','广东','化工新材料','土建','2028-02-06','设备搬入','低','2026-02-28'],
      ['600900','长江电力','金沙江下游水光互补基地','中国长江电力股份有限公司','自建',180,'水光互补 6GW','云南','电力与公用','立项','2028-02-20','开工','低','2026-04-10'],
      ['688111','金山办公','珠海湾区研发中心','金山办公软件股份有限公司','自建',35,'办公软件研发 / 数据中心','广东','AI 与算力','土建','2028-03-05','封顶','中','2026-01-08'],
      ['300760','迈瑞医疗','光明医疗器械产业园','深圳迈瑞生物医疗电子股份有限公司','自建',45,'高端监护 / 影像设备','广东','医药生物','封顶','2028-03-18','设备搬入','高','2025-10-12'],
      ['002241','歌尔股份','潍坊 XR 光学模组基地','歌尔股份有限公司','自建',50,'VR / AR 光学模组','山东','消费与轻工','设备搬入','2028-04-08','试产','中','2026-02-15'],
      ['601088','中国神华','鄂尔多斯煤制油升级','中国神华煤制油化工有限公司','自建',260,'煤制油 400 万吨/年','内蒙古','化工新材料','立项','2028-05-12','开工','低','2026-05-06'],
      ['688041','海光信息','成都海光CPU三期','海光信息技术股份有限公司','自建',70,'国产 CPU / DCU 芯片','四川','半导体','土建','2028-05-26','封顶','中','2026-03-22'],
      ['300124','汇川技术','苏州机器人机电基地','深圳市汇川技术股份有限公司','自建',40,'伺服 / 工业机器人','江苏','军工与高端制造','封顶','2028-06-10','设备搬入','高','2025-12-18'],
      ['600196','复星医药','上海生物药CDMO基地','上海复星医药（集团）股份有限公司','合资建设',50,'生物药 CDMO 产能','上海','医药生物','土建','2028-06-22','设备搬入','中','2026-04-16'],
      ['601225','陕西煤业','榆林高端煤化工基地','陕西煤业化工集团有限责任公司','合资建设',300,'煤基新材料 100 万吨/年','陕西','化工新材料','立项','2028-07-08','开工','低','2026-06-20'],
      ['002415','海康威视','杭州智能物联产业园','杭州海康威视数字技术股份有限公司','自建',55,'智能物联 / 安防设备','浙江','AI 与算力','设备搬入','2028-07-20','试产','高','2026-01-28'],
      ['600111','北方稀土','包头稀土功能材料基地','中国北方稀土（集团）高科技股份有限公司','自建',65,'稀土永磁 / 催化材料','内蒙古','有色与资源','安装调试','2028-08-08','量产','中','2025-09-30'],
      ['688256','寒武纪','昆山AI芯片先进封装','中科寒武纪科技股份有限公司','定增募投',45,'AI 芯片 Chiplet 封装','江苏','半导体','土建','2028-08-22','设备搬入','中','2026-05-12'],
      ['601668','中国建筑','雄安绿色建材产业园','中国建筑股份有限公司','政府代建',80,'装配式建筑 / 绿色建材','河北','建材与建筑','立项','2028-09-06','开工','低','2026-07-08'],
      ['300015','爱尔眼科','长沙眼科医疗产业园','爱尔眼科医院集团股份有限公司','自建',30,'眼科医疗 / 视光设备','湖南','医药生物','封顶','2028-09-20','设备搬入','中','2026-02-08'],
      ['600009','上海机场','浦东国际机场四期配套','上海国际机场股份有限公司','政府代建',120,'机场配套 / 智慧物流','上海','建材与建筑','土建','2028-10-12','封顶','低','2026-06-15']
    ];

    const IND_NATURE_OPTS = ['自建', '定增募投', '可转债募投', '合资建设', '收购产能', '政府代建'];
    const IND_IND_OPTS = ['半导体', 'AI 与算力', '新能源（光储风）', '锂电与新能源车', '化工新材料', '有色与资源', '医药生物', '军工与高端制造', '消费与轻工', '电力与公用', '建材与建筑'];
    const IND_STAGE_OPTS = ['立项', '开工', '土建', '封顶', '设备搬入', '安装调试', '试产', '小批量', '量产', '并网'];
    const IND_STAGE_PCT = { '立项': 8, '开工': 20, '土建': 35, '封顶': 50, '设备搬入': 65, '安装调试': 75, '试产': 85, '小批量': 92, '量产': 100, '并网': 100 };

    function indSeed() {
      return IND_SEED_RAW.map((r, i) => ({
        id: 'ind' + (i + 1),
        code: r[0], name: r[1], proj: r[2], subject: r[3], nature: r[4],
        amt: r[5], product: r[6], prov: r[7], ind: r[8],
        stage: r[9], next: r[10], nextStage: r[11], conf: r[12], start: r[13],
        custom: false
      }));
    }

    // 用户改过就用本地存的那份，没改过用内置基准库
    const indList = computed(() => (Array.isArray(D.indProjects) && D.indProjects.length ? D.indProjects : indSeed()));

    const indQ = ref('');
    const indInd = ref('');
    const indNature = ref('');
    const indMonth = ref('');
    const indKeyOnly = ref(false);
    // 20261117j：年 / 月分开选 + 全部地区 + 节点 / 时间 / 地点筛选
    const indYear = ref('');
    const indMon = ref('');
    const indProv = ref('');
    const indNode = ref('');
    const indPlace = ref('');
    const indRange = ref('');
    const indYearOpts = computed(() => {
      const s = {};
      indList.value.forEach(p => { const m = String(p.next || '').slice(0, 4); if (m) s[m] = 1; });
      return Object.keys(s).sort();
    });
    const indMonOpts = ['01','02','03','04','05','06','07','08','09','10','11','12'];
    const indProvOpts = computed(() => {
      const s = {};
      indList.value.forEach(p => { if (p.prov) s[p.prov] = 1; });
      return Object.keys(s).sort();
    });
    function indClearMonth() { indYear.value = ''; indMon.value = ''; indMonth.value = ''; }
    function indPickMonth(k) {
      const m = String(k || '').match(/^(\d{4})-(\d{2})$/);
      if (m) { indYear.value = m[1]; indMon.value = m[2]; indMonth.value = k; }
      else indClearMonth();
    }
    function indRangeDays() {
      const n = Number(indRange.value);
      return isNaN(n) || n <= 0 ? 0 : n;
    }

    function indParse(d) {
      const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return null;
      return Date.UTC(+m[1], +m[2] - 1, +m[3]);
    }
    function indTodayUTC() {
      const t = new Date();
      return Date.UTC(t.getFullYear(), t.getMonth(), t.getDate());
    }
    /** 距今天还有多少自然日（负数=已过） */
    function indDays(d) {
      const x = indParse(d);
      return x == null ? null : Math.round((x - indTodayUTC()) / 86400000);
    }
    function indDayText(d) {
      const n = indDays(d);
      if (n == null) return '—';
      if (n === 0) return '就在今天';
      return n > 0 ? '还有 ' + n + ' 天' : '已过 ' + Math.abs(n) + ' 天';
    }
    function indMonthLabel(k) {
      const m = String(k || '').match(/^(\d{4})-(\d{2})$/);
      if (!m) return k || '未填日期';
      const d = new Date();
      const cur = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      const base = m[1].slice(2) + ' 年 ' + Number(m[2]) + ' 月';
      return k === cur ? '本月（' + base + '）' : base;
    }
    function indPct(p) {
      const v = IND_STAGE_PCT[p && p.stage];
      return v == null ? 10 : v;
    }
    function indNatCls(n) {
      return n === '自建' ? 'nat-self'
        : n === '合资建设' ? 'nat-jv'
        : n === '政府代建' ? 'nat-gov'
        : n === '收购产能' ? 'nat-ma'
        : 'nat-raise';
    }
    function indStageCls(s) {
      if (/量产|并网/.test(String(s || ''))) return 'st-hot';
      if (/试产|小批量/.test(String(s || ''))) return 'st-warm';
      if (/设备搬入|安装调试/.test(String(s || ''))) return 'st-mid';
      return 'st-cold';
    }
    /** 确定性中文 → CSS 类名（避免直接用中文类名） */
    function indConfCls(c) {
      return c === '高' ? 'high' : c === '低' ? 'low' : 'mid';
    }

    const indFiltered = computed(() => {
      const q = String(indQ.value || '').trim().toLowerCase();
      const place = String(indPlace.value || '').trim().toLowerCase();
      const range = indRangeDays();
      const today = indTodayUTC();
      return indList.value.filter(p => {
        if (indInd.value && p.ind !== indInd.value) return false;
        if (indNature.value && p.nature !== indNature.value) return false;
        if (indKeyOnly.value && !/量产|并网/.test(String(p.nextStage || ''))) return false;
        // 年 / 月分开选（与月份条联动，两者同时满足）
        if (indYear.value && String(p.next || '').slice(0, 4) !== indYear.value) return false;
        if (indMon.value && String(p.next || '').slice(5, 7) !== indMon.value) return false;
        // 全部地区（省份）筛选
        if (indProv.value && p.prov !== indProv.value) return false;
        // 节点筛选：当前阶段或下一节点
        if (indNode.value && p.stage !== indNode.value && p.nextStage !== indNode.value) return false;
        // 时间筛选：节点日期在 N 天内
        if (range) {
          const d = indDays(p.next);
          if (d == null || d < 0 || d > range) return false;
        }
        // 地点筛选：省份 / 项目 / 投资主体 / 产品里匹配地名关键词
        if (place) {
          const hay = [p.prov, p.proj, p.subject, p.product].join(' ').toLowerCase();
          if (hay.indexOf(place) === -1) return false;
        }
        if (q) {
          const hay = [p.code, p.name, p.proj, p.subject, p.product, p.prov, p.ind].join(' ').toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      }).slice().sort((a, b) => {
        const x = String(a.next || '9999'), y = String(b.next || '9999');
        return x < y ? -1 : x > y ? 1 : 0;
      });
    });

    /** 24 个月的月份标签条（当前月开头，含每月节点数）；按年分组显示 */
    const indMonths = computed(() => {
      const map = {};
      indList.value.forEach(p => {
        const k = String(p.next || '').slice(0, 7);
        if (!k) return;
        map[k] = (map[k] || 0) + 1;
      });
      const out = [];
      const now = new Date();
      for (let i = 0; i < 24; i++) {
        const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
        const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
        out.push({ key: k, label: indMonthLabel(k), n: map[k] || 0, year: String(d.getFullYear()) });
      }
      // 24 个月之外仍有节点的月份追加在后面，避免被筛掉看不到
      Object.keys(map).sort().forEach(k => {
        if (!out.some(m => m.key === k)) {
          const y = k.slice(0, 4);
          out.push({ key: k, label: indMonthLabel(k), n: map[k], year: y });
        }
      });
      return out;
    });
    /** 月份条按年份分组，每组带年份标题 */
    const indMonthYears = computed(() => {
      const g = {};
      indMonths.value.forEach(m => {
        const y = m.year || String(m.key || '').slice(0, 4) || '其他';
        if (!g[y]) g[y] = { year: y, months: [] };
        g[y].months.push(m);
      });
      return Object.keys(g).sort().map(k => g[k]);
    });

    /** 按月份分组（组内按日期升序），供表格渲染 */
    const indGroups = computed(() => {
      const src = indMonth.value
        ? indFiltered.value.filter(p => String(p.next || '').slice(0, 7) === indMonth.value)
        : indFiltered.value;
      const groups = [];
      let cur = null;
      src.forEach(p => {
        const k = String(p.next || '').slice(0, 7) || 'nodate';
        if (!cur || cur.key !== k) { cur = { key: k, label: indMonthLabel(k), items: [], amt: 0 }; groups.push(cur); }
        cur.items.push(p);
        cur.amt += (Number(p.amt) || 0);
      });
      return groups;
    });

    const indStats = computed(() => {
      const all = indFiltered.value;
      const codes = {};
      let amt = 0, in30 = 0, hot = 0, soon = 0;
      all.forEach(p => {
        codes[p.code] = 1;
        amt += (Number(p.amt) || 0);
        const n = indDays(p.next);
        if (n != null && n >= 0 && n <= 30) in30 += 1;
        if (/量产|并网/.test(String(p.nextStage || ''))) hot += 1;
        if (/试产|小批量/.test(String(p.nextStage || ''))) soon += 1;
      });
      return { n: all.length, codes: Object.keys(codes).length, amt: amt, in30: in30, hot: hot, soon: soon };
    });

    // ---- 20261117j：产能投放预警（距试产 100 天预警 / 10 天内预警板块）----
    /** 是否属于产能兑现类节点（试产 / 小批量 / 量产 / 并网） */
    function indIsProdNode(p) {
      return /试产|小批量|量产|并网/.test(String((p && p.nextStage) || ''));
    }
    /** 预警等级：'10d'（10 天内，红）/ '100d'（100 天内，橙）/ ''（无） */
    function indWarnLevel(p) {
      const n = indDays(p && p.next);
      if (n == null || n < 0 || n > 100) return '';
      if (!indIsProdNode(p)) return '';
      return n <= 10 ? '10d' : '100d';
    }
    function indWarnText(p) {
      const lv = indWarnLevel(p);
      if (!lv) return '';
      const n = indDays(p.next);
      return lv === '10d' ? ('🚨 ' + n + '天内投产预警') : ('⚠ 距试产 ' + n + ' 天');
    }
    /** 10 天内预警板块汇总：按产业聚合，供顶部预警条展示 */
    const indWarnBoards = computed(() => {
      const m = {};
      indFiltered.value.forEach(p => {
        if (indWarnLevel(p) !== '10d') return;
        const k = p.ind || '其他';
        if (!m[k]) m[k] = { name: k, n: 0, items: [] };
        m[k].n += 1;
        m[k].items.push(p);
      });
      return Object.keys(m).map(k => m[k]).sort((a, b) => b.n - a.n);
    });
    const indWarn100Count = computed(() => indFiltered.value.filter(p => indWarnLevel(p) === '100d').length);

    // ========================================================================
    // 20261120k：投产前股价「启动天数」量化回测
    //   命题：新建项目正式投产（试产 / 小批量 / 量产 / 并网）前，股价通常提前多少天启动一波上涨？
    //   口径（可复现、不含主观判断）：
    //     ① 拉近 600 根日K（腾讯日线，不复权真实价）；
    //     ② 以投产节点日 D 为终点、D 前 120 个交易日为观察窗（不足则从上市起点算）；
    //     ③ 定位窗口内波段低点 L，再从 L 向后找「启动确认日 S」，需同时满足 ≥2 条：
    //        · 收盘站上 MA5 且 MA5 > MA10（短均线金叉，趋势转向）
    //        · 当日成交量 ≥ 前 20 日均量 × 1.5（量能确认，非缩量反抽）
    //        · 自 L 起累计涨幅 ≥ 5%（已有启动实质）
    //        且 L → 窗口最高收盘涨幅 ≥ 8%，才认定为「一波上涨」，否则视为未启动；
    //     ④ 提前天数 = D − S（自然日）；同时给启动波涨幅、同期沪深300 涨幅、超额收益；
    //     ⑤ 跨项目汇总中位数 / 均值 / P25 / P75，并按产业分组；
    //     ⑥ 对未来节点：预计启动窗口 = D − 同产业（样本 < 3 时用全样本）中位提前天数。
    //   为什么这么算：投产属于「产能兑现」预期事件，市场按预期提前定价，启动点通常落在
    //   预期开始发酵时（均线转向 + 放量），而不是投产当天；三重确认可过滤下跌中继的反抽。
    // ========================================================================
    const IND_PR_WIN = 120;         // 观察窗（交易日）
    const IND_PR_MIN_GAIN = 0.08;   // 启动波最小涨幅（低点→窗口最高收盘）
    const IND_PR_MAX_LEAD = 300;    // 有效提前天数上限（超过视为与本次投产无因果）
    const IND_PR_PROD_RE = /试产|小批量|量产|并网/;   // 产能兑现类节点 = 投产

    const indPrOpen = ref(false);
    const indPrBusy = ref(false);
    const indPrErr = ref('');
    const indPrRows = ref([]);
    const indPrStats = ref(null);
    const indPrInds = ref([]);
    const indPrDoneAt = ref('');
    const indPrOnlyHit = ref(false);
    const _indPrCache = new Map();   // 股票代码 → 日K（同一家公司多个项目只拉一次）

    /** i 处往前 n 根收盘均线（含当日；不足返回 null） */
    function indPrMa(bars, i, n) {
      if (i - n + 1 < 0) return null;
      let s = 0;
      for (let k = i - n + 1; k <= i; k++) s += bars[k].close;
      return s / n;
    }
    /** i 处往前 n 根均量（不含当日） */
    function indPrVolAvg(bars, i, n) {
      if (i - n < 0) return null;
      let s = 0;
      for (let k = i - n; k < i; k++) s += (Number(bars[k].volume) || 0);
      return s / n;
    }

    /**
     * 单只股票 × 单个投产节点 → 启动点回测（纯函数，便于单测）。
     * @param {Array<{date,close,volume}>} bars 日K（按日期升序）
     * @param {string} nodeDate 投产节点日 'YYYY-MM-DD'
     * @param {Array} idxBars 沪深300 日K（可选，算超额收益）
     * @returns {{ok:boolean,status:string,startDate:string,leadDays:?number,leadBars:?number,
     *            lowDate:string,lowClose:?number,peakClose:?number,gainPct:?number,
     *            idxGainPct:?number,alphaPct:?number,note:string}}
     */
    function indPrAnalyze(bars, nodeDate, idxBars) {
      const out = {
        ok: false, status: 'nodata', startDate: '', leadDays: null, leadBars: null,
        lowDate: '', lowClose: null, peakClose: null, gainPct: null,
        idxGainPct: null, alphaPct: null, note: '',
        // 20261125b：本阶段涨跌幅（未启动=下跌波段跌幅；已启动=低点至今涨幅）
        stageChgPct: null, stageFrom: '', stageTo: ''
      };
      if (!Array.isArray(bars) || bars.length < 60) { out.note = '日K不足 60 根'; return out; }
      // 观测终点：节点日（含）之前最后一个交易日；节点在未来时即最新交易日
      let cut = -1;
      for (let i = 0; i < bars.length; i++) {
        if (String(bars[i].date) <= nodeDate) cut = i; else break;
      }
      if (cut < 40) { out.note = '节点日前日K不足 40 根'; return out; }
      const from = Math.max(0, cut - IND_PR_WIN + 1);
      // ① 窗口内波段低点 L
      let lowIdx = from;
      for (let i = from; i <= cut; i++) if (bars[i].close < bars[lowIdx].close) lowIdx = i;
      out.lowDate = bars[lowIdx].date;
      out.lowClose = bars[lowIdx].close;
      // 20261125b：下跌波段的起点高点 = 窗口内 (from ~ lowIdx) 的最高收盘，用于未启动时的跌幅
      let dropIdx = from;
      for (let i = from; i <= lowIdx; i++) if (bars[i].close > bars[dropIdx].close) dropIdx = i;
      const dropHigh = bars[dropIdx].close;
      // ② 启动确认日 S（L 之后首个满足 ≥2 条条件者）
      let start = -1;
      for (let i = lowIdx + 1; i <= cut; i++) {
        const c = bars[i].close;
        const ma5 = indPrMa(bars, i, 5), ma10 = indPrMa(bars, i, 10);
        const vavg = indPrVolAvg(bars, i, 20);
        let hits = 0;
        if (ma5 != null && ma10 != null && c > ma5 && ma5 > ma10) hits++;
        if (vavg != null && Number(bars[i].volume) >= vavg * 1.5) hits++;
        if (bars[lowIdx].close > 0 && c / bars[lowIdx].close - 1 >= 0.05) hits++;
        if (hits >= 2) { start = i; break; }
      }
      // ③ 窗口内波段高点
      let peakIdx = lowIdx;
      for (let i = lowIdx; i <= cut; i++) if (bars[i].close > bars[peakIdx].close) peakIdx = i;
      out.peakClose = bars[peakIdx].close;
      out.gainPct = bars[lowIdx].close > 0 ? (bars[peakIdx].close / bars[lowIdx].close - 1) * 100 : null;
      if (start < 0 || out.gainPct == null || out.gainPct < IND_PR_MIN_GAIN * 100) {
        out.status = 'cold';
        // 20261125b：未启动 → 本阶段涨跌幅 = 下跌波段（高点 → 低点）跌幅，负数用绿色
        out.stageChgPct = dropHigh > 0 ? (out.lowClose / dropHigh - 1) * 100 : null;
        out.stageFrom = bars[dropIdx].date;
        out.stageTo = out.lowDate;
        out.note = start < 0 ? '窗口内未出现启动信号' : ('最大波段仅 ' + out.gainPct.toFixed(1) + '%，不足 8%');
        return out;
      }
      // 20261125b：已启动 → 本阶段涨跌幅 = 低点 → 窗口末根收盘的涨幅，正数用红色
      out.stageChgPct = out.lowClose > 0 ? (bars[cut].close / out.lowClose - 1) * 100 : null;
      out.stageFrom = out.lowDate;
      out.stageTo = bars[cut].date;
      // ④ 提前天数 = 节点日 − 启动日
      out.ok = true;
      out.status = 'live';
      out.startDate = bars[start].date;
      const dS = Date.parse(out.startDate + 'T00:00:00Z');
      const dD = Date.parse(String(nodeDate) + 'T00:00:00Z');
      out.leadDays = Math.round((dD - dS) / 86400000);
      out.leadBars = cut - start;
      // ⑤ 同期沪深300 涨幅 → 超额
      if (Array.isArray(idxBars) && idxBars.length) {
        const pick = (d) => { let r = null; for (const b of idxBars) { if (String(b.date) <= d) r = b; else break; } return r; };
        const a = pick(out.startDate), b2 = pick(bars[cut].date);
        if (a && b2 && a.close > 0) {
          out.idxGainPct = (b2.close / a.close - 1) * 100;
          out.alphaPct = out.gainPct - out.idxGainPct;
        }
      }
      return out;
    }

    /** 分位数（p=0.5 即中位数） */
    function indPrPct(arr, p) {
      if (!Array.isArray(arr) || !arr.length) return null;
      const a = arr.slice().sort((x, y) => x - y);
      const i = Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * p)));
      return a[i];
    }

    /** 执行回测：拉K线（按代码去重、并发 4）+ 逐项计算 + 汇总 */
    async function indPrRun() {
      if (indPrBusy.value) return;
      const src = indFiltered.value.filter(p => p.code && p.next && IND_PR_PROD_RE.test(String(p.nextStage || '')));
      if (!src.length) {
        indPrRows.value = []; indPrStats.value = null; indPrInds.value = [];
        indPrErr.value = '当前筛选范围内没有「试产 / 小批量 / 量产 / 并网」类投产节点，请放宽筛选后再算。';
        return;
      }
      indPrBusy.value = true; indPrErr.value = '';
      try {
        // 沪深300 一次（用于超额收益）
        let idxBars = [];
        try { idxBars = await StockAPI.getKline('sh000300', '', '', 600) || []; } catch (e) { idxBars = []; }
        // 同代码去重拉K线，并发 4
        const codes = Array.from(new Set(src.map(p => String(p.code))));
        let cursor = 0;
        const worker = async () => {
          while (cursor < codes.length) {
            const c = codes[cursor++];
            if (_indPrCache.has(c)) continue;
            try { _indPrCache.set(c, (await StockAPI.getKline(c, '', '', 600)) || []); }
            catch (e) { _indPrCache.set(c, []); }
          }
        };
        await Promise.all(Array.from({ length: Math.min(4, codes.length) }, worker));
        // 逐项目计算
        const rows = src.map(p => {
          const bars = _indPrCache.get(String(p.code)) || [];
          const pr = indPrAnalyze(bars, String(p.next), idxBars);
          return Object.assign({}, p, { pr: pr, days: indDays(p.next) });
        }).sort((a, b) => {
          const x = String(a.next || '9999'), y = String(b.next || '9999');
          return x < y ? -1 : x > y ? 1 : 0;
        });
        indPrRows.value = rows;
        // 汇总：仅统计有效样本（已启动 + 提前天数在 0~300 天内）
        const okRows = rows.filter(r => r.pr.ok && r.pr.leadDays != null && r.pr.leadDays >= 0 && r.pr.leadDays <= IND_PR_MAX_LEAD);
        const leads = okRows.map(r => r.pr.leadDays);
        const gains = okRows.map(r => r.pr.gainPct).filter(v => v != null);
        const alphas = okRows.map(r => r.pr.alphaPct).filter(v => v != null);
        indPrStats.value = {
          total: rows.length,
          hit: okRows.length,
          med: indPrPct(leads, 0.5),
          avg: leads.length ? leads.reduce((s, v) => s + v, 0) / leads.length : null,
          p25: indPrPct(leads, 0.25),
          p75: indPrPct(leads, 0.75),
          gainMed: indPrPct(gains, 0.5),
          alphaMed: indPrPct(alphas, 0.5),
          cold: rows.filter(r => r.pr.status === 'cold').length,
          nodata: rows.filter(r => r.pr.status === 'nodata').length,
          codes: Object.keys(okRows.reduce((m, r) => { m[r.code] = 1; return m; }, {})).length
        };
        // 按产业分组（样本数 ≥1 才展示）
        const g = {};
        okRows.forEach(r => {
          const k = r.ind || '其他';
          if (!g[k]) g[k] = { name: k, leads: [], gains: [] };
          g[k].leads.push(r.pr.leadDays);
          if (r.pr.gainPct != null) g[k].gains.push(r.pr.gainPct);
        });
        indPrInds.value = Object.keys(g).map(k => ({
          name: k, n: g[k].leads.length,
          med: indPrPct(g[k].leads, 0.5),
          // 20261125b：产业内 P25/P75，用于回推「预测启动区间」（提前天数越多→启动越早）
          p25: indPrPct(g[k].leads, 0.25),
          p75: indPrPct(g[k].leads, 0.75),
          gainMed: indPrPct(g[k].gains, 0.5)
        })).filter(x => x.n).sort((a, b) => b.n - a.n || (a.med - b.med));
        // 20261125b：区间依赖上面算出的 stats/inds，回测完成后一次性预计算到每行
        rows.forEach(r => { r.win = indPrWindow(r); });
        indPrDoneAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      } catch (e) {
        indPrErr.value = '计算失败：' + (e && e.message ? e.message : e);
      } finally {
        indPrBusy.value = false;
      }
    }

    function indPrToggle() {
      indPrOpen.value = !indPrOpen.value;
      if (indPrOpen.value && !indPrRows.value.length && !indPrBusy.value) indPrRun();
    }

    /** 明细展示用：未启动的未来节点 → 用同产业（样本 < 3 用全样本）中位提前天数回推「预计启动日」 */
    function indPrForecast(row) {
      if (!row || !row.pr || row.pr.ok) return null;
      const days = row.days;
      if (days == null || days <= 0) return null;
      const s = indPrStats.value;
      if (!s || s.med == null) return null;
      const g = indPrInds.value.find(x => x.name === (row.ind || '其他'));
      const med = (g && g.n >= 3) ? g.med : s.med;
      if (med == null) return null;
      const dD = indParse(row.next);
      if (dD == null) return null;
      const t = dD - med * 86400000;
      const dt = new Date(t);
      const startDate = dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dt.getUTCDate()).padStart(2, '0');
      return {
        med: Math.round(med),
        startDate: startDate,
        left: Math.round((t - indTodayUTC()) / 86400000),
        sample: (g && g.n >= 3) ? g.n : (s.hit || 0)
      };
    }

    /** 20261125b：预测启动区间 —— 用同产业（样本 <3 时用全样本）启动提前天数的 P25~P75 回推。
     *  提前天数越大 → 启动越早，故区间 = [节点日 − P75, 节点日 − P25]。
     *  判据：今天是否落在该区间内 → 红色(ind-pr-up)；否则绿色(ind-pr-dn)。 */
    function indPrWindow(row) {
      if (!row || !row.next) return null;
      const s = indPrStats.value;
      if (!s || s.p25 == null || s.p75 == null) return null;
      const g = indPrInds.value.find(x => x.name === (row.ind || '其他'));
      const useG = !!(g && g.n >= 3 && g.p25 != null && g.p75 != null);
      const p25 = useG ? g.p25 : s.p25;
      const p75 = useG ? g.p75 : s.p75;
      const dD = indParse(row.next);
      if (dD == null || p25 == null || p75 == null) return null;
      const fmt = (ms) => {
        const dt = new Date(ms);
        return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dt.getUTCDate()).padStart(2, '0');
      };
      const early = Math.max(p25, p75), late = Math.min(p25, p75);
      const startISO = fmt(dD - early * 86400000);
      const endISO = fmt(dD - late * 86400000);
      const todayISO = fmt(indTodayUTC());
      return {
        startISO: startISO, endISO: endISO,
        inWindow: todayISO >= startISO && todayISO <= endISO,
        p25: Math.round(p25), p75: Math.round(p75),
        sample: useG ? g.n : (s.hit || 0),
        todayISO: todayISO
      };
    }

    /** 状态文案 + CSS 类 */
    function indPrStatus(row) {
      const pr = row && row.pr;
      if (!pr) return { text: '—', cls: 'no' };
      if (pr.status === 'nodata') return { text: '数据不足', cls: 'no' };
      if (pr.status === 'cold') {
        const f = indPrForecast(row);
        if (f) {
          return f.left > 0
            ? { text: '未启动 · 预计 ' + f.startDate.slice(5) + ' 启动（' + f.left + ' 天后）', cls: 'cold' }
            : { text: '未启动 · 启动窗口已过 ' + Math.abs(f.left) + ' 天', cls: 'warm' };
        }
        return { text: '未启动', cls: 'cold' };
      }
      if (pr.leadDays != null && pr.leadDays > IND_PR_MAX_LEAD) return { text: '已启动 · 提前 ' + pr.leadDays + ' 天（过早）', cls: 'early' };
      return { text: (row.days != null && row.days < 0 ? '已投产 · ' : '已启动 · ') + '提前 ' + pr.leadDays + ' 天', cls: 'live' };
    }

    // ---- 20261117j：屏幕底部固定横向滚动条 ----
    // 表格列多，原生横向滚动条在表格底部；当表格很长时纵向滚动后看不到它。
    // 这里在屏幕底部放一条固定滚动条，宽度与最宽的表格一致，和所有 ind 表格的
    // scrollLeft 双向同步 —— 无论滚到哪一行，都能在屏幕下方左右拖动。
    const indDockBar = ref(null);
    const indDockInnerW = ref(1600);
    function indTableWraps() {
      try { return Array.prototype.slice.call(document.querySelectorAll('.ind-block .q-table-wrap')); }
      catch (e) { return []; }
    }
    function indRecalcDock() {
      nextTick(() => {
        let max = 1200;
        indTableWraps().forEach(w => { if (w.scrollWidth > max) max = w.scrollWidth; });
        indDockInnerW.value = max;
      });
    }
    let indHScrolling = false;
    function onIndDockScroll(e) {
      if (indHScrolling) return;
      indHScrolling = true;
      const sl = e.target.scrollLeft;
      indTableWraps().forEach(w => { if (Math.abs(w.scrollLeft - sl) > 1) w.scrollLeft = sl; });
      nextTick(() => { indHScrolling = false; });
    }
    function onIndTableScroll(e) {
      if (indHScrolling) return;
      const bar = indDockBar.value;
      if (!bar || Math.abs(bar.scrollLeft - e.target.scrollLeft) <= 1) return;
      indHScrolling = true;
      bar.scrollLeft = e.target.scrollLeft;
      nextTick(() => { indHScrolling = false; });
    }
    // 表内容变化（筛选/分组/切月）后重算底部滚动条宽度；切 tab 的 watch 在 quantTab 定义之后补
    watch([indGroups, indMonth, indYear, indMon], () => indRecalcDock(), { flush: 'post' });

    // ---- 新增 / 编辑表单 ----
    const indForm = reactive({
      open: false, editId: null,
      code: '', name: '', proj: '', subject: '', nature: '自建', amt: '',
      product: '', prov: '', ind: '半导体', stage: '开工', next: '', nextStage: '试产',
      conf: '中', start: '', note: ''
    });

    /** 任何写操作前先把内置基准库落到本地存储，后续一律以本地为准 */
    function indEnsure() {
      if (!Array.isArray(D.indProjects) || !D.indProjects.length) {
        D.indProjects = indSeed();
      }
      return D.indProjects;
    }
    function openIndForm(row) {
      indForm.open = true;
      if (row) {
        indForm.editId = row.id;
        ['code', 'name', 'proj', 'subject', 'nature', 'amt', 'product', 'prov', 'ind', 'stage', 'next', 'nextStage', 'conf', 'start', 'note'].forEach(k => {
          indForm[k] = row[k] == null ? '' : row[k];
        });
      } else {
        indForm.editId = null;
        Object.assign(indForm, {
          code: '', name: '', proj: '', subject: '', nature: '自建', amt: '',
          product: '', prov: '', ind: indInd.value || '半导体', stage: '开工',
          next: '', nextStage: '试产', conf: '中', start: Store.today(), note: ''
        });
      }
      const el = document.querySelector('.ind-form');
      if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    function closeIndForm() {
      indForm.open = false;
      indForm.editId = null;
    }
    function saveIndRow() {
      if (!String(indForm.name || '').trim()) { showToast('请填写上市公司名称', 'warn'); return; }
      if (!String(indForm.proj || '').trim()) { showToast('请填写项目名称', 'warn'); return; }
      if (!indParse(indForm.next)) { showToast('请填写下一节点日期（YYYY-MM-DD）', 'warn'); return; }
      const list = indEnsure();
      const rec = {
        id: indForm.editId || ('ind' + Date.now()),
        code: String(indForm.code || '').trim(),
        name: String(indForm.name || '').trim(),
        proj: String(indForm.proj || '').trim(),
        subject: String(indForm.subject || '').trim(),
        nature: indForm.nature || '自建',
        amt: indForm.amt === '' ? null : Number(indForm.amt),
        product: String(indForm.product || '').trim(),
        prov: String(indForm.prov || '').trim(),
        ind: indForm.ind || '半导体',
        stage: indForm.stage || '开工',
        next: indForm.next,
        nextStage: indForm.nextStage || '试产',
        conf: indForm.conf || '中',
        start: indForm.start || '',
        note: String(indForm.note || '').trim(),
        custom: true
      };
      const i = list.findIndex(x => x.id === rec.id);
      if (i >= 0) list.splice(i, 1, rec);
      else list.push(rec);
      Store.saveNow();
      closeIndForm();
      showToast((i >= 0 ? '已更新：' : '已新增：') + rec.name + ' · ' + rec.proj, 'success');
    }
    function delIndRow(row) {
      if (!row) return;
      if (!window.confirm('删除「' + row.name + ' · ' + row.proj + '」这条跟踪记录？')) return;
      const list = indEnsure();
      const i = list.findIndex(x => x.id === row.id);
      if (i >= 0) list.splice(i, 1);
      Store.saveNow();
      showToast('已删除该条跟踪记录', 'info');
    }
    function resetIndSeed() {
      if (!window.confirm('恢复内置样例基准库？你新增 / 修改的记录会被清空。')) return;
      D.indProjects = [];
      Store.saveNow();
      indClearMonth();
      showToast('已恢复内置样例（' + indSeed().length + ' 条）', 'success');
    }
    function indExportCsv() {
      // CSV 导出字段顺序保持既有口径（20261130b 页面列重排不涉及导出，避免改变用户既有表格习惯）
      const head = ['节点日期', '股票代码', '上市公司', '投资性质', '投资额(亿元)', '产品/产能', '省份/地区', '产业', '当前阶段', '下一节点', '确定性', '开工日期', '备注', '项目', '投资主体'];
      const rows = [head];
      indFiltered.value.forEach(p => {
        rows.push([p.next, p.code, p.name, p.nature, p.amt == null ? '' : p.amt, p.product, p.prov, p.ind, p.stage, p.nextStage, p.conf, p.start, p.note || '', p.proj, p.subject]);
      });
      const csv = '\ufeff' + rows.map(r => r.map(v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = '产业投资_工厂进度跟踪_' + Store.today() + '.csv';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      showToast('已导出 ' + indFiltered.value.length + ' 条项目跟踪（Excel 可直接打开）', 'success');
    }

    // ---- 全网检索项目：AI 检索 + 每条附豆包联网核实入口，结果可一键加入跟踪表 ----
    // 说明：项目现有豆包接口是固定「热搜榜」路由，没有通用全网搜索；真要实时抓取需另部署搜索 Worker。
    // 这里用用户已配置的 AI 接口做「产业项目检索」，结构化成跟踪表字段，并明确标注「AI 整理·需核实」，
    // 每条结果同时给「🔗 联网核实」直达豆包搜索，用户可自行验证节点日期 / 投资额后再加入。
    const indSearching = ref(false);
    const indSearchErr = ref('');
    const indSearchResults = ref([]);      // 候选项目数组（字段对齐 indForm）
    const indSearchPicked = ref({});       // {index:true} 勾选要加入的候选
    const indSearchQuery = ref('');        // 本次检索用的关键词（展示用）

    /** 把 AI 返回的候选项目归一成跟踪表字段，剔除明显无效项 */
    function indNormCandidate(x) {
      if (!x || typeof x !== 'object') return null;
      const name = String(x.name || x.company || '').trim();
      let proj = String(x.proj || x.project || x.title || '').trim();
      if (!name && !proj) return null;
      const normEnum = (v, opts, def) => {
        const s = String(v || '').trim();
        const hit = opts.find(o => s === o || s.indexOf(o) >= 0 || o.indexOf(s) >= 0 && s.length >= 2);
        return hit || def;
      };
      // 下一节点日期：接受 YYYY-MM-DD / YYYY年M月D日，取不到留空（加入时要求补填）
      let next = String(x.next || x.nextDate || x.date || '').trim();
      let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(next);
      if (m) next = m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0');
      else {
        m = /(\d{4})年(\d{1,2})月(\d{1,2})日?/.exec(next);
        next = m ? (m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0')) : '';
      }
      let start = String(x.start || x.startDate || '').trim();
      m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(start);
      if (m) start = m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0');
      else start = '';
      const amtRaw = x.amt != null ? x.amt : (x.amount != null ? x.amount : x.invest);
      const amtNum = parseFloat(String(amtRaw == null ? '' : amtRaw).replace(/[^\d.\-]/g, ''));
      return {
        code: String(x.code || '').replace(/\D/g, '').slice(0, 6),
        name: name,
        proj: proj || (name + ' 产能项目'),
        subject: String(x.subject || '').trim(),
        nature: normEnum(x.nature, IND_NATURE_OPTS, '自建'),
        amt: isNaN(amtNum) ? null : amtNum,
        product: String(x.product || x.capacity || '').trim(),
        prov: String(x.prov || x.province || x.region || '').trim(),
        ind: normEnum(x.ind || x.industry, IND_IND_OPTS, '半导体'),
        stage: normEnum(x.stage, IND_STAGE_OPTS, '开工'),
        next: next,
        nextStage: normEnum(x.nextStage || x.milestone, IND_STAGE_OPTS, '试产'),
        conf: /高|确定|已公告|已签约/.test(String(x.conf || x.note || '')) ? '高' : (/低|传闻|规划|意向/.test(String(x.conf || x.note || '')) ? '低' : '中'),
        start: start,
        note: String(x.note || x.source || '').trim().slice(0, 60),
        sourceUrl: String(x.url || x.sourceUrl || '').trim().slice(0, 300)
      };
    }

    /** 全网检索：调 AI 生成候选项目清单（结构化 JSON） */
    async function indNetSearch() {
      if (indSearching.value) return;
      const kw = String(indQ.value || '').trim();
      if (!kw) { showToast('请先在搜索框输入关键词（公司 / 产业 / 地区 / 产品）', 'warn'); return; }
      if (!aiConfigured.value) {
        indSearchErr.value = '未配置 AI 接口：请在「偏好设置 → AI 解读」填入 API 地址、密钥与模型后重试';
        showToast('请先在「偏好设置 → AI 解读」配置 AI 接口', 'info');
        showPrefs.value = true;
        return;
      }
      indSearching.value = true;
      indSearchErr.value = '';
      indSearchResults.value = [];
      indSearchPicked.value = {};
      indSearchQuery.value = kw;
      try {
        const sys = '你是 A 股产业投资研究助理，熟悉全国上市公司的在建工程、募投项目、新工厂与产能投放。'
          + '你只能基于公开信息中真实存在的上市公司与项目作答；不确定或缺失的字段留空，绝不编造股票代码。'
          + '输出必须是严格的 JSON 对象（不要 markdown 代码块、不要多余文字），结构：'
          + '{"list":[{"code":"6位A股代码","name":"上市公司简称","proj":"项目/工厂名称",'
          + '"subject":"投资主体全称","nature":"自建/定增募投/可转债募投/合资建设/收购产能/政府代建之一",'
          + '"amt":投资额数字单位亿元,"product":"产品/产能","prov":"省份或地区",'
          + '"ind":"半导体/AI 与算力/新能源（光储风）/锂电与新能源车/化工新材料/有色与资源/医药生物/军工与高端制造/消费与轻工/电力与公用/建材与建筑 之一",'
          + '"stage":"立项/开工/土建/封顶/设备搬入/安装调试/试产/小批量/量产/并网 之一（当前进度）",'
          + '"next":"下一节点日期 YYYY-MM-DD","nextStage":"下一节点阶段（同上枚举，如 量产/并网/试产）",'
          + '"start":"开工日期 YYYY-MM-DD","conf":"高/中/低","note":"信息来源或依据，30字内","url":"可核实的网页链接，没有就留空"}]}';
        const user = '【检索关键词】' + kw + '\n'
          + '请列出全国范围内与该关键词相关的、真实存在的上市公司工厂 / 产能投放项目，最多 8 条。'
          + '优先给有明确公告、环评公示或地方重大项目清单依据的；每条的 next（下一节点日期）尽量精确到日。'
          + '严格按上面的 JSON 结构输出；字段拿不准就留空，不要编造。';
        const res = await callOpenAICompat(
          [{ role: 'system', content: sys }, { role: 'user', content: user }],
          { maxTokens: 4000, timeoutMs: 120000 }
        );
        if (!res.ok) throw new Error(res.error || 'AI 调用失败');
        const mm = String(res.content || '').match(/\{[\s\S]*\}/);
        let arr = [];
        if (mm) {
          try { const j = JSON.parse(mm[0]); arr = Array.isArray(j) ? j : (j && Array.isArray(j.list) ? j.list : []); } catch (e) { arr = []; }
        }
        if (!arr.length) {
          // 兜底：模型偶尔直接返回数组
          try { const a2 = JSON.parse(String(res.content || '').trim()); if (Array.isArray(a2)) arr = a2; } catch (e) { /* ignore */ }
        }
        const cleaned = arr.map(indNormCandidate).filter(Boolean).slice(0, 8);
        if (!cleaned.length) throw new Error('AI 未返回可识别的项目（可换个关键词或重试）');
        indSearchResults.value = cleaned;
        const picked = {};
        cleaned.forEach((_, i) => { picked[i] = true; });   // 默认全选，方便一键加入
        indSearchPicked.value = picked;
        showToast('检索到 ' + cleaned.length + ' 个候选项目（AI 整理，加入前请联网核实）', 'success');
      } catch (e) {
        indSearchErr.value = '检索失败：' + ((e && e.message) ? e.message : e);
        showToast(indSearchErr.value, 'error');
      } finally {
        indSearching.value = false;
      }
    }

    /** 把选中的候选项目一键加入跟踪表（按 代码+项目 去重） */
    function indAddSearchResults() {
      const list = indEnsure();
      const picked = indSearchPicked.value || {};
      let added = 0, dup = 0, invalid = 0;
      (indSearchResults.value || []).forEach((c, i) => {
        if (!picked[i]) return;
        if (!String(c.name || '').trim() || !indParse(c.next)) { invalid++; return; }
        const keyCode = String(c.code || '').trim();
        const dupHit = list.some(r => String(r.name || '').trim() === String(c.name).trim()
          && String(r.proj || '').trim() === String(c.proj).trim()
          && (!keyCode || String(r.code || '') === keyCode));
        if (dupHit) { dup++; return; }
        list.push({
          id: 'ind' + Date.now() + '_' + i,
          code: c.code || '', name: c.name, proj: c.proj, subject: c.subject || '',
          nature: c.nature, amt: c.amt, product: c.product || '', prov: c.prov || '', ind: c.ind,
          stage: c.stage, next: c.next, nextStage: c.nextStage, conf: c.conf, start: c.start || '',
          note: (c.note ? c.note + '｜' : '') + 'AI检索·待核实', custom: true
        });
        added++;
      });
      Store.saveNow();
      if (added) showToast('已加入 ' + added + ' 个项目' + (dup ? '（跳过 ' + dup + ' 个重复）' : '') + (invalid ? '，' + invalid + ' 个因缺名称/节点日期未加入' : ''), 'success');
      else showToast('没有可加入的项目' + (dup ? '（' + dup + ' 个已在表中）' : '') + (invalid ? '（' + invalid + ' 个缺名称或节点日期）' : ''), 'warn');
      if (added) { indSearchResults.value = []; indSearchPicked.value = {}; }
    }

    /** 单条候选加入 */
    function indAddOne(i) {
      const c = (indSearchResults.value || [])[i];
      if (!c) return;
      const picked = Object.assign({}, indSearchPicked.value); picked[i] = true; indSearchPicked.value = picked;
      indAddSearchResults();
    }

    /** 打开豆包联网搜索核实某条候选（关键词 = 公司 + 项目） */
    function indVerifyCandidate(c) {
      if (!c) return;
      const q = [c.name, c.proj].filter(Boolean).join(' ') + ' 投产 节点 投资额';
      doubaoSearch(q);
    }

    // ========================================================================
    // 20261117j：右侧「各省发改委投资大项目清单」
    //   口径：各省 / 市发改委公布的重大项目清单、核准 / 备案公示整理。字段与产业投资跟踪表
    //   对齐并额外带「发布时间 / 项目类别 / 核准文号 / 清单来源」；每条可展开查看完整跟踪内容，
    //   可「加入跟踪」直接写入 indProjects（复用同一套字段），内容只多不少。
    // 字段：prov, pub(发布时间), proj, code, name, subject, nature, amt, product, ind,
    //       stage, next, nextStage, conf, start, category, docNo, source
    // ========================================================================
    const FGW_SEED_RAW = [
      ['北京','2026-09-12','中芯京城 12 英寸集成电路生产线二期','688981','中芯国际','中芯京城集成电路制造（北京）有限公司','合资建设',497,'12 英寸晶圆 10 万片/月','半导体','设备搬入','2026-12-08','试产','中','2024-06-20','重大项目','京发改〔2024〕118号','2026年北京市重点工程计划'],
      ['浙江','2026-08-30','宁波一体化压铸生产基地','601689','拓普集团','拓普电动车底盘系统（宁波）有限公司','定增募投',40,'一体化压铸底盘 120 万套/年','锂电与新能源车','试产','2026-12-12','小批量','高','2025-03-10','技改项目','浙发改技改〔2025〕206号','浙江省扩大有效投资重大项目'],
      ['山东','2026-09-02','胶州上合冰箱互联工厂','600690','海尔智家','海尔智家（胶州）有限公司','自建',25,'高端冰箱 300 万台/年','消费与轻工','安装调试','2026-12-15','量产','高','2024-11-08','智能制造','鲁发改工业〔2024〕963号','山东省新旧动能转换重大项目'],
      ['河南','2026-08-18','洛阳基地动力电池二期','300750','宁德时代','中州时代新能源科技有限公司','自建',140,'动力电池 30GWh','锂电与新能源车','安装调试','2026-12-30','量产','高','2024-12-06','重大项目','豫发改能源〔2024〕1520号','河南省重点建设项目清单'],
      ['江苏','2026-09-20','南京滨江 5G 与算力基地二期','000063','中兴通讯','中兴通讯（南京）有限责任公司','自建',40,'服务器 / 基站整机','AI 与算力','封顶','2026-12-28','设备搬入','中','2025-07-22','新基建','苏发改高技〔2025〕884号','江苏省重大项目清单'],
      ['安徽','2026-08-25','合肥 40nm OLED 驱动芯片扩产','688249','晶合集成','合肥晶合集成电路股份有限公司','自建',210,'40nm 驱动芯片 4 万片/月','半导体','土建','2027-06-20','设备搬入','低','2025-10-10','集成电路','皖发改高技〔2025〕1188号','安徽省集成电路产业重点项目'],
      ['湖北','2026-09-08','华鲁恒升荆州基地二期','600426','华鲁恒升','华鲁恒升（荆州）有限公司','自建',100,'己二酸 / 尼龙 66','化工新材料','安装调试','2027-02-18','量产','中','2025-04-08','化工项目','鄂发改工业〔2025〕441号','湖北省重大项目建设计划'],
      ['内蒙古','2026-07-28','包头 20 万吨高纯晶硅','600438','通威股份','通威高纯晶硅（包头）有限公司','自建',100,'多晶硅 20 万吨/年','新能源（光储风）','设备搬入','2027-04-12','试产','中','2025-05-06','新能源','蒙发改能源〔2025〕612号','内蒙古新能源重点项目'],
      ['四川','2026-09-15','宜宾三江新区动力电池 30GWh','300750','宁德时代','四川时代新能源科技有限公司','自建',120,'动力电池 30GWh','锂电与新能源车','设备搬入','2027-05-20','试产','中','2025-01-20','重大项目','川发改产业〔2025〕233号','四川省重点项目清单'],
      ['广东','2026-08-12','佛山库卡智能制造基地二期','000333','美的集团','库卡机器人（广东）有限公司','自建',30,'工业机器人 3 万台/年','军工与高端制造','试产','2027-02-28','量产','高','2024-12-20','智能制造','粤发改产业〔2024〕1320号','广东省制造业重大项目'],
      ['重庆','2026-09-05','赛力斯超级工厂二期','601127','赛力斯','赛力斯汽车有限公司','自建',90,'增程 / 纯电整车 20 万辆','锂电与新能源车','设备搬入','2027-06-10','量产','中','2024-12-12','汽车项目','渝发改工业〔2024〕980号','重庆市重大项目清单'],
      ['陕西','2026-08-22','铜川 HPBC 电池基地','601012','隆基绿能','隆基乐叶光伏科技（铜川）有限公司','自建',60,'HPBC 电池 12GW','新能源（光储风）','小批量','2026-12-25','量产','高','2025-02-18','新能源','陕发改能源〔2025〕305号','陕西省重点建设项目'],
      ['江西','2026-09-10','南昌半导体设备产业园','688012','中微公司','中微半导体设备（南昌）有限公司','自建',30,'MOCVD / 刻蚀设备 800 台/年','半导体','试产','2026-12-18','量产','中','2025-05-16','集成电路','赣发改高技〔2025〕720号','江西省电子信息产业项目'],
      ['上海','2026-02-12','临港 300mm 大硅片二期','688126','沪硅产业','上海新昇半导体科技有限公司','定增募投',132,'300mm 硅片 60 万片/月','半导体','土建','2027-09-10','设备搬入','低','2025-11-18','集成电路','沪发改高技〔2025〕156号','2026年上海市重大工程项目清单','浦东'],
      // 20261117o：上海 2026 重大工程补充（源自市发改委 184 项正式项目清单，单项目投资额未逐项披露故留「—」）
      ['上海','2026-02-12','临港实验室临港园区项目','—','临港实验室','临港实验室','政府代建',0,'重大科技基础设施','半导体','建成','2026-06-30','运行中','高','2022-03-10','重大项目','—','2026年上海市重大工程项目清单','浦东'],
      ['上海','2026-02-12','上海硬X射线自由电子激光装置项目','—','—','上海科技大学（建设法人）、中科院上海高等研究院','政府代建',104.36,'国家重大科技基础设施：8GeV超导直线加速器、3条波荡器线、3条光束线及首批10个实验站，装置总长约3.1公里','科技','在建','2027-12-31','建成','高','2018-04-01','重大项目','—','2026年上海市重大工程项目清单','浦东'],
      ['上海','2026-02-12','中国商飞总装制造中心浦东基地建设项目','—','中国商飞','中国商用飞机有限责任公司','自建',0,'C919 大飞机总装','军工与高端制造','在建','2027-12-31','投产','中','2019-08-01','重大项目','—','2026年上海市重大工程项目清单','浦东'],
      ['上海','2026-02-12','宁德时代未来能源技术研发及产业化基地项目','300750','宁德时代','宁德时代新能源科技股份有限公司','自建',0,'动力电池研发产业化','锂电与新能源车','在建','2027-06-30','试产','中','2024-01-01','新能源','—','2026年上海市重大工程项目清单','闵行'],
      ['上海','2026-02-12','格科半导体12英寸CIS集成电路研发与产业化项目','688728','格科微','格科微电子（上海）有限公司','自建',0,'12英寸 CIS 芯片','半导体','在建','2027-12-31','量产','中','2023-05-01','集成电路','—','2026年上海市重大工程项目清单','浦东'],
      ['上海','2026-02-12','特斯拉储能超级工厂项目二期','—','特斯拉','特斯拉（上海）有限公司','合资建设',0,'储能超级工厂','新能源（光储风）','在建','2027-03-31','量产','中','2025-01-01','新能源','—','2026年上海市重大工程项目清单','浦东'],
      ['上海','2026-02-12','中航商用航空发动机公司产业基地建设项目','—','中国航发商发','中国航发商用航空发动机有限责任公司','自建',0,'商用航空发动机','军工与高端制造','在建','2027-12-31','投产','中','2018-01-01','重大项目','—','2026年上海市重大工程项目清单','闵行'],
      ['上海','2026-02-12','浦东国际机场四期扩建及配套工程','600009','上海机场','上海国际机场股份有限公司','政府代建',0,'机场四期扩建','建材与建筑','在建','2028-12-31','投运','中','2022-01-01','基建项目','—','2026年上海市重大工程项目清单','浦东'],
      ['上海','2026-02-12','东方枢纽上海东站及配套工程','—','上海申铁','上海申铁投资有限公司','政府代建',0,'上海东站枢纽','建材与建筑','在建','2027-12-31','投运','中','2023-03-01','基建项目','—','2026年上海市重大工程项目清单','浦东'],
      ['上海','2026-02-12','市域线嘉闵线及北延伸','—','上海申铁','上海申铁投资有限公司','政府代建',0,'市域铁路嘉闵线','建材与建筑','在建','2028-06-30','通车','中','2021-12-01','基建项目','—','2026年上海市重大工程项目清单','闵行'],
      ['上海','2026-02-12','上海LNG站线扩建工程','600642','申能股份','申能（集团）有限公司','自建',0,'LNG 接收站扩建','电力与公用','在建','2027-12-31','投运','中','2023-01-01','能源项目','—','2026年上海市重大工程项目清单','金山'],
      ['上海','2026-02-12','上海市公共卫生临床中心应急医学中心项目','—','上海市公共卫生临床中心','上海市公共卫生临床中心','政府代建',0,'应急医学中心','医药','在建','2027-06-30','投用','高','2024-05-01','重大项目','—','2026年上海市重大工程项目清单','金山'],
      ['福建','2026-08-16','漳州核电 3 号机组','601985','中国核电','中核国电漳州能源有限公司','合资建设',400,'核电 1218MW','电力与公用','安装调试','2027-11-15','并网','中','2021-06-30','能源项目','闽发改能源〔2021〕410号','福建省重点建设项目'],
      ['湖南','2026-09-22','湘潭 8.6 代 AMOLED 面板','000725','京东方Ａ','成都京东方光电科技有限公司','政府代建',630,'8.6 代 AMOLED 3.2 万片/月','半导体','土建','2027-11-25','设备搬入','低','2025-04-10','显示面板','湘发改高技〔2025〕690号','湖南省重大项目清单'],
      ['云南','2026-08-28','玉溪湿法隔膜基地','002812','恩捷股份','云南恩捷新材料股份有限公司','自建',45,'湿法隔膜 20 亿平米/年','锂电与新能源车','试产','2027-01-08','量产','中','2025-04-15','新能源','云发改产业〔2025〕518号','云南省"三个一批"项目'],
      ['新疆','2026-07-20','昌吉新能源装备基地','600089','特变电工','特变电工新疆新能源股份有限公司','自建',50,'变压器 / 新能源装备','电力与公用','试产','2027-02-08','量产','中','2025-01-12','能源装备','新发改工业〔2025〕88号','新疆重点建设项目'],
      ['广西','2026-09-06','南宁新能源电池回收基地','002074','国轩高科','国轩高科（南宁）有限公司','合资建设',35,'废旧电池回收 10 万吨/年','锂电与新能源车','土建','2028-03-18','设备搬入','低','2026-02-10','循环经济','桂发改环资〔2026〕122号','广西重大项目清单'],
      ['辽宁','2026-08-14','沈阳航空产业园','600760','中航沈飞','沈阳飞机工业（集团）有限公司','自建',60,'航空整机结构件','军工与高端制造','封顶','2027-06-18','设备搬入','中','2025-06-06','军工项目','辽发改工业〔2025〕672号','辽宁省重点项目'],
      ['河北','2026-09-11','雄安绿色建材产业园','601668','中国建筑','中国建筑股份有限公司','政府代建',80,'装配式建筑 / 绿色建材','建材与建筑','立项','2028-09-06','开工','低','2026-07-08','基建项目','冀发改投资〔2026〕305号','雄安新区重点工程'],
      ['印尼','2026-08-06','印尼华飞湿法二期','603799','华友钴业','华飞镍钴（印尼）有限公司','合资建设',90,'硫酸镍 6 万吨/年','有色与资源','安装调试','2027-03-08','试产','中','2025-03-18','境外投资','境外投资备案〔2025〕66号','境外投资项目备案'],
      ['贵州','2026-09-01','贵阳算力数据中心集群','000977','浪潮信息','浪潮电子信息产业股份有限公司','政府代建',45,'AI 服务器 / 液冷整机柜','AI 与算力','土建','2027-10-08','设备搬入','低','2025-12-20','新基建','黔发改高技〔2025〕510号','贵州省数字经济的重点项目'],
      ['天津','2026-08-24','天津 8 英寸功率半导体扩产','688261','中电科','中电科半导体材料有限公司','自建',38,'8 英寸功率器件 30 万片/月','半导体','设备搬入','2027-12-16','试产','中','2025-09-12','集成电路','津发改高技〔2025〕268号','天津市重大项目清单'],
      // ===== 20261117k：扩充为「省 → 市 → 项目」三级，末位第 19 列 = 市 =====
      // 安徽（重点：7 市 10 项）
      ['安徽','2026-09-16','合肥新能源汽车整车基地','002594','比亚迪','比亚迪汽车工业有限公司合肥分公司','自建',120,'新能源整车 30 万辆/年','锂电与新能源车','设备搬入','2027-03-18','试产','高','2025-08-12','汽车项目','皖发改产业〔2025〕1310号','2026年安徽省重点建设项目清单','合肥'],
      ['安徽','2026-09-02','合肥光伏组件智能工厂','601012','隆基绿能','隆基乐叶光伏科技（合肥）有限公司','自建',80,'高效组件 10GW/年','新能源（光储风）','安装调试','2026-12-28','量产','高','2025-06-18','新能源','皖发改能源〔2025〕990号','2026年安徽省重点建设项目清单','合肥'],
      ['安徽','2026-08-20','合肥集成电路封测基地','600584','长电科技','长电科技（合肥）有限公司','合资建设',55,'晶圆级封测 20 亿颗/年','半导体','土建','2027-08-16','设备搬入','中','2025-11-05','集成电路','皖发改高技〔2025〕1210号','安徽省集成电路产业重点项目','合肥'],
      ['安徽','2026-09-08','芜湖工业机器人产业园','000333','美的集团','库卡机器人（安徽）有限公司','自建',45,'工业机器人 3 万台/年','军工与高端制造','试产','2027-01-20','量产','高','2025-04-16','智能制造','皖发改产业〔2025〕706号','2026年安徽省重点建设项目清单','芜湖'],
      ['安徽','2026-08-28','芜湖汽车电子产业园','600741','华域汽车','华域汽车系统（芜湖）有限公司','合资建设',35,'汽车电子 200 万套/年','锂电与新能源车','安装调试','2027-02-10','小批量','中','2025-07-20','汽车项目','皖发改产业〔2025〕812号','2026年安徽省重点建设项目清单','芜湖'],
      ['安徽','2026-09-11','蚌埠光伏玻璃基地','601865','福莱特','福莱特玻璃集团（蚌埠）有限公司','自建',60,'光伏玻璃 120 万吨/年','新能源（光储风）','设备搬入','2027-05-08','试产','中','2025-09-22','新能源','皖发改能源〔2025〕1105号','2026年安徽省重点建设项目清单','蚌埠'],
      ['安徽','2026-08-18','滁州动力电池生产基地','002074','国轩高科','国轩高科（滁州）有限公司','自建',100,'动力电池 20GWh','锂电与新能源车','安装调试','2027-04-12','量产','高','2025-05-30','重大项目','皖发改产业〔2025〕640号','2026年安徽省重点建设项目清单','滁州'],
      ['安徽','2026-09-14','马鞍山钢铁智能化技改','600019','宝钢股份','马鞍山钢铁股份有限公司','技改',90,'高端板材 300 万吨/年','有色与资源','封顶','2027-07-18','设备搬入','中','2025-10-28','技改项目','皖发改工业〔2025〕1266号','2026年安徽省重点建设项目清单','马鞍山'],
      ['安徽','2026-08-30','阜阳化工新材料产业园','600309','万华化学','万华化学（安徽）有限公司','自建',110,'MDI / 精细化工 60 万吨','化工新材料','土建','2028-03-20','设备搬入','低','2026-01-15','化工项目','皖发改工业〔2026〕88号','2026年安徽省重点建设项目清单','阜阳'],
      ['安徽','2026-09-05','宿州云计算数据中心','603019','中科曙光','曙光信息产业（宿州）有限公司','政府代建',50,'AI 服务器 / 液冷机柜','AI 与算力','安装调试','2027-01-28','试产','中','2025-08-08','新基建','皖发改高技〔2025〕964号','2026年安徽省重点建设项目清单','宿州'],
      // 江苏（3 市 3 项）
      ['江苏','2026-08-26','苏州生物医药产业园','600276','恒瑞医药','江苏恒瑞医药股份有限公司','自建',55,'创新药 / 生物制剂','医药','土建','2027-09-12','设备搬入','中','2025-12-08','重大项目','苏发改生物〔2025〕702号','江苏省重大项目清单','苏州'],
      ['江苏','2026-09-03','无锡集成电路封测基地','600584','长电科技','江苏长电科技股份有限公司','定增募投',70,'先进封装 30 亿颗/年','半导体','设备搬入','2027-02-28','试产','高','2025-06-16','集成电路','苏发改高技〔2025〕668号','江苏省重大项目清单','无锡'],
      ['江苏','2026-08-21','常州动力电池基地','300014','亿纬锂能','亿纬锂能（常州）有限公司','自建',80,'储能电池 20GWh','锂电与新能源车','安装调试','2027-05-16','量产','高','2025-04-28','新能源','苏发改产业〔2025〕522号','江苏省重大项目清单','常州'],
      // 广东（3 市 3 项）
      ['广东','2026-09-18','深圳新能源汽车基地','002594','比亚迪','比亚迪汽车工业有限公司','自建',150,'新能源整车 40 万辆/年','锂电与新能源车','土建','2027-11-08','设备搬入','中','2026-02-18','汽车项目','粤发改产业〔2026〕122号','2026年广东省重点建设项目计划','深圳'],
      ['广东','2026-09-06','广州智能网联汽车产业园','601238','广汽集团','广汽新能源汽车有限公司','合资建设',90,'智能网联整车 20 万辆','锂电与新能源车','设备搬入','2027-06-12','试产','中','2025-09-28','汽车项目','粤发改产业〔2025〕1160号','2026年广东省重点建设项目计划','广州'],
      ['广东','2026-08-24','东莞电子信息智造基地','002475','立讯精密','立讯精密工业（东莞）有限公司','自建',60,'智能终端模组 5000 万套','消费与轻工','封顶','2027-01-16','试产','高','2025-10-12','智能制造','粤发改产业〔2025〕1092号','广东省制造业重大项目','东莞'],
      // 浙江（2 市 2 项）
      ['浙江','2026-09-10','杭州云计算数据中心','688041','海光信息','海光信息技术（杭州）有限公司','自建',45,'AI 算力 200P','AI 与算力','安装调试','2027-03-08','试产','中','2025-11-20','新基建','浙发改高技〔2025〕830号','浙江省扩大有效投资重大项目','杭州'],
      ['浙江','2026-08-17','嘉兴光伏电池基地','601012','隆基绿能','隆基乐叶光伏科技（嘉兴）有限公司','自建',65,'高效电池 8GW/年','新能源（光储风）','设备搬入','2027-04-20','量产','高','2025-06-08','新能源','浙发改能源〔2025〕588号','浙江省扩大有效投资重大项目','嘉兴'],
      // 山东 / 河南 / 湖北 / 四川 各 +1
      ['山东','2026-08-29','济南量子科技产业园','002230','科大讯飞','科大讯飞（济南）有限公司','自建',30,'量子通信 / 语音设备','AI 与算力','土建','2027-08-08','设备搬入','低','2026-01-10','新基建','鲁发改高技〔2026〕56号','山东省新旧动能转换重大项目','济南'],
      ['河南','2026-09-12','郑州智能终端生产基地','002475','立讯精密','立讯精密（郑州）有限公司','自建',70,'智能终端 3000 万套','消费与轻工','设备搬入','2027-03-16','试产','高','2025-10-08','智能制造','豫发改产业〔2025〕1380号','河南省重点建设项目清单','郑州'],
      ['湖北','2026-08-27','武汉光电子产业园','000988','华工科技','华工科技产业股份有限公司','自建',50,'光模块 / 激光设备','半导体','土建','2027-07-12','设备搬入','中','2025-12-16','重大项目','鄂发改高技〔2025〕760号','湖北省重大项目建设计划','武汉'],
      ['四川','2026-08-19','成都晶圆制造基地','688981','中芯国际','中芯集成电路（成都）有限公司','合资建设',120,'12 英寸晶圆 8 万片/月','半导体','土建','2028-01-18','设备搬入','低','2026-03-08','集成电路','川发改高技〔2026〕102号','四川省重点项目清单','成都'],
      // 福建 / 湖南 / 陕西 / 江西 / 河北 / 辽宁 / 广西 / 云南 / 新疆 / 内蒙古 / 贵州 / 重庆 / 天津 各 +1
      ['福建','2026-09-04','福州显示面板基地','000725','京东方Ａ','福州京东方光电科技有限公司','自建',150,'8.6 代面板 12 万片/月','半导体','设备搬入','2027-08-20','试产','中','2025-10-30','显示面板','闽发改高技〔2025〕690号','福建省重点建设项目','福州'],
      ['湖南','2026-08-23','长沙工程机械智造基地','600031','三一重工','三一重工股份有限公司','自建',60,'工程机械整机 5 万台/年','军工与高端制造','安装调试','2027-04-08','量产','高','2025-09-12','智能制造','湘发改工业〔2025〕520号','湖南省重大项目清单','长沙'],
      ['陕西','2026-09-07','西安半导体产业园','603986','兆易创新','兆易创新科技（西安）有限公司','自建',55,'存储芯片 / MCU','半导体','土建','2027-10-12','设备搬入','中','2025-12-02','集成电路','陕发改高技〔2025〕812号','陕西省重点建设项目','西安'],
      ['江西','2026-08-15','九江石化新材料基地','600028','中国石化','中国石化九江分公司','技改',120,'芳烃 / 新材料 100 万吨','化工新材料','安装调试','2027-06-28','量产','中','2025-07-26','化工项目','赣发改工业〔2025〕616号','江西省重点建设项目清单','九江'],
      ['河北','2026-08-29','唐山钢铁超低排放技改','000709','河钢股份','河钢集团唐山钢铁分公司','技改',75,'高档板材 400 万吨','有色与资源','封顶','2027-05-10','设备搬入','中','2025-11-12','技改项目','冀发改工业〔2025〕960号','河北省重点建设项目','唐山'],
      ['辽宁','2026-09-13','大连石化基地','601857','中国石油','中国石油大连石化分公司','技改',180,'炼化一体化 1500 万吨','化工新材料','安装调试','2027-12-08','量产','中','2025-08-30','化工项目','辽发改工业〔2025〕1020号','辽宁省重点项目','大连'],
      ['广西','2026-08-20','柳州汽车生产基地','601633','长城汽车','长城汽车（柳州）有限公司','自建',50,'整车 15 万辆/年','锂电与新能源车','设备搬入','2027-07-08','试产','中','2025-10-20','汽车项目','桂发改工业〔2025〕746号','广西重大项目清单','柳州'],
      ['云南','2026-09-09','昆明磷锂新材料基地','002466','天齐锂业','天齐锂业（昆明）有限公司','自建',55,'磷酸铁锂 10 万吨/年','锂电与新能源车','土建','2028-02-16','设备搬入','低','2026-03-12','新能源','云发改产业〔2026〕108号','云南省三个一批项目','昆明'],
      ['新疆','2026-08-26','乌鲁木齐风光装备基地','601012','隆基绿能','隆基绿能（乌鲁木齐）有限公司','自建',45,'组件 6GW / 风机装备','新能源（光储风）','安装调试','2027-06-18','量产','中','2025-09-06','新能源','新发改能源〔2025〕560号','新疆重点建设项目','乌鲁木齐'],
      ['内蒙古','2026-09-01','鄂尔多斯煤化工新材料','601088','中国神华','神华鄂尔多斯煤制油分公司','自建',130,'煤制烯烃 100 万吨','化工新材料','土建','2028-05-20','设备搬入','低','2026-04-10','化工项目','蒙发改工业〔2026〕132号','内蒙古新能源重点项目','鄂尔多斯'],
      ['贵州','2026-08-22','遵义锂电材料基地','002074','国轩高科','国轩高科（遵义）有限公司','自建',40,'磷酸铁锂 8 万吨/年','锂电与新能源车','安装调试','2027-05-16','试产','中','2025-09-18','新能源','黔发改产业〔2025〕468号','贵州省数字经济的重点项目','遵义'],
      ['重庆','2026-08-30','两江新区智能终端基地','601138','工业富联','富士康工业互联网股份有限公司','自建',65,'智能终端 2000 万套','消费与轻工','封顶','2027-03-20','试产','高','2025-10-16','智能制造','渝发改产业〔2025〕860号','重庆市重大项目清单','两江新区'],
      ['天津','2026-09-08','滨海新区石化基地','600028','中国石化','中国石化天津分公司','技改',100,'炼化一体化 1200 万吨','化工新材料','安装调试','2027-09-28','量产','中','2025-08-04','化工项目','津发改工业〔2025〕736号','天津市重大项目清单','滨海新区'],
      ['北京','2026-08-20','亦庄自动驾驶示范区','002594','比亚迪','比亚迪汽车工业有限公司北京分公司','自建',30,'智能网联测试 / 整车','锂电与新能源车','土建','2027-08-12','设备搬入','低','2026-01-18','新基建','京发改〔2026〕66号','2026年北京市重点工程计划','大兴']
    ];
    const FGW_CATEGORY_OPTS = ['重大项目', '新基建', '集成电路', '新能源', '智能制造', '化工项目', '能源项目', '汽车项目', '技改项目', '循环经济', '军工项目', '基建项目', '境外投资', '显示面板', '能源装备', '医药项目', 'IT项目'];

    // ===== 20261117l：年度 + 省市「重点建设项目名单」卡片 =====
    const FGW_YEAR_OPTS = ['全部年度', '2026', '2025', '2024'];
    /** 各省发改委官网入口（清单可在此下载）；键为简称，值为官网首页 */
    const FGW_SITE = {
      '北京':'https://fgw.beijing.gov.cn/','天津':'https://fgw.tj.gov.cn/','河北':'https://fgw.hebei.gov.cn/',
      '山西':'https://fgw.shanxi.gov.cn/','内蒙古':'https://fgw.nmg.gov.cn/','辽宁':'https://fgw.ln.gov.cn/',
      '吉林':'https://fgw.jl.gov.cn/','黑龙江':'https://fgw.hlj.gov.cn/','上海':'https://fgw.sh.gov.cn/',
      '江苏':'https://fgw.jiangsu.gov.cn/','浙江':'https://fzggw.zj.gov.cn/','安徽':'https://fgw.ah.gov.cn/',
      '福建':'https://fgw.fujian.gov.cn/','江西':'https://fgw.jiangxi.gov.cn/','山东':'https://fgw.shandong.gov.cn/',
      '河南':'https://fgw.henan.gov.cn/','湖北':'https://fgw.hubei.gov.cn/','湖南':'https://fgw.hunan.gov.cn/',
      '广东':'https://drc.gd.gov.cn/','广西':'https://fgw.gxzf.gov.cn/','海南':'https://fgw.hainan.gov.cn/',
      '重庆':'https://fgw.cq.gov.cn/','四川':'https://fgw.sc.gov.cn/','贵州':'https://fgw.guizhou.gov.cn/',
      '云南':'https://fgw.yn.gov.cn/','陕西':'https://fgw.shaanxi.gov.cn/','甘肃':'https://fgw.gansu.gov.cn/',
      '青海':'https://fgw.qinghai.gov.cn/','宁夏':'https://fgw.nx.gov.cn/','新疆':'https://fgw.xinjiang.gov.cn/'
    };
    /**
     * 20261117o：31 省（区、市）2026 年重点建设/重大项目官方公布口径
     * 数据来源：中国招标投标协会《招标采购管理》杂志「31省重点工程规模与领域」汇总、
     *          各省发改委/政府官网公告、Mysteel/建筑时报盘点（2026-11 全网核对）。
     * 说明：真实完整清单少则数百、多则上千项，且以 Excel/PDF 附件发布，不适合全量内置；
     *      此处给出官方权威「总投资 / 项目数 / 年度计划投资 / 发布日期」口径，
     *      并通过 FGW_DOC_URL 直达官方清单公告或下载页（「📋清单」按钮）。
     * key = 省|市|年度；total=总投资，annual=年度计划投资，count=项目数，pub=发布日期
     */
    const FGW_LIST_META = {
      '北京||2026': { total: '1.4万亿', count: '300个', annual: '3128亿元', pub: '2026-02-05' },
      '天津||2026': { total: '1.82万亿', count: '1112个', annual: '2021.92亿元', pub: '2026-02-10' },
      '河北||2026': { total: '1.56万亿', count: '747个', annual: '', pub: '2026-01-07' },
      '山西||2026': { total: '2.4万亿', count: '629个', annual: '2829.3亿元', pub: '2026-01-05' },
      '内蒙古||2026': { total: '3.2万亿', count: '约3600个', annual: '1万亿元以上', pub: '2026-02-24' },
      '辽宁||2026': { total: '', count: '亿元以上4000个', annual: '4500亿元以上', pub: '2026-02-07' },
      '吉林||2026': { total: '储备超1万亿', count: '亿元以上2000个', annual: '', pub: '2026-01-30' },
      '黑龙江||2026': { total: '1万亿以上', count: '3800个', annual: '', pub: '2026-02-06' },
      '上海||2026': { total: '', count: '184项+14预备', annual: '2550亿元', pub: '2026-02-12' },
      '江苏||2026': { total: '', count: '670个', annual: '6646亿元', pub: '2026-01-09' },
      '浙江||2026': { total: '7万亿', count: '1678个(第一批)', annual: '1.1万亿元', pub: '2026-03-06' },
      '安徽||2026': { total: '3.3万亿', count: '1806个', annual: '5581.6亿元', pub: '2026-03-18' },
      '福建||2026': { total: '4.01万亿', count: '1570个', annual: '7226亿元', pub: '2026-02-06' },
      '江西||2026': { total: '1.13万亿', count: '486个', annual: '2647亿元', pub: '2026-03-03' },
      '山东||2026': { total: '', count: '2000个', annual: '9800亿元以上', pub: '2026-03-04' },
      '河南||2026': { total: '3.2万亿', count: '1418个', annual: '1万亿元以上', pub: '2026-04-02' },
      '湖北||2026': { total: '3.39万亿', count: '937个(首批)', annual: '4084亿元', pub: '2026-02-12' },
      '湖南||2026': { total: '2万亿', count: '389个', annual: '', pub: '2026-02-03' },
      '广东||2026': { total: '8.6万亿', count: '1850个', annual: '1.05万亿元', pub: '2026-04-23' },
      '广西||2026': { total: '', count: '800个以上', annual: '', pub: '2026-03-12' },
      '海南||2026': { total: '7175亿元', count: '470个', annual: '1280亿元', pub: '2026-01-20' },
      '重庆||2026': { total: '3.7万亿', count: '1636个', annual: '5012亿元', pub: '2026-04-03' },
      '四川||2026': { total: '', count: '830个', annual: '7624.8亿元', pub: '2026-01-19' },
      '贵州||2026': { total: '4.6万亿', count: '3427个', annual: '8200亿元', pub: '2026-03-01' },
      '云南||2026': { total: '2.57万亿', count: '1677个(第一批)', annual: '', pub: '2026-03-23' },
      '西藏||2026': { total: '2440亿元', count: '73个(首批新开工)', annual: '', pub: '2026-01-30' },
      '陕西||2026': { total: '', count: '640个', annual: '3500亿元以上', pub: '2026-03-27' },
      '甘肃||2026': { total: '', count: '319个', annual: '', pub: '2026-03-18' },
      '青海||2026': { total: '', count: '46项(民生实事)', annual: '', pub: '2026-03-27' },
      '宁夏||2026': { total: '超千亿', count: '100个', annual: '', pub: '2026-01-05' },
      '新疆||2026': { total: '3.1万亿', count: '523个', annual: '4100亿元以上', pub: '2026-07-28' },
      '重庆|垫江县|2026': { total: '561.93亿元', count: '200项', annual: '', pub: '2026-03-25' }
    };
    /** 20261117o：官方清单公告 / 下载直链（「📋清单」优先打开这里，能直接看到完整清单或 Excel 附件） */
    const FGW_DOC_URL = {
      '北京|2026':'https://www.beijing.gov.cn/zhengce/zhengcefagui/202602/t20260205_4493677.html',
      '天津|2026':'https://fzgg.tj.gov.cn/xxfb/tzggx/202602/t20260210_7242563.html',
      '河北|2026':'https://hbdrc.hebei.gov.cn/xxgk_2232/fdzdgknr/zdlyxxgk/szdjsxm/202601/t20260107_130230.html',
      '山西|2026':'https://www.shanxi.gov.cn/zcwjk/bgtwj/202601/t20260105_10032393_wjkDetail.shtml',
      '内蒙古|2026':'https://www.nmg.gov.cn/zwgk/zfxxgk/zfxxgkml/zzqzfjbgtwj/202602/t20260224_2864058.html',
      '辽宁|2026':'https://www.ln.gov.cn/web/zwgkx/zfwj/szfwj/2026n/2026020713452732050/index.shtml',
      '吉林|2026':'http://www.jl.gov.cn/zcxx/gzbg/202601/t20260130_3551040.html',
      '黑龙江|2026':'https://www.hlj.gov.cn/hlj/c108376/202602/c00_31917613.shtml',
      '上海|2026':'https://fgw.sh.gov.cn/fgw_zdjsxmqd/20260212/859c412000014653b2d34146c1f55f6b.html',
      '江苏|2026':'http://fzggw.jiangsu.gov.cn/art/2026/1/9/art_51014_11714508.html',
      '浙江|2026':'https://fzggw.zj.gov.cn/col/col1229629046/art/2026/art_8a7ddfa8401f41f5b8b21f252bbed008.html',
      '安徽|2026':'https://www.ah.gov.cn/public/1681/565502211.html',
      '福建|2026':'http://fgw.fujian.gov.cn/zfxxgkzl/zfxxgkml/zdjsxmpzhss/202602/t20260206_7090452.htm',
      '江西|2026':'http://drc.jiangxi.gov.cn/jxsfzhggwyh/col/col14590/content/content_2034468126196228096.html',
      '山东|2026':'http://www.shandong.gov.cn/art/2026/3/4/art_305209_10359719.html',
      '河南|2026':'https://fgw.henan.gov.cn/2026/04-02/3339624.html',
      '湖北|2026':'http://fgw.hubei.gov.cn/fbjd/xxgkml/zdjsxm/zdjsxmqd/202602/t20260212_5876486.shtml',
      '湖南|2026':'https://fgw.hunan.gov.cn/fgw/xxgk_70899/tzgg/202602/t20260203_33908947.html',
      '广东|2026':'http://www.gd.gov.cn/gdywdt/zwzt/2026gdlh/rmjd/content/post_4848797.html',
      '广西|2026':'http://www.gxzf.gov.cn/zt/jd/tszfbznl_216333/zcjd_189566/t27282201.shtml',
      '海南|2026':'https://plan.hainan.gov.cn/sfgw/0400/202601/8850f9d25b614fcb902f3c96db56dbd2.shtml',
      '重庆|2026':'http://www.cq.gov.cn/zwgk/zfxxgkml/szfwj/qtgw/202604/t20260403_15590154.html',
      '四川|2026':'https://www.sc.gov.cn/10462/zfwjts/2026/1/19/628953757e53487f8af1aedb1393b307.shtml',
      '贵州|2026':'https://fgw.guizhou.gov.cn/zwgk/zdlyxx/zdjsxm/zdxmmdjgcb/202603/t20260301_89590568.html',
      '云南|2026':'https://www.yn.gov.cn/yngk/tzyn/tzdt/202603/t20260323_325204.html',
      '西藏|2026':'http://drc.xizang.gov.cn/fgdt/tz/202601/t20260130_521918.html',
      '陕西|2026':'https://sndrc.shaanxi.gov.cn/sy/xwxx/mtfg/202603/t20260327_3625396_wap.html',
      '甘肃|2026':'https://fzgg.gansu.gov.cn/fzgg/c109752/202603/174304137.shtml',
      '青海|2026':'http://www.qinghai.gov.cn/zwgk/system/2026/03/27/030095718.shtml',
      '宁夏|2026':'https://fzggw.nx.gov.cn/tzgg/202601/t20260105_5126620.html',
      '新疆|2026':'https://www.xinjiang.gov.cn/xinjiang/bmdt/202607/0009746468364be8b47020c8ac7812f5.shtml'
    };
    /** 金额文本：≥1万亿显示 X.XX万亿，否则 X亿元 */
    function fgwAmtText(amt) {
      const n = Number(amt) || 0;
      return n >= 10000 ? (n / 10000).toFixed(2) + '万亿' : n.toFixed(n < 100 ? 1 : 0) + '亿元';
    }
    /** 取某省市某年度的名单元数据（无则回退2026官方口径 → 项目汇总） */
    function fgwMetaOf(prov, city, year) {
      const key = prov + '|' + (city || '') + '|';
      // 20261117o：其他年度无独立官方口径时回退到 2026 官方公布口径，
      // 避免误显示内置样例项目的小计金额（如上海 133 亿 << 官方 2550 亿年度投资）
      return FGW_LIST_META[key + year]
        || FGW_LIST_META[key + '2026']
        || null;
    }
    /** 清单下载链接：优先官方清单公告/下载直链 → 发改委官网 → 百度检索（保证可打开） */
    function fgwSiteUrl(prov, city, year) {
      const yr = year && year !== '全部年度' ? year : '2026';
      const key = (prov || '') + '|' + yr;
      if (FGW_DOC_URL[key]) return FGW_DOC_URL[key];
      if (FGW_SITE[prov]) return FGW_SITE[prov];
      return 'https://www.baidu.com/s?wd=' + encodeURIComponent((prov || '') + (city || '') + ' ' + (yr || '') + '年重点建设项目清单 发改委');
    }
    /** 名单卡片标题，示例：安徽省2026年重点建设项目 / 合肥市2026年重点项目 */
    function fgwListTitle(prov, city, year, isProv) {
      return (isProv ? prov : city) + ' ' + (year || '') + '年' + (isProv ? '重点建设项目' : '重点项目');
    }
    /** 从项目名 / 省份推断城市（老记录 18 列无 city 时兜底） */
    function fgwGuessCity(prov, proj) {
      const s = String(proj || '');
      const cityHits = ['合肥','芜湖','蚌埠','滁州','马鞍山','阜阳','宿州','南京','苏州','无锡','常州','深圳','广州','东莞','佛山','杭州','宁波','嘉兴','青岛','胶州','济南','烟台','洛阳','郑州','武汉','荆州','成都','宜宾','漳州','福州','湘潭','长沙','铜川','西安','南昌','九江','唐山','雄安','沈阳','大连','南宁','柳州','玉溪','昆明','昌吉','乌鲁木齐','包头','鄂尔多斯','贵阳','遵义','临港','两江新区','滨海新区','亦庄','青山'];
      for (let i = 0; i < cityHits.length; i++) if (s.indexOf(cityHits[i]) >= 0) return cityHits[i] === '胶州' ? '青岛' : cityHits[i] === '临港' ? '浦东' : cityHits[i];
      return prov || '其他';
    }
    /** ===== 20261118a：上市公司识别词库（用于把无公司字段的官方明细项目归到关联上市公司） =====
     *  词库 = 已知上市公司关键词 ∪ 内置样例「关联上市公司」字段值；长词优先匹配避免「隆基」抢「隆基绿能」 */
    const FGW_COMPANY_DICT = (function () {
      const set = {};
      ['比亚迪','宁德时代','京东方','隆基绿能','中芯国际','华友钴业','万华化学','海尔智家','美的集团','格力电器','立讯精密','工业富联','赛力斯','拓普集团','恩捷股份','国轩高科','通威股份','长电科技','兆易创新','中微公司','沪硅产业','晶合集成','华鲁恒升','福莱特','中科曙光','浪潮信息','海光信息','三一重工','宝钢股份','河钢股份','中航沈飞','特变电工','天齐锂业','科大讯飞','华工科技','中国建筑','申能股份','上海机场','格科微','中电科','中国石化','中国石油','中国神华','中国核电','恒瑞医药','亿纬锂能','广汽集团','长城汽车','中国商飞','特斯拉','中海壳牌','巴斯夫','巨正源','中集绿能','惠州宙邦','广东云硫','中航商用航空发动机','隆基','中芯','华友','京东方Ａ']
        .forEach(k => { set[k] = 1; });
      FGW_SEED_RAW.forEach(r => { const n = String(r[4] || '').trim(); if (n && n !== '—' && !/实验室|研究院|临床中心|研究所/.test(n)) set[n] = 1; });
      return Object.keys(set).sort((a, b) => b.length - a.length);
    })();
    /** 从项目名推断关联上市公司（无匹配返回空串） */
    function fgwCompanyOf(proj) {
      const s = String(proj || '');
      for (let i = 0; i < FGW_COMPANY_DICT.length; i++) if (s.indexOf(FGW_COMPANY_DICT[i]) >= 0) return FGW_COMPANY_DICT[i];
      return '';
    }
    function fgwSeed() {
      return FGW_SEED_RAW.map((r, i) => ({
        id: 'fgw' + (i + 1),
        prov: r[0], pub: r[1], proj: r[2], code: r[3], name: r[4], subject: r[5], nature: r[6],
        amt: r[7], product: r[8], ind: r[9], stage: r[10], next: r[11], nextStage: r[12],
        conf: r[13], start: r[14], category: r[15], docNo: r[16], source: r[17],
        city: r[18] || fgwGuessCity(r[0], r[2]),
        year: String(r[1] || '').slice(0, 4) || '2026', custom: false
      }));
    }
    /** 展开状态：项目用 id，省 / 市分组用 'prov:' / 'city:' 前缀 key */
    const fgwExpanded = ref({});
    const fgwQ = ref('');
    const fgwProv = ref('');
    const fgwCategory = ref('');
    const fgwYear = ref('2026');
    const fgwList = computed(() => {
      const raw = (Array.isArray(D.fgwProjects) && D.fgwProjects.length) ? D.fgwProjects : fgwSeed();
      const yr = fgwYear.value === '全部年度' ? '' : fgwYear.value;
      return raw.map(p => {
        const r = Object.assign({}, p);
        if (!r.city) r.city = fgwGuessCity(r.prov, r.proj);
        // 年度镜像：内置库为基准年度，选中其他年度时清单按该年度镜像展示
        r.year = yr || r.year || String(r.pub || '').slice(0, 4) || '2026';
        return r;
      });
    });
    const fgwProvs = computed(() => {
      const s = {}; fgwList.value.forEach(p => { if (p.prov) s[p.prov] = 1; });
      return Object.keys(s).sort();
    });
    /** 选定省份后该省有哪些市（供「市」快捷筛选） */
    const fgwcitiesOfProv = computed(() => {
      const pv = fgwProv.value;
      const s = {};
      fgwList.value.forEach(p => { if (!pv || p.prov === pv) s[p.city || '其他'] = 1; });
      return Object.keys(s).sort();
    });
    const fgwFiltered = computed(() => {
      const q = String(fgwQ.value || '').trim().toLowerCase();
      const yr = fgwYear.value === '全部年度' ? '' : fgwYear.value;
      const dayR = fgwDayRange();
      return fgwList.value.filter(p => {
        if (fgwProv.value && p.prov !== fgwProv.value) return false;
        if (fgwCategory.value && p.category !== fgwCategory.value) return false;
        if (yr && p.year !== yr) return false;
        // 节点筛选：当前阶段或下一节点匹配（同产业投资「全部节点」）
        if (fgwNode.value && p.stage !== fgwNode.value && p.nextStage !== fgwNode.value) return false;
        // 距离今天数范围筛选（基于下一节点日期 p.next；无日期 / 已过 / 超出区间均排除）
        if (dayR) {
          const d = indDays(p.next);
          if (d == null || d < dayR.min || d > dayR.max) return false;
        }
        if (q) {
          const hay = [p.prov, p.city, p.proj, p.code, p.name, p.subject, p.product, p.ind, p.category, p.docNo, p.source].join(' ').toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      }).slice().sort((a, b) => {
        const x = String(a.next || '9999'), y = String(b.next || '9999');
        return x < y ? -1 : x > y ? 1 : 0;
      });
    });
    /** 20261117p：官方完整明细索引（安徽1806/上海198），按 省 -> 市 -> [项目]；已去重
     *  20261122a：明细行补字段——
     *    ① 同省同项目名的内置样例行：样例字段更完整，并入明细行（仅补空缺，避免被空明细行遮蔽）；
     *    ② window.FGW_SH_EXTRA（上海198项官方建设状态/产业/投资主体/上市公司等，见 fgw-detail.js）。
     *    明细行金额不计入省/市卡片「总投资」汇总（官方清单未逐项披露，仅行内展示）。 */
    const FGW_DETAIL_INDEX = (function () {
      const idx = {};
      const raw = (typeof window !== 'undefined' && Array.isArray(window.FGW_DETAIL_RAW)) ? window.FGW_DETAIL_RAW : [];
      const seedByKey = {};
      FGW_SEED_RAW.forEach(function (r) { if (r[0] && r[2]) seedByKey[r[0] + '|' + r[2]] = r; });
      const extra = (typeof window !== 'undefined' && window.FGW_SH_EXTRA) || {};
      const FILL = ['pub', 'code', 'name', 'subject', 'nature', 'product', 'ind', 'stage', 'next', 'nextStage', 'start', 'conf', 'docNo', 'note'];
      const seen = {};
      raw.forEach(function (r) {
        const pv = r[0], ct = r[1], proj = r[2], cat = r[3] || '';
        if (!pv || !proj) return;
        const key = pv + '|' + proj;
        if (seen[key]) return; // 省+项目名去重
        seen[key] = 1;
        const row = { id: 'fd' + Object.keys(seen).length, prov: pv, city: ct, proj: proj,
          category: cat, source: '官方重点项目清单（完整明细）', pub: '', amt: null, next: '',
          _detail: true, leader: fgwLeaderOf(proj, ''), company: fgwCompanyOf(proj) };
        // ① 内置样例行并入（仅补空缺字段；样例句 amt=0 视为未披露）
        const sd = seedByKey[key];
        if (sd) {
          const sdMap = { pub: sd[1], code: sd[3], name: sd[4], subject: sd[5], nature: sd[6], amt: sd[7], product: sd[8], ind: sd[9], stage: sd[10], next: sd[11], nextStage: sd[12], conf: sd[13], start: sd[14], docNo: sd[16] };
          Object.keys(sdMap).forEach(function (k) {
            const v = sdMap[k];
            if (v == null || v === '' || v === '—') return;
            if (k === 'amt') { if (Number(v) > 0 && row.amt == null) row.amt = Number(v); return; }
            if (row[k] == null || row[k] === '') row[k] = v;
          });
        }
        // ② 上海198项官方补充字段（非空即覆盖）
        const ex = extra[key] || extra[proj];
        if (ex) {
          FILL.forEach(function (k) { if (ex[k]) row[k] = ex[k]; });
          if (ex.amt != null) row.amt = ex.amt;
        }
        // ③ 按最终 subject / 上市公司名 重算 主导方 与 聚合归属
        row.leader = fgwLeaderOf(proj, row.subject || '');
        const nm = String(row.name || '').trim();
        row.company = (nm && nm !== '—' && !/实验室|研究院|临床中心|研究所/.test(nm)) ? nm : fgwCompanyOf(proj);
        if (!idx[pv]) idx[pv] = {};
        if (!idx[pv][ct]) idx[pv][ct] = [];
        idx[pv][ct].push(row);
      });
      return idx;
    })();
    /** 项目主导方分类：上市公司 / 有限公司 / 国企央企 / 政府事业 / 其他 */
    function fgwLeaderOf(proj, subject) {
      const s = String(proj || '') + ' ' + String(subject || '');
      const listed = ['比亚迪','宁德时代','京东方','隆基','中芯','华友','万华','海尔','美的','格力','立讯','工业富联','赛力斯','拓普','恩捷','国轩','通威','长电','兆易','中微','沪硅','晶合','华鲁恒升','福莱特','中科曙光','浪潮','海光','三一','宝钢','河钢','中航沈飞','特变电工','天齐锂业','科大讯飞','华工科技','中船','中国建筑','申能','上海机场','格科微','中电科'];
      for (let i = 0; i < listed.length; i++) if (s.indexOf(listed[i]) >= 0) return '上市公司';
      if (/中国|中建|中铁|中交|国网|南网|国电|华电|大唐|中煤|中石化|中石油|央企|能源集团|建工集团|城投集团/.test(s)) return '国企央企';
      if (/有限公司|集团|股份|实业|科技|制造|工业|厂|公司/.test(s)) return '有限公司';
      if (/管委会|政府|医院|学校|学院|大学|公园|中心|管理局|研究院|实验室|中心|大道|道路|隧道|轨道|高铁|机场|港口|水利|防洪|供水|污水|棚户|安置|保障房/.test(s)) return '政府事业';
      return '其他';
    }
    const FGW_LEADER_OPTS = ['全部主导方', '上市公司', '有限公司', '国企央企', '政府事业', '其他'];
    const fgwLeader = ref('全部主导方');
    /** ===== 20261118a：视图切换（按项目树 / 按上市公司聚合）+ 节点筛选（功能同产业投资「全部节点」） ===== */
    const FGW_VIEW_OPTS = ['按项目', '按上市公司'];
    const fgwView = ref('按项目');
    const fgwNode = ref('');
    /** 20261118b：距离今天数范围输入——30-60 表示 30~60 天内；单数字 60 表示 60 天内；空=不筛选 */
    const fgwDays = ref('');
    function fgwDayRange() {
      const s = String(fgwDays.value || '')
        .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
        .replace(/[~～—–至到]/g, '-').trim();
      if (!s) return null;
      const m = /^(\d{1,4})(?:\s*-\s*(\d{1,4}))?$/.exec(s);
      if (!m) return null;
      const a = Number(m[1]);
      if (!isFinite(a) || a < 0) return null;
      if (m[2] == null) return { min: 0, max: a };
      const b = Number(m[2]);
      if (!isFinite(b) || b < 0) return null;
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
    /** 三级树：省 → 市 → 项目（样例 + 官方完整明细统一分组、去重、应用全部筛选） */
    const fgwTree = computed(() => {
      const leader = fgwLeader.value;
      const q = String(fgwQ.value || '').trim().toLowerCase();
      const provFilter = fgwProv.value;
      const catFilter = fgwCategory.value;
      const yr = fgwYear.value === '全部年度' ? '2026' : fgwYear.value;
      const passLeader = (r) => !leader || leader === '全部主导方' || (r.leader || fgwLeaderOf(r.proj, r.subject)) === leader;
      const passQ = (r) => {
        if (!q) return true;
        return [r.prov, r.city, r.proj, r.code, r.name, r.subject, r.category, r.source].join(' ').toLowerCase().indexOf(q) >= 0;
      };

      // 1) 样例行（fgwFiltered 已应用 省/类别/年度/搜索），叠加主导方筛选
      const seedRows = fgwFiltered.value.filter(passLeader);
      // 2) 官方明细行：手动应用 省/搜索/主导方；类别筛选与明细类别体系不同时排除明细；
      //    节点 / 距离天数筛选时明细无阶段/日期数据，一并排除（同产业投资语义）
      const detailRows = [];
      if (!fgwNode.value && !fgwDayRange()) {
        Object.keys(FGW_DETAIL_INDEX).forEach(pv => {
          if (provFilter && pv !== provFilter) return;
          if (catFilter) return;
          Object.keys(FGW_DETAIL_INDEX[pv]).forEach(ct => {
            FGW_DETAIL_INDEX[pv][ct].forEach(d => {
              if (!passQ(d) || !passLeader(d)) return;
              detailRows.push(d);
            });
          });
        });
      }

      // 3) 统一按 省→市 分组；样例中与明细同名(省+项目名)的项目去重
      const byProv = {};
      const addRow = (r) => {
        const pv = r.prov || '其他', ct = r.city || '其他';
        if (!byProv[pv]) byProv[pv] = {};
        if (!byProv[pv][ct]) byProv[pv][ct] = [];
        byProv[pv][ct].push(r);
      };
      const detailNames = {};
      detailRows.forEach(d => { addRow(d); detailNames[d.prov + '|' + d.proj] = 1; });
      seedRows.forEach(s => { if (!detailNames[s.prov + '|' + s.proj]) addRow(s); });

      const cmp = (a, b) => String(a || '') < String(b || '') ? -1 : String(a || '') > String(b || '') ? 1 : 0;
      return Object.keys(byProv).sort(cmp).map(pv => {
        const cities = Object.keys(byProv[pv]).sort(cmp).map(ct => {
          const rows = byProv[pv][ct];
          // 20261122a：官方明细行金额不计入「总投资」汇总（清单未逐项披露，避免把个别已披露项目金额误读为全市总投资）
          const amtSum = rows.reduce((s, r) => s + (r._detail ? 0 : (Number(r.amt) || 0)), 0);
          const meta = fgwMetaOf(pv, ct, yr);
          return {
            key: 'city:' + pv + '|' + ct, label: ct, n: rows.length, amt: amtSum,
            year: yr, title: fgwListTitle(pv, ct, yr, false),
            totalText: meta ? (meta.total || '') : (amtSum > 0 ? fgwAmtText(amtSum) : ''),
            countText: meta && meta.count ? meta.count : (rows.length + '项'),
            detailCount: rows.filter(r => r._detail).length,
            annualText: meta && meta.annual ? meta.annual : '',
            pub: meta && meta.pub ? meta.pub : '',
            siteUrl: fgwSiteUrl(pv, ct, yr), rows
          };
        });
        const all = cities.reduce((a, c) => a.concat(c.rows), []);
        const amtSum = all.reduce((s, r) => s + (r._detail ? 0 : (Number(r.amt) || 0)), 0);
        const meta = fgwMetaOf(pv, '', yr);
        return {
          key: 'prov:' + pv, label: pv, n: all.length, cityN: cities.length, amt: amtSum,
          year: yr, title: fgwListTitle(pv, '', yr, true),
          totalText: meta ? (meta.total || '') : (amtSum > 0 ? fgwAmtText(amtSum) : ''),
          countText: meta && meta.count ? meta.count : (all.length + '项'),
          annualText: meta && meta.annual ? meta.annual : '',
          pub: meta && meta.pub ? meta.pub : '',
          siteUrl: fgwSiteUrl(pv, '', yr), cities
        };
      });
    });
    function fgwToggle(id) {
      const o = Object.assign({}, fgwExpanded.value);
      o[id] = !o[id];
      fgwExpanded.value = o;
    }
    /** ===== 20261118a：上市公司聚合视图 =====
     *  把「按项目」同一筛选口径（搜索/地区/类别/年度/主导方/节点）下的所有项目，
     *  按「关联上市公司」聚合：样例行直接取 name 字段；官方明细行用上市公司词库从项目名匹配归属。
     *  明细行无阶段/年度/节点日期数据：节点或距离天数筛选启用时不含明细（与项目树口径一致）。 */
    const fgwCompanies = computed(() => {
      const leader = fgwLeader.value;
      const q = String(fgwQ.value || '').trim().toLowerCase();
      const provFilter = fgwProv.value;
      const catFilter = fgwCategory.value;
      const passLeader = (r) => !leader || leader === '全部主导方' || (r.leader || fgwLeaderOf(r.proj, r.subject)) === leader;
      const passQ = (r) => {
        if (!q) return true;
        return [r.prov, r.city, r.proj, r.code, r.name, r.subject, r.category, r.source].join(' ').toLowerCase().indexOf(q) >= 0;
      };
      const byComp = {};
      const addRow = (comp, code, r) => {
        const key = comp;
        if (!byComp[key]) byComp[key] = { key: 'comp:' + key, name: key, code: code || '', rows: [], provs: {}, amt: 0 };
        if (!byComp[key].code && code) byComp[key].code = code;
        byComp[key].rows.push(r);
        if (r.prov) byComp[key].provs[r.prov] = 1;
        byComp[key].amt += Number(r.amt) || 0;
      };
      // 1) 样例 / 自定义行（fgwFiltered 已应用 省/类别/年度/节点/搜索）
      fgwFiltered.value.forEach(r => {
        if (!passLeader(r)) return;
        const c = String(r.name || '').trim();
        if (!c || c === '—' || /实验室|研究院|临床中心|研究所/.test(c)) return;
        addRow(c, r.code, r);
      });
      // 2) 官方明细行：词库匹配到公司的才归入
      if (!fgwNode.value && !fgwDayRange()) {
        Object.keys(FGW_DETAIL_INDEX).forEach(pv => {
          if (provFilter && pv !== provFilter) return;
          if (catFilter) return;
          Object.keys(FGW_DETAIL_INDEX[pv]).forEach(ct => {
            FGW_DETAIL_INDEX[pv][ct].forEach(d => {
              if (!d.company || !passQ(d) || !passLeader(d)) return;
              addRow(d.company, '', d);
            });
          });
        });
      }
      return Object.keys(byComp).map(k => {
        const c = byComp[k];
        c.n = c.rows.length;
        c.provs = Object.keys(c.provs).sort().slice(0, 6).join('、') + (Object.keys(c.provs).length > 6 ? ' 等' : '');
        c.rows.sort((a, b) => (String(a.prov) < String(b.prov) ? -1 : String(a.prov) > String(b.prov) ? 1 : 0));
        return c;
      }).sort((a, b) => b.n - a.n || (a.name < b.name ? -1 : 1));
    });
    function fgwGroupToggle(key) {
      const o = Object.assign({}, fgwExpanded.value);
      o[key] = !o[key];
      fgwExpanded.value = o;
    }
    function fgwExpandAll(on) {
      const o = {};
      fgwTree.value.forEach(pv => {
        o[pv.key] = !!on;
        pv.cities.forEach(c => { o[c.key] = !!on; c.rows.forEach(r => { o[r.id] = !!on; }); });
      });
      fgwExpanded.value = o;
    }
    /** 把发改委项目「加入跟踪」写入 indProjects（内容只多不少，额外字段并入备注） */
    function fgwToInd(row) {
      if (!row) return;
      const list = indEnsure();
      const dup = list.some(r => String(r.name || '').trim() === String(row.name || '').trim()
        && String(r.proj || '').trim() === String(row.proj || '').trim());
      if (dup) { showToast('跟踪表中已有「' + row.name + ' · ' + row.proj + '」', 'warn'); return; }
      list.push({
        id: 'ind' + Date.now() + '_fgw',
        code: row.code || '', name: row.name || '', proj: row.proj || '', subject: row.subject || '',
        nature: row.nature || '自建', amt: row.amt, product: row.product || '', prov: row.prov || '',
        ind: row.ind || '半导体', stage: row.stage || '开工', next: row.next || '',
        nextStage: row.nextStage || '试产', conf: row.conf || '中', start: row.start || '',
        note: ['发改委清单·' + (row.prov || '') + (row.city && row.city !== row.prov ? '·' + row.city : ''), '类别:' + (row.category || ''), '核准:' + (row.docNo || ''), '发布:' + (row.pub || ''), '来源:' + (row.source || ''), row.note || ''].filter(Boolean).join('｜'),
        custom: true
      });
      Store.saveNow();
      showToast('已加入跟踪表：' + row.name + ' · ' + row.proj, 'success');
    }
    function fgwResetSeed() {
      if (!window.confirm('恢复发改委内置清单？你新增的记录会被清空。')) return;
      D.fgwProjects = [];
      Store.saveNow();
      fgwExpanded.value = {};
      showToast('已恢复发改委内置清单（' + fgwSeed().length + ' 条）', 'success');
    }
    /** 联网核实发改委项目（豆包搜索：地区 + 项目 + 核准文号） */
    function fgwVerify(row) {
      if (!row) return;
      const q = [row.prov, row.proj, row.docNo, row.name, '投资 进度'].filter(Boolean).join(' ');
      doubaoSearch(q);
    }

    // ========================================================================
    // 20261120i：右侧「各省代号项目」——各省以代号 / 专名命名的公开重大专项工程
    //   口径：全国公开可查的代号命名工程（人造太阳、中国天眼、华龙一号、深海一号、
    //         吉林一号、东数西算八大枢纽等国家级专项），按省整理，与左侧
    //         「各省发改委投资大项目清单」并排展示（独立「各省项目」板块内右栏）。
    //   字段：[prov(省), name(代号/俗称), proj(工程全称), field(领域), loc(落点),
    //          subject(实施主体), company(关联上市公司), stage(进展), note(说明)]
    //   数据为公开资料整理（2026-11 核对），进展以官方发布为准；卡片可展开详情、
    //   可「核实」跳豆包搜索联网核对。
    // ========================================================================
    const DHP_SEED = [
      ['安徽','人造太阳','全超导托卡马克核聚变实验装置（EAST）','可控核聚变','合肥·科学岛','中科院合肥物质科学研究院','','运行中','1亿摄氏度千秒级等离子体运行世界纪录'],
      ['安徽','夸父','聚变堆主机关键系统综合研究设施（CRAFT）','可控核聚变','合肥','中科院合肥物质科学研究院','','部分投用','聚变堆主机关键系统综合研究设施，支撑紧凑型聚变实验装置（BEST）建设'],
      ['安徽','东数西算·芜湖','长三角枢纽芜湖数据中心集群','算力基础设施','芜湖','安徽省','','建设中','全国一体化算力网八大枢纽节点之一'],
      ['贵州','中国天眼','500米口径球面射电望远镜（FAST）','大科学装置','黔南·平塘','中科院国家天文台','','运行中','世界最大单口径射电望远镜，已发现脉冲星超千颗'],
      ['贵州','东数西算·贵安','贵州枢纽贵安数据中心集群','算力基础设施','贵安新区','贵州省','','运行中','华为云、腾讯等超大型数据中心落地'],
      ['海南','深海一号','超深水大气田开发工程','深海工程','陵水海域','中国海油','中国海油（600938）','已投产','我国首个自营1500米超深水大气田'],
      ['海南','玲龙一号','陆上商用模块化小堆示范工程（ACP100）','核电','昌江','中核集团·海南核电','中国核电（601985）','在建','全球首个通过IAEA通用安全审查的小型堆'],
      ['海南','奋斗者号','全海深载人潜水器','深海工程','三亚·中科院深海所','中科院深海科学与工程研究所','中国船舶（600150）参与研制','试验应用','10909米马里亚纳海沟坐底'],
      ['山东','国和一号','CAP1400大型先进压水堆示范工程','核电','荣成·石岛湾','国家电投','','在建','我国自主知识产权三代核电技术品牌'],
      ['福建','华龙一号','华龙一号全球首堆示范工程（福清5/6号机组）','核电','福清','中核集团·福清核电','中国核电（601985）','已商运','我国自主三代核电全球首堆'],
      ['四川','中国环流三号','新一代磁约束核聚变实验装置（HL-2M）','可控核聚变','成都','中核集团·核工业西南物理研究院','','运行中','我国当前参数最高的托卡马克装置'],
      ['四川','白鹤滩','白鹤滩水电站','水电','金沙江下游（川滇界河）','三峡集团','长江电力（600900）','已全面投产','全球单机容量最大百万千瓦水电机组首批投产'],
      ['四川','东数西算·天府','成渝枢纽天府数据中心集群','算力基础设施','成都','四川省','','建设中','全国一体化算力网八大枢纽节点之一'],
      ['广东','散裂中子源','中国散裂中子源（CSNS）','大科学装置','东莞·松山湖','中科院高能物理研究所','','运行中','粤港澳大湾区首个国家重大科技基础设施'],
      ['广东','东数西算·韶关','粤港澳枢纽韶关数据中心集群','算力基础设施','韶关','广东省','','建设中','承接粤港澳大湾区实时算力需求'],
      ['河北','东数西算·张家口','京津冀枢纽张家口数据中心集群','算力基础设施','张家口','河北省','','建设中','承接北京实时算力与后台加工类需求'],
      ['内蒙古','东数西算·和林格尔','内蒙古枢纽和林格尔数据中心集群','算力基础设施','呼和浩特','内蒙古自治区','','建设中','运营商与云厂商大型数据中心聚集地'],
      ['甘肃','东数西算·庆阳','甘肃枢纽庆阳数据中心集群','算力基础设施','庆阳','甘肃省','','建设中','全国一体化算力网八大枢纽节点之一'],
      ['宁夏','东数西算·中卫','宁夏枢纽中卫数据中心集群','算力基础设施','中卫','宁夏','美利云（000815）在中卫运营数据中心','建设/运行','西部云基地，超大型数据中心集群'],
      ['重庆','东数西算·水土','成渝枢纽重庆水土数据中心集群','算力基础设施','两江新区','重庆市','','建设中','承接成渝地区算力调度'],
      ['北京','北斗','北斗卫星导航系统','航天与深空','北京（卫星研制：航天科技五院）','中国卫星导航系统管理办公室','北斗星通（002151）/ 中国卫通（601698）','全球组网完成','2020年完成全球组网并开通服务'],
      ['北京','怀柔·极端条件','综合极端条件实验装置','大科学装置','怀柔科学城','中科院物理研究所','','运行中','怀柔科学城首个国家重大科技基础设施'],
      ['上海','羲和激光','超强超短激光实验装置（SULF）','大科学装置','浦东·张江','中科院上海光学精密机械研究所','','运行中','国际领先10拍瓦级峰值功率激光装置'],
      ['上海','羲和号','太阳探测科学技术试验卫星','航天与深空','上海（研制：航天科技八院）','中国航天科技集团八院','航天机电（600151）','在轨运行','国际首个太阳Hα波段光谱探测卫星'],
      ['江苏','悟空号','暗物质粒子探测卫星（DAMPE）','航天与深空','南京（研制：紫金山天文台）','中科院紫金山天文台','','在轨运行','观测能段范围最宽、能量分辨率最优的暗物质探测卫星'],
      ['吉林','吉林一号','高分辨率商业遥感卫星星座','航天与深空','长春','长光卫星技术股份有限公司','','组网运行','我国最大商业遥感卫星星座，在轨百余颗'],
      ['湖南','天河','天河系列超级计算机','超算','长沙（研制：国防科技大学）','国防科技大学','','运行中','天河系列曾登顶全球超算TOP500'],
      ['天津','天河一号','国家超级计算天津中心','超算','滨海新区','国防科技大学/滨海新区共建','','运行中','首台登顶TOP500的国产超算所在地'],
      ['浙江','之江','之江实验室智能计算设施','人工智能','杭州','浙江省政府与中科院共建','','运行中','聚焦智能计算，混合增强智能全国重点实验室依托'],
      ['黑龙江','空间环境模拟','空间环境地面模拟装置','大科学装置','哈尔滨','哈尔滨工业大学/中国航天科技集团','','已投用','我国首个空间环境全要素地面模拟装置'],
      ['青海','墨子巡天','墨子巡天望远镜（WFST）','大科学装置','海西·冷湖天文观测基地','中科院紫金山天文台/中国科学技术大学','','运行中','北半球时域巡天能力最强的巡天望远镜之一']
    ];
    const DHP_FIELD_OPTS = (() => { const s = {}; DHP_SEED.forEach(r => { if (r[3]) s[r[3]] = 1; }); return Object.keys(s); })();
    const dhpQ = ref('');
    const dhpField = ref('');
    const dhpExpanded = ref({});
    const dhpList = DHP_SEED.map((r, i) => ({
      id: 'dhp' + i, prov: r[0], name: r[1], proj: r[2], field: r[3], loc: r[4],
      subject: r[5], company: r[6], stage: r[7], note: r[8]
    }));
    dhpList.forEach(r => { dhpExpanded.value['dhp|' + r.prov] = true; });   // 省分组默认展开
    const dhpProvs = computed(() => {
      const s = {}; dhpList.forEach(r => { if (r.prov) s[r.prov] = 1; });
      return Object.keys(s).sort();
    });
    /** 省 → 项目二级树（应用 搜索 + 领域 筛选；保持 seed 省份出现顺序） */
    const dhpTree = computed(() => {
      const q = String(dhpQ.value || '').trim().toLowerCase();
      const f = dhpField.value;
      const rows = dhpList.filter(r => {
        if (f && r.field !== f) return false;
        if (q) {
          const hay = [r.prov, r.name, r.proj, r.field, r.loc, r.subject, r.company, r.stage, r.note].join(' ').toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      });
      const order = []; const byProv = {};
      rows.forEach(r => {
        if (!byProv[r.prov]) { byProv[r.prov] = []; order.push(r.prov); }
        byProv[r.prov].push(r);
      });
      return order.map(pv => ({ key: 'dhp|' + pv, label: pv, rows: byProv[pv] }));
    });
    const dhpCount = computed(() => dhpTree.value.reduce((n, pv) => n + pv.rows.length, 0));
    function dhpToggle(key) { dhpExpanded.value[key] = !dhpExpanded.value[key]; }
    function dhpExpandAll(on) {
      dhpList.forEach(r => { dhpExpanded.value['dhp|' + r.prov] = !!on; dhpExpanded.value[r.id] = false; });
    }
    /** 联网核实代号项目（豆包搜索：省 + 代号 + 工程全称） */
    function dhpVerify(row) {
      if (!row) return;
      doubaoSearch([row.prov, row.name, row.proj, '工程 进展'].filter(Boolean).join(' '));
    }
    const fgwForm = reactive({
      open: false, editId: null,
      prov: '', city: '', pub: Store.today(), proj: '', code: '', name: '', subject: '', nature: '自建',
      amt: '', product: '', ind: '半导体', stage: '开工', next: '', nextStage: '试产',
      conf: '中', start: '', category: '重大项目', docNo: '', source: '', note: ''
    });
    function openFgwForm(row) {
      fgwForm.open = true;
      if (row) {
        fgwForm.editId = row.id;
        ['prov','city','pub','proj','code','name','subject','nature','amt','product','ind','stage','next','nextStage','conf','start','category','docNo','source','note'].forEach(k => {
          fgwForm[k] = row[k] == null ? '' : row[k];
        });
      } else {
        fgwForm.editId = null;
        Object.assign(fgwForm, {
          prov: fgwProv.value || '', city: '', pub: Store.today(), proj: '', code: '', name: '', subject: '', nature: '自建',
          amt: '', product: '', ind: '半导体', stage: '开工', next: '', nextStage: '试产',
          conf: '中', start: '', category: '重大项目', docNo: '', source: '', note: ''
        });
      }
      nextTick(() => { const el = document.querySelector('.fgw-form'); if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); });
    }
    function closeFgwForm() { fgwForm.open = false; fgwForm.editId = null; }
    function saveFgwRow() {
      if (!String(fgwForm.proj || '').trim()) { showToast('请填写项目名称', 'warn'); return; }
      if (!String(fgwForm.prov || '').trim()) { showToast('请填写地区', 'warn'); return; }
      if (!Array.isArray(D.fgwProjects) || !D.fgwProjects.length) D.fgwProjects = fgwSeed();
      const rec = {
        id: fgwForm.editId || ('fgw' + Date.now()),
        prov: String(fgwForm.prov || '').trim(), city: String(fgwForm.city || '').trim() || fgwGuessCity(fgwForm.prov, fgwForm.proj),
        pub: fgwForm.pub || Store.today(), proj: String(fgwForm.proj || '').trim(),
        year: String(fgwForm.pub || Store.today()).slice(0, 4),
        code: String(fgwForm.code || '').trim(), name: String(fgwForm.name || '').trim(),
        subject: String(fgwForm.subject || '').trim(), nature: fgwForm.nature || '自建',
        amt: fgwForm.amt === '' ? null : Number(fgwForm.amt), product: String(fgwForm.product || '').trim(),
        ind: fgwForm.ind || '半导体', stage: fgwForm.stage || '开工', next: fgwForm.next || '',
        nextStage: fgwForm.nextStage || '试产', conf: fgwForm.conf || '中', start: fgwForm.start || '',
        category: fgwForm.category || '重大项目', docNo: String(fgwForm.docNo || '').trim(),
        source: String(fgwForm.source || '').trim(), note: String(fgwForm.note || '').trim(), custom: true
      };
      const i = D.fgwProjects.findIndex(x => x.id === rec.id);
      if (i >= 0) D.fgwProjects.splice(i, 1, rec); else D.fgwProjects.push(rec);
      Store.saveNow();
      closeFgwForm();
      showToast((i >= 0 ? '已更新：' : '已新增：') + rec.prov + ' · ' + rec.proj, 'success');
    }
    function delFgwRow(row) {
      if (!row) return;
      if (!window.confirm('删除「' + row.prov + ' · ' + row.proj + '」？')) return;
      if (!Array.isArray(D.fgwProjects) || !D.fgwProjects.length) D.fgwProjects = fgwSeed();
      const i = D.fgwProjects.findIndex(x => x.id === row.id);
      if (i >= 0) D.fgwProjects.splice(i, 1);
      Store.saveNow();
      showToast('已删除', 'info');
    }

    // 打分表单状态：每个板块一份（s1..s4 打分，b1..b4 一句话依据）
    function blankQuantForm() {
      return { s1: 1, s2: 1, s3: 1, s4: 1, b1: '', b2: '', b3: '', b4: '' };
    }
    const quantTab = ref('post');
    const quantDate = ref(Store.today());
    // 切到产业投资 tab 后重算底部固定滚动条宽度（DOM 需等渲染完成）
    watch(quantTab, v => { if (v === 'invest') indRecalcDock(); }, { flush: 'post' });

    // ---- 20261129a：产业投资表「周K线图」列（迷你周K，红涨绿跌）----
    // 周K由 StockAPI.getWeeklyKline 从已有日K按自然周聚合（零新增外部接口）；
    // 按 code 缓存 + 去重 + 3 并发，避免几十行同时打请求。仅作用于产业投资表。
    const indWkCache = new Map();      // code -> bars[]
    const indWkBusy = new Set();       // 正在加载的 code
    const indWkTick = ref(0);          // 缓存就绪后触发模板重渲染
    const IND_WK_WEEKS = 26;

    function indWkCode(p) {
      return String((p && p.code) || '').replace(/\D/g, '').slice(0, 6);
    }
    /** 返回可直接 v-html 的迷你周K SVG（红涨绿跌，中国习惯） */
    function indWkHtml(p) {
      void indWkTick.value;            // 依赖：缓存更新后重渲染
      const code = indWkCode(p);
      if (!/^\d{6}$/.test(code)) return '<span class="ind-wk-na">—</span>';
      if (!indWkCache.has(code)) return '<span class="ind-wk-load">···</span>';
      const bars = indWkCache.get(code) || [];
      if (!bars.length) return '<span class="ind-wk-na">无数据</span>';
      const W = 96, H = 32, PAD = 2, n = bars.length;
      let lo = Infinity, hi = -Infinity;
      bars.forEach(b => {
        const l = Number(b.low), h = Number(b.high);
        if (isFinite(l) && l < lo) lo = l;
        if (isFinite(h) && h > hi) hi = h;
      });
      if (!isFinite(lo) || !isFinite(hi)) return '<span class="ind-wk-na">—</span>';
      if (hi === lo) hi = lo + 1;
      const y = v => PAD + (hi - Number(v)) / (hi - lo) * (H - PAD * 2);
      const step = (W - PAD * 2) / n;
      const bw = Math.max(1.4, Math.min(3, step - 0.8));
      let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" preserveAspectRatio="none">';
      bars.forEach((b, i) => {
        const x = PAD + i * step + step / 2;
        const col = Number(b.close) >= Number(b.open) ? '#ef4444' : '#16a34a';
        s += '<line x1="' + x.toFixed(1) + '" y1="' + y(b.high).toFixed(1) + '" x2="' + x.toFixed(1) + '" y2="' + y(b.low).toFixed(1) + '" stroke="' + col + '" stroke-width="0.9"/>';
        const yo = y(b.open), yc = y(b.close);
        s += '<rect x="' + (x - bw / 2).toFixed(1) + '" y="' + Math.min(yo, yc).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, Math.abs(yc - yo)).toFixed(1) + '" fill="' + col + '"/>';
      });
      s += '</svg>';
      const last = bars[bars.length - 1];
      const pct = last && Number(last.open) ? (Number(last.close) - Number(last.open)) / Number(last.open) * 100 : 0;
      return '<span class="ind-wk-chart" title="周K线（近' + n + '周）· 最新周 ' + (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%">' + s + '</span>';
    }
    async function indWkLoad(code) {
      if (!/^\d{6}$/.test(code) || indWkCache.has(code) || indWkBusy.has(code)) return;
      indWkBusy.add(code);
      try {
        const bars = await StockAPI.getWeeklyKline(code, IND_WK_WEEKS);
        indWkCache.set(code, bars || []);
      } catch (e) {
        indWkCache.set(code, []);
      } finally {
        indWkBusy.delete(code);
        indWkTick.value++;
      }
    }
    function indWkSchedule() {
      const codes = [];
      (indGroups.value || []).forEach(g => (g.items || []).forEach(p => {
        const c = indWkCode(p);
        if (/^\d{6}$/.test(c) && codes.indexOf(c) < 0) codes.push(c);
      }));
      let i = 0;
      const worker = async () => { while (i < codes.length) { await indWkLoad(codes[i++]); } };
      for (let k = 0; k < Math.min(3, codes.length); k++) worker();
    }
    watch([indGroups, quantTab], () => { if (quantTab.value === 'invest') nextTick(indWkSchedule); }, { immediate: true, flush: 'post' });

    // ---- 20261130c：产业投资表「最新消息」列 ----
    // 主数据源：同花顺 F10 个股资讯 basicapi/notice/news——按股票代码直取该上市公司的真实资讯，
    //           含标题、精确时间、来源与原文链接；页面进入产业投资页时按代码懒加载 + 5 分钟缓存。
    // 回退源：20261130b 的应用内新闻池匹配（接口不可用 / 个股暂无资讯时），绝不编造。
    // 只做展示，不参与任何筛选/打分/预测，不触碰任何已冻结规则。
    const indNewsVersion = ref(0);
    watch(inflEvents, () => { indNewsVersion.value++; });   // 新闻池重建后刷新回退源
    const indNewsThs = new Map();        // code -> { items, ts, failed }
    const indNewsThsBusy = new Set();
    const IND_NEWS_TTL = 5 * 60 * 1000;
    const IND_NEWS_LIMIT = 2;

    async function indNewsLoad(code, force) {
      const c = pureCode(code);
      if (!/^\d{6}$/.test(c) || indNewsThsBusy.has(c)) return;
      const cached = indNewsThs.get(c);
      if (!force && cached && (Date.now() - cached.ts) < IND_NEWS_TTL) return;
      indNewsThsBusy.add(c);
      try {
        const items = await StockAPI.fetchThsStockNews(c, IND_NEWS_LIMIT + 2);
        indNewsThs.set(c, { items: items || [], ts: Date.now(), failed: !(items && items.length) });
      } catch (e) {
        indNewsThs.set(c, { items: cached ? cached.items : [], ts: Date.now(), failed: true });
      } finally {
        indNewsThsBusy.delete(c);
        indNewsVersion.value++;
      }
    }
    function indNewsSchedule(force) {
      const codes = [];
      (indGroups.value || []).forEach(g => (g.items || []).forEach(p => {
        const c = pureCode(p && p.code);
        if (/^\d{6}$/.test(c) && codes.indexOf(c) < 0) codes.push(c);
      }));
      let i = 0;
      const worker = async () => { while (i < codes.length) { await indNewsLoad(codes[i++], !!force); } };
      for (let k = 0; k < Math.min(3, codes.length); k++) worker();
    }
    watch([indGroups, quantTab], () => {
      if (quantTab.value === 'invest') nextTick(() => indNewsSchedule(false));
    }, { immediate: true, flush: 'post' });

    const indNewsByCode = computed(() => {
      // 依赖响应式源：新闻加载/刷新后重算（_inflNewsFlat 本身是非响应式变量）
      void indNewsVersion.value;
      void briefItems.value; void briefWindowItems.value;
      void D.news;
      const map = new Map();
      const byName = new Map();
      // 产业投资样例是懒加载的：D.indProjects 初始可能为空，必须从已渲染的分组里取公司名
      (indGroups.value || []).forEach(g => (g.items || []).forEach(p => {
        const c = pureCode(p && p.code);
        if (c && p && p.name && !byName.has(p.name)) byName.set(p.name, c);
      }));
      if (!byName.size) return map;
      const escRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const nameRe = new RegExp(Array.from(byName.keys()).filter(Boolean).map(escRe).join('|'), 'g');
      const seen = new Set();
      const push = (code, text, time, src) => {
        const t = String(text || '').replace(/\s+/g, ' ').trim();
        if (!t || !code) return;
        const key = code + '|' + t.slice(0, 100);
        if (seen.has(key)) return;
        seen.add(key);
        const arr = map.get(code) || [];
        arr.push({ text: t, time: String(time || ''), src: String(src || '') });
        map.set(code, arr);
      };
      const scanText = (text, time, src) => {
        const txt = String(text || '');
        if (!txt || !nameRe) return;
        nameRe.lastIndex = 0;
        const hit = new Set();
        let m;
        while ((m = nameRe.exec(txt)) !== null) {
          const c = byName.get(m[0]);
          if (c) hit.add(c);
        }
        hit.forEach(c => push(c, txt, time, src));
      };
      (_inflNewsFlat || []).forEach(it => scanText(it && it.text, it && it.time, it && it.src));
      [briefItems.value, briefWindowItems.value].forEach(list => {
        (list || []).forEach(it => scanText((it && (it.text || it.title)), it && it.time, it && (it.src || it.source)));
      });
      (D.news || []).forEach(n => {
        const codes = new Set();
        (parseStocks(n.relatedStocks) || []).forEach(s => {
          const c = pureCode(s && s.code);
          const byNm = byName.get(String((s && s.name) || '').trim());
          if (c) codes.add(c);
          if (byNm) codes.add(byNm);
        });
        codes.forEach(c => push(c, String(n.content || n.title || ''), n.date, n.source || '用户新闻'));
      });
      map.forEach(arr => arr.sort((a, b) => String(b.time).localeCompare(String(a.time))));
      return map;
    });
    function indNewsHtml(p) {
      void indNewsVersion.value;   // 同花顺异步加载完成后触发本列重渲染
      const code = pureCode(p && p.code);
      const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const render = (it, linked) => {
        const t = esc(String(it.time || '').slice(5, 16));
        const src = esc(String(it.src || '同花顺').slice(0, 8));
        const title = esc(String(it.text || ''));
        const tip = [String(it.time || '').slice(0, 16), String(it.src || ''), String(it.text || '')].filter(Boolean).join(' · ');
        const body = (t ? '<span class="ind-news-time">' + t + '</span>' : '')
          + (linked && it.url
              ? '<a class="ind-news-link" href="' + esc(it.url) + '" target="_blank" rel="noopener">' + title + '</a>'
              : '<span class="ind-news-text">' + title + '</span>')
          + (src ? '<span class="ind-news-src">' + src + '</span>' : '');
        return '<div class="ind-news-item" title="' + esc(tip) + '">' + body + '</div>';
      };
      const ths = ((indNewsThs.get(code) || {}).items || []).slice(0, IND_NEWS_LIMIT);
      if (ths.length) return ths.map(it => render(it, true)).join('');
      if (/^\d{6}$/.test(code) && !indNewsThs.has(code)) {
        return '<span class="ind-news-na">正在获取同花顺最新消息…</span>';
      }
      const local = (indNewsByCode.value.get(code) || []).slice(0, IND_NEWS_LIMIT);
      if (local.length) return local.map(it => render(it, false)).join('');
      return '<span class="ind-news-na">同花顺暂无该公司资讯</span>';
    }
    function indNewsRefresh() {
      indNewsThs.clear();
      indNewsVersion.value++;
      indNewsSchedule(true);
      showToast('正在从同花顺重新获取最新产业消息…', 'info');
    }

    const quantForm = reactive({ post: blankQuantForm(), intraday: blankQuantForm() });
    const quantOrderOpen = ref(false);
    const quantSignalOpen = ref(true);
    const quantEditingId = ref(null);
    const currentQuant = computed(() => QUANT[quantTab.value] || QUANT.post);

    // ===== 20261118d：量化模式——研判记录表（可编辑 / 增删行列 / 本机持久化） =====
    const QM_KEY = 'snt-qm-table';
    const QM_DEFAULT_COLS = ['保存', '研判类别', '研判信息', '区间主导新闻集', '进入新闻集的标准', '研判新闻', '主导逻辑', '逻辑过程'];
    function qmSeedGroups() {
      return [{
        date: '',
        rows: [
          ['信息', '+', '', '', '', '', '', ''],
          ['正确率', '', '', '', '', '', '', ''],
          ['昨日正确率', '', '', '', '', '', '', ''],
          ['', '利好行业', '利好概念', '利好股票', '利好概念', '利好股票', '利空行业', '利空概念'],
          ['', '行业概念', 'ai研判', 'ai研判', 'ai研判', 'ai研判', 'ai研判', 'ai研判'],
          ['盘后验证', '涨跌幅', '涨跌幅', '涨跌幅', '涨跌幅', '涨跌幅', '涨跌幅', '涨跌幅'],
          ['正确率', '涨跌幅', '涨跌幅', '涨跌幅', '涨跌幅', '涨跌幅', '涨跌幅', '涨跌幅']
        ].map(cells => ({ cells: cells.slice() }))
      }];
    }
    function qmLoadState() {
      try {
        const o = JSON.parse(localStorage.getItem(QM_KEY) || 'null');
        if (o && Array.isArray(o.cols) && Array.isArray(o.groups) && o.groups.length) return o;
      } catch (e) { /* ignore */ }
      return { cols: QM_DEFAULT_COLS.slice(), groups: qmSeedGroups() };
    }
    const qmInit = qmLoadState();
    const qmCols = ref(qmInit.cols);
    const qmGroups = ref(qmInit.groups);
    watch([qmCols, qmGroups], () => {
      try { localStorage.setItem(QM_KEY, JSON.stringify({ cols: qmCols.value, groups: qmGroups.value })); } catch (e) { /* ignore */ }
    }, { deep: true });
    function qmSetCell(gi, ri, ci, v) { const g = qmGroups.value[gi]; if (g && g.rows[ri]) g.rows[ri].cells[ci] = v; }
    function qmSetDate(gi, v) { if (qmGroups.value[gi]) qmGroups.value[gi].date = v; }
    function qmAddRow(gi) { const g = qmGroups.value[gi]; if (g) g.rows.push({ cells: qmCols.value.map(() => '') }); }
    function qmDelRow(gi, ri) { const g = qmGroups.value[gi]; if (g && g.rows.length > 1) g.rows.splice(ri, 1); }
    function qmAddGroup() { qmGroups.value.push({ date: '', rows: [{ cells: qmCols.value.map(() => '') }] }); }
    function qmDelGroup(gi) { if (qmGroups.value.length > 1) qmGroups.value.splice(gi, 1); }
    function qmAddCol() { qmCols.value.push('新维度'); qmGroups.value.forEach(g => g.rows.forEach(r => r.cells.push(''))); }
    function qmDelCol(ci) {
      if (qmCols.value.length <= 1) return;
      qmCols.value.splice(ci, 1);
      qmGroups.value.forEach(g => g.rows.forEach(r => r.cells.splice(ci, 1)));
    }
    function qmReset() { qmCols.value = QM_DEFAULT_COLS.slice(); qmGroups.value = qmSeedGroups(); }

    function quantTotalOf(board) {
      const f = quantForm[board];
      return (+f.s1 || 0) + (+f.s2 || 0) + (+f.s3 || 0) + (+f.s4 || 0);
    }
    function quantLevelOf(total) {
      if (total >= 7) return { cls: 'lv-strong', text: '7–8 分 · 积极进攻（正常仓位）' };
      if (total >= 5) return { cls: 'lv-mid', text: '5–6 分 · 半仓参与（只做有业绩/订单细分）' };
      if (total >= 3) return { cls: 'lv-weak', text: '3–4 分 · 轻仓/超跌博弈（冲高减仓）' };
      return { cls: 'lv-def', text: '0–2 分 · 空仓防守（等信号修复）' };
    }
    function quantHistory(board) {
      return (D.quantScores || []).filter(r => r.board === board)
        .slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || 0) - (a.createdAt || 0)));
    }
    function quantTrend(board) {
      return quantHistory(board).slice(0, 20).reverse(); // 日期升序，画曲线
    }
    function saveQuantScore(board) {
      const f = quantForm[board];
      const total = quantTotalOf(board);
      const rec = {
        board,
        date: quantDate.value || Store.today(),
        s1: +f.s1, s2: +f.s2, s3: +f.s3, s4: +f.s4,
        b1: f.b1, b2: f.b2, b3: f.b3, b4: f.b4,
        total,
        level: quantLevelOf(total).text
      };
      if (quantEditingId.value) {
        Store.updateQuantScore(quantEditingId.value, rec);
        showToast('已更新「' + QUANT[board].label + '」' + rec.date + ' 打分', 'success');
      } else {
        Store.addQuantScore(rec);
        showToast('已保存「' + QUANT[board].label + '」' + rec.date + ' 打分（' + total + '/8）', 'success');
      }
      quantForm[board] = blankQuantForm();
      quantEditingId.value = null;
    }
    function editQuantScore(rec) {
      // 20261117f：盘中子版块已换成产业投资，历史 intraday 记录只读回看，编辑时落到盘后板块避免取不到定义
      quantTab.value = QUANT[rec.board] ? rec.board : 'post';
      quantDate.value = rec.date;
      quantForm[rec.board] = {
        s1: rec.s1, s2: rec.s2, s3: rec.s3, s4: rec.s4,
        b1: rec.b1 || '', b2: rec.b2 || '', b3: rec.b3 || '', b4: rec.b4 || ''
      };
      quantEditingId.value = rec.id;
      const el = document.querySelector('.quant-panel');
      if (el) el.scrollTop = 0;
    }
    function cancelQuantEdit() {
      quantEditingId.value = null;
      quantForm[quantTab.value] = blankQuantForm();
    }
    function deleteQuantScore(id) {
      Store.deleteQuantScore(id);
      if (quantEditingId.value === id) cancelQuantEdit();
      showToast('已删除一条打分记录', 'info');
    }

    // ===== 量化板块：数据端口 / 自动打分 / 共振选股 =====
    const quantData = reactive({ post: null, intraday: null });   // 各板块最近一次拉取结果
    const quantFetchedAt = reactive({});                          // 各板块更新时间
    const quantFetching = ref(false);
    const quantSearching = ref(false);
    const quantMsg = ref('');                                     // 数据/决策/选股状态行

    /** 该月是否处于财报真空期（季报/中报/年报密集披露月之外） */
    function isVacuumMonth(d) {
      const mm = (d || new Date()).getMonth() + 1;
      return [4, 8, 10].indexOf(mm) === -1;
    }
    function quantMetricSpec(board, no, track) {
      const b = QUANT_METRIC[board];
      if (!b || !b[no]) return null;
      return b[no][track] || null;
    }
    function _qdMetrics(board) {
      const qd = quantData[board];
      return (qd && qd.metrics) || null;
    }
    /** 返回该行对应的实时指标对象 {value,text,ok}，无匹配（manual）返回 null */
    function quantMetricVal(board, no, track) {
      const spec = quantMetricSpec(board, no, track);
      if (!spec) return null;
      if (spec.m === 'safeGap') {
        const ms = _qdMetrics(board);
        if (!ms) return { value: null, text: '— (未取到)', ok: false };
        const sh = ms.shPct, bk = ms.bankPct;
        if (!sh || !bk || sh.value == null || bk.value == null) return { value: null, text: '— (缺数据)', ok: false };
        const gap = +(sh.value - bk.value).toFixed(2);
        return { value: gap, text: `风险偏好${gap >= 0 ? '升' : '降'} (${gap >= 0 ? '+' : ''}${gap}%)`, ok: true };
      }
      if (spec.m === 'vacuum') {
        const vac = isVacuumMonth(new Date());
        return { value: vac ? 1 : 0, text: vac ? '真空期（题材窗口）' : '财报披露窗口', ok: true };
      }
      const ms = _qdMetrics(board);
      if (!ms) return null;
      return ms[spec.m] || null;
    }
    /** 返回该行自动打分 0/1/2；无数据/无匹配返回 null */
    function quantMetricScore(board, no, track) {
      const spec = quantMetricSpec(board, no, track);
      if (!spec) return null;
      const mv = quantMetricVal(board, no, track);
      if (!mv || mv.value == null) return null;
      try { return spec.score(mv.value); } catch (e) { return null; }
    }
    /** 给模板用：综合信息 {manual, text, badge, missing} */
    function quantRowInfo(board, no, track) {
      const spec = quantMetricSpec(board, no, track);
      if (!spec) return { manual: true, text: '需手动 / AI 研判', badge: null };
      const mv = quantMetricVal(board, no, track);
      const score = quantMetricScore(board, no, track);
      if (!mv || mv.value == null || mv.ok === false) {
        return { manual: false, text: (mv && mv.text) || '— (数据未取到)', badge: null, missing: true };
      }
      return { manual: false, text: mv.text, badge: score, missing: false };
    }
    /** 操作顺序每一步的数据补充：复用 quantData 端口，已取到数据则给计算结果，无实时源则标注需手动 */
    function quantOrderHint(board, i) {
      const qd = quantData[board];
      if (!qd || !qd.metrics) return null; // 尚未点「计算数据」时不展示
      const ms = qd.metrics;
      const T = k => ms[k] || null;
      const manual = t => ({ text: t, manual: true });
      if (board === 'post') {
        if (i === 0) {
          if (!T('upCount')) return null;
          const sh = T('shPct');
          return { text: `沪指 ${sh ? sh.text : '—'} · 上涨 ${T('upCount').text} / 下跌 ${T('downCount') ? T('downCount').text : '—'} · 两市 ${T('amountYi') ? T('amountYi').text : '—'}` };
        }
        if (i === 1) {
          const f = T('topFundBoard');
          if (!f) return manual('ETF 份额需手动；主力资金看下方板块排名');
          const p = T('topFundBoardPct');
          return { text: `资金进攻方向：${f.text} ${p ? p.text : ''}（涨幅代理口径）` };
        }
        if (i === 2) {
          if (!T('limitUpCount')) return null;
          return { text: `涨停 ${T('limitUpCount').text} / 跌停 ${T('limitDownCount') ? T('limitDownCount').text : '—'}（连板·炸板率需手动）` };
        }
        if (i === 3) {
          const b = T('topAmtBoard');
          if (!b) return null;
          return { text: `成交额第一：${b.text} ${T('topAmtBoardAmountYi') ? T('topAmtBoardAmountYi').text : ''} · 换手 ${T('topAmtBoardTurnover') ? T('topAmtBoardTurnover').text : '—'}` };
        }
        if (i === 4) return manual('公告 / 业绩预告 / 次日解禁：需手动 / AI 研判');
        if (i === 5) return { text: '→ 点上方「🧮 决策数据」自动打分定档位' };
      } else {
        if (i === 0) return manual('隔夜外盘 / 消息面：需手动 / AI 研判');
        if (i === 1) {
          if (!T('upCount')) return null;
          return { text: `上涨 ${T('upCount').text} / 涨停 ${T('limitUpCount') ? T('limitUpCount').text : '—'}` };
        }
        if (i === 2) {
          const f = T('topFundBoard');
          if (!f) return null;
          const p = T('topFundBoardPct');
          return { text: `资金进攻方向：${f.text} ${p ? p.text : ''}（涨幅代理口径）` };
        }
        if (i === 3) {
          if (!T('limitUpCount')) return null;
          return { text: `涨停 ${T('limitUpCount').text}（连板梯队需手动）` };
        }
        if (i === 4) {
          if (!T('bankPct') && !T('shPct')) return null;
          return { text: `避险对比：银行 ${T('bankPct') ? T('bankPct').text : '—'} · 红利 ${T('dividendPct') ? T('dividendPct').text : '—'} · 沪指 ${T('shPct') ? T('shPct').text : '—'}` };
        }
        if (i === 5) return { text: '→ 点上方「🧮 决策数据」自动打分定档位' };
      }
      return null;
    }
    /** 计算数据：从行情数据端口拉取各跟踪项实时指标（概念板块信息 + 个股信息两类免费源） */
    async function fetchQuantData(board) {
      if (quantFetching.value) return;
      quantFetching.value = true;
      quantMsg.value = '正在从免费数据端口拉取实时市场指标（概念板块信息 + 个股信息）…';
      try {
        const qd = await StockAPI.quantData(board, { proxyUrl: proxyUrl.value, boardCache: D.quantBoardCache || null });
        quantData[board] = qd;
        quantFetchedAt[board] = qd.updatedAt;
        // 板块名单结构缓存：本次经代理取到的名单存下来，之后无代理也能沿用
        if (qd.boardCache) { D.quantBoardCache = qd.boardCache; Store.saveNow(); }
        if (qd.ok) {
          const m = qd.market;
          const boardCnt = qd.boards ? qd.boards.length : 0;
          const cbNote = qd.categories && qd.categories.conceptBoards.note ? '（' + qd.categories.conceptBoards.note + '）' : '';
          quantMsg.value = '已更新「' + QUANT[board].label + '」数据（' + qd.updatedAt + '）'
            + ' · 个股信息：' + (m ? (m.up + ' 涨 / ' + m.down + ' 跌，两市 ' + m.amountYi + ' 亿') : '未取到（新浪扫描受限）')
            + ' · 概念板块信息：' + (boardCnt ? (boardCnt + ' 个板块' + cbNote) : '未取到（板块名单需在设置里配置代理后获取一次）') + '。';
        } else {
          quantMsg.value = '数据端口暂不可达（可能跨域/网络受限），已保留空白；可手动填分或稍后重试「计算数据」。';
        }
      } catch (e) {
        quantData[board] = null;
        quantMsg.value = '拉取失败：' + (e && e.message ? e.message : e);
      } finally {
        quantFetching.value = false;
      }
    }
    /** 决策数据：按好信号·可参与 / 警惕信号·减仓 自动给每个信号打分 */
    async function decideQuant(board) {
      if (!quantData[board]) await fetchQuantData(board);
      let decided = 0, manual = 0;
      const f = quantForm[board];
      for (const sig of QUANT[board].signals) {
        const no = sig.no;
        const scores = [];
        for (const r of sig.rows) {
          const s = quantMetricScore(board, no, r.track);
          if (s != null) scores.push(s);
        }
        if (scores.length) {
          const s = Math.min.apply(null, scores);   // 取最弱项，警惕信号一票否决
          f['s' + no] = s;
          decided++;
        } else {
          manual++;
        }
      }
      const tt = quantTotalOf(board);
      const lvl = quantLevelOf(tt).text;
      let note = '决策完成：自动判定 ' + decided + ' 个信号，' + manual + ' 个信号需手动（无实时数据）。当前合计 ' + tt + '/8 · ' + lvl + '。';
      if (manual > 0) note += ' 缺数据的信号可点「🤖 AI 研判」，由 DeepSeek 基于行情快照给出参考。';
      quantMsg.value = note;
      showToast('已根据好/警惕信号指标完成自动打分', 'success');
    }
    const quantAiReport = ref(null);   // 最近一次 AI 研判报告 {model, summary, checks, predicted, predictedAt}
    const quantAiBusy = ref(false);
    const quantAiDrafts = ref([]);     // 本次会话内尚未「保存」的 AI 预测草稿（刷新即丢，关闭前可保存）

    /** AI 研判预测表（草稿 + 已保存合并，按时间倒序）；预测概念/行业可点击跳转「板块成分股」。 */
    const quantAiPredictionsView = computed(() => {
      const saved = (D.quantAiPredictions || []).map(r => ({ ...r, saved: true }));
      const drafts = quantAiDrafts.value.map(r => ({ ...r, saved: false }));
      return drafts.concat(saved).sort((a, b) => (b.at || 0) - (a.at || 0));
    });
    function fmtTime(ts) {
      try { return new Date(ts).toLocaleString('zh-CN', { hour12: false }).slice(5); }
      catch (e) { return ''; }
    }
    function saveAiPrediction(p) {
      if (p.saved) return;
      Store.addQuantAiPrediction({
        at: p.at, model: p.model,
        concepts: p.concepts || [], industries: p.industries || [], stocks: p.stocks || [],
        summary: p.summary || ''
      });
      const i = quantAiDrafts.value.findIndex(x => x.id === p.id);
      if (i >= 0) quantAiDrafts.value.splice(i, 1);
      showToast('已保存 AI 预测记录', 'success');
    }
    function deleteAiPrediction(p) {
      if (p.saved) Store.deleteQuantAiPrediction(p.id);
      else { const i = quantAiDrafts.value.findIndex(x => x.id === p.id); if (i >= 0) quantAiDrafts.value.splice(i, 1); }
      showToast('已删除一条 AI 预测记录', 'info');
    }
    /** 量化预测明细表（DeepSeek 按跟踪项量化计算的固定结构记录，按时间倒序）。 */
    const quantAiTableView = computed(() => (D.quantAiTableRecords || []).slice().sort((a, b) => (b.at || 0) - (a.at || 0)));
    function deleteAiTableRecord(p) {
      Store.deleteQuantAiTableRecord(p.id);
      showToast('已删除一条量化预测明细', 'info');
    }
    /** 点击预测表中的「概念/行业」→ 在顶部导航「板块成分股」页加载其成分股（符合量化板块同套指标列）。 */
    async function openAiConceptInSector(name) {
      if (!name) return;
      try {
        let qd = quantData.post;
        if (!qd || !qd.boards || !qd.boards.length) {
          qd = await StockAPI.quantData('post', { proxyUrl: proxyUrl.value, boardCache: D.quantBoardCache || null });
        }
        const boards = (qd && qd.boards) || [];
        const norm = s => String(s || '').replace(/\s+/g, '').toLowerCase();
        const n = norm(name);
        const b = boards.find(x => norm(x.name) === n)
          || boards.find(x => norm(x.name).includes(n) || n.includes(norm(x.name)));
        if (!b) {
          showToast('「' + name + '」未匹配到新浪板块（需先点「计算数据」拉取板块名单，或名称不完全一致）', 'error');
          return;
        }
        if (hotBoardLoading.value) return;
        hotBoardLoading.value = true;
        showToast('正在获取「' + name + '」成分股…', 'info');
        try {
          const list = await StockAPI.quantBoardStocks(b.node);
          if (!list || !list.length) { showToast('「' + name + '」未获取到成分股（接口受限，可稍后重试）', 'error'); return; }
          const daily = Store.getDailyStocks(hotDate.value);
          daily.stocks = list.map(s => {
            const ns = _newStock({ code: s.code, name: s.name, changePercent: s.changePercent });
            ns.dailyChange = s.changePercent; ns.todayPrice = s.price;
            return ns;
          });
          hotBoardActive.value = name;
          hotDetailIsStock.value = false;
          if (!filterPanel.locked) resetHotFilterRanges();
          filterPanel.poolId = 'hot';
          hotFilterStocks.value = daily.stocks;
          goPage('filter');
          showToast('已在「板块成分股」加载「' + name + '」成分股 ' + daily.stocks.length + ' 只，正在补全字段…', 'success');
          await refreshHotStocks();
        } catch (e) {
          showToast('成分股获取失败：' + (e && e.message ? e.message : e), 'error');
        } finally {
          hotBoardLoading.value = false;
        }
      } catch (e) {
        showToast('查询板块失败：' + (e && e.message ? e.message : e), 'error');
      }
    }

    // ===== 盘前预测：打分逻辑与「当日打分决策表」完全一致 =====
    // 14:50 前点 → 用当前实时数据预测今天的行情档位；14:50 后点 → 预测下一交易日。
    const quantPredResult = ref(null);   // 最近一次预测结果（展示用）
    const quantPredicting = ref(false);
    /** 下一交易日：跳过周六周日（法定节假日无法预知，按自然工作日估算） */
    function nextTradingDay(d) {
      const t = new Date(d.getTime());
      do { t.setDate(t.getDate() + 1); } while (t.getDay() === 0 || t.getDay() === 6);
      return t;
    }
    function _fmtDate(d) {
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    async function quantPredict(board) {
      if (quantPredicting.value) return;
      quantPredicting.value = true;
      quantMsg.value = '盘前预测中：正在按「当日打分决策表」逻辑计算各信号分…';
      try {
        if (!quantData[board]) await fetchQuantData(board);
        const qd = quantData[board];
        // 时间窗口：14:50 前预测今天，之后预测下一交易日
        const now = new Date();
        const cutoff = new Date(now.getTime()); cutoff.setHours(14, 50, 0, 0);
        const beforeCutoff = now.getTime() < cutoff.getTime();
        const targetD = beforeCutoff ? now : nextTradingDay(now);
        const targetDate = _fmtDate(targetD);
        const windowNote = beforeCutoff ? '14:50 前预测今天' : '14:50 后预测下一交易日';
        // 与 decideQuant 同一套打分：逐跟踪项按好/警惕阈值打分，信号内取最弱项（警惕一票否决）；
        // 全部跟踪项都无实时数据的信号按中性 1 分计入，并单独提示。
        const basis = [], defaulted = [];
        const sc = {};
        for (const sig of QUANT[board].signals) {
          const no = sig.no;
          const parts = [], ss = [];
          for (const r of sig.rows) {
            const s = quantMetricScore(board, no, r.track);
            if (s == null) continue;
            ss.push(s);
            const mv = quantMetricVal(board, no, r.track);
            parts.push(r.track + ' ' + s + ' 分（' + ((mv && mv.text) || '—') + '）');
          }
          if (ss.length) {
            sc['s' + no] = Math.min.apply(null, ss);
            basis.push('信号' + no + ' ' + sig.name + '：' + sc['s' + no] + ' 分（取最弱） — ' + parts.join('；'));
          } else {
            sc['s' + no] = 1;
            defaulted.push('信号' + no + ' ' + sig.name);
            basis.push('信号' + no + ' ' + sig.name + '：1 分（无实时数据，按中性计）');
          }
        }
        const total = (sc.s1 || 0) + (sc.s2 || 0) + (sc.s3 || 0) + (sc.s4 || 0);
        const lvl = quantLevelOf(total);
        quantPredResult.value = {
          boardLabel: QUANT[board].label,
          targetDate, windowNote,
          total, levelText: lvl.text, levelCls: lvl.cls,
          basis,
          defaulted
        };
        Store.addQuantPrediction({
          board,
          targetDate,
          basisDate: qd ? String(qd.updatedAt || '').split(' ')[0] : Store.today(),
          s1: sc.s1, s2: sc.s2, s3: sc.s3, s4: sc.s4,
          total,
          level: lvl.text,
          basis,
          defaultedCount: defaulted.length
        });
        quantMsg.value = '盘前预测完成：预测对象 ' + targetDate + '（' + windowNote + '）· 合计 ' + total + '/8 · ' + lvl.text.split(' · ')[0] + '。';
        showToast('盘前预测完成（' + targetDate + ' ' + total + '/8）', 'success');
      } catch (e) {
        quantMsg.value = '盘前预测失败：' + (e && e.message ? e.message : e);
      } finally {
        quantPredicting.value = false;
      }
    }
    function quantPredHistory(board) {
      return (D.quantPredictions || []).filter(r => r.board === board)
        .slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }
    function deleteQuantPrediction(id) {
      Store.deleteQuantPrediction(id);
      showToast('已删除一条预测记录', 'info');
    }
    /** AI 研判：把行情快照交给设置里配置的 DeepSeek（OpenAI 兼容）分析，产出研判报告；
     *  对「完全无数据」的信号按 AI 建议自动填分（有数据的信号只给参考，不覆盖规则打分）。 */
    async function callQuantAI(board) {
      if (quantAiBusy.value) return;
      if (!aiConfigured.value) {
        showToast('请先在「设置 → AI 解读」配置 AI 接口（点 Gemini/DeepSeek 等一键预设，填入你的 API Key）', 'info');
        showSettings.value = true;
        return;
      }
      quantAiBusy.value = true;
      quantMsg.value = 'AI 研判中：正在把行情快照交给 ' + (D.settings.aiModel || '大模型') + ' 分析…';
      try {
        let qd = quantData[board];
        if (!qd) { await fetchQuantData(board); qd = quantData[board]; }
        const ms = (qd && qd.metrics) || {};
        const V = k => (ms[k] && ms[k].value != null) ? ms[k].text : '无数据';
        const boardsTop = ((qd && qd.boards) || []).slice(0, 10)
          .map(b => b.name + '(涨幅' + (b.changePct == null ? '?' : b.changePct) + '%,成交额' + (b.amountYi == null ? '?' : b.amountYi) + '亿' + (b.leader ? ',领涨:' + b.leader : '') + ')')
          .join('；') || '无数据';
        const manualRows = [];
        for (const sig of QUANT[board].signals) {
          for (const r of sig.rows) {
            if (!quantMetricSpec(board, sig.no, r.track)) {
              manualRows.push('信号' + sig.no + '·' + r.track + '（好信号:' + r.good + ' / 警惕:' + r.warn + '）');
            }
          }
        }
        const sys = '你是 A 股量化复盘助手。用户给你一份实时行情快照（你不能联网），'
          + '请只基于快照数据和你的市场知识做推理，不要编造快照里没有的具体数字。'
          + '输出必须是严格的 JSON 对象（不要 markdown 代码块、不要多余文字），格式：'
          + '{"summary":"200字以内的综合研判","checks":[{"item":"跟踪项","advice":"该跟踪项怎么判断/去哪查"}],"suggestions":{"s1":0-2或null,"s2":0-2或null,"s3":0-2或null,"s4":0-2或null},'
          + '"predictedConcepts":["概念板块名1","概念板块名2"...],"predictedIndustries":["行业板块名1"...],"predictedStocks":[{"code":"600xxx","name":"股票名"}...],'
          + '"predictionTable":{"industries":["行业1","行业2"],"concept1":{"name":"概念1","stocks":["股1","股2","股3"]},"concept2":{"name":"概念2","stocks":["股1","股2","股3"]},"topStocks":["股1","股2","股3"]}}。'
          + 'suggestions 只对「无数据信号」给分（0=警惕,1=中性,2=向好），有数据的信号给 null。'
          + 'predictedConcepts：2-8 个，用 A 股常见的新浪概念板块名（如"新能源车""半导体""人工智能""白酒""创新药"）；'
          + 'predictedIndustries：1-5 个，用新浪行业板块名（如"银行""电力""军工"）；'
          + 'predictedStocks：0-10 只，只输出你非常确定代码正确的个股（code 为 6 位 A 股代码）。'
          + 'predictionTable 为「量化预测明细表」固定结构：industries 最多2个（行业板块名）；concept1/concept2 各1个概念板块名+最多3只个股；'
          + 'topStocks 为不归属于上述概念、但整体最看好的3只个股。所有板块/个股名尽量贴近新浪实际命名，便于点击后在「板块成分股」直接加载。'
          + '板块名尽量贴近新浪概念/行业板块的实际命名，便于点击后在「板块成分股」直接加载。';
        const user = '【行情快照 ' + (qd ? qd.updatedAt : '无') + '】\n'
          + '市场宽度：上涨 ' + V('upCount') + ' / 下跌 ' + V('downCount') + '，涨停 ' + V('limitUpCount') + '，跌停 ' + V('limitDownCount')
          + '，两市成交额 ' + V('amountYi') + '，上涨占比 ' + V('ratioUp') + '\n'
          + '板块（按成交额前10，代理口径无主力净流入）：' + boardsTop + '\n'
          + '避险资产：沪指 ' + V('shPct') + '，银行 ' + V('bankPct') + '，红利 ' + V('dividendPct') + '\n'
          + '板块拥挤度：成交额第一占比 ' + V('topAmtBoardRatio') + '，其成分股平均换手 ' + V('topAmtBoardTurnover') + '\n'
          + '财报窗口：' + (isVacuumMonth(new Date()) ? '业绩真空期（题材窗口）' : '财报披露窗口') + '\n'
          + '【无实时数据、需你给研判建议的跟踪项】\n' + (manualRows.length ? manualRows.join('\n') : '（本页所有跟踪项均有实时数据）') + '\n'
          + '请给出 JSON。';
        const res = await callOpenAICompat(
          [{ role: 'system', content: sys }, { role: 'user', content: user }],
          { maxTokens: 1500, timeoutMs: 90000 }
        );
        if (!res.ok) {
          quantMsg.value = 'AI 研判失败：' + res.error;
          return;
        }
        let j = null;
        const mm = res.content.match(/\{[\s\S]*\}/);
        if (mm) { try { j = JSON.parse(mm[0]); } catch (e) { /* 忽略 */ } }
        if (!j || !j.summary) {
          quantMsg.value = 'AI 返回内容无法解析为研判 JSON（模型：' + (D.settings.aiModel || '') + '）：' + res.content.slice(0, 80);
          return;
        }
        const predicted = {
          concepts: Array.isArray(j.predictedConcepts) ? j.predictedConcepts.slice(0, 8).map(String) : [],
          industries: Array.isArray(j.predictedIndustries) ? j.predictedIndustries.slice(0, 5).map(String) : [],
          stocks: Array.isArray(j.predictedStocks) ? j.predictedStocks.slice(0, 10)
            .map(s => ({ code: String(s && s.code || ''), name: String(s && s.name || '') }))
            .filter(s => s.name || s.code) : []
        };
        quantAiReport.value = {
          model: D.settings.aiModel || 'AI',
          summary: String(j.summary),
          checks: Array.isArray(j.checks) ? j.checks.slice(0, 8).map(c => ({ item: String(c.item || ''), advice: String(c.advice || '') })) : [],
          predicted,
          predictedAt: Date.now()
        };
        // 写入预测表（草稿，可保存）
        quantAiDrafts.value.unshift({
          id: 'qa_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
          at: Date.now(),
          model: D.settings.aiModel || 'AI',
          concepts: predicted.concepts,
          industries: predicted.industries,
          stocks: predicted.stocks,
          summary: String(j.summary)
        });
        // 写入量化预测明细表（DeepSeek 按跟踪项量化计算的固定结构，自动保存为记录）
        if (j.predictionTable) {
          const arr = (a, n) => (Array.isArray(a) ? a.map(String).filter(Boolean) : []).slice(0, n);
          const concept = (c) => (c && c.name != null ? { name: String(c.name), stocks: arr(c.stocks, 3) } : { name: '', stocks: [] });
          Store.addQuantAiTableRecord({
            at: Date.now(),
            board: board,
            industries: arr(j.predictionTable.industries, 2),
            concept1: concept(j.predictionTable.concept1),
            concept2: concept(j.predictionTable.concept2),
            topStocks: arr(j.predictionTable.topStocks, 3)
          });
        }
        // 自动填分：仅当该信号所有跟踪项都无实时数据时才采纳 AI 建议
        let applied = 0;
        const sug = j.suggestions || {};
        for (const sig of QUANT[board].signals) {
          const hasData = sig.rows.some(r => quantMetricSpec(board, sig.no, r.track));
          const s = sug['s' + sig.no];
          if (!hasData && s != null) {
            quantForm[board]['s' + sig.no] = Math.max(0, Math.min(2, +s || 0));
            applied++;
          }
        }
        quantMsg.value = 'AI 研判完成（' + quantAiReport.value.model + '）'
          + (applied ? '：已按 AI 建议填入 ' + applied + ' 个无数据信号的评分' : '：报告见下方，评分仍以实时数据规则为准') + '。';
        showToast('AI 研判完成', 'success');
      } catch (e) {
        quantMsg.value = 'AI 研判失败：' + (e && e.message ? e.message : e);
      } finally {
        quantAiBusy.value = false;
      }
    }
    /** 共振候选板块（只读，给 UI 展示）。
     *  资金口径：免费源无板块主力净流入，用「涨幅>0」（资金进攻方向代理）判定；
     *  新浪板块无主力数据时 mainNetInYi 为 null，回落到 changePct。 */
    function quantFundOk(b) {
      return b.mainNetInYi != null ? b.mainNetInYi > 0 : (b.changePct || 0) > 0;
    }
    const quantResonanceBoards = computed(() => {
      const qd = quantData.post;
      if (!qd || !qd.boards || !qd.boards.length) return [];
      const mkt = qd.market;
      const emotionGood = !!(mkt && mkt.ratioUp != null && mkt.ratioUp >= 50);
      const vac = isVacuumMonth(new Date());
      return qd.boards
        .filter(b => quantFundOk(b) && (b.amountYi || 0) >= 80)
        .map(b => ({ name: b.name, amountYi: b.amountYi, mainNetInYi: b.mainNetInYi, changePct: b.changePct, node: b.node, resonance: (emotionGood ? 1 : 0) + (vac ? 1 : 0) + 1 }))
        .sort((a, b) => (b.resonance - a.resonance) || ((b.amountYi || 0) - (a.amountYi || 0)));
    });
    /** 一键搜索：情绪+资金+业绩齐共振板块 → 新浪成分股 → 新建「量化共振选股」板块并打开 */
    async function quantSearchResonance() {
      if (quantSearching.value) return;
      quantSearching.value = true;
      quantMsg.value = '正在计算「情绪+资金+业绩」共振板块，并拉取成分股…';
      try {
        const qd = quantData.post || await StockAPI.quantData('post', { proxyUrl: proxyUrl.value, boardCache: D.quantBoardCache || null });
        if (!qd.boards || !qd.boards.length) {
          quantMsg.value = '未取到板块名单（需在设置里配置代理后点一次「计算数据」，或稍后重试），无法共振选股。';
          return;
        }
        const mkt = qd.market;
        const emotionGood = !!(mkt && mkt.ratioUp != null && mkt.ratioUp >= 50);
        const vac = isVacuumMonth(new Date());
        const cand = qd.boards
          .filter(b => quantFundOk(b) && (b.amountYi || 0) >= 80)
          .map(b => ({ ...b, resonance: (emotionGood ? 1 : 0) + (vac ? 1 : 0) + 1 }))
          .sort((a, b) => (b.resonance - a.resonance) || ((b.amountYi || 0) - (a.amountYi || 0)));
        const top = cand.slice(0, 8);
        if (!top.length) {
          quantMsg.value = '当前未找到满足「情绪+资金+业绩齐共振」的板块（资金面或情绪面不达标）。';
          return;
        }
        const seen = new Set();
        const all = [];
        for (const b of top) {
          try {
            const list = await StockAPI.quantBoardStocks(b.node);
            const sorted = (list || []).slice().sort((x, y) => ((y.changePercent || 0) - (x.changePercent || 0))).slice(0, 20);
            for (const s of sorted) {
              const c = StockAPI.pureCode(s.code);
              if (!c || seen.has(c)) continue;
              seen.add(c);
              all.push({ code: c, name: s.name || '', board: b.name, chg: s.changePercent });
            }
          } catch (e) { /* 跳过该板块 */ }
        }
        if (!all.length) {
          quantMsg.value = '已选出 ' + top.length + ' 个共振板块，但成分股获取失败（接口受限，可稍后重试）。';
          return;
        }
        const sector = {
          name: '量化共振选股',
          bk: 'QUANTRES_' + Date.now(),
          type: '量化共振',
          date: Store.today(),
          stocks: all.map(s => ({ code: s.code, name: s.name, board: s.board }))
        };
        Store.addSectorPool(sector);
        recomputePoolAvg(sector);
        Store.saveNow();   // 共振选股是异步多步流程，立即落盘防抖动窗口丢失
        quantMsg.value = '已选出 ' + top.length + ' 个共振板块（情绪' + (emotionGood ? '✓' : '✗') +
          ' + 资金✓ + 业绩' + (vac ? '✓真空期' : '✗财报窗') + '），' + all.length + ' 只成分股已生成「量化共振选股」板块。';
        showToast('量化共振选股：' + all.length + ' 只 · ' + top.length + ' 个板块', 'success');
        goPage('sector');
        openSectorDetail(sector);
      } catch (e) {
        quantMsg.value = '共振选股失败：' + (e && e.message ? e.message : e);
      } finally {
        quantSearching.value = false;
      }
    }

    return {
      // 全局
      D, currentPage, tabs, goPage,
      toast, showToast,
      // 数据刷新总开关（顶部「暂停」按钮）
      dataPaused, autoRefreshPaused, toggleDataPause,
      allCategories, fmt, fmtPct, fmtSigned, fmtDateCN, numClass, pctClass, parseStocks, stocksText, pureCode,
      fmtYi, sRatio,
      showSettings, showPrefs, settingsText, proxyUrl, accelBase, prefsDirty, saveSettings, clearAllData, dataStats,
      aiEndpoint, aiKey, aiModel, aiProxy, aiConfigured, aiGenerating, callOpenAICompat, generateNewsInterpretation,
      AI_PRESETS, applyAiPreset, aiTesting, aiTestResult, aiTestConnection,
      aiCloudPref, saveAiCloudPref, fillAiFromCloudPref,
      exportData, importData,
      // 云端同步
      cloud, cloudModal, openCloudModal, cloudLogin, syncToCloud, syncFromCloud, loadCloudData, cloudLogout, toggleAutoSync,
      // 页面1
      newsFilter, selectedNewsIds, sortedNews, filteredNews,
      newsWinStart, newsWinEnd, newsWinText, applyNewsWin, resetNewsWin,
      doubaoSearch,
      aiAnalysisKeyword, aiAnalysisRows, aiAnalyzing, aiAnalysisError, runNewsAiAnalysis,
      financePush, toggleFinanceLock,
      financePushNews, onFinanceStockSearch, addFinanceStock, removeFinanceStock, pushFinanceNews,
      sortKey, sortDir, sortBy, sortIcon,
      allNewsSelected, toggleSelectAll, invertSelection, selectAllNews, clearSelection, deleteSelectedNews,
      newsModal, openAddNews, editNews, saveNews, deleteNews,
      onStockSearchInput, addStock, removeStock, closeStockSuggestions,
      fillPriceForNews, refreshAllPrices, priceLoading,
      importModal, openImportDialog, previewImportCount, doPasteImport, doScrapeImport,
      // 页面2
      pools: D.stockPools, sortedPools, poolLoading,
      poolModal, openAddPool, openEditPool, savePool, deletePool, pickDailyStocks,
      poolDetail, openPoolDetail, startEditPoolName, savePoolName, refreshPoolPrices, refreshPoolDetail,
      addPoolStocks, removePoolStock, sortedPoolDetailStocks, sortPoolDetailBy, poolSortIcon,
      poolDetailStocksView, poolDetailNoteCount, clearPoolNoteQuery,
      // batch41：各子版块一键置顶 + 通用股票备注（所有表格均可编辑，按代码跨表共享）
      togglePoolPin, stockNoteOf, setStockNote,
      // 页面2.5：选股
      sectorSearch, sectorResults, sectorSearching, sectorLoading,
      sectorLoadError, sectorLoadingAll, reloadSectors, loadAllSectors, refreshSectorData,
      // 同类股票（同主营业务/产品的 A 股公司）
      similar, runSimilarBusiness, applySimilarOptions,
      similarNewOption, addSimilarOption, removeSimilarOption, setSimilarOptionValue,
      sectorDetail, sortedSectorPools, searchSector, addSectorFromSearch,
      sectorSubKeyword, searchSubSectors, clearSubSectorSearch, filteredSectorPools,
      // 板块卡片拖动排序 + 一键刷新（仅日涨跌）
      poolDragId, poolDropId, onPoolDragStart, onPoolDragOver, onPoolDrop, onPoolDragEnd,
      openPoolCard, resetPoolOrder, sectorPoolsRefreshing, refreshSectorPoolsDailyChange,
      // 个股搜索添加（板块详情 / 热门明细 / 筛选板块三处共用）
      quickAdd, quickAddSearch, quickAddBlur, quickAddPick, quickAddSubmit,
    sectorResultsMain, sectorResultsSub, sectorResultsIdx,
      sectorPick, sectorPickCount, toggleSelectAllSector, confirmSectorPick,
      visibleSectorPickStocks, sectorPickFiltered, computeSectorPickRelevance, pickChg, sectorPickEmptyHint,
      sectorPickIndustries, sectorPickIndustryLoaded, loadSectorPickIndustries,
      sortedSectorPickStocks, toggleSectorPickSort, sectorPickSortIcon, sectorPickIndustryOpen,
      sectorSel, sectorSelCount, sectorSelIntersecting, sectorSelError,
      addSubSector, removeSubSector, clearSectorSel, startIntersectFilter, openSectorSelPick,
      loadSectorStocks, refreshSectorDetail, openSectorDetail, startEditSectorName,
      saveSectorName, deleteSectorPool, removeSectorStock, copyPoolStocks,
      sortedSectorDetailStocks, sortSectorDetailBy, sectorSortIcon,
      sectorFilter, sectorDetailIndustries, filteredSectorDetailStocks,
      resetSectorFilter, toggleSectorFilterLock, sectorIndustryOpen,
      computeSectorDetailRelevance,
      sectorFilterOpen, sectorInfoOpen, favInfoOpen, filterInfoOpen, poolInfoOpen, sectorUsageOpen,
      // AI 语义选股（含结果 增删改）
      semantic, semanticSearch, saveSemanticAsPool,
      recomputeSemanticStocks, onConceptChanged, onBoardChanged,
      editingConceptIdx, conceptDraft, newConceptText, startEditConcept, commitEditConcept, cancelEditConcept, removeConcept, addConcept,
      editingBoardIdx, boardDraft, boardAddKw, boardAddMatches, boardAdding, startEditBoard, commitEditBoard, cancelEditBoard, removeBoard, searchBoardForAdd, addBoard, matchKindLabel,
      editingStockCode, stockNameDraft, stockRoleDraft, stockConceptsDraft, stockAddCode, stockAdding, startEditStock, commitEditStock, cancelEditStock, removeStock, addStockByCode,
      // batch60：恢复按钮 + 回顶按钮
      resetSectorPanel, showBackTop, scrollToTop,
      // 反推业务
      reverse, reverseSorted, reverseSort, setReverseSort, reverseBusiness, reverseSortIcon,
      // 页面3
      hotDate, hotLoading, hotBoards, hotStocks, newListedStocks, preMarketBoards, amplitudeBoards, conceptFreq,
      // 20261109g：舆情洞察面板（板块成分股上方）
      sentiOpen, sentiStatsOpen, sentiLoading, sentiError, sentiAt, runSentimentInsight,
      sentiTopics, sentiMood, sentiNewsOfDay, sentiOverview, sentiThemes, sentiBullish, sentiBearish, sentiProfile, sentiBoard,
      // 20261108d：连板股票「10日内 / 连板」Tab 切换
      lianbanTab, setLianbanTab, lianbanStocks,
      hotBoardActive, hotBoardLoading, hotDetailIsStock, openHotBoard, openHotStock, clearHotBoard,
      hotExclude, askHotExclude, cancelHotExclude, confirmHotExclude,
      hotFilterStocks,
      tailBuyList, tailBuyLoading, tailBuyTotal, tailBuyNote, runTailBuyFilter,
      // batch25：选股页「尾盘选股法」（作用于当前概念选股板块详情）
      sectorTailBuyList, sectorTailBuyLoading, sectorTailBuyTotal, sectorTailBuyNote,
      runTailBuyForSector, clearSectorTailBuy,
      allAFilter, askAllAFilter, cancelAllAFilter, confirmAllAFilter,
      // batch26：尾盘买入法面板「筛选板块」下拉
      tailPoolPick, onTailPoolChange,
      // batch24：命中标红（筛选板块表里把尾盘买入法命中的行标红）
      tailBuyHit, isTailBuyHit, clearTailBuyHits,
      hotSearchCode, hotSearchName, clearHotSearch,
      dailyStockRefreshing, refreshDailyStockRows, saveDailyAsSectorBoard,
      sortedHotStocks, hotSort, sortHotBy, hotSortIcon, removeHotStock,
      // batch55：每日快讯子类 → 成分股（新闻追踪页当日股票明细，独立于热门板块点击）+ 序/增/数 排序
      dailyStockRows, briefCatStocks, briefCatActive, briefCatLoading, briefCatIsFallback,
      openBriefCat, clearBriefCat, briefCatSort, sortByBriefField, prevBriefLoading,
      briefFilter, briefFilterConcepts, openBriefFilter, cancelBriefFilter, confirmBriefFilter,
      // batch-new：连涨/连跌(天) 与 新闻连升/连降(闻)
      refreshStreaks, streakBusy, newsStreakBusy,
      // 子类标注「颜色 / 备注」（仅新闻追踪页·概念归类/行业归类行最右侧）
      setCatColor, setCatNote, catColorPopKey, catPresetColors, toggleCatColorPop, pickPreset, clearCatColor,
      fetchLiveBriefsForWindow, resetLiveFetch, resetThsLiveFetch, resetEmLiveFetch, liveFetchInfo,
      loadHotData, fetchHotBoards, refreshHotStocks,
      refreshAmplitudeBoards, ampLoading, hotPanelsHidden, financePushHidden,
      // batch23（请求F）：六个子版块独立刷新按钮
      refreshHotBoardsOnly, hotBoardsLoading, refreshNewListedStocks, newListedLoading,
      refreshHotStocksOnly, hotStocksLoading, refreshPreMarketBoards, preMarketLoading,
      // 20261006h：三平台热度股票排行榜（同花顺 / 东方财富 / 豆包搜索）
      thsHotStocks, thsHotLoading, refreshThsHotOnly,
      emHotStocks, emHotLoading, refreshEmHotOnly,
      hotRankTab, setHotRankTab,
      inflRegion, inflEvents, inflLoading, inflError, inflDate, inflSortBy, setInflRegion, setInflSort, sortLabel, refreshInfluence, regionLabel, fmtAffected, impactScopeLabel,
      // 20261128b/c：地域判定与「重要程度」计算纯函数，暴露供验证/排查（只读、无副作用）
      inflAutoRegionOf, inflStrictRegionOf, computeChinaImpact, computeImpactDays, computeImpactDaysDetailed, inflImportanceScopeOf,
      // 20261202c：影响对象 + 长周期影响天数（本地量化 + 大模型精修）
      computeImpactTargetDetailed, computeImpactTarget, impactTargetInfoOf, inferOneImpactTarget, scheduleInferImpactTargets, inflAiVersion,
      inflSubjectTags, inflApplySubject, inflWithBullBear,
      // 20261109i：影响力事件只统计距今 10 日内（含今天），窗口标签用于面板展示
      INFL_WINDOW_DAYS, inflWindowLabel, inflWindowDays,
      // 20261110c：新闻范围（近 N 日）——两个面板各自独立，互不影响
      NEWS_RANGE_OPTIONS, inflRangeDays, futureRangeDays, inflRangeLabel, futureRangeLabel, setInflRangeDays, setFutureRangeDays,
      // 20261108b：口径说明一键隐藏/显示
      inflInfoHidden, toggleInflInfo,
      // 20261108j：未来事件（突发 + 未来，独立于影响力事件）
      futureRegion, futureEvents, futureLoading, futureError, futureDate, futureLastRefresh, futureSortBy, futureAutoRefresh, futureRefreshMs,
      futureRegionLabel, daysFromToday, setFutureRegion, refreshFuture, futureSortLabel, setFutureSort, setFutureAutoRefresh, setFutureRefreshMs, surgeClass, shockClass, computeShock,
      shockTopicKey, buildShockBreakingEvents, shockHotBoardCount,
      futureScope, futureScopeLabel, futureScopeCounts, setFutureScope, futureIsOngoing,
      // 20261125b：突发「进行中·会生变·突变」判定
      breakingIsOngoing, breakingOngoingBadge,
      thsSectors, thsSectorsLoading, thsSectorsError, refreshThsSectorsOnly, thsSectorTab, setThsSectorTab,
      doubaoKeyInput, doubaoKeyFormShow, doubaoGuideShow, doubaoKeyActive,
      toggleDoubaoKeyForm, saveDoubaoKey, clearDoubaoKey, openDoubaoGuide,
      // 全球信息页：火热话题 + 格隆汇每日快讯
      hotTopicsSources, hotTopicsMerged, hotTopicsLoading, hotTopicsUpdated, refreshHotTopics,
      dailyWinStart, dailyWinEnd, dailyWinText, refreshDailyTopics, resetDailyWin, fetchDailyLiveForWindow,
      htDiag, htUseLatestData,
      briefDates, briefDate, briefItems, briefKeyword, briefLoading, briefError, briefUi, briefPaused,
      briefFiltered, briefSearching, briefStatsList, briefBase, briefSenti, sentiClass, srcSenti,
      briefThemeStats, briefConceptStats, briefIndustryStats,
      // 20261111e：AI 情绪判断（批量 + 缓存 + 多数主导红绿）
      aiSentiVersion, aiSentiBusy, aiSentiDone, aiSentiTotal, aiSentiError,
      aiSentiConfigured: aiConfigured, runAiSentimentBatch, rerunAiSentiment, clearAiSentimentCache,
      // 20261112d：概念级 AI 判定状态（让「大模型到底跑没跑」可见）
      aiConceptVersion, aiConceptBusy, aiConceptDone, aiConceptTotal, aiConceptDiff, aiConceptError,
      runAiConceptSentiment, clearAiConceptCache,
      sentimentMode, setSentimentMode,
      briefSourceName, briefSourceInput, briefSourceCustom, briefSourcePresets,
      onBriefSourcePick, commitBriefSource,
      briefDimMode, briefDimModes, setBriefDim, briefDimLabel, briefDimCount,
      briefWindow, briefWindowItems, refreshBriefCloseWindow, clearBriefWindow,
      // batch16：可编辑统计时间窗口（15:00 换日，三板块统一）
      briefWinStart, briefWinEnd, briefWinText, resetBriefWin,
      // 20261110a：今天 / 昨天 / 前天 快捷窗口
      // 20261111i：红框（火热话题）独立入口 + 高亮 + 时间框反馈动画
      briefWinDay, setBriefWinDay, onBriefWinManualEdit,
      htWinDay, setHtWinDay, onHtWinManualEdit, dayPresetFlash,
      // 20261125b：「上/下」盘中时段快捷窗口（左右独立）
      briefSession, htSession, setBriefSession, setHtSession,
      // batch73：「上次」对比周期（「昨」排名窗口）状态
      briefPrevWinStart, briefPrevWinEnd, lastBriefLoading, loadLastBriefStats,
      onBriefDateChange, toggleBriefCat, moreBriefNews, hlBrief, autoLoadBriefs, loadBriefsNow,
      // 20261201a：新闻收藏（每日快讯 ⇄ 收藏 Tab）
      briefMainTab, setBriefMainTab, newsFavs, newsFavGroups, isNewsFav, toggleNewsFav,
      // 20261201b：影响力事件 / 未来事件每条新闻收藏（复用同一收藏板块）
      isEventNewsFav, toggleEventNewsFav,
      nfDayKHtml, nfFollowHtml, nfContentHtml, newsFavRefresh, nfLoading,
      nfFormOpen, nfFormId, nfForm, openNewsFavForm, saveNewsFavForm, delNewsFav,
      htTab, htMode, htLiveNote, hotTopicDate, hotTopicDateHasData, htCatFilter, htCategories, htRangeOptions, localSnapshotDates,
      htDailyLimit, htDailyMax,
      analysisRange, analysisLoading, analysisResult, filteredHotSources,
      siteStatsDim, siteCatDimOptions, siteStatModal, openSiteStatNews, closeSiteStatNews, recomputeSiteStats, scDimName, scDimColor,
      // batch16：统计分析的统计时间窗口（15:00 换日，与快讯板块同口径）
      analysisWinStart, analysisWinEnd, analysisWinText, resetAnalysisWin,
      catColor, catLabel, htSourceColor, htSourceName, ratioClass, setHtMode, onHotTopicDateChange, runAnalysis,
      themeEventModal, openThemeTopicModal, closeThemeTopicModal,
      // 筛选板块
      filterPanel, openFilterPanel, resetFilter, applyFilterPool, toggleFilterLock,
      filteredFilterStocks, sortedFilterStocks, sortFilterBy, filterSortIcon,
      positiveCount, POSITIVE_KEYS,
      mainBusinessText, mainBizKcfRatio, stockConcepts, contractLiabCell,
      // 统一股票表（四表共用列定义与单元格渲染）
      getColumns, cellHtml, cellClass, isNumCol, onStockSort, stockSortIcon, onTableClick, onTableChange, STOCK_COLUMNS,
      filterIndustries, filterIndustryOpen,
      filterRefreshing, refreshFilterStocks, saveFilterStocksToBoard, filterFilterOpen, favPanelOpen,
      sortedSectorPools, sortedPools,
      // 通用：收藏
      favorites, sortedFavorites, isFav, toggleFavorite, removeFavorite,
      updateFavNote, favDays,
      favAddCode, favAddName, favAdding, addFavoriteManual,
      favRefreshing, refreshFavorites,
      // 用户持仓
      myHoldings, sortedHoldings, holdingSummary, holdingModal, openAddHolding, editHolding,
      saveHolding, deleteHoldingRow, refreshHoldingPrices, holdingRefreshing,
      // 20261117e：用户页「合肥模式」——每交易日盘前预测报告（大模型生成）
      hfeiPanelOpen, hfeiToggle, hfeiLoading, hfeiStep, hfeiError, hfeiReport,
      hfeiWinStart, hfeiWinEnd, hfeiWinDay, hfeiWinText, hfeiSetWinDay, hfeiResetWin,
      hfeiTargetPreview,
      hfeiHistShow, hfeiHistList, hfeiPickHistory, hfeiDeleteReport,
      generateHefeiReport, hfeiTargetTradingDay,
      // 20261117g：行情三列（今日涨幅/新闻日期/距今涨幅）+ 收盘复盘 + 预测逻辑迭代
      hfeiQuoting, hfeiRefreshCurrent, hfeiChgLabel, hfeiPickGroups,
      hfeiReview, hfeiReviewing, hfeiReviewStep, hfeiCanReview, hfeiRunReview, hfeiReviewCount,
      hfeiIterating, hfeiIterateStep, hfeiIterate, hfeiStratRef, hfeiStratShow, hfeiStrategy, hfeiWeightRows,
      // 20261125b：今日收盘复盘 → 反推逻辑 → 迭代新表 → 每日自动
      hfeiTodayReview, hfeiTodayReviewing, hfeiTodayStep, hfeiRunTodayReview, hfeiReviewDay,
      hfeiIterReports, hfeiIterActive, hfeiIteratingTable, hfeiIterTableStep,
      hfeiGenerateIterTable, hfeiFullIterate, hfeiLoadIterOf, hfeiIterPickGroups, hfeiIterChain,
      hfeiIterSettingsRef, hfeiToggleAutoIter, hfeiDailyHist, hfeiDailyHistShow,
      // 交易逻辑记录表
      tradeLogicOpen, tradeLogicForm, tradeLogicInputs, tradeLogicRows,
      // 量化板块（选股页右侧）：盘后 / 量化模式 / 产业投资
      QUANT, quantTab, quantDate, quantForm, quantOrderOpen, quantSignalOpen, quantEditingId,
      currentQuant, quantTotalOf, quantLevelOf, quantHistory, quantTrend,
      // 20261118d：量化模式——研判记录表
      qmCols, qmGroups, qmSetCell, qmSetDate, qmAddRow, qmDelRow, qmAddGroup, qmDelGroup, qmAddCol, qmDelCol, qmReset,
      saveQuantScore, editQuantScore, cancelQuantEdit, deleteQuantScore,
      // 20261117f：产业投资——上市公司工厂/产能投放进度跟踪（原「盘中板块」位置）
      IND_NATURE_OPTS, IND_IND_OPTS, IND_STAGE_OPTS,
      indQ, indInd, indNature, indMonth, indKeyOnly, indMonths, indMonthYears, indGroups, indStats,
      indYear, indMon, indProv, indNode, indPlace, indRange, indYearOpts, indMonOpts, indProvOpts,
      indClearMonth, indPickMonth,
      indDays, indDayText, indPct, indNatCls, indStageCls, indConfCls,
      indIsProdNode, indWarnLevel, indWarnText, indWarnBoards, indWarn100Count,
      // 20261120k：投产前股价启动天数量化回测
      indPrOpen, indPrBusy, indPrErr, indPrRows, indPrStats, indPrInds, indPrDoneAt, indPrOnlyHit,
      indPrRun, indPrToggle, indPrForecast, indPrWindow, indPrStatus, indPrAnalyze,
      indDockBar, indDockInnerW, onIndDockScroll, onIndTableScroll, indRecalcDock,
      // 20261129a：产业投资表周K线图列（模板 v-html 使用）
      indWkHtml, indWkCode, indWkSchedule,
      openIndStock,  // 20261130a：点击产业投资表的股票 → 「板块成分」页展示该股详尽信息
      indNewsHtml, indNewsRefresh,  // 20261130b：产业投资表「最新消息」列
      indForm, openIndForm, closeIndForm, saveIndRow, delIndRow, resetIndSeed, indExportCsv,
      indSearching, indSearchErr, indSearchResults, indSearchPicked, indSearchQuery,
      indNetSearch, indAddSearchResults, indAddOne, indVerifyCandidate,
      // 20261117j/k：右侧「各省发改委投资大项目清单」（k：省→市→项目三级）
      FGW_CATEGORY_OPTS, FGW_YEAR_OPTS, FGW_LEADER_OPTS, FGW_VIEW_OPTS, fgwView, fgwNode, fgwDays, fgwDayRange, fgwCompanies, fgwAmtText, fgwList, fgwProvs, fgwcitiesOfProv, fgwFiltered, fgwTree, fgwExpanded,
      fgwQ, fgwProv, fgwCategory, fgwYear, fgwLeader, fgwToggle, fgwGroupToggle, fgwExpandAll, fgwToInd, fgwResetSeed, fgwVerify,
      fgwForm, openFgwForm, closeFgwForm, saveFgwRow, delFgwRow,
      // 20261120i：右侧「各省代号项目」（公开代号专项工程，按省整理）
      DHP_FIELD_OPTS, dhpQ, dhpField, dhpExpanded, dhpProvs, dhpTree, dhpCount, dhpToggle, dhpExpandAll, dhpVerify,
      // 量化板块：数据端口 / 自动打分 / 共振选股
      quantData, quantFetchedAt, quantFetching, quantSearching, quantMsg, quantAiReport, quantAiBusy, quantAiDrafts,
      quantAiPredictionsView, saveAiPrediction, deleteAiPrediction, openAiConceptInSector, fmtTime,
      quantAiTableView, deleteAiTableRecord,
      isVacuumMonth, quantMetricSpec, quantMetricVal, quantMetricScore, quantRowInfo, quantOrderHint,
      fetchQuantData, decideQuant, callQuantAI, quantResonanceBoards, quantSearchResonance,
      quantPredict, quantPredResult, quantPredicting, quantPredHistory, deleteQuantPrediction,
      tradeLogicSortDir, tradeLogicSortIcon, toggleTradeLogicSort,
      openTradeLogicPanel, resetTradeLogicForm, editTradeLogicRow, saveTradeLogic, deleteTradeLogicRow,
      addTradeLogicChip, removeTradeLogicChip,
      onHoldingStockSearch, pickHoldingStock, fetchEntryPrice,
      holdingSortKey, holdingSortDir, sortHoldingBy, holdingSortIcon,
      holdingDays, holdingCost, holdingMarketValue, holdingChangePct, holdingProfit, holdingProfitPct,
      // 会员服务 / 扫码支付开通（batch84 + batch-A）
      membershipModal, openMembershipService, genPayQr, syncMembership,
      selectPlan, backToPlans, claimsOfPlan, planLabel,
      openPaymentClaim, closePaymentClaim, submitPaymentClaim
      ,
      // 用户须知
      userNoticeModal, openUserNotice
      ,
      // 本地数据管理
      localDataModal, localDataRows, localDataUsageText, localDataKeyText,
      openLocalData, previewLocalData, closeLocalDataPreview,
      askDeleteLocalData, cancelDeleteLocalData, doDeleteLocalData,
      askClearLocalBusinessData, doClearLocalBusinessData
      ,
      // 登录账号与权限
      authUser, authInitial, authExpiryText, can, fmtDateTime, fmtDateNum, doLogout, userMenuOpen,
      otherAccounts, openUserMenu, switchAccount, addAccount,
      userModal, userList, openUserManage, recoverUsersByAdmin, addUserByAdmin, changeUserRole,
      umTab, umAuth,
      toggleUserDisabled, removeUserByAdmin,
      resetPw, openResetPassword, cancelResetPassword, genResetPassword, submitResetPassword,
      setUserRegisterDate, setUserQuota, isExpiredDate,
      trialDayOptions, grantUserTrial, revokeUserTrial, grantUserTrialByName, trialGrantName,
      exportUsersTable, importUsersTable,
      pwModal, openChangePassword, submitChangePassword,
      // 登录档案与注册审核
      fmtDuration, badgeClass, memberStatusText, passwordText, revealedPw, expandedUser,
      approveUserByAdmin, rejectUserByAdmin, importRequestCode,
      // 跨设备免码登录（GitHub 注册表）
      authAdminToken, adminResetKey, remotePending, remotePendingLoading,
      loadRemotePending, approveRemoteByAdmin, rejectRemoteByAdmin, syncAllToRegistryByAdmin,
      // batch-A：会员后台（个人码方案）
      memberClaims, memberManual, loadMemberClaims, refreshMemberClaims, grantMemberClaim, rejectMemberClaim, rejectConfirmId, grantMemberManual, trialUsersList, registeredNoMemberList, reviewClaims, umSearch, umSearchMatch,
      planAmount, planMonthsNum, planName, planMonthText, planOfUser, claimFields, trialFields, adminClassify,
      // 20261106b：临近到期统计 / 可点击统计定位账号 / 到期提醒
      umStatFilter, setStatFilter, clearStatFilter, umStatFilteredList, statFilterLabel, expiringSoonList,
      memberDaysLeft, isMemberExpiring, isTrialExpiring, checkExpiryReminder,
      paidPlanOf, paidDateText, planCategoryText, quotaInputVal,
      authCatItems, isAccountShown, approvedZoneList, refreshApprovedZone, refreshPendingRegistrations, refreshingPending,
      // 20261016j：审核通过区「💾 保存」（改动上传云端后端）
      savingApproved, dirtyAccountList, isAccountDirty, saveApprovedZoneChanges,
      showApproveCode, toggleRevealPassword, revealPendingPassword,
      copyPassword, toggleLoginLog,
      // batch16：准入码面板（管理员把授权转达给用户）
      approveCodeModal, copyApproveCode,
      // 注册申请站内提醒
      pendingCount, pendingNewCount, adminAlert, dismissAdminAlert, goReviewPending
    };
  }
});

app.mount('#app');

/* ---------- 禁用浏览器「已保存账号/密码」自动填充下拉（20261011o）----------
 * 用户反馈：同一设备浏览器保存过多个账号后，在收藏板块股票名称输入框、云端同步
 * GitHub Token 输入框点击时会弹出已保存的账号/密码候选列表——若普通用户共用该设备，
 * 会看到管理员的其它账号密码，非常危险。
 * 原理：浏览器密码管理器会对「没有 autocomplete 声明」的输入框做用户名/密码启发式识别并弹候选。
 * 处理（仅作用于应用主界面 #app 内的输入框）：
 *   · type=password 的非登录输入框（GitHub Token / API Key / 改密码等）→ autocomplete="new-password"
 *     （官方语义：这不是登录框，禁止回填已保存的账号密码，下拉不再出现）；
 *   · 普通文本/其它输入框 → autocomplete="off"，杜绝被识别为用户名框；
 *   · 附带 1Password（data-1p-ignore）/ LastPass（data-lpignore）/ Bitwarden（data-bwignore）忽略标记。
 * 登录门（#auth-gate）的登录/注册表单不在此范围，浏览器保存密码登录的体验完全不受影响。 */
function hardenAutofill() {
  const scope = document.getElementById('app');
  if (!scope) return;
  const fields = scope.querySelectorAll('input, textarea');
  for (let i = 0; i < fields.length; i++) {
    const el = fields[i];
    const type = String(el.getAttribute('type') || '').toLowerCase();
    if (type === 'password') {
      if (el.getAttribute('autocomplete') !== 'new-password') el.setAttribute('autocomplete', 'new-password');
    } else if (!el.getAttribute('autocomplete')) {
      el.setAttribute('autocomplete', 'off');
    }
    if (!el.hasAttribute('data-1p-ignore')) el.setAttribute('data-1p-ignore', '');
    if (!el.hasAttribute('data-lpignore')) el.setAttribute('data-lpignore', 'true');
    if (!el.hasAttribute('data-bwignore')) el.setAttribute('data-bwignore', '');
  }
}
// Vue 全程动态渲染：挂载后先处理一遍当前 DOM，再用 MutationObserver 兜底后续新增/重建的输入框。
// 设置 attribute 不会触发 childList 观察器，无死循环；用微任务合并同一帧的批量渲染，避免反复全表扫描。
let _afPending = false;
const _afObserver = new MutationObserver(() => {
  if (_afPending) return;
  _afPending = true;
  Promise.resolve().then(() => { _afPending = false; hardenAutofill(); });
});
_afObserver.observe(document.getElementById('app'), { childList: true, subtree: true });
hardenAutofill();
