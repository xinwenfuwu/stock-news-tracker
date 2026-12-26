/* ============================================================
 * auth-boot.js — 登录关卡与启动引导（浏览器专用）
 *
 * 职责：
 *   1) 启动时先判登录态：有效 → 动态注入业务脚本并放行；无效 → 停在登录界面
 *   2) 未登录时业务脚本（store / stock-api / app…）根本不会被加载，
 *      数据不会进入内存，比「只用一个遮罩挡住 UI」更干净
 *   3) 首次使用引导创建管理员账号；日常使用提供「自助注册 + 审核」入口
 *
 * 关于注册审核（纯静态站的能力边界）：
 *   账号表存在各自浏览器的 localStorage 里，没有共享服务端。
 *   · 同一台设备：注册后立即出现在管理员的「用户管理 → 待审核」，点通过即可登录。
 *   · 不同设备：注册者把生成的「申请码」发给管理员 → 管理员粘贴导入并审核
 *     → 把系统生成的「准入码」发回 → 注册者粘贴后即可用自己的密码登录。
 *
 *   ⚠️ 因为「不同设备」时数据不会自己跑到管理员那边，注册完成页特意做了两件事：
 *   1) 「📨 复制申请信息，发给管理员」——复制出的是一段**人话消息 + 申请码 + 导入链接**，
 *      注册者直接粘到微信/QQ 发给管理员即可；
 *   2) 导入链接形如 `#admin-import?req=<申请码>`，管理员点开会被自动识别，
 *      登录后自动打开「用户管理」并把申请码填好，只需再点一下「导入申请」。
 *   本文件负责生成消息与捕获该链接（captureImportLink / takePendingImport）。
 *
 * 之所以「放行后才加载」，是因为纯静态站点没有服务端可以做重定向，
 * 用运行时按需注入脚本是最接近「未授权就拿不到」的做法。
 * ============================================================ */
(function (global) {
  'use strict';

  // 与 index.html 中静态资源版本号保持一致，避免升级后命中旧缓存
  var ASSET_V = '20261226c';

  // 管理员点开「注册申请导入链接」后，申请码暂存在这里，等业务层（app.js）就绪后取走
  var IMPORT_KEY = 'snt-pending-import-v1';

  // 多账号会话表键（与 auth.js 保持一致）
  var SESSIONS_KEY = 'snt-auth-sessions-v1';
  var SHOW_GATE_KEY = 'snt-show-gate-v1';

  // 业务脚本装载顺序（Vue 已在 <head> 静态加载，不在此列）
  var APP_SCRIPTS = [
    'js/store.js',
    'js/cloud-sync.js',
    'js/stock-api.js',
    'js/hot-topics.js',
    'js/fgw-detail.js',
    'js/app.js'
  ];

  function $(sel) { return document.querySelector(sel); }

  var elGate, elSub, elMsg, elLoading, elLoadingText, elRetry;
  var elLoginForm, elRegisterForm, elRegDone, elCodePanel;
  var elRegCode, elCodeInput, elStrength;
  // 会员服务（开通/续费）面板（20261016f）
  var elRenew, elRenewPlans, elRenewQr, elRenewWx, elRenewAli, elRenewUser, elRenewAmount, elRenewMsg;
  var busy = false;
  // 最近一次注册成功的信息，供「📨 复制申请信息」按钮使用
  var lastReg = { username: '', code: '' };

  /* ---------------- 界面状态 ---------------- */

  function showMsg(text, type) {
    if (!elMsg) return;
    // 防御：错误可能传来对象/undefined，避免页面出现 [object Object] 这类“乱码”
    if (text && typeof text === 'object') text = text.error || text.message || JSON.stringify(text);
    if (typeof text !== 'string') text = (text == null ? '' : String(text));
    if (!text) { elMsg.hidden = true; elMsg.textContent = ''; elMsg.className = 'auth-msg'; return; }
    elMsg.hidden = false;
    elMsg.textContent = text;
    elMsg.className = 'auth-msg auth-msg-' + (type || 'info');
  }

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /** 带按钮的提示（内容由本文件常量拼装，用户名经 escHtml 转义） */
  function showMsgHtml(html, type) {
    if (!elMsg) return;
    if (!html) { showMsg(''); return; }
    elMsg.hidden = false;
    elMsg.innerHTML = html;
    elMsg.className = 'auth-msg auth-msg-' + (type || 'info');
  }

  /**
   * batch16：账号停在「待审核」时不能只丢一句「等待管理员审核」就完事。
   * 管理员那边的通过 / 授权只写在他自己设备上，纯静态站没有服务端同步，
   * 用户必须拿到「准入码」粘到本机才能登录 —— 这里把这条出路直接摆到他面前。
   */
  function showPendingGuide(username) {
    var html = ''
      + '<div class="auth-guide-title">⏳ 该账号还需要一步才能登录</div>'
      + '<div class="auth-guide-text">本系统没有服务端，管理员在他自己设备上「通过审核 / 开通试用」'
      + '<b>不会自动同步到这台设备</b>。请让管理员把一串「准入码」发给你，粘贴到本机后即可用原密码登录。</div>'
      + '<div class="auth-msg-actions">'
      + '<button type="button" class="auth-guide-btn" id="auth-guide-code">📋 我有准入码，去粘贴</button>'
      + '<button type="button" class="auth-guide-btn auth-guide-btn-ghost" id="auth-guide-resend">📨 复制我的申请码</button>'
      + '</div>';
    showMsgHtml(html, 'warn');
    var b1 = document.getElementById('auth-guide-code');
    if (b1) b1.addEventListener('click', function () { showMsg(''); showForm('code'); });
    var b2 = document.getElementById('auth-guide-resend');
    if (b2) b2.addEventListener('click', function () {
      var r = Auth.requestCodeFor(username);
      if (!r || !r.ok) { showMsg((r && r.error) || '取回申请码失败', 'error'); return; }
      copyText(buildRegMessage(r.username, r.requestCode), '申请信息已复制，发给管理员即可');
    });
  }

  /* ============ 会员服务（开通/续费）面板（20261016f） ============
   * 用户规范：「试用/会员到期后账号无法使用；重新支付会员，经管理员审核开通后使用」。
   * 会员一旦过期，账号被登录门禁拦在门外，主界面「会员服务」进不去 —— 这里在登录页
   * 提供同口径的自助通道：选套餐 → 扫码 → 填金额提交申请 → 管理员在
   * 「用户管理 → 审核区」核对并通过（与 app.js submitPaymentClaim 同一后端）。
   * 后端优先取用户设置的加速/代理地址；登录页阶段 Store 未加载，用注入的加速域名兜底。 */
  var RENEW_PLANS = [
    { key: '6m', label: '6 个月会员', amount: 1000, months: 6 },
    { key: '1y', label: '12 个月会员', amount: 2000, months: 12 },
    { key: '2y', label: '24 个月会员', amount: 4000, months: 24 }
  ];
  // 会员收款码：管理员提供的静态微信收款码（与站内「会员服务」弹窗一致），打开即见，无需后端下单。
  // 后端商户扫码（/pay/create）在未配置微信/支付宝商户号时返回 503，故此路径仅作为可选增强，
  // 默认以静态收款码保证「点击会员服务即出二维码」的体验。
  var RENEW_WX_QR = 'https://sichina.dpdns.org/acc/assets/wechat-pay-qr.jpg?v=20261226c';
  var renewPlan = '6m';

  function renewMsg(text, type) {
    if (!elRenewMsg) return;
    if (!text) { elRenewMsg.hidden = true; elRenewMsg.textContent = ''; elRenewMsg.className = 'auth-msg'; return; }
    elRenewMsg.hidden = false;
    elRenewMsg.textContent = text;
    elRenewMsg.className = 'auth-msg auth-msg-' + (type || 'info');
  }
  function renewPayBase() {
    var inj = (typeof window !== 'undefined' && window.__SNT_MEMBER_API__) ? String(window.__SNT_MEMBER_API__).trim().replace(/\/+$/, '') : '';
    if (inj) return inj;
    var acc = (typeof window !== 'undefined' && window.__SNT_ACCEL__) ? String(window.__SNT_ACCEL__).trim().replace(/\/+$/, '') : '';
    return acc || '';
  }
  function renewPlanOf(key) {
    for (var i = 0; i < RENEW_PLANS.length; i++) if (RENEW_PLANS[i].key === key) return RENEW_PLANS[i];
    return RENEW_PLANS[0];
  }
  /** 渲染套餐按钮（点选后立即生成收款码） */
  function renderRenewPlans() {
    if (!elRenewPlans) return;
    elRenewPlans.innerHTML = '';
    RENEW_PLANS.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'auth-renew-plan' + (p.key === renewPlan ? ' active' : '');
      b.innerHTML = '<span>' + p.label + '</span><b>¥' + p.amount + '</b>';
      b.addEventListener('click', function () {
        renewPlan = p.key;
        renderRenewPlans();
        // 静态微信收款码打开即见，选套餐仅用于标注金额与提示，不再依赖后端下单（避免未配置商户时 503 无码）
        if (elRenewQr) elRenewQr.hidden = false;
        if (elRenewWx && !elRenewWx.getAttribute('src')) elRenewWx.src = RENEW_WX_QR;
        renewMsg('请扫码支付「' + p.label + '（¥' + p.amount + '）」，支付成功后填写金额并点「我已支付」', 'info');
      });
      elRenewPlans.appendChild(b);
    });
  }
  /** 把支付串渲染为二维码 data URL（依赖全局 QRCode；失败返回空串） */
  function renewRenderQr(text) {
    return new Promise(function (resolve) {
      if (!text || typeof QRCode === 'undefined') { resolve(''); return; }
      var el = document.createElement('div');
      el.style.cssText = 'position:absolute;left:-99999px;top:-99999px;';
      document.body.appendChild(el);
      try {
        new QRCode(el, { text: String(text), width: 240, height: 240, correctLevel: QRCode.CorrectLevel.M });
        setTimeout(function () {
          var img = el.querySelector('img');
          var canvas = el.querySelector('canvas');
          var src = (img && img.src) || (canvas && canvas.toDataURL && canvas.toDataURL('image/png')) || '';
          if (el.parentNode) document.body.removeChild(el);
          resolve(src);
        }, 60);
      } catch (e) {
        if (el.parentNode) document.body.removeChild(el);
        resolve('');
      }
    });
  }
  /** 生成收款码（与主界面 createPayOrder 同一接口） */
  function renewCreateOrder() {
    var uname = elRenewUser ? String(elRenewUser.value || '').trim() : '';
    if (!uname) { renewMsg('请先填写用户名（你注册时用的）', 'error'); return; }
    var plan = renewPlanOf(renewPlan);
    var base = renewPayBase();
    if (!base) { renewMsg('未配置会员服务后端地址，请联系管理员开通', 'error'); return; }
    setBusy('正在生成收款码…');
    renewMsg('');
    fetch(base + '/pay/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ user: uname, plan: plan.key, months: plan.months })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error((j && j.error) || ('生成失败(HTTP ' + r.status + ')'));
        return j;
      });
    }).then(function (j) {
      return Promise.all([renewRenderQr(j.wxQr || ''), renewRenderQr(j.aliQr || '')]).then(function (arr) {
        if (elRenewWx) elRenewWx.src = arr[0] || (j.wxQr || '');
        if (elRenewAli) elRenewAli.src = arr[1] || (j.aliQr || '');
        // 仅在动态下单成功（拿到真实二维码）时才确保容器可见；失败绝不隐藏静态收款码
        if (elRenewQr && (arr[0] || arr[1])) elRenewQr.hidden = false;
        renewMsg('请扫码支付「' + plan.label + '（¥' + plan.amount + '）」，支付成功后填写金额并点「我已支付」', 'info');
      });
    }).catch(function (e) {
      renewMsg('生成收款码失败：' + (e && e.message ? e.message : e) + '（也可联系管理员直接开通）', 'error');
    }).then(function () { setBusy(''); });
  }
  /** 提交「我已支付」申请（与主界面 submitPaymentClaim 同一接口与字段） */
  function renewSubmitClaim() {
    var uname = elRenewUser ? String(elRenewUser.value || '').trim() : '';
    if (!uname) { renewMsg('请先填写用户名', 'error'); return; }
    var amt = elRenewAmount ? Number(String(elRenewAmount.value || '').trim()) : 0;
    if (!amt || amt <= 0) { renewMsg('请填写支付金额（必填）', 'error'); return; }
    var plan = renewPlanOf(renewPlan);
    var startTs = Date.now();
    var claim = {
      id: 'clm_' + startTs + '_' + Math.random().toString(36).slice(2, 8),
      user: uname,
      plan: plan.key,
      ts: startTs,
      amount: amt,
      fee: plan.amount,
      startTs: startTs,
      endTs: startTs + plan.months * 30 * 24 * 60 * 60 * 1000,
      period: plan.label + '（¥' + plan.amount + '）',
      resolved: false
    };
    // 20261016h：附带账号快照（与主界面 submitPaymentClaim 同口径）——本机存有该账号
    // （即用户注册时所用的设备）时导出，管理员「核对并开通」可一键创建并开通；
    // 导出失败（如在陌生设备上续费）不阻挡提交，管理员可走「创建并开通」兜底。
    // 20261016l：记录「本机没有该账号」，提交成功时明确提醒，避免用户误以为已附带账号信息。
    var noLocalAcct = false;
    try {
      if (typeof Auth !== 'undefined' && Auth && typeof Auth.accountSnapshot === 'function') {
        var sr = Auth.accountSnapshot(uname);
        if (sr && sr.ok && sr.snapshot) claim.acct = sr.snapshot;
        else noLocalAcct = true;
      } else { noLocalAcct = true; }
    } catch (e) { noLocalAcct = true; }
    setBusy('正在提交…');
    renewMsg('');
    var base = renewPayBase();
    var ok = false, errMsg = '';
    var chain = Promise.resolve();
    if (base) {
      chain = fetch(base + '/pay/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(claim)
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (r.ok && (!j || j.ok !== false)) { ok = true; return; }
          errMsg = (j && j.error) || ('提交失败(HTTP ' + r.status + ')');
        });
      }).catch(function (e) { errMsg = '网络异常：' + (e && e.message ? e.message : e); });
    } else {
      errMsg = '未配置会员服务后端地址';
    }
    // 兜底：管理员同设备（浏览器里存有 GitHub 令牌）直接写仓库待开通记录
    chain = chain.then(function () {
      if (ok) return;
      if (!(typeof Auth !== 'undefined' && Auth.Sync && Auth.Sync.writeClaims)) return;
      var rd = Auth.Sync.readClaims ? Auth.Sync.readClaims() : Promise.resolve({ ok: true, claims: [] });
      return Promise.resolve(rd).then(function (r) {
        var all = (r && r.claims) || [];
        all.push(claim);
        return Promise.resolve(Auth.Sync.writeClaims(all)).then(function (w) {
          if (w && w.ok !== false) ok = true;
          else if (!errMsg) errMsg = (w && w.error) || '写入待开通记录失败';
        });
      }).catch(function (e) { if (!errMsg) errMsg = String(e && e.message || e); });
    });
    chain.then(function () {
      setBusy('');
      if (ok) {
        if (elRenewAmount) elRenewAmount.value = '';
        renewMsg('✅ 已提交，管理员核对账单后将按你的支付时间为你开通「' + plan.label + '」。开通后即可登录使用。'
          + (claim.acct ? '（已附带账号信息，管理员可一键开通）'
             : (noLocalAcct ? '（注意：本机没有账号「' + uname + '」的登录信息，管理员可能需要先创建账号才能为你开通——如已在别处注册过，请在注册时所用的设备上提交）' : '')), 'ok');
      } else {
        var tip = /发给管理员/.test(errMsg || '') ? '' : '（也可直接把用户名发给管理员，由管理员手动开通）';
        renewMsg('提交失败：' + (errMsg || '请稍后重试') + tip, 'error');
      }
    });
  }
  /** 绑定会员面板事件（在 bind() 里调用） */
  function bindRenewPanel() {
    var submitBtn = document.getElementById('auth-renew-submit');
    if (submitBtn) submitBtn.addEventListener('click', renewSubmitClaim);
    renderRenewPlans();
    // 静态微信收款码：面板绑定即就绪，打开会员服务即见，无需等后端下单
    if (elRenewWx) elRenewWx.src = RENEW_WX_QR;
    if (elRenewQr) elRenewQr.hidden = false;
    renewMsg('请选择套餐并扫码支付，支付成功后填写金额并点「我已支付」', 'info');
  }

  function setBusy(text) {
    busy = !!text;
    if (elLoading) {
      elLoading.hidden = !busy;
      if (elLoadingText) elLoadingText.textContent = text || '';
    }    [elLoginForm, elRegisterForm, elCodePanel, elRenew].forEach(function (f) {
      if (!f) return;
      Array.prototype.forEach.call(f.querySelectorAll('input, button'), function (el) { el.disabled = busy; });
    });
  }

  var SUB_TEXT = {
    setup: '首次使用，请先创建管理员账号',
    login: '请登录后使用',
    register: '注册新账号 · 提交后需管理员审核',
    regdone: '注册申请已提交',
    code: '粘贴管理员发来的准入码',
    renew: '会员服务 · 开通 / 续费'
  };

  function showForm(which) {
    if (elLoginForm) elLoginForm.hidden = which !== 'login';
    if (elRegisterForm) elRegisterForm.hidden = which !== 'register';
    if (elRegDone) elRegDone.hidden = which !== 'regdone';
    if (elCodePanel) elCodePanel.hidden = which !== 'code';
    if (elRenew) elRenew.hidden = which !== 'renew';
    if (elSub) elSub.textContent = SUB_TEXT[which] || SUB_TEXT.login;
    // 隐私要求：账号信息只允许出现在登录框。打开注册面板时清空一次，
    // 防止个别浏览器无视 autocomplete="off" 把已保存账号自动填进注册表单。
    if (which === 'register' && elRegisterForm) {
      ['#reg-username', '#reg-password', '#reg-confirm'].forEach(function (s) {
        var el = $(s);
        if (el && el.value) el.value = '';
      });
      // 设备注册锁提示：本机已注册过账号时，提前告知「每台设备仅允许注册一个」
      var devHint = document.getElementById('reg-device-hint');
      if (devHint) {
        var dn = (Auth && typeof Auth.deviceRegisteredUser === 'function') ? Auth.deviceRegisteredUser() : null;
        if (dn) {
          devHint.hidden = false;
          devHint.textContent = '提示：本机已注册账号「' + dn + '」，每台设备仅允许注册一个账号；如需更换，请由管理员删除该账号后再注册。';
        } else {
          devHint.hidden = true;
          devHint.textContent = '';
        }
      }
    }
    var focusMap = {
      setup: '#setup-username',
      register: '#reg-username',
      code: '#auth-code-input',
      login: '#login-username',
      renew: '#auth-renew-user'
    };
    var sel = focusMap[which];
    var first = sel ? $(sel) : null;
    if (first) setTimeout(function () { try { first.focus(); } catch (e) { /* ignore */ } }, 60);
  }

  function showRetry(message) {
    if (!elRetry) return;
    elRetry.textContent = message ? (message + '　点击重试') : '点击重试';
    elRetry.hidden = false;
  }

  /** 密码强度提示（注册时实时显示，仅作提示不拦截） */
  function updateStrength() {
    if (!elStrength) return;
    var input = $('#reg-password');
    var pw = input ? input.value : '';
    if (!pw) { elStrength.hidden = true; return; }
    var s = (typeof Auth !== 'undefined' && Auth.passwordStrength)
      ? Auth.passwordStrength(pw) : { level: 1, text: '' };
    elStrength.hidden = false;
    elStrength.className = 'auth-strength lv' + s.level;
    var bar = elStrength.querySelector('i');
    var txt = elStrength.querySelector('span');
    if (bar) bar.style.width = Math.max(12, s.level * 20) + '%';
    if (txt) txt.textContent = '密码强度：' + s.text;
  }

  /** 复制到剪贴板：优先 clipboard API，失败退回 execCommand */
  function copyText(text, okMsg) {
    function fallback() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        showMsg(ok ? okMsg : '复制失败，请手动选中上面的申请码复制', ok ? 'ok' : 'error');
      } catch (e) {
        showMsg('复制失败，请手动选中上面的申请码复制', 'error');
      }
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { showMsg(okMsg, 'ok'); }).catch(fallback);
        return;
      }
    } catch (e) { /* 落到 fallback */ }
    fallback();
  }

  /** 静默复制：成功不提示、失败也不提示（用在脱离用户手势的自动复制场景） */
  function tryCopySilently(text) {
    if (!text) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () { /* 被浏览器拒绝，忽略 */ });
      }
    } catch (e) { /* ignore */ }
  }

  /* ---------------- 注册申请：生成「发给管理员」的消息与导入链接 ---------------- */

  /** 当前时间（本地/北京时间，形如 2026-09-17 17:20）。不能用 toISOString，UTC+8 凌晨会差一天 */
  function nowText() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
      + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /** 管理员一键导入的链接：打开后自动填好申请码 */
  function buildImportLink(code) {
    return location.origin + location.pathname + '#admin-import?req=' + encodeURIComponent(code);
  }

  /**
   * 组装完整申请信息（纯文本，直接粘到微信/QQ 即可）。
   * 只包含人能看懂的用户名/时间 + 申请码本身，**不带任何链接**（2026-09-17 batch15 用户要求）：
   * 链接会让对方以为要点开，也会让申请码看起来像一长串网址；现在用户复制一段纯码发过来即可。
   */
  function buildRegMessage(username, code) {
    return '【股市信息分析系统】注册申请\n'
      + '用户名：' + username + '\n'
      + '提交时间：' + nowText() + '\n'
      + '——————\n'
      + '申请码（请完整转给管理员，勿增删字符，共 ' + code.length + ' 字符）：\n'
      + code;
  }

  /**
   * 捕获地址栏里的管理员导入链接（`#admin-import?req=<申请码>`）。
   * 命中后立刻把 hash 清掉（避免刷新重复触发、也不把长串留在地址栏），
   * 申请码转存 sessionStorage，等业务层就绪后由 takePendingImport() 取走。
   */
  function captureImportLink() {
    var h = String(location.hash || '');
    if (h.indexOf('#admin-import') !== 0) return '';
    var req = '';
    var q = h.indexOf('?');
    if (q >= 0) {
      try {
        req = new URLSearchParams(h.slice(q + 1)).get('req') || '';
      } catch (e) { req = ''; }
    }
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
    if (req) {
      try { sessionStorage.setItem(IMPORT_KEY, req); } catch (e) { /* ignore */ }
    }
    return req;
  }

  /**
   * 普通用户的「注册直达链接」：`#register`（兼容 `#signup`）。
   * 用途：管理员把这一条链接发给要用工具的人，对方点开就是注册表单，
   *       不用先看登录页再自己找「注册新账号」——少一步就少一批人卡住。
   */
  function wantsRegister() {
    var h = String(location.hash || '').toLowerCase();
    return h === '#register' || h === '#signup';
  }

  /**
   * 离开注册表单时把 `#register` 从地址栏抹掉。
   * 不抹的话，用户点了「返回登录」以后再刷新页面又会被弹回注册表单，
   * 表现成「我想登录却一直让我注册」。
   */
  function clearRegisterHash() {
    if (!wantsRegister()) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
  }

  /** 业务层取走待导入的申请码（取一次即清，避免重复弹窗） */
  function takePendingImport() {
    var v = '';
    try {
      v = sessionStorage.getItem(IMPORT_KEY) || '';
      if (v) sessionStorage.removeItem(IMPORT_KEY);
    } catch (e) { v = ''; }
    return v;
  }

  /* 业务层（app.js）就绪后会注册下面的回调，用于「页面已经打开、只是 hash 变了」的场景 */
  var importHandler = null;
  function setImportHandler(fn) { importHandler = typeof fn === 'function' ? fn : null; }

  /**
   * 处理地址栏里的导入链接，两个入口都要覆盖：
   *   ① 冷加载（浏览器此前没打开本站）→ start() 里捕获，申请码存进 sessionStorage，
   *      随后 app.js 挂载时 takePendingImport() 取走；
   *   ② 热导航（本站已经开着，管理员只是点了条链接）→ 浏览器只换 hash、
   *      **不会重新加载页面**，必须靠 hashchange 事件在这里接住，直接回调业务层。
   *      漏掉 ② 会出现「点了链接却没反应」——这正是微信里点链接最常见的路径。
   */
  function onHashChange() {
    var req = captureImportLink();
    if (req) {
      if (importHandler) { importHandler(); return; }
      // 业务层还没就绪：多半停在登录页（注意 elGate 在进入应用后会被移出 DOM，
      // 这里必须查一次真实 DOM，否则提示会写进一个已脱离文档的节点、用户看不到）
      if (document.getElementById('auth-gate')) {
        showMsg('已收到用户发来的注册申请，请先用管理员账号登录，登录后会自动打开用户管理并填好申请码', 'warn');
      }
      return;
    }
    // 站点已经开着，有人把注册链接粘进地址栏 / 点了链接 → 直接切到注册表单，不必刷新
    // （登录成功后 auth-gate 会被移出 DOM，此时不该再动，交给业务层自己的路由）
    if (wantsRegister() && document.getElementById('auth-gate')) {
      showMsg('');
      showForm('register');
    }
  }

  /* ---------------- 动态装载业务脚本 ---------------- */

  /**
   * 单次脚本下载超时。
   * 注意：定时器是从「元素插入」就开始算的，而请求可能还排在连接队列里没发出去，
   * 所以它同时兜住了「请求排队」与「连接卡死」两种情况 —— 值不宜过大。
   */
  var LOAD_TIMEOUT = 20000;
  /** 单个脚本的最大尝试次数（含首次） */
  var LOAD_RETRIES = 3;

  /**
   * 静态资源加速域名（20261224b：加速优先，同源兜底）。
   * github.io 在国内时快时慢，402KB 的 app.js 经常 20 秒拉不完 → 登录后「资源加载失败」，
   * 甚至「超时→换加速重试→与迟到的同源版撞车→createApp 重复声明」。
   * Worker 的 /acc/* 路由把 GitHub Pages 的静态文件经 Cloudflare 边缘反代（sichina.dpdns.org 国内可达），
   * 20261224b 起改为：第 1 次直接走加速域名，失败/超时才回退同源（github.io）——
   * 既让首次建池不再等 20s 超时，又保留同源兜底，加速域名偶发不可达时仍可用。
   */
  var ACCEL_BASE = 'https://sichina.dpdns.org/acc/';

  /** 已成功装载的脚本（重试时跳过，避免重复注入触发 “已经声明过” 的语法错误） */
  var loadedScripts = [];

  /**
   * 各业务脚本装载成功的「探针」：脚本顶层声明的全局标识符（或挂到 window 的对象）。
   *
   * 为什么必须有（batch45 线上实测到的真实故障）：
   *   定时器是从「元素插入」开始算的。国内访问 github.io 偶发「下载很慢、20 秒到点才完成」，
   *   于是出现这种时序 —— 脚本**已经下载并执行完**（顶层 const 已进入全局词法环境），
   *   但 onload 还没回来 / 或已被 remove 掉，定时器先触发 → 判为失败 → 换一个带 `_r=2` 的 URL
   *   **再注入一次** → 同一份业务脚本被执行两遍 → 顶层 const 直接抛
   *   `SyntaxError: Identifier 'SEMANTIC_CONCEPTS' has already been declared`（未捕获异常，白屏风险）。
   *   loadedScripts 只在 onload 之后才 push，兜不住「执行了但没收到回调」这种时序。
   * 做法：① 重试前先探针查一次，已存在就直接视为成功，不再注入；
   *      ② 超时后不立即判失败，先给一个宽限期轮询探针（脚本慢但确实会执行完）。
   *
   * 注：顶层 const/let 不挂 window，但能从任意脚本里以裸标识符访问，所以 `typeof X` 可直接判断。
   *     app.js 用 `app.mount` 二次确认 —— 因为 `<div id="app">` 会天然产生一个名为 app 的全局
   *     window 属性（命名访问），只判 `typeof app` 会把「还没加载」误判成「已加载」而跳过注入。
   */
  var SCRIPT_PROBES = {
    'js/store.js': function () { return typeof Store !== 'undefined' && !!Store; },
    'js/cloud-sync.js': function () { return typeof CloudSync !== 'undefined' && !!CloudSync; },
    'js/stock-api.js': function () { return typeof StockAPI !== 'undefined' && !!StockAPI; },
    'js/hot-topics.js': function () { return !!(typeof window !== 'undefined' && window.HotTopics); },
    'js/fgw-detail.js': function () { return !!(typeof window !== 'undefined' && Array.isArray(window.FGW_DETAIL_RAW)); },
    'js/app.js': function () {
      return typeof app !== 'undefined' && !!app && typeof app.mount === 'function';
    }
  };

  /** 该脚本是否已经成功执行过（探针存在才判定，未登记的脚本一律返回 false） */
  function probeLoaded(src) {
    var f = SCRIPT_PROBES[src];
    if (!f) return false;
    try { return !!f(); } catch (e) { return false; }
  }

  /** 超时后的宽限期：不立刻判失败，先轮询探针（脚本可能只是慢，下载完仍会执行） */
  var LOAD_GRACE = 8000;
  var GRACE_STEP = 500;

  /**
   * 装载单个脚本（一次尝试）。
   * @param {string} src 形如 js/store.js
   * @param {number} attempt 第几次尝试（>1 时附加 cache-buster，强制新建连接）
   */
  function loadOne(src, attempt) {
    return new Promise(function (resolve, reject) {
      // 20261224b：第 1 次直接走 Cloudflare 加速域名；超时/失败才回退同源（见 ACCEL_BASE 注释）
      var base = attempt >= 2 ? '' : ACCEL_BASE;
      var url = base + src + '?v=' + ASSET_V + (attempt > 1 ? '&_r=' + attempt : '');
      var s = document.createElement('script');
      var settled = false;
      var graceTimer = null;
      var timer = null;
      function clearTimers() {
        if (timer) { clearTimeout(timer); timer = null; }
        if (graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
      }
      function cleanup() {
        try { s.onload = null; s.onerror = null; } catch (e) { /* ignore */ }
        try { if (s.parentNode) s.parentNode.removeChild(s); } catch (e) { /* ignore */ }
      }
      function done() { if (settled) return; settled = true; clearTimers(); resolve(); }
      function fail(msg) { if (settled) return; settled = true; clearTimers(); cleanup(); reject(new Error(msg)); }

      // 超时 → 进入宽限期：**保留元素不删**，轮询探针（最多 LOAD_GRACE）。
      // 探针为真说明脚本其实已经执行成功，直接算成功 —— 这能消除
      // 「超时→移除→重新注入」导致的同份脚本执行两遍。
      function pollGrace(deadline) {
        if (settled) return;
        if (probeLoaded(src)) { done(); return; }
        if (Date.now() >= deadline) { fail('加载超时：' + src); return; }
        graceTimer = setTimeout(function () { pollGrace(deadline); }, GRACE_STEP);
      }

      timer = setTimeout(function () {
        if (settled) return;
        clearTimeout(timer); timer = null;
        pollGrace(Date.now() + LOAD_GRACE);
      }, LOAD_TIMEOUT);

      s.src = url;
      s.async = false;
      s.onload = function () { done(); };
      s.onerror = function () {
        // 注意：脚本里出现语法错误（例如重复声明）也会走到这里。
        // 此时探针通常已为真（上一份已经执行过），上层 tryLoop 会据此停止重试，不会再注入一遍。
        fail('无法加载 ' + src);
      };
      document.body.appendChild(s);
    });
  }

  /**
   * 按顺序装载业务脚本，失败自动重试。
   * 之所以要重试：国内访问 github.io 偶发「连接建起来但迟迟不返回」，
   * 这种挂起既不会触发 onerror、也不会自己恢复，只能主动超时后换一条连接重来。
   *
   * ⚠️ 同一 src 的并发请求必须**共享同一个 Promise**（loadPromises）：
   *   loadedScripts 只在装载成功后才 push，因此若 enterApp() 被并发调用两次
   *   （例：登录成功同时页面自身的恢复流程也判定为已登录；或用户在加载中点了「重试」），
   *   两次都会看到「未装载」而各自注入一个 <script> —— 浏览器会把**同一份业务脚本执行两遍**，
   *   于是 app.js / store.js 顶层的 const 直接抛
   *   "Identifier 'createApp' / 'Store' has already been declared"，
   *   业务应用挂载失败（表现为白屏）。这里用「在飞 Promise 表」把并发调用收敛成一次装载。
   * @param {function} [onProgress] (src, index, total, attempt) 进度回调
   */
  var loadPromises = {};   // src -> Promise（同一 src 的装载中 Promise）

  function loadScripts(list, onProgress) {
    var i = 0;
    return new Promise(function (resolve, reject) {
      (function next() {
        if (i >= list.length) { resolve(); return; }
        var src = list[i++];
        if (loadedScripts.indexOf(src) >= 0) { next(); return; }
        // 探针兜底：脚本可能「已经执行完但 onload 没回来」（见 SCRIPT_PROBES 注释）——绝不能再注入一次
        if (probeLoaded(src)) { loadedScripts.push(src); next(); return; }
        var p = loadPromises[src];
        if (!p) {
          var attempt = 0;
          p = (function tryLoop() {
            attempt++;
            // 上一次尝试可能其实已经执行成功、只是回调没回来：重试前先探针确认，避免重复执行同一份脚本
            if (attempt > 1 && probeLoaded(src)) {
              if (loadedScripts.indexOf(src) < 0) loadedScripts.push(src);
              return Promise.resolve();
            }
            if (onProgress) onProgress(src, i, list.length, attempt);
            return loadOne(src, attempt).then(function () {
              if (loadedScripts.indexOf(src) < 0) loadedScripts.push(src);
            }).catch(function (err) {
              if (attempt < LOAD_RETRIES) {
                return new Promise(function (r) { setTimeout(r, 600 * attempt); }).then(tryLoop);
              }
              delete loadPromises[src];   // 彻底失败：清掉在飞记录，允许用户重试
              var offline = (typeof navigator !== 'undefined' && navigator.onLine === false);
              throw new Error(err.message + (offline ? '（当前网络已断开）' : '（已自动重试 ' + LOAD_RETRIES + ' 次仍未成功，多为网络问题）'));
            });
          })();
          loadPromises[src] = p;
        }
        // 顺序装载：这一个装完（或失败）再装下一个
        p.then(next, reject);
      })();
    });
  }

  function hideGate() {
    if (!elGate) return;
    // 必须等 Vue 把 #app 编译挂载完，再收起登录关卡。
    // 否则在慢网络 / 跨设备场景下，关卡淡出的瞬间 #app 仍是未编译的原始模板，
    // 其中含 {{adminAlert.count}} 插值与管理员站内提醒条 .admin-alert，
    // 会直接裸露给普通用户（违反「普通用户绝不可见管理员内容」）。
    // Vue3 挂载后会在根容器上挂 __vue_app__，用它判断是否已就绪。
    var appEl = document.getElementById('app');
    if (appEl && !appEl.__vue_app__) {
      // 极端时序防御：mount 本应同步完成，这里最多再等一会儿；超上限则不再死等，直接收起。
      if (!hideGate._wait) hideGate._wait = 0;
      hideGate._wait += 1;
      if (hideGate._wait < 200) { setTimeout(hideGate, 50); return; }
    }
    // 极端时序：游客预览开着时 Auth.restore() 才异步返回「已登录」，
    // 若不收起预览层，业务应用会挂载在它下面、看起来像没登录成功。
    removeGuestView();
    document.body.classList.remove('guest-mode');
    document.body.classList.remove('auth-locked');
    elGate.classList.add('auth-gate-hide');
    setTimeout(function () {
      if (elGate && elGate.parentNode) elGate.parentNode.removeChild(elGate);
      elGate = null;
    }, 340);
  }

  /* ---------------- 游客预览 ----------------
   * 点登录卡片右上角的 ✕ 进来：**不登录、也不加载任何业务脚本**，
   * 只把 index.html 里 `<template id="guest-tpl">` 那段纯静态骨架克隆出来。
   *
   * 为什么用 <template> + 用完即删，而不是常驻一个 hidden 的 div：
   *   骨架为了像素级一致复用了 .page-toolbar / .toolbar-right / .news-table 等 app 的 class。
   *   若它常驻 DOM（哪怕 hidden），这些选择器就会同时命中两处 ——
   *   不但既有 E2E 会撞 Playwright strict mode，将来做功能验证也容易被假阳性骗到。
   *   `<template>` 的内容不算 document 的一部分，不进 DOM、不被任何选择器看到。 */

  var guestHintTimer = null;

  function showGuestHint(text) {
    var box = $('#guest-hint');
    if (!box) return;
    box.textContent = text;
    box.hidden = false;
    if (guestHintTimer) clearTimeout(guestHintTimer);
    guestHintTimer = setTimeout(function () { box.hidden = true; guestHintTimer = null; }, 2200);
  }

  /** 惰性挂载骨架；已挂载则直接返回 */
  function ensureGuestView() {
    var g = $('#guest-view');
    if (g) return g;
    var tpl = document.getElementById('guest-tpl');
    if (!tpl || !tpl.content) return null;
    document.body.appendChild(tpl.content.cloneNode(true));
    return $('#guest-view');
  }

  function removeGuestView() {
    var g = $('#guest-view');
    if (g && g.parentNode) g.parentNode.removeChild(g);
    if (guestHintTimer) { clearTimeout(guestHintTimer); guestHintTimer = null; }
  }

  function enterGuest() {
    var g = ensureGuestView();
    if (!g) return;
    // 关卡只能加 class 淡出——不能用 hideGate，它会把节点删掉，回来就没得用了
    if (elGate) elGate.classList.add('auth-gate-hide');
    document.body.classList.remove('auth-locked');
    // guest-mode 会把「透明度归零的关卡」和「未挂载 Vue 的 #app 原始模板」一起 display:none：
    // 只靠透明度的话，#app 里那些 position:fixed 的 modal-overlay 会浮上来吃掉所有点击。
    document.body.classList.add('guest-mode');
    var back = g.querySelector('.guest-login-btn');
    if (back) { try { back.focus(); } catch (e) { /* ignore */ } }
  }

  function leaveGuest() {
    document.body.classList.add('auth-locked');
    document.body.classList.remove('guest-mode');
    removeGuestView();
    if (elGate) {
      elGate.classList.remove('auth-gate-hide');
      // 回到卡片时清掉上一轮残留的报错/忙碌态，免得看到过期提示
      showMsg('');
      setBusy('');
    }
    var u = elLoginForm && !elLoginForm.hidden ? $('#login-username') : null;
    if (u) { try { u.focus(); } catch (e) { /* ignore */ } }
  }

  // 防重入：enterApp 可能被并发触发（登录成功 + 页面自身恢复流程判定已登录；
  // 或用户在「加载中」点了重试）。第二次调用复用同一次装载，避免重复初始化与重复通知业务层。
  var enteringPromise = null;

  function enterApp() {
    if (enteringPromise) return enteringPromise;
    showMsg('');
    setBusy('正在加载数据…');
    // 网络慢时把「正在加载第几/共几个脚本」显示出来，避免用户以为卡死
    var slowHint = setTimeout(function () {
      if (busy) setBusy('网络较慢，正在重试加载…请稍候');
    }, 12000);
    // 兜底：装载业务脚本前必须确保当前账号已就绪（Auth.user 非空）。
    // 否则 app.js 顶层的 Store.init 会拿到空账号 → 落到「共享数据分区」（resolveKey 的 BASE_KEY），
    // 表现为「刷新后设置/数据像换了一个人」（账号隔离失效）。
    // 会触发该问题的真实路径：restore 尚未返回时，其它入口（如加载失败后的「重试」按钮）抢先 enterApp。
    // 正常路径（restore 成功 / 登录成功）user 已就绪，这里立即放行。
    var ready;
    if (Auth && !Auth.user && typeof Auth.restore === 'function') {
      ready = Promise.resolve(Auth.restore()).then(function (r) {
        if (!(r && r.ok)) throw new Error('登录态已失效，请重新登录');
        return true;
      });
    } else {
      ready = Promise.resolve(true);
    }
    enteringPromise = ready.then(function () {
      return loadScripts(APP_SCRIPTS, function (src, idx, total) {
        if (!busy) return;
        setBusy('正在加载数据… (' + idx + '/' + total + ')');
      });
    }).then(function () {
      clearTimeout(slowHint);
      setBusy('');
      hideGate();
      // 通知业务层登录成功（app.js 若已就绪可据此刷新界面）
      try {
        document.dispatchEvent(new CustomEvent('auth:ready', {
          detail: { user: Auth.currentUser }
        }));
      } catch (e) { /* 老浏览器不支持 CustomEvent 构造器时忽略 */ }
    }).catch(function (err) {
      clearTimeout(slowHint);
      setBusy('');
      showMsg(String(err && err.message ? err.message : err), 'error');
      showForm(Auth.hasUsers() ? 'login' : 'register');
      showRetry('资源加载失败，请检查网络后重试');
    });
    // 无论成功失败都清空在飞标记：失败时允许用户点「重试」再走一次
    enteringPromise.then(function () { enteringPromise = null; },
                         function () { enteringPromise = null; });
    return enteringPromise;
  }

  /* ---------------- 事件绑定 ---------------- */

  function bind() {
    if (elLoginForm) {
      elLoginForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (busy) return;
        showMsg('');
        var u = $('#login-username') ? $('#login-username').value : '';
        var p = $('#login-password') ? $('#login-password').value : '';
        var remember = $('#login-remember') ? $('#login-remember').checked : true;
        setBusy('正在验证…');
        Auth.login(u, p, remember).then(function (r) {
          if (!r.ok) {
            setBusy('');
            // 待审核：给出可操作的下一步（粘贴准入码 / 重新取申请码），而不是干等
            if (r.status === Auth.STATUS.PENDING) showPendingGuide(u);
            // 门禁类错误（试用结束 / 会员过期 / 被停用）——给「去会员服务续费」的出路，
            // 落实用户规范「过期后重新支付 → 管理员审核开通后使用」
            else if (/试用已结束|暂无有效|无法使用|已被停用/.test(String(r.error || ''))) {
              showMsgHtml(
                '<div class="auth-guide-title">🔒 ' + escHtml(r.error) + '</div>'
                + '<div class="auth-guide-text">你可以在登录页「👑 会员服务（开通/续费）」重新扫码支付并提交申请，'
                + '管理员核对账单后按你的支付时间开通；也可把用户名发给管理员，由他直接开通。</div>'
                + '<div class="auth-msg-actions">'
                + '<button type="button" class="auth-guide-btn" id="auth-guide-renew">👑 去会员服务（开通/续费）</button>'
                + '</div>', 'error');
              var rb = document.getElementById('auth-guide-renew');
              if (rb) rb.addEventListener('click', function () {
                showMsg('');
                showForm('renew');
                var lu = $('#login-username');
                if (lu && lu.value && elRenewUser && !elRenewUser.value) elRenewUser.value = lu.value;
              });
            }
            else showMsg(r.error, 'error');
            return;
          }
          setBusy('登录成功，正在进入…');
          // batch84：登录成功后同步后端会员状态（扫码支付开通的时长落到本机，供登录门禁放行）
          try { if (window.SNTMembership && window.SNTMembership.sync) window.SNTMembership.sync(); } catch (_) {}
          enterApp();
        }).catch(function (err) {
          setBusy('');
          showMsg('登录失败：' + (err && err.message ? err.message : err), 'error');
        });
      });
    }

    /* ----- 注册：提交后进入待审核，并展示申请码 ----- */
    if (elRegisterForm) {
      elRegisterForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (busy) return;
        showMsg('');
        var u = $('#reg-username') ? $('#reg-username').value : '';
        var p = $('#reg-password') ? $('#reg-password').value : '';
        var c = $('#reg-confirm') ? $('#reg-confirm').value : '';
        // 设备注册锁：一台设备仅允许自助注册一个账号。
        // 已注册且仍存在于本机的账号 → 阻止注册其它账号（同一账号重新申请 / 取回申请码放行）。
        var devRegName = (Auth && typeof Auth.deviceRegisteredUser === 'function') ? Auth.deviceRegisteredUser() : null;
        if (devRegName) {
          var wantName = String(u || '').trim().toLowerCase();
          if (wantName !== String(devRegName).toLowerCase()) {
            setBusy('');
            showMsg('本机已自助注册账号「' + devRegName + '」，每台设备仅允许注册一个账号。如需更换，请由管理员删除「' + devRegName + '」后再试。', 'error');
            return;
          }
        }
        // 先在本地把密码规则与二次确认校验掉，避免为一个必然失败的表单去算哈希
        var vw = Auth.validateUsername(u);
        if (!vw.ok) { showMsg(vw.error, 'error'); return; }
        var vp = Auth.validatePassword(p, c);
        if (!vp.ok) { showMsg(vp.error, 'error'); return; }
        setBusy('正在提交注册申请…');
        Auth.register(u, p).then(function (r) {
          setBusy('');
          if (!r.ok) { showMsg(r.error, 'error'); return; }
          // 已注册账号再次提交注册申请：识别为已有用户，返回其试用/会员状态，跳登录。
          // 这样「注册 → 1 天试用 → 归试用非会员；试用到期未付费 → 自动归未开通使用」
          // 的链路在重复注册时也不会被「用户名已被使用」打断。
          if (r.alreadyRegistered) {
            var lu2 = $('#login-username');
            if (lu2) lu2.value = (r.user && r.user.username) || '';
            showForm('login');
            // 20261020c：注册申请 = 设定该账号密码。已有账号再次注册时，密码已按本次输入更新，
            // 云端也已同步（selfSet 覆盖旧哈希），因此「返回登录」用刚输入的密码必定成功。
            var amsg;
            if (r.isMember) {
              amsg = '该用户名已存在，已把登录密码更新为你本次输入的密码；会员仍在有效期内，现在直接用这个密码登录即可。';
            } else if (r.trialActive) {
              amsg = '该用户名已存在，已把登录密码更新为你本次输入的密码，并为你开通 1 天试用（至 '
                + ((r.user && r.user.trialUntilText) || '今天结束')
                + '）；现在直接用这个密码登录即可，管理员端「授权使用 → 试用非会员」里能看到。';
            } else {
              amsg = '该用户名已存在，登录密码已更新为你本次输入的密码，账号已恢复可登录；管理员端「授权使用 → 未开通使用」里能看到，登录后可开通会员。';
            }
            if (r.cloudSync && !r.cloudSync.ok && !r.cloudSync.skip) {
              amsg += '（提示：云端同步未成功，本机可直接登录；换设备请稍后再登录一次自动补同步。）';
              showMsg(amsg, 'warn');
            } else {
              showMsg(amsg, 'ok');
            }
            return;
          }
          // batch84：注册即 1 天试用（免申请码）→ 直接提示可登录，不展示申请码。
          if (r.autoTrial) {
            var lu = $('#login-username');
            if (lu) lu.value = (r.user && r.user.username) || '';
            showForm('login');
            var okMsg = '注册成功！已自动为你开通 1 天免费试用，现在就能用注册密码登录使用。';
            // 20261018g：云端写入失败（主域名 DNS 未委派 / Worker 不可达）时，账号只落本机，
            // 必须明确告知用户：当前设备可登录，但换设备/管理员端需稍后补同步，避免「以为注册成功却登不上」。
            if (r.cloudSync && !r.cloudSync.ok && !r.cloudSync.skip) {
              okMsg += '（注意：账号已存在本机，但同步到云端失败——当前设备可直接登录；'
                + '如需在其他设备登录、或让管理员在「用户管理」看到此账号，请稍后在本机登录一次以自动补同步，或检查网络后重试。）';
              showMsg(okMsg, 'warn');
            } else {
              showMsg(okMsg, 'ok');
            }
            return;
          }
          var code = r.requestCode || '';
          lastReg = { username: (r.user && r.user.username) || '', code: code };
          if (elRegCode) elRegCode.value = code;
          var hint = $('#reg-code-hint');
          if (hint) hint.textContent = code
            ? '申请码共 ' + code.length + ' 个字符，请完整复制（漏掉一段会校验失败）'
            : '';
          showForm('regdone');
          showMsg('');
          // batch16：同一台设备重复提交时不再报错，直接把同一个申请码再给一次，并说清楚不用重复申请
          if (r.alreadySubmitted) {
            showMsg('这台设备已经提交过「' + ((r.user && r.user.username) || lastReg.username)
              + '」的注册申请，下面还是同一个申请码，直接发给管理员即可，不必重复提交。', 'warn');
          }
          // 顺手帮用户把「发给管理员」的消息准备好（静默尝试：注册是异步回调，
          // 已脱离用户手势，剪贴板可能被浏览器拒绝，失败不提示，用户可点按钮手动复制）
          tryCopySilently(code ? buildRegMessage(lastReg.username, code) : '');
          // 记录注册来源（异步，失败不影响注册结果）
          try {
            Auth.resolveIp().then(function (got) {
              Auth.attachRegisterMeta(r.user.username, {
                ip: got && got.ip ? got.ip : '',
                loc: got && got.loc ? got.loc : '',
                ua: (navigator && navigator.userAgent) || ''
              });
            }).catch(function () { /* ignore */ });
          } catch (e) { /* ignore */ }
        }).catch(function (err) {
          setBusy('');
          showMsg('注册失败：' + (err && err.message ? err.message : err), 'error');
        });
      });
      var regPw = $('#reg-password');
      if (regPw) regPw.addEventListener('input', updateStrength);
    }

    /* ----- 注册者：粘贴准入码 ----- */
    if (elCodePanel) {
      var submitCode = function () {
        if (busy) return;
        showMsg('');
        var code = elCodeInput ? elCodeInput.value : '';
        var r = Auth.importApproveCode(code);
        if (!r.ok) { showMsg(r.error, 'error'); return; }
        if (elCodeInput) elCodeInput.value = '';
        var lu = $('#login-username');
        if (lu) lu.value = r.user.username;
        showForm('login');
        showMsg('准入码已生效，请用注册时设置的密码登录', 'ok');
      };
      var codeBtn = $('#auth-code-submit');
      if (codeBtn) codeBtn.addEventListener('click', submitCode);
    }

    /* ----- 会员服务（开通/续费）面板：与「主界面会员服务」同口径 ----- */
    bindRenewPanel();

    /* ----- 视图切换 ----- */
    [['#auth-to-register', 'register'], ['#auth-to-code', 'code'], ['#auth-to-renew', 'renew']].forEach(function (pair) {
      var btn = $(pair[0]);
      if (btn) btn.addEventListener('click', function () {
        showMsg('');
        showForm(pair[1]);
      });
    });
    ['#auth-reg-back', '#auth-reg-done-back', '#auth-code-back', '#auth-renew-back'].forEach(function (sel) {
      var btn = $(sel);
      if (btn) btn.addEventListener('click', function () {
        showMsg('');
        // 用户是点 #register 直达链接进来的，离开注册表单就把 hash 清掉，
        // 否则他下次刷新又被弹回注册页（想登录却一直被要求注册）
        clearRegisterHash();
        // 恒回到登录表单：即使本机还没有任何账号（跨设备 / 已拿准入码的场景），
        // 「返回登录」也必须能落到登录页，而不是再弹回注册表单卡死。
        showForm('login');
      });
    });
    var copyBtn = $('#auth-reg-copy');
    if (copyBtn) copyBtn.addEventListener('click', function () {
      var text = elRegCode ? elRegCode.value : '';
      if (!text) return;
      copyText(text, '申请码已复制，发给管理员即可');
    });
    // 注册完成屏：等待审核的用户拿到管理员回传的「准入码」后，一条直达粘贴准入码，
    // 不必先点「返回登录」再找「已通过审核？粘贴准入码」（initial 反馈里缺这条路径）。
    var regDoneCodeBtn = $('#auth-reg-done-code');
    if (regDoneCodeBtn) regDoneCodeBtn.addEventListener('click', function () {
      showMsg('');
      showForm('code');
    });

    if (elRetry) {
      elRetry.addEventListener('click', function () {
        elRetry.hidden = true;
        showMsg('');
        if (Auth.isLoggedIn()) enterApp();
        else start();
      });
    }

    /* ----- 显示 / 隐藏密码（登录 + 注册） ----- */
    Array.prototype.forEach.call(document.querySelectorAll('.auth-pw-toggle'), function (btn) {
      btn.addEventListener('click', function () {
        var input = document.getElementById(btn.getAttribute('data-pw'));
        if (!input) return;
        var show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.classList.toggle('is-on', show);
        btn.textContent = show ? '🙈' : '👁️';
        try { input.focus(); } catch (e) { /* ignore */ }
      });
    });

    // ---- 游客预览：✕ 进入；骨架里「登录」按钮点回卡片；其余交互只提示 ----
    var elAuthClose = $('#auth-close');
    if (elAuthClose) {
      elAuthClose.addEventListener('click', function () { enterGuest(); });
    }
    // 骨架是惰性克隆出来的，绑不到固定节点上，所以在 document 上做事件委托
    document.addEventListener('click', function (e) {
      if (!document.getElementById('guest-view')) return;
      var t = e.target && e.target.closest ? e.target.closest('.guest-login-btn, [data-need-login]') : null;
      if (!t) return;
      e.preventDefault();
      if (t.classList.contains('guest-login-btn')) { leaveGuest(); return; }
      showGuestHint('请先登录后再使用这个功能');
    });
    // Esc 也能从游客预览退回登录卡片
    global.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (document.getElementById('guest-view')) leaveGuest();
    });

    // 会话在别的标签页被变更时，本页同步：当前账号的会话被移除（在别处退出）时即时退回登录页，
    // 保证「同一浏览器多标签页」下每个账户的登录态互相独立、互不误踢。
    global.addEventListener('storage', function (e) {
      if (e.key !== SESSIONS_KEY) return;
      if (document.getElementById('auth-gate')) return;   // 已在登录页，无需处理
      var cur = (Auth.session && Auth.session.username) || (Auth.getActive ? Auth.getActive() : '');
      var map = {};
      try { map = e.newValue ? JSON.parse(e.newValue) : {}; } catch (e2) { map = {}; }
      if (!cur || !map[cur]) location.reload();   // 当前账号的会话已不存在 → 退回登录页
    });
  }

  /* ---------------- 多账号切换：登录页列出本机已登录账号 ---------------- */

  /** 在登录页渲染「本机已登录的账号」，可一键切换 / 退出（多账号共存） */
  function renderAccounts(sessions, activeName) {
    var box = document.getElementById('auth-accounts');
    if (!box) return;
    if (!sessions || !sessions.length) { box.hidden = true; box.innerHTML = ''; return; }
    // 当前查看者角色：仅当「当前激活账号是管理员」时才允许在切换列表里看到管理员账号，
    // 杜绝普通会员在登录页看到 / 切换到管理员账号（防止管理员账号信息泄露给普通会员）。
    var curRole = '';
    for (var i = 0; i < sessions.length; i++) {
      if (sessions[i].username === activeName) { curRole = sessions[i].role; break; }
    }
    var visible = sessions.filter(function (s) {
      if (s.role === 'admin') return curRole === 'admin';
      return true;
    });
    if (!visible.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    var html = '<div class="auth-accounts-title">本机已登录的账号（点「切换」即可换号，无需重新输入密码）</div>';
    visible.forEach(function (s) {
      var cur = (s.username === activeName);
      html += '<div class="auth-account' + (cur ? ' is-current' : '') + '">'
        + '<span class="auth-account-name">' + escHtml(s.username) + '</span>'
        + '<span class="auth-account-role">' + escHtml(s.roleName || '普通用户') + '</span>'
        + (cur
            ? '<span class="auth-account-cur">当前</span>'
            : '<button type="button" class="auth-account-switch" data-name="' + escHtml(s.username) + '">切换</button>')
        + '</div>';
    });
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('.auth-account-switch'), function (b) {
      b.addEventListener('click', function () {
        if (Auth.switchAccount(b.getAttribute('data-name'))) location.reload();
      });
    });
  }

  /* ---------------- 启动 ---------------- */

  function start() {
    elGate = $('#auth-gate');
    elSub = $('#auth-sub');
    elMsg = $('#auth-msg');
    elLoading = $('#auth-loading');
    elLoadingText = $('#auth-loading-text');
    elLoginForm = $('#auth-login-form');
    elRegisterForm = $('#auth-register-form');
    elRegDone = $('#auth-reg-done');
    elCodePanel = $('#auth-code-panel');
    elRenew = $('#auth-renew');
    elRenewPlans = $('#auth-renew-plans');
    elRenewQr = $('#auth-renew-qr');
    elRenewWx = document.getElementById('auth-renew-wx');
    elRenewAli = document.getElementById('auth-renew-ali');
    elRenewUser = document.getElementById('auth-renew-user');
    elRenewAmount = document.getElementById('auth-renew-amount');
    elRenewMsg = document.getElementById('auth-renew-msg');
    elRegCode = $('#reg-code');
    elCodeInput = $('#auth-code-input');
    elStrength = $('#reg-strength');
    elRetry = $('#auth-retry');

    if (!elGate) return; // 没有关卡节点（例如被裁剪过的页面）时不做任何拦截

    // 管理员点开「注册申请导入链接」时，先把申请码收好、把地址栏 hash 清掉
    var importCode = captureImportLink();
    // 用户点开管理员发的「注册直达链接」(#register) 时，直接落在注册表单
    var askRegister = wantsRegister();
    // 页面已经开着时点链接只换 hash、不会重载页面，靠这个监听补上
    global.addEventListener('hashchange', onHashChange);

    bind();
    Auth.init();

    // 一次性标记：本次进入停留在登录页（切换账号 / 退出当前 / 登录其他账号）
    var showGate = false;
    try { if (global.sessionStorage && global.sessionStorage.getItem(SHOW_GATE_KEY)) { showGate = true; global.sessionStorage.removeItem(SHOW_GATE_KEY); } } catch (e) { /* ignore */ }

    var sessions = (typeof Auth.listSessions === 'function') ? Auth.listSessions() : [];
    // 当前账号：优先本标签页指针，回退「最近登录账号」（与 Auth.restore 的取值口径一致）。
    // 不能只认 sessionStorage——新开标签页 / 刷新后它是空的，会让「本机已登录的账号」
    // 丢失当前账号上下文（管理员本人回来时连自己的账号行都看不到）。
    var activeName = (typeof Auth.getActive === 'function') ? (Auth.getActive() || '') : '';
    if (!activeName) {
      try { activeName = (global.localStorage && global.localStorage.getItem('snt-auth-last-v1')) || ''; } catch (e) { /* ignore */ }
    }
    renderAccounts(sessions, activeName);

    if (!sessions.length) {
      // 本机没有任何已登录账号：首次使用或已全部退出 → 直接展示「登录」表单
      showForm(askRegister ? 'register' : 'login');
      return;
    }

    // 已有登录账号：尝试恢复当前账号；若带 showGate 标记（主动切换/退出）则停留在登录页
    Auth.restore().then(function (r) {
      if (r.ok && !showGate) { enterApp(); return; }
      var hint = (r.error && r.error !== '未登录') ? r.error : '';
      showForm(askRegister ? 'register' : 'login');
      if (importCode) showMsg('已收到用户发来的注册申请，请先用管理员账号登录，登录后会自动打开用户管理并填好申请码', 'warn');
      else if (hint) showMsg(hint, 'warn');
    }).catch(function (err) {
      showForm('login');
      showMsg('初始化失败：' + (err && err.message ? err.message : err), 'error');
    });
  }

  /** 供业务层调用：退出当前账号（只移除当前账号，保留其他已登录账号），回到登录页 */
  function logout() {
    Auth.logout();              // 移除当前标签页账号，不影响其他已登录账号
    try { if (global.sessionStorage) global.sessionStorage.setItem(SHOW_GATE_KEY, '1'); } catch (e) { /* ignore */ }
    location.reload();          // 重新加载 → 登录页列出剩余账号，可一键切换其他号
  }

  /** 供业务层调用：登录其他账号（保留当前账号，回到登录页去登录另一个） */
  function addAccount() {
    try { if (global.sessionStorage) global.sessionStorage.setItem(SHOW_GATE_KEY, '1'); } catch (e) { /* ignore */ }
    location.reload();
  }

  /** 供业务层调用：切换到指定已登录账号 */
  function switchAccount(username) {
    if (Auth.switchAccount(username)) location.reload();
  }

  /* ------------------------------------------------------------------
   * 20261112c：运行时版本自检（专治华为浏览器强缓存入口 HTML）
   * 现象：线上已部署新版，浏览器却仍加载旧 index.html → 旧 auth-boot.js → 旧 app.js，
   *       于是「代码已修、页面还是旧逻辑」（例如跨站重合榜混入时间段外的新闻）。
   * 做法：以 no-store 重新取一份 auth-boot.js，解析服务端的 ASSET_V；
   *       与本页加载时的版本不一致，就带新版本 query 自动重载一次。
   *       sessionStorage 保证同一版本在本会话只重载一次，不会死循环。
   * 注意：只有包含本逻辑的版本才具备自检能力；从本版起后续升级不再需要手动强刷。
   * ------------------------------------------------------------------ */
  function checkAssetVersion() {
    try {
      if (!global.fetch || !global.sessionStorage || !global.location) return;
      var vc = Date.now();
      // 20261226c：自检 fetch 原来只走相对路径（github.io 同源），国内链路慢/超时时
      //   静默失败 → 旧缓存用户（如 ?v=20261205b）长期停在旧版，跑旧的重计算逻辑
      //   （旧版未做分片细化/9天池/4路精简），页面出来后主线程长帧 → 「此页面没有响应、
      //   能滑不能点」。改为与业务脚本一致：加速域名优先（带 5s 超时），失败/超时回退同源，
      //   确保旧缓存用户下一次打开都能可靠升级到最新版。纯启动链路可靠性，不改任何业务口径。
      var urls = [ACCEL_BASE + 'js/auth-boot.js?_vc=' + vc,
                  'js/auth-boot.js?_vc=' + vc];
      function tryOne(i) {
        if (i >= urls.length) return;
        var opt = { cache: 'no-store' };
        if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) opt.signal = AbortSignal.timeout(5000);
        fetch(urls[i], opt)
          .then(function (r) { return r && r.ok ? r.text() : null; })
          .then(function (txt) {
            if (!txt) { tryOne(i + 1); return; }
            var m = /var\s+ASSET_V\s*=\s*'([^']+)'/.exec(txt);
            var latest = m && m[1];
            if (!latest) { tryOne(i + 1); return; }
            if (latest === ASSET_V) return;
            var key = 'snt-asset-reload-' + latest;
            if (sessionStorage.getItem(key)) return;
            sessionStorage.setItem(key, '1');
            var loc = global.location;
            loc.replace(loc.pathname + '?v=' + encodeURIComponent(latest) + (loc.hash || ''));
          })
          .catch(function () { tryOne(i + 1); });
      }
      tryOne(0);
    } catch (e) { /* 隐私模式禁用存储：跳过自检 */ }
  }

  global.AuthUI = {
    start: start,
    logout: logout,
    addAccount: addAccount,
    switchAccount: switchAccount,
    enterApp: enterApp,
    enterGuest: enterGuest,
    leaveGuest: leaveGuest,
    showForm: showForm,
    /** 业务层（app.js）在就绪后取走待导入的注册申请码 */
    takePendingImport: takePendingImport,
    /** 业务层在就绪后注册「收到导入链接」的回调（页面未重载时走这条路） */
    setImportHandler: setImportHandler,
    ASSET_V: ASSET_V,
    APP_SCRIPTS: APP_SCRIPTS
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { start(); checkAssetVersion(); });
  } else {
    start();
    checkAssetVersion();
  }
})(typeof window !== 'undefined' ? window : globalThis);
