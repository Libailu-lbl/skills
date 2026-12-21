/* 安全员工作台 · 操作人署名「一处配置、全站生效」自检（2026-12-21，第一批 #2）
   用法：node smoke_operator.js [url]        默认 http://127.0.0.1:8124/index.html
   覆盖：① SD.CONFIG.operatorName 是唯一姓名来源（非空字符串）
        ② 静态扫描：除 config.js 外脚本内不出现姓名字面量、不再出现错字；
           原先散写姓名的 8 个脚本都改为引用 operatorName
        ③ 运行态：新建隐患 / 推进状态 / 作废留痕 / 待办一键批准作业票 的署名人
           都等于 SD.CONFIG.operatorName
   说明：示例版会把姓名匿名成「王安全」，断言一律对比运行时的 operatorName。 */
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
  const win = dom.window;
  for (let i = 0; i < 120 && !(win.SD && win.SD.app && win.SD.app.state.summary); i++) await wait(120);
  win.SD.auth.set('safety_officer');
  const SD = win.SD;
  const OP = SD.CONFIG.operatorName;

  console.log('== A. 操作人集中配置 ==');
  ok('SD.CONFIG.operatorName 已定义且非空', typeof OP === 'string' && OP.trim().length > 0, OP);
  ok('SD.CONFIG.operatorName 无首尾空白', OP === OP.trim(), JSON.stringify(OP));

  console.log('== B. 静态约束：姓名只出现在 config.js ==');
  const html = await (await fetch(URL_)).text();
  const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]);
  ok('已抓到 index.html 的脚本清单', srcs.length > 40, srcs.length + ' 个');
  const offenders = [], typo = [], missingRef = [];
  const mustUse = ['dataSource.js', 'app.js', 'hazard.js', 'inspection.js', 'reportCommon.js', 'specPermit.js', 'violation.js', 'printNotice.js'];
  for (const s of srcs) {
    const code = await (await fetch(new URL(s, URL_).href)).text();
    if (s.indexOf('config.js') < 0) {
      if (code.indexOf(OP) >= 0) offenders.push(s);
      if (code.indexOf('\u674e\u4f2f\u9646') >= 0) typo.push(s);
    }
    const base = s.split('/').pop();
    if (mustUse.indexOf(base) >= 0 && code.indexOf('operatorName') < 0) missingRef.push(base);
  }
  ok('除 config.js 外没有任何脚本内嵌操作人姓名', offenders.length === 0, offenders.join(', '));
  ok('全站无错字「李伯陆」', typo.length === 0, typo.join(', '));
  ok('原先散写姓名的 8 个脚本都改为引用 operatorName', missingRef.length === 0, missingRef.join(', '));

  console.log('== C. 运行态：流转 / 审批署名 ==');
  const today = SD.utils.today();
  const hz = await SD.api.createHazard({
    code: 'FZYH-9000001', title: '操作人署名测试', dept: '安全环保部', location: '一车间',
    desc: '验证流转记录署名人取自 config', severity: 'general', owner: '测试', foundDate: today, dueDate: today
  });
  ok('新建隐患 flow[0].by = operatorName', !!(hz.flow && hz.flow[0] && hz.flow[0].by === OP), hz.flow && hz.flow[0] && hz.flow[0].by);

  const hz2 = await SD.api.advanceHazard(hz.id, 'fixing', {});
  const f2 = hz2.flow[hz2.flow.length - 1];
  ok('状态推进 flow.by = operatorName', !!(f2 && f2.by === OP), f2 && f2.by);

  const hz3 = await SD.api.voidHazard(hz.id, '署名测试作废');
  const f3 = hz3.flow[hz3.flow.length - 1];
  ok('作废留痕 flow.by = operatorName', !!(f3 && f3.by === OP), f3 && f3.by);

  const wp = await SD.api.createWorkPermit({
    code: 'FZDZ-9000001', type: '吊装作业', status: 'pending', dept: '安全环保部',
    location: '一车间', content: '操作人署名测试', applicant: '测试', validFrom: today, validTo: today
  });
  ok('测试作业票已落库（pending）', !!wp.id && wp.status === 'pending', wp.id);
  SD.app.reload();
  await wait(350);
  SD.app.completeTodo({ kind: 'permit', ref: { id: wp.id } });
  await wait(350);
  const saved = (SD.store.data().workPermits || []).filter(x => x.id === wp.id)[0];
  ok('待办一键批准：approvedBy = operatorName', !!(saved && saved.approvedBy === OP), saved && saved.approvedBy);
  ok('待办一键批准后状态 = approved', !!(saved && saved.status === 'approved'), saved && saved.status);

  console.log('\n结果：通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
