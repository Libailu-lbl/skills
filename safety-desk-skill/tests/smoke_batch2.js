/* 安全员工作台 · 第二批（#3 渲染兜底 / #4 导入筛选全量重建 / #5 写守卫显式 data-write）自检（2026-12-21）
   用法：node smoke_batch2.js [url]        默认 http://127.0.0.1:8124/index.html
   覆盖：
     A. #3 渲染兜底：view.render / view.sub 抛错时只把当前页面换成错误态（不白屏、导航仍可用），
        带「重试」和「导出诊断信息」（不支持下载时弹窗给可复制文本，内容含路由/错误/条数、不含业务正文）；
        恢复后点重试可正常渲染。
     B. #4 导入筛选重建：导入备份后 filters 仍是完整 15 个键、14 个命名空间逐项回默认
        （不再只剩 todoKind/hazard/insp/cert 把看板月份、工作看板、交接班、报表等筛选丢成 undefined）。
     C. #5 写守卫显式 data-write：
        · 静态：WRITE_SEL 只认 [data-write]；各视图/组件的写按钮都打了标记
        · 受限模式下写操作被拦（新增按钮、下拉菜单「编辑」、写弹窗确定键），不弹窗、不执行
        · 只读操作不再被误伤：只读弹窗「关闭」、查看详情、普通 .btn.primary/.btn.danger、错误态「重试」
        · data-auth 弹窗（解锁类）仍放行；无权限页的「切换为安全员」改走密码弹窗（不再免密提权） */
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
  try { win.console.error = function () {}; } catch (e) {}
  SD.auth.set('safety_officer');
  const view = () => doc.getElementById('view');
  const go = async r => { win.location.hash = '#/' + r; await wait(700); };
  const clickEv = el => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  const btnByText = (root, re) => Array.prototype.filter.call(root.querySelectorAll('button'), b => re.test(b.textContent || ''))[0];
  const toasts = () => (doc.getElementById('toastRoot').textContent || '');

  /* ================= A. #3 渲染兜底 ================= */
  console.log('== A. #3 渲染兜底：错误态 / 诊断信息 / 重试 ==');
  await go('hazard');
  ok('正常状态：隐患页渲染出筛选条', !!view().querySelector('.filters'));

  const origRender = SD.views.hazard.render;
  SD.views.hazard.render = function () { throw new Error('注入渲染异常-XYZ'); };
  SD.app.refreshAll();
  await wait(80);
  ok('view.render 抛错：主区域不白屏，出现错误态', !!view().querySelector('.state.err'));
  ok('错误态标题点名页面并展示原因', /页面渲染失败/.test(view().textContent) && /注入渲染异常-XYZ/.test(view().textContent),
    (view().querySelector('.state h4') || {}).textContent);
  ok('错误态有「重试」按钮', !!btnByText(view(), /重试/));
  ok('错误态有「导出诊断信息」按钮', !!btnByText(view(), /导出诊断信息/));
  ok('出错时导航/侧栏仍可用（未整页卡死）', doc.getElementById('navPrimary').children.length > 0);

  const oldCO = win.URL && win.URL.createObjectURL;
  try { win.URL.createObjectURL = undefined; } catch (e) {}
  btnByText(view(), /导出诊断信息/).dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(60);
  const ta = doc.getElementById('diagTxt');
  ok('导出诊断信息：浏览器不支持下载时弹窗给可复制文本', !!ta && ta.value.indexOf('注入渲染异常-XYZ') >= 0);
  ok('诊断文本含路由 / 数据条数 / 时间，且不导出台账正文与照片',
    !!ta && ta.value.indexOf('"route": "hazard"') >= 0 && ta.value.indexOf('dataCounts') >= 0 &&
    ta.value.indexOf('testPhoto') < 0 && ta.value.indexOf('data:image') < 0);
  try { win.URL.createObjectURL = oldCO; } catch (e) {}
  const closeX = doc.querySelector('#dialogRoot .modal-close');
  if (closeX) closeX.click();
  await wait(40);

  SD.views.hazard.render = origRender;
  const retryBtn = btnByText(view(), /重试/);
  retryBtn.click();
  await wait(250);
  ok('恢复后点「重试」正常渲染出页面', !view().querySelector('.state.err') && !!view().querySelector('.filters'));

  const origSub = SD.views.inspection.sub;
  SD.views.inspection.sub = function () { throw new Error('sub异常-ABC'); };
  await go('inspection');
  ok('view.sub 抛错同样被兜住（错误态展示原因）',
    !!view().querySelector('.state.err') && /sub异常-ABC/.test(view().textContent));
  SD.views.inspection.sub = origSub;
  btnByText(view(), /重试/).click();
  await wait(300);
  ok('sub 恢复后重试渲染正常', !view().querySelector('.state.err') && view().children.length > 0);

  /* ================= B. #4 导入后筛选全量重建 ================= */
  console.log('== B. #4 导入备份后：15 个筛选键全部回默认 ==');
  const today = SD.utils.today(), Y = today.slice(0, 4), YM = today.slice(0, 7);
  const F0 = SD.app.state.filters;
  Object.assign(F0.hazard, { status: 'closed', severity: 'major', type: '消防', dept: '某部', q: '脏关键字', year: '2020' });
  Object.assign(F0.insp, { range: 'year', q: '脏', year: '2020' });
  Object.assign(F0.training, { status: 'done', q: '脏', year: '2020' });
  Object.assign(F0.specPermit, { status: 'done', q: '脏', month: '2020-01' });
  Object.assign(F0.specPersonnel, { status: 'expired', q: '脏' });
  Object.assign(F0.devicePersonnel, { status: 'expired', q: '脏' });
  Object.assign(F0.notice, { q: '脏', year: '2020' });
  Object.assign(F0.todo, { q: '脏' });
  Object.assign(F0.cert, { level: 'expired' });
  Object.assign(F0.violation, { q: '脏', year: '2020', from: '2020-01-01', to: '2020-12-31' });
  Object.assign(F0.shift, { date: '2020-01-01', shift: 'night', month: '2020-01' });
  Object.assign(F0.keyWorks, { q: '脏', owner: '某人', cat: '某类', pri: 'high', over: true });
  Object.assign(F0.dashboard, { mode: 'year', ym: '2020-01', depts: ['某部'], deptsInited: true, scopeSeen: 'x' });
  Object.assign(F0.report, { daily: '2020-01-01', weekly: '2020-01-01' });
  F0.todoKind = 'overdue';

  const backup = SD.store.exportJSON();
  const fi = doc.getElementById('fileInput');
  const file = new win.File([backup], 'backup.json', { type: 'application/json' });
  Object.defineProperty(fi, 'files', { value: [file], configurable: true });
  fi.dispatchEvent(new win.Event('change', { bubbles: true }));
  let imported = false;
  for (let i = 0; i < 40; i++) {
    await wait(150);
    if (SD.app.state.filters && SD.app.state.filters.hazard && SD.app.state.filters.hazard.status === 'all') { imported = true; break; }
  }
  ok('导入完成并触发筛选重建', imported, JSON.stringify(SD.app.state.filters.hazard));
  const F = SD.app.state.filters || {};
  const KEYS = ['todoKind', 'hazard', 'insp', 'training', 'specPermit', 'specPersonnel', 'devicePersonnel',
    'notice', 'todo', 'cert', 'violation', 'shift', 'keyWorks', 'dashboard', 'report'];
  const missing = KEYS.filter(k => F[k] == null);
  ok('重建后 15 个键齐全（含以前会丢的 11 类）', missing.length === 0, missing.join(', ') || '15/15');
  ok('todoKind / hazard / insp / training 回默认',
    F.todoKind === 'all' &&
    F.hazard.status === 'all' && F.hazard.severity === 'all' && F.hazard.type === 'all' &&
    F.hazard.dept === 'all' && F.hazard.q === '' && F.hazard.year === Y &&
    F.insp.range === 'week' && F.insp.q === '' && F.insp.year === Y &&
    F.training.status === 'all' && F.training.q === '' && F.training.year === Y,
    JSON.stringify({ h: F.hazard, i: F.insp, t: F.training }));
  ok('specPermit / specPersonnel / devicePersonnel / notice / todo / cert 回默认',
    F.specPermit.status === 'all' && F.specPermit.q === '' && F.specPermit.month === YM &&
    F.specPersonnel.status === 'all' && F.specPersonnel.q === '' &&
    F.devicePersonnel.status === 'all' && F.devicePersonnel.q === '' &&
    F.notice.q === '' && F.notice.year === Y &&
    F.todo.q === '' && F.cert.level === 'all',
    JSON.stringify({ sp: F.specPermit, n: F.notice, c: F.cert }));
  ok('violation / shift / report 回默认（当年全年 / 今天 / 当月）',
    F.violation.q === '' && F.violation.year === Y &&
    F.shift.date === today && F.shift.month === YM && !!F.shift.shift &&
    F.report.daily === today && F.report.weekly === today,
    JSON.stringify({ v: F.violation, s: F.shift, r: F.report }));
  ok('keyWorks / dashboard 回默认',
    F.keyWorks.q === '' && F.keyWorks.owner === '' && F.keyWorks.cat === '' && F.keyWorks.pri === '' && F.keyWorks.over === false &&
    F.dashboard.mode === 'month' && F.dashboard.ym === YM && Array.isArray(F.dashboard.depts) && F.dashboard.depts.length === 0,
    JSON.stringify({ k: F.keyWorks, d: F.dashboard }));
  ok('导入后页面正常重载（视图有内容）', view().children.length > 0 && !!SD.app.state.summary);

  /* ================= C. #5 写守卫显式 data-write ================= */
  console.log('== C. #5 写守卫：只认显式 data-write ==');
  const srcApp = await (await fetch(new URL('assets/js/app.js', URL_).href)).text();
  const srcDrop = await (await fetch(new URL('assets/js/components/dropdown.js', URL_).href)).text();
  const srcDlg = await (await fetch(new URL('assets/js/components/dialog.js', URL_).href)).text();
  ok('静态：WRITE_SEL 只认 [data-write]（不再列举 .btn.primary 等样式选择器）',
    /var WRITE_SEL = '\[data-write\]';/.test(srcApp) && !/WRITE_SEL = '[^']*\.btn\.primary/.test(srcApp));
  ok('静态：下拉菜单按 item.write 打 data-write；弹窗按「有 onOk 且非 readonly」自动打',
    srcDrop.indexOf("(it.write ? ' data-write' : '')") >= 0 &&
    srcDlg.indexOf('var isWriteDlg = !o.readonly && typeof o.onOk === \'function\';') >= 0 &&
    srcDlg.indexOf("(isWriteDlg ? ' data-write' : '')") >= 0);
  const auditMap = {
    'assets/js/components/listItem.js': ['class="todo-check" data-write', 'act: \'edit\', text: \'编辑\', write: true'],
    'assets/js/components/keyBoard.js': ['data-write data-act="advance"', 'js-kw-del" data-write', 'btn primary sm" data-write'],
    'assets/js/components/printNotice.js': ['js-upload" data-write'],
    'assets/js/components/printPhotos.js': ['js-upload" data-write'],
    'assets/js/views/hazard.js': ['data-write>\' + SD.icons.get(\'plus\', 15) + \'登记隐患', 'text: \'编辑\', write: true'],
    'assets/js/views/inspection.js': ['data-write>\' + SD.icons.get(\'plus\', 15) + \'新增巡检', 'text: \'编辑\', write: true'],
    'assets/js/views/training.js': ['data-write>\' + SD.icons.get(\'plus\', 14) + \'新增培训', 'text: \'编辑\', write: true'],
    'assets/js/views/notice.js': ['data-write>\' + SD.icons.get(\'plus\', 14) + \'发布通知'],
    'assets/js/views/specPermit.js': ['data-write>\' + SD.icons.get(\'plus\', 14) + \'新增作业票', 'text: \'编辑\', write: true'],
    'assets/js/views/specPersonnel.js': ['data-write>\' + SD.icons.get(\'plus\', 14) + \'新增人员', 'data-write title="从 .xlsx / .csv 批量导入"'],
    'assets/js/views/devicePersonnel.js': ['data-write>\' + SD.icons.get(\'plus\', 14) + \'新增设备人员', 'data-write title="从 .xlsx / .csv 批量导入台账"'],
    'assets/js/views/violation.js': ['data-write>\' + SD.icons.get(\'plus\', 15) + \'新增考核单', 'text: \'编辑\', write: true'],
    'assets/js/views/shiftLog.js': ['class="btn primary" data-write', 'sl-ev-add" data-write', 'sl-ev-del" data-write', 'sl-ev-import" data-write', 'write: true, disabled: ro']
  };
  let auditBad = [];
  for (const f of Object.keys(auditMap)) {
    const s = await (await fetch(new URL(f, URL_).href)).text();
    auditMap[f].forEach(nd => { if (s.indexOf(nd) < 0) auditBad.push(f + ' 缺 [' + nd.slice(0, 28) + ']'); });
  }
  ok('静态：审计过的写按钮都显式带 data-write / write:true（' + Object.keys(auditMap).length + ' 个文件）', auditBad.length === 0, auditBad.slice(0, 3).join(' | '));

  /* 准备一条隐患，供受限模式下的菜单/详情测试 */
  SD.auth.set('safety_officer');
  await SD.api.createHazard({
    code: 'FZYH-B2-0001', title: '写守卫测试隐患', type: '消防', severity: 'general',
    dept: '安全环保部', owner: '测试', location: 'A区', foundDate: today, dueDate: today
  });
  SD.app.reload();
  await wait(400);
  await go('hazard');

  SD.auth.set('restricted');
  SD.app.refreshAll();
  await wait(200);

  /* 1) 新增按钮被拦 */
  const addBtn = btnByText(view(), /登记隐患/);
  ok('受限：隐患页「登记隐患」按钮带 data-write', !!addBtn && addBtn.hasAttribute('data-write'));
  const rAdd = clickEv(addBtn);
  await wait(60);
  ok('受限：点写按钮被守卫拦下（不弹登记弹窗、有受限提示）',
    rAdd === false && doc.querySelectorAll('.mask').length === 0 && /受限模式：该操作需要安全员权限/.test(toasts()),
    'prevented=' + (rAdd === false) + ' masks=' + doc.querySelectorAll('.mask').length);

  /* 2) 下拉菜单：写项拦、读项放行 */
  const opsBtn = view().querySelector('.js-ops');
  ok('受限：列表行仍有「操作 ▾」按钮（阅读入口不锁）', !!opsBtn);
  clickEv(opsBtn);
  await wait(40);
  const menu = doc.querySelector('.dd-menu');
  ok('受限：操作菜单可以打开', !!menu);
  if (menu) {
    const items = Array.prototype.slice.call(menu.querySelectorAll('.dd-item'));
    const itemOf = re => items.filter(b => re.test(b.textContent))[0];
    ok('菜单里的写项（推进/编辑/作废/删除）都带 data-write，读项（通知书/查看详情）不带',
      itemOf(/开始整改|待验收|验收闭环/).hasAttribute('data-write') &&
      itemOf(/^编辑$/).hasAttribute('data-write') &&
      itemOf(/^删除$/).hasAttribute('data-write') &&
      !itemOf(/整改通知书/).hasAttribute('data-write') &&
      !itemOf(/查看详情/).hasAttribute('data-write'));

    const edBtn = itemOf(/^编辑$/);
    const rEdit = clickEv(edBtn);
    await wait(50);
    ok('受限：点菜单写项「编辑」被拦（不弹编辑框、菜单不消失）',
      rEdit === false && !!doc.querySelector('.dd-menu') && doc.querySelectorAll('.mask').length === 0);

    const detBtn = itemOf(/查看详情/);
    const rDet = clickEv(detBtn);
    await wait(60);
    const detMask = doc.querySelector('#dialogRoot .mask');
    ok('受限：点只读项「查看详情」不被拦，正常打开详情弹窗', rDet === true && !!detMask);
    if (detMask) {
      const okB = detMask.querySelector('.js-ok');
      ok('只读详情弹窗的「关闭」键不带 data-write', !!okB && !okB.hasAttribute('data-write'));
      const rOk = clickEv(okB);
      await wait(30);
      ok('受限：只读弹窗「关闭」键可点且能关掉（旧守卫曾误拦 .btn.primary）',
        rOk === true && !doc.querySelector('#dialogRoot .mask'));
    }
  }

  /* 3) 待办页勾选按钮（.todo-check 改为 data-write） */
  await go('todo');
  const tc = view().querySelector('.todo-check');
  ok('受限：待办页勾选按钮带 data-write 且为禁用锁定态',
    !!tc && tc.hasAttribute('data-write') && tc.disabled && tc.classList.contains('is-locked'));

  /* 4) 通用弹窗：写弹窗确定键拦、只读弹窗放行、data-auth 放行 */
  let writeRan = false;
  const wd = SD.comp.dialog.open({ title: '写弹窗测试', body: '<p>w</p>', onOk: function () { writeRan = true; } });
  await wait(30);
  const wOk = wd.el.querySelector('.js-ok');
  ok('写弹窗（有 onOk、非 readonly）的确定键带 data-write', wOk.hasAttribute('data-write'));
  const rW = clickEv(wOk);
  await wait(30);
  ok('受限：写弹窗确定键被拦（onOk 未执行、弹窗还在）',
    rW === false && writeRan === false && !!doc.querySelector('#dialogRoot .mask'));
  wd.close();

  const rd = SD.comp.dialog.open({ title: '只读弹窗测试', body: '<p>r</p>', okText: '关闭' });
  await wait(30);
  const rOk = rd.el.querySelector('.js-ok');
  ok('只读弹窗（无 onOk）的「关闭」键不带 data-write', !rOk.hasAttribute('data-write'));
  const rR = clickEv(rOk);
  await wait(30);
  ok('受限：只读弹窗可正常关闭', rR === true && !doc.querySelector('#dialogRoot .mask'));

  let authOk = false;
  const ad = SD.comp.dialog.open({ title: '解锁类弹窗', body: '<p>a</p>', onOk: function () { authOk = true; } });
  ad.el.setAttribute('data-auth', '1');
  await wait(30);
  const rA = clickEv(ad.el.querySelector('.js-ok'));
  await wait(30);
  ok('受限：data-auth 弹窗（解锁/外观类）仍放行', rA === true && authOk === true && !doc.querySelector('#dialogRoot .mask'));

  /* 5) 普通 .btn.primary / .btn.danger（无 data-write）不再被误伤 */
  const probe = doc.createElement('div');
  probe.innerHTML = '<button class="btn primary" id="probeP">普通主按钮</button><button class="btn danger" id="probeD">普通危险按钮</button><button class="btn sm ghost sl-ev-add" id="probeG">旧选择器类名</button>';
  doc.body.appendChild(probe);
  let fired = 0;
  ['probeP', 'probeD', 'probeG'].forEach(id => {
    doc.getElementById(id).addEventListener('click', function () { fired++; });
  });
  const rP = clickEv(doc.getElementById('probeP'));
  const rD = clickEv(doc.getElementById('probeD'));
  clickEv(doc.getElementById('probeG'));
  ok('不再靠类名猜：无 data-write 的 .btn.primary / .btn.danger / .sl-ev-add 在受限下不被拦',
    rP === true && rD === true && fired === 3, 'fired=' + fired);
  probe.parentNode.removeChild(probe);

  /* 6) 错误态「重试」在受限模式下也能点（旧守卫误伤 .btn.primary） */
  const beforeErr = SD.app.state.error;
  SD.app.state.error = '模拟加载失败';
  SD.app.refreshAll();
  await wait(80);
  const retry2 = btnByText(view(), /重试/);
  ok('受限：错误态「重试」按钮存在且不带 data-write', !!retry2 && !retry2.hasAttribute('data-write'));
  const rRetry = clickEv(retry2);
  ok('受限：点「重试」未被写守卫拦截', rRetry === true);
  await wait(500);
  ok('重试后取数成功、错误态消失', SD.app.state.error === null && !view().querySelector('.state.err'));

  /* 7) 无权限页：受限下点「切换为安全员」必须先输密码（不再免密提权） */
  await go('specPersonnel');   // 受限角色无 special.view → 无权限占位页
  const forb = view().querySelector('.forbidden-card');
  ok('受限访问特种作业显示无权限页', !!forb);
  if (forb) {
    const sw = btnByText(forb, /切换为/);
    ok('「切换为安全员」按钮不再带 data-write（它是打开解锁弹窗的入口，不是写操作）', !!sw && !sw.hasAttribute('data-write'));
    const rSw = clickEv(sw);
    await wait(60);
    ok('点它弹出六位密码输入框，而不是直接升级角色',
      rSw === true && !!doc.querySelector('.pin-input') && SD.auth.current() === 'restricted',
      'role=' + SD.auth.current());
    const dlg2 = doc.querySelector('#dialogRoot .mask');
    if (dlg2) { const c = dlg2.querySelector('.modal-close'); if (c) c.click(); }
  }

  console.log('结果：通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
