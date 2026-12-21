/* =========================================================
   components/dropdown.js — 通用下拉操作菜单（零依赖）
   ────────────────────────────────────────────────────────
   为什么要有它：表格「操作」列按钮一多（推进/通知书/编辑/作废/详情）
   就把行撑爆，窄屏更没法看。收成一个「操作 ▾」，点开再选。

   用法：
     SD.comp.dropdown.open({
       anchor: 按钮元素,
       items: [ { act:'advance', to:'fixing', text:'开始整改', primary:true },
                { act:'void', text:'作废', danger:true } ],
       onPick: function (item) { ... }
     });

   统一触发按钮（各模块「操作」列都用它，保证文字与三角一致）：
     render: function (r) { return SD.comp.dropdown.opsButton('ops', r.id); }

   定位：fixed，默认挂按钮下方；下方空间不足自动翻到上方；
   点击菜单外 / 滚动 / 缩放窗口即关闭。同时只允许存在一个菜单。
   ========================================================= */
window.SD = window.SD || {};
SD.comp = SD.comp || {};

SD.comp.dropdown = (function () {
  var U = SD.utils;
  var cur = null;

  /**
   * 关闭菜单。restoreFocus=true 时把焦点还给触发按钮（Esc / Tab 关闭时用，
   * 点菜单项后通常要弹窗，焦点归弹窗管）。
   * ★ 第四批 #13：监听器不再直接绑 close（resize/scroll 会把事件对象当参数传进来）。
   */
  function close(restoreFocus) {
    if (!cur) return;
    var anchor = cur.anchor;
    if (cur.el.parentNode) cur.el.parentNode.removeChild(cur.el);
    cur = null;
    document.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('resize', onViewport);
    window.removeEventListener('scroll', onViewport, true);
    if (anchor && anchor.setAttribute && anchor.getAttribute('aria-haspopup')) {
      anchor.setAttribute('aria-expanded', 'false');
    }
    if (restoreFocus && anchor && typeof anchor.focus === 'function') {
      try { anchor.focus(); } catch (e) {}
    }
  }

  function onViewport() { close(); }

  function onDown(e) {
    if (!cur) return;
    var t = e.target;
    if (cur.el === t || cur.el.contains(t)) return;          // 点菜单里
    if (cur.anchor === t || (cur.anchor.contains && cur.anchor.contains(t))) return;  // 点按钮本身
    close();
  }

  function open(opts) {
    opts = opts || {};
    close();
    var items = opts.items || [];
    if (!items.length) return null;

    var html = '<div class="dd-menu" role="menu">' + items.map(function (it, i) {
      var cls = 'dd-item' + (it.danger ? ' danger' : '') + (it.primary ? ' primary' : '') +
                (it.disabled ? ' disabled' : '');
      /* ★ 第二批 #5：写操作菜单项显式标 data-write（受限模式下由写守卫在捕获阶段拦下）；
         只读项（查看 / 打印 / 导出）不标 —— 菜单项不再靠 .danger/.primary 类名被猜 */
      return '<button type="button" class="' + cls + '" ' +
             'data-i="' + i + '" role="menuitem"' + (it.write ? ' data-write' : '') + (it.disabled ? ' disabled' : '') + '>' +
             U.esc(it.text) + '</button>';
    }).join('') + '</div>';

    var el = U.h(html);
    document.body.appendChild(el);

    var anchor = opts.anchor;
    var r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect()
          : { left: 0, right: 0, top: 0, bottom: 0 };
    var w = el.offsetWidth || 150;
    var h = el.offsetHeight || 120;
    var left = Math.max(8, Math.min((r.right || 0) - w, (window.innerWidth || 1024) - w - 8));
    var top = (r.bottom || 0) + 4;
    if (top + h > (window.innerHeight || 768) - 8) {
      top = Math.max(8, (r.top || 0) - h - 4);     // 下方不够 → 翻到按钮上方
    }
    el.style.left = left + 'px';
    el.style.top = top + 'px';

    cur = { el: el, anchor: anchor, items: items };

    U.on(el, 'click', '.dd-item', function (ev, btn) {
      var it = items[Number(btn.dataset.i)];
      /* 禁用项不执行、也不关菜单 —— 否则「点了没反应还消失」比灰着更让人困惑 */
      if (it && it.disabled) { ev.preventDefault(); ev.stopPropagation(); return; }
      close();
      if (it && opts.onPick) opts.onPick(it);
    });

    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', onViewport);
    window.addEventListener('scroll', onViewport, true);

    /* ★ 第四批 #13：键盘可达 —— 打开即聚焦首项；↑/↓ 循环、Home/End 跳转、
       Esc 关闭并归还焦点、Tab 关闭后按原方向继续走 */
    if (anchor && anchor.setAttribute && anchor.getAttribute('aria-haspopup')) {
      anchor.setAttribute('aria-expanded', 'true');
    }
    var btns = Array.prototype.slice.call(el.querySelectorAll('.dd-item'));
    var enabled = btns.filter(function (b) { return !b.disabled; });
    if (enabled[0]) { try { enabled[0].focus(); } catch (e) {} }
    el.addEventListener('keydown', function (e) {
      var list = Array.prototype.slice.call(el.querySelectorAll('.dd-item')).filter(function (b) { return !b.disabled; });
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
      if (e.key === 'Tab') { close(true); return; }
      if (!list.length) return;
      var i = list.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); list[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); list[list.length - 1].focus(); }
    });
    return el;
  }

  /**
   * 统一的「操作 ▾」触发按钮 HTML
   * 各模块操作列都用它，避免各写一份导致文字/三角/类名不一致。
   * @param {string} act    data-act 值（视图内唯一即可）
   * @param {string} id     行 id
   * @param {string} [text] 按钮文字，默认「操作」（三角由 CSS ::after 补）
   * @returns {string}
   */
  function opsButton(act, id, text) {
    return '<button type="button" class="btn sm ghost js-ops" data-act="' + U.esc(act) +
      '" data-id="' + U.esc(id) + '" aria-haspopup="menu" aria-expanded="false">' +
      U.esc(text || '操作') + '</button>';
  }

  return { open: open, close: close, opsButton: opsButton };
})();
