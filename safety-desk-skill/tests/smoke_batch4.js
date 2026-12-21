/* 安全员工作台 · 第四批（#12 内联样式收口 / #13 焦点与无障碍 / #10 导入重置）自检（2026-12-21）
   用法：node smoke_batch4.js [url]        默认 http://127.0.0.1:8124/index.html
   覆盖：
     A. 焦点保持（#13 扩展）：搜索框 / 排序下拉 / 月份下拉 / 月份输入 / 日期框 / 报表日期
        重绘后都还聚焦在原控件上（带选区恢复）；弹窗开着时刷新不抢焦点。
     B. 键盘与弹窗/菜单无障碍：Esc 关闭并归还焦点、Tab 在弹窗内循环、嵌套弹窗只关最上层；
        下拉菜单打开聚焦首项、↑↓ 循环、Home/End、Esc 归还焦点、Tab 关闭、aria-expanded 同步。
     C. 静态/运行时收口：静态内联 style 已换成类（搜索框无 style 属性、表格对齐用 ta-r/ta-c、
        确认弹窗正文用 .dlg-msg）、CSS 里有对应规则；toastRoot role=status。
     D. 导入重置（#10 用例）：模拟选择备份文件 → importJSON → 15 个筛选键全部恢复默认且页面重载正常。
   （真实浏览器 IndexedDB 与真实多标签见 smoke_real_browser_idb.js；姓名一致性见 smoke_operator.js。） */
const { JSDOM, requestInterceptor } = require('jsdom');
const skipPrint = requestInterceptor(r => {
  if (String(r.url).indexOf('print-only.css') >= 0) {
    return new Response('', { headers: { 'Content-Type': 'text/css' } });
  }
});
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  PASS ' + n + (x != null ? '  -> ' + x : '')); }
  else { fail++; console.log('  FAIL ' + n + (x != null ? '  -> ' + x : '')); }
};
const URL_ = process.argv[2] || 'http://127.0.0.1:8124/index.html';

(async () => {
  const dom = await JSDOM.fromURL(URL_, {
    runScripts: 'dangerously', resources: { interceptors: [skipPrint] }, pretendToBeVisual: true,
    beforeParse(win) {
      win.matchMedia = q => ({ matches: false, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      win.fetch = (u, o) => globalThis.fetch(u, o);
      win.Headers = globalThis.Headers; win.Request = globalThis.Request;
      win.Response = globalThis.Response; win.AbortController = globalThis.AbortController;
    },
  });
  const win = dom.window, doc = win.document;
  for (let i = 0; i < 130 && !(win.SD && win.SD.app && win.SD.app.state.summary); i++) await wait(120);
  const SD = win.SD;
  SD.auth.set('safety_officer');
  const view = () => doc.getElementById('view');
  const go = async r => { win.location.hash = '#/' + r; await wait(700); };
  const key = k => new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  const prevYM = SD.utils.shiftYM(SD.utils.ym(SD.utils.today()), -1);

  /* ================= A. 焦点保持 ================= */
  console.log('== A. 焦点恢复（多控件 + 选区 + 弹窗不抢） ==');
  await go('hazard');
  let q = view().querySelector('[data-keep-focus="hazard"]');
  ok('隐患页搜索框存在且带 data-keep-focus', !!q);
  q.value = '消防通道';
  q.dispatchEvent(new win.Event('input', { bubbles: true }));   // 走真实的输入监听（防抖后 f.q 才更新）
  await wait(420);
  q = view().querySelector('[data-keep-focus="hazard"]');
  q.focus();
  q.setSelectionRange(2, 4);
  SD.app.refreshAll();
  let q2 = view().querySelector('[data-keep-focus="hazard"]');
  ok('搜索框刷新后仍聚焦（不是丢到 body）', doc.activeElement === q2, doc.activeElement && (doc.activeElement.tagName + '.' + doc.activeElement.className));
  ok('输入值与光标选区都恢复', q2.value === '消防通道' && q2.selectionStart === 2 && q2.selectionEnd === 4,
    q2.value + ' [' + q2.selectionStart + ',' + q2.selectionEnd + ']');
  ok('搜索框静态内联 style 已收口为 w-190 类', q2.classList.contains('w-190') && !q2.getAttribute('style'),
    q2.className);

  await go('todo');
  let sortSel = view().querySelector('[data-keep-focus="todoSort"]');
  ok('待办页排序下拉带 data-keep-focus + aria-label', !!sortSel && sortSel.getAttribute('aria-label') === '排序方式');
  if (sortSel && sortSel.options.length > 1) {
    sortSel.focus();
    const targetVal = sortSel.options[1].value;
    sortSel.value = targetVal;
    sortSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    await wait(350);
    const s2 = view().querySelector('[data-keep-focus="todoSort"]');
    ok('排序下拉改动触发重绘后仍聚焦在新下拉上，选中值保留',
      doc.activeElement === s2 && s2.value === targetVal, s2 && s2.value);
  } else {
    ok('待办页有排序下拉可选项（数据为空时跳过）', true, 'options=' + (sortSel ? sortSel.options.length : 0));
  }

  await go('dashboard');
  const mSel = view().querySelector('[data-keep-focus="dash-month"]');
  ok('看板月份下拉带 data-keep-focus="dash-month"', !!mSel);
  if (mSel) {
    mSel.focus();
    SD.app.refreshAll();
    const mSel2 = view().querySelector('[data-keep-focus="dash-month"]');
    ok('看板刷新后焦点仍在月份下拉', doc.activeElement === mSel2);
  }

  await go('dailyReport');
  const rptDate = doc.getElementById('rptDate');
  ok('日报页日期框存在且已带 data-keep-focus', !!rptDate && rptDate.getAttribute('data-keep-focus') === 'reportDate');
  if (rptDate) {
    rptDate.focus();
    SD.app.refreshAll();
    ok('日报日期框刷新后仍聚焦', doc.activeElement === doc.getElementById('rptDate') && doc.activeElement.id === 'rptDate');
  }

  await go('shiftLog');
  const dateIn = view().querySelector('[data-keep-focus="shiftDate"]');
  ok('交接班日期框带 w-150 类且无内联 style', !!dateIn && dateIn.classList.contains('w-150') && !dateIn.getAttribute('style'));
  if (dateIn) {
    dateIn.focus();
    SD.app.refreshAll();
    ok('交接班日期框刷新后仍聚焦', doc.activeElement === view().querySelector('[data-keep-focus="shiftDate"]'));
  }
  const monIn = view().querySelector('[data-keep-focus="shiftMonth"]');
  ok('交接班月份输入框带 data-keep-focus="shiftMonth"（公共月份组件 keepFocus）', !!monIn, monIn && monIn.type);
  if (monIn) {
    monIn.focus();
    monIn.value = prevYM;
    monIn.dispatchEvent(new win.Event('change', { bubbles: true }));
    await wait(450);
    const monIn2 = view().querySelector('[data-keep-focus="shiftMonth"]');
    ok('切月重绘后焦点仍在月份输入框、且显示的是切换后的月份', doc.activeElement === monIn2 && monIn2.value === prevYM,
      monIn2 && monIn2.value);
  }

  /* 弹窗开着时刷新不抢焦点（即使视图被整个重建） */
  await go('hazard');
  const dlgA = SD.comp.dialog.open({ title: '焦点测试', body: '<input id="dlgInp" aria-label="弹窗输入">', okText: '好' });
  await wait(90);
  ok('弹窗打开后焦点自动落到第一个输入框', doc.activeElement && doc.activeElement.id === 'dlgInp', doc.activeElement && doc.activeElement.id);
  SD.app.refreshAll();
  ok('弹窗开着时视图刷新不会抢走弹窗焦点', doc.activeElement && doc.activeElement.id === 'dlgInp');
  dlgA.close();
  await wait(30);

  /* 关闭后焦点归还触发控件（这次不重建视图，触发元素仍在页面上） */
  await go('hazard');
  const opener = view().querySelector('[data-keep-focus="hazard"]');
  opener.focus();
  SD.comp.dialog.open({ title: '焦点测试2', body: '<input id="dlgInp2" aria-label="弹窗输入">', okText: '好' });
  await wait(90);
  doc.dispatchEvent(key('Escape'));
  await wait(40);
  ok('Esc 关闭弹窗', doc.querySelectorAll('#dialogRoot .mask').length === 0);
  ok('关闭弹窗后焦点归还触发前的控件', doc.activeElement === view().querySelector('[data-keep-focus="hazard"]'),
    doc.activeElement && (doc.activeElement.tagName + '.' + doc.activeElement.className));

  /* ================= B. 键盘与无障碍 ================= */
  console.log('== B. 键盘可达：弹窗 Tab 循环 / 嵌套 Esc / 下拉菜单 ==');
  const opened1 = SD.comp.dialog.open({ title: 'D1', body: '<p>第一层</p>', okText: '确定', cancelText: '取消' });
  const opened2 = SD.comp.dialog.open({ title: 'D2', body: '<p>第二层</p>', okText: '确定', cancelText: '取消' });
  await wait(60);
  ok('两层弹窗同时在 DOM 里', doc.querySelectorAll('#dialogRoot .mask').length === 2);
  doc.dispatchEvent(key('Escape'));
  await wait(30);
  ok('Esc 只关最上层弹窗（D2）', doc.querySelectorAll('#dialogRoot .mask').length === 1 && doc.body.textContent.indexOf('D1') >= 0);
  doc.dispatchEvent(key('Escape'));
  await wait(30);
  ok('再按 Esc 关掉剩余弹窗', doc.querySelectorAll('#dialogRoot .mask').length === 0);

  const dlgEl = SD.comp.dialog.open({ title: '无障碍测试', body: '<input id="axInp" aria-label="说明">', okText: '保存' });
  await wait(60);
  const mask = doc.querySelector('#dialogRoot .mask');
  const h3 = mask.querySelector('h3');
  ok('弹窗 role=dialog + aria-modal + aria-labelledby 指向标题',
    mask.getAttribute('role') === 'dialog' && mask.getAttribute('aria-modal') === 'true' &&
    mask.getAttribute('aria-labelledby') === h3.id && h3.textContent === '无障碍测试',
    mask.getAttribute('aria-labelledby') + ' / ' + h3.id);
  ok('弹窗按钮都显式 type="button"（close / cancel / ok）',
    ['.modal-close', '.js-cancel', '.js-ok'].every(sel => { const b = mask.querySelector(sel); return b && b.getAttribute('type') === 'button'; }));

  const okBtn = mask.querySelector('.js-ok');
  okBtn.focus();
  doc.dispatchEvent(key('Tab'));
  ok('Tab 在最后一个按钮上时焦点环回第一个可聚焦控件（.modal-close）',
    doc.activeElement === mask.querySelector('.modal-close'), doc.activeElement && doc.activeElement.className);
  const shiftTab = new win.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
  doc.dispatchEvent(shiftTab);
  ok('Shift+Tab 在第一个控件上时反向环回最后一个（.js-ok）', doc.activeElement === okBtn, doc.activeElement && doc.activeElement.className);
  dlgEl.close();
  await wait(30);

  /* 下拉菜单键盘 */
  const host = doc.createElement('div');
  host.innerHTML = SD.comp.dropdown.opsButton('ops', 'ROW-1');
  doc.body.appendChild(host);
  const anchor = host.querySelector('button');
  ok('操作按钮带 aria-haspopup="menu" / aria-expanded="false"',
    anchor.getAttribute('aria-haspopup') === 'menu' && anchor.getAttribute('aria-expanded') === 'false', anchor.outerHTML.slice(0, 120));
  let picked = null;
  const menu = SD.comp.dropdown.open({
    anchor: anchor,
    items: [
      { act: 'advance', text: '推进状态' },
      { act: 'edit', text: '编辑' },
      { act: 'void', text: '作废', disabled: true }
    ],
    onPick: it => { picked = it.act; }
  });
  await wait(30);
  ok('菜单已打开（role=menu，菜单项 role=menuitem）',
    !!menu && menu.getAttribute('role') === 'menu' && menu.querySelectorAll('.dd-item').length === 3 &&
    menu.querySelector('.dd-item').getAttribute('role') === 'menuitem');
  ok('打开即把焦点放到第一个可用菜单项', doc.activeElement === menu.querySelectorAll('.dd-item')[0], doc.activeElement && doc.activeElement.textContent);
  ok('打开时触发按钮 aria-expanded 变 true', anchor.getAttribute('aria-expanded') === 'true');

  doc.activeElement.dispatchEvent(key('ArrowDown'));
  ok('↓ 移到下一个可用项', doc.activeElement === menu.querySelectorAll('.dd-item')[1], doc.activeElement && doc.activeElement.textContent);
  doc.activeElement.dispatchEvent(key('ArrowDown'));
  ok('↓ 跳过禁用项并循环回第一项', doc.activeElement === menu.querySelectorAll('.dd-item')[0], doc.activeElement && doc.activeElement.textContent);
  doc.activeElement.dispatchEvent(key('ArrowUp'));
  ok('↑ 从第一项反向循环到最后可用项（跳过禁用）', doc.activeElement === menu.querySelectorAll('.dd-item')[1], doc.activeElement && doc.activeElement.textContent);
  doc.activeElement.dispatchEvent(key('End'));
  ok('End 跳到最后一个可用项', doc.activeElement === menu.querySelectorAll('.dd-item')[1]);
  doc.activeElement.dispatchEvent(key('Home'));
  ok('Home 回到第一项', doc.activeElement === menu.querySelectorAll('.dd-item')[0]);

  doc.activeElement.dispatchEvent(key('Escape'));
  await wait(20);
  ok('Esc 关闭菜单并把焦点还给触发按钮', !doc.querySelector('.dd-menu') && doc.activeElement === anchor && anchor.getAttribute('aria-expanded') === 'false');

  SD.comp.dropdown.open({ anchor: anchor, items: [{ act: 'a', text: '甲' }, { act: 'b', text: '乙' }], onPick: it => { picked = it.act; } });
  await wait(20);
  doc.activeElement.dispatchEvent(key('Tab'));
  ok('Tab 关闭菜单并归还焦点', !doc.querySelector('.dd-menu') && doc.activeElement === anchor);

  SD.comp.dropdown.open({ anchor: anchor, items: [{ act: 'a', text: '甲' }, { act: 'b', text: '乙' }], onPick: it => { picked = it.act; } });
  await wait(20);
  const second = doc.querySelectorAll('.dd-menu .dd-item')[1];
  second.click();
  await wait(20);
  ok('点击菜单项触发 onPick 并关闭菜单', picked === 'b' && !doc.querySelector('.dd-menu'), picked);
  host.parentNode.removeChild(host);

  /* ================= C. 样式收口与无障碍标注 ================= */
  console.log('== C. 内联 style 收口 / CSS 规则 / toast 播报 ==');
  await go('hazard');
  const qh = view().querySelector('[data-keep-focus="hazard"]');
  ok('搜索框 aria-label 已补（读屏能念出用途）', qh && qh.getAttribute('aria-label') === '搜索隐患', qh && qh.getAttribute('aria-label'));
  const toastRoot = doc.getElementById('toastRoot');
  ok('toastRoot 为 role="status" aria-live="polite"（读屏自动播报提示）',
    toastRoot.getAttribute('role') === 'status' && toastRoot.getAttribute('aria-live') === 'polite');

  const tbl = SD.comp.table.build({
    columns: [{ key: 'a', title: 'A', align: 'right' }, { key: 'b', title: 'B', align: 'center' }, { key: 'c', title: 'C' }],
    rows: [{ a: 1, b: 2, c: 3 }]
  });
  const ths = tbl.querySelectorAll('th');
  const tds = tbl.querySelectorAll('tbody td');
  ok('表头/单元格对齐改走 ta-r / ta-c 类（不再有内联 text-align）',
    ths[0].classList.contains('ta-r') && ths[1].classList.contains('ta-c') && !ths[0].getAttribute('style') &&
    tds[0].classList.contains('ta-r') && tds[1].classList.contains('ta-c') && !tds[0].getAttribute('style'),
    ths[0].className + ' | ' + tds[0].className);

  const confirmEl = SD.comp.dialog.confirm({ message: '样式收口测试' }).el;
  ok('确认弹窗正文用 .dlg-msg 类（无内联 font-size/color）',
    !!confirmEl.querySelector('p.dlg-msg') && !confirmEl.querySelector('p.dlg-msg').getAttribute('style'));
  SD.comp.dialog.open({ title: 'temp', body: '<p>1</p>' }).close();

  const css = await (await fetch(new URL('assets/css/components.css', URL_).href)).text();
  const cssRules = ['.mt-4{', '.w-190{', '.ta-r{', '.insp-sum{', '.row-actions{', '.dlg-msg{', '.form-sep{',
    '.kv-wide{', '.pp-one{', '.spinner-on-primary{', '.kw-dot.c-brand{', '.todo-check.is-off{', '.field-inline{'];
  const cssMissing = cssRules.filter(r => css.indexOf(r) < 0);
  ok('components.css 已包含收口后的工具类/语义类（' + cssRules.length + ' 组）', cssMissing.length === 0, cssMissing.join(' '));
  ok('components.css 末尾新增「内联 style 收口」说明段', css.indexOf('第四批 #12') >= 0);

  /* ================= D. 导入重置（#10 用例） ================= */
  console.log('== D. 导入备份 → 15 个筛选键恢复默认 → 正常重载 ==');
  await go('hazard');
  const TODAY = SD.utils.today(), YM = SD.utils.ym(TODAY), YR = TODAY.slice(0, 4);
  /* 把 15 个键里的多个命名空间人为改脏（含看板月份、公告年份、培训状态、交接班日期、违章年份、工作看板、报表日期） */
  Object.assign(SD.app.state.filters.dashboard, { mode: 'year', ym: '2020-01', depts: ['X'], deptsInited: true });
  Object.assign(SD.app.state.filters.notice, { q: 'x', year: '1999' });
  Object.assign(SD.app.state.filters.training, { status: 'closed', q: 'x' });
  Object.assign(SD.app.state.filters.specPermit, { status: 'closed', q: 'x', month: '2020-01' });
  Object.assign(SD.app.state.filters.specPersonnel, { status: 'expired', q: 'x' });
  Object.assign(SD.app.state.filters.devicePersonnel, { status: 'expired', q: 'x' });
  Object.assign(SD.app.state.filters.violation, { q: 'x', year: '1999', from: '2020-01-01', to: '2020-01-02' });
  Object.assign(SD.app.state.filters.keyWorks, { q: 'x', owner: 'dirty', cat: 'x', pri: 'low', over: true });
  Object.assign(SD.app.state.filters.report, { daily: '2020-01-02', weekly: '2020-01-03' });
  Object.assign(SD.app.state.filters.shift, { date: '2020-01-01', shift: 'night', month: '2020-01' });
  SD.app.state.filters.todoKind = 'overdue';
  SD.app.state.filters.hazard.status = 'closed';
  SD.app.state.filters.insp.range = 'month';
  SD.app.state.filters.todo.q = 'dirty';
  SD.app.state.filters.cert.level = 'expired';
  const beforeStr = JSON.stringify({ s: SD.app.state.filters.hazard.status, k: SD.app.state.filters.todoKind, d: SD.app.state.filters.dashboard.ym });
  ok('已人为改脏筛选状态（准备验证导入会重置）', beforeStr.indexOf('"closed"') >= 0 && beforeStr.indexOf('"overdue"') >= 0 && beforeStr.indexOf('"2020-01"') >= 0, beforeStr);

  const backup = SD.store.exportJSON();
  const fi = doc.getElementById('fileInput');
  const file = new win.File([backup], 'backup.json', { type: 'application/json' });
  Object.defineProperty(fi, 'files', { value: [file], configurable: true });
  fi.dispatchEvent(new win.Event('change', { bubbles: true }));
  let imported = false;
  for (let i = 0; i < 40; i++) {
    await wait(150);
    if (SD.app.state.filters.hazard && SD.app.state.filters.hazard.status === 'all' && SD.app.state.filters.dashboard.ym === YM) { imported = true; break; }
  }
  ok('选择备份文件后导入完成并重置筛选', imported, JSON.stringify(SD.app.state.filters).slice(0, 160));
  const F = SD.app.state.filters;
  const SHIFT0 = (SD.CONFIG.shiftLog && SD.CONFIG.shiftLog.shifts && SD.CONFIG.shiftLog.shifts[0] && SD.CONFIG.shiftLog.shifts[0].v) || 'day';
  const fullOK = F.todoKind === 'all' &&
    F.hazard && F.hazard.status === 'all' && F.hazard.severity === 'all' && F.hazard.type === 'all' &&
    F.hazard.dept === 'all' && F.hazard.q === '' && F.hazard.year === YR &&
    F.insp && F.insp.range === 'week' && F.insp.q === '' && F.insp.year === YR &&
    F.training && F.training.status === 'all' && F.training.q === '' && F.training.year === YR &&
    F.specPermit && F.specPermit.status === 'all' && F.specPermit.q === '' && F.specPermit.month === YM &&
    F.specPersonnel && F.specPersonnel.status === 'all' && F.specPersonnel.q === '' &&
    F.devicePersonnel && F.devicePersonnel.status === 'all' && F.devicePersonnel.q === '' &&
    F.notice && F.notice.q === '' && F.notice.year === YR &&
    F.todo && F.todo.q === '' &&
    F.cert && F.cert.level === 'all' &&
    F.violation && F.violation.q === '' && F.violation.year === YR && F.violation.from === '' && F.violation.to === '' &&
    F.shift && F.shift.date === TODAY && F.shift.month === YM && F.shift.shift === SHIFT0 &&
    F.keyWorks && F.keyWorks.q === '' && F.keyWorks.owner === '' && F.keyWorks.cat === '' && F.keyWorks.pri === '' && F.keyWorks.over === false &&
    F.dashboard && F.dashboard.mode === 'month' && F.dashboard.ym === YM && Array.isArray(F.dashboard.depts) && F.dashboard.depts.length === 0 &&
    F.dashboard.deptsInited === false && F.dashboard.scopeSeen === '' &&
    F.report && F.report.daily === TODAY && F.report.weekly === TODAY;
  ok('15 键全部回到默认（含看板月份 / 公告 / 培训 / 交接班 / 违章 / 工作看板 / 报表）', fullOK,
    JSON.stringify({ t: F.todoKind, h: F.hazard, i: F.insp, d: F.dashboard, n: F.notice, s: F.shift, v: F.violation, k: F.keyWorks, r: F.report }));
  ok('导入后页面重载成功（视图有内容、未停在白屏）', view().children.length > 0);
  const toastTxt = doc.getElementById('toastRoot').textContent || '';
  ok('导入成功有 toast 提示', /导入/.test(toastTxt), toastTxt.slice(0, 40));

  console.log('结果：通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
