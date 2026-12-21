/* 安全员工作台 · 第三批（提速与去重）自检（2026-12-21）
   用法：node smoke_batch3.js [url]        默认 http://127.0.0.1:8124/index.html
   覆盖：
     A. #6 去掉整包深复制：fetchAll 返回 store 数据引用；待办一键推进只落一次流转
        （不再「本地镜像 + 数据层」各改一遍），接口失败时数据不被改脏。
     B. #7 summarize 不再输出零消费字段（deptRates/deptTrend/typeDist/trend、
        inspectionStats.fixTasks）；inspectionBundle 与单独入口逐值一致。
     C. #7 看板月档只算一次：页头+正文共用同一份区间结果；一次刷新只调
        1 次 inspectionBundle + 1 次 inspectionStats（上月），不再调 inspectionPhotos；
        月份条改用公共组件，切月/下拉/回到本月/切年档行为不变。
     D. #9 公共月份工具与组件（月份解析、跨年加减、输入/下拉两种模式）、状态机唯一来源
        （隐患状态名 / 作业票流转表 / 待办下一步），以及静态约束（旧副本已删除）。 */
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
  for (let i = 0; i < 120 && !(win.SD && win.SD.app && win.SD.app.state.summary); i++) await wait(120);
  const SD = win.SD;
  SD.auth.set('safety_officer');
  const view = () => doc.getElementById('view');
  const go = async r => { win.location.hash = '#/' + r; await wait(650); };
  const today = SD.app.state.summary.today;
  const curYM = today.slice(0, 7);
  const prevYM = SD.utils.shiftYM(curYM, -1);

  /* ================= A. #6 去整包深复制 + 待办推进 ================= */
  console.log('== A. #6 读取不深复制 / 待办推进不重复改 ==');
  const fetched = await SD.api.fetchAll();
  ok('fetchAll() 返回 store 数据引用（无整包 U.clone）', fetched === SD.store.data());
  SD.app.reload();
  await wait(350);
  ok('state.data 与 store 数据同一引用（读方只读约定）', SD.app.state.data === SD.store.data());

  const hz = await SD.api.createHazard({
    code: 'FZYH-9300001', title: '第三批-一键推进', type: '消防', severity: 'general',
    dept: '生产一部', owner: '测试', location: 'A 区', foundDate: today, dueDate: today
  });
  ok('新建隐患初始 1 条流转', hz.flow.length === 1, hz.flow.length);
  SD.app.reload();
  await wait(350);
  SD.app.completeTodo({ kind: 'hazard', ref: { id: hz.id } });
  await wait(350);
  const hzNow = SD.store.data().hazards.filter(h => h.id === hz.id)[0];
  ok('待办一键推进后状态 = fixing', !!hzNow && hzNow.status === 'fixing', hzNow && hzNow.status);
  ok('流转只追加 1 条（不是乐观+数据层各改一次的 2 条）',
    !!hzNow && hzNow.flow.length === 2, hzNow && hzNow.flow.length);
  const fLast = hzNow && hzNow.flow[hzNow.flow.length - 1];
  ok('流转记录 from/to 正确', !!fLast && fLast.from === '待整改' && fLast.to === '整改中', fLast && (fLast.from + '→' + fLast.to));

  const tr = await SD.api.createTraining({ code: 'FZPX-2026-901', name: '第三批测试培训', startDate: today });
  SD.app.reload();
  await wait(350);
  SD.app.completeTodo({ kind: 'training', ref: { id: tr.id } });
  await wait(350);
  const trNow = SD.store.data().trainings.filter(x => x.id === tr.id)[0];
  ok('待办标记培训完成 → done', !!trNow && trNow.status === 'done', trNow && trNow.status);

  const tr2 = await SD.api.createTraining({ code: 'FZPX-2026-902', name: '失败回退测试', startDate: today });
  SD.app.reload();
  await wait(350);
  const origUpdateTraining = SD.api.updateTraining;
  const failToasts = [];
  const origToast = SD.utils.toast;
  SD.utils.toast = function (msg) { failToasts.push(String(msg)); };
  SD.api.updateTraining = function () { return Promise.reject(new Error('模拟接口失败')); };
  SD.app.completeTodo({ kind: 'training', ref: { id: tr2.id } });
  await wait(350);
  const tr2Now = SD.store.data().trainings.filter(x => x.id === tr2.id)[0];
  ok('接口失败：数据保持原状态（不再先改本地再回滚）', !!tr2Now && tr2Now.status !== 'done', tr2Now && tr2Now.status);
  ok('接口失败：给出错误提示', failToasts.some(m => m.indexOf('模拟接口失败') >= 0), failToasts.join(' | '));
  SD.api.updateTraining = origUpdateTraining;
  SD.utils.toast = origToast;

  /* ================= B. #7 summarize 精简 + bundle 等价 ================= */
  console.log('== B. #7 summarize 精简 + inspectionBundle 等价 ==');
  const d = SD.store.data();
  d.inspections = [
    {
      id: 'IB3-1', code: 'FZXJ-2026-9101', planName: '本月巡检一', type: '日常巡检', area: 'A 区',
      dept: '生产一部', executor: '测试员', scheduledDate: curYM + '-05', status: 'done', completedAt: curYM + '-05',
      problems: [
        { id: 'p1', dept: '生产一部', content: '消防通道堆物', type: '消防', level: 'general', count: 1,
          photos: ['data:image/png;base64,AAA1'], fixDueDate: curYM + '-15', fixDate: curYM + '-08', fixPhotos: [] },
        { id: 'p2', dept: '仓储部', content: '配电箱未锁', type: '电气', level: 'major', count: 2,
          photos: ['data:image/png;base64,AAA2'], fixDueDate: curYM + '-12', fixDate: '', fixPhotos: [] }
      ]
    },
    {
      id: 'IB3-2', code: 'FZXJ-2026-9102', planName: '上月巡检', type: '日常巡检', area: 'B 区',
      dept: '生产一部', executor: '测试员', scheduledDate: prevYM + '-10', status: 'done', completedAt: prevYM + '-10',
      problems: [
        { id: 'p3', dept: '生产一部', content: '通道占用', type: '消防', level: 'general', count: 1,
          photos: ['data:image/png;base64,AAA3'], fixDueDate: prevYM + '-20', fixDate: prevYM + '-18', fixPhotos: [] }
      ]
    }
  ];
  SD.store.save();
  SD.app.reload();
  await wait(350);

  const sum = SD.app.state.summary;
  ok('summarize 不再计算 deptRates / deptTrend / typeDist / trend',
    sum.deptRates === undefined && sum.deptTrend === undefined && sum.typeDist === undefined && sum.trend === undefined);
  ok('独立聚合函数仍保留导出（需要时可单独调用）',
    typeof SD.metrics.deptRates === 'function' && typeof SD.metrics.deptTrend === 'function' &&
    typeof SD.metrics.typeDist === 'function' && typeof SD.metrics.hazardTrend === 'function');
  ok('inspectionStats 不再带零消费的 fixTasks', sum.inspectionStats.fixTasks === undefined);

  const bCur = SD.metrics.inspectionBundle(d, today, { ym: curYM });
  const stCur = SD.metrics.inspectionStats(d, today, { ym: curYM });
  const ipCur = SD.metrics.inspectionPhotos(d, today, { ym: curYM });
  ok('bundle.range 与 inspectionRange 一致', bCur.range.ym === curYM && bCur.range.kind === 'month' &&
    SD.metrics.inspectionRange(today, { ym: curYM }).ym === curYM);
  ok('bundle.stats 与 inspectionStats 逐值一致', JSON.stringify(bCur.stats) === JSON.stringify(stCur));
  ok('bundle.photos 与 inspectionPhotos 逐值一致', JSON.stringify(bCur.photos) === JSON.stringify(ipCur));
  ok('bundle 结果为当月真实数据（3 条隐患 / 2 张照片）',
    bCur.stats.hazardCount === 3 && bCur.photos.totalPhotos === 2,
    bCur.stats.hazardCount + ' 条 / ' + bCur.photos.totalPhotos + ' 张');

  /* ================= C. #7 看板月档只算一次 + 公共月份条 ================= */
  console.log('== C. #7 看板月档单次计算 + 月份条 ==');
  await go('dashboard');
  const fD = SD.app.state.filters.dashboard;
  ok('看板默认按月', fD.mode === 'month', fD.mode);
  const mbox = view().querySelector('.js-dash-month');
  ok('月份条由公共组件渲染（.month-nav.js-dash-month）', !!mbox && mbox.classList.contains('month-nav'));
  ok('月档下拉列出有数据的年月（含本月与上月）', (() => {
    const sel = mbox && mbox.querySelector('.js-m-sel');
    if (!sel) return false;
    const vals = Array.from(sel.options).map(o => o.value);
    return vals.indexOf(curYM) >= 0 && vals.indexOf(prevYM) >= 0;
  })());
  const subText = (doc.getElementById('viewSub') || {}).textContent || '';
  const curLabel = SD.metrics.inspectionRange(today, { ym: curYM }).label;
  ok('页头副标题是当月区间（首次进入不再误显示年度）',
    subText.indexOf(curLabel) >= 0 && subText.indexOf('隐患 ' + bCur.stats.hazardCount + ' 条') >= 0 &&
    subText.indexOf('隐患照片 ' + bCur.photos.totalPhotos + ' 张') >= 0, subText);

  const counts = { bundle: 0, stats: 0, photos: 0 };
  const origBundle = SD.metrics.inspectionBundle;
  const origStats = SD.metrics.inspectionStats;
  const origPhotos = SD.metrics.inspectionPhotos;
  SD.metrics.inspectionBundle = function () { counts.bundle++; return origBundle.apply(this, arguments); };
  SD.metrics.inspectionStats = function () { counts.stats++; return origStats.apply(this, arguments); };
  SD.metrics.inspectionPhotos = function () { counts.photos++; return origPhotos.apply(this, arguments); };
  SD.app.refreshAll();
  ok('月档一次刷新：inspectionBundle 只调 1 次（页头+正文共用）', counts.bundle === 1, counts.bundle);
  ok('月档一次刷新：inspectionStats 只调 1 次（仅上月环比）', counts.stats === 1, counts.stats);
  ok('月档一次刷新：不再调用 inspectionPhotos', counts.photos === 0, counts.photos);

  // 切到上一月（‹ 只走有数据的月份）
  const prevBtn = view().querySelector('.js-dash-month .js-m-prev');
  prevBtn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  await wait(450);
  ok('看板 ‹ 切到上一月', SD.app.state.filters.dashboard.ym === prevYM, SD.app.state.filters.dashboard.ym);
  ok('切月后出现「回到本月」按钮', !!view().querySelector('.js-dash-month .js-m-now'));
  view().querySelector('.js-dash-month .js-m-now').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  await wait(450);
  ok('「回到本月」回到当月', SD.app.state.filters.dashboard.ym === curYM, SD.app.state.filters.dashboard.ym);

  // 下拉选月
  const selEl = view().querySelector('.js-dash-month .js-m-sel');
  selEl.value = prevYM;
  selEl.dispatchEvent(new win.Event('change', { bubbles: true }));
  await wait(450);
  ok('下拉选月生效', SD.app.state.filters.dashboard.ym === prevYM, SD.app.state.filters.dashboard.ym);

  // 年档：月份条不渲染（不是 hidden），且不再调月度入口
  const yearChip = Array.from(view().querySelectorAll('[data-mode]')).find(b => b.textContent.trim() === '看年度');
  yearChip.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  await wait(450);
  ok('切年档：月份条不渲染', !view().querySelector('.js-dash-month') && SD.app.state.filters.dashboard.mode === 'year');
  counts.bundle = counts.stats = counts.photos = 0;
  SD.app.refreshAll();
  ok('年档刷新：不调任何月度现算入口（只读 summary 快照）',
    counts.bundle === 0 && counts.stats === 0 && counts.photos === 0,
    JSON.stringify(counts));
  SD.metrics.inspectionBundle = origBundle;
  SD.metrics.inspectionStats = origStats;
  SD.metrics.inspectionPhotos = origPhotos;

  /* ================= D. #9 公共月份组件 + 状态机唯一来源 ================= */
  console.log('== D. #9 公共月份组件 + 状态机唯一来源 ==');
  const MN = SD.comp.monthNav;
  ok('SD.comp.monthNav 暴露工具与构建器',
    !!MN && ['monthOf', 'monthOfRecord', 'fmtMonth', 'shiftMonth', 'build'].every(k => typeof MN[k] === 'function'));
  ok('monthOf 校验 YYYY-MM 并拒绝脏月', MN.monthOf('2026-11') === '2026-11' && MN.monthOf('2019-13') === '' && MN.monthOf('2026-11-03') === '2026-11');
  ok('fmtMonth 输出中文年月', MN.fmtMonth('2026-11') === '2026年11月');
  ok('shiftMonth 跨年正确', MN.shiftMonth('2026-01', -1) === '2025-12' && MN.shiftMonth('2026-12', 1) === '2027-01');
  ok('monthOfRecord 按字段顺序回退', MN.monthOfRecord({ planStart: '', planEnd: '2026-10-02' }, ['planStart', 'planEnd'], '2026-12') === '2026-10' &&
    MN.monthOfRecord({}, ['planStart', 'planEnd'], '2026-12') === '2026-12');

  const host1 = doc.createElement('div');
  const seen1 = [];
  const nav1 = MN.build({ value: '2026-11', cur: '2026-12', onChange: m => seen1.push(m) });
  host1.appendChild(nav1);
  ok('输入模式：根节点 .month-nav + input.js-m-input + 回到本月', !!nav1.querySelector('.js-m-input') && !!nav1.querySelector('.js-m-now'));
  nav1.querySelector('.js-m-prev').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  nav1.querySelector('.js-m-next').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  nav1.querySelector('.js-m-now').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  const inp1 = nav1.querySelector('.js-m-input');
  inp1.value = '2026-09';
  inp1.dispatchEvent(new win.Event('change', { bubbles: true }));
  ok('输入模式：‹/›/回到本月/输入变更回调正确',
    JSON.stringify(seen1) === JSON.stringify(['2026-10', '2026-12', '2026-12', '2026-09']), JSON.stringify(seen1));

  const seen2 = [];
  const nav2 = MN.build({
    value: '2026-11', cur: '2026-12',
    months: [{ ym: '2026-12', records: 2 }, { ym: '2026-11', records: 1 }],
    onChange: m => seen2.push(m)
  });
  ok('下拉模式：选项文案含年月与条数', /2026 年 11 月 · 1 项/.test(nav2.innerHTML) && !!nav2.querySelector('.js-m-sel'));
  nav2.querySelector('.js-m-next').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  ok('下拉模式：› 切到更新一个月（列表倒序索引 -1）', seen2[seen2.length - 1] === '2026-12', JSON.stringify(seen2));
  ok('下拉模式：到边界不越界（‹ 在最早月不触发）', (() => {
    const before = seen2.length;
    nav2.querySelector('.js-m-prev').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    return seen2.length === before;
  })());

  ok('隐患状态名唯一来源（含已作废）',
    SD.metrics.hazardStatusName('pending') === '待整改' && SD.metrics.hazardStatusName('void') === '已作废' &&
    SD.metrics.hazardStatusName('closed') === '已闭环');
  ok('作业票待办下一步主链', ['draft|pending', 'pending|approved', 'approved|working', 'working|done'].every(pair => {
    const p = pair.split('|'); return SD.metrics.permitNext(p[0]) === p[1];
  }) && SD.metrics.permitNext('done') === null && SD.metrics.permitNext('void') === null);
  ok('作业票流转表集中（pending 可批准/作废，working 只能完工）',
    SD.metrics.permitOptions('pending').join(',') === 'approved,void' &&
    SD.metrics.permitOptions('working').join(',') === 'done' &&
    SD.metrics.PERMIT_ACTION_NAME.approved === '批准作业');

  const src = async rel => (await fetch(new URL(rel, URL_).href)).text();
  const [appSrc, dsSrc, dashSrc, specSrc, shiftSrc, mnSrc] = await Promise.all([
    src('assets/js/app.js'), src('assets/js/dataSource.js'), src('assets/js/views/dashboard.js'),
    src('assets/js/views/specPermit.js'), src('assets/js/views/shiftLog.js'),
    src('assets/js/components/yearBar.js')
  ]);
  ok('静态：app.js 不再整包 clone 回滚、不再自写状态机副本',
    appSrc.indexOf('U.clone(state.data)') < 0 && appSrc.indexOf('var NEXT = {') < 0 &&
    appSrc.indexOf('var NAME = {') < 0 && !/PERMIT_ACT\b/.test(appSrc));
  ok('静态：dataSource fetchAll 不再整包 clone', dsSrc.indexOf('U.clone(SD.store.data())') < 0);
  ok('静态：specPermit 不自写状态机/月份工具，改用公共组件',
    specSrc.indexOf('var TRANSITIONS = {') < 0 && specSrc.indexOf('function shiftMonth') < 0 &&
    specSrc.indexOf('SD.comp.monthNav.build') >= 0 && specSrc.indexOf('SD.metrics.PERMIT_TRANSITIONS') >= 0);
  ok('静态：shiftLog 改用公共月份条/工具', shiftSrc.indexOf('function shiftMonth') < 0 &&
    shiftSrc.indexOf('SD.comp.monthNav.build') >= 0);
  ok('静态：dashboard 月档走 inspectionBundle + 公共月份条',
    dashSrc.indexOf('SD.metrics.inspectionBundle') >= 0 && dashSrc.indexOf('monthBoxHtml') < 0 &&
    dashSrc.indexOf('SD.metrics.inspectionPhotos(ctx.state.data') < 0 &&
    dashSrc.indexOf('SD.comp.monthNav.build') >= 0);
  ok('静态：月份解析/加减只在组件实现一份（视图仅薄别名）',
    mnSrc.indexOf('var MONTH_RE =') >= 0 && specSrc.indexOf('mo >= 1 && mo <= 12') < 0 &&
    shiftSrc.indexOf('mo >= 1 && mo <= 12') < 0 && shiftSrc.indexOf('MB.monthOf') >= 0 &&
    specSrc.indexOf('MB.monthOf') >= 0);

  console.log('\n结果：通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
