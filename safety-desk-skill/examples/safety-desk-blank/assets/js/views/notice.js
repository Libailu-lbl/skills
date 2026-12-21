/* =========================================================
   views/notice.js — 通知公告 + 常用功能快捷入口（模块 7）
   ────────────────────────────────────────────────────────
   · 通知公告：置顶优先，其余按发布时间倒序；紧急/重要/普通三档
   · 常用功能快捷入口：高频动作直达（未接入的给明确提示，不做假按钮）
   ========================================================= */
window.SD = window.SD || {};
SD.views = SD.views || {};

SD.views.notice = (function () {
  var U = SD.utils;

  function sub(s) {
    if (!s) return '';
    var pinned = s.notices.filter(function (n) { return n.pinned; }).length;
    return '共 ' + s.notices.length + ' 条' + (pinned ? ' · 置顶 ' + pinned + ' 条' : '');
  }

  /* ---------------- 字段定义（新增 / 编辑共用） ----------------
     与 data/schema.md 的 notice 一节一一对应。 */
  var FIELDS = [
    SD.code.field('notice'),              /* 通知编号：必填，手动填写 */
    { name: 'title', label: '标题', type: 'text', required: true, full: true, placeholder: '例：关于开展四季度消防安全专项检查的通知' },
    { name: 'level', label: '级别', type: 'select', options: function () { return SD.dict.DICT.noticeLevel; }, def: 'normal' },
    { name: 'source', label: '发布单位', type: 'text', required: true, placeholder: '例：安环部' },
    { name: 'publishAt', label: '发布日期', type: 'date', required: true, def: function () { return SD.utils.today(); } },
    { name: 'summary', label: '摘要正文', type: 'textarea', full: true, rows: 4, placeholder: '通知要点，列表页展示这段' },
    /* ★ 2026-11-12 用户要求：编辑里可「添加文档」，发布后点标题查看。
       附件是**可选**的：多数口头通知没有正文文件，强制必填只会逼人随便传一张图。
       类型与大小由 docAttach 拦（PDF / Word / Excel / PPT / txt / 图片，单个 2MB，最多 3 个）。 */
    { name: 'docs', label: '文档附件', type: 'docs', full: true, max: 3,
      help: '可选。上传后列表里点标题即可查看；PDF 与图片可直接打开，Word / Excel / PPT 需下载后用办公软件打开' },
    { name: 'pinned', label: '置顶', type: 'switch', switchText: '置顶显示（优先于其它公告）', def: false }
  ];

  function resolve(n) {
    return FIELDS.map(function (f) {
      var g = (typeof f.options === 'function') ? Object.assign({}, f, { options: f.options() }) : f;
      if (g.type === 'code') g = Object.assign({}, g, { selfId: n ? n.id : null });
      return g;
    });
  }

  /* ---------------- 过滤 + 排序 ----------------
     搜索（标题 / 摘要 / 单位 / 编号）→ 排序：默认「智能」（置顶优先 + 发布时间倒序），
     也可按发布时间 / 级别 / 标题 / 编号排 */
  var LEVEL_RANK = { urgent: 0, important: 1, normal: 2 };
  var SORTS = [
    { v: 'smart',     n: '智能排序（置顶优先）' },
    { v: 'publishAt', n: '按发布日期' },
    { v: 'level',     n: '按级别（紧急在前）' },
    { v: 'title',     n: '按标题' },
    { v: 'code',      n: '按编号' }
  ];

  /* ★ 2026-11-04：列表默认只看**当年**（年份下拉可切年 / 回到今年），归年按发布日期。
     年份只是视图过滤：不写库、不改数据，导航摘要（sub）仍是全量口径。 */
  var YEAR_FIELDS = ['publishAt'];

  function curYear(s) {
    return SD.comp.yearBar.yearOf(s && s.today) || String(new Date().getFullYear());
  }

  function inYear(n, y, cur) {
    return SD.comp.yearBar.yearOfRecord(n, YEAR_FIELDS, cur) === y;
  }

  function applyFilter(s, f, sort) {
    var list = s.notices.slice();
    var cy = curYear(s);
    var y = SD.comp.yearBar.yearOf(f.year) || cy;
    list = list.filter(function (n) { return inYear(n, y, cy); });
    if (f.q) {
      var q = String(f.q).toLowerCase();
      list = list.filter(function (n) {
        return (n.title + ' ' + n.summary + ' ' + n.source + ' ' + n.code).toLowerCase().indexOf(q) >= 0;
      });
    }
    var key = (sort && sort.key) || 'smart';
    var dir = (sort && sort.dir) || 'desc';
    if (key === 'smart') {
      // 智能排序固定「置顶优先 + 时间倒序」，不随 dir 翻转
      return U.sortBy(list, function (a, b) {
        if (!!b.pinned !== !!a.pinned) return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
        return String(b.publishAt).localeCompare(String(a.publishAt));
      });
    }
    list = U.sortBy(list, function (a, b) {
      var va, vb;
      if (key === 'level') { va = LEVEL_RANK[a.level]; vb = LEVEL_RANK[b.level]; }
      else { va = a[key]; vb = b[key]; }
      if (va == null) va = ''; if (vb == null) vb = '';
      if (va < vb) return -1; if (va > vb) return 1; return 0;
    });
    if (dir === 'asc') list = list.slice().reverse();   // 列表型默认倒序（最新在前）
    return list;
  }

  /* ---------------- 发布 / 编辑 / 删除公告 ---------------- */
  function openForm(ctx, n) {
    var isEdit = !!n;
    SD.comp.formDialog.open({
      title: isEdit ? '编辑公告' : '发布通知',
      width: 620,
      fields: resolve(n),
      values: n || {},
      onSubmit: function (v) {
        var docs = Array.isArray(v.docs) ? v.docs : [];
        var payload = {
          code: v.code,
          title: v.title, level: v.level || 'normal', source: v.source,
          publishAt: v.publishAt, summary: v.summary || '', pinned: !!v.pinned
        };
        /* 不带附件时不写空字段（老公告改标题不会平白多出一个 docs: []）；
           编辑过带附件的公告则可以清空 —— 清空要真的落库，否则删不掉。 */
        if (docs.length || (isEdit && Array.isArray(n.docs))) payload.docs = docs;
        return (isEdit ? SD.api.updateNotice(n.id, payload) : SD.api.createNotice(payload))
          .then(function () { U.toast(isEdit ? '公告已更新' : '公告已发布', 'ok'); ctx.reload(); });
      }
    });
  }

  /** 点标题看文档（★ 2026-11-12）：只读弹窗，不涉及写权限 */
  function openDocs(n) {
    if (!SD.comp.docAttach) return;
    SD.comp.docAttach.openViewer(n.docs || [], n.title);
  }

  function remove(ctx, n) {
    SD.comp.dialog.confirm({
      title: '删除公告',
      message: '将删除「' + n.title + '」（' + n.code + '）。',
      okText: '确认删除', danger: true,
      onOk: function () {
        return SD.api.removeNotice(n.id).then(function () { U.toast('已删除', 'ok'); ctx.reload(); });
      }
    });
  }

  function render(host, ctx) {
    var s = ctx.summary;
    U.clear(host);

    var f = (ctx.state.filters.notice = ctx.state.filters.notice || {});
    if (f.q == null) f.q = '';
    /* 年份：首次进入 / 刷新页面 / 脏值 一律回「当年」（不落本地存储） */
    var CY = curYear(s);
    if (!SD.comp.yearBar.yearOf(f.year)) f.year = CY;
    var sort = (ctx.state.sort.notice = ctx.state.sort.notice || { key: 'smart', dir: 'desc' });

    /* ---------- 通知公告 ---------- */
    var card = U.h(
      '<section class="card"><div class="card-head">' +
      '<div><h3>通知公告</h3><div class="sub js-nt-sub">置顶优先，其余按发布时间倒序</div></div>' +
      '<div class="js-head"></div></div>' +
      '<div class="notice-list js-list"></div></section>'
    );
    var listBox = card.querySelector('.js-list');

    /* 头部工具：年份 + 搜索 + 排序 + 发布 */
    var head = card.querySelector('.js-head');
    var subEl = card.querySelector('.js-nt-sub');
    var yearRows = s.notices.filter(function (n) { return inYear(n, f.year, CY); });

    /* 年份（默认当年）：切年只影响这份列表，不动数据 */
    head.appendChild(SD.comp.yearBar.build({
      value: f.year, cur: CY,
      years: SD.comp.yearBar.yearsOf(s.notices, YEAR_FIELDS, CY),
      count: yearRows.length, total: s.notices.length,
      tip: '按发布日期归年',
      onChange: function (y) { f.year = y; ctx.refresh(); }
    }));

    var q = U.h('<input class="input w-190" placeholder="搜标题 / 摘要 / 单位" data-keep-focus="notice" aria-label="搜索通知公告">');
    q.value = f.q || '';
    q.addEventListener('input', U.debounce(function () { f.q = q.value; redraw(); }, 250));
    head.appendChild(q);
    var sortSel = U.h('<select class="ctl-select w-auto" data-keep-focus="noticeSort" aria-label="排序方式"></select>');
    sortSel.innerHTML = SORTS.map(function (o) {
      return '<option value="' + o.v + '"' + (sort.key === o.v ? ' selected' : '') + '>' + U.esc(o.n) + '</option>';
    }).join('');
    sortSel.addEventListener('change', function () {
      sort.key = sortSel.value;
      sort.dir = (sortSel.value === 'publishAt' || sortSel.value === 'code') ? 'asc' : 'desc';
      redraw();
    });
    var sortFg = U.h('<div class="fg"><label>排序</label></div>');
    sortFg.appendChild(sortSel);
    head.appendChild(sortFg);
    var addBtn = U.h('<button class="btn sm primary" data-write>' + SD.icons.get('plus', 14) + '发布通知</button>');
    addBtn.addEventListener('click', function () { openForm(ctx, null); });
    head.appendChild(addBtn);

    /* 列表容器只建一次：搜索 / 排序只重绘这里，输入框不销毁（连续打字与输入法不受影响） */
    function redraw() {
    U.clear(listBox);
    var list = applyFilter(s, f, sort);

    if (subEl) {
      subEl.textContent = f.year + ' 年 共 ' + list.length + ' 条' +
        (s.notices.length !== yearRows.length ? ' · 全部 ' + s.notices.length + ' 条' : '') +
        '；置顶优先，其余按发布时间倒序';
    }

    if (!list.length) {
      if (!s.notices.length) {
        listBox.appendChild(SD.comp.state.build('empty', {
          title: '暂无通知公告',
          desc: '点右上角「发布通知」录入第一条；已录入的通知按置顶优先、其余按发布时间倒序展示。',
          action: { text: '发布通知', onClick: function () { openForm(ctx, null); } }
        }));
      } else if (!yearRows.length) {
        listBox.appendChild(SD.comp.state.build('empty', {
          title: f.year + ' 年还没有通知公告',
          desc: '这个年份没有发布过通知。用年份下拉切到其它年份，或直接回到今年。',
          action: f.year === CY ? null : {
            text: '回到今年', icon: 'calendar',
            onClick: function () { f.year = CY; ctx.refresh(); }
          }
        }));
      } else {
        listBox.appendChild(SD.comp.state.build('empty', {
          title: '没有匹配的通知',
          desc: '没有匹配「' + f.q + '」的通知，换个关键词或清空搜索。',
          action: null
        }));
      }
    } else {
      list.forEach(function (n) {
        listBox.appendChild(SD.comp.listItem.notice(n, {
          onOpen: function (x) { openDocs(x); },
          onEdit: function (x) { openForm(ctx, x); },
          onDelete: function (x) { remove(ctx, x); }
        }));
      });
    }
    }

    redraw();
    host.appendChild(card);

    /* ---------- 说明 ---------- */
    host.appendChild(SD.comp.noteCard.build({
      key: 'notice',
      html:
      '常用功能快捷入口已移至左侧导航下方；未接入的功能会在点击时给出提示，' +
      '接入方式：在对应按钮里换成真实链接或调用 SD.api 的语义函数即可，页面其余部分不受影响。'
    }));
  }

  return { name: '通知公告', sub: sub, render: render };
})();
