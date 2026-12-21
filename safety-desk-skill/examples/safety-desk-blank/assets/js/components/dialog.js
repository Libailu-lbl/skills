/* =========================================================
   dialog.js — 弹窗组件（登记 / 流转 / 延期 / 确认）
   ────────────────────────────────────────────────────────
   约定：onOk(modalEl) 返回值
     · 返回 undefined / true  → 关闭弹窗
     · 返回字符串            → 视为校验失败，弹窗内顶部红字提示，不关闭
     · 返回 Promise          → 先显示「处理中…」，resolve 后关闭，reject 显示错误
   ========================================================= */
window.SD = window.SD || {};
SD.comp = SD.comp || {};

SD.comp.dialog = (function () {
  var U = SD.utils;

  function root() {
    var r = document.getElementById('dialogRoot');
    if (!r) { r = document.createElement('div'); r.id = 'dialogRoot'; document.body.appendChild(r); }
    return r;
  }

  /**
   * @param {object} o {title, body, okText, cancelText, danger, hint, width, hideCancel, readonly, onOk, onMount}
   *   hideCancel —— 只读弹窗只留一个「关闭」，不出现两个作用相同的按钮
   *   readonly   —— 纯展示弹窗：确定键用 ghost 样式。受限模式下 .btn.primary 会被写操作守卫拦下，
   *                 只读弹窗若用 primary 会出现「点了关不掉」的问题
   *   onMount(modalEl) —— 弹窗插入 DOM 之后触发。
   *   用途：body 里放的是占位容器，真正需要绑事件的控件（如照片选择器）
   *   必须等进了 DOM 才能初始化，否则 querySelector 拿不到。
   * @returns {{close:function, el:HTMLElement}}
   */
  function open(o) {
    o = o || {};
    /* ★ 第四批 #13：无障碍补强
       · 标题与弹窗用 aria-labelledby 关联（读屏会念出「登记隐患 对话框」而不是空的 dialog）
       · 打开时记住触发元素，关闭后把焦点还回去
       · 每个弹窗自带 keydown（Esc 关闭 + Tab 在弹窗内循环）——
         不再用模块级单变量 escHandler（嵌套第二个弹窗时第一个会被顶掉、关不掉） */
    var titleId = U.uid('dlgT');
    var opener = document.activeElement;
    /* ★ 第二批 #5：写弹窗（有 onOk 且不是纯展示 readonly）的确定键显式标 data-write，
       受限模式写守卫只认这个标记 —— 只读弹窗的「关闭」不再被误拦 */
    var isWriteDlg = !o.readonly && typeof o.onOk === 'function';
    var modal = U.h(
      '<div class="mask" role="dialog" aria-modal="true" aria-labelledby="' + U.esc(titleId) + '">' +
        '<div class="modal"' + (o.width ? ' style="max-width:' + o.width + 'px"' : '') + '>' +
          '<div class="modal-head">' +
            '<h3 id="' + U.esc(titleId) + '">' + U.esc(o.title || '') + '</h3>' +
            '<button type="button" class="modal-close" aria-label="关闭">' + SD.icons.get('x', 18) + '</button>' +
          '</div>' +
          '<div class="modal-body"></div>' +
          '<div class="modal-foot">' +
            (o.hint ? '<span class="hint">' + U.esc(o.hint) + '</span>' : '') +
            /* hideCancel：只读弹窗（如「功能使用统计」）只留一个关闭按钮，省得两个按钮做同一件事 */
            (o.hideCancel ? '' : '<button type="button" class="btn ghost js-cancel">' + U.esc(o.cancelText || '取消') + '</button>') +
            '<button type="button" class="btn ' + (o.readonly ? 'ghost' : (o.danger ? 'danger' : 'primary')) + ' js-ok"' +
              (isWriteDlg ? ' data-write' : '') + '>' +
              U.esc(o.okText || '确定') + '</button>' +
          '</div>' +
        '</div>' +
      '</div>'
    );

    var bodyEl = modal.querySelector('.modal-body');
    if (typeof o.body === 'string') bodyEl.innerHTML = o.body;
    else if (o.body && o.body.nodeType) bodyEl.appendChild(o.body);

    // 校验错误提示位（插在 body 最上面）
    var errEl = U.h('<div class="field-err" hidden></div>');
    bodyEl.insertBefore(errEl, bodyEl.firstChild);

    function showErr(msg) {
      errEl.textContent = msg || '';
      errEl.hidden = !msg;
      if (msg) bodyEl.scrollTop = 0;
    }

    function focusables() {
      var list = modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      return Array.prototype.filter.call(list, function (el) {
        return !el.disabled && !el.hidden && !el.closest('[hidden]');
      });
    }
    function onKey(e) {
      /* 嵌套弹窗时只有最上面那层响应 Esc / Tab（同一节点上的多个监听器 stopPropagation 拦不住） */
      var stack = modal.parentNode ? modal.parentNode.querySelectorAll('.mask') : [];
      if (stack.length && stack[stack.length - 1] !== modal) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      var list = focusables();
      if (!list.length) return;
      var first = list[0], last = list[list.length - 1];
      var cur = document.activeElement;
      if (e.shiftKey) {
        if (cur === first || !modal.contains(cur)) { e.preventDefault(); last.focus(); }
      } else if (cur === last || !modal.contains(cur)) {
        e.preventDefault(); first.focus();
      }
    }
    function close() {
      document.removeEventListener('keydown', onKey, true);
      if (modal.parentNode) modal.parentNode.removeChild(modal);
      /* 焦点归还给打开弹窗的那颗按钮（若它还在页面上） */
      if (opener && opener !== document.body && typeof opener.focus === 'function' &&
          document.contains(opener)) {
        try { opener.focus(); } catch (e) {}
      }
    }

    modal.querySelector('.modal-close').addEventListener('click', close);
    var cancelBtn = modal.querySelector('.js-cancel');
    if (cancelBtn) cancelBtn.addEventListener('click', close);
    modal.addEventListener('mousedown', function (e) { if (e.target === modal) close(); });

    document.addEventListener('keydown', onKey, true);

    var okBtn = modal.querySelector('.js-ok');
    okBtn.addEventListener('click', function () {
      if (typeof o.onOk !== 'function') { close(); return; }
      var ret;
      try { ret = o.onOk(modal); }
      catch (e) { showErr(e && e.message ? e.message : '操作失败'); return; }

      if (ret && typeof ret.then === 'function') {
        // 异步：按钮进入处理中，成功后关闭
        var old = okBtn.innerHTML;
        okBtn.disabled = true;
        okBtn.innerHTML = '<span class="spinner spinner-on-primary"></span>处理中';
        ret.then(function () { close(); }, function (e) {
          okBtn.disabled = false; okBtn.innerHTML = old;
          showErr((e && e.message) ? e.message : '操作失败，请重试');
        });
        return;
      }
      if (typeof ret === 'string' && ret) { showErr(ret); return; }
      close();
    });

    root().appendChild(modal);
    // 进 DOM 之后再初始化需要绑事件的控件（照片选择器等）
    if (typeof o.onMount === 'function') {
      try { o.onMount(modal); } catch (e) { /* 挂载失败不应阻断弹窗 */ }
    }
    var first = bodyEl.querySelector('input,select,textarea');
    if (first) setTimeout(function () { first.focus(); }, 30);

    return { close: close, el: modal };
  }

  /** 二次确认弹窗 */
  function confirm(o) {
    o = o || {};
    return open({
      title: o.title || '确认操作',
      width: o.width || 420,
      body: '<p class="dlg-msg">' + U.esc(o.message || '') + '</p>',
      okText: o.okText || '确认',
      cancelText: o.cancelText || '取消',
      danger: !!o.danger,
      onOk: o.onOk
    });
  }

  return { open: open, confirm: confirm };
})();
