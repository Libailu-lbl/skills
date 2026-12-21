/* =========================================================
   app.js — 启动与统一刷新入口
   ────────────────────────────────────────────────────────
   架构（严格遵守单向调用，杜绝渲染函数互相调用成环）：

     数据层 store / api
        ↑
     计算层 metrics.summarize()   ← 只算一次，结果放 state.summary
        ↑
     装配层 refreshAll()          ← 唯一刷新入口
        ↓
     视图层 views.xxx.render()    ← 只读 state.summary，不取数、不互调

   任何交互（点按钮、改筛选、推进状态）都只允许：
     改数据 → 调 refreshAll() 或 reload()
   绝不允许在某个 render() 内部直接调用另一个 render()。

   单机离线版：无数据源切换、无模拟故障开关、无示例数据；
   顶栏只保留真实可用的操作（导出 / 导入 / 清空 / 设置 / 角色）。
   ========================================================= */
window.SD = window.SD || {};

SD.app = (function () {
  var U = SD.utils;

  /* ---------------- 筛选默认值（★ 第二批 #4） ----------------
     首次启动与导入备份都从这一份整体重建。以前导入后只重建 4 个命名空间（todoKind/hazard/insp/cert），
     dashboard / notice / training / specPermit / specPersonnel / devicePersonnel / keyWorks /
     shift / violation / report 全丢成 undefined —— 视图虽然能懒初始化一部分字段，但看板选的月份、
     工作看板的筛选、交接班的日期/班次都会莫名回到默认，和「切页保留」的承诺不一致。 */
  function defaultFilters() {
    var today = U.today();
    var Y = today.slice(0, 4), YM = today.slice(0, 7);
    var shiftCfg = (SD.CONFIG.shiftLog && SD.CONFIG.shiftLog.shifts) || [{ v: 'day' }];
    return {
      todoKind: 'all',
      hazard: { status: 'all', severity: 'all', type: 'all', dept: 'all', q: '', year: Y },
      insp: { range: 'week', q: '', year: Y },
      training: { status: 'all', q: '', year: Y },
      specPermit: { status: 'all', q: '', month: YM },
      specPersonnel: { status: 'all', q: '' },
      devicePersonnel: { status: 'all', q: '' },
      notice: { q: '', year: Y },
      todo: { q: '' },
      cert: { level: 'all' },
      violation: { q: '', year: Y, from: '', to: '' },
      shift: { date: today, shift: (shiftCfg[0] || {}).v || 'day', month: YM },
      keyWorks: { q: '', owner: '', cat: '', pri: '', over: false },
      dashboard: { mode: 'month', ym: YM, depts: [], deptsInited: false, scopeSeen: '' },
      report: { daily: today, weekly: today }
    };
  }

  /* ---------------- 全局状态 ---------------- */
  var state = {
    loading: true,        // 首次取数中
    error: null,          // 取数失败原因
    data: null,           // 原始数据集
    summary: null,        // metrics.summarize 的结果
    filters: defaultFilters(),
    sort: {
      hazard: { key: 'priority', dir: 'asc' },
      insp: { key: 'scheduledDate', dir: 'asc' },
      training: { key: 'startDate', dir: 'asc' },
      specPermit: { key: 'status', dir: 'asc' },
      specPersonnel: { key: '_daysLeft', dir: 'asc' },
      devicePersonnel: { key: '_daysLeft', dir: 'asc' },
      notice: { key: 'smart', dir: 'desc' },
      todo: { key: 'priority', dir: 'asc' }
    },
    pending: null         // 跳转时携带的参数（如 openDialog）
  };

  var els = {};

  /* ---------------- 取数 ---------------- */
  function load() {
    state.loading = true;
    state.error = null;
    refreshAll();

    SD.api.fetchAll().then(function (data) {
      state.data = data || {};
      state.summary = SD.metrics.summarize(state.data);
      state.loading = false;
      state.error = null;
      refreshAll();
    }, function (e) {
      state.loading = false;
      state.error = (e && e.message) ? e.message : '未知错误';
      refreshAll();
    });
  }

  /** 写操作后重新取数（保证界面与数据源一致） */
  function reload() { load(); }

  /* ---------------- 导航计数徽标 ---------------- */
  function navCounts() {
    var s = state.summary;
    if (!s) return {};
    var c = {};
    c.todo = { n: s.todos.length, cls: s.overdueCount ? 'alert' : '', title: '待办事项（隐患 / 巡检 / 作业票 / 培训未完成项）' };
    c.hazard = { n: s.openCount, cls: s.overdueCount ? 'alert' : '', title: '未闭环隐患' };
    if (s.todayInspections.length) {
      c.inspection = { n: s.todayInspections.length, cls: 'warn', title: '今日待执行巡检' };
    }
    // 培训徽标：进行中 + 未开始（提醒排期与跟课）
    var trainOpen = (s.trainings || []).filter(function (t) {
      return t.status === 'ongoing' || t.status === 'planned';
    }).length;
    if (trainOpen) {
      c.training = { n: trainOpen, cls: 'warn', title: '进行中 + 未开始的培训' };
    }
    // 特种作业：人员资质预警（已过期 + 待复审）+ 待审批作业票
    var specialRisk = (s.specialPersonnelSummary.expired + s.specialPersonnelSummary.pending_review) + s.permitSummary.pending;
    if (specialRisk) {
      c.special = {
        n: specialRisk,
        cls: s.specialPersonnelSummary.expired ? 'alert' : 'warn',
        title: '特种作业：人员资质预警 ' + (s.specialPersonnelSummary.expired + s.specialPersonnelSummary.pending_review) +
               ' 项 · 待审批作业票 ' + s.permitSummary.pending + ' 张'
      };
    }
    return c;
  }

  /* ---------------- 无权限占位页 ---------------- */
  function forbiddenState(route) {
    var role = SD.auth.roleInfo();
    var box = U.h(
      '<section class="card forbidden-card">' +
        '<div class="fb-ico">' + SD.icons.get('lock', 30) + '</div>' +
        '<h3>无访问权限</h3>' +
        '<p class="t-2">「' + U.esc(route ? route.name : '该模块') + '」需要 <b>特种作业</b> 权限，' +
          '当前角色「' + U.esc(role.name) + '」无权访问。</p>' +
        '<p class="t-3 t-sm">' + U.esc(role.desc || '') + '</p>' +
        '<div class="actions"></div>' +
      '</section>'
    );
    // 仅当受限角色时，给出「切换为安全员」的快捷修复入口
    if (!SD.auth.can('special.view')) {
      var btn = U.h('<button class="btn primary">' + SD.icons.get('shield', 16) + '切换为「安全员（全权）」</button>');
      btn.addEventListener('click', function () {
        /* ★ 第二批 #5：原来是直接 SD.auth.set('safety_officer')（免密），以前靠写守卫误伤 .btn.primary 拦着；
           守卫改成显式 data-write 后必须补回正当流程 —— 走六位密码解锁弹窗 */
        if (!SD.auth.can('data.write')) {
          openPinDialog({ title: '输入密码切换为安全员', desc: '「特种作业」模块需要安全员权限，输入六位密码解锁。' });
          return;
        }
        SD.auth.set('safety_officer');
        syncRoleUI();
        U.toast('已切换为安全员，权限已恢复', 'ok');
        refreshAll();
      });
      box.querySelector('.actions').appendChild(btn);
    }
    return box;
  }

  /* ---------------- 统一刷新入口 ---------------- */
  /** 记下当前聚焦的视图内控件（★ 第四批 #13 扩展）
      原来只认带 data-keep-focus 的搜索框；现在：
        · 带 data-keep-focus 的控件（搜索框 / 排序下拉 / 月份框 / 日期框…）按 key 记；
        · 视图内任何有 id 的控件（如 #rptDate）按 id 兜底记；
        · 光标位置只在支持选区的控件上记（select / button 的 selectionStart 为 undefined）。 */
  function captureFocus() {
    var ae = document.activeElement;
    if (!ae || ae === document.body) return null;
    if (!els.view || !els.view.contains(ae)) return null;   // 弹窗 / 菜单内的焦点由各自关闭时归还
    var key = (ae.dataset && ae.dataset.keepFocus) || '';
    var id = ae.id || '';
    if (!key && !id) return null;
    return {
      key: key,
      id: id,
      start: ae.selectionStart == null ? null : ae.selectionStart,
      end: ae.selectionEnd == null ? null : ae.selectionEnd
    };
  }
  /** 重渲析后把聚焦还给同一个控件（先按 data-keep-focus，找不到再按 id）。
      否则：在搜索框打字 → 停顿 250ms 触发 ctx.refresh() → 整个视图 DOM 重建 →
      新输入框虽然文字从 f.q 恢复，聚焦却丢了，表现为「没法连续输入」。 */
  function restoreFocus(f) {
    if (!f || !els.view) return;
    var el = null;
    if (f.key) el = els.view.querySelector('[data-keep-focus="' + f.key + '"]');
    if (!el && f.id) {
      var byId = document.getElementById(f.id);
      if (byId && els.view.contains(byId)) el = byId;
    }
    if (!el || typeof el.focus !== 'function') return;
    try { el.focus(); } catch (e) { return; }
    if (f.start != null) { try { el.setSelectionRange(f.start, f.end); } catch (e) {} }
  }

  function refreshAll() {
    syncRolePill();   // 角色徽标随每次刷新同步
    state._memo = {}; // ★ 2026-12-21 第三批 #7：视图单次渲染内的结果缓存，每次刷新作废
    var focus = captureFocus();
    renderView();
    restoreFocus(focus);
  }

  /* ---------------- 渲染兜底（★ 第二批 #3） ----------------
     以前 view.render / view.sub 一抛错，整个 #view 就停在半截（或空白），用户只看到白屏，
     也不知道去哪反馈。现在：出错只把这一个页面换成错误态（带原因 + 重试 + 导出诊断信息），
     导航 / 顶栏其它功能照常可用，切到别的页面不受影响。 */

  var activeRouteId = 'overview';

  /** 诊断快照：只放定位用信息（路由/错误/堆栈/角色/数据条数/存储版本），不导出业务正文与照片 */
  function renderDiag(err, id) {
    var counts = {};
    try {
      var d = state.data || {};
      Object.keys(d).forEach(function (k) { if (Array.isArray(d[k])) counts[k] = d[k].length; });
    } catch (e) {}
    return {
      at: new Date().toISOString(),
      route: id,
      routeName: (SD.router.find(id) || {}).name || '',
      role: (SD.auth && SD.auth.current) ? SD.auth.current() : '',
      message: err && err.message ? String(err.message) : String(err),
      stack: err && err.stack ? String(err.stack).split('\n').slice(0, 12).join('\n') : '',
      userAgent: (typeof navigator !== 'undefined' && navigator.userAgent) || '',
      storageRev: (SD.store && typeof SD.store.rev === 'function') ? SD.store.rev() : null,
      dataCounts: counts
    };
  }

  /** 一键导出诊断信息：优先下载 JSON；环境不支持下载（内嵌预览 / 测试）则弹窗给可复制的文本 */
  function exportDiag(info) {
    var text = JSON.stringify(info, null, 2);
    var name = 'safety-desk-diag-' + U.today() + '.json';
    try {
      if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        var url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        var a = document.createElement('a');
        a.href = url; a.download = name; a.hidden = true;
        document.body.appendChild(a); a.click();
        setTimeout(function () {
          try { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); } catch (e) {}
        }, 800);
        U.toast('诊断信息已导出：' + name, 'ok');
        return true;
      }
    } catch (e) {}
    SD.comp.dialog.open({
      title: '诊断信息（可全选复制给维护人员）', width: 640, readonly: true, hideCancel: true, okText: '关闭',
      body: '<div><p class="t-3 t-sm mb-6">当前环境不支持直接下载文件，复制下面这段文字即可。</p>' +
            '<textarea class="input" id="diagTxt" rows="14" readonly aria-label="诊断信息">' + U.esc(text) + '</textarea></div>'
    });
    return false;
  }

  function renderErrorView(err, id) {
    U.clear(els.view);
    var viewName = (SD.router.find(id) || {}).name || id;
    var box = SD.comp.state.build('error', {
      title: '页面渲染失败（' + viewName + '）',
      desc: '「' + viewName + '」渲染时出错：' + ((err && err.message) || err) +
            '。你的数据已保存在本机，可先重试；也可先切到其它页面继续使用。',
      retry: function () { refreshAll(); }
    });
    var acts = box.querySelector('.state-actions');
    if (acts) {
      var dBtn = U.h('<button type="button" class="btn ghost">' + SD.icons.get('download', 15) + '导出诊断信息</button>');
      dBtn.addEventListener('click', function () {
        try { exportDiag(renderDiag(err, id)); }
        catch (e) { U.toast('诊断信息导出失败：' + ((e && e.message) || e), 'err'); }
      });
      acts.appendChild(dBtn);
    }
    els.view.appendChild(box);
  }

  function renderView() {
    try {
      activeRouteId = SD.router.current();
      renderViewInner(activeRouteId);
    } catch (err) {
      try { renderErrorView(err, activeRouteId); }
      catch (e2) { try { U.clear(els.view); } catch (e3) {} }
      try { if (window.console && console.error) console.error('[renderView]', err); } catch (e4) {}
    }
  }

  function renderViewInner(id) {
    var view = SD.views[id];
    if (!view) { id = 'overview'; activeRouteId = id; view = SD.views.overview; }

    var s = state.summary;

    // 1) 导航（含计数徽标）
    SD.router.renderNav(els, id, navCounts());
    SD.router.bindMore();

    // 1.5) 使用频率：**用户主动切页**才 +1，随后重排「常用功能」
    //      首屏自动落到默认页不算使用（那不是用户的选择，也算进去会把「安全概览」永久顶在第一）；
    //      同一页反复刷新 / 重绘不重复计。
    if (lastCountedId === null) {
      lastCountedId = id;
    } else if (lastCountedId !== id) {
      lastCountedId = id;
      if (SD.usage) SD.usage.bump(id);
    }
    renderSidebarQuick();

    // 2) 顶部标题
    if (els.title) els.title.textContent = view.name;
    if (els.sub) {
      els.sub.textContent = state.loading ? '加载中…'
        : (state.error ? '数据加载失败' : (typeof view.sub === 'function' ? view.sub(s, state) : ''));
    }

    // 3) 内容区三态：加载中 / 失败 / 正常
    U.clear(els.view);

    if (state.loading) {
      els.view.appendChild(SD.comp.state.skeleton(4, 3));
      return;
    }
    if (state.error) {
      els.view.appendChild(SD.comp.state.build('error', {
        title: '数据加载失败',
        desc: state.error + '。你的改动都已保存在本机，可稍后重试。',
        retry: function () { load(); }
      }));
      return;
    }
    if (!s) {
      els.view.appendChild(SD.comp.state.build('empty', { title: '暂无数据' }));
      return;
    }

    // 3.5) 权限门禁：路由声明了 perm 且当前角色无权 → 统一渲染无权限页
    var route = SD.router.find(id);
    if (route && route.perm && !SD.auth.can(route.perm)) {
      els.view.appendChild(forbiddenState(route));
      return;
    }

    // 4) 正常渲染（视图只读 ctx，不反向调用其它视图）
    var ctx = {
      state: state,
      summary: s,
      go: go,
      refresh: refreshAll,     // 只重绘，不取数
      reload: reload,          // 重新取数后重绘
      completeTodo: completeTodo,
      exportData: exportData
    };
    view.render(els.view, ctx);

    // 5) 处理跳转携带的参数（如「登记隐患」直达弹窗）
    if (state.pending) {
      var p = state.pending;
      state.pending = null;
      if (id === 'hazard') {
        if (p.status) state.filters.hazard.status = p.status;
        if (p.openDialog) {
          SD.views.hazard.openCreate(ctx, s);
        } else if (p.status) {
          refreshAll();
        }
      }
    }
  }

  /* ---------------- 跳转 ---------------- */
  function go(route, params) {
    state.pending = params || null;
    SD.router.go(route);
  }

  /* ---------------- 待办「标记完成」 ----------------
     ★ 2026-12-21 第三批 #6 起：**先接口、成功后 reload**。不再先按本地规则改内存
     （乐观镜像），也不做整包 U.clone 快照回滚 —— 接口失败时数据尚未被改过，
     只需 toast 提示，不存在需要回滚的脏数据。
     四类单据各走各的状态机（2026-10-24 起待办覆盖四类全部未完成项）：
       隐患   → 按状态机推进一步（待整改→整改中→待验收→已闭环）
       巡检   → 直接标记完成（补默认执行记录）
       作业票 → 按状态机推进（草稿→待审批→已批准→作业中→已完工；批准自动写审批人）
       培训   → 直接标记已完成 */
  /* 上一次计过使用次数的页面：避免同一页反复 refreshAll 把次数刷上去 */
  var lastCountedId = null;

  function completeTodo(item) {
    var s = state.summary;
    if (!s) return;

    /* ★ 2026-12-21 第三批 #6/#9：
       · 不再整包 U.clone 做回滚快照，也不先在本地改一遍再让数据层改第二遍 ——
         fetchAll 起改为直接读 store 数据，乐观镜像会落到同一对象上导致重复流转；
       · 统一先调 api（本机实现是微任务级返回），成功后再重算并刷新；失败时数据
         尚未被改过，只需提示，不需要「整体回滚」；
       · 状态名 / 作业票流转表改读 metrics 的唯一来源，删掉本文件副本。 */
    function done(msg) { U.toast(msg, 'ok'); reload(); }
    function fail(e) { U.toast((e && e.message) ? e.message : '操作失败', 'err'); }

    if (item.kind === 'inspection') {
      var t = findById(state.data.inspections, item.ref.id);
      if (!t) return U.toast('任务不存在', 'err');
      /* ★ 2026-11-12：不传 hazardCount（传 0 会把用户填过的条数清零）；
         多部门单的「现场情况」按明细合成，避免一键完成把已有描述盖成「无异常项」。 */
      var findings = '现场正常，无异常项';
      if (t.problems && t.problems.length) {
        var parts = t.problems.filter(function (p) { return p.content; }).map(function (p) {
          return (p.dept ? p.dept + '：' : '') + p.content;
        });
        if (parts.length) findings = parts.join('；');
      }
      SD.api.completeInspection(t.id, { findings: findings, signedBy: t.executor })
        .then(function () { done('巡检已标记完成'); }, fail);
      return;
    }

    if (item.kind === 'permit') {
      var p = findById(state.data.workPermits, item.ref.id);
      if (!p) return U.toast('作业票不存在', 'err');
      var to = SD.metrics.permitNext(p.status);
      if (!to) return U.toast('该作业票已完工，无需再处理');
      var patch = { status: to };
      if (to === 'approved') {
        patch.approvedBy = SD.CONFIG.operatorName;
        patch.approvedAt = s.today + ' ' + new Date().toTimeString().slice(0, 5);
      }
      SD.api.updateWorkPermit(p.id, patch)
        .then(function () {
          /* 文案沿用原提示「作业票已批准」；其余动作直接取公共动作名 */
          done('作业票已' + (to === 'approved' ? '批准' : SD.metrics.PERMIT_ACTION_NAME[to]));
        }, fail);
      return;
    }

    if (item.kind === 'training') {
      var tr = findById(state.data.trainings, item.ref.id);
      if (!tr) return U.toast('培训不存在', 'err');
      SD.api.updateTraining(tr.id, { status: 'done' })
        .then(function () { done('培训已标记完成'); }, fail);
      return;
    }

    // 隐患类：按状态机推进一步
    var h = findById(state.data.hazards, item.ref.id);
    if (!h) return U.toast('隐患不存在', 'err');
    var next = SD.metrics.nextStatus(h.status);
    if (!next) return U.toast('该隐患已闭环，无需再处理');
    SD.api.advanceHazard(h.id, next, { note: '待办区一键推进' })
      .then(function () { done('已推进到「' + SD.metrics.hazardStatusName(next) + '」'); }, fail);
  }

  function findById(arr, id) {
    if (!arr) return null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }

  /* ---------------- 导出备份 ---------------- */
  function exportData() {
    /* ★ 2026-11-10：受限模式不许导出备份（整份数据一个文件就能全带走）。
       顶栏齿轮的菜单项做成「可点 → 先输密码 → 再导出」，与相邻的「导入」同一套交互。 */
    if (!SD.auth.canExport()) return SD.auth.denyExport();
    var text = SD.store.exportJSON();
    var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = (SD.store.getSettings().appName || '安全员工作台') + '备份-' + U.today() + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    U.toast('已导出 JSON 备份', 'ok');
  }

  /* ---------------- 工作台外观（左上角图标 + 名称） ---------------- */
  var BRAND_ICONS = ['shield', 'helmet', 'flame', 'zap', 'award', 'clipboard', 'building', 'layers', 'target', 'wrench', 'book', 'printer'];

  function iconHtml(key, size) {
    try { return SD.icons.get(key, size || 20) || ''; } catch (e) { return ''; }
  }

  /** 把设置里的图标 / 名称 / 副标题渲染到左上角与浏览器标签 */
  function applyBrand() {
    var s = SD.store.getSettings();
    if (els.appName) els.appName.textContent = s.appName;
    if (els.appSub) els.appSub.textContent = s.appSub;
    document.title = s.appName;

    var mark = els.appMark;
    if (!mark) return;
    var ic = s.appIcon || 'shield';
    if (String(ic).indexOf('data:') === 0) {
      U.clear(mark);
      var img = document.createElement('img');
      img.alt = '';
      img.src = ic;
      mark.appendChild(img);
    } else {
      var html = iconHtml(ic, 20) || iconHtml('shield', 20);
      if (html) mark.innerHTML = html;
    }
    mark.setAttribute('data-icon', String(ic).indexOf('data:') === 0 ? 'custom' : ic);
  }

  /** 上传的图片缩到 96×96 的 PNG dataURL（图标不该把备份文件拖大） */
  function shrinkIcon(file, cb) {
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        try {
          var cv = document.createElement('canvas');
          cv.width = 96; cv.height = 96;
          var ctx = cv.getContext('2d');
          if (!ctx) return cb(null);
          var k = Math.min(96 / img.width, 96 / img.height);
          var w = Math.max(1, Math.round(img.width * k));
          var h = Math.max(1, Math.round(img.height * k));
          ctx.clearRect(0, 0, 96, 96);
          ctx.drawImage(img, Math.round((96 - w) / 2), Math.round((96 - h) / 2), w, h);
          cb(cv.toDataURL('image/png'));
        } catch (e) { cb(null); }
      };
      img.onerror = function () { cb(null); };
      img.src = String(fr.result);
    };
    fr.onerror = function () { cb(null); };
    fr.readAsDataURL(file);
  }

  /** 「工作台外观」弹窗：图标（内置 12 个 / 上传图片）+ 名称 + 副标题 */
  function openSettings() {
    var cur = SD.store.getSettings();
    var picked = cur.appIcon || 'shield';

    var body = U.h('<div class="form-grid">' +
      '<div class="field"><span class="lbl">工作台图标</span>' +
        '<div class="brand-pick js-pick"></div>' +
        '<div class="brand-up"><label class="btn sm ghost js-up">上传图片<input type="file" accept="image/*" hidden></label>' +
        '<span class="t-3 t-sm">正方形效果最好，会自动缩到 96×96</span></div>' +
      '</div>' +
      '<label class="field"><span class="lbl">工作台名称</span>' +
        '<input class="input" id="setName" maxlength="20" value="' + U.esc(cur.appName) + '" placeholder="如：梦百合 EHS 台">' +
      '</label>' +
      '<label class="field"><span class="lbl">副标题</span>' +
        '<input class="input" id="setSub" maxlength="30" value="' + U.esc(cur.appSub) + '" placeholder="如：日常安全办公">' +
      '</label>' +
      '<p class="t-3 t-sm mt-2">左上角的图标和文字都能点开这里；名称同时作为浏览器标签名，随「导出」一起备份。</p>' +
    '</div>');

    var pick = body.querySelector('.js-pick');
    function paintPick() {
      U.clear(pick);
      if (String(picked).indexOf('data:') === 0) {
        var cu = U.h('<button class="brand-ico is-on" data-icon="custom" title="自定义图片">' +
          '<img alt="" src="' + picked + '"></button>');
        pick.appendChild(cu);
      }
      BRAND_ICONS.forEach(function (k) {
        pick.appendChild(U.h('<button class="brand-ico' + (k === picked ? ' is-on' : '') +
          '" data-icon="' + k + '" title="' + k + '">' + iconHtml(k, 18) + '</button>'));
      });
    }
    paintPick();

    pick.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.brand-ico') : null;
      if (!b) return;
      picked = b.getAttribute('data-icon');
      paintPick();
    });

    var upInput = body.querySelector('.js-up').querySelector('input');
    upInput.addEventListener('change', function () {
      var f = upInput.files && upInput.files[0];
      if (!f) return;
      shrinkIcon(f, function (dataUrl) {
        if (!dataUrl) { U.toast('这张图片读不了，换一张 JPG / PNG 试试', 'err'); return; }
        picked = dataUrl;
        paintPick();
        U.toast('已选好自定义图标，点保存生效', 'ok');
      });
      upInput.value = '';
    });

    var dlg = SD.comp.dialog.open({
      title: '工作台外观',
      width: 480,
      body: body,
      okText: '保存',
      hint: '名称不能为空',
      onOk: function (modal) {
        var name = (modal.querySelector('#setName').value || '').trim();
        var sub = (modal.querySelector('#setSub').value || '').trim();
        if (!name) return '工作台名称不能为空';
        SD.store.setSettings({ appName: name, appSub: sub, appIcon: picked });
        applyBrand();
        U.toast('已更新工作台外观', 'ok');
      }
    });
    if (dlg && dlg.el) dlg.el.setAttribute('data-auth', '1');
  }

  /* ---------------- 六位密码：解锁 / 修改 ---------------- */
  /** 受限 → 安全员：输入六位密码 */
  function openPinDialog(opts) {
    opts = opts || {};
    var body = U.h('<div class="form-grid">' +
      '<p class="t-2 t-sm mb-2">' +
        U.esc(opts.desc || '输入六位安全员密码解锁。本次打开有效，关掉页面再进仍是受限。') + '</p>' +
      '<label class="field"><span class="lbl">安全员密码（6 位数字）</span>' +
        '<input class="input pin-input" id="pinInput" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="••••••">' +
      '</label>' +
      '<p class="t-3 t-sm js-pin-hint"></p>' +
    '</div>');

    var dlg = SD.comp.dialog.open({
      title: opts.title || '进入安全员权限',
      width: 420,
      body: body,
      okText: '解锁',
      onOk: function (modal) {
        var v = (modal.querySelector('#pinInput').value || '').trim();
        if (!/^\d{6}$/.test(v)) return '请输入 6 位数字';
        var r = SD.auth.unlock(v);
        if (!r.ok) return r.msg;
        syncRoleUI();
        refreshAll();
        U.toast('已进入安全员权限', 'ok');
        if (typeof opts.onOk === 'function') opts.onOk();
      }
    });
    if (dlg && dlg.el) dlg.el.setAttribute('data-auth', '1');

    var hint = body.querySelector('.js-pin-hint');
    if (hint) {
      hint.textContent = SD.auth.usingDefaultPin()
        ? '还没改过密码：默认 123456，进去后请在「设置 → 密码设置」里改掉'
        : '忘记密码没有找回入口：只能清空站点数据（会丢本机数据，先导出备份）';
    }
    var inp = body.querySelector('#pinInput');
    setTimeout(function () { try { inp.focus(); } catch (e) {} }, 60);
    return dlg;
  }

  /** 修改密码（需先解锁为安全员） */
  function openPwdDialog() {
    if (!SD.auth.can('settings.write')) {
      openPinDialog({ title: '先解锁再改密码', onOk: openPwdDialog });
      return;
    }
    var needOld = SD.auth.hasPin();
    var body = U.h('<div class="form-grid">' +
      (needOld ? '<label class="field"><span class="lbl">原密码</span>' +
        '<input class="input" id="pwOld" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="6 位数字"></label>' : '') +
      '<label class="field"><span class="lbl">新密码（6 位数字）</span>' +
        '<input class="input" id="pwNew" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="6 位数字"></label>' +
      '<label class="field"><span class="lbl">再输一次</span>' +
        '<input class="input" id="pwNew2" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="6 位数字"></label>' +
      '<p class="t-3 t-sm">' + (needOld ? '' : '现在用的是默认密码 123456。') +
        '密码只存本机（加盐摘要）；换浏览器或清站点数据后回到默认。</p>' +
      /* ---- 清空数据专用密码（与登录密码分开） ---- */
      '<hr class="form-sep">' +
      '<p class="t-2 t-sm">清空数据专用密码：<b>「清空数据」这类不可撤销的操作</b>专用，' +
        '与上面的登录密码相互独立。' +
        (SD.auth.hasPurgePin() ? '' : '现在用的是默认 <b>' + SD.auth.DEFAULT_PURGE_PIN + '</b>，建议改掉。') + '</p>' +
      '<label class="field"><span class="lbl">新的专用密码（6 位数字，留空 = 不改）</span>' +
        '<input class="input" id="pwPurge" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="留空表示不改"></label>' +
      '<label class="field"><span class="lbl">再输一次专用密码</span>' +
        '<input class="input" id="pwPurge2" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="留空表示不改"></label>' +
    '</div>');

    var dlg = SD.comp.dialog.open({
      title: '密码设置',
      width: 430,
      body: body,
      okText: '保存密码',
      onOk: function (modal) {
        if (needOld) {
          var old = (modal.querySelector('#pwOld').value || '').trim();
          if (!SD.auth.verifyPin(old)) return '原密码不正确';
        }
        var a = (modal.querySelector('#pwNew').value || '').trim();
        var b = (modal.querySelector('#pwNew2').value || '').trim();
        if (!/^\d{6}$/.test(a)) return '新密码必须是 6 位数字';
        if (a !== b) return '两次输入不一致';
        if (a === SD.auth.DEFAULT_PIN) return '别再用 123456，换一个';

        /* 专用密码：留空 = 不改；填了就必须合法且两次一致 */
        var p1 = (modal.querySelector('#pwPurge').value || '').trim();
        var p2 = (modal.querySelector('#pwPurge2').value || '').trim();
        if (p1 || p2) {
          if (!/^\d{6}$/.test(p1)) return '清空专用密码必须是 6 位数字';
          if (p1 !== p2) return '两次输入的专用密码不一致';
          if (p1 === a) return '专用密码不能与登录密码相同';
        }

        var r = SD.auth.setPin(a);
        if (!r.ok) return r.msg;
        var msg2 = '';
        if (p1) {
          var r2 = SD.auth.setPurgePin(p1);
          if (!r2.ok) return r2.msg;
          msg2 = '，清空专用密码也已更新';
        }
        U.toast('密码已更新，下次进入用新密码解锁' + msg2, 'ok');
      }
    });
    if (dlg && dlg.el) dlg.el.setAttribute('data-auth', '1');
  }

  /* ---------------- 清空数据：必须输专用密码 ---------------- */
  /**
   * 破坏性操作专用：清空前必须输入「清空数据专用密码」（与登录密码相互独立）。
   * 密码错误 → **不执行**，弹窗不关、顶部红字给出明确提示，数据一点不动。
   * @param {object} opts { onDone } 成功后回调（默认重新加载数据）
   */
  function openPurgeDialog(opts) {
    opts = opts || {};
    var isBlank = !!SD.initial;        // 空白版 = 清成空白；示例版 = 恢复出厂示例
    var body = U.h('<div class="form-grid">' +
      '<p class="t-2 t-sm mb-4">' +
        (isBlank
          ? '这会把本机录入的<strong>全部数据清空</strong>，且<strong>无法撤销</strong>。建议先「导出备份」。'
          : '这会丢弃你在本机做的<strong>全部改动</strong>（隐患、巡检、培训、台账…），恢复成出厂示例数据。建议先「导出备份」。') +
      '</p>' +
      '<label class="field"><span class="lbl">清空数据专用密码（6 位数字）</span>' +
        '<input class="input pin-input js-purge-inp" type="password" inputmode="numeric" maxlength="6" ' +
        'autocomplete="off" placeholder="••••••"></label>' +
      '<p class="t-3 t-sm js-purge-hint"></p>' +
    '</div>');

    var dlg = SD.comp.dialog.open({
      title: '清空数据（需专用密码）',
      width: 460,
      danger: true,
      okText: '验证并清空',
      body: body,
      onOk: function (modal) {
        var v = (modal.querySelector('.js-purge-inp').value || '').trim();
        if (!/^\d{6}$/.test(v)) return '请输入 6 位数字的专用密码';
        if (!SD.auth.verifyPurge(v)) return '专用密码不正确：已阻止清空，数据没有任何改动';
        SD.store.reset();
        U.toast(isBlank ? '已清空全部数据（空白初始状态）' : '已清空并恢复为示例数据', 'ok');
        if (typeof opts.onDone === 'function') opts.onDone();
        else load();
      }
    });
    if (dlg && dlg.el) dlg.el.setAttribute('data-auth', '1');

    var hint = body.querySelector('.js-purge-hint');
    if (hint) {
      hint.innerHTML = SD.auth.hasPurgePin()
        ? '这是专用的破坏性操作密码，与登录密码分开保存（本机加盐摘要）。'
        : '还没改过专用密码：默认 <b>' + SD.auth.DEFAULT_PURGE_PIN +
          '</b>，建议到「设置 → 密码设置」里改掉。';
    }
    var inp = body.querySelector('.js-purge-inp');
    setTimeout(function () { try { inp.focus(); } catch (e) {} }, 60);
    return dlg;
  }

  /* ---------------- 空闲自动退回受限（默认 30 分钟无操作） ---------------- */
  var IDLE = { last: 0, timer: null };
  function idleLockMs() {
    var m = SD.CONFIG && SD.CONFIG.security ? SD.CONFIG.security.idleLockMin : 30;
    m = Number(m);
    return (isFinite(m) && m > 0) ? m * 60000 : 0;   // 0 / 负数 = 关闭自动锁定
  }
  /** 有任何操作就把「最后活动时间」刷新（只记录时间戳，开销可忽略） */
  function noteActivity() { IDLE.last = Date.now(); }
  /**
   * 检查是否已经闲置超时 → 自动退回受限模式。
   * 只在「安全员」状态下生效（受限本来就没权限，不用再锁）。
   * @returns {boolean} 是否刚刚因超时被锁
   */
  function checkIdle() {
    var ms = idleLockMs();
    if (!ms) return false;
    if (SD.auth.current() !== 'safety_officer') { IDLE.last = Date.now(); return false; }
    if (!IDLE.last) { IDLE.last = Date.now(); return false; }
    if (Date.now() - IDLE.last < ms) return false;
    SD.auth.lock();
    syncRoleUI();
    refreshAll();
    U.toast('已连续 ' + Math.round(ms / 60000) + ' 分钟无操作，自动退回受限模式；继续改数据请重新输入密码', 'err');
    return true;
  }
  function startIdleWatch() {
    noteActivity();
    var EVS = ['mousedown', 'pointerdown', 'touchstart', 'keydown', 'wheel', 'scroll'];
    EVS.forEach(function (ev) {
      try { document.addEventListener(ev, noteActivity, { passive: true, capture: true }); }
      catch (e) { document.addEventListener(ev, noteActivity, true); }
    });
    // 切回页面时立刻补一次判定（后台标签页的定时器会被浏览器节流）
    document.addEventListener('visibilitychange', function () { if (!document.hidden) checkIdle(); });
    if (IDLE.timer) clearInterval(IDLE.timer);
    IDLE.timer = setInterval(checkIdle, 15000);   // 每 15s 查一次
  }

  /* ---------------- 设置齿轮菜单 ---------------- */
  function closeGear() {
    if (!els.gearMenu || !els.gearBtn) return;
    els.gearMenu.hidden = true;
    els.gearBtn.setAttribute('aria-expanded', 'false');
  }

  function toggleGear(open) {
    if (!els.gearMenu || !els.gearBtn) return;
    var willOpen = (open == null) ? !!els.gearMenu.hidden : !!open;
    els.gearMenu.hidden = !willOpen;
    els.gearBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  }

  /* ---------------- 受限模式：拦下所有写操作 ---------------- */
  /* ★ 第二批 #5：写操作守卫只认显式 data-write。
     以前用「.btn.primary / .btn.danger / [data-act=edit|del] / .sl-ev-add ...」靠样式与命名猜：
       · 会误伤：错误态的「重试」、只读弹窗的「关闭」、受限模式下本来允许的「打印」都是 .btn.primary
       · 会漏：下拉菜单里的 .dd-item（编辑/删除/推进）、ghost 样式的写按钮（上传照片等）都猜不到
     现在每个写按钮由视图显式标 data-write；通用弹窗的确定键在 dialog.js 里按「有 onOk 且非 readonly」自动标。 */
  var WRITE_SEL = '[data-write]';
  function installWriteGuard() {
    document.addEventListener('click', function (e) {
      if (SD.auth.can('data.write')) return;
      var t = e.target;
      if (!t || !t.closest) return;
      var hit = t.closest(WRITE_SEL);
      if (!hit) return;
      if (hit.closest('[data-auth]')) return;      // 密码 / 外观弹窗自身不受限
      if (hit.closest('.gear-menu')) return;       // 菜单项由各自处理
      e.preventDefault();
      e.stopPropagation();
      U.toast('受限模式：该操作需要安全员权限。点右上角「受限模式」输入六位密码解锁。', 'err');
    }, true);
  }

  /* ---------------- 受限模式：拦下所有导出（出件） ----------------
     ★ 2026-11-10 用户要求「受限模式下的所有导出一并收紧」。
       这是第二层：给按钮打 data-export 标记的，捕获阶段直接拦掉——
       哪怕某个视图忘了自己判权限、或以后新加了导出按钮只加了标记，
       也不会在受限模式下真的下出文件。
       真正的第三层在 auth.canExport() 与 xlsx/docx 的下载落点。 */
  var EXPORT_SEL = '[data-export]';
  function installExportGuard() {
    document.addEventListener('click', function (e) {
      if (SD.auth.canExport()) return;
      var t = e.target;
      if (!t || !t.closest) return;
      var hit = t.closest(EXPORT_SEL);
      if (!hit) return;
      if (hit.closest('[data-auth]')) return;      // 密码弹窗内不受限
      e.preventDefault();
      e.stopPropagation();
      SD.auth.denyExport();
    }, true);
  }

  function syncRolePill() {
    if (!els.rolePill) return;
    var isOfficer = SD.auth.current() === 'safety_officer';
    els.rolePill.setAttribute('data-role', isOfficer ? 'safety_officer' : 'restricted');
    if (els.rolePillTxt) els.rolePillTxt.textContent = isOfficer ? '安全员' : '受限模式';
    if (els.rolePillIco) els.rolePillIco.innerHTML = iconHtml(isOfficer ? 'check' : 'lock', 13);
    els.rolePill.title = isOfficer
      ? '当前：安全员（全权）。点一下退回受限模式'
      : '当前：受限用户（只能查看 / 打印）。点一下输入六位密码进入安全员权限';

    /* 齿轮里的「导出备份」：受限时标锁定态，但**不禁用**——
       点了先弹密码框，输对了直接导（跟相邻的「导入」一个交互）。 */
    if (els.btnExport) {
      var canExp = SD.auth.canExport();
      els.btnExport.classList.toggle('is-locked', !canExp);
      els.btnExport.setAttribute('aria-disabled', canExp ? 'false' : 'true');
      els.btnExport.title = canExp
        ? '把本机全部数据导出为一个 JSON 备份文件'
        : '受限模式：导出备份需要安全员权限（点一下输入六位密码）';
      var hint = els.btnExport.querySelector('.gi-hint');
      if (hint) hint.textContent = canExp ? 'JSON' : '需解锁';
    }
  }

  /* ---------------- 侧栏「常用功能」（全部菜单统一排名，只显示前 6） ----------------
     ★ 2026-11-05 晚改：原先这里是 6 个写死的快捷动作（登记隐患 / 导出台账…），
       只在它们内部排名；现在改成**统计全部菜单**——15 个页面级功能一起排，
       只把前 6 名放进侧栏，用得多的自然浮上来，没用过的新功能不会永久霸榜。
     排序与并列规则集中在 usage.js（次数 ↓ → 最近使用 ↓ → 菜单顺序 ↑），
     口径文案也复用它导出的 SD.usage.RULES，保证 tooltip / 弹窗 / README 三处一致。 */
  var QUICK_LIMIT = 6;

  /** 统计候选：路由表全量。当前角色打不开的标 locked —— 不排名、不占名额，免得点了没反应 */
  function quickCatalog() {
    return (SD.router.ROUTES || []).map(function (r) {
      return {
        key: r.id,
        icon: r.icon,
        text: r.short || r.name,
        full: r.name,
        locked: !!(r.perm && !SD.auth.can(r.perm))
      };
    });
  }

  /** 最近使用时间：今天只显示「今天 HH:mm」，跨年才带年份 */
  function whenText(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    var today = U.today();
    var iso = U.iso(d);
    if (iso === today) {
      return '今天 ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    }
    if (iso.slice(0, 4) !== today.slice(0, 4)) return U.fmtTime(ts);
    return U.fmtTime(ts).slice(5, 16);      // MM-DD HH:mm
  }

  function renderSidebarQuick() {
    var box = document.querySelector('.js-sidebar-quick');
    if (!box) return;
    U.clear(box);

    var list = quickCatalog(), byKey = {};
    list.forEach(function (x) { byKey[x.key] = x; });

    var b = SD.usage ? SD.usage.board(list, QUICK_LIMIT)
      : { rows: list.slice(0, QUICK_LIMIT), noData: true, cutTies: 0, cutN: 0 };

    b.rows.forEach(function (row, i) {
      var it = byKey[row.key] || { icon: 'external', text: row.key, full: row.key };
      var n = row.n || 0;
      var rank = row.rank || (i + 1);
      /* title 把依据摊开：第几名、本机用过几次、最近什么时候；没用过的说明是补位 */
      var title = n
        ? it.text + ' · 第 ' + rank + ' 名 · 本机用过 ' + n + ' 次（最近 ' + whenText(row.last) + '） · 点击进入'
        : it.text + ' · 本机还没用过' + (b.noData ? ' · 按菜单默认顺序展示' : ' · 空位补进前六') + ' · 点击进入';
      box.appendChild(SD.comp.listItem.quick({
        icon: it.icon,
        text: it.text,
        title: title,
        onClick: function () { go(row.key); }
      }));
    });

    /* 一句话交代「为什么是这几个」：没记录说默认顺序，有并列落选说人数 */
    var note = '';
    if (b.noData) note = '暂无使用记录，按菜单默认顺序展示';
    else if (b.cutTies) note = '另有 ' + b.cutTies + ' 项同为 ' + b.cutN + ' 次，未进前六';
    if (note) box.appendChild(U.h('<div class="quick-note">' + U.esc(note) + '</div>'));

    /* 标题旁的小问号：触屏上 title 看不到，点开看完整排名与口径说明 */
    var hint = document.getElementById('quickHint');
    if (hint && hint.dataset.bound !== '1') {
      hint.dataset.bound = '1';
      hint.addEventListener('click', openUsageStats);
    }
  }

  /** 「功能使用统计」弹窗：把全部菜单的名次 / 次数 / 占比摊开，并把四条口径写清楚 */
  function openUsageStats() {
    if (!SD.usage) { U.toast('统计模块未加载，无法查看'); return; }

    var list = quickCatalog(), byKey = {};
    list.forEach(function (x) { byKey[x.key] = x; });

    var b = SD.usage.board(list, QUICK_LIMIT);
    var R = SD.usage.RULES;
    var topKeys = {};
    b.rows.forEach(function (r) { topKeys[r.key] = 1; });

    function nameCell(it, tag, tagCls) {
      return '<td class="usg-name">' + SD.icons.get(it.icon || 'file', 14) +
        '<span>' + U.esc(it.full || it.text || '') + '</span>' +
        (tag ? '<span class="usg-tag' + (tagCls ? ' ' + tagCls : '') + '">' + U.esc(tag) + '</span>' : '') +
        '</td>';
    }

    var rows = b.ranked.map(function (r) {
      var it = byKey[r.key] || { text: r.key };
      var isTop = !!topKeys[r.key];
      return '<tr class="' + (isTop ? 'is-top ' : '') + (r.n ? '' : 'is-zero') + '">' +
          '<td class="usg-rank">' + (r.rank ? r.rank : '—') + '</td>' +
          nameCell(it, isTop ? (r.n ? '前六' : '补位') : '', r.n ? '' : 'gray') +
          '<td class="usg-num">' + r.n + '</td>' +
          '<td class="usg-share">' + (b.sum ? Math.round(r.share * 100) + '%' : '—') + '</td>' +
          '<td class="usg-when">' + U.esc(whenText(r.last)) + '</td>' +
        '</tr>';
    }).join('');

    var lockedRows = b.locked.map(function (r) {
      var it = byKey[r.key] || { text: r.key };
      return '<tr class="is-zero is-locked">' +
          '<td class="usg-rank">—</td>' +
          nameCell({ icon: 'lock', full: it.full || it.text }, '需安全员', 'gray') +
          '<td class="usg-num">' + r.n + '</td>' +
          '<td class="usg-share">—</td>' +
          '<td class="usg-when">' + U.esc(whenText(r.last)) + '</td>' +
        '</tr>';
    }).join('');

    var body =
      '<div class="usg-rules">' +
        '<p><b>统计范围</b>' + U.esc(R.scope) + '</p>' +
        '<p><b>排序规则</b>' + U.esc(R.order) + '</p>' +
        '<p><b>并列处理</b>' + U.esc(R.tie) + '</p>' +
        '<p><b>空数据</b>' + U.esc(R.empty) + '</p>' +
        '<p class="usg-muted">' + U.esc(R.count) + '</p>' +
      '</div>' +
      '<div class="usg-sum">本机合计 <b>' + b.sum + '</b> 次 · 参与排名 ' + b.total + ' 项' +
        (b.locked.length ? ' · 当前角色另有 ' + b.locked.length + ' 项不可用（只统计不排名）' : '') +
        (b.noData ? ' · <b>暂无使用记录</b>' : '') + '</div>' +
      '<div class="usg-scroll"><table class="usg">' +
        '<thead><tr><th>名次</th><th>功能</th><th>次数</th><th>占比</th><th>最近使用</th></tr></thead>' +
        '<tbody>' + rows + lockedRows + '</tbody>' +
      '</table></div>' +
      '<div class="usg-actions">' +
        '<button class="btn ghost sm" type="button" data-usage-reset>清空统计</button>' +
        '<span class="usg-hint">清空后回到菜单默认顺序，业务数据不受影响</span>' +
      '</div>';

    var dlg = SD.comp.dialog.open({
      title: '功能使用统计',
      width: 680,
      body: body,
      okText: '关闭',
      hideCancel: true,
      readonly: true,          // 纯展示：关闭键用 ghost，受限模式下也不会被写操作守卫拦掉
      onMount: function (modal) {
        var btn = modal.querySelector('[data-usage-reset]');
        if (!btn) return;
        btn.addEventListener('click', function () {
          SD.comp.dialog.confirm({
            title: '清空使用统计',
            message: '清空后「常用功能」回到菜单默认顺序，累计次数归零。业务数据不受影响。',
            okText: '确认清空',
            danger: true,
            onOk: function () {
              SD.usage.reset();
              dlg.close();
              refreshAll();
              U.toast('使用统计已清空，常用功能回到默认顺序');
            }
          });
        });
      }
    });
  }

  /* ---------------- 顶部工具栏 ---------------- */
  function syncRoleUI() {
    if (els.roleSel) els.roleSel.value = SD.auth.current();
    syncRolePill();
  }

  /** 刷新顶栏日期区与侧栏数据来源标识（单机版固定「本机数据」） */
  function syncStatusUI() {
    if (els.srcLabel) els.srcLabel.textContent = '本机数据';
    if (els.srcDot) els.srcDot.className = 'dot local';
    syncRoleUI();
    if (els.todayChip && state.summary) {
      var s = state.summary;
      els.todayChip.textContent = s.today + ' ' + U.weekdayCN(s.today) + ' · 本周 ' + s.weekStart.slice(5) + '~' + s.weekEnd.slice(5);
    }
  }

  function bindToolbar() {
    // 齿轮菜单里的图标（内联 SVG，统一注入，HTML 里只写 data-ico）
    Array.prototype.forEach.call(document.querySelectorAll('.gear-item[data-ico]'), function (b) {
      var box = b.querySelector('.gi-ico');
      if (!box) {
        box = document.createElement('span');
        box.className = 'gi-ico';
        b.insertBefore(box, b.firstChild);
      }
      box.innerHTML = iconHtml(b.getAttribute('data-ico'), 15);
    });

    els.btnExport.addEventListener('click', function () {
      closeGear();
      /* 受限：先输六位密码，验过再导（与「导入」一致；按钮本身不禁用，只标锁定态） */
      if (!SD.auth.canExport()) {
        openPinDialog({ title: '导出备份需要安全员权限', onOk: exportData });
        return;
      }
      exportData();
    });

    // 设置齿轮：导入 / 导出 / 清空数据 / 角色 / 密码设置
    if (els.gearBtn) {
      els.gearBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        syncRoleUI();
        toggleGear();
      });
    }
    if (els.gearMenu) els.gearMenu.addEventListener('click', function (e) { e.stopPropagation(); });
    document.addEventListener('click', function () { closeGear(); });

    if (els.rolePill) {
      els.rolePill.addEventListener('click', function () {
        if (SD.auth.can('data.write')) {
          SD.comp.dialog.confirm({
            title: '退回受限模式',
            message: '退回后只能查看与打印；导出、改数据要重新输密码。',
            okText: '退回受限',
            onOk: function () { SD.auth.lock(); syncRoleUI(); refreshAll(); U.toast('已退回受限模式'); }
          });
        } else {
          openPinDialog();
        }
      });
    }

    if (els.brandText) els.brandText.addEventListener('click', openSettings);
    var brandMarkEl = document.querySelector('.brand-mark');
    if (brandMarkEl) {
      brandMarkEl.style.cursor = 'pointer';
      brandMarkEl.addEventListener('click', openSettings);
    }

    if (els.btnSettings) els.btnSettings.addEventListener('click', function () { closeGear(); openSettings(); });
    if (els.btnPwd) els.btnPwd.addEventListener('click', function () { closeGear(); openPwdDialog(); });

    els.btnImport.addEventListener('click', function () {
      closeGear();
      if (!SD.auth.can('settings.write')) {
        openPinDialog({ title: '导入需要安全员权限', onOk: function () { els.fileInput.click(); } });
        return;
      }
      els.fileInput.click();
    });
    els.fileInput.addEventListener('change', function () {
      var f = els.fileInput.files && els.fileInput.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        var r = SD.store.importJSON(String(reader.result));
        if (!r.ok) { U.toast(r.msg, 'err'); return; }
        U.toast(r.msg, 'ok');
        /* ★ 第二批 #4：按完整默认表整体重建（15 个筛选键 = 14 个命名空间 + todoKind，不再只重置 4 个把其余筛选丢成 undefined） */
        state.filters = defaultFilters();
        load();
      };
      reader.onerror = function () { U.toast('文件读取失败', 'err'); };
      reader.readAsText(f, 'utf-8');
      els.fileInput.value = '';   // 允许连续导入同一个文件
    });

    els.btnReset.addEventListener('click', function () {
      closeGear();
      if (!SD.auth.can('settings.write')) {
        openPinDialog({ title: '清空数据需要安全员权限' });
        return;
      }
      /* ★ 2026-10-25：清空是**不可撤销**的操作 → 必须再输入「清空数据专用密码」。
         密码不对就停在弹窗里给红字提示，数据一点不动（不再只是点一下「确认清空」）。 */
      openPurgeDialog();
    });

    // 角色切换：控制「特种作业」模块的访问权限
    if (els.roleSel) {
      els.roleSel.addEventListener('change', function () {
        var want = els.roleSel.value;
        if (want === 'safety_officer' && !SD.auth.can('data.write')) {
          els.roleSel.value = 'restricted';
          openPinDialog({ title: '切换为安全员需输入密码' });
          return;
        }
        SD.auth.set(want);
        U.toast('已切换角色：' + SD.auth.roleInfo().name);
        refreshAll();   // 重绘导航（锁/解锁）与内容（权限门禁）
      });
    }
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    els = {
      primary: document.getElementById('navPrimary'),
      secondary: document.getElementById('navSecondary'),
      tabbar: document.getElementById('tabbar'),
      title: document.getElementById('viewTitle'),
      sub: document.getElementById('viewSub'),
      view: document.getElementById('view'),
      srcLabel: document.getElementById('srcLabel'),
      srcDot: document.getElementById('srcDot'),
      btnExport: document.getElementById('btnExport'),
      btnImport: document.getElementById('btnImport'),
      btnReset: document.getElementById('btnReset'),
      btnSettings: document.getElementById('btnSettings'),
      fileInput: document.getElementById('fileInput'),
      roleSel: document.getElementById('roleSel'),
      appName: document.getElementById('appName'),
      appSub: document.getElementById('appSub'),
      brandText: document.getElementById('brandText'),
      todayChip: document.getElementById('todayChip'),
      appMark: document.querySelector('.brand-mark'),
      gearBtn: document.getElementById('btnGear'),
      gearMenu: document.getElementById('gearMenu'),
      rolePill: document.getElementById('rolePill'),
      rolePillTxt: document.getElementById('rolePillTxt'),
      rolePillIco: document.getElementById('rolePillIco'),
      btnPwd: document.getElementById('btnPwd')
    };

    // 1) 读本机快照 + 同步配置（阈值）
    SD.store.load();
    SD.store.syncConfig();
    applyBrand();     // 把自定义的图标 / 名称 / 副标题渲染到左上角

    // 2) 工具栏
    bindToolbar();
    syncStatusUI();

    // 3) 路由初始化（会触发一次 refreshAll，此时是骨架屏）
    SD.router.init(function () { refreshAll(); });

    // 3.5) 左侧导航下方的「常用功能」快捷入口
    renderSidebarQuick();

    // 3.6) 受限模式的写操作门禁 + 导出（出件）门禁 + 右上角角色徽标
    installWriteGuard();
    installExportGuard();
    syncRolePill();

    // 3.7) 空闲看门狗：连续 30 分钟（config.security.idleLockMin）无操作 → 自动退回受限
    startIdleWatch();

    // 3.8) 多标签同步（★ 2026-12-21）：其他标签页写入更新快照 → 本页接管并重绘；
    //      切回页面时再查一次，防止后台标签页的 storage 事件被浏览器节流
    if (SD.store.onExternalChange) {
      SD.store.onExternalChange(function () {
        U.toast('检测到另一个标签页更新了数据，本页已同步到最新', 'ok');
        reload();
      });
    }
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && SD.store.checkExternal) SD.store.checkExternal();
    });

    // 4) 取数（先等照片仓库就绪：localStorage 里的大图是 vault 引用，要水合回内存）
    if (SD.store && SD.store.init) SD.store.init().then(load, load);
    else load();
  }

  return {
    init: init,
    state: state,
    refreshAll: refreshAll,
    reload: reload,
    go: go,
    completeTodo: completeTodo,
    exportData: exportData,
    openPurgeDialog: openPurgeDialog,
    /** 空闲自动锁定（默认 30 分钟）：自检与外部可手动触发 check / 刷新时间戳 */
    idle: {
      check: checkIdle,
      touch: noteActivity,
      ms: idleLockMs,
      start: startIdleWatch
    }
  };
})();

/* DOM 就绪后启动（脚本在 body 末尾，通常已就绪，这里做双保险） */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', function () { SD.app.init(); });
} else {
  SD.app.init();
}
